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
- Below `md`, each of the three gets an invisible 44 px tap area (a `::before` reaching 14 px over and under its 16 px
  line, no layout change), so the bar stays as it was: 56 px at most. Switch person sits next to Start free on the end
  of the count's row, so the tap areas of the rows above and under it do not meet. The guided demo bar's Switch person
  button (32 px) gets the same 44 px area. The e2e limit stays 56 px and asserts the 44 px tap areas.
