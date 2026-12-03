#!/bin/bash
# Build the Windows app's voice input worker (main.cpp, docs/decisions/20261203-on-device-dictation-windows.md) into
# desktop/native-build/whisper/:
#   bash native/whisper/build.sh win    windows-x64/mycel-whisper.exe (dist:win; MinGW-w64: x86_64-w64-mingw32-gcc/g++
#                                       on PATH, a cross compiler on a Mac or Linux, or llvm-mingw with mingw32-make in
#                                       Git Bash on Windows: the release and PR jobs install the pinned one with
#                                       scripts/ci/windows-toolchain.ps1)
#   bash native/whisper/build.sh host   this computer's own (tests and benches)
# whisper.cpp is the source the server builds (scripts/linux/downloads.ts, the same tag and sha256), checked before it
# is unpacked. Static, CPU only (AVX2, FMA, F16C: older processors get "unavailable" and the team server), no backend
# plugins, so the one exe is all that ships and the release signs it with the app. Without CMake or the toolchain `win`
# fails: a Windows app never ships without its on-device voice input by accident.
set -euo pipefail
cd "$(dirname "$0")"
command -v cmake >/dev/null || { echo "::error::mycel-whisper: cmake is missing (scripts/ci/windows-toolchain.ps1 installs the pinned one)" >&2; exit 1; }
out=../../native-build/whisper
cache=../../native-build/.cache
mkdir -p "$out" "$cache"
read -r url sum < <(bun -e 'import { LINUX_DOWNLOADS } from "../../../scripts/linux/downloads"; const d = Object.values(LINUX_DOWNLOADS).find((x) => x.tool === "whisper.cpp"); if (!d) process.exit(1); console.log(d.url + " " + d.sha256)')
tgz="$cache/whisper.cpp-$sum.tar.gz"
have() { [ -f "$tgz" ] && [ "$(shasum -a 256 "$tgz" 2>/dev/null | cut -d' ' -f1 || sha256sum "$tgz" | cut -d' ' -f1)" = "$sum" ]; }
if ! have; then curl -fsSL -o "$tgz.part" "$url"; mv "$tgz.part" "$tgz"; fi
have || { echo "mycel-whisper: $url does not have the pinned sha256 $sum" >&2; rm -f "$tgz"; exit 1; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/src"
tar -xzf "$tgz" -C "$work/src" --strip-components=1
common=(-DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_BACKEND_DL=OFF -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF
  -DGGML_BLAS=OFF -DGGML_CUDA=OFF -DGGML_VULKAN=OFF -DGGML_METAL=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=OFF
  -DWHISPER_BUILD_SERVER=OFF -DWHISPER_SDL2=OFF -DWHISPER_CURL=OFF -DWHISPER_SRC="$work/src")
x86=(-DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON)
jobs=$( (nproc || sysctl -n hw.ncpu) 2>/dev/null || echo 4)
case "${1:-host}" in
  win)
    case "$(uname -s)" in
      MINGW*|MSYS*|CYGWIN*)
        command -v x86_64-w64-mingw32-g++ >/dev/null && command -v mingw32-make >/dev/null || { echo "::error::mycel-whisper: no x86_64-w64-mingw32-g++ or mingw32-make on PATH (scripts/ci/windows-toolchain.ps1 installs the pinned llvm-mingw)" >&2; rm -f "$out/windows-x64/mycel-whisper.exe"; exit 1; }
        tc=(-G "MinGW Makefiles" -DCMAKE_C_COMPILER=x86_64-w64-mingw32-gcc -DCMAKE_CXX_COMPILER=x86_64-w64-mingw32-g++) ;;
      *)
        command -v x86_64-w64-mingw32-g++ >/dev/null || { echo "::error::mycel-whisper: no x86_64-w64-mingw32-g++ (MinGW-w64 or llvm-mingw) on PATH" >&2; rm -f "$out/windows-x64/mycel-whisper.exe"; exit 1; }
        tc=(-DCMAKE_SYSTEM_NAME=Windows -DCMAKE_SYSTEM_PROCESSOR=x86_64 -DCMAKE_C_COMPILER=x86_64-w64-mingw32-gcc -DCMAKE_CXX_COMPILER=x86_64-w64-mingw32-g++ -DCMAKE_RC_COMPILER=x86_64-w64-mingw32-windres) ;;
    esac
    cmake -S . -B "$work/b" "${tc[@]}" "${common[@]}" "${x86[@]}" >/dev/null
    cmake --build "$work/b" -j"$jobs" --target mycel-whisper >/dev/null
    mkdir -p "$out/windows-x64"
    cp "$work/b/mycel-whisper.exe" "$out/windows-x64/mycel-whisper.exe"
    [ -s "$out/windows-x64/mycel-whisper.exe" ] || { echo "::error::mycel-whisper: the build made no mycel-whisper.exe" >&2; exit 1; }
    echo "built $out/windows-x64/mycel-whisper.exe" ;;
  host)
    extra=()
    [ "$(uname -m)" = x86_64 ] && extra=("${x86[@]}")
    cmake -S . -B "$work/b" "${common[@]}" ${extra[@]+"${extra[@]}"} >/dev/null
    cmake --build "$work/b" -j"$jobs" --target mycel-whisper >/dev/null
    mkdir -p "$out/host"
    cp "$work/b/mycel-whisper" "$out/host/mycel-whisper"
    echo "built $out/host/mycel-whisper" ;;
  *) echo "usage: build.sh win|host" >&2; exit 2 ;;
esac
