#!/bin/bash
# Removes what install-srt.sh added: the server drop-in (restarts the server), the polkit rule, the devenv slice, the
# run template trina-dev@.service, run-wrap, srt and node in /opt/trina. Running jobs and dev servers stop. The packages stay. <base>/devenv (homes,
# caches, logs of the runs) stays unless --purge is given.
# It acts on the server (the engine firewall, a restart) only while the server's unit is installed: install-linux.sh
# uninstall runs it after it removed the units, and then gives the server account with --server-user.
#   scripts/dev-env/srt/uninstall-srt.sh [--id mycel] [--purge] [--server-user NAME]
set -euo pipefail
ID=mycel; PURGE=0; SRV_USER=""
while [ $# -gt 0 ]; do
  case "$1" in
    --id) ID=${2:?}; shift 2 ;;
    --server-user) SRV_USER=${2:?}; shift 2 ;;
    --purge) PURGE=1; shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done
# an account name only (a hand-run --server-user goes to id and to mycel-ctl)
[ -z "$SRV_USER" ] || [[ "$SRV_USER" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || { echo "uninstall-srt: --server-user: not an account name: $SRV_USER" >&2; exit 2; }
[ "$(id -u)" = 0 ] || { echo "uninstall-srt: run as root" >&2; exit 1; }
BASE=/var/lib/$ID
DROPIN=/etc/systemd/system/$ID-server.service.d/dev-env.conf
if grep -qs MYCEL_DEV_ENV_RUNNER=srt "$DROPIN"; then rm -f "$DROPIN"; fi
# the runs: instances of the template, and scopes of an older install
for u in $(systemctl list-units --all --plain --no-legend 'trina-dev@*.service' 'trina-dev-*.scope' | awk '{print $1}'); do
  systemctl stop "$u" || true; systemctl reset-failed "$u" 2>/dev/null || true
done
TEMPLATE=/etc/systemd/system/trina-dev@.service
# what runs of the run account (axrun) made goes back to the server account, so nothing of the team folder stays a
# file the server cannot replace (docs/decisions/20261202-devenv-run-account.md). The same walk empties axrun's ACL
# entries (they stay as entries with no permission) and removes the default ACLs, so axrun keeps no access to the team
# folder; a reinstall's setup pass grants it again. With --purge the team folder goes anyway: no give-back.
RUN_UID=$(sed -n 's/^# run-uid=\([0-9]*\)$/\1/p' "$TEMPLATE" 2>/dev/null | head -n 1)
# the server's unit still installed (the dev environment alone is removed: --no-dev-env), not removed by an uninstall
SERVER_UNIT=0; [ "$(systemctl show -p LoadState --value "$ID-server.service" 2>/dev/null)" = loaded ] && SERVER_UNIT=1
[ -n "$SRV_USER" ] || [ "$SERVER_UNIT" = 0 ] || SRV_USER=$(systemctl show -p User --value "$ID-server.service" 2>/dev/null || true)
if [ "$PURGE" = 0 ] && grep -qsx "# install=$ID" "$TEMPLATE" && [ -n "$RUN_UID" ] && [ "$RUN_UID" != 0 ] && [ -n "$SRV_USER" ] && [ -x "$BASE/root/mycel-ctl" ]; then
  "$BASE/root/mycel-ctl" devenv-acl giveback-all --base "$BASE" --run-uid "$RUN_UID" --server-uid "$(id -u -- "$SRV_USER")" --server-gid "$(id -g -- "$SRV_USER")" \
    || echo "uninstall-srt: some files of the run account were not given back (see above)" >&2
fi
rm -f "$BASE/root/devenv-acl.json"
# the template of this install only (one dev environment per machine)
if grep -qsx "# install=$ID" "$TEMPLATE"; then rm -f "$TEMPLATE"; fi
# runtime limits of runs that never started (a run removes its own when it ends)
rm -rf /run/systemd/system.control/trina-dev@*.service.d /etc/systemd/system.control/trina-dev@*.service.d
rm -f "/etc/polkit-1/rules.d/60-$ID-devenv.rules" "/etc/systemd/system/$ID-devenv.slice"
rm -rf /opt/trina/devenv /opt/trina/srt /opt/trina/node-libs /opt/trina/uv /opt/trina/uv-*
# node stays while the promo video's HyperFrames CLI uses it (the list's video group, scripts/system/packages.sh)
[ -d /opt/trina/hyperframes ] || rm -rf /opt/trina/node /opt/trina/node-v*
rmdir /opt/trina 2>/dev/null || true
systemctl daemon-reload
if [ "$SERVER_UNIT" = 1 ]; then
  # the engine firewall without the run account's line (it reads the template, now gone). Never without the server:
  # an uninstall deletes the table, and applying here would load it again.
  [ ! -f "$BASE/root/firewall.conf.json" ] || "$BASE/root/mycel-ctl" firewall apply --base "$BASE" >/dev/null 2>&1 || true
  systemctl restart "$ID-server.service" || true
fi
[ "$PURGE" = 0 ] || rm -rf --one-file-system "$BASE/devenv"
echo "uninstall-srt: done"
