# Codex's question tool (request_user_input) is off in every locked launch

- Date: 2026-12-13
- Status: accepted
- Supersedes: none
- Branch: fix/codex-message-user-lockdown (engine follow gate, issues #1405, #1434, #1462)

- **Ask:** the engine follow gate fails on Codex CLI 0.177.x: the model proxy refuses every request with "tools
  outside the lockdown: message_user.*". Find what changed; do not loosen a lockdown test.
- **What changed:** openai/codex#65952 (in 0.177.0) moved Codex's own `request_user_input` (a multiple-choice question
  to the person, Plan mode only) from the `functions` namespace into a new `message_user` namespace. Same tool, new
  place; the proxy allows it only in `functions`.
- **Rule:** every locked Codex launch (chat turn and file-list reader, `server/src/engine/codex.ts`
  `CODEX_LOCK_CONFIG`) passes `-c tools.experimental_request_user_input.enabled=false`, so Codex offers the tool in
  neither namespace. The proxy's list (`server/src/proxy/codex-path.ts` `CODEX_BUILTIN_TOOLS`) is unchanged:
  `message_user` stays outside the lockdown, `request_user_input` in `functions` stays allowed for a Codex older than
  0.165, which does not know the key.
- **Why off and not allowed:** `codex exec` has no Plan mode and no person at the terminal, so the tool never had a use
  here; a tool that is not offered needs no rule. The proxy keeps refusing the namespace, so a Codex that ignores the
  switch fails closed.
- **Left out:** the async user messaging tools of openai/codex#66151 (`send_message_to_user_async`,
  `request_user_input_async`, also in `message_user`) come only with a catalog that lists them in
  `experimental_supported_tools` (the locked catalog's list is empty) or a feature we do not turn on.
- **Tests:** `tests/unit/engine.test.ts` (both launches carry the switch), `tests/unit/proxy-codex.test.ts` (a
  `message_user` namespace is refused), `tests/engine/managed-real.ts` on 0.177.4 and 0.175.0 (19/19 each).
- **Version impact:** patch.
