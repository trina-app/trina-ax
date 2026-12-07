# Demo bar links are 44 px to tap on a phone

- Date (UTC): 2026-12-07 10:08
- Branch: `fix/demo-bar-tap-targets`
- Status: in progress
- Where: web (`components/demo/FreeRoam.tsx`, `test/e2e/demo-free-roam.spec.ts`)
- Version impact: patch. A touch-target fix; no new feature, API or setting.

## Goal

Owner: "The demo top banner links are 16 px tall on phones. Hard to tap." The free-roam demo bar's three controls
(Switch person, the practice note, Start free) were text-height (16 px) at 390 px.

## Change
- Below `md`, each of the three gets `min-h-11` (44 px) and is centred in its row; the bar's own bottom padding goes
  to 0 so the rows are as lean as they can be. Text size and the computer layout do not change.
- The bar was 56 px at most on a phone; with two 44 px rows it is about 104 px. The e2e limit becomes 108 px and the
  test asserts the 44 px targets. The guided demo bar's (`DemoBar`) Switch person button goes from 32 to 44 px below `sm`.
