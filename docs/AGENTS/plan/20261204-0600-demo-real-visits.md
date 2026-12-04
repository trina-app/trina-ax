# Demo gate: count real visits, not bot GETs

- Date (UTC): 2026-12-04 06:00
- Branch: `fix/demo-real-visits`
- Status: in progress
- Where: demo-gate/ only (stats, the public listener, the start page's script, README, tests).
- Version impact: patch: the demo gate's statistics only; nothing a visitor sees changes, no app or server change.

## Goal

`landing` counts every GET of the start page. Cloudflare showed most of those are bots, crawlers and link previews that
never run JS (one week: about 250 GETs, 69 Turnstile widget loads, 23 solves, 19 starts), so the start rate looked far
worse than it is. The stats should show how many real browsers saw the page and the widget.

## Scope

In:

1. `landingBot`: a start-page GET whose User-Agent looks like a bot, crawler or link preview (a small fixed regex, and
   an empty User-Agent) counts here and not in `landing`.
2. `POST /__demo/seen` (form: `lang`, `what`): a same-origin beacon from the start page's own script. `what` is one of
   a fixed list: `pageShown` (the landing page rendered in a browser), `turnstileShown` (the widget rendered),
   `turnstileError` (the widget's error callback fired). Once per page load each (the script remembers), the same
   Origin and `sec-fetch-site` checks as start, a per-address rate limit (memory only, keyed hash, like the start
   limits), no cookie set, 204.
3. CSP: `connect-src 'self'` so the beacon may leave.
4. README stats table; unit tests (beacon script against the fake page, the endpoint and the counters in the gate tests).

Out: changing `busyShown` or other counters for bots; any visitor id.

## Steps

1. stats.ts keys; public.ts bot check, `/__demo/seen`, limiter; start-script.ts beacon; pages.ts CSP and data attributes.
2. Tests, README, `changes/demo-real-visits.md`.
3. Checks: typecheck, check:prepush, test:demo-gate.
