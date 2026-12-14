#!/bin/bash
# Dev environment on srt (docs/research/srt-dev-env.md section 9) for an EXISTING Trina server (Debian 13 or Ubuntu
# 24.04). Run as root.
# It adds:
#   - the packages that the AI's commands use (python3, ffmpeg, chromium, build tools ...) and that srt needs
#     (bubblewrap, socat, ripgrep), and polkitd: the groups core, media, fonts, docrun and devenv of the one list
#     (scripts/system/packages.json; install-linux.sh installs them too, unless --minimal);
#   - node 22 in /opt/trina/node (Debian 13 has node 20; srt needs 22.12 or later, and NODE_USE_ENV_PROXY needs 22.21), the
#     tarball the list pins (version, sha256);
#   - srt in /opt/trina/srt/<version> (the list's version) from the pinned package-lock.json (npm ci --ignore-scripts),
#     root-owned;
#   - the libraries a run has without pip or npm install: the docrun group's Python programs in /opt/trina/python
#     (python-pptx, matplotlib) and node-libs.package-lock.json in /opt/trina/node-libs (pptxgenjs, docx);
#   - /opt/trina/devenv/run-wrap, stdio-bridge.mjs (a connector program's pipes) and mycel-sandbox (root/'s helper, for
#     the run units: a run cannot reach root/), the run template
#     /etc/systemd/system/trina-dev@.service (each run is one instance;
#     docs/DECISIONS.md "Dev environment on srt: runs as template units"), the polkit rule for the run units, the
#     <ID>-devenv.slice with the plan caps;
#   - a drop-in of the server unit: MYCEL_DEV_ENV=1, MYCEL_DEV_ENV_RUNNER=srt (the server does not read it: it marks the
#     file as srt's for uninstall-srt.sh and mycel-ctl update), ReadWritePaths=-<base>/devenv, and an
#     ExecStartPre=+ that makes <base>/devenv, so a new data disk never stops the server.
# Everything that srt or a run executes is outside <base>: the srt settings hide all of <base>.
# The first run restarts the team server, so it ends the running answers. A re-run changes only what changed.
# uninstall-srt.sh removes it again.
#   scripts/dev-env/srt/install-srt.sh [--id mycel] [--image-mode [--documents] | --boot]
# --image-mode: for a template build (scripts/image/customize.sh, in a chroot or container, no running systemd). It
# installs only what does not depend on the team: the packages, node, srt and run-wrap. No polkit rule, slice or
# drop-in, no check of the server unit, nothing started. The dev environment stays off. A later run without
# --image-mode on the team server turns it on, and then has nothing to download.
# --documents (with --image-mode): the Docker image's run kit (docker/Dockerfile; docs/decisions/20261124-doc-kit-docker.md):
# the groups core, media, fonts and docrun only, so the image has what a run builds documents with and not the build
# tools, pip or the browser of the devenv group (git is in core: the server keeps synced folders' history in it). Node, srt, the Python program, the node libraries and run-wrap as usual.
# --boot: for mycel-devenv-boot (scripts/image/files, a hosted team server made from the image). It downloads nothing
# (a missing package, node or srt is a stop), and it restarts the server only when it runs, with --no-block: at boot
# the server waits for this script.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ID=mycel
IMAGE_MODE=0
BOOT=0
DOCUMENTS=0
while [ $# -gt 0 ]; do
  case "$1" in
    --id) ID=${2:?}; shift 2 ;;
    --image-mode) IMAGE_MODE=1; shift ;;
    --boot) BOOT=1; shift ;;
    --documents) DOCUMENTS=1; shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done
cd /
die() { echo "install-srt: STOP: $*" >&2; exit 1; }
say() { echo "install-srt: $*"; }
# a file in a folder the run account may change (a trial's or probe's devenv/rt folder; a live run of that account on an
# update could put a link or a fifo there): read without following a link, a few KiB at most, never waiting
nofollow_read() { timeout 5 dd if="$1" iflag=nofollow,nonblock bs=4096 count=1 status=none 2>/dev/null || true; }
[ "$IMAGE_MODE$BOOT" != 11 ] || die "--image-mode and --boot do not go together"
[ "$DOCUMENTS" = 0 ] || [ "$IMAGE_MODE" = 1 ] || die "--documents is for --image-mode (the Docker image)"

# The one list of packages and programs (scripts/system/packages.json): the packages of the groups core, media, fonts
# and devenv, and the pinned node and srt (group srt). A staged copy of this folder has it in system/ (build-ami.sh, the
# image's /usr/lib/mycel/dev-env/srt), a checkout in scripts/system. Read with jq, which a Trina server has from the
# default groups; only --image-mode installs it when it is missing.
SYSTEM=$HERE/system
[ -f "$SYSTEM/packages.sh" ] || SYSTEM=$HERE/../../system
[ -f "$SYSTEM/packages.sh" ] && [ -f "$SYSTEM/packages.json" ] || die "no system/packages.sh and packages.json for $HERE (scripts/system)"
# shellcheck source=../../system/packages.sh
. "$SYSTEM/packages.sh"
if [ "$IMAGE_MODE" = 1 ]; then pk_need_reader || die "cannot read the list of packages"
else command -v jq >/dev/null || die "jq is missing: apt-get install jq, then run this again"; fi
pk_load "$SYSTEM/packages.json" || die "cannot read $SYSTEM/packages.json"
SRT_VERSION=$(pk_art srt any version) || die "the list has no srt"
[[ "$SRT_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "the list's srt version $SRT_VERSION is not a version"
PKG_GROUPS="core media fonts docrun devenv"
[ "$DOCUMENTS" = 0 ] || PKG_GROUPS="core media fonts docrun"
BASE=/var/lib/$ID
SERVER_UNIT=$ID-server.service
OPT=/opt/trina
SRT_DIR=$OPT/srt/$SRT_VERSION
RULE=/etc/polkit-1/rules.d/60-$ID-devenv.rules
TEMPLATE=/etc/systemd/system/trina-dev@.service
SLICE=/etc/systemd/system/$ID-devenv.slice
DROPIN=/etc/systemd/system/$SERVER_UNIT.d/dev-env.conf
ENT=$BASE/root/dev-env.json
# Server files outside $BASE. server/src/devenv/srt/config.ts serverFilesOutsideBase hides the same list from every
# run (a unit test compares them). Add a file to both places.
SERVER_FILES_OUTSIDE_BASE="/etc/default/$ID"

# root runs these paths, so only root may change them
root_only() { [ ! -L "$1" ] && [ "$(stat -c %u "$1")" = 0 ] && [ -z "$(find "$1" -maxdepth 0 -perm /022)" ]; }
# NEW goes to FILE (mode MODE). True if FILE changed. NEW is gone after the call.
put_changed() {
  if cmp -s "$1" "$3"; then rm -f "$1"; return 1; fi
  install -o root -g root -m "$2" "$1" "$3" || die "cannot write $3"
  rm -f "$1"
}

# ---- look first: nothing below changes the system until every check passes ----
[ "$(id -u)" = 0 ] || die "run as root"
OS=$(. /etc/os-release; echo "$ID $VERSION_ID")
case "$OS" in
  # Ubuntu 24.04: AppArmor needs no profile of its own (srt's apply-seccomp inherits the installer's <ID>-bwrap profile,
  # VM check 2026-11-12). Its systemd 255 gives polkit no unit name for a transient scope; runs are instances of the
  # root-installed template, and StartUnit sends the unit name and the verb on systemd 255 and 257.
  "debian 13"|"ubuntu 24.04") ;;
  *) die "this script is for Debian 13 or Ubuntu 24.04 (found $OS)" ;;
