# Store submission: every permission at install (extension 0.18.0)

Before 0.18.0, `history`, `sessions`, `identity.email` and the host access Connect uses were optional, so Chrome asked
again after install, in every browser profile: at Connect (the team address and "Know your email address") and at the
first history search ("Read and change your browsing history…"). The owner, 2026-12-17: one prompt at install and
nothing after it, as other browser-agent extensions do. Design: [docs/decisions/20261217-chrome-ext-one-prompt.md](../../docs/decisions/20261217-chrome-ext-one-prompt.md).
(0.6.0's notes for the optional `history`, which this replaces, are in git history.)

**Do not upload 0.18.0 while an earlier version is in review.** New required permissions are reviewed again and can
slow the review (`debugger` is already under in-depth review).

Measured in Chrome for Testing 156.0.8078.80 (`chrome.management.getPermissionWarningsByManifest`):

| | 0.17.1 | 0.18.0 |
|---|---|---|
| Install dialog lines | 4: page debugger backend; read and change all your data on all websites; communicate with cooperating native applications; view and manage your tab groups | 6: the same four, plus "Read and change your browsing history on all your signed-in devices" and "Know your email address" |
| Host permissions | none at install | `https://*/*`, `http://localhost/*`, `http://127.0.0.1/*` (no new line: `debugger` already shows "all websites") |
| Chrome prompts after install | Connect (team address, email), first history search, in every profile | none |

**Update:** Chrome turns the extension off in every profile whose granted permissions do not already cover the two new
lines, until the person accepts. Chrome's own message (its strings, not walked live: an unpacked test build is never
turned off): an alert on the ⋮ menu, "The newest version of the extension "Trina AX in Chrome" has been disabled
because it requires more permissions", with **Accept permissions** (on again) and **Remove**; the extension shows as
off on chrome://extensions until then. A profile that had already allowed history and the email at run time keeps
running with no question.

When submitting 0.18.0:

1. Privacy practices tab: paste the justifications in [privacy-practices.md](privacy-practices.md) for
   **identity.email**, **history**, **sessions** and **Host permissions** (each now says "required from 0.18.0").
2. "Web history" and "Personally identifiable information" answers: as in privacy-practices.md.
3. Then push the tag `chrome-v0.18.0` (docs/RELEASE-CI.md section 16). Never while the earlier version is in review.

## Korean (for the owner's reference)

- **바뀐 점:** 0.18.0부터 방문 기록(history, sessions), 이메일 주소 읽기(identity.email), 팀 주소 접근(모든 https 주소와
  localhost)을 설치할 때 한 번에 물어요. 설치 뒤에는 Chrome이 다시 묻지 않아요(연결할 때도, 방문 기록을 처음 찾을 때도,
  프로필을 추가할 때도). 설치 창의 줄은 4개에서 6개가 돼요(방문 기록, 이메일 주소). "모든 웹사이트의 데이터 읽기 및
  변경"은 debugger 때문에 원래 있던 줄이라 늘지 않아요.
- **업데이트:** 런타임에 방문 기록과 이메일을 이미 허용한 프로필은 그대로 돌아가요. 나머지 프로필은 Chrome이 확장을 꺼
  두고 "새 권한이 필요해요"를 보여 줘요. 사람이 수락하면 다시 켜져요.
- **방문 기록:** 권한이 있어도 Trina에서 한 번 "항상 허용"(방문 기록 창, 또는 채팅의 첫 사이트 질문)을 누르기 전에는
  읽지 않아요. 설정 › AI 브라우저에서 프로필마다 끌 수 있어요.
