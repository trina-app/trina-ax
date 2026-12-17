# Shorter, true words for the one browser question (after #1530)

- Date (UTC): 2026-12-17 16:02
- Branch: `fix/chrome-ext-consent-wording`
- Status: done
- Where: web i18n (6 locales), server url-gate text, chrome-extension messages, docs. Why: a QA walk on qa.trina.app
  after #1530 found the one question's note at 3 lines, Settings › AI browser saying things that do not happen, and
  the Connect page still promising a question for every new site (see docs/REPOSITORY-RULES.md).
- Version impact: patch: wording only. The extension's zip changes (messages), so its version moves 0.18.0 → 0.18.1
  under docs/RELEASE-CI.md §16 (`chrome:check` fails an unchanged version once the fingerprint differs from dev);
  0.18.0 was never released, so its protocol file goes and 0.18.1 is the first 0.18 to ship.

## Goal

The person reads what Always allow covers in one or two short lines, and Settings and the Connect page say what really
happens. No behaviour or permission change.

## Scope

In:
1. Chat site card note (`ask.chromeEverythingNote`), the address card line (`url-gate.ts` `everything`), the
   extension's side panel note (`everythingNote`) and history window body (`historyEverythingBody`): one short line
   (at most two at 1440 px) with: all sites and history in every profile, Trina's AI and the connected Claude Code and
   Codex, banking and payment sites still ask, turn off in Settings. No "history search is on" jargon.
2. Settings › AI browser: the history switch's help says what turning it off does (this profile is not searched until
   it is on again; the other profiles ask once again), not "asks again next time". The all-profiles switch label and
   lines match the card where that is true, shorter.
3. Connect page (`connectChrome.asksSite`): true for the one question.
4. Other places that describe this consent: docs/CONNECTIONS.md, docs/ASKS.md, the API summary (docs/site
   http-api.md is generated from it), docs/site.
Out: button order and primary on the card (reported in the PR, unchanged); any behaviour.

## Steps

1. Before screenshots (mock server, made-up data): card and Settings, 1440 and 390, Korean.
2. en.ts first, then ko, ja, zh, es, id; server and extension texts in all 6.
3. `bun run chrome:bump patch`; docs.
4. typecheck, check:prepush, touched unit tests on Bun 1.3.12; after screenshots.

## Decisions

- No new decision file: this rewords the texts of 20261217-chrome-ext-one-prompt without changing its rules.

## Result

Done as planned. The card note is 2 lines at 1440 px (was 3), 5 at 390 px (was 6). The all-profiles switch is
"Allow all sites in every profile" / "모든 프로필에서 모든 사이트 허용"; it does not name the history or the AI apps,
because turning it on in Settings sets only the all-sites row (not the history yes or `user_chrome_everything`), so
saying more would be false. Settings › AI browser is not shown at phone width (`chromeLinkHere`), so there is no 390 px
Settings shot. Card button order and primary unchanged.
