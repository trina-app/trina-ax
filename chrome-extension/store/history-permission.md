# Store submission: extension 0.18.1 (host access at install, no identity, history still optional)

Design: [docs/decisions/20261217-chrome-ext-one-prompt.md](../../docs/decisions/20261217-chrome-ext-one-prompt.md).
(0.6.0's notes for the optional `history` are in git history; its justification is in privacy-practices.md.)

0.18.0 was never released: 0.18.1 is the first 0.18 in the store, with the same manifest as 0.18.0 (it changes only
words). **Do not upload 0.18.1 while an earlier version is in review.** A new required host permission is reviewed again.

Measured in Chrome for Testing 156.0.8078.80 (`chrome.management.getPermissionWarningsByManifest`), 0.17.1 and 0.18.0
give the **same four install lines**: "Access the page debugger backend", "Read and change all your data on all
websites", "Communicate with cooperating native applications", "View and manage your tab groups". So the update asks
nobody anything and turns no extension off.

| | 0.17.1 | 0.18.0 |
|---|---|---|
| Required | debugger, tabGroups, storage, alarms, activeTab, nativeMessaging, identity, sidePanel | the same without identity |
| Host permissions | optional `https://*/*`, localhost (asked at Connect) | required, the same patterns (no install line: debugger's "all websites") |
| Optional | identity.email, history, sessions | history, sessions |
| Chrome prompts after install | Connect (team address, email), history, in every profile | history only, once per profile, right after the person's Always allow |

When submitting 0.18.1:

1. Privacy practices tab: paste the **Host permissions** justification from [privacy-practices.md](privacy-practices.md);
   remove the identity / identity.email justification; "Personally identifiable information" as there.
2. Then push the tag `chrome-v0.18.1` (docs/RELEASE-CI.md section 16). Never while the earlier version is in review.

## Korean (for the owner's reference)

- 설치 창 문구는 0.17.1과 똑같아요(4줄). 그래서 업데이트해도 아무것도 묻지 않고 확장이 꺼지지 않아요.
- 팀 주소 접근(모든 https 주소와 localhost)은 설치 때 받아요. debugger 때문에 원래 있던 "모든 웹사이트의 데이터" 줄에
  포함돼서 줄이 늘지 않아요. 그래서 연결할 때 Chrome이 묻지 않아요.
- 이메일 읽기(identity, identity.email)는 뺐어요. 프로필 이름은 연결할 때 적은 이름, 없으면 "Chrome on Mac"이에요.
  데스크톱 앱으로 연결한 프로필은 전처럼 브라우저의 프로필 이름과 계정을 써요.
- 방문 기록(history, sessions)은 그대로 선택 권한이에요. Trina의 질문에 "항상 허용"을 누르면 그 클릭에서 Chrome이 바로
  물어봐요. 프로필마다 한 번이에요.