esac
# 1 where AppArmor restricts unprivileged user namespaces (install-linux.sh reads the same file)
RESTRICT_USERNS=$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)
case "$(uname -m)" in x86_64) ARCH=x64 ;; aarch64) ARCH=arm64 ;; *) die "unknown machine $(uname -m)" ;; esac
DISTRO=$(pk_distro) || die "$OS is not in the list of packages"
PLATFORM=$(pk_platform) || die "unknown machine $(uname -m)"
NODE_VERSION=$(pk_art node "$PLATFORM" version) || die "the list has no node for $PLATFORM"
[[ "$NODE_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "the list's node version $NODE_VERSION is not a version"
for f in "$HERE/package.json" "$HERE/package-lock.json" "$HERE/run-wrap" "$HERE/stdio-bridge.mjs" "$HERE/put-unit-helper.sh" "$HERE/srt-full.mjs" "$HERE/srt-tool.mjs" "$HERE/devenv.rules.in" "$HERE/devenv.slice.in" "$HERE/devenv-run.service.in"; do
  [ -f "$f" ] || die "$f is missing"
done
grep -q "\"@anthropic-ai/sandbox-runtime\": \"$SRT_VERSION\"" "$HERE/package.json" || die "package.json does not pin srt $SRT_VERSION"
if [ "$IMAGE_MODE" = 0 ]; then
systemctl cat "$SERVER_UNIT" >/dev/null 2>&1 || die "no $SERVER_UNIT here: this is not a Trina server"
SRV_USER=$(systemctl show -p User --value "$SERVER_UNIT")
[ -n "$SRV_USER" ] && [ "$SRV_USER" != root ] || die "cannot read the server account of $SERVER_UNIT"
[ -d "$BASE/root" ] && root_only "$BASE/root" || die "$BASE/root must belong to root, and only root may write to it"
# one dev environment per machine: the run template names one install's account, base and slice
if [ -f "$TEMPLATE" ] && ! grep -qx "# install=$ID" "$TEMPLATE"; then
  die "$TEMPLATE belongs to another install ($(grep -m1 '^# install=' "$TEMPLATE" || echo unknown)): one dev environment per machine"
fi
[ -f "$BASE/root/install.json" ] || die "no $BASE/root/install.json"

# The plan caps. A hosted team VM must have root/dev-env.json (one team per VM); the server reads the same file.
HOSTED=0
if grep -Eq '"hosted"[[:space:]]*:[[:space:]]*true' "$BASE/root/install.json"; then HOSTED=1; fi
if [ -f "$ENT" ]; then
  root_only "$ENT" || die "$ENT must belong to root, and only root may write to it"
  jq -e '.format == 1 and (.maxRunning|type=="number") and (.cpus|type=="number") and (.memoryMiB|type=="number") and (.pids|type=="number")' "$ENT" >/dev/null \
    || die "$ENT is not a format 1 plan file"
  MEM=$(jq -r .memoryMiB "$ENT"); CPUS=$(jq -r .cpus "$ENT"); PIDS=$(jq -r .pids "$ENT"); MAXRUN=$(jq -r .maxRunning "$ENT")
elif [ "$HOSTED" = 1 ]; then
  die "this team's plan does not include the dev environment (no $ENT)"
else
  # self-hosted: half of the memory and of the CPUs for all runs together
  MEM=$(( $(awk '/^MemTotal:/ {print $2}' /proc/meminfo) / 1024 / 2 )); CPUS=$(( $(nproc) * 50 / 100 )); [ "$CPUS" -ge 1 ] || CPUS=1
  PIDS=1024; MAXRUN=2
fi
CPU_QUOTA=$(awk -v c="$CPUS" 'BEGIN { printf "%d%%", c * 100 }')
TASKS_MAX=$(( PIDS * (2 * MAXRUN + 2) ))
fi

# ---- packages (no apt run when all are there: no network and no dpkg lock needed) ----
# shellcheck disable=SC2086 # group and package names have no spaces
PACKAGES=$(pk_packages "$DISTRO" "$(pk_arch)" $PKG_GROUPS | tr '\n' ' ')
[ -n "${PACKAGES// /}" ] || die "the list has no packages for $DISTRO"
# shellcheck disable=SC2086
MISSING=$(pk_missing $PACKAGES | tr '\n' ' ')
if [ -n "${MISSING// /}" ]; then
  [ "$BOOT" = 0 ] || die "packages missing: $MISSING(--boot downloads nothing; the image should have them)"
  say "packages: $MISSING"
  # shellcheck disable=SC2086
  pk_apt_install -- $PACKAGES || die "apt-get install failed"
fi
dpkg --compare-versions "$(dpkg-query -W -f '${Version}' bubblewrap)" ge 0.8.0 || die "bubblewrap is older than 0.8.0"

# ---- node (pinned tarball) ----
NODE_DIR=$OPT/node-v$NODE_VERSION
if [ ! -x "$NODE_DIR/bin/node" ]; then
  [ "$BOOT" = 0 ] || die "no node $NODE_VERSION in $NODE_DIR (--boot downloads nothing)"
  say "node $NODE_VERSION"
  TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
  NODE_TOP=$(pk_art node "$PLATFORM" dir) && [[ "$NODE_TOP" =~ ^node-v[0-9.]+-linux-[a-z0-9]+$ ]] || die "the list's node has no folder name for $PLATFORM"
  # https only, the list's sha256 and size (a tarball of nodejs.org's SHASUMS256.txt)
  pk_fetch "$(pk_art node "$PLATFORM" url)" "$(pk_art node "$PLATFORM" sha256)" "$(pk_art node "$PLATFORM" size)" "$TMP/node.tar.xz" \
    || die "node tarball: not downloaded, or not the one the list pins"
  install -d -o root -g root -m 755 "$OPT"
  tar -xJf "$TMP/node.tar.xz" -C "$TMP"
  [ -d "$TMP/$NODE_TOP" ] || die "node tarball: no $NODE_TOP in it"
  rm -rf "$NODE_DIR"; mv "$TMP/$NODE_TOP" "$NODE_DIR"
  chown -R root:root "$NODE_DIR"; chmod -R go-w "$NODE_DIR"
fi
ln -sfn "$NODE_DIR" "$OPT/node"
"$OPT/node/bin/node" -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||a===22&&b>=21?0:1)' || die "node is older than 22.21"

# ---- uv and uvx (pinned tarball, the list's sha256 and size) in /opt/trina/uv: the PATH of a run (srt/config.ts) ----
UV_VERSION=$(pk_art uv "$PLATFORM" version) || die "the list has no uv for $PLATFORM"
[[ "$UV_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "the list's uv version $UV_VERSION is not a version"
UV_DIR=$OPT/uv-$UV_VERSION
if [ ! -x "$UV_DIR/uv" ] || [ ! -x "$UV_DIR/uvx" ]; then
  if [ "$BOOT" = 1 ]; then
    # an older image has no uv and --boot downloads nothing: the server runs without uvx until the next image or update
    say "note: no uv $UV_VERSION in $UV_DIR (--boot downloads nothing); a pasted uvx command will not run here"
  else
    say "uv $UV_VERSION"
    UVTMP=$(mktemp -d); trap 'rm -rf "${TMP:-}" "$UVTMP"' EXIT
    UV_TOP=$(pk_art uv "$PLATFORM" dir) && [[ "$UV_TOP" =~ ^uv-[a-z0-9_]+-unknown-linux-gnu$ ]] || die "the list's uv has no folder name for $PLATFORM"
    pk_fetch "$(pk_art uv "$PLATFORM" url)" "$(pk_art uv "$PLATFORM" sha256)" "$(pk_art uv "$PLATFORM" size)" "$UVTMP/uv.tar.gz" \
      || die "uv tarball: not downloaded, or not the one the list pins"
    tar -xzf "$UVTMP/uv.tar.gz" -C "$UVTMP"
    [ -x "$UVTMP/$UV_TOP/uv" ] && [ -x "$UVTMP/$UV_TOP/uvx" ] || die "uv tarball: no uv and uvx in $UV_TOP"
    install -d -o root -g root -m 755 "$OPT"
    rm -rf "$UV_DIR"; mkdir "$UV_DIR"
    install -o root -g root -m 755 "$UVTMP/$UV_TOP/uv" "$UVTMP/$UV_TOP/uvx" "$UV_DIR/"
    chown root:root "$UV_DIR"; chmod 755 "$UV_DIR"
  fi
fi
if [ -x "$UV_DIR/uv" ]; then
  ln -sfn "uv-$UV_VERSION" "$OPT/uv"
  [ "$("$OPT/uv/uvx" --version | awk '{print $2}')" = "$UV_VERSION" ] || die "uvx does not answer --version $UV_VERSION"
  for old in "$OPT"/uv-*/; do old=${old%/}; [ "$old" = "$UV_DIR" ] || rm -rf "$old"; done
fi

# ---- srt (pinned lockfile, no install scripts) ----
if [ ! -f "$SRT_DIR/cli.js" ] || ! cmp -s "$HERE/package-lock.json" "$SRT_DIR/package-lock.json"; then
  [ "$BOOT" = 0 ] || die "no srt $SRT_VERSION in $SRT_DIR (--boot downloads nothing)"
  say "srt $SRT_VERSION"
  NEW=$(mktemp -d "$OPT/srt/.new.XXXXXX" 2>/dev/null || { install -d -m 755 "$OPT/srt"; mktemp -d "$OPT/srt/.new.XXXXXX"; })
  cp "$HERE/package.json" "$HERE/package-lock.json" "$NEW/"
  ( cd "$NEW" && HOME=/root PATH="$OPT/node/bin:/usr/bin:/bin" npm ci --ignore-scripts --omit=dev --no-audit --no-fund --cache "$NEW/.npm" >/dev/null ) || die "npm ci failed"
  rm -rf "$NEW/.npm"
  ln -sfn node_modules/@anthropic-ai/sandbox-runtime/dist/cli.js "$NEW/cli.js"
  chown -R root:root "$NEW"; chmod -R go-w "$NEW"; chmod 755 "$NEW"
  rm -rf "$SRT_DIR"; mv "$NEW" "$SRT_DIR"
fi
# Full internet of one person (srt-full.mjs): srt's CLI with an ask callback that allows every host not denied
T=$(mktemp); cp "$HERE/srt-full.mjs" "$T"; put_changed "$T" 644 "$SRT_DIR/full.mjs" || true
"$OPT/node/bin/node" "$SRT_DIR/full.mjs" --self-test >/dev/null || die "full.mjs does not refuse addresses and local names"
# a team CLI tool's run (srt-tool.mjs, server/src/devenv/team-cli/run.ts): the proxy sets the team token's header only
# for the tool's own API calls; the token comes over a one-shot socket, never the environment
T=$(mktemp); cp "$HERE/srt-tool.mjs" "$T"; put_changed "$T" 644 "$SRT_DIR/tool.mjs" || true
"$OPT/node/bin/node" "$SRT_DIR/tool.mjs" --self-test >/dev/null || die "tool.mjs does not refuse what a team CLI tool may not call"
[ -x "$SRT_DIR/node_modules/@anthropic-ai/sandbox-runtime/vendor/seccomp/$ARCH/apply-seccomp" ] || die "srt has no apply-seccomp for $ARCH"
[ "$("$OPT/node/bin/node" "$SRT_DIR/cli.js" --version)" = "$SRT_VERSION" ] || die "srt does not answer --version $SRT_VERSION"
# an older srt folder goes only when no scope uses it
for old in "$OPT"/srt/*/; do
  old=${old%/}; [ "$old" = "$SRT_DIR" ] && continue
  if ! grep -qs "$old/" /proc/[0-9]*/cmdline 2>/dev/null; then rm -rf "$old"; else say "kept $old: a run still uses it"; fi
done

# ---- the libraries a run has without pip or npm install (docs/decisions/20261121-box-python-libs.md) ----
# Python: the Python programs of the groups (docrun: python-pptx (python-pptx: a venv with the system's site-packages, first on a run's PATH;
# pinned wheels by sha256). Node: pptxgenjs and docx from node-libs.package-lock.json (next to this file) in /opt/trina/node-libs/<sha12>
# (NODE_PATH of a run). Without them a run still works (python3 and node without these libraries): a failure is a note.
# shellcheck disable=SC2086 # group names have no spaces
for PY in $(pk_pythons $PKG_GROUPS); do
  if [ "$BOOT" = 1 ] && [ ! -e "$OPT/python/$PY/current" ]; then say "note: no python $PY (--boot downloads nothing)"; continue; fi
  if PYPATH=$(pk_python_install "$OPT/python/$PY" "$PY"); then say "python: $PY $(pk_py "$PY" version) ($PYPATH)"
  else [ "$DOCUMENTS" = 0 ] || die "python $PY not installed (--documents: the image's runs need it)"; say "note: python $PY not installed; a run's python3 has the system's libraries only"; fi
done
if [ -f "$HERE/node-libs.package-lock.json" ] && [ -f "$HERE/node-libs.package.json" ]; then
  NL_KEY=$(pk_sha256 "$HERE/node-libs.package-lock.json" | cut -c1-12); NL_DIR=$OPT/node-libs/$NL_KEY
  if [ ! -f "$NL_DIR/.done" ] && [ "$BOOT" = 0 ]; then
    say "node libraries ($NL_KEY)"
    install -d -o root -g root -m 755 "$OPT/node-libs"
    NEW=$(mktemp -d "$OPT/node-libs/.new.XXXXXX")
    cp "$HERE/node-libs.package.json" "$NEW/package.json"; cp "$HERE/node-libs.package-lock.json" "$NEW/package-lock.json"
    if ( cd "$NEW" && HOME=/root PATH="$OPT/node/bin:/usr/bin:/bin" npm ci --ignore-scripts --omit=dev --no-audit --no-fund --cache "$NEW/.npm" >/dev/null ); then
      rm -rf "$NEW/.npm"; touch "$NEW/.done"; chown -R root:root "$NEW"; chmod -R a+rX,go-w "$NEW"
      rm -rf "$NL_DIR"; mv "$NEW" "$NL_DIR"
    else rm -rf "$NEW"; [ "$DOCUMENTS" = 0 ] || die "npm ci of the node libraries failed (--documents: the image's runs need them)"; say "note: npm ci of the node libraries failed; a run's node has no extra libraries"; fi
  fi
  if [ -f "$NL_DIR/.done" ]; then
    ln -sfn "$NL_KEY" "$OPT/node-libs/current"
    for old in "$OPT"/node-libs/*/; do old=${old%/}; [ -L "$old" ] || [ "${old##*/}" = "$NL_KEY" ] || rm -rf "$old"; done
  fi
fi

# the run account may give a second name only to its own files when this is 1 (the default): the ACL passes never open a
# file with more than one name, the kernel's limit is the first wall (security review of #1187)
[ "$(cat /proc/sys/fs/protected_hardlinks 2>/dev/null)" = 1 ] || say "warning: fs.protected_hardlinks is not 1: set it (sysctl -w fs.protected_hardlinks=1 and in /etc/sysctl.d), the dev environment's run account should link only its own files"

# ---- run-wrap, then (not in image mode) the polkit rule, the slice and the run template ----
install -d -o root -g root -m 755 "$OPT/devenv"
T=$(mktemp); cp "$HERE/run-wrap" "$T"; put_changed "$T" 755 "$OPT/devenv/run-wrap" || true
# the stdio bridge of a program that runs as a connector (server/src/devenv/srt/stdio.ts): read by the run's node
T=$(mktemp); cp "$HERE/stdio-bridge.mjs" "$T"; put_changed "$T" 644 "$OPT/devenv/stdio-bridge.mjs" || true
# the mycel-sandbox helper that a run unit runs (a preview's port-forward and port-bridge, a connector's forwarder;
# server/src/devenv/srt/config.ts SRT_PATHS.unitHelper). Never root/'s own copy: the run template hides $BASE/root from a
# run (InaccessiblePaths), and a unit that runs it ends with exit 126 (QA 2026-12-06). mycel-ctl update runs this script
# again when an update brings a new root/mycel-sandbox, so the copy follows it
# (put-unit-helper.sh: a fresh install places it, an update with a new helper replaces it by rename; tests/unit run it)
# Exit 3 is only "no root/mycel-sandbox"; any other failure (mktemp, install, mv: a full or read-only disk) stops here
HELPER_RC=0
HELPER_DID=$(bash "$HERE/put-unit-helper.sh" "$BASE/root/mycel-sandbox" "$OPT/devenv/mycel-sandbox" 2>&1) || HELPER_RC=$?
case "$HELPER_RC:$HELPER_DID" in
  0:placed|0:updated|0:fixed) say "the run units' helper: $HELPER_DID $OPT/devenv/mycel-sandbox" ;;
  0:same) ;;
  3:missing) [ "$IMAGE_MODE" = 1 ] || say "warning: no $BASE/root/mycel-sandbox: previews and programs on the team server cannot start until an update brings it" ;;
  *) die "could not put the run units' helper in $OPT/devenv/mycel-sandbox (exit $HELPER_RC): ${HELPER_DID//$'\n'/ }" ;;
