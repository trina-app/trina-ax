# A page that does not open is given up: the open waits 30 s, the AI stops after the second failure

- Date: 2026-12-07
- Status: accepted
- Supersedes: none
- Branch: fix/app-browser-open-timeout (the owner's report from the 0.41/0.42 desktop app)

- **Ask:** the owner (2026-12-07): "페이지를 못 열었으면 좀 있다 포기를 해야하는데 포기를 안하고 계속 저러고 있네". The app's
  browser showed "페이지를 여는 중…" for ever on www.ecredible.co.kr/athn/login.do (the site sends its headers and part of
  the page, then never ends the body), and the answer kept going.
- **Rule:**
  - Opening a page in the desktop app's browser (navigate, preview_start, an address the person types) waits at most
    30 s. It returns when the page finished loading, 5 s after its DOMContentLoaded, or at 30 s. At 30 s the load is
    stopped as the person's Esc would: a page that came (in part) returns with a note that it did not finish loading and
    what arrived is readable; a page of which nothing came fails with words ("did not open … within 30 seconds"), and the
    browser panel says so in place of the loading line. Stop ends a load under way, too.
  - Each CDP command and page capture of a browser call waits at most 45 s (a frozen page answers with words, not at
    the server's 4-minute deadline).
  - In one answer, a page (its host, www. aside) whose open failed twice gets a note with the second failure: stop and
    tell the user what failed and what they can do (open it themselves, try later). A further open of it in that answer
    is refused without running. Four failed browser steps in a row get a note to stop as well. The same holds in the
    person's Chrome. The instructions say it too (prompt.ts BROWSER_GIVE_UP_RULE).
- **Why:** Electron's loadURL settles only on did-finish-load or did-fail-load, so a site that never finishes held the
  call until the server's relay deadline (4 min) and nothing ever stopped the load. Every browser call pauses the
  15-minute stall guard and every failure is a sign of life, so an AI that kept trying was never ended. Claude in Chrome
  and Claude Code bound their tools and let the model report; so do we now.
- **Left out:** the Chrome extension's own wait for a page (its release train; the server's give-up rule covers the
  answer there); a longer or shorter stall guard (it is not the right tool: the calls are live, not silent).
- **Tests:** tests/unit/browser-give-up.test.ts (fake engine: second failure says stop, third refused before the app),
  desktop/e2e/pane-open-timeout.spec.ts (a page that never answers, a page whose body never ends).
- **Version impact:** patch (a bug fix).
