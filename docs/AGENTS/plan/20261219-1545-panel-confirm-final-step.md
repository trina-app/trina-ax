# Side panel: one short OK before the final irreversible click, whatever the wording

- Date (UTC): 2026-12-19 15:45
- Branch: `fix/panel-confirm-final-step`
- Status: done
- Where: `shared/src/local-engine.ts` (`PANEL_ACT_RULE`). Why: the panel's rule decides what counts as asked for
  (docs/REPOSITORY-RULES.md: one rule, one place)
- Version impact: patch (the AI's instructions in the panel); the extension also takes a patch
  (`shared/src/local-engine.ts` is one of its build inputs, no behaviour change in the extension itself)

## Goal

QA (real Chrome, side panel, a test order form): "…넣고 피자 주문해 줘" filled the form and clicked "Submit order" with
no OK and with the size left empty; "…피자를 사 줘" asked first. Whether the AI stops before the last step depended on the
words. Root: `PANEL_ACT_RULE` says a request counts as asked and "a save, submit or confirm that only carries out what
they asked for … is a step they asked for", and lists "buying" as the exception; with `WEB_ACTION_CHECK_RULE`'s "when
they already said to go ahead … go on", "order it" read as both the request and the OK, "buy it" did not.

## Scope

In: the rule's last sentences: the final step that goes out or cannot be undone (placing an order, buying or paying,
sending a message, post or form as them, deleting for good) always gets one short OK before the click, judged by what
the step does on the page, never by how the request was worded; the request to do it is not that OK. In the same one
question, ask about any choice or required field the person did not give, never send blanks or guesses. Filling,
reading, opening menus and saving their own settings still act at once.
Out: a code-level click check (would key on button words or sites; the rule is the root). Non-panel turns
(`WEB_ACTION_CHECK_RULE` unchanged).

## Steps

1. Rewrite the rule's last two sentences, short and general.
2. Update `tests/unit/chrome-panel.test.ts` wording checks.
3. `bun run chrome:bump patch`.
4. A new decision file and a changes/ note.

## Decisions

`docs/decisions/20261219-panel-confirm-final-step.md` (adds to 20261218-side-panel-acts).

## Risks

The panel becoming timid: the OK covers only the one final step; everything before it still runs. The extension's
0.19.1 is in Chrome Web Store review: this PR bumps the source to 0.19.2, no tag.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/chrome-panel.test.ts`, `tests/unit/e-desktop-local-engine.test.ts`,
`tests/unit/chrome-ext-version.test.ts`.

## Result

Built as planned: the rule's last sentences, its test, the extension bump to 0.19.2 (source only, no tag), decision
`docs/decisions/20261219-panel-confirm-final-step.md`. The run.here test failure reported with this QA walk was the
worktree's stale native helpers (built 11-25, `native/` changed 12-07): after `bash native/build.sh` it passes on dev
under Bun 1.3.12 and 1.4.4; no code fix.
