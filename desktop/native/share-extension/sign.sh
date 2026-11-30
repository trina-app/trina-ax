#!/bin/bash
# Sign the Share extension (build.sh; electron-builder.devid.config.ts afterPack signs the copy inside the app again):
# App Sandbox and the App Group it shares with the app (desktop/src/common/share-in.ts macShareExtension), nothing else.
#   SHARE_EXT_IDENTITY  the Developer ID identity, in a keychain of the search list: hardened runtime and a timestamp
#                       (notarization needs both); unset: ad-hoc ("-"), which macOS loads only for local tries
# usage: sign.sh <path to the .appex>
set -euo pipefail
appex="${1:?usage: sign.sh <appex>}"
appex="$(cd "$(dirname "$appex")" && pwd)/$(basename "$appex")"
cd "$(dirname "$0")"
[ -d "$appex/Contents/MacOS" ] || { echo "share-extension: no appex at $appex" >&2; exit 2; }
group=$(bun -e 'import { macShareExtension } from "../../src/common/share-in"; process.stdout.write(macShareExtension().group)')
[[ "$group" =~ ^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$ ]] || { echo "share-extension: bad group" >&2; exit 2; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cat > "$work/entitlements.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>com.apple.security.app-sandbox</key><true/>
	<key>com.apple.security.application-groups</key><array><string>$group</string></array>
</dict>
</plist>
PLIST
identity="${SHARE_EXT_IDENTITY:--}"
if [ "$identity" = - ]; then
  codesign --force --sign - --entitlements "$work/entitlements.plist" "$appex"
else
  codesign --force --sign "$identity" --timestamp --options runtime --entitlements "$work/entitlements.plist" "$appex"
fi
codesign --verify --strict "$appex"
