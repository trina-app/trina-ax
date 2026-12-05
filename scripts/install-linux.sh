#!/bin/bash
# Team server installer for Linux (linux-runtime spec 3.5; the Linux sibling of scripts/install-macos.sh). The same kit
# installs Team AX Cloud tenants (--hosted) and self-hosted servers. Idempotent: running it again repairs the install.
#
#   sudo ./install-linux.sh install   --from <kit> [--engine claude[=FILE]] [--engine codex[=FILE]] [options]
#   sudo ./install-linux.sh update    --from <newer kit>          (= install; switches app/current to the new version)
#   sudo ./install-linux.sh repair    [--from <kit>]              (install again with the arguments in root/install.json)
#   sudo ./install-linux.sh engines   [--from <kit>]              (only the engines root/install.json names that are not
#                                                                  on disk yet: the first boot of a hosted image)
#   sudo ./install-linux.sh uninstall [--purge] [--keep-logins]   (default: the team folder, data and config stay)
#        ./install-linux.sh check     --from <kit> [...]          (no root: checks the system and the kit, changes nothing)
#
#   --from DIR            the unpacked kit (TeamAX-server-<v>-linux-<arch>.tar.gz): VERSION, app/<v>/ (+ this script)
#   --engine NAME[=FILE]  NAME is claude (Claude Code) or codex (Codex CLI), each at most once. Without FILE the pinned
#                         release (app/<v>/engines.lock.json) is downloaded from its official address and its SHA-256
#                         checked; hosted tenants copy it from the host's read-only cache /var/cache/mycel-engines.
#                         With FILE that ELF executable is used (version checked against the pin: hosted refuses a
#                         different one, self-install warns). An engine installed earlier and not named stays.
#                         With --image-mode nothing is downloaded and FILE is refused: an image never carries an
#                         engine. The engines are recorded and `install-linux.sh engines` fetches them at first boot.
#   --id ID               product id: /var/lib/<id>, unit names <id>-*.service, nft table inet <id> (default mycel)
#   --server-user NAME    server account (default axserver; required with a non-default --id)
#   --agent-user NAME     engine account (default axagent; required with a non-default --id)
#   --port N              server HTTP port on 127.0.0.1 (default 47820)
#   --proxy-port N        local model proxy port, the engine account's only network path (default 47821)
#   --tls-port N          direct TLS port for an office network (default 0 = off)
#   --hosted              Team AX Cloud tenant: stricter checks (Landlock ABI >= 6, cgroup delegation, ptrace_scope),
#                         deployment "hosted", no automatic updates (the control plane runs mycel-ctl update)
#   --plan FILE           plan.json for this tenant (mycel-ctl apply-plan; spec 3.8.5)
#   --codex-models FILE   with --engine codex: models_cache.json of that Codex version, locked into model_catalog.json
#   --allow-unsigned      accept kits without a release signature (development and test builds). Kept for repair /
#                         update; --require-signed (or `sudo mycel-ctl allow-unsigned off`) turns it back off.
#   --no-auto-update      self-install: no automatic updates (the root update timer, which updates inside the team's
#                         update window when no answer runs, and the server's own app-only updates). Kept for repair /
#                         update; --auto-update (or `sudo mycel-ctl auto-update on`) turns them back on. Without either
#                         flag, repair and update keep the timer as it is now (on or off by hand).
#   --public-host HOST    the team's public address https://HOST (server.json tunnel.host), for example a Cloudflare
#                         Tunnel that delivers it to 127.0.0.1:<port> (the tunnel itself is set up apart from this
#                         installer). "none" removes it. Kept for repair / update; earlier allowFrom / countries stay.
#   --app-connectors      let people connect their own Claude to this server (remote MCP with OAuth) at
#                         https://<public host> (server.json appConnectors). Needs a public host. --no-app-connectors
#                         turns it off. Kept for repair / update.
#   --google-drive-client FILE  install the Google OAuth web client for personal Google Drive (docs/GOOGLE-DRIVE.md)
#                         as secrets/integrations/google-drive/client.json. FILE is the JSON that Google Cloud
#                         downloads ({"web": {...}}) or {"clientId", "clientSecret", "redirectUri"}. The redirect URI
#                         must be https://<public host>/api/integrations/google-drive/callback. Not kept: repair and
#                         update leave the installed file as it is.
#   --minimal             install only the system packages every install needs (the list's "always" groups:
#                         scripts/system/packages.json, root/packages.json in the kit). Without it the installer also
#                         installs the default groups, the same as the hosted image: CJK fonts, the dev environment's
#                         tools (nothing is turned on: scripts/dev-env/srt/install-srt.sh does that) and the pinned
#                         headless browser for HTML to PDF in /opt/trina/chrome-headless-shell (MYCEL_HTML_PDF_BROWSER
#                         in /etc/default/<id>) and the Google Workspace library for Gmail, Calendar, Docs and Sheets
#                         (a Python venv in /opt/trina/python/workspace-mcp) and the promo video's MP4 (node and the
#                         pinned HyperFrames CLI in /opt/trina/hyperframes). Kept for repair / update; --no-minimal
#                         turns the default groups back on.
#   --dev-env             turn on the dev environment on srt (scripts/dev-env/srt/install-srt.sh, run from root's copy
#                         <base>/root/dev-env-srt/): the AI's commands run in a sandbox on this server. The default on a
#                         self-install on Debian 13 with the default groups and systemd; elsewhere it is off (Ubuntu
#                         24.04: its systemd 255 cannot limit the run scopes with polkit; Debian 12). Team admins turn it off in the
#                         team settings. Kept for repair / update; --no-dev-env turns it off (uninstall-srt.sh)
#   --skip-apt            do not install distribution packages (they must already be there; the browser is still
#                         downloaded unless --minimal)
#   --image-mode          install only, for a template build (scripts/image/customize.sh: virt-customize, no running
#                         systemd): install the files and the units, but enable and start nothing, write no setup code,
#                         load no engine firewall, wait for no health. Live-kernel checks only warn (the booted VM runs
#                         them again). Implies --hosted. The engines named are not downloaded (see --engine).
#   --no-systemd          no systemd here (a test container): write everything but the units and print how to run
#                         `mycel-ctl supervise` instead (not supported for real use)
#   uninstall: --purge also deletes the data, the team folder and the accounts; --keep-logins keeps agent/codex-auth
#
# Root never trusts what the role accounts can change (the macOS installer's principle): every process of both
# accounts is stopped before their folders are touched; every path it writes below the install folder is checked for
# symbolic links (scripts/linux/safe-fs.sh); files that land in folders the server owns are written in a root-only
# folder, owned and moded there, and renamed into place; the only programs it runs as root come from the kit it
# installs (--from) or the system. It never runs anything from app/, data/ or the team folder as root; the engine's
# version check runs as the engine account inside bwrap without network.
set -euo pipefail
umask 022
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
export LC_ALL=C
shopt -u patsub_replacement 2>/dev/null || true

# (the release public key, spec D12, is built into mycel-ctl: verify-bundle checks with it and render-units gives it
# to the bootstrap as --pubkey; the feed comes from the kit's product.env, see RELEASE_FEED below)
ENGINE_CACHE=/var/cache/mycel-engines

CMD=${1:-}
case "$CMD" in
  install|update|repair|engines|uninstall|check) shift ;;
  -h|--help|"") awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0"; exit 0 ;;
  *) echo "install: unknown command $CMD (install, update, repair, engines, uninstall, check)" >&2; exit 2 ;;
esac

