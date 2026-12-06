#!/bin/bash
# Put root's mycel-sandbox where a run unit can run it (install-srt.sh; server/src/devenv/srt/config.ts
# SRT_PATHS.unitHelper). The run template hides <base>/root from a run, so a preview's port-forward, a shared chat's
# port-bridge and a connector's forwarder run this copy (QA 2026-12-06: the server's own copy ended with exit 126).
#   put-unit-helper.sh <root's mycel-sandbox> <destination>
# It prints what it did: placed (a fresh install), updated (an update brought a new helper) or same; exit 3 and
# "missing" when there is no helper to copy. The new file goes in under a temporary name and is renamed over the old
# one, so a forwarder that runs the old one keeps running it. Root-owned and 755 when run as root (install-srt.sh).
set -euo pipefail
[ $# = 2 ] || { echo "usage: put-unit-helper.sh <source> <destination>" >&2; exit 2; }
src=$1 dest=$2
[ -f "$src" ] || { echo missing; exit 3; }
if [ -f "$dest" ] && cmp -s "$src" "$dest"; then echo same; exit 0; fi
if [ -e "$dest" ]; then was=updated; else was=placed; fi
own=()
[ "$(id -u)" != 0 ] || own=(-o root -g root)
tmp=$(mktemp "$(dirname "$dest")/.mycel-sandbox.XXXXXX")
trap 'rc=$?; rm -f "$tmp"; exit $rc' EXIT
install ${own[@]+"${own[@]}"} -m 755 "$src" "$tmp"
mv -f "$tmp" "$dest"
trap - EXIT
echo "$was"
