# The demo says when the AI is back, not "busy", while the gate's AI account rests

- Date: 2026-12-04
- Status: accepted
- Supersedes: the 429 / rejected-window row of the error table in
  [docs/decisions/20261119-demo-free-roam-a.md](20261119-demo-free-roam-a.md) (answered "busy")
- Branch: fix/demo-review-1204 (the owner's review of demo.trina.app, 12-04)

- **Ask:** with the AI account behind the demo gate at its limit, every question read "데모가 붐비고 있어요. 조금 뒤에
  다시 해 보세요" while the bar still said "질문 8번 정도 남았어요". Tell the visitor the truth: the AI is resting, try
  again around a time, the team is still there to look around.
- **Rule:** while the gate's account is at its limit (a 429, or a rate-limit header that says `rejected`), every model
  call of an instance gets the budget stop the instance already knows (403 `permission_error` `budget_exceeded`, no
  request-id, no retry-after) with one more field, `error.resume_at`: the limit's own reset when the headers named one
  (at most 8 days ahead), else the gate's pause. The pause itself stays capped at an hour; the next 2xx clears the time.
  The daily cap gives the next UTC midnight; PAUSE gives no time. The instance's proxy passes a valid time to its turn
  (`ProxyTurnEvent` budget `until`), the answer's error is `budget_exceeded` with
  `params: { reason: 'demo_rest', until }`, and the web words it in the visitor's own clock (`demo.free.restUntil`),
  shows "AI resting until about …" in the bar in place of the questions left, and offers no Try again until then. The
  landing says the AI rests and for about how long (minutes, then hours), and still offers Start.
- **Why:** the old neutral 503 made the instance's turn retry once and end "busy", which is not true and tells the
  visitor nothing to do. The stop happens before anything goes upstream, so a refused turn uses no tokens and no
  question. A time says nothing about which account or plan answers.
- **Left out:** errors inside a stream and every other upstream failure stay "busy" (503). Refunding tokens of model
  calls that succeeded before a turn hit the limit: they were real use.
- **Tests:** the demo gate's own suite (the rest stop, its time, a reset past the hour pause, the landing note, the
  daily cap's time), tests/unit/a-demo-free-roam.test.ts (the proxy event, `demoRestError`),
  web/test/unit/demo-free-roam.test.tsx (the words, the bar).
- **Version impact:** patch.
