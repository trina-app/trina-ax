# Desktop "Name your team": the optional "How did you hear about Trina AX?" question

- Date (UTC): 2026-12-13 03:31
- Branch: `feat/desktop-heard-from`
- Status: done
- Where: `desktop/` (the create card, the main process's create call), `shared/src/cloud-protocol/owner-claim.ts` (the
  app ⇄ console contract). Why: the desktop app makes a team through the console's app API; the console side shipped in
  trina-cloud PR #259 (see docs/REPOSITORY-RULES.md).
- Version impact: minor. A new optional question on a screen is a visible UI change (docs/RELEASE-CI.md "Version
  numbers": a visible UI/UX change is MINOR), backward compatible.

## Goal

The owner wants to know where new teams heard about Trina AX (owner decision 2026-12-13, trina-cloud PR #259). The
console's sign-up asks it already; a team made from the desktop app's "Name your team" card should be asked the same,
optionally, and the answer kept with the team.

## Scope

In:
- One group above the agree box on "Name your team" (the card's stack from #1442): the label "How did you hear about
  {app}? (optional)" and single-select chips Search · A friend or colleague · X / Threads · YouTube · Blog or article ·
  Reddit / Hacker News · Other (values search, friend, social, youtube, blog, community, other). Pressing the picked
  chip again clears it (as the console). Other opens a text field of up to 100 characters.
- `POST /api/app/v1/teams` carries `heardFrom: { answer?, other? }` when something was picked; `AppCreateTeam` gains
  `heardFrom?` and `parseAppCreateTeam` takes it (a bad value is dropped, never a refusal, as the console does).
- Never blocks Create team. An older console (before #259) refuses any unknown key with 400 `invalid_request`: the app
  then sends the same request once more without `heardFrom`, so the team is made and only the answer is lost.
- Strings in all six languages (the console's own words, Korean in 해요체: "{app}을(를) 어떻게 알게 되셨어요? (선택)").

Out: first-touch capture (utm, referrer): the app has no landing page visit. The retry over a taken address sends no
answer again (the team exists already).

## Steps

1. Shared contract: `HEARD_FROM_ANSWERS`, `AppHeardFrom`, `cleanHeardFrom()`; `AppCreateTeam.heardFrom?`;
   `parseAppCreateTeam` accepts it.
2. Main: `submit(name, slug, agreedAt, heardFrom)` (IPC checks the shape through `cleanHeardFrom`); the 400 fallback.
3. UI: the chip group in `create.ts`, its CSS in `ui.css` (chips: 32px, 8px radius, pressed = accent-soft fill and
   accent edge; 44px on touch).
4. Strings in `common/i18n.ts` for ko, en, id, ja, es, zh.
5. Tests: unit (contract cleaning, the fallback, the group's place in the form); fake console gets `heardFrom` and an
   "old console" switch.
6. Before/after screenshots, dark and light; changes note; PR into dev (not queued).

## Decisions

None new: follows the console's decision in trina-cloud PR #259 (DECISIONS there).

## Risks

- An older console refuses the field: covered by the one retry without it (only on 400 `invalid_request` and only when
  `heardFrom` was sent).
- Privacy: the Other text is free text; the console removes e-mail addresses and caps it at 100. The app caps it too
  and sends nothing when no chip is picked.
- Five app languages plus zh: all six tables get the keys (`bun run check:i18n`).

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/*desktop*`, `tests/unit/cloud-owner-claim.test.ts`.

## Result

Built as planned. `cleanHeardFrom` is the one check (the page, the IPC and the fake console all go through it). The
Other field has its own id (`heard-other-text`) apart from its chip (`heard-other`). The question is left off on the
retry over a taken address (`nameLocked`: the team exists already). Spanish uses usted like the rest of the desktop
strings (the console's Spanish uses tú). Tests: `tests/unit/e-desktop-heard-from.test.ts`, and one e2e in
`desktop/e2e/create-team.spec.ts` against a fake console that refuses the key (`noHeardFrom`).
