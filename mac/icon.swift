// Draws the app icon: the colour field with the 30-night scale and its needle.
//   swiftc icon.swift -o icon && ./icon out.png

import AppKit

let size = 1024
let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "icon.png"

func rgb(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: a)
}

let space = CGColorSpace(name: CGColorSpace.sRGB)!
let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!

// macOS icon grid: an 824 pt plate centred on a 1024 pt canvas.
let plate = CGRect(x: 100, y: 100, width: 824, height: 824)
let shape = CGPath(roundedRect: plate, cornerWidth: 186, cornerHeight: 186, transform: nil)

ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -10), blur: 24, color: rgb(0x000000, 0.28))
ctx.addPath(shape)
ctx.setFillColor(rgb(0xe9a24a))
ctx.fillPath()
ctx.restoreGState()

ctx.saveGState()
ctx.addPath(shape)
ctx.clip()

// The field, as on the Good screen: amber base, yellow bloom upper left, orange bloom right.
let base = CGGradient(colorsSpace: space, colors: [rgb(0xeaa93f), rgb(0xe9953f)] as CFArray, locations: [0, 1])!
ctx.drawLinearGradient(base, start: CGPoint(x: 512, y: plate.maxY), end: CGPoint(x: 512, y: plate.minY), options: [])

func bloom(_ color: UInt32, at c: CGPoint, radius: CGFloat) {
    let g = CGGradient(colorsSpace: space, colors: [rgb(color, 1), rgb(color, 0)] as CFArray, locations: [0, 1])!
    ctx.drawRadialGradient(g, startCenter: c, startRadius: 0, endCenter: c, endRadius: radius, options: [])
}
bloom(0xf6cf5a, at: CGPoint(x: 310, y: 720), radius: 470)
bloom(0xdf7a26, at: CGPoint(x: 760, y: 500), radius: 520)

// It sinks into the dark page at the foot, as in the Night palette.
let sinkStops: [(CGFloat, CGFloat)] = [(0, 0), (0.15, 0.02), (0.3, 0.08), (0.45, 0.2), (0.6, 0.38), (0.75, 0.58), (0.9, 0.78), (1, 0.88)]
let sink = CGGradient(colorsSpace: space, colors: sinkStops.map { rgb(0x0e0f11, $0.1) } as CFArray, locations: sinkStops.map { $0.0 })!
ctx.drawLinearGradient(sink, start: CGPoint(x: 512, y: 680), end: CGPoint(x: 512, y: plate.minY), options: [])

// The scale: one tick per night, taller for a higher reading, and the needle on the night being read.
let heights: [CGFloat] = [0.42, 0.55, 0.48, 0.62, 0.70, 0.58, 0.66, 0.52, 0.60, 0.74, 0.64, 0.50, 0.57]
let needle = 9
let left: CGFloat = 250, right: CGFloat = 774, floor: CGFloat = 300
let step = (right - left) / CGFloat(heights.count - 1)
for (i, h) in heights.enumerated() {
    let x = left + CGFloat(i) * step
    let isNeedle = i == needle
    let w: CGFloat = isNeedle ? 22 : 14
    let height = isNeedle ? 420 : 60 + h * 170
    let r = CGRect(x: x - w / 2, y: floor, width: w, height: height)
    ctx.addPath(CGPath(roundedRect: r, cornerWidth: w / 2, cornerHeight: w / 2, transform: nil))
    ctx.setFillColor(rgb(0xffffff, isNeedle ? 1 : 0.62))
    ctx.fillPath()
}
ctx.restoreGState()

let image = ctx.makeImage()!
let rep = NSBitmapImageRep(cgImage: image)
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