esac
if [ "$IMAGE_MODE" = 1 ]; then
  say "image mode done: srt $SRT_VERSION, node $NODE_VERSION, run-wrap. The dev environment is not turned on"
  exit 0
fi

# ---- where AppArmor restricts user namespaces: bwrap must work as the server account ----
# srt runs /usr/bin/bwrap, which install-linux.sh step 4 gives the <ID>-bwrap profile; srt's apply-seccomp inherits it.
# This script adds no profile (a second profile on one path cancels the first). The srt probe below checks the rest.
if [ "$RESTRICT_USERNS" = 1 ]; then
  runuser -u "$SRV_USER" -- bwrap --unshare-user --ro-bind / / true >/dev/null 2>&1 \
    || die "bwrap cannot make a user namespace as $SRV_USER: AppArmor needs a profile for /usr/bin/bwrap (install-linux.sh writes /etc/apparmor.d/$ID-bwrap)"
fi
# the dev environment's run account (below): one per machine, like the template
RUN_USER=axrun

install -d -o root -g root -m 755 /etc/polkit-1/rules.d
T=$(mktemp); sed "s/@SRV_USER@/$SRV_USER/g" "$HERE/devenv.rules.in" > "$T"
RULE_CHANGED=0; put_changed "$T" 644 "$RULE" && RULE_CHANGED=1
T=$(mktemp); sed -e "s/@ID@/$ID/g" -e "s/@MEMORY_MAX@/${MEM}M/" -e "s/@CPU_QUOTA@/$CPU_QUOTA/" -e "s/@TASKS_MAX@/$TASKS_MAX/" "$HERE/devenv.slice.in" > "$T"
SLICE_CHANGED=0; put_changed "$T" 644 "$SLICE" && SLICE_CHANGED=1
install -d -o "$SRV_USER" -g "$SRV_USER" -m 700 "$BASE/devenv" "$BASE/devenv/run" "$BASE/devenv/rt"

