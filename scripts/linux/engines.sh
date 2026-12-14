#!/bin/bash
# The AI engines' download and checks (Claude Code, Codex CLI), one copy for every Linux path that installs one
# (docs/decisions/20261213-engine-swap-on-update.md):
#   - scripts/install-linux.sh sources it (install, update, repair with --engine, and `engines` at an image's first boot);
#   - `mycel-ctl update` runs it as root from the verified bundle (app/<v>/root/engines.sh) or from <base>/root/engines.sh,
#     to stage the engine the app's engines.lock.json pins (native/cmd/mycel-ctl/engines.go).
# The pinned values (address, SHA-256, size; for Codex the archive's member and the SHA-256 and size of that program)
# come from the signed engines.lock.json; the caller reads them. Nothing here writes into the install folder: the caller places the checked file.
# Bash 3.2 compatible (the Go tests run it on macOS too).
#
#   engines.sh fetch NAME ARCH SHA256 SIZE URL MEMBER MEMBER_SHA256 MEMBER_SIZE OUT [CACHE]
#       the program, from the host's read-only engine cache (hosted tenants: CACHE/NAME/<sha12 of the program>/NAME,
#       default /var/cache/mycel-engines) or downloaded from URL (https only), the download's SHA-256 and SIZE checked
#       against the lock. Claude Code: the download is the program (MEMBER, MEMBER_SHA256, MEMBER_SIZE empty). Codex: the
#       download is the release archive; MEMBER is taken out of it and must have MEMBER_SHA256 and MEMBER_SIZE (the
#       program's own, also what a cache copy must have). It must be a Linux ARCH (amd64, arm64) ELF program. Written to
#       OUT (its folder must be root's own); exit 1 and the reason on stderr otherwise.
#   engines.sh version USER PATH
#       the engine's version (x.y.z), run as USER inside bwrap with no network; empty when it cannot run.

ENGINE_CACHE=${ENGINE_CACHE:-/var/cache/mycel-engines}

# eng_die: the caller's die (install-linux.sh exits with its own prefix), else ours
eng_die() {
  if declare -F die >/dev/null; then die "$@"; fi
  echo "engines: $*" >&2
  exit 1
}

# elf_arch FILE: amd64, arm64, none (not ELF), elf32 or elf-<machine>. Read from the ELF header itself: file(1) may not
# be installed yet. machine 0x3e = x86-64, 0xb7 = aarch64
elf_arch() {
  local magic cls mach
  magic=$(od -An -tx1 -N4 "$1" 2>/dev/null | tr -d ' \n')
  [ "$magic" = 7f454c46 ] || { echo none; return; }
  cls=$(od -An -tx1 -j4 -N1 "$1" | tr -d ' \n')
  mach=$(od -An -tx1 -j18 -N2 "$1" | tr -d ' \n')
  [ "$cls" = 02 ] || { echo elf32; return; }
  case "$mach" in 3e00) echo amd64 ;; b700) echo arm64 ;; *) echo "elf-$mach" ;; esac
}

