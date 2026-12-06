#!/bin/zsh
# Builds dist/Readout.app from the sources in this folder and the web app beside it.
# Needs the Xcode Command Line Tools (swiftc). No full Xcode, no dependencies.
#   mac/build.sh            build only
#   mac/build.sh --install  build, then copy to /Applications
set -euo pipefail

here="${0:A:h}"
root="${here:h}"
app="$root/dist/Readout.app"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/app"

swiftc -O -swift-version 5 -framework AppKit -framework WebKit "$here/main.swift" -o "$app/Contents/MacOS/Readout"

# Icon: draw once at 1024, scale to the sizes macOS asks for.
swiftc -swift-version 5 -framework AppKit "$here/icon.swift" -o "$work/icon"
"$work/icon" "$work/icon.png"
set="$work/AppIcon.iconset"
mkdir "$set"
for s in 16 32 128 256 512; do
  sips -z $s $s "$work/icon.png" --out "$set/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) "$work/icon.png" --out "$set/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$set" -o "$app/Contents/Resources/AppIcon.icns"

cp "$here/Info.plist" "$app/Contents/Info.plist"

# The data server and the page it serves. No credentials are copied into the bundle.
cp "$root/server.mjs" "$app/Contents/Resources/app/"
cp -R "$root/lib" "$root/public" "$app/Contents/Resources/app/"

codesign --force --sign - "$app" >/dev/null 2>&1
echo "Built $app"

if [[ "${1:-}" == "--install" ]]; then
  dest="/Applications/Readout.app"
  [[ -w /Applications ]] || { dest="$HOME/Applications/Readout.app"; mkdir -p "$HOME/Applications"; }
  rm -rf "$dest"
  cp -R "$app" "$dest"
  echo "Installed $dest"
fi
