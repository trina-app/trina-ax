# The hosting service's routine copy of the AI connections' key is an activity-log line, not a notice

- Date: 2026-12-07
- Status: accepted
- Supersedes: for the key copy only, [호스팅이 팀의 것을 복사하면 활동 기록과 알림을 남긴다](../DECISIONS.md) (2026-11-12, QA TC-348) and docs/AGENTS/plan/20261112-1000-hosting-copy-notices.md
- Branch: fix/key-escrow-no-bell (launch QA 2026-12-07)

- **Ask:** launch QA found a brand-new hosted team with one unread notice on day one, "트리나 호스팅이 팀의 AI 로그인 키를
  보관용으로 복사했어요". People who just signed up do not know what it means, and "copied your AI sign-in key" reads as a
  leak.
- **Why it fired:** the control plane copies the AI connections' key (`admin.js credentials-escrow-out`) of every hosted
  team as soon as the server reports one, and again after a rekey, so it can bring the AI connections back when it moves
  or restores the server. It is routine hosting setup that nobody needs to act on, like the daily offsite backup, which
  never had a notice.
- **Rule:** the key copy keeps its activity-log line `hosting.key_escrow` (actor none = the hosting service), now in plain
  words: "트리나 호스팅이 서버를 옮기거나 복구할 때 쓰려고 AI 연결 정보를 안전하게 백업" (six languages). It gives no
  Inbox notice. Migration 143 hides key notices made before this (suppressed, as a muted notice; no row is deleted). The
  full export (`hosting.exported`) and the moved team address (`relay.address_moved`) still notify: they are one-off
  events an owner should know about.
- **Unchanged:** the copy itself (what is copied, when, where it is kept); the `hosting.key_copied` event type and its
  strings stay for old rows and old clients.
- Tests: `tests/unit/g-hosting-copy-notices.test.ts`. Version impact: patch (one notice less, one label reworded).
