# The AI picker works like T3 Code's: engine rail, models, reasoning levels and the permission mode in one panel

- Date: 2026-12-08
- Status: accepted (its Local Claude Code parts, the permission footer's Ask / Auto-edit / Full access, the laptop mark, Extra high and Max, the question cards and pane version 8: superseded by [20261209-remove-local-claude-code](20261209-remove-local-claude-code.md))
- Supersedes: for Local Claude Code only, the three depth words and "xhigh and max are never offered" of
  [20261126-model-effort-choice](20261126-model-effort-choice.md); the look (not the rule) of
  [20261120-one-engine-picker](20261120-one-engine-picker.md); the separate mode pill of
  [20261208-dev-mode-local-claude](20261208-dev-mode-local-claude.md) and of [20261125-auto-mode](20261125-auto-mode.md)
  wherever the picker shows
- Branch: feat/engine-picker-t3-style. Plan:
  [20261208-1402-engine-picker-t3-style.md](../AGENTS/plan/20261208-1402-engine-picker-t3-style.md)
- Owner, 2026-12-08: "samain kaya t3 juga cek kodenya biar sama flexibel bisa milih model, bypasspermission dll sama
  persis"

- **Ask:** the picker was one long list grouped by engine ("Claude — Default model …", "Local Claude Code — Default
  model …"); people could not tell the two Claude groups apart. The depth was a row of three words, and the Local Claude
  Code permission mode and the server engine's Auto mode were separate pills. T3 Code's picker does all of it in one
  place, and Local Claude Code offered only three model aliases and showed AskUserQuestion as raw JSON.
- **Rule, the picker:** one panel from the box's button (computer: beside it; phone: a bottom sheet, the same parts
  stacked; `web/src/components/chat/ModelPicker.tsx`):
  - a rail of the engines this person may use, favourites first. Each engine has its mark (Local Claude Code: Claude's
    with a laptop) and one line on hover and above the list: "Runs on the team's server" / "Runs on this computer
    (Claude Code)" / "Your team's own AI service";
  - the rail's engine's models: search, a tick on the current one, ⌘1…⌘4 (Ctrl elsewhere) for the first four in the
    desktop app only (in a browser those keys switch tabs), a star
    (favourites are this browser's own), "Show more" past six; the billing hint stays under each Claude model;
  - "Reasoning": the levels the current model really takes (from the server, per engine and per model);
  - a footer with the permission mode: Local Claude Code's Ask / Auto-edit / Full access (Full access keeps its second
    confirm; same API, GET/PUT /api/chats/:id/dev-agent), or the server engine's Auto mode pill as it was;
  - the button reads "<model> · <level>" with the engine's mark, and a small read-only mark while Auto-edit, Full access
    or Auto is on. The separate pills leave the box's row while the picker is there; without a picker (someone who may
    not pick, one model on offer, the engine list did not load) they stay in the row. The panel and the phone sheet are
    modal dialogs that keep Tab inside.
  - Unchanged: who may pick (`canChooseEngine`), when the picker shows (`showsEnginePicker`; one engine: no rail, its
    models with "Default model"), disabled engines hidden, guests as before, "retry with another model" and Settings.
  - A speed (fast / standard) toggle is left out: no Trina engine has a fast mode to pick.
- **Rule, levels:** stored as `quick | normal | thorough | xhigh | max` (the first three keep their meaning; no
  migration, the columns are TEXT), shown as Low · Medium · High · Extra high · Max. GET /api/engines sends `efforts`
  per engine and per model where fewer. The server's Claude Code and Codex keep Low / Medium / High (a stored Extra high
  or Max runs as high there). A level is kept as the nearest the chat's engine takes, by the server when it stores it
  and by the picker when it switches engine, so a Max does not follow the chat to the server engines. Local Claude Code takes all five, narrowed per model (`claudeModelEfforts`: Opus and
  Sonnet 4.6 have no Extra high, Opus 4.5 stops at High, Haiku 4.5 has none), passed as `claude --effort
  low|medium|high|xhigh|max` (CLI 2.1.339's `--help` lists these; an unknown value only warns). Not chosen: no flag.
- **Rule, Local Claude Code models:** the Claude models the dev proxy forwards to the team's account (Opus 5.5, Sonnet
  5.5, Fable 5.2, Haiku 5.5, then earlier versions behind "Show more"), by id to `claude --model`; with a gateway, its
  own ids.
- **Rule, older desktop apps:** an app of pane version 8 (`TERMINAL_BRIDGE_VERSION_DEV_ASK`) takes every level and the
  question answers. An older one (7) gets the nearest of low / high / none (Medium is none, the CLI's default), and its
  run args parse a later word as the nearest instead of failing.
- **Rule, AskUserQuestion:** the CLI asks it through the permission prompt tool like any tool (also in Full access:
  checked). The card shows each question with its header, its options as buttons with their line, one or several
  choices and "Other" with a text field; Send answers, or Skip. Never auto-allowed, never an "Always allow". The answer
  goes back as Claude Code 2.1.x reads it, `{"behavior":"allow","updatedInput":{"questions":[…],"answers":{"<question>":
  "<label>, <label>"}}}`: with CLI 2.1.339 against a fake API (`--permission-prompt-tool`, default and
  bypassPermissions modes) the model then got `Your questions have been answered: "Which database?"="SQLite", "Which
  extras?"="Auth, Cache". You can now continue with these answers in mind.` An older app (7) would drop the answers, so
  it gets a "deny" whose message carries them (the model reads them as an error result); Skip is a "deny" saying the
  person did not answer, at most 500 characters (the old app's limit). The card's words (question, header, every option
  and its line) pass the redactor and are cut for the step; the answers go back under the question's and the option's
  text as asked. A call the card cannot show (malformed input, two questions with the same text) is a "no" with why,
  whatever the mode or an "Always allow" rule says.
- **Why:** one place for every choice, the engine's name and where it runs said once, and the levels each model really
  has. The answers in Claude Code's own shape let the CLI go on as it does in a terminal.
- **Left out:** a fast mode; an admin list of the Claude models the account may use (a model the account cannot serve
  fails the turn with the proxy's error); Codex locally.
- **Credits:** the layout follows T3 Code's picker (MIT, NOTICE); no T3 name, logo or icon is used.
- **Tests:** `tests/unit/b-engine-picker-t3.test.ts` (levels, models, pass-through, older apps, the question round trip
  and its answer shape), `web/test/unit/model-picker.test.tsx` (rail, search, shortcuts, levels per model, footer,
  admin off), `web/test/e2e/engine-picker-t3.spec.ts` (Local Claude Code › model › level › Full access with its
  confirm, the request; the question card's answers).
- **Version impact:** minor (a new picker, two new levels and question cards for Local Claude Code; additive API fields;
  the desktop app's pane version 8).