# ---- the run account (docs/decisions/20261202-devenv-run-account.md): runs are $RUN_USER, not the server account ----
# A run that escapes srt then reaches the team files and its own folders (POSIX ACLs that root sets with mycel-ctl
# devenv-acl), never data/, secrets/, config/ or the engine's folders. Nothing to answer: the account, the ACLs, a trial
# run and the switch happen here, on a new install and on the update that brings this file. When the team folder takes
# no ACLs, or a step fails before the switch, the runs stay the server account (the template as before) with a note.
RUN_MODE=run
RUN_WHY=""
CTL=$BASE/root/mycel-ctl
SRV_UID=$(id -u "$SRV_USER"); SRV_GID=$(id -g "$SRV_USER")
AGT_USER=$(jq -r '.agentUser // empty' "$BASE/root/install.json" 2>/dev/null || true)
ensure_run_account() {
  local st uid shell
  [ "$RUN_USER" != "$SRV_USER" ] && [ "$RUN_USER" != "${AGT_USER:-}" ] || { RUN_WHY="$RUN_USER is the server or the engine account"; return 1; }
  if getent passwd "$RUN_USER" >/dev/null; then
    # an existing account is only checked, never changed (install-linux.sh's rule)
    uid=$(id -u "$RUN_USER"); shell=$(getent passwd "$RUN_USER" | cut -d: -f7)
    [ "$uid" -ge 100 ] && [ "$uid" -le 999 ] || { RUN_WHY="$RUN_USER exists with uid $uid outside the system range"; return 1; }
    case "$shell" in /usr/sbin/nologin|/sbin/nologin|/usr/bin/false|/bin/false) ;; *) RUN_WHY="$RUN_USER exists with the login shell $shell"; return 1 ;; esac
    st=$(passwd -S "$RUN_USER" 2>/dev/null | awk '{print $2}')
    case "$st" in L|LK) ;; *) RUN_WHY="$RUN_USER exists with a usable password"; return 1 ;; esac
  else
    getent group "$RUN_USER" >/dev/null || groupadd --system "$RUN_USER" || { RUN_WHY="could not create group $RUN_USER"; return 1; }
    useradd --system --gid "$RUN_USER" --home-dir /nonexistent --shell /usr/sbin/nologin --no-create-home \
      --comment "Trina dev environment runs ($ID)" "$RUN_USER" || { RUN_WHY="could not create account $RUN_USER"; return 1; }
    passwd -l "$RUN_USER" >/dev/null 2>&1 || true
    say "created system account $RUN_USER ($(id -u "$RUN_USER"))"
  fi
  # its own primary group and no other: nothing of the server's or the engine's reaches it through a group
  [ "$(id -gn "$RUN_USER")" = "$RUN_USER" ] && [ "$(id -Gn "$RUN_USER")" = "$RUN_USER" ] || { RUN_WHY="$RUN_USER is in other groups ($(id -Gn "$RUN_USER"))"; return 1; }
  loginctl disable-linger "$RUN_USER" >/dev/null 2>&1 || true
}
CTL_HELP=$([ -x "$CTL" ] && "$CTL" devenv-acl --help 2>&1 || true)
if ! grep -q 'run-uid' <<< "$CTL_HELP"; then RUN_MODE=server; RUN_WHY="root/mycel-ctl has no devenv-acl (an older kit)"
# root's passes tell a live run from a gone one by its cgroup under /sys/fs/cgroup: the unified hierarchy only
elif [ "$(stat -fc %T /sys/fs/cgroup 2>/dev/null)" != cgroup2fs ]; then RUN_MODE=server; RUN_WHY="the host has no unified cgroup hierarchy (cgroup v2) at /sys/fs/cgroup"
elif ! ensure_run_account; then RUN_MODE=server
elif ! PROBE_OUT=$("$CTL" devenv-acl probe --base "$BASE" --run-uid "$(id -u "$RUN_USER")" --server-uid "$SRV_UID" --server-gid "$SRV_GID" 2>&1); then
  RUN_MODE=server; RUN_WHY="mycel-ctl devenv-acl probe: ${PROBE_OUT//$'\n'/ } (the team folder must take POSIX ACLs)"
