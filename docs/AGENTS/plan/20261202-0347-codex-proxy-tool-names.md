# Model proxy: check Codex tool names against the turn's lockdown list

- Date (UTC): 2026-12-02 03:47
- Branch: `fix/codex-proxy-tool-names`
- Status: done
- Where: `server/src/proxy/` (model proxy, Codex path) and the Codex token issuers in `server/src/chat/turn.ts` and
  `server/src/file-list/engine-reader.ts`. Why: the lockdown check of model requests lives in the proxy (core).
- Version impact: patch, a security fix with no visible change for a normal Codex answer.

## Goal

The proxy checks every Claude model request's tool names against the turn's exact list (`checkToolNames`), so a tool
the turn never offered stops the answer. Codex requests get only a tool-kind check (`function`, `web_search`,
`namespace`): any function name passes. A changed Codex, a bad catalog or an MCP server it picks up by itself could
offer the model a tool outside the turn, and the proxy would forward it. Codex requests get the same exact-name check.

## Scope

In:
- `checkCodexToolNames(body, policy)` next to the Codex path's kind check. It reads every tool list Codex sends (the
  top-level `tools` and each `tools` array inside `input`, such as the `additional_tools` item) and allows only:
  - `namespace` `mcp__team` with functions on the turn's list (`ToolPolicy.team`), plus the bookkeeping tools
    (`engine/bookkeeping-tools.ts`: set_title, todo_write) on any turn, as on the Claude path;
  - `namespace` `functions` with Codex's inert built-ins (`list_mcp_resources`, `list_mcp_resource_templates`,
    `read_mcp_resource`, `request_user_input`), the same set the real-Codex lockdown check
    (`tests/engine/managed-real.ts`) allows;
  - `namespace` `web` with `run` only, and `web_search` tools, both only when the turn has web search;
  - the same names as flat functions (`mcp__team__<name>`, a built-in by its name).
  Anything else (another namespace, a nested namespace, another name) is refused with the lockdown event, so the
  answer stops like a Claude one.
- The Codex chat turn's token carries `team` = the names Codex is given (`FILE_TOOLS` + the turn's extra tools, the
  same list as `mcp_servers.team.enabled_tools`). The file list's Codex reader carries `team: []` (it has no MCP server).
- One shared list of the built-ins, used by the proxy and the real-Codex check.

Out: tool calls replayed in `input` (`function_call` items) are not checked here, as on the Claude path; the MCP gate
checks every call. Codex search requests (`alpha/search`) carry no tool list.

## Steps

1. Export a small helper from `model-proxy.ts` for "a team tool this policy allows" (used by both paths).
2. Add `checkCodexToolNames` and `CODEX_BUILTIN_TOOLS` to `codex-path.ts`; call it after the request filter on
   `/responses`, with the audit line, the warning and the `lockdown` event.
3. Pass `team` in the Codex tokens (chat turn, file-list reader).
4. Tests in `tests/unit/proxy-codex.test.ts`: a request naming a tool outside the turn's list is refused (403 and the
   lockdown event), the real Codex shape passes, bookkeeping tools pass, other namespaces / built-ins / `web.run`
   without search are refused, a token without `team` keeps working.

## Decisions

none (the Claude path's rule, decision M1 in `docs/DECISIONS.md`, now covers Codex too).

## Risks

- A future Codex that offers a new built-in stops every Codex answer. The engine auto-follow gate
  (`tests/engine/managed-real.ts` lockdown check) fails on the same change first, so a new Codex version is not taken
  until the list is updated.
- No migration, no UI text.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/proxy-codex.test.ts` and the proxy / lockdown
tests (`tests/unit/subagents.test.ts`, `tests/unit/safe-ops.test.ts`).

## Result

Built as planned. `checkCodexToolNames` (proxy/codex-path.ts) runs after the kind check on `/responses` and shares
`teamToolAllowed` (model-proxy.ts) with `checkToolNames`, so the bookkeeping-tool exemption is the same on both paths.
The Codex chat token carries `team` (FILE_TOOLS + the turn's extra tools, the same list as `enabled_tools`); the file
list's Codex reader carries `team: []`. `CODEX_BUILTIN_TOOLS` is the one list, also read by tests/engine/managed-real.ts.
The existing Codex proxy tests used a made-up function name (`team__read`); they now use our real flat name
(`mcp__team__read`). Note in `changes/codex-proxy-tool-names.md`.
Queue batch #946 failed: the fake Codex engine (tests/lib/b-fake-engine.ts), used by the unit tests and the Linux
attack suite T1, sent the same made-up function `team__read`, so every managed fake-Codex turn hit the new check and
stopped with the lockdown error. The fake now sends the real Codex 0.163 shape: the turn's `enabled_tools` in the
`mcp__team` namespace (none without the MCP server), the inert built-ins in `functions`, and web search.
