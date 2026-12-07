# Address card: no card for a connected service's own result links, shorter card words

- Date (UTC): 2026-12-07 10:19
- Branch: `fix/url-gate-connector-links`
- Status: done
- Where: server/src/tools/url-gate.ts (the address gate), server/src/tools/index.ts (web_fetch). Why: the gate owns
  where an address came from (docs/REPOSITORY-RULES.md: tools/ is the AI's tool surface)
- Version impact: patch, a fix to when an existing card shows and its wording; no new setting or API

## Goal

Seen 2026-12-03: a connected service (Higgsfield) answered with its result image's address, the AI opened it, and the
person got the address card "내부 네트워크의 기기(공유기, 프린터 등)로 가는 주소가 아닌지 확인해 주세요". The owner:
don't ask about the result addresses of a service the person already connected, and make the card shorter.

Why it asked: addresses a connection returned (chat_connection_urls) count as known only for save_url
(`connection: true`), never for web_fetch or the browser tools, and never while the server's exit address is unknown
(the noEgress branch opens only typed or allowed addresses).

## Scope

In:
- url-gate originOf reads the chat's connection addresses for every caller (web_fetch, save_url, the browser tools),
  as before only while the person can still use the connection, an echo always asks, and within the link budget.
- While the exit address is unknown, a connection's address opens without the card too when it has a site name, is not
  a local name (staticPrivateHost: localhost, a one-word name, .local / .lan …), has no user name, is not an echo and
  fits the budget; in a turn the person watches or their own scheduled run. An IP literal, a local name, a page's or a
  search result's link, or an address the AI made up still shows the card. Private addresses stay refused on every hop
  after the lookup (web-fetch.ts), as for typed ones.
- Shorter card questions (unseen, noEgress, longQuery, budget, echo, echoWeb, redirectEcho): one short line saying what
  the AI opens and what to check, then the address; same buttons. All six languages.
Out: the long-query card (③) stays for every address; the "Always allow this site" and "Allow all websites" lines.

## Steps

1. url-gate.ts: connection addresses for all callers; the noEgress branch opens a known connection address as above;
   header comment ①c updated.
2. TEXT: the shorter questions; tests that quote the old words updated.
3. Unit tests: a connection's result address opens with no card through web_fetch, with the exit address known and
   unknown; an internal address (an IP literal, a local name) and an address that did not come from a connection still
   ask while it is unknown; an echo still asks.
4. Decision file, changes/url-gate-connector-links.md.
5. After the security review: a redirect of such an address off its site, to an IP literal or a local name goes through the
   gate again (connectionHops).
6. Walk it in the local dev app with the test team: a connector answer with an address opens with no card; an internal
   address still shows the card. Screenshots.

## Risks

- Hairpin: while the exit address is unknown, a public name that leads back to this server's own address could come
  from a connection's answer (e.g. a mail's link read through a mail connector). Accepted by the owner's direction for
  connected services; the budget bounds how many, an echo asks, and private addresses stay refused after the lookup.
