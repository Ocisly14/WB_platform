#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
app=data/Meridian.app
mkdir -p "$app/Contents/MacOS"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.meridian.investment-alerts</string>
<key>CFBundleName</key><string>Meridian</string>
<key>CFBundleExecutable</key><string>Meridian</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
swiftc -swift-version 5 -module-cache-path "$TMPDIR/meridian-swift-cache" native/Meridian.swift -o "$app/Contents/MacOS/Meridian"
codesign --force --sign - "$app"