fi
if [ "$RUN_MODE" = server ] && grep -qsx "User=$RUN_USER" "$TEMPLATE"; then
  # runs are the run account already: they never go back to the server account (review of bee24b28); they may fail
  # until this is put right
  say "warning: $RUN_WHY; runs stay $RUN_USER"; RUN_MODE=run
fi
TEMPLATE_WAS=$(mktemp); HAD_TEMPLATE=0
[ -f "$TEMPLATE" ] && cp "$TEMPLATE" "$TEMPLATE_WAS" && HAD_TEMPLATE=1
# render: the template for this mode. Server mode: the run is the server account and root sets no ACL
render_template() {  # mode out
  if [ "$1" = run ]; then
    sed -e "s#@ID@#$ID#g" -e "s#@RUN@#$RUN_USER#g" -e "s#@RUN_UID@#$RUN_UID#g" -e "s#@SRV_UID@#$SRV_UID#g" -e "s#@SRV_GID@#$SRV_GID#g" \
      -e "s#@BASE@#$BASE#g" "$HERE/devenv-run.service.in" > "$2"
  else
    sed -e '/devenv-acl/d' -e "s#@ID@#$ID#g" -e "s#@RUN@#$SRV_USER#g" -e "s#@RUN_UID@#0#g" -e "s# @SRV_UID@\$##" \
      -e "s#@SRV_UID@#$SRV_UID#g" -e "s#@SRV_GID@#$SRV_GID#g" -e "s#@BASE@#$BASE#g" "$HERE/devenv-run.service.in" > "$2"
  fi
}
# a step after the switch failed: the template it replaced goes back (runs as before), then stop
switch_back() {
  if [ "$HAD_TEMPLATE" = 1 ]; then install -o root -g root -m 644 "$TEMPLATE_WAS" "$TEMPLATE"; else rm -f "$TEMPLATE"; fi
  systemctl daemon-reload
  # runs of the run account that started meanwhile: what they made goes back to the server account, and the run
  # account's entries close (the runs are the server account again)
  if ! grep -qsx "User=$RUN_USER" "$TEMPLATE" && [ -n "${RUN_UID:-}" ] && [ "${RUN_UID:-0}" != 0 ]; then
    "$CTL" devenv-acl giveback-all --base "$BASE" --run-uid "$RUN_UID" --server-uid "$SRV_UID" --server-gid "$SRV_GID" >/dev/null 2>&1 || true
    rm -f "$BASE/root/devenv-acl.json"
  fi
  [ ! -f "$BASE/root/firewall.conf.json" ] || "$CTL" firewall apply --base "$BASE" >/dev/null 2>&1 || true
  die "$*; the run template went back to what it was"
}
if [ "$RUN_MODE" = run ]; then
  RUN_UID=$(id -u "$RUN_USER")
  ACL_IDS=(--base "$BASE" --run-uid "$RUN_UID" --server-uid "$SRV_UID" --server-gid "$SRV_GID")
  # the first switch: the runs that are still the server account end first, so none of them can plant a link or a hard
  # link while root sets the ACLs (review finding 1; the walk never follows one anyway). The server restarts below.
  if ! grep -qsx "User=$RUN_USER" "$TEMPLATE"; then
    for u in $(systemctl list-units --all --plain --no-legend 'trina-dev@*.service' | awk '{print $1}'); do
      say "stopping $u (a run of the server account, before the switch to $RUN_USER)"; systemctl stop "$u" || true
    done
  fi
  # the whole team folder once, then again only when the run account's uid changed (root/devenv-acl.json)
  MARK=$BASE/root/devenv-acl.json
  if [ "$(jq -r '.runUid // empty' "$MARK" 2>/dev/null || true)" != "$RUN_UID" ] || [ "$(jq -r '.serverUid // empty' "$MARK" 2>/dev/null || true)" != "$SRV_UID" ]; then
    say "the team folder's ACLs for $RUN_USER (once; a large team folder takes a while)"
    if ACL_OUT=$("$CTL" devenv-acl setup "${ACL_IDS[@]}" 2>&1); then
      T=$(mktemp); printf '{"format":1,"runUid":%s,"serverUid":%s}\n' "$RUN_UID" "$SRV_UID" > "$T"; install -o root -g root -m 644 "$T" "$MARK"; rm -f "$T"
      say "$(tail -n 1 <<< "$ACL_OUT")"
    else
      if grep -qsx "User=$RUN_USER" "$TEMPLATE"; then
        # runs are the run account already: they stay so (a run of that account can make a walk note a problem)
        say "warning: setting the ACLs reported: $(tail -n 3 <<< "$ACL_OUT" | tr '\n' ' '); runs stay $RUN_USER"
      else
        RUN_MODE=server; RUN_WHY="setting the ACLs failed: $(tail -n 3 <<< "$ACL_OUT" | tr '\n' ' ')"
      fi
    fi
  fi
