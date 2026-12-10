# The composer's AI picker works like T3 Code's: engines, models, effort and permission mode in one panel

- Date (UTC): 2026-12-08 14:02
- Branch: `feat/engine-picker-t3-style`
- Status: done
- Where: web (composer picker), shared (engine list, effort, Local Claude Code wire), server (engine list, effort
  mapping, Local Claude Code ask), desktop common (CLI arguments, ask answer). Why: the picker is one web component; the
  model, effort and question answers travel shared → server → desktop app → `claude`.
- Version impact: minor (a new visible picker, two new effort levels and question cards for Local Claude Code; additive
  API fields; nothing removed)

## Goal

The owner: "samain kaya t3 juga cek kodenya biar sama flexibel bisa milih model, bypasspermission dll sama persis".
Today the picker is one long list grouped by engine ("Claude — Default model …", then "Local Claude Code — Default
model …"), the depth is a separate row of three words, and Local Claude Code's permission mode and the server engine's
Auto mode are separate pills in the box. People could not tell the two "Claude" groups apart. Local Claude Code offered
three model aliases only, and its AskUserQuestion reached the chat as raw JSON with Allow / Deny.

## Scope

In:
1. One picker panel (computer: a popover; phone: a bottom sheet, the same parts stacked): a rail of the engines the
   person may use (favourites first), the chosen engine's models with search, ⌘1…⌘4, a star and "Show more", the
   chosen model's effort levels, and a footer with the permission mode. The box's button reads "<model> <effort>" with
   the engine's mark (Local Claude Code: the Claude mark with a laptop badge).
2. Local Claude Code offers the Claude models the team's account serves through the dev proxy (the current Opus,
   Sonnet, Fable and Haiku and their earlier versions; with a gateway its ids), passed to `claude --model`.
3. Effort: Low / Medium / High / Extra high / Max. Stored as `quick | normal | thorough | xhigh | max` (the three old
   values keep their meaning). The server sends each engine's (and Local Claude Code each model's) levels; the server
   Claude engine and Codex keep Low / Medium / High (decision 20261126: xhigh and max burn the limits there). Local
   Claude Code passes the level to `claude --effort`; an older desktop app gets the nearest of low / high / none.
4. The permission mode in the footer: Local Claude Code's Ask / Auto-edit / Full access (second confirm stays); the
   server engine's Ask / Auto. The separate pills leave the box while the picker is there (a small read-only mark on
   the button says Auto / Full access).
5. AskUserQuestion of Local Claude Code shows as a question card (header, question, options with descriptions, several
   choices, "Other" text) and the answers go back as Claude Code reads them:
   `{"behavior":"allow","updatedInput":{"questions":[…],"answers":{"<question>":"<label>[, <label>]"}}}` (checked with
   CLI 2.1.339 against a fake API). An older desktop app gets a "deny" whose message carries the answers.
6. i18n in all locales; dark and light.

Out: Codex locally; a fast/standard speed toggle (Trina's engines have no fast mode to pick: left out, not faked); an
admin list of which Claude models the account may use.

## Steps

1. shared: `Effort` + `xhigh`, `max`; `ChatEngines` engines' and models' `efforts`; `DevAgentRunArgs.effort` widened
   with a fallback parse; `TERMINAL_BRIDGE_VERSION_DEV_ASK` (8); `Step.approval.questions` / `answers`;
   `DevAgentAnswer.answers`; `DevAgentAskResult.answers`.
2. server: Local Claude Code's model list and per-model efforts; effort mapping for Claude Code and Codex (xhigh / max →
   high); `effortForApp` (pane < 8 → low / high / null); dev-agent ask: AskUserQuestion never auto-allowed, a question
   card, answers returned.
3. desktop common: `devAgentArgs` takes the five levels; `approvalText` adds `answers` to an AskUserQuestion input only;
   main.ts reports pane version 8.
4. web: `ModelPicker.tsx` (rail, list, effort, footer; sheet on a phone), `EngineMark`, favourites (this browser),
   `DevQuestionCard` in `DevApproval.tsx`; Composer uses the picker; Chat / NewChatComposer pass the footer.
5. Tests: web unit (rail, search, shortcuts, effort per model, footer, admin-off), web e2e (Local Claude Code › model ›
   effort › Full access with confirm; the question card round trip), unit (model / effort pass-through, older app
   fallback, the answer shape).
6. Decision file, changes file, screenshots.

## Decisions

New: [docs/decisions/20261208-engine-picker-t3-style.md](../../decisions/20261208-engine-picker-t3-style.md). Changes
[20261126-model-effort-choice](../../decisions/20261126-model-effort-choice.md) (the three depth words become five levels
for Local Claude Code; the server engines keep three) and [20261120-one-engine-picker](../../decisions/20261120-one-engine-picker.md)
(the rule of when the picker shows stays; its look changes).

## Risks

- No migration (`chats.effort` and `turns.effort` are TEXT; an older server reads an unknown level as "not chosen").
- An older desktop app parses `DevAgentRunArgs.effort` as `low | high`: the server sends it the nearest of those.
- Parallel branches: `server/src/chat/dev-agent.ts` (feat/local-claude-team-tools) gets a small, separate change in the
  ask path; `desktop/src/main/dev-agent.ts` is not touched.
- Guests and people who may not pick: no picker as today.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, `bun run --cwd web test`,
tests/unit for dev-agent, model-effort and the guards (b-one-always-allow, windows-cadence, i18n-still-english), the web
e2e for the picker and Local Claude Code.

## Result

Built as planned: `web/src/components/chat/ModelPicker.tsx` (rail, list, reasoning, footer; a sheet on a phone), the
question card in `DevApproval.tsx`, `server/src/chat/dev-agent-questions.ts` (questions, answers, the effort per model
and app), a few lines in `dev-agent.ts`, `turn.ts`, `routes/dev-agent.ts` and `desktop/src/common/dev-agent.ts`, pane
version 8 in `desktop/src/main/main.ts`. Differences: no speed toggle (no engine has a fast mode); favourites are this
browser's own; the AskUserQuestion step line reads "Question · <header>" (shared step-labels). The shared changes are
Chrome extension inputs, so the extension is 0.13.8. Answer shape checked with CLI 2.1.339 against a fake API (default
and bypassPermissions). PR: see the branch's pull request.
