// Readout for Mac. A native window around the same app:
// it starts the bundled data server on this machine only, waits for it, and shows it.
// The Oura token stays in the server process; this shell never reads it.

import AppKit
import WebKit

let fm = FileManager.default
let supportDir = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Readout")
let logsDir = fm.urls(for: .libraryDirectory, in: .userDomainMask)[0].appendingPathComponent("Logs/Readout")

func argument(after flag: String) -> String? {
    let args = CommandLine.arguments
    guard let i = args.firstIndex(of: flag), i + 1 < args.count else { return nil }
    return args[i + 1]
}

// A Mac app does not inherit the shell's PATH, so look in the usual places, then ask a login shell.
func findNode() -> String? {
    let home = NSHomeDirectory()
    var candidates = [
        ProcessInfo.processInfo.environment["READOUT_NODE"],
        "/opt/homebrew/bin/node", "/usr/local/bin/node",
        "\(home)/.volta/bin/node", "\(home)/.local/bin/node", "/usr/bin/node",
    ].compactMap { $0 }
    let nvm = "\(home)/.nvm/versions/node"
    if let versions = try? fm.contentsOfDirectory(atPath: nvm) {
        let newestFirst = versions.sorted { $0.compare($1, options: .numeric) == .orderedDescending }
        candidates += newestFirst.map { "\(nvm)/\($0)/bin/node" }
    }
    if let hit = candidates.first(where: { fm.isExecutableFile(atPath: $0) }) { return hit }

    let shell = Process()
    shell.executableURL = URL(fileURLWithPath: "/bin/zsh")
    shell.arguments = ["-lc", "command -v node"]
    let out = Pipe()
    shell.standardOutput = out
    shell.standardError = FileHandle.nullDevice
    guard (try? shell.run()) != nil else { return nil }
    let data = out.fileHandleForReading.readDataToEndOfFile()
    shell.waitUntilExit()
    let path = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return fm.isExecutableFile(atPath: path) ? path : nil
}

func portIsFree(_ port: UInt16) -> Bool {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { return false }
    defer { close(fd) }
    var yes: Int32 = 1
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    addr.sin_addr.s_addr = inet_addr("127.0.0.1")
    return withUnsafePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) == 0 }
    }
}

