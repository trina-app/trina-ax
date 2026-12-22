# Free teams get "Talk to us" instead of "Choose a plan"

- Date (UTC): 2026-12-22 00:12
- Branch: `feat/contact-led-checkout`
- Status: done
- Where: web, server, desktop, shared. Why: the hosted service moves to sales-led paid plans (owner decision
  2026-12-22); the app must stop sending a non-paying team to the console's checkout (see docs/REPOSITORY-RULES.md)
- Version impact: minor (user-visible: Free teams see "Talk to us" instead of "Choose a plan")

## Goal

Paid plans now start with a conversation, not a self-serve checkout. A Free team that reaches a limit, or opens its
plan card, is offered "Talk to us", which opens the website's contact page in the person's language. Teams that pay keep
"Manage plan" to the console, unchanged. Self-hosted servers have no plan file and see no plan links, as today.

## Scope

In:
- One helper in `shared/src/contact-page.ts`: the contact page for a language (`/contact` for English, `/<lang>/contact`
  for the other five), and a test for "is this the contact page".
- Server: one decision next to `planManageUrl()` (`server/src/system/limits.ts`): the plan page an over-the-limit message
  names is the contact page for the Free plan (`plan: "free"`), the console for any other plan. Every refusal that sends
  `manageUrl` (seats, guests, storage, disk, concurrency) goes through it; the seat message's appended link too.
- Web: Admin › System plan card ("Choose a plan" → "Talk to us" for the Free plan, owner only as before), the
  storage-full link and toast, the guest-limit "See plans" link: a contact URL is labelled "Talk to us" and opened in the
  UI language.
- Desktop create flow: "See plans" after the free team was used → "Talk to us", the contact page in the app language.
  The Mac App Store build keeps no link.
- The AI's docs line: paid plans → the contact page.

Out: relay suspended pages, mobile "ask your team lead", demo end "See plans", room-app payment previews, AI provider
spend texts. Store builds keep hiding purchase links (the contact link too). The control plane's checkout switch is
another repo.

## Steps

1. Shared helper + unit test.
2. Server `planLink()` used by every `manageUrl`; seat message.
3. Web components and the five translations.
4. Desktop create links and strings.
5. Docs line; tests; `changes/contact-led-upgrade.md`.

## Decisions

None new (the owner's decision is recorded with the control plane change). The Free plan id `free`
(docs/decisions/20261126-desktop-create-team.md) is the only plan treated as not paying.

## Risks

No migration. Store builds must keep hiding the link (`noPurchaseLinks`, `storeSafeError`). Six languages in web,
desktop and server tables.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit g-limits, g-storage, a-guests-*, e-desktop-common,
e-desktop-create-team, docs-help, and the web unit tests for these components.

## Result

Built as planned. `shared/src/contact-page.ts` (`contactPageUrl`, `isContactPageUrl`); `server/src/system/limits.ts`
`planLink()` / `planManageUrl()`; the web's `lib/planLink.ts` labels a contact page "Talk to us" (new key
`plan.talkToUs`; `plan.choose` removed, unused); desktop `createLinks().contact` and `notice.plans` "Talk to us". The
docs index keeps its `pricing` field (older servers read it) but the AI line names the contact page. Only `free` counts
as not paying; a `trial` plan id (if a control plane writes one) keeps the console link.
