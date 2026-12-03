# Desktop e2e: the "press right away" in the Always allow spec presses the moment the bar shows

- Date (UTC): 2026-12-02 22:19
- Branch: `batch/20261203b`
- Status: done
- Where: desktop/e2e/terminal-ai.spec.ts. Why: dev's "Desktop e2e (macOS)" is red on the Always allow test since
  batch #975 (see docs/REPOSITORY-RULES.md)
- Version impact: none: a test change only

## Goal

Dev's Desktop e2e is green again, and the test still proves that an early press is not taken.

## Cause

#975 combined #918 (Always allow, a press within 1 s of the question is not taken in the dock and in main) with #967
(the bar's buttons are off for 0.7 s after its line changes). The spec's "press right away" is a Playwright
`click()` on the Always button. Playwright waits for a disabled button to come on, re-checking at 0/20/100/100/500 ms;
when the click starts about 0.3-0.5 s after the bar shows (a slower runner), the next check is past 1 s, so the press
lands after the settle time and is taken, as designed: the question goes away and `term-ask` is hidden (run
46971898464). Reproduced on this Mac by adding a 350 ms wait before that click. The product is right: the lock, the
1 s settle in the dock and in main, the exact shown-line check and the `!` refusal all hold.

## Scope

In: the spec presses Always from inside the page in the same task that shows the bar (a MutationObserver installed
before the call), checks the button was off and the bar locked at that moment, then that the question stays.
Out: product code (unchanged).

## Result

terminal-ai.spec.ts 12/12 passes locally (--repeat-each=3, one worker); with the old click and a 350 ms delay it failed
like CI.
