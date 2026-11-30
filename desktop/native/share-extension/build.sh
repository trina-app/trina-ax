#!/bin/bash
# Build the Mac app's Share extension (ShareViewController.swift; docs/decisions/20261130-mac-share-extension.md) into
# desktop/native-build/share/<name>.appex: one universal program (arm64 + x86_64), Swift command line tools only,
# macOS 12 and later (the Electron floor). dist:mac:release runs this before electron-builder, which copies the appex
# into Contents/PlugIns (electron-builder.devid.config.ts mac.extraFiles) and leaves it as it is: electron-builder does
# not sign Contents/PlugIns, so the appex is signed by sign.sh (sandboxed, hardened runtime, timestamp): here, and again
# in the app after the universal merge (electron-builder.devid.config.ts afterPack: @electron/universal writes into every
# Info.plist), and the app's own signature seals it. Notarization then checks it with the app.
#   SHARE_EXT_IDENTITY  the signing identity ("Developer ID Application: Trina Inc. (YWW96288YY)"), in a keychain of the
#                       search list (the release job's, or the keychain-list trick on a Mac); unset: ad-hoc ("-"), which
#                       macOS loads only for local tries
#   VERSION             the app's version (the release job's), else desktop/package.json's
# The App Group (`<team id>.<app id>`, team-prefixed: no provisioning profile on macOS) and the link scheme come from
# desktop/src/common/share-in.ts and shared/src/product.ts, the same ones the app reads.
set -euo pipefail
cd "$(dirname "$0")"
[ "$(uname -s)" = Darwin ] || { echo "share-extension: build on a Mac" >&2; exit 2; }

out=../../native-build/share
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cfg=$(bun -e 'import { macShareExtension } from "../../src/common/share-in"; process.stdout.write(JSON.stringify(macShareExtension()))')
field() { printf '%s' "$cfg" | bun -e "const c = JSON.parse(await Bun.stdin.text()); process.stdout.write(String(c['$1']))"; }
group=$(field group); scheme=$(field scheme); bundle=$(field bundleId); name=$(field displayName); exe=$(field executable)
[[ "$group" =~ ^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$ ]] || { echo "share-extension: bad group" >&2; exit 2; }
[[ "$exe" =~ ^[A-Za-z0-9]+$ ]] || { echo "share-extension: bad executable name" >&2; exit 2; }
version="${VERSION:-$(bun -e 'process.stdout.write((await Bun.file("../../package.json").json()).version)')}"
[[ "$version" =~ ^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,6}(-[0-9A-Za-z.]+)?$ ]] || { echo "share-extension: bad version" >&2; exit 2; }
short="${version%%-*}"

printf 'let appGroup = %s\nlet linkScheme = %s\n' "$(printf '%s' "$group" | bun -e 'process.stdout.write(JSON.stringify(await Bun.stdin.text()))')" "$(printf '%s' "$scheme" | bun -e 'process.stdout.write(JSON.stringify(await Bun.stdin.text()))')" > "$work/config.swift"
for arch in arm64 x86_64; do
  xcrun --sdk macosx swiftc -O -swift-version 5 -parse-as-library -application-extension -target "$arch-apple-macos12.0" \
    ShareViewController.swift "$work/config.swift" -framework Cocoa -framework UniformTypeIdentifiers \
    -Xlinker -e -Xlinker _NSExtensionMain -o "$work/$exe-$arch"
done

appex="$out/$exe.appex"
rm -rf "$out"
mkdir -p "$appex/Contents/MacOS"
lipo -create "$work/$exe-arm64" "$work/$exe-x86_64" -output "$appex/Contents/MacOS/$exe"
chmod 755 "$appex/Contents/MacOS/$exe"
esc() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
cat > "$appex/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleDevelopmentRegion</key><string>en</string>
	<key>CFBundleDisplayName</key><string>$(esc "$name")</string>
	<key>CFBundleExecutable</key><string>$exe</string>
	<key>CFBundleIdentifier</key><string>$(esc "$bundle")</string>
	<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
	<key>CFBundleName</key><string>$(esc "$name")</string>
	<key>CFBundlePackageType</key><string>XPC!</string>
	<key>CFBundleShortVersionString</key><string>$short</string>
	<key>CFBundleVersion</key><string>$version</string>
	<key>CFBundleSupportedPlatforms</key><array><string>MacOSX</string></array>
	<key>LSMinimumSystemVersion</key><string>12.0</string>
	<key>NSExtension</key>
	<dict>
		<key>NSExtensionAttributes</key>
		<dict>
			<key>NSExtensionActivationRule</key>
			<dict>
				<key>NSExtensionActivationSupportsAttachmentsWithMaxCount</key><integer>20</integer>
				<key>NSExtensionActivationSupportsFileWithMaxCount</key><integer>20</integer>
				<key>NSExtensionActivationSupportsImageWithMaxCount</key><integer>20</integer>
				<key>NSExtensionActivationSupportsMovieWithMaxCount</key><integer>20</integer>
				<key>NSExtensionActivationSupportsText</key><true/>
				<key>NSExtensionActivationSupportsWebURLWithMaxCount</key><integer>1</integer>
			</dict>
		</dict>
		<key>NSExtensionPointIdentifier</key><string>com.apple.share-services</string>
		<key>NSExtensionPrincipalClass</key><string>ShareViewController</string>
	</dict>
</dict>
</plist>
PLIST
plutil -lint "$appex/Contents/Info.plist" > /dev/null
bash ./sign.sh "$appex"
lipo -archs "$appex/Contents/MacOS/$exe"
