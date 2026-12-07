# Run units run the helper from a path they can reach; its failure says why

- Date (UTC): 2026-12-06 19:40
- Branch: `fix/connector-forwarder-path`
- Status: done
- Where: `server/src/devenv/srt/` (system, runner, stdio), `server/src/integrations/connections/` (stdio-srt, service),
  `scripts/dev-env/srt/install-srt.sh`, `native/cmd/mycel-ctl` (update). Why: QA on qa.trina.app (2026-12-06) found that every
  program on the team server failed to start on a systemd server (see docs/REPOSITORY-RULES.md)
- Version impact: patch. A fix: programs on the team server, previews and a shared chat's dev server start on a server
  whose run account is not the server account. Nothing is added or removed for people.

## Goal

On a systemd server with a run account (`trina-dev@.service`, `User=axrun`), the preview's `port-forward`, the shared
chat's `port-bridge` and a connector's forwarder run `mycel-sandbox` as a run unit (it must enter the run's network
namespace as the run account). The runner named the server's copy, `<base>/root/mycel-sandbox` (MYCEL_SANDBOX_HELPER),
and the run template hides `<base>/root` from a run (`InaccessiblePaths`): the unit ended with exit 126
(`env: '/var/lib/mycel/root/mycel-sandbox': Permission denied`). The person saw only "the program could not start; check
the command". The QA box was patched by hand (a copy in /opt/trina/devenv and a server drop-in).

## Scope

In:
1. install-srt.sh copies `root/mycel-sandbox` to `/opt/trina/devenv/mycel-sandbox` (root, 755; `SRT_PATHS.unitHelper`);
   `mycel-ctl update` runs install-srt.sh again when an update brings a new `root/mycel-sandbox`, so the copy follows
   it; uninstall-srt.sh already removes /opt/trina/devenv.
2. The runner starts that copy in a run unit (`helperUnit`), never the server's.
3. The reason: a helper that is missing, or that a unit cannot run (exit 126/127), is the server's setup
   (`ForwardError.server`, `ConnectorServerError`): the connector start fails at once (no retries until the deadline),
   the log has the reason, the AI is told it is the server's setup and not the command, and the connection's status is
   `program_unavailable`. A preview logs it too.
4. A forwarder check (`SrtSystem.forwardProblem`, `connectorProblem`): `mycel-sandbox probe` as a real run unit. A
   server that fails it does not offer "On the team server" and refuses a program in words, with the reason logged.
5. Tests: the layout test (every program a unit runs is outside the template's InaccessiblePaths and NoExecPaths; the
   server's copy is not), the update test (only a new helper runs install-srt.sh), the fast server-setup failure in
   srt-stdio, and the registry's mapping in connector-srt.

Out: a systemd container test of the whole path (the probe unit in point 4 is the check on a real server); the Mac
(slot ports, no forwarder unit).

## Decisions

none (the helper stays a unit of the run account: only that account may enter the run's user and network namespace)

## Risks

An install that has not run the new install-srt.sh has no /opt/trina/devenv/mycel-sandbox: the forwarder check says so
and names the fix ("run install-srt.sh again"); the update runs it.

## Tests

srt-stdio, dev-env-srt, connector-srt unit tests; mycel-ctl and mycel-sandbox Go tests; the Docker srt attack suite;
`bun run check:prepush`.

## Result

See the PR.
