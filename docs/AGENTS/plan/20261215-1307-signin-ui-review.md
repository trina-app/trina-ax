# Sign-in and identity-check screens: UI review and fixes

- Date (UTC): 2026-12-15 13:07
- Branch: `fix/signin-ui-review`
- Status: in progress
- Where: web (shared field and button styles, sign-in pages, the step-up and its password step), desktop (first-run
  screens). Why: the owner, after using the desktop app 0.53.1 on the QA team: "UI 너무 이상해 ;;", "구글 버튼도
  이상하고, 비번 치는 칸도 너무 이상하잖아 UI 검수도 해" (see docs/REPOSITORY-RULES.md)
- Version impact: patch, the look of existing screens; no flow, protocol or data change

## Goal

Every screen a person meets when signing in or confirming who they are looks like one calm product: one Google button
that follows Google's branding rules, one password field (height, edge, focus ring, eye button, dark-mode autofill)
that lines up with the other fields, consistent buttons and spacing, short text.

## Scope

In (review; fix what looks off, in shared components first):
- The team sign-in page (`web/src/pages/Auth.tsx`): password field, the Google button, errors; setup, invite, team link,
  password change.
- The desktop app's first screens (`desktop/src/ui/welcome.ts`, `create.ts`, `ui.css`): invite link / team address box,
  the create flow's sign-in.
- The step-up "본인 확인" (`web/src/components/stepup/`) and its password step (`ReauthDialog`, `ReauthInput` in
  `web/src/pages/admin/common.tsx`): only visual parts; the passkey logic (Passkey.tsx flow) is another agent's work and
  is not changed.
- Settings › 보안·기기: add a passkey, the authenticator app, the phone (SMS) step after PR #1513.

Out: flows, wording meaning, test ids, permissions, the passkey logic.

## Steps

1. Plan (this commit).
2. Before screenshots: mock server + Chromium, 1440 and 390, light and dark, ko and en; the desktop welcome page with a
   stub bridge. Findings list.
3. Fixes in shared primitives (`ui.tsx` inputCls/Field/Button, `GoogleButton.tsx`, `index.css`, desktop `ui.css`).
4. After screenshots, the same matrix.
5. typecheck, check:i18n, unit + e2e for the touched areas, check:prepush. changes/ fragment. PR into dev with shots.

## Decisions

- Google's button is Google's own "Sign in with Google" button everywhere Google is the way in or the check (web and
  desktop): standard colour G, white / #131314 surfaces, the app's radius and height.
- One field look for every text and password field: `inputCls` and the Field primitive; no field styles of its own.

## Risks

- Visual-only changes can shift e2e checks of layout (phone targets, a11y contrast): run them.
- The other agent's passkey PR touches `web/src/components/stepup/`: keep the diff there small.

## Tests

- `bun run typecheck`, `bun run check:i18n`, unit tests of web, e2e: auth, google-login, google-signin-words,
  two-step-*, phone-targets, a11y. `bun run check:prepush`.

## Result

(filled in at the end)