download() {  # url sha256 size out
  local url=$1 sha=$2 size=$3 out=$4 host
  [[ "$url" =~ ^https://[A-Za-z0-9./_+%-]+$ ]] || eng_die "engines.lock.json: bad address $url"
  [[ "$size" =~ ^[1-9][0-9]*$ ]] || eng_die "engines.lock.json: bad size for $url"
  # bounded: a host that does not answer, or a download that stalls, fails here with curl's reason (mycel-enroll tries
  # again and reports it); a slow line still finishes
  curl --proto =https --proto-redir =https --tlsv1.2 -fsSL --retry 3 --connect-timeout 30 --speed-limit 51200 --speed-time 120 \
    --max-filesize "$size" -o "$out" "$url" || { host=${url#https://}; eng_die "downloading $url failed: this server must reach ${host%%/*} over https (curl's reason is above)"; }
  [ "$(sha256sum "$out" | cut -d' ' -f1)" = "$sha" ] || { rm -f "$out"; eng_die "$url: SHA-256 does not match engines.lock.json"; }
  [ "$(wc -c < "$out" | tr -d ' ')" = "$size" ] || { rm -f "$out"; eng_die "$url: size does not match engines.lock.json"; }
}

# sums FILE SHA256 SIZE: the file has that SHA-256 and size
sums() {
  [ "$(sha256sum "$1" | cut -d' ' -f1)" = "$2" ] && [ "$(wc -c < "$1" | tr -d ' ')" = "$3" ]
}

from_cache() {  # name sha256 size file-name out: the host's read-only engine cache (hosted tenants, spec 3.5.2)
  local c="$ENGINE_CACHE/$1/${2:0:12}/$4"
  [ -f "$c" ] && [ ! -L "$c" ] || return 1
  cp "$c" "$5" && sums "$5" "$2" "$3" || { rm -f "$5"; return 1; }
}

# engine_fetch NAME ARCH SHA256 SIZE URL MEMBER MEMBER_SHA256 MEMBER_SIZE OUT: the pinned program at OUT (cache first,
# then the official address); the folder of OUT holds the Codex archive while it is unpacked
engine_fetch() {
  local name=$1 arch=$2 sha=$3 size=$4 url=$5 member=$6 msha=$7 msize=$8 out=$9 work
  work=$(dirname "$out")
  [[ "$sha" =~ ^[0-9a-f]{64}$ ]] || eng_die "engines.lock.json: bad SHA-256 for $name"
  [[ "$size" =~ ^[1-9][0-9]*$ ]] || eng_die "engines.lock.json: bad size for $name"
  case "$name" in
    claude)
      from_cache claude "$sha" "$size" claude "$out" || download "$url" "$sha" "$size" "$out" ;;
    codex)
      # sha256/size are the release archive's; memberSha256/memberSize the program's inside it (the file kept)
      [[ "$member" =~ ^[A-Za-z0-9._][A-Za-z0-9._-]*$ ]] || eng_die "engines.lock.json: bad codex member name"
      [[ "$msha" =~ ^[0-9a-f]{64}$ ]] && [[ "$msize" =~ ^[1-9][0-9]*$ ]] || eng_die "engines.lock.json: codex has no memberSha256 / memberSize (a lock older than this script: run bun scripts/linux/lock-engines.ts)"
      if ! from_cache codex "$msha" "$msize" codex "$out"; then
        download "$url" "$sha" "$size" "$work/codex.tar.gz"
        rm -rf "$work/codex-x"; mkdir -m 700 "$work/codex-x"
        tar -xzf "$work/codex.tar.gz" -C "$work/codex-x" --no-same-owner --no-same-permissions -- "$member" || eng_die "codex: $member not in the release archive"
        [ -f "$work/codex-x/$member" ] && [ ! -L "$work/codex-x/$member" ] || eng_die "codex: $member is not a file"
        mv "$work/codex-x/$member" "$out"; rm -rf "$work/codex-x" "$work/codex.tar.gz"
        sums "$out" "$msha" "$msize" || { rm -f "$out"; eng_die "codex: $member does not match the memberSha256 and memberSize of engines.lock.json"; }
      fi ;;
    *) eng_die "unknown engine \"$name\": the engines are claude (Claude Code) and codex (Codex CLI)" ;;
  esac
  [ "$(elf_arch "$out")" = "$arch" ] || eng_die "engine $name: the download is not a Linux $arch program"
}

# the engine's version, as the engine account (AGT_USER) inside bwrap with no network (root never runs an engine)
engine_version() {  # path
  runuser -u "$AGT_USER" -- /usr/bin/env -i PATH=/usr/bin:/bin bwrap --unshare-all --die-with-parent --new-session \
    --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/bin /bin \
    --ro-bind /etc/ld.so.cache /etc/ld.so.cache --ro-bind "$1" /engine --proc /proc --dev /dev --tmpfs /tmp \
    --setenv HOME /tmp --setenv TMPDIR /tmp --setenv DISABLE_AUTOUPDATER 1 --chdir /tmp -- /engine --version 2>/dev/null \
    | head -n 1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n 1 || true
}

# run as a program (mycel-ctl), not sourced
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  set -euo pipefail
  umask 077
  export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
  case "${1:-}" in
    fetch)
      [ $# -eq 10 ] || [ $# -eq 11 ] || eng_die "usage: engines.sh fetch NAME ARCH SHA256 SIZE URL MEMBER MEMBER_SHA256 MEMBER_SIZE OUT [CACHE]"
      [ $# -eq 10 ] || ENGINE_CACHE=${11}
      case "$3" in amd64|arm64) ;; *) eng_die "bad arch $3" ;; esac
      engine_fetch "$2" "$3" "$4" "$5" "$6" "$7" "$8" "$9" "${10}" ;;
    version)
      [ $# -eq 3 ] || eng_die "usage: engines.sh version USER PATH"
      AGT_USER=$2
      engine_version "$3" ;;
    *) eng_die "usage: engines.sh fetch|version ..." ;;
  esac
fi
