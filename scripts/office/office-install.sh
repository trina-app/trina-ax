#!/bin/bash
# Office mode installer (docs/OFFICE.md). No sudo: everything goes into your own home folder.
#
#   bash office-install.sh [options]          from the unzipped <name>-office-<version> folder
#
#   --prefix DIR         install folder (default ~/TeamAX). Data (data/, team/, tls/, config/) is never inside app/,
#                        so running a newer zip's installer again updates the program and keeps everything else.
#   --lan-port N         https port for the desks (default 8443, or what an earlier install chose)
#   --helper-port N      plain-http certificate page (default lan-port - 1; 0 = off)
#   --app-port N         this Mac's own port on 127.0.0.1 (default 47830)
#   --label L            LaunchAgent label (default app.team-ax.office; tests use another one)
#   --run-dir DIR        engine socket folder when the install folder path is too long for a socket (tests)
#   --public-host NAME --tunnel-token-file FILE
#                        the internet address (docs/OFFICE.md "인터넷 주소"): NAME (e.g. app.example.com) reaches this
#                        Mac through a Cloudflare Tunnel whose connector token is in FILE (made on the owner's Mac by
#                        scripts/office/public-address.ts). The token is copied to <prefix>/config/tunnel-token (600)
#                        and the bundled cloudflared runs as a second LaunchAgent. Later: <prefix>/teamax public-address
#   --claude-token-file FILE
#                        recommended (security round 4b): FILE holds the owner's long-lived Claude token, the output of
#                        `claude setup-token` (one sk-ant-oat01-... line). It is copied to <prefix>/config/claude-oauth-token
#                        (600) and Claude runs through the model proxy with a per-turn token and a HOME without this
#                        Mac's login: the AI engine can no longer read the Mac's Claude login. Without it the engine uses
#                        this Mac's own Claude login (it must be logged in). Later: <prefix>/teamax configure
#                        --claude-token-file FILE && <prefix>/teamax restart (back: --claude-auth local-login)
#   --remove-claude-mcp  without --claude-token-file the server empties the MCP settings of this Mac account's
#                        ~/.claude.json (and the copies the Claude CLI keeps of it) at every start and after every AI
#                        turn: an MCP server an AI turn might plant there would run outside the sandbox the next time
#                        `claude` runs on this account. A new install lists them and stops unless you pass this; what
#                        is removed is saved to <prefix>/config/claude-mcp-backups first (700; <prefix>/teamax
#                        claude-mcp backups | restore). To keep them use --claude-token-file or another macOS user.
#   --no-open            do not open the setup page in the browser
#   --no-desktop         do not offer the desktop app installers found next to the bundle (below)
#   --update             run by the automatic updater (docs/OFFICE.md "자동 업데이트", server/src/office/update.ts):
#                        nothing interactive, no browser, the Claude Code found earlier is kept when the login check
#                        cannot run here, and the closing instructions are left out
#   --check-only         run the checks, print what would happen, change nothing
#
# The pinned headless browser for HTML to PDF (chrome-headless-shell of the one list, app/scripts/system/packages.json)
# is downloaded once into <prefix>/browser (sha256 checked; outside app/, so an update downloads it again only when the
# list pins another version). A failed download only warns: the server runs without HTML to PDF until the next update.
# The document kit (the list's group doc-kit-mac: LibreOffice, the Python and Node libraries, srt, fonts; about 1.4 GB,
# app/scripts/office/doc-kit.sh) goes the same way into <prefix>/kit: the AI builds Word, PowerPoint, Excel and PDF files
# with it in a sandbox and looks at their pages. Without it the AI makes simpler documents (make_file).
#
# Checks: macOS 13+, not root, this Mac's architecture is in the bundle, Claude Code is installed and logged in
# (`claude auth status`; not needed with --claude-token-file), no MCP settings in ~/.claude.json the server would remove
# (see --remove-claude-mcp; not with --claude-token-file), the ports are free (after stopping this installation's own agent). Codex is not used in
# office mode (the office's data goes to Anthropic only). Then: copies app/ (only this Mac's architecture) into <prefix>/app, keeps the previous one
# as app.previous, removes the download quarantine from the copied programs, writes config/office.env, installs and
# starts the LaunchAgent (server/src/office/cli.ts install), waits until the server answers and prints the address
# for the desks and the first-run setup link. Desktop app installers (<base>-Setup-*-x64.exe, <base>-*-mac*.dmg) in
# this folder or the folder it was unzipped into (where the zip usually is) are offered to the members under
# Settings → Apps (the newest per platform). ~/Downloads is looked at only for a platform those have nothing for, and
# its file is offered only after you answer yes. A bundle built with --with-desktop carries desktop.sha256: then only
# the installers it lists (same name and SHA-256) are offered. Later: <prefix>/teamax desktop add <file>.
#
# Exit code: 0 = installed and the server answers; 3 = installed, but the server did not answer within the wait (it may
# still be starting: check with <prefix>/teamax status); 1 = stopped by a check, or it did not start.
set -euo pipefail
umask 022
# when this run started: office.js install keeps its extra wait (QA TC-335) inside the updater's 10 minutes
TEAMAX_INSTALLER_STARTED=$(date +%s)
export TEAMAX_INSTALLER_STARTED

