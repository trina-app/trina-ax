# Side panel: answers in the person's language, and the final OK as one card with the missing choices

- Date (UTC): 2026-12-20 07:09
- Branch: `fix/panel-language-confirm-card`
- Status: done
- Where: `shared/src/local-engine.ts` (`PANEL_ACT_RULE`, `localEnginePrompt`), `chrome-extension/src/panel.ts` (the
  panel's ask card), `chrome-extension/src/messages.ts`. Why: the panel's rule is one place for every engine; the
  panel draws the cards of the team's AI (docs/REPOSITORY-RULES.md)
- Version impact: patch (the AI's instructions in the panel and the panel's card). Extension: the source is already
  0.19.2 and untagged, so only `chrome-extension/shipped.json`'s fingerprint is refreshed, no new bump

## Goal

Real QA of the side panel on qa.trina.app after #1542:

1. In a Korean chat one panel reply came in English ("Filled in on the page: customer name… Why it isn't sent…").
   Root: nothing in the panel's words says which language to answer in while everything around the turn is in the
   page's language (an English page, its fields, tool results, the English rule and page header). The team's AI has
   the general answer-language line far up in its instructions; the local engines (Claude Code, Codex) get no language
   line at all.
2. The final-step OK came as a numbered line of a free-text question together with the missing required choices; a
   typed answer that left the OK out led to a second question or no send. Roots: the rule says "ask once" but not how
   (so the AI packed it all in one text question), and the side panel draws only the `question` text of an ask_user
   card that asks several things (no per-question options), so the person had to type everything.

## Scope

In:
- `PANEL_ACT_RULE`: one sentence: answer and ask (card options too) in the language of the person's message, not the
  page's; the page's own words (a button, an option) may stay as they are. The ask: one ask_user card when there is
  one: each missing required choice its own question with the page's choices as options, and last a yes/no question
  to go ahead with that step, so one answer settles both; without a card, the same in one short message.
- The side panel draws a card that asks several (`questions`, 2-4) like the web app: each question with its option
  buttons (one or several), its own text box where it takes typing, one Answer that sends `{ form }` (the server
  writes the text the AI reads, as for the web app), and Skip.
- The panel's placeholder names the web app's AI name per language (트리나 / トリナ / Trina) when the team's engine is
  picked; Claude Code and Codex keep their names.
- `chrome-extension/shipped.json` fingerprint refreshed.

Out: a code-level click check; any phrase- or site-specific fix; more questions than before.

## Steps

1. Rule words (`shared/src/local-engine.ts`), tests in `tests/unit/chrome-panel.test.ts`.
2. Panel card for several questions (`chrome-extension/src/panel.ts`, `panel-engine.ts` types, `panel.css` if needed).
3. Placeholder AI name (`messages.ts` key per locale, `panel.ts`).
4. Fingerprint, decision file, changes note.

## Decisions

`docs/decisions/20261220-panel-language-confirm-card.md` (adds to 20261219-panel-confirm-final-step).

## Risks

A longer rule: kept to two sentences. A form card the server refuses: the panel sends the same `{ form }` body the web
app sends (`TurnAnswerBody`), checked by test.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/chrome-panel.test.ts`, `tests/unit/e-desktop-local-engine.test.ts`,
`tests/unit/chrome-ext-version.test.ts`.

## Result

Rule: two sentences changed in `PANEL_ACT_RULE` (one card: each missing choice with options, a yes/no last; the
person's language, not the page's). Panel: `formCardNode` draws a card that asks several and sends `{ form }`.
Placeholder: `panelAiName` per locale, checked against web `rooms.aiName`. Fingerprint refreshed, 0.19.2 kept.
