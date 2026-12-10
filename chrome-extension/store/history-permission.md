# Store submission: optional `history` and `sessions` (extension 0.6.0)

**Do not upload 0.6.0 while an earlier version is in review.** The owner submits it after the current review is
approved (the Web Store asks for a justification of every new permission, and a new permission can slow a review).
Measured in Chrome 158.0.8127.37 (`chrome.management.getPermissionWarningsByManifest`): as optional permissions,
`history` and `sessions` add **no install warning**, so people who update are not asked anything and the extension
is not disabled. Design: [docs/decisions/20261129-browser-history-search.md](../../docs/decisions/20261129-browser-history-search.md).

When submitting 0.6.0:

1. Privacy practices tab: paste the two justifications below, and update "Web history" as in
   [privacy-practices.md](privacy-practices.md) (the "history, sessions" line and the "Web history" answer).
2. The single purpose line there gains "…and, when the user asks it to find a page they visited, look it up in this
   profile's history." (already in privacy-practices.md).
3. Then push the tag `chrome-v0.6.0`: its workflow uploads the zip to the store (docs/RELEASE-CI.md section 16). Never
   while the earlier version is still in review.

## history (optional)

> Used only when the user asks their own team AI, in their own chat, to find a page they visited before (for example
> "find the pricing page I saw last week"). It is optional and never asked at install: the first such request opens a
> small extension window that explains it, and its Allow button shows Chrome's permission prompt. The extension only
> reads history (chrome.history.search and getVisits with the user's words and time range); it never adds, changes or
> deletes anything. It sends the title, address, last visit time and visit count of the matching pages (at most 100)
> to the user's own team server, as the answer to that one request. Banking, payment, crypto, sign-in and
> account-security pages, the team's own pages and non-web addresses are left out, and secret-looking parts of
> addresses (tokens, codes, session ids) are removed before anything is sent. The user can turn it off per browser
> profile in the team's Settings › AI browser, which also removes the permission.

## sessions (optional)

> Asked together with history, in the same prompt (it adds no warning of its own). Used only to include tabs the user
> closed recently on this computer (chrome.sessions.getRecentlyClosed) in the same "find a page I visited" request,
> with the same filters. It never reads tabs of the user's other devices and never restores or changes sessions.

## Korean (for the owner's reference)

- **history:** 사용자가 자기 채팅에서 팀 AI에게 "지난주에 본 그 페이지 찾아줘"처럼 전에 본 페이지를 찾아 달라고 할 때만
  써요. 설치할 때는 묻지 않고, 처음 요청할 때 확장 프로그램 창이 무엇에 쓰는지 알려 준 뒤 허용을 누르면 Chrome이 권한을
  물어봐요. 방문 기록은 읽기만 하고 추가·변경·삭제하지 않아요. 맞는 페이지의 제목, 주소, 마지막 방문 시각, 방문 횟수(최대
  100개)를 그 요청의 답으로 사용자의 팀 서버에만 보내요. 은행·결제·가상자산·로그인·계정 보안 페이지, 팀 페이지,
  웹이 아닌 주소는 빼고, 주소의 비밀처럼 보이는 부분(토큰, 코드, 세션 ID)은 보내기 전에 지워요. 설정 › AI 브라우저에서
  프로필마다 끌 수 있고, 끄면 권한도 없어져요.
- **sessions:** history와 같은 창에서 함께 물어봐요(따로 경고가 붙지 않아요). 같은 요청에서 이 컴퓨터에서 최근에 닫은
  탭을 함께 찾을 때만 써요. 다른 기기의 탭은 읽지 않고, 세션을 복원하거나 바꾸지 않아요.
