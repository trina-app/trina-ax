# The browser key guard hides spans, never a whole public page; a key screen needs a key confirmed on screen

- Date: 2026-11-29
- Status: accepted
- Supersedes: the "Rule: a key screen" part of [20261124-browser-key-guard.md](20261124-browser-key-guard.md) (the
  rest of that decision stands)
- Branch: fix/page-keys-class (the owner, after the 2026-11-29 benchmarks; plan
  [20261129-0917-page-keys-class](../AGENTS/plan/20261129-0917-page-keys-class.md))

- **Ask:** public page content is never withheld. Only spans that are actually secret-shaped are hidden in text;
  screenshots are dropped only where a real key is confirmed on screen. Genuine key pages stay protected. A regression
  corpus of every false positive seen, 30 random public pages and real key pages, with false-positive and
  false-negative rates measured before and after.
- **Seen:** Online-Mind2Web (30 tasks) and its held-out set (40) withheld Cookpad search, StubHub home and dblp's CVPR
  2022 listing as "keys visible": the screenshot was left out and the AI was told to stop and hand over. #779 had
  exempted only a CSRF token in a hidden form field; dblp's "dblp key: conf/cvpr/…" (a citation key next to the word
  "key") still made a key screen, and so did documentation about keys (AWS, Google Cloud, Slack, Cloudflare, GitHub's
  sign-in page, Python's `secrets` docs).
- **Rule: spans.** What is hidden in a text is only what is shaped like a secret: a provider key format, a JWT, a private
  key block, a "label: value" secret, a generated value a few words after a credential label, a generated query value
  named like a key in a link. A hidden form field keeps a value that follows a bare "token" (`authenticity_token`,
  `x-csrf-token`: a form's CSRF token); after "secret", "password" or a credential label it is hidden; anything else found there is still hidden but makes no key screen, except a key
  format (a copy button's full key). A link keeps an offer or ship code (only generated-looking query values go). A certificate or a public key
  block is not hidden. A written-out placeholder (`<username>:<token>@`) is not hidden.
- **Rule: a key screen** (screenshots and scripts refused, the AI hands over) only when a key is confirmed on screen:
  - a span in a key format outside an address and outside a hidden form field, except: a publishable key (`pk_live_`),
    Slack's documentation tokens (`xoxp-111-222-333-…`: a real one has a long numeric id or a long generated end), a JWT
    that is unsigned, expired, issued more than five years ago without an expiry, or has sample claims (a JWT read_page
    cut right before its signature counts as signed), a private key block without its body, Basic credentials;
  - a generated value after a credential label ("API key", "Client Secret", "Auth Token", "REST API 키", "인증키", …);
    after a bare "key" / "token" / "secret" only a long random value directly after it; after "password" (or "Master /
    database / root / admin password", which are credential labels) also a generated 12+ character password; not when
    the word is part of a name in code (`token_hex(16)`); a path of words ("conf/cvpr/Fu0YBY0LW022") is no value; an
    Entra client secret (`…8Q~…`) by its shape;
  - a "shown only once" sentence ("You won't be able to see it again", "cannot be viewed except immediately after
    creation", the same in five more languages) with a generated value within 1,200 characters of it, not after an id
    word (`"id": "100bf…"` in a sample response);
  - none of these counts when it is a documentation sample: the value says so (`…EXAMPLE`, `your_api_key`, `1234567890`)
    or the words just before it on its own line do ("for example", "e.g.", "such as", "예를 들어", "例えば",
    "por ejemplo", …), or its sentence has a hole for it ("for example, ." with the value as read_page's child line).
    Help text elsewhere on a key page ("Keep it somewhere safe, such as a password manager") demotes nothing; before a
    key format (or a JWT, a private key block) the words count on the same line only with nothing but punctuation
    between ("for example, AIza…"), since get_page_text joins inline help text and the key on one line.
  - A key glued to its label in get_page_text ("Client secretGOCSPX-…", inline elements joined) is found now; before it
    went through as text.
- **Rule: screenshots.** Unchanged in mechanism (server/src/chat/browser-keys.ts reads the tab before a picture and
  refuses it on a key screen). Blurring only the secret regions was considered and left out: the server has the outline
  text, not the boxes of a span, and an older desktop app could not draw them. Since only confirmed key screens drop
  pictures, a public page's screenshot always comes through; a value hidden only as text (a short value after a bare
  word, a token in a link) can still be seen in a screenshot, as it is on the person's screen.
- **Measured** (tests/fixtures/page-keys and the collection behind it; pages rendered with desktop page-script.js,
  three reads each: read_page all, get_page_text, read_page interactive; a page is a false positive if any read is a key
  screen):

  | set | pre-#779 | dev before | this change |
  | --- | --- | --- | --- |
  | benchmark pages (108 URLs) key screens | 6 | 1 (dblp) | 0 |
  | benchmark pages with any text hidden | 9 | 9 | 1 (a `match_token` in a ZipRecruiter link) |
  | #779's saved Cookpad and StubHub pages | 2 key screens | 0 (tokens hidden) | 0, unchanged |
  | docs about keys (20) key screens | 8 | 7 | 0 |
  | key pages (20) caught / leaking | 20 / 1 | 20 / 1 | 20 / 0 |
  | held-out public + docs (25) key screens | 4 | 4 | 0 |
  | held-out key pages (7) caught / leaking | 6 / 1 | 6 / 1 | 7 / 0 (after one fix, below) |

  The held-out key pages were written after the rules; Azure's "Client secret values cannot be viewed, except for
  immediately after creation" was missed by every version and is now a reveal sentence. Both held-out sets are in the
  corpus now.
- **Tests:** tests/unit/page-keys-corpus.test.ts (35 public pages pass unchanged with their screenshots taken, 26 docs
  pages are no key screen, 27 key pages are key screens with no fake value or its middle in any read, their screenshots
  refused) and tests/unit/page-keys.test.ts (each rule above). A new false positive or a missed key page is added to
  tests/fixtures/page-keys as a file.
- **Security review** (independent, before the PR): found that help-text sample words demoted real keys, that the
  glued-key pass cost 22 s on 2 MB of "task-…" text, that hidden fields leaked credential-labelled values, generated
  database passwords, and Azure secrets after a "Secret ID" header; a second pass found same-line help text in get_page_text, bare-word
  hidden fields and hex secrets under an "ID" header; all fixed and tested (an id counts only on the value's own line,
  or quoted in a sample response). Accepted: a short generated
  value (under 20 characters) right after a bare "token" or "secret" is hidden as text but makes no key screen (that
  rule is what kept dblp and CSRF fields out); an old or expired JWT and Slack tokens with short ids likewise.
- **Left out:** a key in no known format with no credential label and no "shown once" sentence still gets through as
  text, as before. Blurring screenshot regions (above).
- **Version impact:** patch.
