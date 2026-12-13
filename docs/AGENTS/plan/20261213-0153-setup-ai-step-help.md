# Setup's AI step: key help behind a (?) icon, a confirm before "Do it later"

- Date (UTC): 2026-12-13 01:53
- Branch: `fix/setup-ai-step-help`
- Status: done
- Where: web (web/src/components/onboarding, web/src/pages/Welcome.tsx, web/src/i18n). Why: the owner found the first
  setup step cluttered and "Do it later" too easy to press without knowing what it leaves undone.
- Version impact: patch. A UI fix to an existing step; no new feature, API or setting.

## Goal

The owner's feedback on the setup wizard's first step, "Connect an AI first":

1. The long gray paragraph under "Connect with an API key" (where a key comes from, who you pay) makes the step look
   messy. It moves behind a small help (?) icon on that button's row: hover or keyboard focus shows it in the shared
   Tooltip, a tap shows it on touch, and screen readers get it as the icon's description.
2. "Do it later" asks once more: a confirm dialog that says in plain words what will not work until an AI is connected
   (from what the product really does), with "Connect now" (primary) and "Skip anyway".

## Scope

In: the help icon (a small shared component next to Tooltip, reused for any other wizard step that has the same
long-explanation-under-a-button pattern); the confirm on the AI step's "Do it later" (computer; the phone's bar
"Later" leaves the steps as before and gets the same confirm while the AI step is on screen); copy in all app
languages, en.ts first; unit test for the new component; the onboarding e2e updated.
Out: any change to what skipping does (laterAi stays as is), Home's no-AI line, Admin › AI connections.

## Steps

1. Find what really happens without AI (code + a local fresh team), write it down in the PR.
2. Help icon component (CircleHelp + Tooltip with description; tap toggles a small bubble on touch; aria-describedby).
3. Use it on the API-key row in ConnectAiPanel; remove the paragraph. Check SkillsStep, TeamFilesStep, ToolsStep,
   InviteStep, ProfileStep for the same pattern.
4. confirmDialog before laterAi.
5. i18n (en first, then ko, ja, zh, es, id), check:i18n.
6. Screenshots before/after at 1440 and 390, dark and light.
7. typecheck, check:prepush, web unit, onboarding/welcome e2e.

## Decisions

none (docs/decisions/20261207-no-ai-connection-default.md stays: the three ways stay equal, the help is only moved).

## Risks

Touch devices: the shared Tooltip never shows on touch, so the icon needs its own tap path. Phone width: the icon must
keep a 44 px target without changing the button's height. e2e that looks for `welcome-ai-keys-help` or presses
`welcome-later` on the AI step.

## Tests

`bun run typecheck`, `bun run check:prepush`, web unit tests, the onboarding/welcome e2e specs.

## Result

- New shared `web/src/components/HelpTip.tsx`: a (?) button whose words are its aria description; hover and keyboard
  focus show them in the shared Tooltip, a press (a tap on touch) opens them in a bubble; Esc, a press elsewhere or a
  scroll closes it. Used on the API-key row (inside the button's right edge, as a sibling, so no nested buttons) and on
  Team files' "Choose a folder" (its folder tip was the other long paragraph under a button). Who-sees-it lines and the
  Company step's save line stay visible: they state consequences, not how-to help.
- "Do this later" on the AI step (and a phone's bar "Close" while the AI step is on screen) opens a Modal: "Connect
  now" (primary; Esc/close do the same) or "Skip anyway". Copy from a walk on a fresh local team without AI (managed
  mode): chats are blocked with "Connect an AI first to send this", members see "Connect my AI" (a team allows its own
  connections by default), Skills, Team files, Tools and Invite work without AI, Company waits, the end screen and Home
  offer "Connect AI". Nothing got stuck.
- Review round (A): "Skip anyway" on a phone goes on to the next step too (laterAi from the AI step's own address), not
  out of the steps; the dialog says it in two sentences; its main button is "Go back and connect"; the (?) is described
  once (Tooltip `describes={false}`); a skip asked while AI gets connected elsewhere is dropped; the tapped bubble opens
  under the (?).
- Way buttons carry `data-way`, so tests count the ways without the (?) button.
