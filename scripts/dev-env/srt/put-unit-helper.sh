#!/bin/bash
# Put root's mycel-sandbox where a run unit can run it (install-srt.sh; server/src/devenv/srt/config.ts
# SRT_PATHS.unitHelper). The run template hides <base>/root from a run, so a preview's port-forward, a shared chat's
# port-bridge and a connector's forwarder run this copy (QA 2026-12-06: the server's own copy ended with exit 126).
#   put-unit-helper.sh <root's mycel-sandbox> <destination>
# It prints what it did, on stdout, and exits 0: placed (a fresh install), updated (an update brought a new helper),
# fixed (the same bytes with another owner or mode, or not a plain file: a copy made by hand) or same. Exit 3 and
# "missing": there is no helper to copy. Any other exit: it could not put it there (the reason is on stderr).
# The new file goes in under a temporary name and is renamed over the old one, so a forwarder that runs the old one
# keeps running it. Root-owned and 755 when run as root (install-srt.sh); 755 and the caller's otherwise (the tests).
set -euo pipefail
[ $# = 2 ] || { echo "usage: put-unit-helper.sh <source> <destination>" >&2; exit 2; }
src=$1 dest=$2
[ -f "$src" ] || { echo missing; exit 3; }
if [ "$(id -u)" = 0 ]; then own=(-o root -g root); want="0 0 755"; else own=(); want="$(id -u) $(id -g) 755"; fi
# owner, group and mode of a plain file (GNU stat, then BSD stat); '' for a link or anything else
meta() { [ -f "$1" ] && [ ! -L "$1" ] || return 0; stat -c '%u %g %a' "$1" 2>/dev/null || stat -f '%u %g %Lp' "$1"; }
if [ ! -e "$dest" ] && [ ! -L "$dest" ]; then was=placed
elif [ -f "$dest" ] && [ ! -L "$dest" ] && cmp -s "$src" "$dest"; then
  [ "$(meta "$dest")" = "$want" ] && { echo same; exit 0; }
  was=fixed
else was=updated
fi
tmp=$(mktemp "$(dirname "$dest")/.mycel-sandbox.XXXXXX")
trap 'rc=$?; rm -f "$tmp"; exit $rc' EXIT
install ${own[@]+"${own[@]}"} -m 755 "$src" "$tmp"
mv -f "$tmp" "$dest"
trap - EXIT
echo "$was"
