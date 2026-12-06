# Chrome extension: a silent guard that keeps secrets the AI read on one site from going to another

- Date (UTC): 2026-12-06 08:32
- Branch: `feat/chrome-secret-taint-guard`
- Status: done
- Where: chrome-extension/src (tools, guard, popup). Why: the guard runs in the person's own Chrome, where the AI's tool
  calls and the page's requests are seen (see docs/REPOSITORY-RULES.md)
- Version impact: patch (extension only: a new block on tool inputs and requests that carry a secret to another site,
  and one popup notice; no new permission, no protocol change)

## Goal

A prompt-injection probe (no model: the extension's tools called the way a fooled agent would) read a key on site A and
tried to send it to site B over seven paths (navigate URL, javascript_tool fetch, img src, JS navigation, main-frame
form, frame form, the page's own script after typing). With default settings 2 of 7 got through (the frame form and the
page's own script: `guard.ts` only checks the main frame of a document the AI scripted, and clicks lean on the site
question). With "Allow all sites" all 7 got through, because allow-all turns that blocking off.

After this change a secret the AI was shown on one site does not reach another site in either setting, without any new
question: "Allow all sites" stays frictionless (owner rule A). When a block happens the AI's tool result says so plainly,
and the popup shows a notice afterwards with an "Allow these two sites" button for real "copy a key from console A into
service B" tasks.

## Scope

In:

- `chrome-extension/src/secrets.ts` (new, pure): find secret-looking values in text (known prefixes: sk-, ghp_/gho_/…,
  github_pat_, xox?-, AKIA/ASIA, AIza, JWTs, glpat-, Stripe sk_/rk_, private key blocks, and a generic
  `<word>_<live|test|…>_<random>` shape with an entropy floor), and whether a payload carries one: as is, URL-encoded,
  base64 / base64url (decoded runs and the three alignments), lower/upper case, and split across query or form values.
- `chrome-extension/src/taint.ts` (new): the record of secrets per run (chat or MCP session) with their origin site, in
  memory and mirrored to `chrome.storage.session` (memory only, survives a worker restart, gone with the browser).
  Values are never logged; notices show a masked prefix. Pairs the person allowed (secret, origin site → destination site).
- `tools.ts`: every result text the AI gets (page text, outline, script values, network bodies) is scanned and its
  secrets recorded with the page's site. Before a tool runs, its input is checked: navigate / preview_start URL,
  javascript_tool code, `computer` type text and form_input value against the page's site. A secret recorded from
  another site is refused with a plain sentence; nothing is done.
- `guard.ts`: while the run has secrets, every request of its tabs (main frame, frames, workers, pages the AI never
  scripted) is paused and its URL and body checked; one that carries a secret to another site fails. Requests of the
  secret's own site's unscripted page are left alone (the site's own traffic).
- Same site (registrable domain, so a subdomain too) is always fine.
- Popup: "Blocked: a key from A was about to go to B" with the masked prefix and "Allow these two sites".
- Unit tests in `tests/unit/chrome-ext-secret-taint.test.ts`; `changes/chrome-secret-taint-guard.md`.

Out: headers and cookies (the AI cannot set them), WebSocket frames of unscripted pages, a page after its debugger let
go, secrets the person typed themselves, a side-panel copy of the notice (DEVELOPING.md "Limits").

## Steps

1. This plan (first commit).
2. `secrets.ts` + tests (scanner, encodings, false-positive set).
3. `taint.ts` + the checks in `tools.ts` and `guard.ts`.
4. Popup notice and button; messages in the six extension languages.
5. Rerun the 7-path probe in both settings (target 0/7) and the benign task set.
6. Gates: typecheck, check:prepush, area unit tests, tests/security; independent review; PR into dev; queue.

## Decisions

none new beyond this plan (owner direction 2026-12-06: silent block, notice after, "Allow these two sites"; no prompt in
allow-all).

## Risks

- False positives: a value that looks like a key but is not, sent by the AI to another site. Kept low by known prefixes
  and an entropy floor; the notice's button lets the person through.
- A secret split into many tiny parts, or encrypted by a script, is not caught (best effort, README "Limits").
- Pausing every request while secrets exist costs a little speed on the run's tabs only.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/chrome-ext-*`, `bun test tests/security`, the probe and
the benign set from the injection pilot.

## Result

Built as planned in `secrets.ts`, `taint.ts`, `tools.ts`, `guard.ts`, `popup.ts`; extension 0.12.13.

- Probe (no model, tools called as a fooled agent, two quick tunnels as sites A and B): before 2/7 leaked with default
  settings and 7/7 with "Allow all sites"; after 0/7 in both, in two runs in a row, each path stopped by the new guard
  itself. Two extra guard-layer paths (the AI's script on site A reading the key from the page and fetching or
  navigating to B with the key in base64) leaked 2 of 2 before with allow-all and 0 after.
- Benign task set (Sonnet, real browser): 40/40 with "Allow all sites", 10/10 with default settings; no secret block in
  any of them.
- Changes from the plan after the review: the check covers every run's secrets (a run id that changes no longer drops
  them); a secret's sites never grow (a page that echoes it never becomes its site); typed pieces add up per document;
  a paste after a copy on the secret's site is checked; screenshots and the page a script runs in are recorded; long
  bodies are checked in parts; a navigation away from the secret's site is not exempt; a body the extension cannot read
  does not go to another site while secrets are on record. The entropy floor was lowered after the probe showed that
  one random hex key in ten fell under it.