SRC=$(cd "$(dirname "$0")" && pwd)
PREFIX="$HOME/TeamAX"
CONF_ARGS=()
OPEN=1 CHECK_ONLY=0 DESKTOP=1 UPDATE=0 TOKEN_FILE= REMOVE_MCP=0
die() { echo "office-install: $*" >&2; exit 1; }
say() { echo "office-install: $*"; }
# the product's names (app/product.env, written by build-office.ts from shared/src/product.ts): read, never sourced
penv() { [ -f "$SRC/app/product.env" ] || return 0; sed -n "s/^$1=//p" "$SRC/app/product.env" | head -n 1; }
PRODUCT_NAME=$(penv PRODUCT_NAME); PRODUCT_NAME=${PRODUCT_NAME:-the team server}
OFFICE_PDF=$(penv PRODUCT_OFFICE_PDF)
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) PREFIX=$2; shift 2 ;;
    --lan-port|--helper-port|--app-port|--label|--run-dir|--public-host|--tunnel-token-file) [ $# -ge 2 ] || die "$1 needs a value"; CONF_ARGS+=("$1" "$2"); shift 2 ;;
    --claude-token-file) [ $# -ge 2 ] || die "$1 needs a value"; [ -f "$2" ] || die "$2: no such file (the output of 'claude setup-token')"; TOKEN_FILE=$(cd "$(dirname "$2")" && pwd)/$(basename "$2"); CONF_ARGS+=("$1" "$TOKEN_FILE"); shift 2 ;;
    --remove-claude-mcp) REMOVE_MCP=1; shift ;;
    --no-open) OPEN=0; shift ;;
    --no-desktop) DESKTOP=0; shift ;;
    --update) UPDATE=1; OPEN=0; DESKTOP=0; shift ;;
    --check-only) CHECK_ONLY=1; shift ;;
    -h|--help) awk 'NR > 1 && /^#/ { print; next } NR > 1 { exit }' "$0"; exit 0 ;;
    *) die "unknown option $1 (see --help)" ;;
  esac
done

# ---- checks ----
[ "${TEAMAX_TEST_UNAME:-$(uname -s)}" = Darwin ] || die "$PRODUCT_NAME office mode runs on macOS"
[ "$(id -u)" != 0 ] || die "do not use sudo: run it as the Mac user whose Claude Code login the team will use"
OSV=${TEAMAX_TEST_OSVERSION:-$(sw_vers -productVersion 2>/dev/null || echo 0)}
[ "${OSV%%.*}" -ge 13 ] 2>/dev/null || die "macOS 13 or newer is needed (this Mac: $OSV)"
case "${TEAMAX_TEST_ARCH:-$(uname -m)}" in
  arm64) ARCH=darwin-arm64 ;;
  x86_64) ARCH=darwin-amd64 ;;
  *) die "unsupported processor $(uname -m)" ;;