func color(hex: String) -> NSColor? {
    var s = hex.trimmingCharacters(in: .whitespaces)
    guard s.hasPrefix("#") else { return nil }
    s.removeFirst()
    if s.count == 3 { s = s.map { "\($0)\($0)" }.joined() }
    guard s.count == 6, let v = UInt32(s, radix: 16) else { return nil }
    return NSColor(srgbRed: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: 1)
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var web: WKWebView!
    var server: Process?
    var keepAlive: Pipe?      // the server exits when this closes, so it can never outlive the app
    var port: UInt16 = 0
    var quitting = false
    var snapshotTaken = false

    func applicationDidFinishLaunching(_ note: Notification) {
        buildMenu()
        buildWindow()
        startServer()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationWillTerminate(_ note: Notification) {
        quitting = true
        server?.terminate()
    }

    // Coming back to the app after a while reads the ring again (the page decides whether it is stale).
    func applicationDidBecomeActive(_ note: Notification) {
        web?.evaluateJavaScript("document.dispatchEvent(new Event('visibilitychange'))", completionHandler: nil)
    }

    // MARK: Window

    func buildWindow() {
        let width: CGFloat = 393 // the layout is drawn for a phone column
        let room = (NSScreen.main?.visibleFrame.height ?? 900) - 40
        let height = min(852, room)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Readout"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isReleasedWhenClosed = false
        window.collectionBehavior = [.fullScreenNone]
        window.contentMinSize = NSSize(width: width, height: 560)
        window.contentMaxSize = NSSize(width: width, height: 1600)
        setPage(NSColor(srgbRed: 14 / 255, green: 15 / 255, blue: 17 / 255, alpha: 1))

        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "readout")
        web = WKWebView(frame: window.contentView!.bounds, configuration: config)
        web.autoresizingMask = [.width, .height]
        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = false
        web.allowsMagnification = false
        web.setValue(false, forKey: "drawsBackground") // no white flash before the page paints
        window.contentView!.addSubview(web)

        window.center()
        window.setFrameAutosaveName("ReadoutMain")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    // The title strip takes the page colour of the chosen palette.
    func setPage(_ c: NSColor) {
        window.backgroundColor = c
        let luma = 0.2126 * c.redComponent + 0.7152 * c.greenComponent + 0.0722 * c.blueComponent
        window.appearance = NSAppearance(named: luma < 0.5 ? .darkAqua : .aqua)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        if let page = body["page"] as? String, let c = color(hex: page) { setPage(c) }
    }

    // MARK: Menu

    func buildMenu() {
        let main = NSMenu()

        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About Readout", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide Readout", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let others = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        others.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Readout", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        main.addItem(appItem)

        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu
        main.addItem(editItem)

        let viewItem = NSMenuItem()
        let viewMenu = NSMenu(title: "View")
        viewMenu.addItem(withTitle: "Refresh from Ring", action: #selector(refresh(_:)), keyEquivalent: "r")
        viewItem.submenu = viewMenu
        main.addItem(viewItem)

        let windowItem = NSMenuItem()
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowItem.submenu = windowMenu
        main.addItem(windowItem)
        NSApp.windowsMenu = windowMenu

        NSApp.mainMenu = main
    }

    @objc func refresh(_ sender: Any?) {
        web.evaluateJavaScript("fetch('/api/summary?fresh=1').finally(() => location.reload())", completionHandler: nil)
    }

    // MARK: Server

    func startServer() {
        guard let node = findNode() else {
            return fail("Readout needs Node.js", "Install Node 18 or newer, for example from nodejs.org, then open Readout again.")
        }
        guard let appDir = Bundle.main.resourceURL?.appendingPathComponent("app"),
              fm.fileExists(atPath: appDir.appendingPathComponent("server.mjs").path) else {
            return fail("Readout is incomplete", "The app bundle is missing its data server. Build it again with mac/build.sh.")
        }
        let ouraDir = supportDir.appendingPathComponent("oura")
        try? fm.createDirectory(at: ouraDir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try? fm.createDirectory(at: logsDir, withIntermediateDirectories: true)
        let logURL = logsDir.appendingPathComponent("server.log")
        fm.createFile(atPath: logURL.path, contents: nil)
        let log = try? FileHandle(forWritingTo: logURL)

        // A fixed first choice keeps the page's origin, and so its saved tab and palette, between launches.
        port = (8766...8785).first(where: portIsFree) ?? 8766

        var env = ProcessInfo.processInfo.environment
        env["PORT"] = String(port)
        env["HOST"] = "127.0.0.1"
        env["OURA_DIR"] = env["OURA_DIR"] ?? ouraDir.path
        env["READOUT_SHELL"] = "1"

        let p = Process()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = [appDir.appendingPathComponent("server.mjs").path]
        p.currentDirectoryURL = appDir
        p.environment = env
        keepAlive = Pipe()
        p.standardInput = keepAlive
        p.standardOutput = log ?? FileHandle.nullDevice
        p.standardError = log ?? FileHandle.nullDevice
        p.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async {
                guard let self, !self.quitting else { return }
                self.fail("The data server stopped", "Details are in \(logURL.path). Open Readout again to restart it.")
            }
        }
        do { try p.run() } catch {
            return fail("Could not start the data server", error.localizedDescription)
        }
        server = p
        waitForServer(tries: 80)
    }

    func waitForServer(tries: Int) {
        guard tries > 0 else {
            return fail("The data server did not answer", "Details are in \(logsDir.appendingPathComponent("server.log").path).")
        }
        let probe = URL(string: "http://127.0.0.1:\(port)/manifest.webmanifest")!
        var request = URLRequest(url: probe)
        request.timeoutInterval = 1
        URLSession.shared.dataTask(with: request) { [weak self] _, response, _ in
            DispatchQueue.main.async {
                guard let self, !self.quitting else { return }
                if (response as? HTTPURLResponse)?.statusCode == 200 {
                    let query = argument(after: "--query").map { "?\($0)" } ?? ""
                    self.web.load(URLRequest(url: URL(string: "http://127.0.0.1:\(self.port)/\(query)")!))
                } else {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { self.waitForServer(tries: tries - 1) }
                }
            }
        }.resume()
    }

    func fail(_ title: String, _ detail: String) {
        guard !quitting else { return }
        quitting = true
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = title
        alert.informativeText = detail
        alert.addButton(withTitle: "Quit")
        alert.runModal()
        NSApp.terminate(nil)
    }

    // MARK: Navigation

    // The window only ever shows its own server. Anything else opens in the default browser.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if url.host == "127.0.0.1" && url.port == Int(port) { return decisionHandler(.allow) }
        if url.scheme == "about" { return decisionHandler(.allow) }
        if url.scheme == "http" || url.scheme == "https" { NSWorkspace.shared.open(url) }
        decisionHandler(.cancel)
    }

    // Self-check: `Readout --snapshot /path/to.png [--query tab=sleep] [--exit]` writes what the window shows.
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let path = argument(after: "--snapshot"), !snapshotTaken else { return }
        snapshotTaken = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
            webView.takeSnapshot(with: nil) { image, _ in
                if let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
                   let png = rep.representation(using: .png, properties: [:]) {
                    try? png.write(to: URL(fileURLWithPath: path))
                }
                if CommandLine.arguments.contains("--exit") { NSApp.terminate(nil) }
            }
        }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