fi
if [ "$RUN_MODE" = run ]; then
  # a trial run with the new template, under a name of its own (a runtime unit: nothing stays): as $RUN_USER it reads
  # a file the server made, writes its output, and cannot see data/; its files go back to the server account after
  TU=trina-dev-trial@.service
  PID16=$(head -c 4096 /dev/urandom | tr -dc 'a-z0-9' | head -c 16); [ ${#PID16} = 16 ] || PID16=0000000000000000
  TD=$BASE/devenv/rt/$PID16
  install -d -o "$SRV_USER" -g "$SRV_USER" -m 700 "$TD"
  runuser -u "$SRV_USER" -- sh -c "umask 077; printf trial-in > '$TD/in'; : > '$TD/out'"
  printf '%s\0' trina-run-1 "$TD" "$TD/out" "$TD/out" "$TD/exit" 0 /bin/sh -c \
    "id -un; cat in; echo; ls '$BASE/team' >/dev/null && echo TEAM-OK; ls '$BASE/data' >/dev/null 2>&1 && echo DATA-OPEN; cat '$BASE/devenv/run/trial-$PID16' >/dev/null 2>&1 || echo ARGS-SHUT; echo made > mine" \
    > "$BASE/devenv/run/$PID16.args"
  # another run's file in devenv/run: the run account must not read it
  runuser -u "$SRV_USER" -- sh -c "umask 077; printf x > '$BASE/devenv/run/trial-$PID16'"
  chown "$SRV_USER:$SRV_USER" "$BASE/devenv/run/$PID16.args"; chmod 600 "$BASE/devenv/run/$PID16.args"
  T=$(mktemp); render_template run "$T"
  sed -e "s#^Slice=.*#Slice=$ID-devenv.slice#" "$T" > "/run/systemd/system/$TU"; rm -f "$T"
  systemctl daemon-reload
  TRIAL=""
  if timeout 120 systemctl start --wait "trina-dev-trial@$PID16.service" 2>/dev/null; then
    TRIAL=$(nofollow_read "$TD/out")
  fi
  systemctl reset-failed "trina-dev-trial@$PID16.service" >/dev/null 2>&1 || true
  rm -f "/run/systemd/system/$TU" "$BASE/devenv/run/$PID16.args" "$BASE/devenv/run/trial-$PID16"; systemctl daemon-reload
  OWN_EXIT=$(stat -c %U "$TD/exit" 2>/dev/null || echo none); OWN_MINE=$(stat -c %U "$TD/mine" 2>/dev/null || echo none)
  EXIT_CODE=$(nofollow_read "$TD/exit")
  rm -rf --one-file-system "$TD"
  if [ "$EXIT_CODE" != 0 ] || ! grep -qx "$RUN_USER" <<< "$TRIAL" || ! grep -qx trial-in <<< "$TRIAL" || ! grep -qx TEAM-OK <<< "$TRIAL" \
     || grep -qx DATA-OPEN <<< "$TRIAL" || ! grep -qx ARGS-SHUT <<< "$TRIAL" || [ "$OWN_EXIT" != "$SRV_USER" ] || [ "$OWN_MINE" != "$SRV_USER" ]; then
    TRIAL_WHY="the trial run as $RUN_USER did not do what a run must (exit ${EXIT_CODE:-none}, files of ${OWN_EXIT}/${OWN_MINE}: ${TRIAL//$'\n'/ | })"
    if grep -qsx "User=$RUN_USER" "$TEMPLATE"; then
      # runs are the run account already: a failed trial on an update never hands them back to the server account (a
      # live run of the run account can spoil the trial's files; review of #951 MEDIUM E). The template stays; the
      # probe below still checks that a run unit starts
      say "warning: $TRIAL_WHY; runs stay $RUN_USER"
    else
      RUN_MODE=server; RUN_WHY=$TRIAL_WHY
    fi
  fi
fi
if [ "$RUN_MODE" != run ] && [ -n "${RUN_UID:-}" ] && [ "${RUN_UID:-0}" != 0 ]; then
  # the switch did not happen (the ACLs or the trial failed): the run account's entries close and the mark goes, so the
  # next try walks the whole team folder again instead of trusting a pass that may not have finished
  "$CTL" devenv-acl giveback-all --base "$BASE" --run-uid "$RUN_UID" --server-uid "$SRV_UID" --server-gid "$SRV_GID" >/dev/null 2>&1 || true
  rm -f "$BASE/root/devenv-acl.json"
fi
[ "$RUN_MODE" = run ] || say "note: runs stay the server account $SRV_USER: $RUN_WHY. Run this script again to retry"
RUN_UID=${RUN_UID:-0}
T=$(mktemp); render_template "$RUN_MODE" "$T"
TEMPLATE_CHANGED=0; put_changed "$T" 644 "$TEMPLATE" && TEMPLATE_CHANGED=1
# the engine firewall sends the run account's packets through server_out, like the server's (review finding 3): it
# reads the template's run-uid line. It loads BEFORE systemd reads the new template (daemon-reload), so no run of the
# run account starts without its line (security review M4)
if [ "$TEMPLATE_CHANGED" = 1 ] && [ -f "$BASE/root/firewall.conf.json" ]; then
  FW_OUT=$("$CTL" firewall apply --base "$BASE" 2>&1) || switch_back "the engine firewall did not load with the run account: $(tail -n 2 <<< "$FW_OUT" | tr '\n' ' ')"
fi
systemctl daemon-reload
[ "$RULE_CHANGED" = 0 ] || systemctl try-restart polkit.service || true
[ "$SLICE_CHANGED" = 0 ] || say "devenv slice: MemoryMax=${MEM}M CPUQuota=$CPU_QUOTA TasksMax=$TASKS_MAX"
# the runs of an older install were scopes; the new rule does not let the server stop them, so root stops them here
for u in $(systemctl list-units --all --plain --no-legend 'trina-dev-*.scope' | awk '{print $1}'); do
  say "stopping $u (a run of the older scope runner)"; systemctl stop "$u" || true; systemctl reset-failed "$u" 2>/dev/null || true
done

# ---- check: the server account can run an instance of the template, and nothing else. This comes before the server
# drop-in, so a failed check leaves the dev environment off ----
PROBE=$(head -c 4096 /dev/urandom | tr -dc 'a-z0-9' | head -c 16)
[ ${#PROBE} = 16 ] || PROBE=0000000000000000
PU=trina-dev@$PROBE.service
PARGS=$BASE/devenv/run/$PROBE.args
# the exit file in the probe's own folder of devenv/rt: a run of the run account cannot write devenv/run
install -d -o "$SRV_USER" -g "$SRV_USER" -m 700 "$BASE/devenv/rt/$PROBE"
PEXIT=$BASE/devenv/rt/$PROBE/exit
# the arguments file as the server writes it (run-wrap --unit): folder /, no output, no environment, /bin/true
printf '%s\0' trina-run-1 / /dev/null /dev/null "$PEXIT" 0 /bin/true > "$PARGS"
chown "$SRV_USER:$SRV_USER" "$PARGS"; chmod 600 "$PARGS"
probe_fail() { rm -f "$PARGS"; rm -rf --one-file-system "$BASE/devenv/rt/$PROBE"; [ "$TEMPLATE_CHANGED" = 0 ] && die "$*"; switch_back "$*"; }
runuser -u "$SRV_USER" -- systemctl set-property --runtime --no-ask-password "$PU" MemoryMax=64M TasksMax=16 \
  || probe_fail "the server account cannot set the limits of a run unit: check $RULE and polkitd"
runuser -u "$SRV_USER" -- timeout 60 systemctl start --wait --no-ask-password "$PU" \
  || probe_fail "the server account cannot start a run unit ($PU): check $RULE, $TEMPLATE and polkitd"
[ "$(nofollow_read "$PEXIT")" = 0 ] || probe_fail "a run unit did not run run-wrap: journalctl -u $PU"
rm -f "$PARGS"; rm -rf --one-file-system "$BASE/devenv/rt/$PROBE"
if runuser -u "$SRV_USER" -- systemd-run --quiet --no-ask-password --unit="trina-dev-$PROBE.service" -- /bin/true 2>/dev/null; then
  probe_fail "the server account can start a transient .service: the polkit rule is too wide"
fi
if runuser -u "$SRV_USER" -- systemctl restart --no-ask-password "$PU" 2>/dev/null; then
  probe_fail "the server account can restart a run unit: the polkit rule is too wide"
fi
# where AppArmor restricts user namespaces: one command through srt as the server account, with no_new_privs as in the
# server unit (NoNewPrivileges=yes). It fails when apply-seccomp cannot make its nested user namespace.
RUNS_AS=$SRV_USER; [ "$RUN_MODE" = server ] || RUNS_AS=$RUN_USER
if [ "$RESTRICT_USERNS" = 1 ]; then
  PD=$(mktemp -d); chmod 755 "$PD"; install -d -o "$RUNS_AS" -g "$RUNS_AS" -m 700 "$PD/tmp"
  printf '%s\n' '{"network":{"allowedDomains":[],"deniedDomains":[]},"filesystem":{"denyRead":[],"allowWrite":[],"denyWrite":[]}}' > "$PD/settings.json"
  chmod 644 "$PD/settings.json"
  if ! OUT=$(cd "$PD/tmp" && setpriv --no-new-privs runuser -u "$RUNS_AS" -- env -i PATH=/usr/bin:/bin HOME="$PD/tmp" TMPDIR="$PD/tmp" \
      "$OPT/node/bin/node" "$SRT_DIR/cli.js" -s "$PD/settings.json" -c 'echo srt-ok' 2>&1) || ! grep -qx srt-ok <<< "$OUT"; then
    rm -rf "$PD"
    probe_fail "a command in srt failed as $RUNS_AS (AppArmor: check aa-status for $ID-bwrap): ${OUT//$'\n'/ | }"
  fi
  rm -rf "$PD"
  say "a command in srt ran as $RUNS_AS (user namespaces restricted by AppArmor)"
fi

# ---- the server unit: flags and the writable devenv folder ----
IMDS=
if grep -qs 'Amazon EC2' /sys/class/dmi/id/board_vendor /sys/class/dmi/id/sys_vendor; then IMDS=" MYCEL_DEV_ENV_IMDS=1"; fi
install -d -o root -g root -m 755 "$(dirname "$DROPIN")"
T=$(mktemp)
cat > "$T" <<EOF
# Trina dev environment on srt (scripts/dev-env/srt/install-srt.sh). Remove with uninstall-srt.sh.
[Service]
Environment=MYCEL_DEV_ENV=1 MYCEL_DEV_ENV_RUNNER=srt$IMDS
ReadWritePaths=-$BASE/devenv
ExecStartPre=+/usr/bin/install -d -o $SRV_USER -g $SRV_USER -m 700 $BASE/devenv
EOF
DROPIN_CHANGED=0; put_changed "$T" 644 "$DROPIN" && DROPIN_CHANGED=1
[ "$DROPIN_CHANGED" = 0 ] || systemctl daemon-reload

# a new template (the switch to the run account) restarts the server too: its dev servers and jobs of the old account
# end cleanly instead of finishing under a template that changed
if [ "$DROPIN_CHANGED" = 1 ] || [ "$TEMPLATE_CHANGED" = 1 ]; then
  if [ "$BOOT" = 0 ]; then
    say "restarting $SERVER_UNIT (running answers end)"
    systemctl restart "$SERVER_UNIT"
  elif systemctl is-active -q "$SERVER_UNIT"; then
    say "restarting $SERVER_UNIT, not waiting (running answers end)"
    systemctl restart --no-block "$SERVER_UNIT"
  fi
fi
rm -f "$TEMPLATE_WAS"
RUNS_NOTE="runs as $RUN_USER"; [ "$RUN_MODE" = run ] || RUNS_NOTE="runs as the server account ($RUN_WHY)"
say "done: srt $SRT_VERSION, node $NODE_VERSION, $RUNS_NOTE, files outside $BASE that runs cannot read: $SERVER_FILES_OUTSIDE_BASE"
