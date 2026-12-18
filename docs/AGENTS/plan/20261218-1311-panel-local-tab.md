# Claude Code and Codex in the side panel act on the tab in front, like the team's AI

- Date (UTC): 2026-12-18 13:11
- Branch: `feat/panel-local-tab` (was stacked on #1538; into `dev` since #1538 merged)
- Status: done
- Where: chrome-extension/src (the key and the tab), shared/src (the wire), desktop/src/main/local-engines.ts (the
  prompt), server/src/connectors/remote-mcp/browser.ts (passing the key through). Why: the panel's local engines reach
  the browser only through the team's MCP, so each hop carries the key (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a new capability of the local engines in the panel; a new optional MCP tool argument); the
  extension minor (0.19.0: a new feature it announces); desktop and server minor

## Goal

The owner, 2026-12-18 (the open question of #1538): YES, Claude Code and Codex in the panel act on the tab in front, as
Trina AX does. Today their MCP calls carry no `run.here`, so they work in their own window and the page's site asks.

## Scope

In:

1. The extension makes a one-time key per panel send of a local engine (128 random bits, in the worker, bound to the
   tab in front that `panel.send` just recorded for that chat), and hands it to the panel.
2. The panel sends it with `engine.run` only to a desktop app that said it takes one (`panelKey: true` in its status);
   the app puts it in the CLI's stdin prompt (never argv) with "pass `panel` with every browser call".
3. The team's MCP browser tools take an optional `panel` argument; the server strips it from the tool's arguments and
   sends it as `run.panelKey` (with `pageSite` unless the profile is limited to its own list) only to an extension that
   announced `panel-key`.
4. The extension gives the run the tab in front (the same `hereRun` as a Trina panel turn) only while that window's
   panel is open, the key is known and not ended or expired (16 minutes), and the run id is the first one that used the
   key (bound at first use). Otherwise the call runs as before, in the run's own window.
5. The key ends when the local answer ends (done, error, Stop, the panel closed).

Out: the team's own engine (unchanged, it has `run.here` already), other MCP apps (no key, unchanged).

## Steps

1. Shared: `LocalEngineStatus.panelKey`, `engine.run` `panelKey`, `localEnginePrompt` key line (first and resumed
   messages), `BrowserCall.run.panelKey`.
2. Desktop: status says `panelKey: true`; the prompt gets the key.
3. Server: `panel` in the MCP browser tools' schema, stripped, `run.panelKey` behind the `panel-key` feature; relay.
4. Extension: feature `panel-key`; keys in `panel-targets.ts`; `panel.key` / `panel.keyEnd` from the panel page;
   `calls.ts` uses the key's target; `panel-local.ts` asks for and ends the key.
5. Decision file with the security reasoning, changes note, ASKS.md not touched (no new ask), `chrome:bump minor`.
6. Tests: extension keys, panel-local, prompt, server pass-through, desktop status.

## Decisions

`docs/decisions/20261218-panel-local-tab.md`.

## Risks

Security: an outside MCP session reaches the person's live tab. Bounded by the key (random, per send, bound to its first
run, ended with the answer, only while the panel is open, never in argv or logs). Compatibility: an older app or
extension sends or reads no key (each hop is gated by what the other side said it can do). Mac, Windows, Linux: the same
path on each.

## Tests

`bun run typecheck`, `bun run check:prepush`, the area unit tests.

## Result

Built as planned. The desktop app says `panelKey: true` in every status answer (the flag sits on the reply, not in the
cached status). Security review (#1539): the worker notes the tab and makes the key in one step (a failed lookup leaves
no tab and no key), keys only with a server whose hello says `panelKeys`, a fallback to the page's address in the
prompt, `panel` inside batch steps removed, `callHere` in calls.ts; the decision says what a client without a session
id gets. Extension 0.19.0 over dev's 0.18.4 after #1538 merged.