ID=mycel SRV_USER="" AGT_USER="" PORT=47820 PROXY_PORT=47821 TLS_PORT=0
FROM="" HOSTED=0 PLAN="" CODEX_MODELS="" ALLOW_UNSIGNED=0 AUTO_UPDATE=1 SKIP_APT=0 SYSTEMD=1 PURGE=0 KEEP_LOGINS=0
IMAGE_MODE=0 MINIMAL=0
PUBLIC_HOST="" APP_CONNECTORS="" DRIVE_CLIENT=""   # "" = not given: keep what server.json has
ENGINES=()
DEV_ENV=""  # the dev environment on srt: 1 / 0 as given (or kept in install.json), "" = the default for this system
SET=()   # options given on the command line (repair/update keep the rest from install.json)
WARNINGS=()
die() { echo "install: $*" >&2; exit 1; }
say() { echo "install: $*"; }
warn() { WARNINGS+=("$*"); echo "install: warning: $*" >&2; }
val() { [ $# -ge 2 ] && [ -n "$2" ] || die "$1 needs a value"; }
# reader_level <version folder>: the highest `-- min_compatible_reader: N` in the first lines of its migrations (1 when
# none says more), the level that version reads (server/src/system/update.ts bundleReaderLevel)
reader_level() {
  local l
  l=$(awk 'FNR <= 10 && /^--[ \t]*min_compatible_reader:[ \t]*[0-9]+[ \t]*$/ { gsub(/[^0-9]/, ""); if ($0 + 0 > m) m = $0 + 0 } END { print (m > 1 ? m : 1) }' "$1"/server/migrations/*.sql 2>/dev/null)
  case "$l" in '' | *[!0-9]*) l=1 ;; esac
  echo "$l"
}
while [ $# -gt 0 ]; do
  case "$1" in
    --from) val "$@"; FROM=$2; shift 2 ;;
    --id) val "$@"; ID=$2; SET+=(id); shift 2 ;;
    --server-user) val "$@"; SRV_USER=$2; SET+=(srv); shift 2 ;;
    --agent-user) val "$@"; AGT_USER=$2; SET+=(agt); shift 2 ;;
    --port) val "$@"; PORT=$2; SET+=(port); shift 2 ;;
    --proxy-port) val "$@"; PROXY_PORT=$2; SET+=(proxy); shift 2 ;;
    --tls-port) val "$@"; TLS_PORT=$2; SET+=(tls); shift 2 ;;
    --engine) val "$@"; ENGINES+=("$2"); shift 2 ;;
    --hosted) HOSTED=1; SET+=(hosted); shift ;;
    --plan) val "$@"; PLAN=$2; shift 2 ;;
    --codex-models) val "$@"; CODEX_MODELS=$2; shift 2 ;;
    --allow-unsigned) ALLOW_UNSIGNED=1; SET+=(unsigned); shift ;;
    --require-signed) ALLOW_UNSIGNED=0; SET+=(signed); shift ;;
    --no-auto-update) AUTO_UPDATE=0; SET+=(noauto); shift ;;
    --auto-update) AUTO_UPDATE=1; SET+=(auto); shift ;;
    --public-host) val "$@"; PUBLIC_HOST=$2; SET+=(pubhost); shift 2 ;;
    --app-connectors) APP_CONNECTORS=1; SET+=(appconn); shift ;;
    --no-app-connectors) APP_CONNECTORS=0; SET+=(appconn); shift ;;
    --google-drive-client) val "$@"; DRIVE_CLIENT=$2; shift 2 ;;
    --skip-apt) SKIP_APT=1; shift ;;
    --dev-env) DEV_ENV=1; SET+=(devenv); shift ;;
    --no-dev-env) DEV_ENV=0; SET+=(nodevenv); shift ;;
    --minimal) MINIMAL=1; SET+=(minimal); shift ;;
    --no-minimal) MINIMAL=0; SET+=(nominimal); shift ;;
    --no-systemd) SYSTEMD=0; SET+=(nosystemd); shift ;;
    --image-mode) IMAGE_MODE=1; HOSTED=1; SET+=(hosted); shift ;;
    --purge) PURGE=1; shift ;;
    --keep-logins) KEEP_LOGINS=1; shift ;;
    -h|--help) awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0"; exit 0 ;;
    *) die "unknown option $1 (see --help)" ;;
  esac
done
given() { local s; for s in ${SET[@]+"${SET[@]}"}; do [ "$s" = "$1" ] && return 0; done; return 1; }
! { given auto && given noauto; } || die "--auto-update and --no-auto-update exclude each other"
! { given signed && given unsigned; } || die "--require-signed and --allow-unsigned exclude each other"
! { given minimal && given nominimal; } || die "--minimal and --no-minimal exclude each other"
! { given devenv && given nodevenv; } || die "--dev-env and --no-dev-env exclude each other"
! { given auto && given hosted; } || die "--auto-update is for self-installs; the hosted service updates its tenants"
[ "$IMAGE_MODE" = 0 ] || [ "$CMD" = install ] || die "--image-mode is for install only (a template build)"
# the image installs no engine, so a catalog for one would be lost; the first boot installs the kit's locked catalog
[ "$IMAGE_MODE" = 0 ] || [ -z "$CODEX_MODELS" ] || die "--codex-models does not go with --image-mode: the image installs no engine (the first boot uses the kit's locked catalog)"

[ "$(uname -s)" = Linux ] || die "Linux only (macOS: scripts/install-macos.sh)"
[ "$CMD" = check ] || [ "$(id -u)" = 0 ] || die "run as root (sudo), or \`$0 check --from <kit>\` to only check"
[[ "$ID" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || die "bad --id (a-z, 0-9 and -, 2-31 characters, starting with a letter)"
BASE="/var/lib/$ID"

# ---- repair / update: the arguments of the earlier install (root/install.json, root-owned) ----
INSTALL_JSON="$BASE/root/install.json"
if [ "$CMD" = repair ] || [ "$CMD" = update ] || [ "$CMD" = engines ] || [ "$CMD" = uninstall ]; then
  if [ -f "$INSTALL_JSON" ] && [ ! -L "$INSTALL_JSON" ] && [ "$(stat -c %U "$INSTALL_JSON")" = root ]; then
    j() { sed -n "s/^[[:space:]]*\"$1\":[[:space:]]*\"\{0,1\}\([^\",]*\)\"\{0,1\},\{0,1\}[[:space:]]*$/\1/p" "$INSTALL_JSON" | head -n 1; }
    given srv || SRV_USER=$(j serverUser)
    given agt || AGT_USER=$(j agentUser)
    given port || PORT=$(j port)
    given proxy || PROXY_PORT=$(j proxyPort)
    given tls || TLS_PORT=$(j tlsPort)
    given hosted || { [ "$(j hosted)" = true ] && HOSTED=1; }
    given unsigned || given signed || { [ "$(j allowUnsigned)" = true ] && ALLOW_UNSIGNED=1; }
    given noauto || given auto || { [ "$(j autoUpdate)" = false ] && AUTO_UPDATE=0; }
    given nosystemd || { [ "$(j systemd)" = false ] && SYSTEMD=0; }
    given minimal || given nominimal || { [ "$(j minimal)" = true ] && MINIMAL=1; }
    given pubhost || { h=$(j publicHost); [ "$h" = null ] || PUBLIC_HOST=$h; }
    given appconn || case "$(j appConnectors)" in true) APP_CONNECTORS=1 ;; false) APP_CONNECTORS=0 ;; esac
    given devenv || given nodevenv || case "$(j devEnv)" in true) DEV_ENV=1 ;; false) DEV_ENV=0 ;; esac
  elif [ "$CMD" != uninstall ]; then
    die "$CMD: no earlier install of $ID ($INSTALL_JSON missing); use install"
  fi
fi
if [ -z "$SRV_USER" ] || [ -z "$AGT_USER" ]; then
  [ "$ID" = mycel ] || die "--id $ID needs --server-user and --agent-user (two system accounts for this install alone)"
  SRV_USER=${SRV_USER:-axserver}; AGT_USER=${AGT_USER:-axagent}
fi
for u in "$SRV_USER" "$AGT_USER"; do [[ "$u" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || die "account names use a-z, 0-9 and -, starting with a letter: $u"; done
[ "$SRV_USER" != "$AGT_USER" ] || die "server and engine accounts must differ"
for u in "$SRV_USER" "$AGT_USER"; do case "$u" in root|nobody|daemon|bin|sys|www-data) die "$u is a system account of the distribution; choose another name" ;; esac; done
if [ -n "$PUBLIC_HOST" ] && [ "$PUBLIC_HOST" != none ]; then
  # the same rule as server/src/app-config.ts PUBLIC_HOST_RE: a lower-case DNS name, no scheme, port or path
  [[ "$PUBLIC_HOST" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z][a-z0-9-]{0,61}[a-z0-9]$ ]] && [ ${#PUBLIC_HOST} -le 253 ] \
    || die "bad --public-host $PUBLIC_HOST (a lower-case DNS name such as team.example.com, without https:// or a path)"
fi
if [ "$HOSTED" = 1 ] && { [ -n "$PUBLIC_HOST" ] && [ "$PUBLIC_HOST" != none ] || [ "$APP_CONNECTORS" = 1 ] || [ -n "$DRIVE_CLIENT" ]; }; then
  die "--public-host, --app-connectors and --google-drive-client are for self-installs; the hosted service sets its address"
fi
if [ -n "$DRIVE_CLIENT" ]; then
  [ -f "$DRIVE_CLIENT" ] && [ ! -L "$DRIVE_CLIENT" ] || die "--google-drive-client: $DRIVE_CLIENT is not a regular file"
  [ "$(stat -c %s "$DRIVE_CLIENT")" -le 16384 ] || die "--google-drive-client: $DRIVE_CLIENT is larger than 16 KiB"
fi
for p in "$PORT" "$TLS_PORT" "$PROXY_PORT"; do [[ "$p" =~ ^[0-9]{1,5}$ ]] && [ "$p" -le 65535 ] || die "bad port $p"; done
[ "$PORT" != 0 ] && [ "$PROXY_PORT" != 0 ] || die "only --tls-port may be 0 (off)"
[ "$PORT" != "$PROXY_PORT" ] && [ "$PORT" != "$TLS_PORT" ] && [ "$PROXY_PORT" != "$TLS_PORT" ] || die "--port, --tls-port and --proxy-port must differ"
DEPLOYMENT=self; [ "$HOSTED" = 1 ] && DEPLOYMENT=hosted
[ "$HOSTED" = 1 ] && AUTO_UPDATE=0

# the slice of the server and the launcher (mycel-ctl sliceUnit): "-" in a slice name means "inside", so it is written "_".
# An id that is one of systemd's own slices gets none (mycel-ctl ownSlice): writing or stopping system.slice would stop
# every service of the machine. A new install refuses such an id; an older one keeps its units in system.slice, without 1A.
case "$ID" in system|user|machine|capsule) SLICE="" ;; *) SLICE="${ID//-/_}.slice" ;; esac
[ -n "$SLICE" ] || [ "$CMD" != install ] || die "--id $ID is the name of one of systemd's own slices; choose another id"
UNITS=("$ID-firewall.service" "$ID-firewall.timer" "$ID-launcher.service" "$ID-server.service" "$ID-update.service" "$ID-update.timer" ${SLICE:+"$SLICE"})
UNIT_DIR=/etc/systemd/system
have_systemd() { [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; }
# repair / update without --auto-update / --no-auto-update: the update timer as it is now is the setting (turned on or
# off by hand, `systemctl enable|disable`); a repair used to turn a timer an administrator had turned on off again
if { [ "$CMD" = repair ] || [ "$CMD" = update ]; } && [ "$HOSTED" = 0 ] && [ "$SYSTEMD" = 1 ] && ! given auto && ! given noauto \
   && have_systemd && [ -f "$UNIT_DIR/$ID-update.timer" ]; then
  case "$(systemctl is-enabled "$ID-update.timer" 2>/dev/null || true)" in
    enabled) [ "$AUTO_UPDATE" = 1 ] || say "$ID-update.timer is on (turned on after the install): automatic updates stay on"; AUTO_UPDATE=1 ;;
    disabled) [ "$AUTO_UPDATE" = 0 ] || say "$ID-update.timer is off (turned off after the install): automatic updates stay off"; AUTO_UPDATE=0 ;;
  esac
fi
# the two settings that are easy to forget: kept from install.json (or the timer) unless given now
if { [ "$CMD" = repair ] || [ "$CMD" = update ]; } && [ "$HOSTED" = 0 ]; then
  [ "$AUTO_UPDATE" = 1 ] || given noauto || warn "automatic updates stay off on this server: new versions come only with \`sudo mycel-ctl update\`; --auto-update (or \`sudo mycel-ctl auto-update on\`) turns them on"
  [ "$ALLOW_UNSIGNED" = 0 ] || given unsigned || warn "this install still accepts unsigned kits and versions (an earlier --allow-unsigned): --require-signed (or \`sudo mycel-ctl allow-unsigned off\`) accepts signed releases only"
fi
stop_units() {
  have_systemd || return 0
  local u
  # the update job too: a scheduled one may wait up to an hour for a quiet moment (mycel-ctl update --scheduled)
  for u in "$ID-update.timer" "$ID-update.service" "$ID-firewall.timer" "$ID-server.service" "$ID-launcher.service"; do
    systemctl stop "$u" >/dev/null 2>&1 || true
  done
}
kill_accounts() {  # every process of both accounts and of the dev environment's run account (repair runs; nothing may race the installer)
  local u uid _
  for u in "$SRV_USER" "$AGT_USER" $(devenv_run_user); do
    uid=$(id -u "$u" 2>/dev/null) || continue
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      pkill -KILL -u "$uid" >/dev/null 2>&1 || true
      pgrep -u "$uid" >/dev/null 2>&1 || break
      sleep 0.2
    done
    ! pgrep -u "$uid" >/dev/null 2>&1 || die "processes of $u keep running; stop them and run the installer again"
  done
}
# the dev environment's run account (scripts/dev-env/srt/install-srt.sh makes it; one dev environment per machine): its
# runs are this install's when the run template is
devenv_run_user() {
  grep -qsx "# install=$ID" /etc/systemd/system/trina-dev@.service && getent passwd axrun >/dev/null && echo axrun || true
}
drop_spent_setup_code() {  # the team has its owner: the server deleted data/setup-token, so root's copy is spent too
  # (11-11 code audit, row 120: setup/code stayed after setup and after an uninstall without --purge). Before the
  # owner exists (no database yet, or the token still there) it stays: it is the way to set the team up.
  if [ -f "$BASE/data/app.db" ] && [ ! -e "$BASE/data/setup-token" ]; then rm -f "$BASE/setup/code"; fi
}

# =====================================================================================================================
# uninstall
# =====================================================================================================================
if [ "$CMD" = uninstall ]; then
  stop_units
  if have_systemd; then
    for u in "${UNITS[@]}"; do systemctl disable "$u" >/dev/null 2>&1 || true; done
  fi
  for u in "${UNITS[@]}"; do rm -f "$UNIT_DIR/$u"; done
  have_systemd && { systemctl daemon-reload || true; systemctl reset-failed >/dev/null 2>&1 || true; }
  kill_accounts
  KEEP_AUTH=""
  if [ "$KEEP_LOGINS" = 1 ] && [ "$PURGE" = 0 ] && [ -d "$BASE/agent/codex-auth" ] && [ ! -L "$BASE/agent" ] && [ ! -L "$BASE/agent/codex-auth" ]; then
    KEEP_AUTH="$BASE/.codex-auth-kept"
    rm -rf "$KEEP_AUTH"; mv -T "$BASE/agent/codex-auth" "$KEEP_AUTH"
  fi
  # the dev environment on srt (install-srt.sh, by install-linux.sh or by hand): its drop-in, polkit rule, slice and
  # /opt/trina programs go with the install; its run data in <base>/devenv goes with --purge
  if grep -qs MYCEL_DEV_ENV_RUNNER=srt "$UNIT_DIR/$ID-server.service.d/dev-env.conf"; then
    U="$BASE/root/dev-env-srt/uninstall-srt.sh"
    if [ -f "$U" ] && [ ! -L "$U" ] && [ "$(stat -c %U "$U")" = root ]; then
      # the units are gone: it gives the run account's files back to this server account (not with --purge: the data
      # goes) and leaves the firewall and the server alone (it ran `firewall apply` and loaded the table again after it was deleted: T2, 2026-12-03)
      UARGS=(--id "$ID"); if [ "$PURGE" = 1 ]; then UARGS+=(--purge); else UARGS+=(--server-user "$SRV_USER"); fi
      bash "$U" "${UARGS[@]}" || warn "uninstall-srt.sh failed; the dev environment's files may stay (scripts/dev-env/srt/uninstall-srt.sh)"
    else
      warn "the dev environment on srt stays (no root copy of uninstall-srt.sh): run scripts/dev-env/srt/uninstall-srt.sh --id $ID"
    fi
  fi
  # the engine firewall table, after the dev environment (nothing runs as the engine account or the run account now)
  if command -v nft >/dev/null 2>&1; then nft delete table inet "$ID" >/dev/null 2>&1 || true; fi
  rmdir "$UNIT_DIR/$ID-server.service.d" 2>/dev/null || true  # only when empty (uninstall-srt.sh leaves the folder)
  rm -rf "$BASE/app" "$BASE/root" "$BASE/run" "$BASE/run-launcher" "$BASE/agent" "$BASE/status" "$BASE/.install-tmp" \
    "$BASE/.install-stage" "$BASE/.install-root-old" "$BASE/.install-root-old.new" "$BASE/.install-root-failed"
  if [ -n "$KEEP_AUTH" ]; then
    mkdir -m 700 "$BASE/agent"; mv -T "$KEEP_AUTH" "$BASE/agent/codex-auth"
    # root-owned until a reinstall gives it back (no deleted uid owns the login)
    find "$BASE/agent" \( -type d -o \( -type f -links 1 \) \) -exec chown -h root:root {} +
    say "kept the engine account's Codex login in $BASE/agent/codex-auth"
  fi
  if [ "$PURGE" = 1 ]; then
    rm -rf "$BASE"
  elif [ -d "$BASE" ]; then
    drop_spent_setup_code
    # folders and single-link files only: a hard link the server account made to some other file must not be chowned
    for d in data team config secrets setup; do
      [ -d "$BASE/$d" ] && [ ! -L "$BASE/$d" ] && find "$BASE/$d" \( -type d -o \( -type f -links 1 \) \) -exec chown -h root:root {} +
    done
    say "kept the team folder, data, config and secrets in $BASE (root-owned now; --purge removes them)"
  fi
  if [ -f "/etc/apparmor.d/$ID-bwrap" ]; then
    command -v apparmor_parser >/dev/null 2>&1 && apparmor_parser -R "/etc/apparmor.d/$ID-bwrap" >/dev/null 2>&1 || true
    rm -f "/etc/apparmor.d/$ID-bwrap"
  fi
  rm -f "/etc/sysctl.d/60-$ID.conf" "/etc/systemd/journald.conf.d/$ID.conf"
  # safe operations 1A's switch (`mycel-ctl safe-ops on`): a later install of this id starts with 1A off. The file's
  # other lines (the administrator's, mycel-enroll's) stay; a file left empty goes. The browser line goes too (the
  # browser in /opt/trina and the distribution packages stay: other installs may use them).
  DEF="/etc/default/$ID"
  for k in MYCEL_SAFE_OPS_1A MYCEL_HTML_PDF_BROWSER; do
    if [ -f "$DEF" ] && [ ! -L "$DEF" ] && grep -q "^[[:space:]]*${k}[[:space:]]*=" "$DEF"; then
      grep -v "^[[:space:]]*${k}[[:space:]]*=" "$DEF" > "$DEF.mycel-tmp" || true
      if grep -q '[^[:space:]]' "$DEF.mycel-tmp"; then cat "$DEF.mycel-tmp" > "$DEF"; rm -f "$DEF.mycel-tmp"; else rm -f "$DEF" "$DEF.mycel-tmp"; fi
      [ "$k" != MYCEL_SAFE_OPS_1A ] || say "turned safe operations 1A off in $DEF"
    fi
  done
  CTL_LINK=/usr/local/sbin/mycel-ctl; [ "$ID" = mycel ] || CTL_LINK="/usr/local/sbin/$ID-ctl"
  [ -L "$CTL_LINK" ] && case "$(readlink "$CTL_LINK")" in "$BASE"/*) rm -f "$CTL_LINK" ;; esac
  for f in /etc/cron.deny /etc/at.deny; do
    if [ -f "$f" ] && grep -qxE "$AGT_USER|$SRV_USER" "$f"; then grep -vxE "$AGT_USER|$SRV_USER" "$f" > "$f.mycel-tmp" || true; cat "$f.mycel-tmp" > "$f"; rm -f "$f.mycel-tmp"; fi
  done
  for u in "$AGT_USER" "$SRV_USER"; do
    getent passwd "$u" >/dev/null || continue
    if [ "$PURGE" = 1 ]; then
      userdel "$u" >/dev/null 2>&1 || say "could not delete account $u"
      getent group "$u" >/dev/null && { groupdel "$u" >/dev/null 2>&1 || say "could not delete group $u"; }
    else
      usermod -L -e 1 "$u" >/dev/null 2>&1 || say "could not lock account $u"
    fi
  done
  LEFT=()
  for u in "${UNITS[@]}"; do [ -e "$UNIT_DIR/$u" ] && LEFT+=("$UNIT_DIR/$u"); done
  command -v nft >/dev/null 2>&1 && nft list table inet "$ID" >/dev/null 2>&1 && LEFT+=("nft table inet $ID")
  for p in app root run run-launcher agent/home status; do [ -e "$BASE/$p" ] && LEFT+=("$BASE/$p"); done
  [ "$PURGE" = 1 ] && [ -e "$BASE" ] && LEFT+=("$BASE")
  for u in "$SRV_USER" "$AGT_USER"; do pgrep -u "$u" >/dev/null 2>&1 && LEFT+=("processes of $u"); done
  if [ "$PURGE" = 1 ]; then for u in "$SRV_USER" "$AGT_USER"; do getent passwd "$u" >/dev/null && LEFT+=("account $u"); done; fi
  if [ ${#LEFT[@]} -gt 0 ]; then say "left over:"; printf '  %s\n' "${LEFT[@]}"; exit 1; fi
  say "removed $ID"
  exit 0
fi

# =====================================================================================================================
# install / update / repair / check
# =====================================================================================================================
# ---- the kit: repair without --from takes the installed version, copied and verified in a root-only folder ----
ITMP="$BASE/.install-tmp"
RKIT="$BASE/.install-kit"
if { [ "$CMD" = repair ] || [ "$CMD" = engines ]; } && [ -z "$FROM" ]; then
  # the installed copy is used only when it verifies as a signed release (below, without --allow-unsigned), also on an
  # install that accepts unsigned versions: a signed version there is as trustworthy as anywhere
  CURV=$(readlink "$BASE/app/current" 2>/dev/null | sed -n 's#^versions/\([0-9A-Za-z][0-9A-Za-z.+_-]*\)$#\1#p')
  [ -n "$CURV" ] || die "$CMD: app/current names no version; give --from <kit>"
  [ -x "$BASE/root/mycel-ctl" ] && [ "$(stat -c %U "$BASE/root/mycel-ctl")" = root ] || die "$CMD: root/mycel-ctl missing; give --from <kit>"
  [ ! -L "$BASE" ] && [ ! -L "$BASE/app" ] && [ ! -L "$BASE/app/versions" ] && [ ! -L "$BASE/app/versions/$CURV" ] || die "$CMD: a link in the install folder; give --from <kit>"
  trap 'rm -rf "$RKIT"' EXIT
  rm -rf "$RKIT"; mkdir -m 700 "$RKIT"
  mkdir -p "$RKIT/app"
  # a root-only copy first: the server account can change app/versions, never this copy (verified, then installed)
  cp -a --no-preserve=ownership "$BASE/app/versions/$CURV" "$RKIT/app/$CURV"
  chown -R root:root "$RKIT"
  "$BASE/root/mycel-ctl" verify-bundle "$RKIT/app/$CURV" >/dev/null || die "$CMD: the installed version $CURV is not a signed release that verifies against the release key (an unsigned build cannot be checked: root cannot trust it); give --from <kit>"
  printf '%s\n' "$CURV" > "$RKIT/VERSION"
  FROM="$RKIT"
fi
[ -n "$FROM" ] && [ -f "$FROM/VERSION" ] || die "--from must be an unpacked kit folder (VERSION, app/<version>/)"
FROM=$(cd "$FROM" && pwd -P)
VERSION=$(tr -d '[:space:]' < "$FROM/VERSION")
[[ "$VERSION" =~ ^[0-9A-Za-z][0-9A-Za-z.+_-]{0,49}$ ]] || die "bad VERSION"
PRODUCT_NAME=$(sed -n 's/^PRODUCT_NAME=//p' "$FROM/product.env" 2>/dev/null | head -n 1 || true)
[[ "$PRODUCT_NAME" =~ ^[A-Za-z0-9][A-Za-z0-9\ ._-]{0,40}$ ]] || PRODUCT_NAME="Team AX"
# the product's release feed (shared/src/release-channel.ts, written into product.env by build-bundle.ts): a new install
# updates from <feed>/server/<channel>.json. A repair from the installed copy has no product.env: server.json keeps its feed.
RELEASE_FEED=$(sed -n 's/^RELEASE_FEED=//p' "$FROM/product.env" 2>/dev/null | head -n 1 || true)
FEED_BASE=""
if [ -n "$RELEASE_FEED" ]; then
  [[ "$RELEASE_FEED" =~ ^https://[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$ ]] || die "product.env: RELEASE_FEED is not an https address"
  FEED_BASE="$RELEASE_FEED/server"
fi
BUNDLE="$FROM/app/$VERSION"
KROOT="$BUNDLE/root"
[ -f "$BUNDLE/manifest.json" ] || die "$BUNDLE/manifest.json missing"
for f in mycel-bootstrap mycel-launcher mycel-sandbox mycel-ctl mycel-account set-claude-token safe-fs.sh apparmor-bwrap.in \
         systemd/firewall.service.in systemd/firewall.timer.in systemd/launcher.service.in systemd/server.service.in \
         systemd/update.service.in systemd/update.timer.in systemd/slice.in; do
  [ -f "$KROOT/$f" ] || die "$KROOT/$f missing (not a Linux kit? bun scripts/build-bundle.ts --os linux)"
done
for f in bin/bun bin/pandoc server/src/main.js server/src/admin.js server/src/account.js server/src/office-worker.js native/mycel-gate native/mycel-bridge native/mycel-safeops; do [ -f "$BUNDLE/$f" ] || die "$BUNDLE/$f missing"; done
if [ "$ALLOW_UNSIGNED" = 0 ] && [ ! -f "$BUNDLE/manifest.sig" ]; then die "the kit is not signed (use --allow-unsigned for development builds)"; fi

# ---- 1) system checks (also `check`) ----
# (read in a subshell: os-release sets ID and VERSION, names this script uses for the product id and the kit version)
[ -r /etc/os-release ] || die "/etc/os-release missing"
OSID=$(. /etc/os-release && echo "${ID:-}"); OSVER=$(. /etc/os-release && echo "${VERSION_ID:-}")
OS_OK=0
case "$OSID:$OSVER" in debian:12|debian:13|ubuntu:24.04) OS_OK=1 ;; esac
[ "$OS_OK" = 1 ] || die "unsupported system $OSID $OSVER: Debian 12/13 or Ubuntu 24.04 only (spec 1)"
# ---- the dev environment on srt: on or off for this install (DEVENV_ON), and why not (DEVENV_WHY). A hosted server gets it
# from its image (scripts/image/files/mycel-devenv-boot, by plan); a self-install runs install-srt.sh after the server
# answers (step 15). install-srt.sh supports Debian 13 and Ubuntu 24.04 (runs are instances of a root-installed
# template unit, so polkit gets the unit name on systemd 255; AppArmor: srt's apply-seccomp inherits <ID>-bwrap).
DEVENV_ON=0 DEVENV_WHY=""
if [ "$HOSTED" = 1 ]; then
  { given devenv || given nodevenv; } && die "--dev-env and --no-dev-env are for self-installs; a hosted server's plan decides"
elif [ "$DEV_ENV" = 0 ]; then DEVENV_WHY="off (--no-dev-env)"
elif [ "$MINIMAL" = 1 ]; then DEVENV_WHY="off: --minimal leaves out its tools (the default groups)"
elif [ "$SYSTEMD" = 0 ]; then DEVENV_WHY="off: it needs systemd (its slice and polkit rule)"
elif [ "$OSID:$OSVER" != debian:13 ] && [ "$OSID:$OSVER" != ubuntu:24.04 ]; then DEVENV_WHY="off: install-srt.sh supports Debian 13 and Ubuntu 24.04 only (this is $OSID $OSVER)"
else DEVENV_ON=1; fi
[ "$DEV_ENV" != 1 ] || [ "$DEVENV_ON" = 1 ] || [ "$HOSTED" = 1 ] || die "--dev-env: the dev environment is ${DEVENV_WHY#off: }"
MACH=$(uname -m)
case "$MACH" in x86_64) ARCH=amd64 ;; aarch64) ARCH=arm64 ;; *) die "unsupported processor $MACH (x86_64 or aarch64)" ;; esac
if [ "$ARCH" = amd64 ] && ! grep -qw sse4_2 /proc/cpuinfo; then die "this x86_64 processor has no SSE4.2 (bun and Claude Code need it; in a VM use CPU type x86-64-v2 or host)"; fi
# image mode: a check of the live kernel only warns (the build runs in a chroot or appliance; the booted VM checks again)
imgwarn() { if [ "$IMAGE_MODE" = 1 ]; then warn "image mode: $*"; else die "$*"; fi; }
if [ "$SYSTEMD" = 1 ] && [ "$IMAGE_MODE" = 0 ] && ! have_systemd; then die "no systemd here: Trina AX needs a Linux server or VM with systemd. A plain Docker container is not supported (docs/site/operate/install.md). Test containers only: --no-systemd"; fi
[ "$(stat -fc %T /sys/fs/cgroup 2>/dev/null)" = cgroup2fs ] || imgwarn "cgroup v2 (unified) is required; /sys/fs/cgroup is $(stat -fc %T /sys/fs/cgroup 2>/dev/null || echo missing)"

# ---- 2) the kit's programs are ELF for this processor; the kit verifies (manifest + release signature) ----
# (read from the ELF header itself: file(1) may not be installed yet) machine 0x3e = x86-64, 0xb7 = aarch64
elf_arch() {
  local magic cls mach
  magic=$(od -An -tx1 -N4 "$1" 2>/dev/null | tr -d ' \n')
  [ "$magic" = 7f454c46 ] || { echo none; return; }
  cls=$(od -An -tx1 -j4 -N1 "$1" | tr -d ' \n')
  mach=$(od -An -tx1 -j18 -N2 "$1" | tr -d ' \n')
  [ "$cls" = 02 ] || { echo elf32; return; }
  case "$mach" in 3e00) echo amd64 ;; b700) echo arm64 ;; *) echo "elf-$mach" ;; esac
}
KIT_ELFS=("$BUNDLE/bin/bun" "$BUNDLE/native/mycel-gate" "$BUNDLE/native/mycel-bridge" "$KROOT/mycel-bootstrap" "$KROOT/mycel-launcher" "$KROOT/mycel-sandbox" "$KROOT/mycel-ctl")
for f in "${KIT_ELFS[@]}"; do
  a=$(elf_arch "$f")
  [ "$a" = "$ARCH" ] || die "${f#"$FROM"/} is $a, this server is $ARCH: use the $ARCH kit"
done
CTL_KIT="$KROOT/mycel-ctl"
VERIFY_ARGS=(); [ "$ALLOW_UNSIGNED" = 1 ] && VERIFY_ARGS+=(--allow-unsigned)
if ! VOUT=$("$CTL_KIT" verify-bundle "$BUNDLE" ${VERIFY_ARGS[@]+"${VERIFY_ARGS[@]}"} 2>&1); then
  die "the kit does not verify: $(printf '%s' "$VOUT" | tail -n 3 | tr '\n' ' ')"
fi
PREFLIGHT_ARGS=(--json); [ "$HOSTED" = 1 ] && PREFLIGHT_ARGS+=(--hosted)

# engines.lock.json: the pinned engine releases (read with the kit's bun as a plain JSON reader, no install folder)
LOCK="$BUNDLE/engines.lock.json"
lockget() {  # name field -> value for this arch (field: url sha256 size member version modelCatalog)
  [ -f "$LOCK" ] || return 0
  MYCEL_L="$LOCK" MYCEL_N="$1" MYCEL_F="$2" MYCEL_A="linux-$ARCH" kitbun -e '
const e = process.env; let j; try { j = JSON.parse(require("fs").readFileSync(e.MYCEL_L, "utf8")) } catch { process.exit(0) }
const n = j?.[e.MYCEL_N]; if (!n) process.exit(0)
const v = e.MYCEL_F === "version" || e.MYCEL_F === "modelCatalog" ? n[e.MYCEL_F] : n[e.MYCEL_A]?.[e.MYCEL_F]
if (v !== undefined && v !== null) console.log(String(v))'
}
# root runs only the bun of the kit it installs, from a root-only folder with no environment of its own (bun reads
# bunfig.toml and .env from the current folder, and BUN_OPTIONS adds arguments)
KBUN="$BUNDLE/bin/bun"
ADMIN_JS="$BUNDLE/server/src/admin.js"
# its working folder: empty, 700, made by this run (as root: root-only)
KIT_WORK=$(mktemp -d)
trap 'rm -rf "$KIT_WORK" "$RKIT"' EXIT
kitbun() {
  (cd "$KIT_WORK" && for v in $(compgen -e); do case "$v" in BUN_*|NODE_*) unset "$v" ;; esac; done && HOME="$KIT_WORK" XDG_CONFIG_HOME="$KIT_WORK" exec "$KBUN" "$@")
}

# the system packages and programs of every install path (scripts/system/packages.json, root/packages.json of the kit;
# the image installs the same default groups). A bundle from before the list (a repair from an older installed version)
# has deps.txt instead: its packages, as before.
LIST_OK=0 PROFILE=default DISTRO=""
[ "$MINIMAL" = 0 ] || PROFILE=minimal
if [ -f "$KROOT/packages.sh" ] && [ -f "$KROOT/packages.json" ]; then
  # shellcheck source=system/packages.sh
  . "$KROOT/packages.sh"
  # shellcheck disable=SC2034 # packages.sh reads it: the kit's bun, from an empty folder with no environment (pk__bun)
  PK_BUN=$KBUN
  pk_load "$KROOT/packages.json" || die "the kit's root/packages.json cannot be read"
  DISTRO=$(pk_distro "$OSID" "$OSVER") || die "$OSID $OSVER is not a system of the kit's list (root/packages.json)"
  LIST_OK=1
elif [ "$MINIMAL" = 1 ]; then
  warn "this kit has no list of system packages (root/packages.json): --minimal changes nothing"
fi

# an engine on disk: app/engines/<name>/current names a <sha12> folder that holds the program (no links on the way)
engine_present() {  # name
  local t
  t=$(readlink "$BASE/app/engines/$1/current" 2>/dev/null || true)
  [[ "$t" =~ ^[0-9a-f]{12}$ ]] && [ ! -L "$BASE/app/engines/$1" ] && [ -f "$BASE/app/engines/$1/$t/$1" ] && [ ! -L "$BASE/app/engines/$1/$t/$1" ]
}
# `engines`: the engines root/install.json names whose program is not on disk. A hosted image records them without
# downloading them (--image-mode); mycel-enroll runs this at first boot, before any unit starts.
if [ "$CMD" = engines ]; then
  [ ${#ENGINES[@]} -eq 0 ] || die "engines takes no --engine: it installs the engines $INSTALL_JSON names"
  for name in $(sed -n 's/^[[:space:]]*"engines":[[:space:]]*\[\([^]]*\)\].*$/\1/p' "$INSTALL_JSON" | head -n 1 | tr -d '" ' | tr ',' ' '); do
    case "$name" in claude|codex) ;; *) die "$INSTALL_JSON: unknown engine \"$name\"" ;; esac
    engine_present "$name" || ENGINES+=("$name")
  done
fi
# engine requests: NAME or NAME=FILE
CLAUDE_REQ="" CODEX_REQ="" CLAUDE_FILE="" CODEX_FILE=""
for spec in ${ENGINES[@]+"${ENGINES[@]}"}; do
  name=${spec%%=*} file=""
  case "$spec" in *=*) file=${spec#*=}; [ -n "$file" ] || die "--engine $name= names no file" ;; esac
  # an image is published: it never carries an engine (Claude Code is not ours to hand out), not even one given here
  [ -z "$file" ] || [ "$IMAGE_MODE" = 0 ] || die "--image-mode: an image carries no engine binary; give --engine $name without a file (it is downloaded at first boot)"
  case "$name" in
    claude) [ -z "$CLAUDE_REQ" ] || die "--engine claude given twice"; CLAUDE_REQ=1; CLAUDE_FILE=$file ;;
    codex) [ -z "$CODEX_REQ" ] || die "--engine codex given twice"; CODEX_REQ=1; CODEX_FILE=$file ;;
    *) die "unknown engine \"$name\": the engines are claude (Claude Code) and codex (Codex CLI)" ;;
  esac
  if [ -n "$file" ]; then
    [ -f "$file" ] || die "engine $name: $file not found"
    a=$(elf_arch "$file")
    [ "$a" = "$ARCH" ] || die "engine $name: $file is not a Linux $ARCH program ($a); give the real executable (not a shell script or the npm wrapper), e.g. \"\$(readlink -f \"\$(command -v $name)\")\""
  else
    [ -f "$LOCK" ] || die "engine $name: the kit has no engines.lock.json; give --engine $name=FILE"
    [ -n "$(lockget "$name" url)" ] && [[ "$(lockget "$name" sha256)" =~ ^[0-9a-f]{64}$ ]] || die "engine $name: engines.lock.json has no linux-$ARCH entry"
  fi
done

download() {  # url sha256 size out
  local url=$1 sha=$2 size=$3 out=$4 host
  [[ "$url" =~ ^https://[A-Za-z0-9./_+%-]+$ ]] || die "engines.lock.json: bad address $url"
  # bounded: a host that does not answer, or a download that stalls, fails here with curl's reason (mycel-enroll tries
  # again and reports it); a slow line still finishes
  curl --proto =https --proto-redir =https --tlsv1.2 -fsSL --retry 3 --connect-timeout 30 --speed-limit 51200 --speed-time 120 \
    -o "$out" "$url" || { host=${url#https://}; die "downloading $url failed: this server must reach ${host%%/*} over https (curl's reason is above)"; }
  [ "$(sha256sum "$out" | cut -d' ' -f1)" = "$sha" ] || { rm -f "$out"; die "$url: SHA-256 does not match engines.lock.json"; }
  if [[ "$size" =~ ^[1-9][0-9]*$ ]] && [ "$(stat -c %s "$out")" != "$size" ]; then rm -f "$out"; die "$url: size does not match engines.lock.json"; fi
}
from_cache() {  # name sha256 file-name out: the host's read-only engine cache (hosted tenants, spec 3.5.2)
  local c="$ENGINE_CACHE/$1/${2:0:12}/$3"
  [ -f "$c" ] && [ ! -L "$c" ] || return 1
  cp "$c" "$4" && [ "$(sha256sum "$4" | cut -d' ' -f1)" = "$2" ] || { rm -f "$4"; return 1; }
}
# the pinned engines named without FILE: $DL_WORK/engine-<name>, a Linux program of this arch (step 8 installs it).
# --image-mode downloads none: an image never carries an engine (install_engines records them for the first boot).
fetch_engines() {
  local name req src stage sha url size member
  [ "$IMAGE_MODE" = 0 ] || return 0
  for name in claude codex; do
    if [ "$name" = claude ]; then req=$CLAUDE_REQ src=$CLAUDE_FILE; else req=$CODEX_REQ src=$CODEX_FILE; fi
    [ -n "$req" ] && [ -z "$src" ] || continue
    stage="$DL_WORK/engine-$name"
    sha=$(lockget "$name" sha256) url=$(lockget "$name" url) size=$(lockget "$name" size)
    if [ "$name" = claude ]; then
      from_cache claude "$sha" claude "$stage" || download "$url" "$sha" "$size" "$stage"
    else
      member=$(lockget codex member)
      [[ "$member" =~ ^[A-Za-z0-9._-]+$ ]] || die "engines.lock.json: bad codex member name"
      if ! from_cache codex "$sha" codex "$stage"; then
        download "$url" "$sha" "$size" "$DL_WORK/codex.tar.gz"
        mkdir -m 700 "$DL_WORK/codex-x"
        tar -xzf "$DL_WORK/codex.tar.gz" -C "$DL_WORK/codex-x" --no-same-owner --no-same-permissions "$member" || die "codex: $member not in the release archive"
        [ -f "$DL_WORK/codex-x/$member" ] && [ ! -L "$DL_WORK/codex-x/$member" ] || die "codex: $member is not a file"
        mv "$DL_WORK/codex-x/$member" "$stage"; rm -rf "$DL_WORK/codex-x" "$DL_WORK/codex.tar.gz"
      fi
    fi
    [ "$(elf_arch "$stage")" = "$ARCH" ] || die "engine $name: the download is not a Linux $ARCH program"
  done
}
# the engine's version, as the engine account inside bwrap with no network (root never runs an engine)
engine_version() {  # path
  runuser -u "$AGT_USER" -- /usr/bin/env -i PATH=/usr/bin:/bin bwrap --unshare-all --die-with-parent --new-session \
    --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/bin /bin \
    --ro-bind /etc/ld.so.cache /etc/ld.so.cache --ro-bind "$1" /engine --proc /proc --dev /dev --tmpfs /tmp \
    --setenv HOME /tmp --setenv TMPDIR /tmp --setenv DISABLE_AUTOUPDATER 1 --chdir /tmp -- /engine --version 2>/dev/null \
    | head -n 1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n 1 || true
}
# install_engines: the engines named (downloaded by fetch_engines, or --engine FILE) into app/engines, and CLAUDE_CMD /
# CODEX_CMD for the config and the launcher. --image-mode installs none: it records them at their current path, and
# `install-linux.sh engines` (mycel-enroll, first boot) puts the program there before any unit starts.
install_engines() {
  local name req src cmd pin stage ftype sha dir got t deferred cat_rel c
  CLAUDE_CMD="" CODEX_CMD=""
  for name in claude codex; do
    deferred=0
    if [ "$name" = claude ]; then req=$CLAUDE_REQ src=$CLAUDE_FILE; else req=$CODEX_REQ src=$CODEX_FILE; fi
    cmd="$BASE/app/engines/$name/current/$name"
    pin=$(lockget "$name" version)
    if [ -n "$req" ] && [ -z "$src" ] && [ "$IMAGE_MODE" = 1 ]; then
      deferred=1
      say "engine $name $pin: not in the image; downloaded and checked at first boot (install-linux.sh engines)"
    elif [ -n "$req" ]; then
      stage="$ITMP/engine-$name"; rm -f "$stage"
      if [ -n "$src" ]; then
        cp "$src" "$stage"
        if [ "$name" = claude ]; then
          # a dynamically linked Claude Code must use the glibc loader (no musl build on a glibc system, no wrapper)
          ftype=$(file -bL "$stage" 2>/dev/null || true)
          case "$ftype" in
            *"dynamically linked"*) case "$ftype" in *"interpreter /lib64/ld-linux-x86-64.so.2"*|*"interpreter /lib/ld-linux-aarch64.so.1"*) ;; *) die "engine claude: $src is not linked against this system's glibc loader ($ftype)" ;; esac ;;
          esac
        fi
      else
        # downloaded and checked by fetch_engines (6b: before the stop)
        mv "$DL_WORK/engine-$name" "$stage"
      fi
      sha=$(sha256sum "$stage" | cut -c1-12)
      dir="$BASE/app/engines/$name/$sha"
      mk "$SRV_USER" "$AGT_GRP" 750 "$BASE/app/engines/$name"
      mk "$SRV_USER" "$AGT_GRP" 750 "$dir"
      put "$stage" "$SRV_USER" "$AGT_GRP" 750 "$dir/$name"
      rm -f "$stage"
      sync "$dir/$name" || die "engine $name: writing it to the disk failed"
      # a folder: some file systems refuse fsync on one (EINVAL), as fsyncPath in the server tolerates; warn, go on
      sync "$dir" "$BASE/app/engines/$name" || warn "engine $name: syncing its folders failed (the file system may not sync folders)"
      got=$(engine_version "$dir/$name")
      if [ -n "$pin" ] && [ "$got" != "$pin" ]; then
        # image mode: the version check runs the engine in bwrap, and the build has no user namespaces. A download (or
        # cache copy) already matched the pinned SHA-256, so an empty answer only warns; a wrong version still stops.
        if [ "$IMAGE_MODE" = 1 ] && [ -z "$got" ] && [ -z "$src" ]; then
          warn "image mode: engine $name: --version cannot run here (no user namespaces); the file matched the pinned SHA-256 of $pin"
        elif [ "$HOSTED" = 1 ]; then die "engine $name: version ${got:-unknown}, the kit pins $pin (hosted tenants run only the pinned version)"
        else warn "engine $name: version ${got:-unknown}, the kit pins $pin (the lockdown tests ran with $pin)"; fi
      fi
      nolink "$BASE/app/engines/$name"
      # a rename of a new link: app/engines/<name>/current is never missing, not even for a moment or after a power loss
      rm -f "$BASE/app/engines/$name/.current-install"
      ln -s "$sha" "$BASE/app/engines/$name/.current-install"
      chown -h "$SRV_USER:$AGT_GRP" "$BASE/app/engines/$name/.current-install"
      mv -f -T "$BASE/app/engines/$name/.current-install" "$BASE/app/engines/$name/current"
      sync "$BASE/app/engines/$name" || warn "engine $name: syncing app/engines/$name after the switch failed (the file system may not sync folders)"
      say "engine $name: ${got:-version unknown} ($sha)"
    else
      if engine_present "$name"; then
        say "engine $name: keeping the one installed earlier ($(readlink "$BASE/app/engines/$name/current"))"
      else
        cmd=""
      fi
    fi
    if [ "$name" = claude ]; then CLAUDE_CMD=$cmd; else CODEX_CMD=$cmd; fi
    if [ "$name" = codex ] && [ -n "$cmd" ] && [ "$deferred" = 0 ]; then
      # the locked model catalog next to Codex (no shell, no code mode, no apply_patch for any model)
      dir="$BASE/app/engines/codex/$(readlink "$BASE/app/engines/codex/current")"
      if [ -n "$CODEX_MODELS" ]; then
        [ -f "$CODEX_MODELS" ] && [ ! -L "$CODEX_MODELS" ] || die "--codex-models: $CODEX_MODELS is not a file"
        CAT_MJS=""
        for c in "$(dirname "$0")/macos/codex-catalog.mjs" "$(dirname "$0")/linux/codex-catalog.mjs" "$FROM/codex-catalog.mjs" "$KROOT/codex-catalog.mjs"; do [ -f "$c" ] && { CAT_MJS=$(cd "$(dirname "$c")" && pwd -P)/$(basename "$c"); break; }; done
        [ -n "$CAT_MJS" ] || die "--codex-models needs codex-catalog.mjs (scripts/macos/ in the repository)"
        cp "$CODEX_MODELS" "$ITMP/models_cache.json"
        kitbun "$CAT_MJS" "$ITMP/models_cache.json" "$ITMP/model_catalog.json" >/dev/null || die "could not lock the Codex model catalog from $CODEX_MODELS"
        put "$ITMP/model_catalog.json" "$SRV_USER" "$AGT_GRP" 640 "$dir/model_catalog.json"
      elif [ -n "$req" ] || [ ! -f "$dir/model_catalog.json" ]; then
        cat_rel=$(lockget codex modelCatalog)
        if [ -n "$cat_rel" ] && [[ "$cat_rel" =~ ^[A-Za-z0-9._/-]+$ ]] && [[ "$cat_rel" != *..* ]] && [ -f "$BUNDLE/$cat_rel" ]; then
          put "$BUNDLE/$cat_rel" "$SRV_USER" "$AGT_GRP" 640 "$dir/model_catalog.json"
        elif [ ! -f "$dir/model_catalog.json" ]; then
          warn "no Codex model catalog (the kit has none; pass --codex-models <models_cache.json>); Codex turns stay off until there is one"
        fi
      fi
    fi
  done
}
if [ "$CMD" = check ]; then
  say "check: system $OSID $OSVER $ARCH, cgroup v2$([ "$SYSTEMD" = 1 ] && echo ", systemd")"
  say "check: kit $VERSION ($ARCH) from $FROM verifies$([ "$ALLOW_UNSIGNED" = 1 ] && echo " (unsigned allowed)")"
  if command -v bwrap >/dev/null 2>&1; then say "check: bubblewrap $(bwrap --version 2>/dev/null | awk '{print $2}')"; else say "check: bubblewrap not installed yet (install adds it)"; fi
  if ! command -v sysctl >/dev/null 2>&1; then
    if [ "$SKIP_APT" = 1 ]; then warn "sysctl is missing (package procps) and --skip-apt installs nothing: install would stop; install procps first"
    else say "check: sysctl not installed yet (install adds procps)"; fi
  fi
  if [ "$LIST_OK" = 1 ]; then
    say "check: system packages ($PROFILE profile, $DISTRO): $(pk_packages "$DISTRO" "$ARCH" "$PROFILE" | tr '\n' ' ')"
    if pk_artifacts "$PROFILE" | grep -qx chrome-headless-shell; then
      say "check: browser chrome-headless-shell $(pk_art chrome-headless-shell "linux-$ARCH" version) -> $PK_OPT/chrome-headless-shell (MYCEL_HTML_PDF_BROWSER in /etc/default/$ID)"
    fi
    for PY in $(pk_pythons "$PROFILE"); do say "check: python $PY $(pk_py "$PY" version) -> $PK_OPT/python/$PY (a venv; pip installs the list's wheels by sha256)"; done
    if pk_artifacts "$PROFILE" | grep -qx hyperframes; then
      say "check: video node $(pk_art node "linux-$ARCH" version) -> $PK_OPT/node, HyperFrames $(pk_art hyperframes any version) -> $PK_OPT/hyperframes (npm ci from the pinned lock)"
    fi
  fi
  if PF=$("$CTL_KIT" preflight "${PREFLIGHT_ARGS[@]}" 2>&1); then say "check: preflight ok: $(printf '%s' "$PF" | tr -d '\n' | cut -c1-400)"
  else
    if [ "$HOSTED" = 1 ]; then die "preflight failed for a hosted tenant: $(printf '%s' "$PF" | tr -d '\n' | cut -c1-600)"; fi
    warn "preflight: $(printf '%s' "$PF" | tr -d '\n' | cut -c1-600)"
  fi
  for n in claude codex; do
    if [ "$n" = claude ]; then r=$CLAUDE_REQ f=$CLAUDE_FILE; else r=$CODEX_REQ f=$CODEX_FILE; fi
    [ -n "$r" ] || continue
    if [ -n "$f" ]; then say "check: engine $n: $f -> $BASE/app/engines/$n/<sha12>/$n (pinned version $(lockget "$n" version))"
    else say "check: engine $n $(lockget "$n" version): download $(lockget "$n" url) (sha256 $(lockget "$n" sha256 | cut -c1-12)…)"; fi
  done
  say "check: packages, the browser, Python programs and engines are installed while a running server keeps running; it stops only to switch versions"
  CUR_T=$(readlink "$BASE/app/current" 2>/dev/null || true)
  case "$CUR_T" in
    versions/"$VERSION") say "check: version $VERSION is installed: repair" ;;
    versions/*) say "check: installed ${CUR_T#versions/}, kit $VERSION (a newer kit switches app/current, an older one is only staged)" ;;
    *) say "check: no install found at $BASE (or not readable without root): fresh install of $VERSION" ;;
  esac
  say "check: id $ID ($DEPLOYMENT), accounts $SRV_USER / $AGT_USER, http 127.0.0.1:$PORT, model proxy 127.0.0.1:$PROXY_PORT, TLS $([ "$TLS_PORT" = 0 ] && echo off || echo "0.0.0.0:$TLS_PORT")"
  exit 0
fi
# ---- `engines`: the missing engines only (above); nothing else changes and no unit is stopped. The launcher refuses to
# start without its engine program, so mycel-enroll runs this at first boot before it starts the units. ----
if [ "$CMD" = engines ]; then
  if [ -z "$CLAUDE_REQ$CODEX_REQ" ]; then say "engines: every engine $INSTALL_JSON names is on disk"; exit 0; fi
  { id -u "$SRV_USER" && id -u "$AGT_USER"; } >/dev/null 2>&1 || die "engines: the accounts $SRV_USER and $AGT_USER do not exist (run install)"
  # root writes into app/engines, which the server account owns: only while none of its processes (or the engine
  # account's) runs, as install does after its stop (safe-fs.sh). At first boot nothing runs yet.
  for u in "$SRV_USER" "$AGT_USER"; do
    ! pgrep -u "$u" >/dev/null 2>&1 || die "engines: processes of $u run; stop the server first: sudo systemctl stop $ID-server.service $ID-launcher.service, then run this again and start them"
  done
  SRV_GRP=$SRV_USER; AGT_GRP=$AGT_USER
  # shellcheck disable=SC2034  # used by safe-fs.sh
  SAFE_ROOTS=("$BASE")
  # shellcheck source=linux/safe-fs.sh
  . "$KROOT/safe-fs.sh"
  rm -rf "$ITMP"; mkdir -m 700 "$ITMP"; chown root:root "$ITMP"
  # an earlier run that was killed (mycel-enroll's deadline) left its downloads: root-only folders of this installer,
  # half an hour old (never those of an installer that runs now)
  find /var/tmp -maxdepth 1 -type d -name 'mycel-install.*' -user root -mmin +30 -exec rm -rf {} + 2>/dev/null || true
  DL_WORK=$(mktemp -d /var/tmp/mycel-install.XXXXXX)
  trap 'rm -rf "$KIT_WORK" "$RKIT" "$ITMP" "$DL_WORK"' EXIT
  fetch_engines
  mk "$SRV_USER" "$AGT_GRP" 750 "$BASE/app/engines"
  install_engines
  say "engines: done"
  exit 0
fi
trap 'rm -rf "$KIT_WORK" "$RKIT" "$ITMP"' EXIT

# BEGIN update space and rollback
# QA TC-339: an update with about 1 GB free stopped both units, ran out of space copying the new version, and exited
# with the units stopped, root/VERSION at the new version while the old app was current, and a half copy filling the
# disk. Now: free space is checked before anything stops, the new version is copied while the server still runs, and a
# failure after the stop puts root's files back and starts the units that ran before.
# tests/unit/install-linux-space.test.ts runs the text between BEGIN and END.
STAGE="$BASE/.install-stage"        # root-only (700): the new version, copied while the server runs
ROOT_OLD="$BASE/.install-root-old"  # root/ as it was before step 7 (hard links: no space), put back by a failure
PHASE=running WAS_ACTIVE=() DEST_NEW=0 OLD_CURRENT="" UNITS_DONE=0
dev_of() { stat -c %d "$1" 2>/dev/null; }
# the nearest folder of PATH that exists (a fresh install has no $BASE yet)
existing_dir() { local p=$1; while [ ! -d "$p" ]; do p=$(dirname "$p"); done; printf '%s\n' "$p"; }
kb_of() { local s=0 f; for f in "$@"; do [ -e "$f" ] || continue; s=$(( s + $(du -sk "$f" | cut -f1) )); done; echo "$s"; }
free_kb() { df -Pk "$(existing_dir "$1")" | awk 'NR==2 {print $4}'; }
gb() { awk -v k="$1" 'BEGIN { printf "%.1f GB", k / 1048576 }'; }
# need_space PATH KB: refuse before anything changed when the file system of PATH has less than KB plus a margin free
SPACE_MARGIN_KB=$(( 512 * 1024 ))
need_space() {
  local have need=$(( $2 + SPACE_MARGIN_KB ))
  have=$(free_kb "$1" 2>/dev/null) || have=""
  [[ "$have" =~ ^[0-9]+$ ]] || die "cannot read the free space of $1 (df); nothing was changed"
  [ "$have" -ge "$need" ] && return 0
  local what="the server keeps running"; [ "$CMD" = install ] && what="nothing was installed"
  die "not enough free space for $VERSION on the disk of $1: it needs about $(gb "$need") free, it has $(gb "$have"). Nothing was changed and $what. Free some space (old backups in Admin › System › Backups, apt's cache: sudo apt-get clean) and run it again."
}
# need_on PATH KB: KB more is written on the file system of PATH (check_space adds them up per file system)
declare -A NEED_KB=() NEED_AT=()
need_on() { local d; d=$(dev_of "$(existing_dir "$1")"); NEED_KB[$d]=$(( ${NEED_KB[$d]:-0} + $2 )); NEED_AT[$d]=${NEED_AT[$d]:-$1}; }
check_space() { local d; for d in "${!NEED_KB[@]}"; do need_space "${NEED_AT[$d]}" "${NEED_KB[$d]}"; done; }
# space_for_version: what this run writes on each file system (need_on): the version (a fresh copy), root's files (the
# old ones stay until the end, for a roll-back), engines from another disk or from --engine FILE, and the copy of the
# database the server makes before it migrates. A half copy an earlier run left (app/versions/<v>.partial) is removed
# after the stop: it counts as free.
space_for_version() {
  local f
  NEED_KB=() NEED_AT=()
  need_on "$BASE/app/versions" $(( $(kb_of "$BUNDLE") - $(kb_of "$BASE/app/versions/$VERSION.partial") ))
  need_on "$BASE" $(( - $(kb_of "$STAGE") ))   # a stage a killed run left: removed before the copy
  need_on "$BASE/root" "$(kb_of "$KROOT" "$BUNDLE/bin/pandoc" "$BUNDLE/native/mycel-safeops")"
  for f in "$CLAUDE_FILE" "$CODEX_FILE"; do [ -z "$f" ] || need_on "$BASE/app/engines" "$(kb_of "$f")"; done
  for f in "${DL_WORK:-/nonexistent}"/engine-*; do
    [ ! -f "$f" ] || [ "$(dev_of "$f")" = "$(dev_of "$(existing_dir "$BASE/app/engines")")" ] || need_on "$BASE/app/engines" "$(kb_of "$f")"
  done
  need_on "$BASE/data" "$(kb_of "$BASE/data/app.db")"
  # (the copy is made in $STAGE, on the install folder's disk: a second disk for app/ needs it on both)
  [ "$(dev_of "$(existing_dir "$BASE")")" = "$(dev_of "$(existing_dir "$BASE/app/versions")")" ] || need_on "$BASE" "$(kb_of "$BUNDLE")"
}
# drop_stale: what a run that did not finish left on the disk, removed before the copy needs the space (QA TC-339: an
# installer before this check left app/versions/<v>.partial filling the disk, so every new run ran out of space again).
# The partial of the version this run installs is never used by the server; links are not followed (rm -rf removes a
# link itself) and a version folder behind a link is left alone. After the update lock: a `mycel-ctl update` that ran
# has finished with its own <v>.partial.
drop_stale() {
  rm -rf "$STAGE"
  if [ -d "$BASE/app/versions" ] && [ ! -L "$BASE/app" ] && [ ! -L "$BASE/app/versions" ] && [ -e "$BASE/app/versions/$VERSION.partial" ]; then
    rm -rf "$BASE/app/versions/$VERSION.partial"
    say "removed app/versions/$VERSION.partial, left by an earlier run that did not finish"
  fi
}
# refresh_units: a failure after the root files changed and before step 13 put the new units in: the units are rendered
# from the root files in place, so the new root programs never start from the old units' flags (best effort)
# shellcheck disable=SC2317  # (called by on_exit, which runs from the EXIT trap)
refresh_units() {
  local d f r=1
  [ "$SYSTEMD" = 1 ] && [ "$UNITS_DONE" = 0 ] && [ -x "$BASE/root/mycel-ctl" ] || return 0
  d=$(mktemp -d) || return 1
  if "$BASE/root/mycel-ctl" render-units --base "$BASE" --out "$d" >/dev/null 2>&1; then
    r=0
    for f in "$d"/*; do [ -f "$f" ] && install -m 644 "$f" "$UNIT_DIR/$(basename "$f")" && chown root:root "$UNIT_DIR/$(basename "$f")" || r=1; done
    [ "$r" = 1 ] || systemctl daemon-reload >/dev/null 2>&1 || r=1
  fi
  rm -rf "$d"
  return "$r"
}
# The units that run now, so a failure starts exactly these again (an admin's stopped unit stays stopped).
record_active() {
  have_systemd || return 0
  local u
  for u in "$ID-firewall.timer" "$ID-launcher.service" "$ID-server.service" "$ID-update.timer"; do
    # (a unit that is still starting counts: seen in a VM, the launcher a moment after an earlier start)
    case "$(systemctl is-active "$u" 2>/dev/null || true)" in active|activating|reloading) WAS_ACTIVE+=("$u") ;; esac
  done
}
# root/ before step 7 changes it: every file there is replaced by a rename or by `install` (which unlinks first), so
# hard links keep the old files at no extra space
# (made under another name and renamed when complete: a copy that stopped half way is never put back)
keep_root() {
  rm -rf "$ROOT_OLD" "$ROOT_OLD.new"
  [ -d "$BASE/root" ] && [ ! -L "$BASE/root" ] || return 0
  if ! cp -al "$BASE/root" "$ROOT_OLD.new"; then rm -rf "$ROOT_OLD.new"; die "keeping a copy of $BASE/root failed"; fi
  mv -T "$ROOT_OLD.new" "$ROOT_OLD"
}
# The EXIT trap of an install, update or repair. Before the stop, and once the units run again at the end (PHASE=started),
# it only cleans up. In between, a failure:
# - before app/current switched (PHASE=stopped): root/ goes back to the copy (root/VERSION too), the new version folder
#   this run made and the staged copy are removed, and the units that ran start again on the version that ran;
# - after the switch (PHASE=switched), or once the last steps began without a switch (PHASE=committed: the engine
#   firewall, config and units are of the new root files): root/ stays new (the new version needs it), units rendered
#   from it when step 13 had not put them in yet, and the units start again; after a switch the bootstrap goes back to
#   the previous version by itself when the new one does not start.
# A second Ctrl-C or a closed SSH session while it puts things back is ignored: it never leaves root/ half swapped.
# shellcheck disable=SC2317  # (it runs from the EXIT trap)
on_exit() {
  local rc=$? u started=()
  trap '' INT TERM HUP PIPE
  set +e
  if [ "$rc" -ne 0 ] && { [ "$PHASE" = stopped ] || [ "$PHASE" = switched ] || [ "$PHASE" = committed ]; }; then
    local units_note=""
    [ "$PHASE" = stopped ] || refresh_units || units_note=" (the units could not be rendered from the new root files: run the installer again)"
    if [ "$PHASE" = stopped ]; then
      if [ -d "$ROOT_OLD" ]; then
        rm -rf "$BASE/.install-root-failed"
        if mv -T "$BASE/root" "$BASE/.install-root-failed" 2>/dev/null && mv -T "$ROOT_OLD" "$BASE/root"; then
          rm -rf "$BASE/.install-root-failed"
        else
          [ -d "$BASE/root" ] || mv -T "$BASE/.install-root-failed" "$BASE/root"
          echo "install: putting back $BASE/root failed; run the installer again (repair)" >&2
        fi
      fi
      rm -rf "${DEST:-/nonexistent}.partial"
      if [ "$DEST_NEW" = 1 ] && [ -n "${DEST:-}" ] && [ "$(readlink "$BASE/app/current" 2>/dev/null)" != "versions/$VERSION" ]; then rm -rf "$DEST"; fi
    fi
    if have_systemd; then
      for u in ${WAS_ACTIVE[@]+"${WAS_ACTIVE[@]}"}; do systemctl start "$u" >/dev/null 2>&1 && started+=("$u"); done
    fi
    if [ "$PHASE" = stopped ]; then
      echo "install: the $CMD did not finish (exit $rc). $BASE/root is as it was$([ -n "$OLD_CURRENT" ] && echo " and ${OLD_CURRENT#versions/} is still the app")$([ ${#started[@]} -gt 0 ] && echo "; started again: ${started[*]}"). See the message above, then run it again." >&2
    else
      if [ "$PHASE" = switched ]; then
        echo "install: the $CMD did not finish after the switch to $VERSION (exit $rc)$([ ${#started[@]} -gt 0 ] && echo "; started again: ${started[*]} (the server goes back to ${OLD_CURRENT#versions/} by itself if $VERSION does not start)")$units_note. See the message above." >&2
      else
        echo "install: the $CMD did not finish in its last steps (exit $rc): the root files of $VERSION stay$([ ${#started[@]} -gt 0 ] && echo "; started again: ${started[*]}")$units_note. See the message above, then run it again." >&2
      fi
    fi
    [ ${#started[@]} -eq ${#WAS_ACTIVE[@]} ] || echo "install: not every unit started again: sudo systemctl start ${WAS_ACTIVE[*]}" >&2
  fi
  rm -rf "$KIT_WORK" "$RKIT" "$ITMP" "${DL_WORK:-}" "$STAGE" "$ROOT_OLD" "$ROOT_OLD.new"
  exit "$rc"
}
# stage_version: the kit's version copied to $STAGE/$VERSION (a root-only folder: the server account cannot reach it
# while its processes run), owned by the server account, on the disk. Step 9 renames it into app/versions.
stage_version() {
  rm -rf "$STAGE"; mkdir -m 700 "$STAGE"; chown root:root "$STAGE"
  cp -a --no-preserve=ownership "$BUNDLE" "$STAGE/$VERSION" || { rm -rf "$STAGE"; die "copying $VERSION to $STAGE failed (is the disk full?)"; }
  chown -R "$SRV_USER:$SRV_GRP" "$STAGE/$VERSION"
  # the modes mycel-ctl's copyTree gives (folders 755, programs 755, other files 644), never the kit's own: the launcher
  # and the engine sandbox (another account) read app/current/native, and `repair` copies an installed version whose
  # files an app-only update of 0.5.6/0.5.7 left 0640/0750 (server umask 027)
  find "$STAGE/$VERSION" -type d -exec chmod 755 {} +
  find "$STAGE/$VERSION" -type f -perm /111 -exec chmod 755 {} +
  find "$STAGE/$VERSION" -type f ! -perm /111 -exec chmod 644 {} +
  # on disk before it gets its name (QA TC-279): after a power loss, a version whose files never reached the disk fails
  # the bootstrap's check, the server rolls back to the version before, which may not read the migrated DB, and stops.
  # sync -f: one syncfs of the file system with the new version, not an fsync per file.
  sync -f "$STAGE/$VERSION" || { rm -rf "$STAGE"; die "writing $VERSION to the disk failed"; }
}
# END update space and rollback

# ---- 2b) public address, app connectors and the Google Drive client: checked before anything changes ----
# (runs on every install / repair / update; the server account still runs here, so its files are read with O_NOFOLLOW,
# non-blocking, as a regular single-link file of at most 1 MiB, and nothing from them is trusted without a check)
if [ "$CMD" != check ]; then
  [ -z "$DRIVE_CLIENT" ] || (umask 077 && cat "$DRIVE_CLIENT" > "$KIT_WORK/drive-in.json")
  MYCEL_I_OLD="$BASE/config/server.json" MYCEL_I_OLDDRIVE="$BASE/secrets/integrations/google-drive/client.json" \
  MYCEL_I_PUBHOST="$PUBLIC_HOST" MYCEL_I_APPCONN="$APP_CONNECTORS" \
  MYCEL_I_IN="${DRIVE_CLIENT:+$KIT_WORK/drive-in.json}" MYCEL_I_OUT="$KIT_WORK/drive-client.json" kitbun -e '
const fs = require("fs"), e = process.env
const CALLBACK = "/api/integrations/google-drive/callback"
const HOST_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/
const fail = (m) => { console.error(m); process.exit(3) }
const readSafe = (p) => {
  let fd; try { fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK) } catch { return null }
  try { const st = fs.fstatSync(fd); if (!st.isFile() || st.nlink !== 1 || st.size > 1048576) return null; return JSON.parse(fs.readFileSync(fd, "utf8")) }
  catch { return null } finally { fs.closeSync(fd) }
}
const old = readSafe(e.MYCEL_I_OLD) ?? {}
const oldHost = typeof old.tunnel?.host === "string" && HOST_RE.test(old.tunnel.host) ? old.tunnel.host : null
const host = e.MYCEL_I_PUBHOST === "none" ? null : e.MYCEL_I_PUBHOST || oldHost
const app = e.MYCEL_I_APPCONN === "" ? old.appConnectors === true : e.MYCEL_I_APPCONN === "1"
if (e.MYCEL_I_APPCONN === "1" && !host) fail("app connectors need a public address: add --public-host HOST")
if (app && !host) console.error("warning: server.json turns app connectors on but has no public address: they stay off")
if (!e.MYCEL_I_IN) {
  // a new public host: an installed Drive client still names the old callback, so Google sign-in would fail
  const d = e.MYCEL_I_PUBHOST ? readSafe(e.MYCEL_I_OLDDRIVE) : null
  let dh = null; try { dh = d ? new URL(d.redirectUri).host : null } catch {}
  if (dh && dh !== host) console.error(`warning: the Google Drive client redirects to ${HOST_RE.test(dh) ? dh : "another host"}, not ${host ?? "a public host"}: give a new client with --google-drive-client`)
  process.exit(0)
}
if (!host) fail("--google-drive-client needs a public address: add --public-host HOST")
let j; try { j = JSON.parse(fs.readFileSync(e.MYCEL_I_IN, "utf8")) } catch { fail("--google-drive-client: the file is not JSON") }
const ok = (u) => { try { const x = new URL(u); return x.protocol === "https:" && !x.username && !x.password && !x.search && !x.hash && x.pathname === CALLBACK && (!host || x.host === host) } catch { return false } }
const want = `https://${host ?? "<public host>"}${CALLBACK}`
let out
if (j && typeof j.web === "object" && j.web) {
  // the file Google Cloud downloads for a web client: pick the redirect URI of this server
  const r = (Array.isArray(j.web.redirect_uris) ? j.web.redirect_uris : []).filter((u) => typeof u === "string" && ok(u))
  if (r.length !== 1) fail(`--google-drive-client: the client needs exactly one redirect URI ${want} (found ${r.length})`)
  out = { clientId: j.web.client_id, clientSecret: j.web.client_secret, redirectUri: r[0] }
} else if (j && typeof j === "object" && !Array.isArray(j)) {
  const extra = Object.keys(j).filter((k) => !["clientId", "clientSecret", "redirectUri"].includes(k))
  if (extra.length) fail("--google-drive-client: unknown keys " + extra.join(", "))
  if (!ok(j.redirectUri)) fail(`--google-drive-client: redirectUri must be ${want}`)
  out = { clientId: j.clientId, clientSecret: j.clientSecret, redirectUri: j.redirectUri }
} else fail("--google-drive-client: the file is not a Google OAuth client")
if (typeof out.clientId !== "string" || !out.clientId || out.clientId.length > 512) fail("--google-drive-client: clientId is missing")
if (typeof out.clientSecret !== "string" || !out.clientSecret || out.clientSecret.length > 4096) fail("--google-drive-client: clientSecret is missing")
fs.writeFileSync(e.MYCEL_I_OUT, JSON.stringify(out, null, 2) + "\n", { mode: 0o600 })
' || { rm -f "$KIT_WORK/drive-in.json" "$KIT_WORK/drive-client.json"; die "nothing changed (see the message above)"; }
  rm -f "$KIT_WORK/drive-in.json"
fi

# ---- 2c) free space for the new version, before packages and downloads use any (QA TC-339; again before the stop) ----
space_for_version
check_space

# ---- 3) distribution packages: the list's groups for this system (root/packages.json). The always groups stop the
# install when they cannot be installed or are below their floor; the default groups (not with --minimal) only warn:
# the server runs without them, and a repair tries again. ----
RESTRICT_USERNS=$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)
if [ "$LIST_OK" = 1 ]; then
  # shellcheck disable=SC2034 # packages.sh reads it (the list's "when": userns-restricted)
  PK_USERNS_RESTRICTED=$RESTRICT_USERNS
  read -r -a PKGS <<< "$(pk_packages "$DISTRO" "$ARCH" minimal | tr '\n' ' ')"
  [ ${#PKGS[@]} -gt 0 ] || die "the kit's list has no packages for $DISTRO $ARCH"
  # the default groups in two transactions: the browser's libraries first, so one package of another group that cannot
  # be installed does not keep the browser from working
  BPKGS=() EXTRA=()
  if [ "$PROFILE" != minimal ]; then
    read -r -a BPKGS <<< "$(pk_packages "$DISTRO" "$ARCH" browser | grep -vxF -f <(printf '%s\n' "${PKGS[@]}") | tr '\n' ' ' || true)"
    read -r -a EXTRA <<< "$(pk_packages "$DISTRO" "$ARCH" "$PROFILE" | grep -vxF -f <(printf '%s\n' "${PKGS[@]}" ${BPKGS[@]+"${BPKGS[@]}"}) | tr '\n' ' ' || true)"
  fi
  SYNC_RESULT=ok SYNC_DETAIL=""
  if [ "$SKIP_APT" = 0 ]; then
    # apt prints nothing here: on a new server this step takes several minutes (LibreOffice, fonts, the browser's
    # libraries) and looked hung (QA on WSL2, 2026-11-27); a line every minute says it still runs
    # shellcheck disable=SC2034 # packages.sh reads it (pk__heartbeat)
    PK_APT_HEARTBEAT=60
    say "installing packages: ${PKGS[*]}"
    say "(on a new server the packages take several minutes; a line every minute shows that it is still working)"
    pk_apt_install -- "${PKGS[@]}" || die "apt-get install failed (see above)"
    for batch in browser rest; do
      if [ "$batch" = browser ]; then B=(${BPKGS[@]+"${BPKGS[@]}"}); else B=(${EXTRA[@]+"${EXTRA[@]}"}); fi
      [ ${#B[@]} -gt 0 ] || continue
      say "installing default packages (--minimal leaves them out): ${B[*]}"
      rc=0; pk_apt_install -- "${B[@]}" || rc=$?
      if [ "$rc" != 0 ]; then
        warn "these default packages did not install (see above); the server runs without them, and \`sudo $0 repair\` tries again: ${B[*]}"
        # not enough disk space (3) needs an administrator; anything else is tried again later
        if [ "$rc" = 3 ]; then SYNC_RESULT=$(pk_worse "$SYNC_RESULT" blocked); else SYNC_RESULT=$(pk_worse "$SYNC_RESULT" incomplete); fi
        SYNC_DETAIL="${SYNC_DETAIL:+$SYNC_DETAIL; }not installed: ${B[*]}"
      fi
    done
  fi
  FLOORS=$(pk_check_floors "$DISTRO" "$ARCH" minimal) || die "${FLOORS//$'\n'/; }$([ "$SKIP_APT" = 1 ] && echo " (--skip-apt)")"
  if [ "$PROFILE" != minimal ] && ! FLOORS=$(pk_check_floors "$DISTRO" "$ARCH" "$PROFILE"); then warn "${FLOORS//$'\n'/; }"; fi
  if MISS=$(pk_missing ${BPKGS[@]+"${BPKGS[@]}"} ${EXTRA[@]+"${EXTRA[@]}"} | tr '\n' ' ') && [ -n "$MISS" ]; then
    warn "not installed (default groups): $MISS"
    if [ "$SKIP_APT" = 0 ]; then SYNC_RESULT=$(pk_worse "$SYNC_RESULT" incomplete); else SYNC_RESULT=$(pk_worse "$SYNC_RESULT" blocked); fi
    SYNC_DETAIL="${SYNC_DETAIL:+$SYNC_DETAIL; }missing: $MISS"
  fi
else
  # a bundle from before the list: the packages of its deps.txt (one "package" or "package>=version" per line), as then
  [ -f "$BUNDLE/deps.txt" ] || die "the kit has no list of system packages (root/packages.json, or deps.txt of an older kit)"
  PKGS=() MINS=()
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%%#*}; line=$(printf '%s' "$line" | tr -d '[:space:]')
    [ -n "$line" ] || continue
    [[ "$line" =~ ^([a-z0-9][a-z0-9.+-]*)(>=([0-9][0-9A-Za-z.+:~-]*))?$ ]] || { warn "deps.txt: cannot read \"$line\""; continue; }
    PKGS+=("${BASH_REMATCH[1]}"); MINS+=("${BASH_REMATCH[3]}")
  done < "$BUNDLE/deps.txt"
  # (the AppArmor profile below needs apparmor_parser where the kernel restricts user namespaces)
  [ "$RESTRICT_USERNS" = 1 ] && PKGS+=(apparmor) && MINS+=("")
  if [ "$SKIP_APT" = 0 ]; then
    say "installing packages: ${PKGS[*]}"
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq >/dev/null || die "apt-get update failed"
    apt-get install -y -qq --no-install-recommends "${PKGS[@]}" >/dev/null || die "apt-get install failed"
  fi
  for i in "${!PKGS[@]}"; do
    pkg=${PKGS[$i]} min=${MINS[$i]}
    have=$(dpkg-query -W -f='${Version}' "$pkg" 2>/dev/null || true)
    [ -n "$have" ] || die "package $pkg is not installed$([ "$SKIP_APT" = 1 ] && echo " (--skip-apt)")"
    if [ -n "$min" ] && ! dpkg --compare-versions "$have" ge "$min"; then die "package $pkg is $have, at least $min is needed"; fi
  done
fi
for c in bwrap nft curl sha256sum tar runuser; do command -v "$c" >/dev/null 2>&1 || die "$c is missing (packages: ${PKGS[*]})"; done
BWRAP_V=$(bwrap --version 2>/dev/null | awk '{print $2}')
dpkg --compare-versions "${BWRAP_V:-0}" ge 0.8.0 2>/dev/null || die "bubblewrap $BWRAP_V is too old (0.8.0 or newer: --disable-userns)"

# ---- 4) Ubuntu 24.04: unprivileged user namespaces only for bwrap (AppArmor profile; the global sysctl stays on) ----
# unprivileged user namespaces work for bwrap (as an unprivileged account)
userns_ok() { runuser -u nobody -- bwrap --unshare-user --ro-bind / / true >/dev/null 2>&1; }
# Our profile is refreshed when we installed it before; a NEW one is added only when bwrap cannot make a user
# namespace yet. AppArmor policy is kernel-wide: a second profile attached to /usr/bin/bwrap (another --id on this
# host, a distribution profile, another tenant sharing the kernel) makes the attachment ambiguous and then neither
# applies, which would break every install on the machine (seen when two test installs ran at once).
if [ "$RESTRICT_USERNS" = 1 ] && { [ -f "/etc/apparmor.d/$ID-bwrap" ] || ! userns_ok; }; then
  command -v apparmor_parser >/dev/null 2>&1 || die "kernel.apparmor_restrict_unprivileged_userns=1 but apparmor_parser is missing (package apparmor)"
  OTHER=$(grep -ls '/usr/bin/bwrap' /etc/apparmor.d/* 2>/dev/null | grep -vx "/etc/apparmor.d/$ID-bwrap" || true)
  [ -z "$OTHER" ] || warn "another AppArmor profile names /usr/bin/bwrap ($OTHER); checking that bwrap still works"
  T=$(mktemp)
  sed "s/@ID@/$ID/g" "$KROOT/apparmor-bwrap.in" > "$T"
  mkdir -p /etc/apparmor.d
  if ! cmp -s "$T" "/etc/apparmor.d/$ID-bwrap" 2>/dev/null; then install -o root -g root -m 644 "$T" "/etc/apparmor.d/$ID-bwrap"; fi
  rm -f "$T"
  if ! mountpoint -q /sys/kernel/security 2>/dev/null; then mount -t securityfs securityfs /sys/kernel/security 2>/dev/null || true; fi
  apparmor_parser -r "/etc/apparmor.d/$ID-bwrap" || die "loading the AppArmor profile /etc/apparmor.d/$ID-bwrap failed"
  say "AppArmor: $ID-bwrap lets /usr/bin/bwrap create user namespaces"
elif [ "$RESTRICT_USERNS" = 1 ]; then
  say "AppArmor: bwrap may already create user namespaces here (another profile allows it); no profile added"
fi
userns_ok || imgwarn "bwrap cannot create a user namespace as an unprivileged account (kernel.unprivileged_userns_clone=0, user.max_user_namespaces=0, a container without nesting, or an AppArmor profile in the way)"
# every turn gets its own network namespace (QA TC-309): mycel-sandbox needs CAP_SYS_ADMIN + CAP_NET_ADMIN of the
# turn's user namespace from bwrap. A distribution profile that strips them (e.g. a bwrap-userns-restrict AppArmor
# profile) would make every turn fail; say so now, in plain words
netns_ok() { runuser -u nobody -- bwrap --unshare-user --unshare-pid --disable-userns --die-with-parent --cap-drop ALL \
  --cap-add CAP_SYS_ADMIN --cap-add CAP_NET_ADMIN --ro-bind / / --proc /proc --dev /dev unshare -n true >/dev/null 2>&1; }
if userns_ok && ! netns_ok; then
  imgwarn "bwrap cannot give an AI turn its own network here (an AppArmor or SELinux policy removes namespace capabilities from bwrap's sandbox); every answer would fail. Allow /usr/bin/bwrap user namespaces without restriction (see /etc/apparmor.d/$ID-bwrap)"
fi
# nftables works here (a container needs CAP_NET_ADMIN in its own network namespace)
{ nft add table inet mycel_probe && nft delete table inet mycel_probe; } >/dev/null 2>&1 || imgwarn "nft cannot add a table (needs nf_tables and CAP_NET_ADMIN in this network namespace)"
if PF=$("$CTL_KIT" preflight "${PREFLIGHT_ARGS[@]}" 2>&1); then
  printf '%s\n' "$PF" > /dev/null
else
  [ "$HOSTED" = 1 ] && imgwarn "preflight failed for a hosted tenant: $(printf '%s' "$PF" | tr -d '\n' | cut -c1-800)"
  warn "preflight: $(printf '%s' "$PF" | tr -d '\n' | cut -c1-600)"
fi

# ---- 5) sysctl: ptrace only by parents (Debian's default is 0) ----
# A minimal Debian 13 has no procps (an always package now): no /etc/sysctl.d and no sysctl. The folder is made here,
# and without sysctl the value goes straight to /proc; the file sets it again at every boot (systemd-sysctl).
SYSCTL_F="/etc/sysctl.d/60-$ID.conf"
mkdir -p /etc/sysctl.d
printf '# %s (%s): processes of one account may not attach to each other (linux-runtime spec 3.1.1)\nkernel.yama.ptrace_scope = 1\n' "$PRODUCT_NAME" "$ID" > "$SYSCTL_F.tmp"
install -o root -g root -m 644 "$SYSCTL_F.tmp" "$SYSCTL_F"; rm -f "$SYSCTL_F.tmp"
set_ptrace_scope() {  # never lowers a scope the host set higher (2, 3)
  [ "$(cat /proc/sys/kernel/yama/ptrace_scope 2>/dev/null || echo 0)" -lt 1 ] || return 0
  if command -v sysctl >/dev/null 2>&1; then sysctl -q -p "$SYSCTL_F" >/dev/null 2>&1
  else { printf '1\n' > /proc/sys/kernel/yama/ptrace_scope; } 2>/dev/null; fi
}
if ! set_ptrace_scope || [ "$(cat /proc/sys/kernel/yama/ptrace_scope 2>/dev/null || echo 0)" -lt 1 ]; then
  if [ "$HOSTED" = 1 ] && [ "$(cat /proc/sys/kernel/yama/ptrace_scope 2>/dev/null || echo 0)" -lt 1 ]; then imgwarn "kernel.yama.ptrace_scope is below 1 and cannot be set here (a container: the host must set it, spec 6.3)"; fi
  [ "$(cat /proc/sys/kernel/yama/ptrace_scope 2>/dev/null || echo 0)" -ge 1 ] || warn "could not set kernel.yama.ptrace_scope = 1 (a container? the host must set it); diagnostics report it"
fi

# ---- 6) accounts ----
ensure_account() {  # name comment home
  local name=$1 desc=$2 home=$3 uid shell st
  if getent passwd "$name" >/dev/null; then
    # an existing account is only checked, never changed (the macOS installer's rule)
    uid=$(id -u "$name"); shell=$(getent passwd "$name" | cut -d: -f7)
    [ "$uid" -ge 100 ] && [ "$uid" -le 999 ] || die "$name exists with uid $uid outside the system range 100-999; refusing to use it"
    case "$shell" in /usr/sbin/nologin|/sbin/nologin|/usr/bin/false|/bin/false) ;; *) die "$name exists with the login shell $shell; refusing to use it" ;; esac
    st=$(passwd -S "$name" 2>/dev/null | awk '{print $2}')
    case "$st" in L|LK) ;; *) die "$name exists with a usable password (passwd -S: $st); refusing to use it (lock it: passwd -l $name)" ;; esac
    # an uninstall that kept the data locked and expired the account (usermod -L -e 1); the password stays locked
    if [ -n "$(getent shadow "$name" | cut -d: -f8)" ]; then usermod -e '' "$name" && say "$name: cleared the expiry an earlier uninstall set"; fi
  else
    getent group "$name" >/dev/null || groupadd --system "$name" || die "could not create group $name"
    useradd --system --gid "$name" --home-dir "$home" --shell /usr/sbin/nologin --no-create-home --comment "$desc" "$name" || die "could not create account $name"
    passwd -l "$name" >/dev/null 2>&1 || true
    say "created system account $name ($(id -u "$name"))"
  fi
  [ "$(id -gn "$name")" = "$name" ] || die "$name's primary group is $(id -gn "$name"), not $name"
  loginctl disable-linger "$name" >/dev/null 2>&1 || true
}
# axrun is the dev environment's run account (scripts/dev-env/srt/install-srt.sh): never the server's or the engine's
[ "$SRV_USER" != axrun ] && [ "$AGT_USER" != axrun ] || die "axrun is the dev environment's run account; give --server-user and --agent-user other names"
ensure_account "$SRV_USER" "$PRODUCT_NAME server ($ID)" "$BASE/data"
ensure_account "$AGT_USER" "$PRODUCT_NAME AI engine ($ID)" "$BASE/agent/home"
# the engine account is in no other group (the server reaches it only through run-launcher's group ownership)
[ "$(id -Gn "$AGT_USER")" = "$AGT_USER" ] || die "$AGT_USER is also in other groups ($(id -Gn "$AGT_USER")); remove them first"
SRV_UID=$(id -u "$SRV_USER"); AGT_UID=$(id -u "$AGT_USER")
SRV_GRP=$SRV_USER; AGT_GRP=$AGT_USER
AGT_GID=$(id -g "$AGT_USER")
say "accounts: $SRV_USER=$SRV_UID $AGT_USER=$AGT_UID"

# ---- wait for an update that runs ----
# an update that holds root/.update.lock (mycel-ctl update) is replacing root files: wait for it instead of racing it
# (as long as the update job may take: TimeoutStartSec=2h)
# (the lock stays with this installer until it exits; stop_units then stops an update job that is still only waiting)
if [ -d "$BASE/root" ] && [ ! -L "$BASE/root" ] && command -v flock >/dev/null 2>&1; then
  [ ! -L "$BASE/root/.update.lock" ] || die "$BASE/root/.update.lock is a link"
  [ -e "$BASE/root/.update.lock" ] || install -o root -g root -m 600 /dev/null "$BASE/root/.update.lock"
  exec 9<"$BASE/root/.update.lock"   # flock(2) needs no write access
  flock -n 9 || { say "waiting for an update that is running (mycel-ctl update)"; flock -w 7200 9 || die "an update (mycel-ctl update) is still running after 2 hours; run the installer again when it is done"; }
fi
# ---- 6b) the slow steps, while the server still runs: an update or a repair stops it only for the switch ----
# The distribution packages are in (3). Here the pinned headless browser and the list's Python programs are downloaded,
# built and started once next to the versions in use (packages.sh prepares them in folders of their own and leaves
# current as it is), and the engines named with --engine are downloaded and checked. After the stop below, steps 7b and 8
# only switch to them, so a slow mirror or download does not add to the time the team server is down.
# (After the update lock above: a `mycel-ctl update` that runs finishes first and cannot switch these away.)
# Root-only, on disk (/tmp may be a small tmpfs); removed when the installer ends.
DL_WORK=$(mktemp -d /var/tmp/mycel-install.XXXXXX)
trap on_exit EXIT
# a signal (Ctrl-C, a closed SSH session) goes through the same trap: the units are never left stopped
trap 'exit 130' INT
trap 'exit 143' TERM HUP
PY_NOT_READY=" "
VIDEO_READY=0
if [ "$LIST_OK" = 1 ]; then
  if pk_artifacts "$PROFILE" | grep -qx chrome-headless-shell; then
    say "browser: preparing chrome-headless-shell $(pk_art chrome-headless-shell "linux-$ARCH" version) while the server runs"
    pk_browser_prepare "$PK_OPT/chrome-headless-shell" "linux-$ARCH" || { warn "the pinned headless browser was not installed (see above)"; SYNC_RESULT=$(pk_worse "$SYNC_RESULT" incomplete); }
  fi
  # (a repair without --from reads the installed version's packages.sh, which may be older than this script: without
  # pk_python_prepare, step 7b builds the venv as before)
  if declare -F pk_python_prepare >/dev/null; then
    for PY in $(pk_pythons "$PROFILE"); do
      say "python: preparing $PY $(pk_py "$PY" version) while the server runs"
      # not in a subshell: pk_python_install below knows what this run built (PK_PY_PREPARED)
      pk_python_prepare "$PK_OPT/python/$PY" "$PY" || PY_NOT_READY+="$PY "
    done
  fi
  # the promo video's node and HyperFrames CLI (the video group; a repair with an older packages.sh has no pk_video_*)
  if pk_artifacts "$PROFILE" | grep -qx hyperframes && declare -F pk_video_prepare >/dev/null; then
    say "video: preparing node and HyperFrames $(pk_art hyperframes any version) while the server runs"
    # not in a subshell: pk_video_install below knows what this run built (PK_HF_PREPARED)
    if pk_video_prepare "$PK_OPT/hyperframes" "linux-$ARCH"; then VIDEO_READY=1; else warn "the promo video's MP4 tools were not installed (see above)"; fi
  fi
fi
fetch_engines

# ---- free space again (the packages and downloads above took some), then the new version copied while the server
# still runs (QA TC-339). Nothing has stopped yet, so a refusal changes nothing. ----
drop_stale
space_for_version
check_space
# The copy: in a root-only folder of the install folder (the server account owns app/versions, and its processes still
# run: root copies and chowns only where they cannot reach), renamed into app/versions after the stop. A first install
# (no install folder yet) copies after the stop, as before.
STAGED=0
if [ -d "$BASE" ] && [ ! -L "$BASE" ] && [ "$(stat -c %u "$BASE")" = 0 ]; then
  say "copying $VERSION while the server runs"
  stage_version
  STAGED=1
fi

# ---- stop the units and every process of both accounts before touching their folders ----
# from here on a failure starts the units that run now again (on_exit)
OLD_CURRENT=$(readlink "$BASE/app/current" 2>/dev/null || true)
rm -rf "$ROOT_OLD" "$ROOT_OLD.new" "$BASE/.install-root-failed"   # (an earlier run that was killed: never put back a copy from then)
record_active
PHASE=stopped
stop_units
kill_accounts

# ---- folders (spec 3.1.1) ----
# shellcheck disable=SC2034  # used by safe-fs.sh
SAFE_ROOTS=("$BASE")
# shellcheck source=linux/safe-fs.sh
. "$KROOT/safe-fs.sh"
mk root root 755 "$BASE"
rm -rf "$ITMP"; mkdir -m 700 "$ITMP"; chown root:root "$ITMP"
mk "$SRV_USER" "$SRV_GRP" 755 "$BASE/app"
mk "$SRV_USER" "$SRV_GRP" 755 "$BASE/app/versions"
mk "$SRV_USER" "$AGT_GRP" 750 "$BASE/app/engines"
# data kept by an earlier uninstall: it gave the folders to root (so no deleted uid owns them); give them back.
# Folders and single-link files only, and only what root or no account owns.
for d in data team config secrets setup; do
  if [ -d "$BASE/$d" ] && [ ! -L "$BASE/$d" ] && [ "$(stat -c %U "$BASE/$d")" != "$SRV_USER" ]; then
    find "$BASE/$d" \( -type d -o \( -type f -links 1 \) \) \( -user root -o -nouser \) -exec chown -h "$SRV_USER:$SRV_GRP" {} +
    say "gave the kept $d/ folder back to $SRV_USER"
  fi
done
mk "$SRV_USER" "$SRV_GRP" 700 "$BASE/data"
mk "$SRV_USER" "$SRV_GRP" 700 "$BASE/team"
mk "$SRV_USER" "$SRV_GRP" 700 "$BASE/config"
mk "$SRV_USER" "$SRV_GRP" 700 "$BASE/secrets"
mk "$SRV_USER" root 750 "$BASE/setup"
mk "$SRV_USER" root 750 "$BASE/status"
# a Codex login kept by `uninstall --keep-logins` is root's until now
if [ -d "$BASE/agent/codex-auth" ] && [ ! -L "$BASE/agent" ] && [ ! -L "$BASE/agent/codex-auth" ] && [ "$(stat -c %U "$BASE/agent/codex-auth")" = root ]; then
  find "$BASE/agent/codex-auth" \( -type d -o \( -type f -links 1 \) \) -user root -exec chown -h "$AGT_USER:$AGT_GRP" {} +
fi
mk "$AGT_USER" "$AGT_GRP" 700 "$BASE/agent"
mk root root 555 "$BASE/agent/home"
mk "$AGT_USER" "$AGT_GRP" 700 "$BASE/agent/codex-auth"
mk root root 755 "$BASE/run"
# setgid on both socket folders: Linux otherwise gives new sockets the creator's primary group. The gate runs as
# the server account, but tools.sock (0660) must inherit the engine group so the engine can connect.
mk "$SRV_USER" "$AGT_GRP" 2750 "$BASE/run/tools"
# The reverse direction: the launcher runs as the engine account, but launcher.sock (0660) needs the server group.
# (macOS gives new files the folder's group by itself.)
mk "$AGT_USER" "$SRV_GRP" 2750 "$BASE/run-launcher"
mk root root 755 "$BASE/root"
keep_root

# ---- 7) root-owned files ----
# root/VERSION names the kit the root programs came from. An older kit (re-run to repair after in-app updates) leaves
# newer ones in place: the launcher, the sandbox helper and the bootstrap only move forward (mycel-ctl update replaces
# them from a verified newer release).
ROOT_V=$( { tr -d '[:space:]' < "$BASE/root/VERSION"; } 2>/dev/null || true)
ROOT_KEEP=0
if [[ "$ROOT_V" =~ ^[0-9A-Za-z][0-9A-Za-z.+_-]{0,49}$ ]] && [ "$(kitbun "$ADMIN_JS" compare-versions "$ROOT_V" "$VERSION")" = 1 ]; then
  ROOT_KEEP=1
  warn "the root programs (bootstrap, launcher, sandbox helper, mycel-ctl) stay at $ROOT_V, newer than this kit ($VERSION); to go back, uninstall (the data is kept) and install $VERSION"
fi
# BEGIN box runner retire
# native/cmd/mycel-ctl/update_test.go runs the text between BEGIN and END.
# The box runner of the dev environment is gone (docs/DECISIONS.md "Dev environment: box runner removed, srt only"). The
# same step as retireBoxRunner in native/cmd/mycel-ctl/update.go: the service of scripts/dev-env/install-trial.sh (up to
# v0.5.0-beta.1), its drop-in of the team server (only when it names the box socket and not srt: install-srt.sh writes
# the same file) and root/mycel-boxd go. The team server is stopped here (stop_units) and starts after the
# daemon-reload below. The box state stays: box folders were mounts of project folders, and a delete through a mount
# deletes team files (docs/INSTALL-LINUX.md "Removed: the box runner"). Every step is a warning, never a stop.
box_mounts() { findmnt -rn -o TARGET 2>/dev/null | grep -E "^($BASE/boxd|$BASE/boxd-storage|/var/lib/mycel-boxd|/run/mycel-boxd)(/|\$)" | sort -r || true; }
retire_box_runner() {
  local unit="$UNIT_DIR/mycel-boxd.service" dropin="$UNIT_DIR/$ID-server.service.d/dev-env.conf" done=0 p m left=""
  if [ "$SYSTEMD" = 1 ] && have_systemd && [ -f "$unit" ]; then
    systemctl disable --now mycel-boxd.service >/dev/null 2>&1 || warn "mycel-boxd.service did not stop"
    # the boxes run in the box account's own systemd session, not in the service; their mounts are host mounts
    if id mycel-devbox >/dev/null 2>&1; then
      runuser -u mycel-devbox -- env XDG_RUNTIME_DIR="/run/user/$(id -u mycel-devbox)" podman rm -af -t 5 >/dev/null 2>&1 \
        || warn "the boxes of mycel-devbox did not stop"
    fi
    for m in $(box_mounts); do umount "$m" 2>/dev/null || umount -l "$m" 2>/dev/null || true; done
    [ -z "$(box_mounts)" ] || warn "box mounts are still there: $(box_mounts | tr '\n' ' '). Do not delete below them; reboot, then remove the box state"
    rm -f "$unit" /usr/local/sbin/mycel-boxd && done=1
    systemctl reset-failed mycel-boxd.service >/dev/null 2>&1 || true
    say "the box runner of the dev environment is removed: mycel-boxd.service and its boxes are stopped and its unit file is gone"
  fi
  if [ -f "$dropin" ] && grep -qs MYCEL_BOXD_SOCK "$dropin" && ! grep -qs MYCEL_DEV_ENV_RUNNER=srt "$dropin"; then
    rm -f "$dropin"; rmdir "$(dirname "$dropin")" 2>/dev/null || true; done=1
    warn "the dev environment is off: $dropin turned on the removed box runner. To use the dev environment, install srt: scripts/dev-env/srt/install-srt.sh"
  fi
  rm -f "$BASE/root/mycel-boxd"
  [ "$done" = 1 ] || return 0
  for p in "$BASE/boxd" "$BASE/boxd-storage" /var/lib/mycel-boxd /var/lib/mycel-boxd-trial /home/mycel-devbox; do [ ! -e "$p" ] || left="$left $p"; done
  [ -z "$left" ] || warn "the box state stays:$left (and the account mycel-devbox). docs/INSTALL-LINUX.md \"Removed: the box runner\" says how to remove it"
}
# END box runner retire
rootfile() {  # mode name
  if [ "$ROOT_KEEP" = 1 ] && [ -f "$BASE/root/$2" ] && [ ! -L "$BASE/root/$2" ]; then return 0; fi
  nolink "$BASE/root/$2"
  install -o root -g root -m "$1" "$KROOT/$2" "$BASE/root/$2" || die "installing root/$2 failed"
}
# mycel-ctl first (as in mycel-ctl update, update.go ctlProgram): a reset after any root program changed then leaves the
# new mycel-ctl, whose `status` says "AN UPDATE DID NOT FINISH" (0.4.0's has no such check; QA TC-340 retest). The new
# mycel-ctl works with the old programs and units until the rest are in.
for f in mycel-ctl mycel-bootstrap mycel-launcher mycel-sandbox mycel-account set-claude-token; do rootfile 755 "$f"; done
retire_box_runner
rootfile 644 safe-fs.sh
# the one list of system packages, its flat copy and its reader: `mycel-ctl update` syncs this machine to them
# (packages.sh sync) and compares root/packages.synced with the list. A kit from before the list has none.
for f in packages.json packages.flat packages.sh; do [ ! -f "$KROOT/$f" ] || rootfile 644 "$f"; done
# the promo video's HyperFrames lock (the sync of the video group installs from root/hyperframes/)
if [ -f "$KROOT/hyperframes/package-lock.json" ]; then
  mk root root 755 "$BASE/root/hyperframes"
  for f in hyperframes/package.json hyperframes/package-lock.json; do rootfile 644 "$f"; done
fi
# the dev environment's install files (root/dev-env-srt/, a kit since this change): root runs install-srt.sh and
# uninstall-srt.sh from this root-owned copy only, never from app/ (the server account's)
if [ -d "$KROOT/dev-env-srt" ]; then
  mk root root 755 "$BASE/root/dev-env-srt"
  mk root root 755 "$BASE/root/dev-env-srt/system"
  for f in "$KROOT"/dev-env-srt/* "$KROOT"/dev-env-srt/system/*; do [ -f "$f" ] && rootfile 644 "${f#"$KROOT"/}"; done
fi
# the unit templates go with the root programs (mycel-ctl render-units and update read them from root/systemd/)
mk root root 755 "$BASE/root/systemd"
for t in firewall.service firewall.timer launcher.service server.service update.service update.timer slice; do rootfile 644 "systemd/$t.in"; done
# root's own copies of the programs safe operations 1A run (docs/SAFE-OPS-1A.md; QA 2026-10-30 B1): a 1A job runs only
# executables that root owns in folders only root can write, and the version folders belong to the server account (the
# server's own updates write them). The server unit names this folder (MYCEL_SAFE_OPS_BIN); `mycel-ctl update` keeps it
# current. With newer root programs kept (ROOT_KEEP), the copies of that newer version stay too.
mk root root 755 "$BASE/root/safe-ops"
if [ "$ROOT_KEEP" = 0 ] || [ ! -f "$BASE/root/safe-ops/mycel-safeops" ] || [ ! -f "$BASE/root/safe-ops/pandoc" ]; then
  [ "$ROOT_KEEP" = 0 ] || warn "root/safe-ops is incomplete; it gets the programs of this kit ($VERSION): run \`sudo $BASE/root/mycel-ctl safe-ops status\` after the install"
  put "$BUNDLE/native/mycel-safeops" root root 755 "$BASE/root/safe-ops/mycel-safeops"
  put "$BUNDLE/bin/pandoc" root root 755 "$BASE/root/safe-ops/pandoc"
fi
if [ "$ROOT_KEEP" = 0 ]; then
  printf '%s\n' "$VERSION" > "$ITMP/root-version"
  install -o root -g root -m 644 "$ITMP/root-version" "$BASE/root/VERSION"
fi
# the sandbox's /etc (spec 3.3.3): the real /etc/passwd would show the tenant's accounts
SBX="$BASE/root/sandbox-etc"
nolink "$SBX"; rm -rf "$SBX.new"; mkdir -m 755 "$SBX.new"
printf 'root:x:0:0::/:/usr/sbin/nologin\n%s:x:%s:%s::/nonexistent:/usr/sbin/nologin\n' "$AGT_USER" "$AGT_UID" "$AGT_GID" > "$SBX.new/passwd"
printf 'root:x:0:\n%s:x:%s:\n' "$AGT_USER" "$AGT_GID" > "$SBX.new/group"
printf '127.0.0.1 localhost\n::1 localhost\n' > "$SBX.new/hosts"
printf 'passwd: files\ngroup: files\nhosts: files\n' > "$SBX.new/nsswitch.conf"
: > "$SBX.new/empty"
mkdir "$SBX.new/empty.d"
chown -R root:root "$SBX.new"; chmod 644 "$SBX.new"/{passwd,group,hosts,nsswitch.conf,empty}; chmod 555 "$SBX.new/empty.d"; chmod 755 "$SBX.new"
rm -rf "$SBX"; mv -T "$SBX.new" "$SBX"
# the engine firewall's input (mycel-ctl firewall apply; spec 3.4)
printf '{"format":1,"id":"%s","engineUid":%s,"serverUid":%s,"proxyPort":%s,"serverPort":%s,"deployment":"%s","serverAllowPrivate":[]}\n' \
  "$ID" "$AGT_UID" "$SRV_UID" "$PROXY_PORT" "$PORT" "$DEPLOYMENT" > "$ITMP/firewall.conf.json"
install -o root -g root -m 644 "$ITMP/firewall.conf.json" "$BASE/root/firewall.conf.json"

# ---- 7b) the list's programs: the pinned headless browser for HTML to PDF (default groups, not with --minimal) in
# /opt/trina/chrome-headless-shell/<version> (root's; one per machine, shared by every install id), named in
# /etc/default/<id> as MYCEL_HTML_PDF_BROWSER. packages.sh downloads and tests a version before current points to it, keeps
# the version before it until the next switch, and leaves a newer version another install put there. A failure only
# warns: HTML to PDF says there is no browser. root/packages.synced records the list and the result: mycel-ctl update
# tries again after some hours when it is "incomplete" (a download), and when the list changes. ----
if [ "$LIST_OK" = 1 ]; then
  BROWSER_V=""
  if pk_artifacts "$PROFILE" | grep -qx chrome-headless-shell; then
    # (downloaded and tested in 6b: here only current moves; a version that is not ready leaves one that runs)
    if BROWSER=$(pk_browser_switch "$PK_OPT/chrome-headless-shell" "linux-$ARCH"); then
      pk_set_env "/etc/default/$ID" MYCEL_HTML_PDF_BROWSER "$BROWSER" || die "writing /etc/default/$ID failed"
      BROWSER_V=$(pk__current_version "$PK_OPT/chrome-headless-shell")
      say "browser: chrome-headless-shell $BROWSER_V ($BROWSER)"
    else
      pk_set_env "/etc/default/$ID" MYCEL_HTML_PDF_BROWSER "" || die "writing /etc/default/$ID failed"
      warn "no headless browser runs here, so HTML to PDF stays off (see above); \`sudo $0 repair\` tries again"
      SYNC_RESULT=$(pk_worse "$SYNC_RESULT" incomplete) SYNC_DETAIL="${SYNC_DETAIL:+$SYNC_DETAIL; }no chrome-headless-shell runs"
    fi
  else
    pk_set_env "/etc/default/$ID" MYCEL_HTML_PDF_BROWSER "" || die "writing /etc/default/$ID failed"
  fi
  # the list's Python programs (default groups): a venv each in /opt/trina/python/<name>, current -> the pinned one. The
  # server finds the program there by itself; a failure only warns (Gmail, Calendar, Docs and Sheets stay off)
  # (built in 6b; one that failed there is not built again while the server is stopped: a current that runs stays)
  for PY in $(pk_pythons "$PROFILE"); do
    if [[ "$PY_NOT_READY" != *" $PY "* ]] && PYPATH=$(pk_python_install "$PK_OPT/python/$PY" "$PY"); then say "python: $PY $(pk_py "$PY" version) ($PYPATH)"
    else
      warn "$PY was not installed (see above), so what needs it stays off; \`sudo $0 repair\` tries again"
      SYNC_RESULT=$(pk_worse "$SYNC_RESULT" incomplete) SYNC_DETAIL="${SYNC_DETAIL:+$SYNC_DETAIL; }$PY not installed"
    fi
  done
  # the promo video's MP4 (the video group): built in 6b, only switched here. The server finds node and the CLI in
  # /opt/trina by itself; a failure only warns (the chat says the MP4 cannot be made here)
  if pk_artifacts "$PROFILE" | grep -qx hyperframes && declare -F pk_video_install >/dev/null; then
    if [ "$VIDEO_READY" = 1 ] && VIDEO=$(pk_video_install "$PK_OPT/hyperframes" "linux-$ARCH"); then say "video: HyperFrames $(pk_art hyperframes any version) ($VIDEO)"
    else
      warn "the promo video's MP4 stays off (see above); \`sudo $0 repair\` tries again"
      SYNC_RESULT=$(pk_worse "$SYNC_RESULT" incomplete) SYNC_DETAIL="${SYNC_DETAIL:+$SYNC_DETAIL; }hyperframes not installed"
    fi
  fi
  pk_write_synced "$BASE/root/packages.synced" "$(pk_sha256 "$KROOT/packages.json")" "$SYNC_RESULT" "$SYNC_DETAIL" "$BROWSER_V" \
    || die "writing $BASE/root/packages.synced failed"
fi

# ---- 8) engines: app/engines/<name>/<sha12>/<name>, current -> <sha12> ----
install_engines
[ -n "$CLAUDE_CMD$CODEX_CMD" ] || die "no engine: give --engine claude and/or --engine codex"
ENGINE_ARGS=""
[ -n "$CLAUDE_CMD" ] && ENGINE_ARGS+="--allow-cmd $CLAUDE_CMD"
[ -n "$CODEX_CMD" ] && ENGINE_ARGS+="${ENGINE_ARGS:+ }--allow-cmd $CODEX_CMD"

# ---- 9) server version (fresh copy, chown only what root just copied), app/current and state.json ----
DEST="$BASE/app/versions/$VERSION"
nolink "$DEST"
[ -e "$DEST" ] || DEST_NEW=1
# (copied before the stop when it could be, and on disk already: stage_version)
[ "$STAGED" = 1 ] || stage_version
# a rename on the same disk; an app/ on another disk gets a copy, synced before it gets its name
rm -rf "$DEST.partial"; mv -T "$STAGE/$VERSION" "$DEST.partial"
sync -f "$DEST.partial" || die "writing $DEST to the disk failed"
rm -rf "$DEST"; mv -T "$DEST.partial" "$DEST"
# folders from here on warn instead of stopping: the rename is done, and some file systems refuse fsync on a folder
sync "$BASE/app/versions" || warn "syncing $BASE/app/versions failed (the file system may not sync folders)"
CUR_T=$(readlink "$BASE/app/current" 2>/dev/null || true)
CUR=""
if [[ "$CUR_T" =~ ^versions/([0-9A-Za-z][0-9A-Za-z.+_-]{0,49})$ ]] && [ -L "$BASE/app/current" ] && [ -f "$BASE/app/$CUR_T/manifest.json" ]; then
  CUR=${BASH_REMATCH[1]}
fi
if [ -f "$BASE/app/state.json" ] && [ ! -L "$BASE/app/state.json" ] && [ "$(stat -c %h "$BASE/app/state.json")" = 1 ]; then
  cp "$BASE/app/state.json" "$ITMP/state.old.json"
else
  echo null > "$ITMP/state.old.json"
fi
ACTION=$(kitbun "$ADMIN_JS" install-state --current "$CUR" --version "$VERSION" --state "$ITMP/state.old.json" --out "$ITMP/state.json") \
  || die "planning app/current failed"
case "$ACTION" in
  init|switch)
    nolink "$BASE/app"
    # a rename of a new link (as mycel-bootstrap and the in-app update switch): app/current is never missing
    rm -f "$BASE/app/.current-install"
    ln -s "versions/$VERSION" "$BASE/app/.current-install"
    chown -h "$SRV_USER:$SRV_GRP" "$BASE/app/.current-install"
    mv -f -T "$BASE/app/.current-install" "$BASE/app/current"
    RUNNING=$VERSION
    # a failure from here on keeps the new root files (the new version needs them) and starts the units again
    [ "$ACTION" = init ] || PHASE=switched
    [ "$ACTION" = switch ] && say "switching $CUR -> $VERSION ($CUR stays for roll-back; the server goes back to it by itself if $VERSION does not start)"
    ;;
  repair) RUNNING=$CUR ;;
  older)
    RUNNING=$CUR
    # an older image tag (Docker) or kit: say plainly whether that version could run at all. A version below the reader
    # level of the running one's migrations cannot open the database it updated (exit 75), so neither Go back nor this
    # kit brings it back; only the backup made before the update does (QA TC-336)
    if [ "$(reader_level "$BASE/app/versions/$VERSION")" -lt "$(reader_level "$BASE/app/versions/$CUR")" ]; then
      warn "this kit ($VERSION) is older than the installed $CUR, so $CUR keeps running. $VERSION cannot read the database $CUR has updated: to go back to it, restore the backup made before the update (docs/BACKUP-RESTORE.md#going-back-to-the-version-before-an-update-linux; in Docker, a copy of the whole volume from before the update, started with the older tag); otherwise use the $CUR kit or image"
    else
      warn "this kit ($VERSION) is older than the installed $CUR, so $CUR keeps running; $VERSION is staged in app/versions"
    fi
    ;;
  *) die "unexpected plan: $ACTION" ;;
esac
put "$ITMP/state.json" "$SRV_USER" "$SRV_GRP" 640 "$BASE/app/state.json"
# app/current and state.json on disk before the server starts on them
# warnings, not a stop: app/current has switched already, and stopping here would leave the server down
sync "$BASE/app/state.json" || warn "writing $BASE/app/state.json to the disk failed"
sync "$BASE/app" || warn "syncing $BASE/app failed (the file system may not sync folders)"

# ---- office-network TLS certificate (only with --tls-port) ----
if [ "$TLS_PORT" != 0 ]; then
  for f in lan-tls.key lan-tls.crt; do
    if [ -f "$BASE/secrets/$f" ] && [ ! -L "$BASE/secrets/$f" ] && [ "$(stat -c '%h:%U' "$BASE/secrets/$f")" = "1:$SRV_USER" ]; then
      cp "$BASE/secrets/$f" "$ITMP/$f"
    fi
  done
  kitbun "$ADMIN_JS" lan-cert --cert "$ITMP/lan-tls.crt" --key "$ITMP/lan-tls.key" --fingerprint "$ITMP/lan-cert.sha256" > "$ITMP/lan-cert.json" \
    || die "making the office TLS certificate failed"
  put "$ITMP/lan-tls.key" "$SRV_USER" "$SRV_GRP" 600 "$BASE/secrets/lan-tls.key"
  put "$ITMP/lan-tls.crt" "$SRV_USER" "$SRV_GRP" 644 "$BASE/secrets/lan-tls.crt"
  put "$ITMP/lan-cert.sha256" "$SRV_USER" root 640 "$BASE/setup/lan-cert.sha256"
fi

# ---- 10) config/server.json (merged: owner choices such as relay and update channel survive a reinstall) ----
CFG="$BASE/config/server.json"
OLD_CFG="$ITMP/server.old.json"
if [ -f "$CFG" ] && [ ! -L "$CFG" ] && [ "$(stat -c %h "$CFG")" = 1 ]; then cp "$CFG" "$OLD_CFG"; else echo '{}' > "$OLD_CFG"; fi
MYCEL_I_OLD="$OLD_CFG" MYCEL_I_OUT="$ITMP/server.json" MYCEL_I_BASE="$BASE" MYCEL_I_PORT="$PORT" MYCEL_I_TLS="$TLS_PORT" \
MYCEL_I_AGT_UID="$AGT_UID" MYCEL_I_CLAUDE="$CLAUDE_CMD" MYCEL_I_CODEX="$CODEX_CMD" MYCEL_I_PROXY_PORT="$PROXY_PORT" \
MYCEL_I_DEPLOY="$DEPLOYMENT" MYCEL_I_AUTO="$AUTO_UPDATE" MYCEL_I_FEED="$FEED_BASE" \
MYCEL_I_PUBHOST="$PUBLIC_HOST" MYCEL_I_APPCONN="$APP_CONNECTORS" kitbun -e '
const fs = require("fs"), e = process.env, b = e.MYCEL_I_BASE
let old = {}; try { old = JSON.parse(fs.readFileSync(e.MYCEL_I_OLD, "utf8")) } catch {}
if (!old || typeof old !== "object" || Array.isArray(old)) old = {}
const { claudeBin: _c, codexBin: _x, ...engineOld } = old.engine && typeof old.engine === "object" ? old.engine : {}
const ou = old.update && typeof old.update === "object" ? old.update : {}
const channel = ou.channel === "beta" ? "beta" : "stable"
// --public-host: keep the narrowing (allowFrom, countries) the owner set for the earlier host; not given = as it was
const ot = old.tunnel && typeof old.tunnel === "object" ? old.tunnel : null
const tunnel = e.MYCEL_I_PUBHOST === "none" ? null : e.MYCEL_I_PUBHOST
  ? { host: e.MYCEL_I_PUBHOST, allowFrom: Array.isArray(ot?.allowFrom) ? ot.allowFrom : [], countries: Array.isArray(ot?.countries) ? ot.countries : [] }
  : ot
const appConnectors = e.MYCEL_I_APPCONN === "" ? old.appConnectors === true : e.MYCEL_I_APPCONN === "1"
const cfg = {
  ...old,
  mode: "prod",
  deployment: e.MYCEL_I_DEPLOY,
  listen: { host: "127.0.0.1", port: Number(e.MYCEL_I_PORT) },
  tls: e.MYCEL_I_TLS === "0" ? null : { port: Number(e.MYCEL_I_TLS), certFile: b + "/secrets/lan-tls.crt", keyFile: b + "/secrets/lan-tls.key", managed: true },
  // logs go to journald only (spec D4): stdout/stderr of the unit
  teamRoot: b + "/team", dataDir: b + "/data", logDir: null,
  engine: { ...engineOld, authMode: "subscription",
    ...(e.MYCEL_I_CLAUDE ? { claudeBin: e.MYCEL_I_CLAUDE } : {}), ...(e.MYCEL_I_CODEX ? { codexBin: e.MYCEL_I_CODEX } : {}),
    proxyPort: Number(e.MYCEL_I_PROXY_PORT),
    runDir: b + "/run/tools", agentRoot: b + "/agent", launcherSock: b + "/run-launcher/launcher.sock", agentUid: Number(e.MYCEL_I_AGT_UID) },
  relay: old.relay ?? { url: null, teamName: null },
  tunnel, appConnectors,
  update: { ...ou, channel, feedUrl: typeof ou.feedUrl === "string" && ou.feedUrl ? ou.feedUrl : e.MYCEL_I_FEED ? e.MYCEL_I_FEED + "/" + channel + ".json" : null,
    auto: e.MYCEL_I_DEPLOY === "hosted" ? false : e.MYCEL_I_AUTO === "1" },
}
fs.writeFileSync(e.MYCEL_I_OUT, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 })
' || die "writing $CFG failed"
put "$ITMP/server.json" "$SRV_USER" "$SRV_GRP" 600 "$CFG"

# ---- 10b) Google Drive OAuth client (checked and converted in 2b; never printed, never kept in install.json) ----
if [ -n "$DRIVE_CLIENT" ]; then
  mk "$SRV_USER" "$SRV_GRP" 700 "$BASE/secrets/integrations"
  mk "$SRV_USER" "$SRV_GRP" 700 "$BASE/secrets/integrations/google-drive"
  put "$KIT_WORK/drive-client.json" "$SRV_USER" "$SRV_GRP" 600 "$BASE/secrets/integrations/google-drive/client.json"
  rm -f "$KIT_WORK/drive-client.json"
  say "Google Drive: OAuth client installed (secrets/integrations/google-drive/client.json)"
fi

# ---- 11) one-time setup code while the team has no account (setup/code for root, data/setup-token for the server) ----
# (image mode: none; every tenant gets its own from mycel-enroll at first boot)
if [ "$IMAGE_MODE" = 0 ] && [ ! -f "$BASE/setup/code" ] && { [ ! -f "$BASE/data/app.db" ] || [ -e "$BASE/data/setup-token" ]; }; then
  CODE=$(head -c 18 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n')
  (umask 077 && printf '%s\n' "$CODE" > "$ITMP/code")
  put "$ITMP/code" "$SRV_USER" root 640 "$BASE/setup/code"
  put "$ITMP/code" "$SRV_USER" "$SRV_GRP" 600 "$BASE/data/setup-token"
  rm -f "$ITMP/code"
  unset CODE
fi
drop_spent_setup_code

# root/install.json: the arguments of this install (repair / update / uninstall read them)
ENG_JSON=""
[ -n "$CLAUDE_CMD" ] && ENG_JSON='"claude"'
[ -n "$CODEX_CMD" ] && ENG_JSON="${ENG_JSON:+$ENG_JSON,}\"codex\""
jbool() { if [ "$1" = 1 ]; then echo true; else echo false; fi; }
cat > "$ITMP/install.json" <<EOF
{
  "format": 1,
  "id": "$ID",
  "base": "$BASE",
  "serverUser": "$SRV_USER",
  "agentUser": "$AGT_USER",
  "port": $PORT,
  "proxyPort": $PROXY_PORT,
  "tlsPort": $TLS_PORT,
  "hosted": $(jbool "$HOSTED"),
  "autoUpdate": $(jbool "$AUTO_UPDATE"),
  "allowUnsigned": $(jbool "$ALLOW_UNSIGNED"),
  "engines": [$ENG_JSON],
  "version": "$VERSION",
  "systemd": $(jbool "$SYSTEMD"),
  "minimal": $(jbool "$MINIMAL"),
  "skipApt": $(jbool "$SKIP_APT"),
  "publicHost": $(if [ -n "$PUBLIC_HOST" ] && [ "$PUBLIC_HOST" != none ]; then echo "\"$PUBLIC_HOST\""; else echo null; fi),
  "appConnectors": $(case "$APP_CONNECTORS" in 1) echo true ;; 0) echo false ;; *) echo null ;; esac),
  "devEnv": $(case "$DEV_ENV" in 1) echo true ;; 0) echo false ;; *) echo null ;; esac)
}
EOF
install -o root -g root -m 644 "$ITMP/install.json" "$INSTALL_JSON"
if { [ -n "$PUBLIC_HOST" ] || [ -n "$APP_CONNECTORS" ]; } && [ -f "/etc/default/$ID" ] && grep -q '^[[:space:]]*MYCEL_REMOTE_MCP_ORIGIN=' "/etc/default/$ID"; then
  warn "/etc/default/$ID sets MYCEL_REMOTE_MCP_ORIGIN, which wins over --public-host / --app-connectors: remove that line to let server.json decide"
fi

# ---- 12) the engine firewall: loaded before any engine can run, or no install ----
# from here on the firewall, the units and config are of the new root files: a failure keeps them (on_exit)
[ "$PHASE" = switched ] || PHASE=committed
# (image mode: no engine runs in the build; $ID-firewall.service loads it at boot, before the launcher)
if [ "$IMAGE_MODE" = 1 ]; then
  say "image mode: engine firewall not loaded ($ID-firewall.service loads it at boot)"
else
  FW_OUT=$("$BASE/root/mycel-ctl" firewall apply --base "$BASE" 2>&1) || die "loading the engine firewall failed: $(printf '%s' "$FW_OUT" | tail -n 3 | tr '\n' ' ')"
  say "engine firewall: nft table inet $ID ($AGT_USER may reach only 127.0.0.1:$PROXY_PORT)"
fi

# ---- 13) systemd units: rendered by mycel-ctl from root/systemd/*.in and root/install.json (one renderer for the
# installer, `mycel-ctl update` and `supervise`, so they never disagree on the launcher's sandbox flags) ----
# Landlock as the launcher sees it: the sandbox helper's own probe (landlock_create_ruleset), not the LSM list in
# /sys/kernel/security/lsm, which WSL2 and some containers and VMs do not mount while Landlock works there (QA on a
# Windows 11 PC, WSL2 Debian 13, 2026-11-27: ABI 7, and the old check warned that every turn would be refused)
# BEGIN landlock check
landlock_abi() {  # SANDBOX-HELPER: the Landlock ABI version the kernel offers (0: none, or the probe did not answer)
  local out
  out=$("$1" probe 2>/dev/null) || { echo 0; return 0; }
  if [[ "$out" =~ \"landlockAbi\":[[:space:]]*([0-9]+) ]]; then echo "${BASH_REMATCH[1]}"; else echo 0; fi
}
landlock_check() {  # SANDBOX-HELPER: a warning when the kernel offers no Landlock
  local abi
  abi=$(landlock_abi "$1")
  [ "$abi" -ge 1 ] 2>/dev/null && return 0
  warn "this kernel offers no Landlock (mycel-sandbox probe: landlockAbi $abi): the launcher (--landlock required) will refuse every turn; use a Debian 13 / Ubuntu 24.04 kernel (or add lsm=...,landlock)"
}
# END landlock check
if [ "$HOSTED" = 0 ]; then landlock_check "$BASE/root/mycel-sandbox"; fi
mkdir -m 700 "$ITMP/units"
RU=$("$BASE/root/mycel-ctl" render-units --base "$BASE" --out "$ITMP/units" 2>&1) || die "rendering the units failed: $(printf '%s' "$RU" | tail -n 3 | tr '\n' ' ')"
for u in "${UNITS[@]}"; do
  [ -f "$ITMP/units/$u" ] || die "mycel-ctl render-units wrote no $u"
  ! grep -q '@[A-Z_]*@' "$ITMP/units/$u" || die "$u has an unfilled placeholder"
done
if [ "$SYSTEMD" = 1 ]; then
  if command -v systemd-analyze >/dev/null 2>&1; then
    VERIFY=$(cd "$ITMP/units" && systemd-analyze verify ./*.service ./*.timer ${SLICE:+"./$SLICE"} 2>&1) || imgwarn "systemd-analyze verify: $(printf '%s' "$VERIFY" | tail -n 5 | tr '\n' ' ')"
  fi
  mkdir -p "$UNIT_DIR"
  for f in "$ITMP/units"/*; do install -o root -g root -m 644 "$f" "$UNIT_DIR/$(basename "$f")"; done
  UNITS_DONE=1
  # (image mode: no running systemd; the booted VM reads the units)
  if have_systemd; then systemctl daemon-reload; fi
  # both units are stopped (above): stopping their empty slice makes systemd create it again with the limits it has now
  # (daemon-reload alone does not change a running slice; the limits exist only while 1A is on, mycel-ctl safe-ops)
  [ -z "$SLICE" ] || systemctl stop "$SLICE" >/dev/null 2>&1 || true
fi
if [ -n "$PLAN" ]; then
  [ -f "$PLAN" ] || die "--plan: $PLAN not found"
  "$BASE/root/mycel-ctl" apply-plan --base "$BASE" < "$PLAN" || die "mycel-ctl apply-plan refused $PLAN"
fi

# ---- 14) cron / at, the admin's mycel-ctl, journald ----
for f in /etc/cron.deny /etc/at.deny; do
  if [ -f "$f" ]; then grep -qx "$AGT_USER" "$f" || echo "$AGT_USER" >> "$f"; grep -qx "$SRV_USER" "$f" || echo "$SRV_USER" >> "$f"; fi
done
CTL_LINK=/usr/local/sbin/mycel-ctl; [ "$ID" = mycel ] || CTL_LINK="/usr/local/sbin/$ID-ctl"
mkdir -p /usr/local/sbin
ln -sfn "$BASE/root/mycel-ctl" "$CTL_LINK"
JD="/etc/systemd/journald.conf.d/$ID.conf"
if [ "$HOSTED" = 1 ] || ! grep -qs '^[[:space:]]*SystemMaxUse=' /etc/systemd/journald.conf /etc/systemd/journald.conf.d/*.conf 2>/dev/null || [ -f "$JD" ]; then
  mkdir -p /etc/systemd/journald.conf.d
  printf '# %s (%s): the server and launcher log to journald only (spec D4)\n[Journal]\nSystemMaxUse=100M\nMaxRetentionSec=14day\n' "$PRODUCT_NAME" "$ID" > "$ITMP/journald.conf"
  if ! cmp -s "$ITMP/journald.conf" "$JD"; then
    install -o root -g root -m 644 "$ITMP/journald.conf" "$JD"
    have_systemd && { systemctl restart systemd-journald >/dev/null 2>&1 || true; }
  fi
fi

if [ "$IMAGE_MODE" = 1 ]; then
  rm -f "$BASE/setup/code" "$BASE/data/setup-token"
  say "installed $ID $VERSION in image mode: units installed, none enabled or started, no setup code"
  [ ${#WARNINGS[@]} -eq 0 ] || { say "with ${#WARNINGS[@]} warning(s):"; printf '  %s\n' "${WARNINGS[@]}"; }
  exit 0
fi
if [ "$SYSTEMD" = 0 ]; then
  say "installed $ID $VERSION without systemd (test containers only). Start everything with:"
  say "  $BASE/root/mycel-ctl supervise --base $BASE"
  [ ${#WARNINGS[@]} -eq 0 ] || { say "with ${#WARNINGS[@]} warning(s):"; printf '  %s\n' "${WARNINGS[@]}"; }
  exit 0
fi
ENABLE=("$ID-firewall.service" "$ID-firewall.timer" "$ID-launcher.service" "$ID-server.service")
if [ "$AUTO_UPDATE" = 1 ]; then ENABLE+=("$ID-update.timer"); else systemctl disable --now "$ID-update.timer" >/dev/null 2>&1 || true; fi
systemctl enable "${ENABLE[@]}" >/dev/null 2>&1 || die "systemctl enable failed"
systemctl restart "$ID-firewall.timer" || die "starting $ID-firewall.timer failed"
[ "$AUTO_UPDATE" = 1 ] && { systemctl restart "$ID-update.timer" || warn "starting $ID-update.timer failed"; }
systemctl restart "$ID-launcher.service" || die "starting $ID-launcher failed (journalctl -u $ID-launcher -n 50)"
systemctl restart "$ID-server.service" || die "starting $ID-server failed (journalctl -u $ID-server -n 50)"
# the units run (step 15 reports what they run): nothing for on_exit to put back or start
PHASE=started

# ---- 15) wait until the server answers with the version app/current points to ----
WAIT=60; [ "$ACTION" = switch ] && WAIT=180
say "waiting for the server on 127.0.0.1:$PORT ($RUNNING)"
# the dev environment on srt (self-installs): install-srt.sh restarts the server on its first run (and on a re-run only
# when something changed), so it runs once the server answers. A failure keeps the server running without it.
# install-srt.sh and uninstall-srt.sh restart the server: wait until it answers again
dev_env_wait() {
  local i
  for i in $(seq 1 60); do curl -fsS --max-time 3 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 && return 0; sleep 1; done
  warn "the server did not answer within 60 s after the dev environment changed; see journalctl -u $ID-server -n 100"
}
dev_env_step() {
  local ins="$BASE/root/dev-env-srt/install-srt.sh" uns="$BASE/root/dev-env-srt/uninstall-srt.sh"
  local dropin="$UNIT_DIR/$ID-server.service.d/dev-env.conf"
  [ "$HOSTED" = 0 ] && [ "$IMAGE_MODE" = 0 ] || return 0
  if [ "$DEVENV_ON" = 0 ]; then
    if [ "$DEV_ENV" = 0 ] && grep -qs MYCEL_DEV_ENV_RUNNER=srt "$dropin" && [ -f "$uns" ]; then
      say "turning the dev environment off (--no-dev-env): uninstall-srt.sh"
      if bash "$uns" --id "$ID"; then dev_env_wait; else warn "uninstall-srt.sh failed; retry: sudo bash $uns --id $ID"; fi
    fi
    say "dev environment: $DEVENV_WHY"
    return 0
  fi
  if [ ! -f "$ins" ]; then warn "the dev environment is not turned on: this kit has no root/dev-env-srt (an older kit)"; return 0; fi
  say "turning the dev environment on (srt): sudo bash $ins --id $ID"
  if ! bash "$ins" --id "$ID"; then
    warn "the dev environment could not be turned on; the server runs without it. Retry: sudo bash $ins --id $ID"
    return 0
  fi
  dev_env_wait
  say "dev environment on (srt). Team admins turn it off in the team settings; --no-dev-env removes it from this server"
}
# BEGIN wsl check
# inside WSL on a Windows PC: the kernel says so in its release string (as server/src/system/wsl.ts reads it)
on_wsl() { grep -qiE 'microsoft|wsl' "${MYCEL_OSRELEASE:-/proc/sys/kernel/osrelease}" 2>/dev/null; }
# END wsl check
done_ok() {
  dev_env_step
  say "installed $ID $RUNNING ($DEPLOYMENT; server $SRV_USER, engine $AGT_USER)"
  if [ -f "$BASE/setup/code" ] && [ -e "$BASE/data/setup-token" ]; then
    if on_wsl; then
      # a WSL server on a Windows PC (scripts/windows/install-wsl-server.ps1): its browser reaches 127.0.0.1 itself, and
      # the setup script puts the code on the clipboard; no ssh, no sudo (Windows QA 2026-11-28)
      say "first-run setup: open http://127.0.0.1:$PORT/setup on this PC. The setup code is on the clipboard, or in"
      say "  PowerShell: wsl -d ${WSL_DISTRO_NAME:-TrinaAX} --cd / -u root -- cat $BASE/setup/code"
    else
      say "first-run setup: the code is in $BASE/setup/code (sudo cat $BASE/setup/code). This server has no screen: from your"
      say "  computer run ssh -L $PORT:127.0.0.1:$PORT <this server>, then open http://127.0.0.1:$PORT/setup?token=<code>"
    fi
  fi
  say "AI login: claude setup-token (anywhere), then sudo $BASE/root/set-claude-token < token.txt; Codex: sudo $CTL_LINK codex-login"
  say "owner password recovery: sudo $BASE/root/mycel-account reset-link; status: sudo $CTL_LINK status"
  [ ${#WARNINGS[@]} -eq 0 ] || { say "with ${#WARNINGS[@]} warning(s):"; printf '  %s\n' "${WARNINGS[@]}"; }
  exit 0
}
for _ in $(seq 1 "$WAIT"); do
  H=$(curl -fsS --max-time 3 "http://127.0.0.1:$PORT/api/health" 2>/dev/null || true)
  if [ -n "$H" ]; then
    case "$H" in
      *"\"version\":\"$RUNNING\""*)
        # the bootstrap keeps a pending version only once the AI engine can start with it too (QA TC-3523,
        # native/cmd/mycel-bootstrap/enginecheck.go): while app/state.json still has it pending, it may go back yet
        if [ "$ACTION" = switch ] && grep -qs "\"pending\": *\"$(printf '%s' "$RUNNING" | sed 's/[][\.*^$]/\\&/g')\"" "$BASE/app/state.json"; then
          ENGINE_CHECK=1; sleep 1; continue
        fi
        done_ok ;;
      *)
        GOT=$(printf '%s' "$H" | sed -n 's/.*"version":"\([^"]*\)".*/\1/p')
        [ "$ACTION" = switch ] && die "$VERSION did not become healthy (or the AI engine could not start with it), so the server went back to ${GOT:-the previous version}; the reason: sudo $CTL_LINK status; see journalctl -u $ID-server -n 100"
        warn "the server answers as version ${GOT:-?}, not $RUNNING (an update was pending?)"
        done_ok
        ;;
    esac
  fi
  sleep 1
done
[ "${ENGINE_CHECK:-0}" = 1 ] && die "$RUNNING answers, but the AI engine check after the switch did not finish within $WAIT s; the server keeps or rolls back $RUNNING when it does. See sudo $CTL_LINK status and journalctl -u $ID-server -n 100"
die "the server did not answer within $WAIT s; see journalctl -u $ID-server -n 100"
