# Sign-in and identity-check screens: UI review and fixes

- Date (UTC): 2026-12-15 13:07
- Branch: `fix/signin-ui-review`
- Status: done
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

Findings (before/after shots in the PR):

1. Step-up "Confirm with Google" was the orange main button with no G: now Google's own button (GoogleButton), and the
   Google rows of the step-up show the G. Fixed.
2. The Google button was 40 px among 36 px fields and buttons: now 36 px (44 px on a phone), Google's colours and mark
   kept. Fixed.
3. The password-again step (ReauthInput) was a bare field without the eye button of the sign-in page: it is the shared
   PasswordField now (`components/PasswordField.tsx`). Fixed.
4. A browser-filled field showed the browser's pale box (light text on it in dark mode): the field keeps its own
   colours. Fixed (index.css).
5. A busy main button faded to half opacity, a muddy brown in dark mode (the owner's screenshot): it keeps its colour,
   with the wait cursor. Fixed (ui.tsx buttonClass).
6. Desktop first run: "Continue with Google" was a plain text button with a thick focus ring the app put there itself,
   tight under the title: Google's button with the G, no ring when the app focuses it, 16 px under the title. Fixed.
7. Desktop cards broke Korean inside words ("알 / 면"): keep-all. Fixed.
8. Stacked dialogs (step-up over Settings) dim the dialog below with a second scrim: fine, left.
9. The passkey step's two lines of text and the OS "no passkey" sheet: the passkey flow is another agent's work, left.