esac
[ -f "$SRC/app/VERSION" ] && [ -x "$SRC/app/bin/$ARCH/bun" ] && [ -f "$SRC/app/server/src/office.js" ] || die "$SRC is not an unpacked office bundle for $ARCH"
VERSION=$(tr -d '[:space:]' < "$SRC/app/VERSION")
case "$PREFIX" in /*) ;; *) PREFIX="$PWD/$PREFIX" ;; esac
# where desktop app installers may be: inside this folder and next to it (the zip's folder); ~/Downloads only as a
# fallback that asks first; desktop.sha256 in the bundle = only the installers built with it
DESKTOP_ARGS=("$SRC" "$(dirname "$SRC")")
if [ -d "$HOME/Downloads" ] && [ "$(cd "$HOME/Downloads" && pwd -P)" != "$(cd "$(dirname "$SRC")" && pwd -P)" ]; then
  DESKTOP_ARGS+=(--fallback "$HOME/Downloads")
fi
[ -f "$SRC/desktop.sha256" ] && DESKTOP_ARGS+=(--manifest "$SRC/desktop.sha256")
[[ "$PREFIX" != *$'\n'* && "$PREFIX" != *:* ]] || die "the install folder may not contain ':' or a line break"

# Claude Code: the engine is this Mac's own login (the owner's subscription)
CLAUDE=${TEAMAX_CLAUDE_BIN:-}
if [ -z "$CLAUDE" ]; then
  for c in "$(command -v claude 2>/dev/null || true)" "$HOME/.local/bin/claude" /opt/homebrew/bin/claude /usr/local/bin/claude; do
    if [ -n "$c" ] && [ -x "$c" ]; then CLAUDE=$c; break; fi
  done
fi
# subscription mode (a setup-token now or from an earlier install): the Mac's own login is not used
SUBSCRIPTION=0
if [ -n "$TOKEN_FILE" ]; then SUBSCRIPTION=1
elif [ -f "$PREFIX/config/office.env" ] && grep -q '^TEAMAX_CLAUDE_AUTH=subscription$' "$PREFIX/config/office.env"; then SUBSCRIPTION=1; fi
if [ "$UPDATE" = 1 ]; then
  # an automatic update keeps the installation's Claude Code; a login that lapsed is the owner's to fix, not a reason
  # to leave the office on the old version (the server reports it in Admin > System)
  if [ -n "$CLAUDE" ] && [ -x "$CLAUDE" ]; then CONF_ARGS+=(--claude-bin "$CLAUDE"); fi
else
[ -n "$CLAUDE" ] && [ -x "$CLAUDE" ] || die "Claude Code is not installed for this user. Install it (curl -fsSL https://claude.ai/install.sh | bash), run 'claude', log in with the subscription account, then run this again."
if [ "$SUBSCRIPTION" = 0 ]; then
  AUTH=$("$CLAUDE" auth status 2>/dev/null || true)
  echo "$AUTH" | grep -Eq '"loggedIn"[[:space:]]*:[[:space:]]*true' || die "Claude Code is installed ($CLAUDE) but not logged in. Run 'claude' in Terminal, log in (/login) with the subscription account, then run this again (or pass --claude-token-file with the output of 'claude setup-token')."
fi
CONF_ARGS+=(--claude-bin "$CLAUDE")
fi
BUN_SRC="$SRC/app/bin/$ARCH/bun"
"$BUN_SRC" --version >/dev/null 2>&1 || { xattr -d com.apple.quarantine "$BUN_SRC" 2>/dev/null || true; "$BUN_SRC" --version >/dev/null 2>&1 || die "$BUN_SRC does not run on this Mac"; }

say "$PRODUCT_NAME office mode $VERSION ($ARCH) -> $PREFIX"
if [ "$UPDATE" != 1 ]; then
if [ "$SUBSCRIPTION" = 1 ]; then
  say "Claude Code: $CLAUDE with the owner's setup-token (subscription mode: the AI engine does not use or see this Mac's Claude login)"
else
  say "Claude Code: $CLAUDE (logged in; the AI engine uses this Mac's Claude login. Safer: --claude-token-file, see --help)"
  # the engine can write ~/.claude.json (the CLI keeps its login there); the server removes MCP servers from it, and this
  # account should run `claude` only to log in again (an MCP server planted there would run outside the sandbox)
  say "Use 'claude' on this Mac account only to log in again (/login); check 'claude mcp list' shows no servers first."
fi
fi

# ---- git for project sync: detect only. This installer has no root, so it never installs the tools (no
# softwareupdate, no sudo). The server uses only the Command Line Tools' git (the same file as
# dev-env/srt/install-srt-mac.sh). It never calls /usr/bin/git: without the tools that is a stub that opens a dialog
# or exits 69. Without git, project sync is off and everything else works. ----
CLT_GIT=${TEAMAX_TEST_CLT_GIT:-/Library/Developer/CommandLineTools/usr/bin/git}
if [ -x "$CLT_GIT" ] && command -v xcode-select >/dev/null 2>&1 && xcode-select -p >/dev/null 2>&1 \
  && GIT_V=$("$CLT_GIT" --version 2>/dev/null); then
  say "project sync: $GIT_V"
else
  say "Project sync needs Apple's Command Line Tools: run xcode-select --install"
fi

# ---- this Mac account's ~/.claude.json (this Mac's own login only; docs/OFFICE.md 8, office test O3) ----
# The server empties its MCP settings at every start and after every AI turn (an MCP server an AI turn planted there
# would run outside the sandbox the next time `claude` runs here), keeping a copy in config/claude-mcp-backups. Say
# what that removes; a new install stops until the owner agrees, and then this script saves the copy itself before the
# server first starts (it stops when it cannot). An installation that already runs this way goes on (from this version
# the server keeps a copy), and the automatic update never stops here. An uninstalled one (config/ kept, no app/)
# removes nothing, so it counts as new.
MCP_FOUND=0 MCP_STOP=0
MCP_KEEP="$PREFIX/config/claude-mcp-backups"
# running this way now: its program and its LaunchAgent are there (office-uninstall.sh keeps config/ only;
# `teamax uninstall-agent` keeps app/ but no agent removes anything then)
MCP_LABEL=$(sed -n 's/^TEAMAX_LABEL=//p' "$PREFIX/config/office.env" 2>/dev/null | head -n 1 || true)
MCP_PLIST="${TEAMAX_AGENTS_DIR:-$HOME/Library/LaunchAgents}/${MCP_LABEL:-app.team-ax.office}.plist"
if [ "$SUBSCRIPTION" = 0 ]; then
  MCP_CODE=0
  if [ "$UPDATE" = 1 ]; then
    MCP_OUT=$("$BUN_SRC" "$SRC/app/server/src/office.js" claude-mcp check --summary --home "$PREFIX" --user-home "$HOME" 2>&1) || MCP_CODE=$?
    [ "$MCP_CODE" != 3 ] || say "$MCP_OUT; the server keeps a copy of what it removes in $MCP_KEEP"
  else
    MCP_OUT=$("$BUN_SRC" "$SRC/app/server/src/office.js" claude-mcp check --home "$PREFIX" --user-home "$HOME" 2>&1) || MCP_CODE=$?
    if [ "$MCP_CODE" = 3 ]; then
      MCP_FOUND=1
      printf '%s\n' "$MCP_OUT" | sed 's/^/office-install: /'
      if [ -f "$PREFIX/config/office.env" ] && [ -d "$PREFIX/app" ] && [ -f "$MCP_PLIST" ]; then
        say "the installation in $PREFIX already removes them; from $VERSION on it first keeps a copy in $MCP_KEEP (only you can read it)"
      elif [ "$REMOVE_MCP" = 1 ]; then
        say "--remove-claude-mcp: the server removes them when it starts; a copy goes to $MCP_KEEP first (only you can read it)"
      else
        MCP_STOP=1
      fi
    elif [ "$MCP_CODE" != 0 ]; then
      die "could not check ~/.claude.json for MCP settings: $MCP_OUT"
    fi
  fi
fi
MCP_WHY="With this Mac's own Claude login (the default) the server makes these changes at every start and after every
  AI turn, so that an MCP server an AI turn might plant there can never run outside the sandbox when 'claude' is used
  on this account. To keep the file as it is, either
    - install with --claude-token-file <file> (the output of 'claude setup-token'; recommended): the server then never
      reads or changes ~/.claude.json, or
    - install as another macOS user that is used only for $PRODUCT_NAME.
  To let the server go ahead, run this again with --remove-claude-mcp. A copy of the MCP settings is kept in $MCP_KEEP
  first (only you can read it); '$PREFIX/teamax claude-mcp restore <copy>' puts it back once the server no longer
  removes it."
if [ "$MCP_STOP" = 1 ] && [ "$CHECK_ONLY" != 1 ]; then
  die "stopped; nothing was changed. $MCP_WHY"
fi
if [ "$CHECK_ONLY" = 1 ]; then
  # settings are validated by the same code the install uses, written into a throwaway folder
  T=$(mktemp -d)
  trap 'rm -rf "$T"' EXIT
  if [ -f "$PREFIX/config/office.env" ]; then mkdir -p "$T/config"; cp "$PREFIX/config/office.env" "$T/config/office.env"; fi
  "$BUN_SRC" "$SRC/app/server/src/office.js" configure --home "$T" --as-home "$PREFIX" "${CONF_ARGS[@]}" | sed 's/^/  /'
  TL=$(sed -n 's/^TEAMAX_LABEL=//p' "$T/config/office.env")
  if launchctl print "gui/$(id -u)/$TL" >/dev/null 2>&1; then
    say "ports: in use by this installation's running agent ($TL), reused by the update"
  else
    "$BUN_SRC" "$SRC/app/server/src/office.js" check-ports --home "$T" || die "a port is taken (see above)"
    say "ports: free"
  fi
  if [ -d "$PREFIX/app" ]; then say "would update $PREFIX/app (data/, team/, tls/, config/ kept)"; else say "would install into $PREFIX"; fi
  [ ! -f "$SRC/app/scripts/system/packages.json" ] || say "browser: the pinned chrome-headless-shell for HTML to PDF in $PREFIX/browser (downloaded when it is not there yet)"
  [ ! -f "$SRC/app/scripts/office/doc-kit.sh" ] || say "documents: the document kit (LibreOffice, Python and Node libraries, fonts; about 450 MB download, 1.4 GB on disk) in $PREFIX/kit (downloaded when it is not there yet)"
  # read-only: compared with what $PREFIX already offers
  [ "$DESKTOP" = 0 ] || "$BUN_SRC" "$SRC/app/server/src/office.js" desktop --home "$PREFIX" add-from --dry-run "${DESKTOP_ARGS[@]}" | sed 's/^/  /'
  say "check only: nothing changed"
  [ "$MCP_STOP" = 0 ] || die "the install would stop at the Claude config changes above. $MCP_WHY"
  exit 0
fi

# ---- settings first (validates ports and the socket path before anything is copied) ----
mkdir -p "$PREFIX"
chmod 755 "$PREFIX"
"$BUN_SRC" "$SRC/app/server/src/office.js" configure --home "$PREFIX" "${CONF_ARGS[@]}" > /dev/null
LABEL=$(sed -n 's/^TEAMAX_LABEL=//p' "$PREFIX/config/office.env")
# the copy of the MCP settings the server is about to remove, before anything else changes (config/ is 700 now)
if [ "$MCP_FOUND" = 1 ]; then
  MCP_COPY=$("$BUN_SRC" "$SRC/app/server/src/office.js" claude-mcp save --home "$PREFIX" --user-home "$HOME" 2>&1) || die "could not save a copy of the MCP settings in ~/.claude.json, so nothing else was changed (only the settings and tokens in $PREFIX/config were written): $MCP_COPY"
  say "copy of the MCP settings in ~/.claude.json: $MCP_COPY"
fi

# ---- the pinned headless browser for HTML to PDF (the one list: the zip's app/scripts/system/packages.json), part 1,
# while the server still runs: download it, check its sha256 and test it in <prefix>/browser/chrome-headless-shell/<version>
# (current is not touched). Bounded: during an automatic update (the updater stops this installer after 10 minutes and
# rolls back) at most 4 minutes, else 8. A failure only warns: nothing here can fail the install or the update. Owned
# by this account, nobody else can write it (server/src/files/html-pdf.ts trustedBrowser); the supervisor names it in
# MYCEL_HTML_PDF_BROWSER (server/src/office/cli.ts officeBrowserEnv). ----
BROWSER_DIR="$PREFIX/browser/chrome-headless-shell" BROWSER_PLAT="" BROWSER_LIB=0
browser_lib() {
  local sys="$SRC/app/scripts/system"
  [ -f "$sys/packages.sh" ] && [ -f "$sys/packages.json" ] || { say "this bundle has no list of packages: no browser for HTML to PDF"; return 1; }
  # shellcheck source=../system/packages.sh
  . "$sys/packages.sh"
  # shellcheck disable=SC2034 # packages.sh reads it
  PK_BUN="$BUN_SRC"
  pk_load "$sys/packages.json" || return 1
  BROWSER_PLAT=$(PK_UNAME_M="${TEAMAX_TEST_ARCH:-$(uname -m)}" pk_platform) || return 1
}
if browser_lib; then
  BROWSER_LIB=1
  # shellcheck disable=SC2034 # packages.sh reads it
  if [ "$UPDATE" = 1 ]; then PK_FETCH_BUDGET=240; else PK_FETCH_BUDGET=480; fi
  pk_browser_prepare "$BROWSER_DIR" "$BROWSER_PLAT" \
    || say "warning: the pinned headless browser for HTML to PDF was not downloaded (see above); an older one that runs stays"
fi
# ---- the document kit, part 1 (the same way: made and tested in <prefix>/kit/<key> while the server runs; a failure
# only warns, and the next run of this installer, every automatic update, tries again) ----
KIT_READY=0
if [ "$BROWSER_LIB" = 1 ] && [ -f "$SRC/app/scripts/office/doc-kit.sh" ]; then
  # shellcheck source=doc-kit.sh
  . "$SRC/app/scripts/office/doc-kit.sh"
  # shellcheck disable=SC2034 # packages.sh reads it
  if [ "$UPDATE" = 1 ]; then PK_FETCH_BUDGET=300; else PK_FETCH_BUDGET=900; fi
  if DK_SRC="$SRC/app" dk_prepare "$PREFIX" "$BROWSER_PLAT"; then KIT_READY=1
  else say "warning: the document kit is not ready (see above): the AI makes simpler Word, PowerPoint and Excel files until the next update tries again"; fi
fi

# ---- stop a running installation before its program is replaced (the server and its cloudflared) ----
launchctl bootout "gui/$(id -u)/$LABEL.tunnel" >/dev/null 2>&1 || true
if launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then sleep 1; fi

# ---- the ports must be free now (another program, e.g. a second installation, would make the server wait forever) ----
"$BUN_SRC" "$SRC/app/server/src/office.js" check-ports --home "$PREFIX" || die "a port is taken (see above); nothing was changed except config/office.env. If this installation was running, start it again: $PREFIX/teamax start"

# ---- program: this Mac's architecture only ----
NEW="$PREFIX/app.new"
rm -rf "$NEW"
mkdir -p "$NEW/bin" "$NEW/native/bin"
for p in server scripts web docs resources licenses LICENSE NOTICE teamax VERSION versions.json product.env; do [ -e "$SRC/app/$p" ] && cp -R "$SRC/app/$p" "$NEW/$p"; done
cp -R "$SRC/app/bin/$ARCH/." "$NEW/bin/"
cp -R "$SRC/app/native/bin/$ARCH" "$NEW/native/bin/$ARCH"
# The Hangul renderer is never in an office zip: it is the separately installed HWP Preview plugin (docs/PLUGINS.md).
xattr -dr com.apple.quarantine "$NEW" 2>/dev/null || true
chmod -R go-w "$NEW"
"$NEW/bin/bun" --version >/dev/null || die "the copied bun does not run"
if [ -d "$PREFIX/app" ]; then rm -rf "$PREFIX/app.previous"; mv "$PREFIX/app" "$PREFIX/app.previous"; fi
mv "$NEW" "$PREFIX/app"
ln -sfn app/teamax "$PREFIX/teamax"
for d in data team tls config; do mkdir -p "$PREFIX/$d"; chmod 700 "$PREFIX/$d"; done
mkdir -p "$PREFIX/logs"

# ---- the browser, part 2 (the server is stopped): current -> the version part 1 prepared, when it runs; the version
# before stays until the next switch. No network here. ----
if [ "$BROWSER_LIB" = 1 ]; then
  if pk_browser_switch "$BROWSER_DIR" "$BROWSER_PLAT" >/dev/null; then
    say "browser: chrome-headless-shell $(pk__current_version "$BROWSER_DIR") for HTML to PDF ($PREFIX/browser)"
  else
    say "warning: no headless browser runs on this Mac, so the team server runs without HTML to PDF; the next update tries again"
  fi
fi

# ---- the document kit, part 2 (the server is stopped): current -> the kit part 1 made; the one before stays ----
if [ "$KIT_READY" = 1 ]; then
  KIT=$(dk_switch "$PREFIX") && say "documents: kit ready ($KIT)" || say "warning: the document kit could not be switched; the one before stays"
fi

# ---- agent ----
INSTALL_ARGS=(install --home "$PREFIX")
[ "$OPEN" = 1 ] || INSTALL_ARGS+=(--no-open)
# Exit codes of this step (and of this script): 0 = the server answers; 3 = it is installed and its LaunchAgent runs,
# but it did not answer within the wait (a first start after a big update can take longer: QA TC-3761); 1 = it did not
# start. 3 is not 0 on purpose: whoever runs this from a script must not take it for an install that answers, and the
# setup link below is only right once it does. The automatic updater never gets 3 (office.js install returns 0 or 1
# under it), so its rollback rule is unchanged.
INSTALL_CODE=0
"$PREFIX/app/bin/bun" "$PREFIX/app/server/src/office.js" "${INSTALL_ARGS[@]}" || INSTALL_CODE=$?
if [ "$INSTALL_CODE" = 3 ]; then
  echo "office-install: $VERSION is installed, but the server has not answered yet. It may still be starting." >&2
  echo "office-install: wait a minute, then check: $PREFIX/teamax status" >&2
  echo "office-install: when 'this Mac' says 'answers', the team is ready (a new team's first-run link: $PREFIX/teamax setup-link). Still no answer: $PREFIX/teamax logs" >&2
  exit 3
fi
[ "$INSTALL_CODE" = 0 ] || die "the server did not start; see $PREFIX/logs/office.log ($PREFIX/teamax logs)"

# ---- desktop app installers next to the bundle: offered under Settings → Apps (a failure is reported, not fatal) ----
if [ "$DESKTOP" = 1 ]; then
  say "데스크톱 앱 설치 파일 찾는 중 / looking for desktop app installers: $SRC, $(dirname "$SRC")"
  "$PREFIX/app/bin/bun" "$PREFIX/app/server/src/office.js" desktop --home "$PREFIX" add-from "${DESKTOP_ARGS[@]}" | sed -l 's/^/  /' || true
fi

if [ "$UPDATE" = 1 ]; then say "updated to $VERSION"; exit 0; fi

# ---- what the owner still has to do (needs an admin or a person; shown, not run) ----
FW=$(/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate 2>/dev/null || true)
PUBLIC=$(sed -n 's/^TEAMAX_PUBLIC_HOST=//p' "$PREFIX/config/office.env")
cat <<EOF

=== 설치 끝 / installed: $VERSION ===
명령 / command:  $PREFIX/teamax status | info | card | logs | restart | setup-link | reset-link | backup | public-address | tailscale-address | desktop
설치 가이드 / guide:  $PREFIX/app/docs/OFFICE.md${OFFICE_PDF:+ (PDF: 압축을 푼 폴더의 $OFFICE_PDF)}
EOF
if [ -n "$PUBLIC" ]; then
  cat <<EOF

인터넷 주소 / internet address:  https://$PUBLIC
  데스크는 Edge로 이 주소를 열면 돼요(인증서 설치 필요 없음). 첫 설정(팀장 계정)은 이 맥에서만 해요.
  desks open this address in Edge (no certificate to install). The first-run setup is done on this Mac only.
EOF
fi
cat <<EOF

데스크 카드를 인쇄하세요 / print the desk card:  $PREFIX/teamax card
  카드의 지문(thumbprint)으로 데스크가 인증서를 확인해요. 데스크가 많으면 $PREFIX/tls/ca.cer 를 USB로 나눠 주면 더 안전해요.

이 맥이 계속 켜져 있게 / keep this Mac running (docs/OFFICE.md):
  1. 잠자기 끄기·정전 후 자동 켜짐 (관리자 암호 필요, 한 번만) / never sleep, start after a power cut:
       sudo pmset -a sleep 0 disksleep 0 womp 1 autorestart 1
  2. 공유기에서 이 맥의 주소를 고정 (DHCP 예약) / reserve this Mac's address in the router (DHCP reservation)
  3. 정전 뒤: FileVault가 켜져 있으면 맥 앞에서 암호를 한 번 입력해 주세요. 그러면 $PRODUCT_NAME 서버가 스스로 켜져요.
     after a power cut with FileVault on, type the Mac password once at the Mac; $PRODUCT_NAME starts by itself.
EOF
case "$FW" in
  *enabled*|*"State = 1"*|*"State = 2"*)
    cat <<EOF
  4. 방화벽이 켜져 있어요 / the firewall is on: when macOS asks whether "bun" may accept incoming connections,
     click Allow. Or once, in Terminal:
       sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add "$PREFIX/app/bin/bun" --unblockapp "$PREFIX/app/bin/bun"
EOF
    ;;
esac
