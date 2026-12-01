#!/bin/bash
# Build the terminal helper (mycel-term, docs/decisions/20261130-desktop-terminal.md) into desktop/native-build/term/:
#   bash native/term/build.sh host    this computer's system and processor (bun build.ts: dev runs and e2e)
#   bash native/term/build.sh mac     darwin-arm64, darwin-x64 and darwin-universal (lipo; the dist:mac* scripts)
#   bash native/term/build.sh win     windows-x64 (dist:win)
#   bash native/term/build.sh linux   linux-x64 and linux-arm64 (dist:linux)
# Folder names use electron-builder's processor names (x64, arm64), so its ${arch} macro finds them. Go only, no cgo:
# every target builds on any computer (lipo for the universal Mac file needs macOS).
set -euo pipefail
cd "$(dirname "$0")"
out=../../native-build/term
command -v go >/dev/null || { echo "mycel-term: Go is needed (https://go.dev/dl/)" >&2; exit 2; }
one() { # <goos> <goarch> <folder> <file>
  mkdir -p "$out/$3"
  CGO_ENABLED=0 GOOS=$1 GOARCH=$2 go build -trimpath -buildvcs=false -ldflags "-s -w" -o "$out/$3/$4" .
  echo "built $out/$3/$4"
}
case "${1:-host}" in
  host)
    os=$(go env GOOS); arch=$(go env GOARCH)
    eb=$([ "$arch" = amd64 ] && echo x64 || echo "$arch")
    one "$os" "$arch" "$os-$eb" "mycel-term$([ "$os" = windows ] && echo .exe || true)" ;;
  mac)
    one darwin arm64 darwin-arm64 mycel-term
    one darwin amd64 darwin-x64 mycel-term
    mkdir -p "$out/darwin-universal"
    lipo -create "$out/darwin-arm64/mycel-term" "$out/darwin-x64/mycel-term" -output "$out/darwin-universal/mycel-term"
    lipo -archs "$out/darwin-universal/mycel-term" ;;
  win) one windows amd64 windows-x64 mycel-term.exe ;;
  linux)
    one linux amd64 linux-x64 mycel-term
    one linux arm64 linux-arm64 mycel-term ;;
  *) echo "usage: build.sh host|mac|win|linux" >&2; exit 2 ;;
esac
