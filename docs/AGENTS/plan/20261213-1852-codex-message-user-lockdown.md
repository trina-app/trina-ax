# Codex 0.177: switch request_user_input off so the message_user namespace never reaches the proxy

- Date (UTC): 2026-12-13 18:52
- Branch: `fix/codex-message-user-lockdown`
- Status: done
- Where: server/src/engine (the locked Codex launch), tests. Why: the engine follow gate fails on Codex CLI 0.177.x
  (issues #1405, #1434, #1462) (see docs/REPOSITORY-RULES.md)
- Version impact: patch. The locked Codex launch gets one more off switch; nothing changes for a user on the pinned
  Codex 0.175.0, and the switch lets the engine follow 0.177.x.

## Goal

The managed gate (`tests/engine/managed-real.ts`) fails on Codex 0.177.x: the model proxy refuses every request with
403 "tools outside the lockdown: message_user.*", and every later check (the answer, usage, "lockdown: only team MCP,
web search and inert built-ins are offered ... served N") fails from that one refusal.

What changed: openai/codex#65952 ("Defer loading the request_user_input tool when discoverable", in 0.177.0) moved
Codex's own `request_user_input` tool from the `functions` namespace into a new `message_user` namespace. It is the
same tool and handler as before (a multiple-choice question to the person, answered in Plan mode only). The proxy
allows `request_user_input` only in `functions` (proxy/codex-path.ts CODEX_BUILTIN_TOOLS), so the moved tool is
outside the lockdown.

## Scope

In:
- Turn the tool off in every locked Codex launch (chat turn and file-list reader) with the config key Codex has for it
  since 0.165: `-c tools.experimental_request_user_input.enabled=false` (engine/codex.ts `CODEX_LOCK_CONFIG`).
  `codex exec` never had a use for it (no Plan mode, no person at the terminal; docs/DECISIONS.md lists it as
  "Plan 모드 전용").
- The proxy's allow list stays as it is: `message_user` stays outside the lockdown, and `request_user_input` in
  `functions` stays allowed for a Codex older than 0.165, which ignores the key.
- Unit tests: both launches carry the switch; the proxy refuses a `message_user` namespace.

Out:
- Moving the Codex pin (versions.json, engines.lock.json, the 0.177.x locked catalog): the engine follow workflow and a
  person's login check do that.
- The async user messaging tools (`send_message_to_user_async`, `request_user_input_async`, openai/codex#66151): they
  come only with a catalog entry that lists them in `experimental_supported_tools` (ours is always empty) or a
  feature we do not turn on, and the gate shows they are not offered.

## Steps

1. `CODEX_LOCK_CONFIG` in engine/codex.ts, spread after the feature switches in `codexArgs` and
   `buildCodexReaderLaunch`.
2. Comment on CODEX_BUILTIN_TOOLS says why `request_user_input` stays there.
3. Tests in tests/unit/engine.test.ts and tests/unit/proxy-codex.test.ts.
4. Run the no-login gate (`tests/engine/managed-real.ts`) on 0.177.4 and on the pinned 0.175.0.

## Decisions

docs/decisions/20261213-codex-message-user-lockdown.md: Codex's question tool is off in every locked launch.

## Risks

None for users: the tool was never answered by our app. A Codex 0.164 (still listed as compatible) ignores the key and
keeps sending the tool in `functions`, which the proxy keeps allowing. No migration, no UI, no languages.

## Tests

`bun run typecheck`, the engine follow gate's unit list (engine.test.ts, proxy-codex.test.ts, ...), and
`bun tests/engine/managed-real.ts --codex <bin>` on 0.177.4 (with the pin moved in a scratch checkout, not committed)
and on 0.175.0.

## Result

Built as planned. `tests/engine/managed-real.ts`: on 0.177.4 (pin moved in the scratch checkout only, catalog from the
bundled list) 5/19 before the change (the 403 above) and 19/19 after; on the pinned 0.175.0 19/19 after. With the
switch, Codex 0.177.4 offers `functions[list_mcp_resources, list_mcp_resource_templates, read_mcp_resource]`,
`mcp__team[...]` and `web[run]` only. The engine follow gate's unit list passes (195 tests).
