# The side panel asks once before a final step that goes out or cannot be undone, whatever the request's words

- Date: 2026-12-19
- Status: accepted
- Supersedes: the last two sentences of "Rule, what counts as asked" in
  [20261218-side-panel-acts](20261218-side-panel-acts.md)
- Branch: fix/panel-confirm-final-step (real-Chrome QA walk of the side panel, 2026-12-19; plan
  [20261219-1545-panel-confirm-final-step](../AGENTS/plan/20261219-1545-panel-confirm-final-step.md))

- **Ask:** in the side panel on a test order form, "…넣고 피자 주문해 줘" filled the fields and clicked "Submit order"
  with no OK, and with a required-looking choice (the size) left empty. "…피자를 사 줘" asked first. The owner: the
  panel acts, but the last irreversible step gets one short confirmation regardless of the wording; fix the root, not
  one phrase or site.
- **Root cause:** the rule's words, not the tools. `PANEL_ACT_RULE` said a submit that "only carries out what they asked
  for" is a step they asked for and named "buying" as the exception; with `WEB_ACTION_CHECK_RULE`'s "when they already
  said to go ahead … go on", "order it" read as the request and the OK at once, "buy it" matched the exception. A
  code-level click check would have to key on button words or sites, so the rule is the root.
- **Rule:** a save or confirm that only changes the person's own settings or adds the thing they named is still a step
  they asked for (after the read-back). A final step that goes out or cannot be undone (placing an order, buying or
  paying, sending a message, post or form as them, deleting for good) always waits for their OK before the click,
  judged by what the step does, never by how the request was worded: the request itself is not that OK. The AI fills in
  everything first, then asks once with a short summary from the read-back, and in that same question asks about every
  choice or required field the person did not give, never sending one blank or guessed. Filling, reading and opening
  menus still happen at once: one question, at the last step only.
- **What stays:** `WEB_ACTION_CHECK_RULE` and every non-panel turn, site cards, the banking and payment asks, Stop.
- **Tests:** `tests/unit/chrome-panel.test.ts` (the rule's words, general: no site or phrase).
- **Version impact:** server and desktop patch (the AI's instructions). The extension 0.19.2 (patch, no behaviour
  change: `shared/src/local-engine.ts` is one of its build inputs; 0.19.1 is tagged and in store review; no tag here).
