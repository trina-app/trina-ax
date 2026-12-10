# Browser key guard: hide spans, never whole public pages; a key screen only where a key is confirmed

- Date (UTC): 2026-11-29 09:17
- Branch: `fix/page-keys-class`
- Status: in progress
- Where: shared/src/page-keys.ts (the shape layer of the browser key guard), tests. Why: the 2026-11-29 benchmarks
  (Online-Mind2Web, 30 + 40 held-out tasks) still saw whole public pages withheld as "keys visible" (Cookpad search,
  StubHub home, dblp CVPR 2022 listing); #779 fixed only CSRF tokens in hidden fields (docs/REPOSITORY-RULES.md).
- Version impact: patch (fewer false key screens and a missed glued key found; no new feature, no API change)

## Goal

A public page is never withheld: its screenshot is taken and the AI is not told to stop. Only spans shaped like a
secret are hidden in text. Genuine key pages (cloud consoles, GitHub tokens, Slack app tokens, …) still are key screens:
screenshots and scripts refused, the AI hands over.

## Scope

In: page-keys.ts decides two things separately: (1) spans to hide (secret-shaped only), (2) a key screen only when a
key is confirmed on screen (a key format, a credential label with a generated value, a "shown only once" sentence with
a value next to it); paths of words, hidden form fields, documentation samples, old/unsigned JWTs, publishable keys,
docs Slack tokens, ids in sample responses confirm nothing. A regression corpus in tests/fixtures/page-keys: every
false positive seen + 30 random benchmark pages (pass unchanged), 26 docs pages (no key screen), 27 key pages with fake
values (caught, nothing leaks). FP/FN measured before and after, plus a held-out set.
Out: blurring screenshot regions (the server has no element boxes for a span; a screenshot is dropped only on a
confirmed key screen, as before). read_page / snapshot shapes (a parallel PR); the regexes accept `[ref=e3]` and
`type="hidden"` too. The stored-key redactor (unchanged).

## Steps

1. Collect: render the benchmark URLs (and a held-out set) in Chromium with desktop page-script.js; save outline,
   get_page_text, interactive reads. Render 27 key screens from HTML copies with fake values.
2. Measure pre-#779, dev and the new scanner: key screens on public/docs pages (FP), missed or leaking key pages (FN).
3. Redesign page-keys.ts (confirms, sample, hidden fields keep their value, glued keys in get_page_text).
4. Tests: tests/unit/page-keys-corpus.test.ts over the corpus, class tests in tests/unit/page-keys.test.ts.
5. Decision file, changes note, independent security review, one PR into dev, queue.

## Decisions

docs/decisions/20261129-page-keys-class.md (narrows docs/decisions/20261124-browser-key-guard.md "a key screen").

## Risks

Security: a looser key screen could let a key page's screenshot through. Held by: the corpus of 27 key pages, the
stored-key redactor (unchanged), the AI's own stop rule (unchanged), text spans still hidden on every page.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/page-keys*.test.ts, b-browser-key-guard, i18n-languages.

## Result

