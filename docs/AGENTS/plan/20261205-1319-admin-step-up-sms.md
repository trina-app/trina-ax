# Admin step-up, phase 1b: a text message (SMS) code as a second factor

- Date (UTC): 2026-12-05 13:19
- Branch: `plan/admin-step-up-sms` (the build goes on `feat/admin-step-up-sms`)
- Base: `origin/fix/admin-step-up-mfa` (PR #1094, phase 1, still in the dev merge queue when this was written). Rebase
  on `dev` once #1094 is merged.
- Status: draft
- Where:
  - this repo: `server/src/auth` (SMS method, codes, limits), `shared/src/api/auth.ts`, `shared/src/cloud-protocol/sms.ts`
    (MIT, new), `web/src/components/stepup`, `web/src/components/settings/TwoStepSignIn.tsx`, six languages;
  - trina-cloud (control plane, CP): a new `src/sms/` module, one migration, two webhooks, ops alerts.

  Why: the step-up and the methods page live here; provider keys may live only on the CP (see docs/REPOSITORY-RULES.md).
- Version impact: **minor, 0.40.0**. Reason: a new, visible method on the step-up screen and the methods page is a
  backward-compatible new feature (docs/RELEASE-CI.md "Version numbers": MINOR). A patch (0.39.x) is not allowed for a
  new feature. If the owner wants it inside the 0.39 line, the only rule-conforming way is to land it before 0.39.0 is
  tagged.
- Builds on: [the phase 1 plan](20261205-0035-admin-step-up-mfa.md) ("Factors (b)", "Review 2" item 11, "Phase 1b"),
  decision `docs/decisions/20261205-admin-step-up-mfa.md`, `docs/CASA-ADMIN-MFA.md`. Where this plan differs from
  the phase 1 sketch, this plan wins.

## Goal

Owners and admins on **hosted** servers may add "Text message" as a step-up method next to Google 2-Step and the
authenticator app. It helps people without an authenticator app or a Google account. Members see nothing new.
Self-hosted servers get nothing from Trina: no SMS method, no CP calls (owner).

## Scope

In:
- the SMS method on hosted servers: enrol, verify, step-up, resend, "Didn't get it?", remove, change number;
- CP: send through AWS End User Messaging SMS, Plivo as fallback, record every send, delivery events, fraud limits,
  ops alerts, kill switch;
- privacy items and a policy draft (below) for the owner to approve before go-live;
- the CASA evidence for SMS.

Out: voice calls, WhatsApp/Kakao, SMS for self-hosted servers, SMS for members, sign-in (not step-up) codes, a phone
app approval flow (phase 1 "Later").

## How it fits phase 1

- `StepUpMethod` gains `'sms'`. `methodsOf()` returns `{ totp, google, sms }`; `hasStepUpMethod` counts `sms`.
- A passing SMS code does what an authenticator code does: `sessions.mfa_at`, trusted device (sliding 30 days), audit
  `auth.mfa_verified` with `method: 'sms'`. Wrong SMS codes use the same counters and locks (per sign-in 10, per person
  10 in 15 minutes, `STEP_UP_LOCK_MS`).
- Adding, changing or removing the number needs a step-up with a method the person already has (Review 2 item 3).
  First method ever: the same trust-on-first-use rule as the authenticator (password or Google, owners told).
- Trusted-device binding (`bound`) gains the SMS method id: changing or removing the number ends the devices it
  trusted, like removing the authenticator.
- Recovery codes are made at the first method, SMS included (exists).
- Shown only when `isHosted(cfg)` and the CP says SMS is on (below). Elsewhere the API answers `404 sms_unavailable`
  and the UI never shows the row.

## Team server ↔ CP

Channel: the Drive broker's signed call, reused as `problem-report.ts` does (`driveBrokerAuthorization`, Ed25519 over
method, path, ts, nonce and body hash; ±60 s; a nonce once). The path is in the signed string, so no other broker
signature verifies here. The CP accepts **only a served hosted team's primary tenant key** (`teamOfKey`); a registered
or unknown key gets `403 not_hosted`. Nothing in the body names the team.

`shared/src/cloud-protocol/sms.ts` (MIT, vendored into trina-cloud):

| Call | Body | Answer |
|---|---|---|
| `POST /api/sms/v1/send` | `{ v: 1, id, to, code, locale, purpose: 'enrol' \| 'step_up' }`; `id` = UUID from the team server (idempotency key), `to` E.164, `code` 6 digits | `{ ok: true, id }` or an error below |
| `POST /api/sms/v1/status` | `{ v: 1, ids: string[] }` (≤ 10) | `{ items: [{ id, status, fallback }] }`, `status` = `queued \| sent \| delivered \| failed \| unknown` |
| `GET /api/sms/v1/available` | (signed, empty body) | `{ on: boolean, countries: string[] }` (cached by the team server for 1 hour) |

Errors (`{ error: { code } }`): `invalid_request` 400, `unauthorized` 401, `not_hosted` 403, `refused_number` 422
(country not allowed, premium/VoIP/unsupported type, blocked), `rate_limited` 429 (with `retryAfterSec`),
`sms_off` 503 (kill switch), `provider_error` 502. A 404 means an older CP: SMS is unavailable.

- The **team server makes the code** (`crypto.randomInt`, 6 digits, 10 minutes, single use, hashed) and the CP only
  delivers it. The CP never stores or logs the code; it renders a fixed text per locale:
  `[Trina AX] Your code is 123456. It expires in 10 minutes. Don't share it.` (Korean: `[Trina AX] 인증번호 123456 (10분간
  유효). 타인에게 알려주지 마세요.`). Carriers prefix `[국제발신]` in Korea (owner: OK).
- **Status:** the team server asks the CP while the person's step-up screen asks it (web polls the team server every
  5 s for up to 3 minutes; the team server calls the CP at most once per 5 s per send). The CP never calls the team
  server (they sit behind the relay).

## CP side (trina-cloud `src/sms/`)

- `send.ts`: verify the call, the limits (below), the number check, then `SendTextMessage` of AWS End User Messaging
  SMS (`pinpoint-sms-voice-v2`, signed with the existing `src/aws/sigv4.ts`, no SDK): `MessageType: TRANSACTIONAL`,
  `ConfigurationSetName`, `TimeToLive: 600`, the protect configuration, `MaxPrice` per country. An AWS throttle or 5xx
  at send time goes straight to Plivo (`POST /v1/Account/{id}/Message/`).
- `events.ts`: `POST /api/webhooks/sms-aws` takes the configuration set's event destination through SNS, verified
  exactly like `src/mail/sns.ts` (topic allowlist, SignatureVersion 2 only, `webhook_inbox` dedupe, provider `sms`).
  `POST /api/webhooks/sms-plivo` takes Plivo's status callback, verified with `X-Plivo-Signature-V3`.
- Status mapping (event names checked against AWS docs at build time):
  - `TEXT_DELIVERED` → delivered; `TEXT_SUCCESSFUL` → sent (handed to the carrier);
  - `TEXT_CARRIER_UNREACHABLE`, `TEXT_UNREACHABLE`, `TEXT_BLOCKED`, `TEXT_CARRIER_BLOCKED`, `TEXT_TTL_EXPIRED`,
    `TEXT_SPAM` → failed and **eligible for fallback**;
  - `TEXT_INVALID`, `TEXT_PROTECT_BLOCKED`, `TEXT_INVALID_MESSAGE` → failed, **no** fallback (Plivo would fail too, or
    we blocked it ourselves);
  - no final event 5 minutes after the send → **unknown**, never failed (Korean carriers may return no receipt).
- **Auto resend once via Plivo** on a fallback-eligible failure, only if the code has ≥ 2 minutes left. Same text,
  same code; counted in every cap; `fallback: true` on the status. Never a second fallback.
- **Number at rest on the CP:** `to_enc` (envelope-sealed) only until the send is final or 15 minutes have passed
  (the fallback needs it), then NULL. For caps the CP keeps `number_hash` = HMAC-SHA256 with a CP secret, 90 days.
- `ops.ts`: ops console page (sends per country, status shares, cost, blocks) and "send a test SMS" for the
  pre-go-live carrier test.
- Kill switch `CP_SMS=on|off` (off: `sms_off` 503, the available call says `on: false`). `CP_SMS_COUNTRIES` (allowlist),
  `CP_SMS_GLOBAL_DAY` (global cap).

## Data model

Team server, migration **`141_a_step_up_sms.sql`** (component A; `140_a` is phase 1's; dev's highest is `139_a` and
the highest overall is `704_g`. Re-check with `MIGRATIONS_BASE=origin/dev bun run check:migrations` before the PR).
Additive only:

```sql
-- one number per person; phone_enc sealed with the server vault like the TOTP secret (rekeyMfa covers it)
CREATE TABLE mfa_sms (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,              -- method id, part of the trusted-device binding
  phone_enc BLOB NOT NULL,
  last4 TEXT NOT NULL,
  country TEXT NOT NULL,         -- ISO 3166 alpha-2
  consent_at TEXT NOT NULL,      -- the consent line was shown and ticked
  verified_at TEXT,              -- NULL while enrolling; unverified rows go after 15 minutes (sweeper)
  created_at TEXT NOT NULL
);
-- one row per send; the code hash dies with use or expiry, the row after 30 days
CREATE TABLE mfa_sms_codes (
  id TEXT PRIMARY KEY,           -- also the CP send id
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  purpose TEXT NOT NULL,         -- enrol | step_up
  code_hash TEXT,                -- NULL once used or expired
  expires_at TEXT NOT NULL,
  used_at TEXT,
  status TEXT NOT NULL,          -- queued | sent | delivered | failed | unknown | refused
  fallback INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX mfa_sms_codes_user ON mfa_sms_codes(user_id, created_at);
```

- A new send to the same person invalidates their earlier live codes (only the newest counts).
- Removing the method deletes the `mfa_sms` row and the person's `mfa_sms_codes`. Account deletion cascades.

CP, migration **`124_sms.sql`** (trina-cloud `src/db/migrations`, highest on dev `123`): `sms_sends` (id, team_id,
key_id, purpose, country, number_hash, to_enc, provider, provider_message_id, status, fallback_of, price_usd,
created_at, final_at), `sms_blocks` (number_hash or team_id, reason, at). Metadata 90 days (`retention.ts`).

## Team server API (`shared/src/api/auth.ts`)

- `POST /api/me/mfa/sms/enrol` `{ phone, consent: true }`: step-up rules as `startMfaEnrolment`; sends an `enrol` code.
- `POST /api/me/mfa/sms/enrol/confirm` `{ code }`: verifies the number; this sign-in stepped up, device trusted,
  recovery codes if none; owners told; audit `auth.mfa_enrolled { method: 'sms', country }` (never the number).
- `POST /api/me/mfa/sms/send`: a `step_up` code to the enrolled number → `{ id, last4, resendAfterSec }`.
- `GET /api/me/mfa/sms/send/:id` → `{ status, fallback }`.
- `POST /api/me/mfa/verify` accepts an SMS code (`checkCode` returns `'sms'` for the person's newest live code).
- `DELETE /api/me/mfa/sms`: in a stepped-up sign-in; refused when it is the last method and Google is not linked.
- `Me.session.stepUp` gains `sms: { last4 } | null` and `smsAvailable: boolean`.

## UI flows (six languages, plain words)

- **Settings › Two-step verification** (Google-style list): Google 2-Step · **Text message "•••• 1234"** (Change,
  Remove) · Authenticator app · Recovery codes · Trusted devices. Hosted only. Under the SMS row, one muted line:
  "Text messages can be intercepted. An authenticator app or Google 2-Step Verification is safer."
- **Enrol** (dialog after the step-up, or in the first-time setup as the third choice, after Google and the
  authenticator): country picker (allowlist, default from locale) + number → consent line, a required tick:
  "We use this number only to send your two-step verification codes. It's deleted when you remove this method." with
  a link to the privacy policy → "Send code" → 6 boxes (the existing `MfaCodeForm`) → done (recovery codes if first).
  A refused number says why in words: "We can't send texts to this number. Use another number or method."
- **Step-up**: when SMS is last-used: "We'll text a code to •••• 1234" + **Send code** (never sent on its own, so
  opening Admin costs nothing until asked). Then the code field, and the send's state in one line
  ("Sending…", "Sent", "Delivered"). The other ways stay under "Try another way".
- **Resend / fallback**: after 30 s a "Didn't get it?" link opens: **Resend** (greyed with a countdown until the cap
  allows), **Confirm with Google** (if linked), **Authenticator app**, **Use a recovery code**. On a definite failure:
  "The text message couldn't be delivered." with the same options; when the CP's Plivo resend is under way: "We're
  trying again another way." Limits reached: "Too many codes. Try again at 14:05, or use another way."
- **SMS paused** (CP off, or 404): enrolled people see "Text messages are paused right now. Use another way." and the
  methods page shows the row as paused; nobody is locked out (recovery codes exist, owner `mfa-reset` exists).

## Fraud limits (SMS pumping)

| Where | Limit |
|---|---|
| Team server, per person | 1 send a minute, 5 an hour, 10 a day |
| Team server, per number | 10 a day (enrol of a number already used by another person in the team: refused) |
| CP, per team | 50 a day; trial teams 10 a day |
| CP, per number (hash, across teams) | 10 a day |
| CP, per country | an hourly cap per allowed country (start: KR 100, others 20) |
| CP, global | `CP_SMS_GLOBAL_DAY` (start 300 a day) → past it `sms_off` and a critical alert |
| CP, per key burst | 10 a minute |

- Country allowlist only (`CP_SMS_COUNTRIES`); everything else `refused_number`.
- Number type check on the CP with `libphonenumber-js` (MIT, "max" metadata): only `MOBILE` / `FIXED_LINE_OR_MOBILE`;
  premium, shared-cost, toll-free, VoIP, personal and UAN types refused. Plus a fixed blocklist of premium prefixes.
- AWS SMS Protect: a protect configuration on the configuration set with country rules = allowlist only, and AIT
  (artificially inflated traffic) filtering in "filter" mode if its price is acceptable (owner decision 3).
- AWS account monthly spend limit and a Plivo balance cap (no auto-recharge) bound the worst case.

## Delivery tracking and ops alerts

- Every send is a row on both sides (above). The team server's row drives the screen; the CP's drives ops.
- CP task every 10 minutes, per country over the last 50 sends or the last hour (at least 10 sends): failed ≥ 20% or
  unknown ≥ 50% → warning through the existing `Alerter` (Telegram, kept in `ops_alerts`), dedupe `sms-country:<cc>`;
  Plivo share ≥ 30% → warning; global cap hit → critical; daily cost over the budget → warning.
- Logs: send id, team id, country, provider, status, price. Never the number, never the code.

## AWS and Plivo setup (owner/ops steps, need the spend OK; NOT done by this work)

1. AWS End User Messaging SMS in the CP's region (`ap-northeast-2`, same as SES): request production access (leave
   the sandbox) with the use case "one-time codes for administrators", the sample text and opt-in description.
2. Raise the account monthly SMS spend limit from the default to the agreed budget (proposal: USD 100).
3. Origination per allowed country: KR needs none (international route, `[국제발신]`); US/CA would need a toll-free
   number plus its registration (weeks); other countries per AWS's country table. Start with KR only unless decided.
4. Configuration set `trina-sms-otp` → event destination SNS topic (attribute `SignatureVersion=2`) → HTTPS
   subscription to `https://<cp>/api/webhooks/sms-aws`; all `TEXT_*` events.
5. Protect configuration: country rules (allowlist), AIT filter decision; attach to the configuration set.
6. IAM: a user or role for the CP allowed only `sms-voice:SendTextMessage` on that configuration set (and the pool if
   one is made); keys into SOPS → `LoadCredential=` (as `docs/oauth-login.md`).
7. Plivo: account + KYC, credit (no auto-recharge), geo permissions = allowlist, status callback URL, auth id/token
   into SOPS → `LoadCredential=`.
8. A CloudWatch billing alarm on the SMS spend.
9. Test phones on SKT, KT and LG U+ (plus an MVNO if at hand) for the carrier test.
10. Publish the approved privacy-policy section (website repo) before `CP_SMS=on`.

## Privacy (PIPA)

- Collected only from owners/admins who choose SMS; verified by code; used only for step-up codes (purpose limit,
  stated in the consent line); shown only to the person, as the last 4 digits; never to owners, ops or logs.
- Team server: sealed at rest; deleted when the method is removed, the person is deleted or leaves the team.
- CP: the number only until the send is final (≤ 15 minutes), then a keyed hash for 90 days for fraud limits.
- Processors with overseas transfer (PIPA Art. 28-8): Amazon Web Services, Inc. (USA; message sent from AWS Seoul
  region) and Plivo Inc. (USA). Both listed in the policy.
- A request to delete: removing the method in Settings deletes it at once; ops can delete the CP hash on request.

### Privacy-policy draft (owner to approve before go-live)

**Korean:**

> **휴대전화번호(2단계 인증 문자)**
> - 수집 항목: 휴대전화번호 (관리자가 2단계 인증 방법으로 '문자 메시지'를 직접 선택한 경우에만)
> - 수집·이용 목적: 관리자 화면을 열 때 본인 확인용 인증번호 발송. 다른 목적(광고, 마케팅 등)으로 이용하지 않습니다.
> - 보유 기간: 이용자가 이 인증 방법을 삭제하거나 계정이 삭제될 때까지. 발송 기록(번호를 복원할 수 없는 암호화 값)은
>   부정 발송 방지를 위해 90일 보관 후 파기합니다.
> - 동의 거부 권리: 동의하지 않으셔도 인증 앱 또는 Google 2단계 인증으로 같은 기능을 이용할 수 있습니다.
> - 처리 위탁 및 국외 이전: 문자 발송을 위해 아래 업체에 휴대전화번호와 인증 문자 내용을 발송 시점에 전송합니다.
>
> | 이전받는 자 | 국가 | 항목 | 목적 | 보유 기간 |
> |---|---|---|---|---|
> | Amazon Web Services, Inc. | 미국(서울 리전에서 발송) | 휴대전화번호, 문자 내용 | 인증 문자 발송 | 각 사 정책에 따른 발송 기록 보관 기간 |
> | Plivo Inc. (예비 발송 경로) | 미국 | 휴대전화번호, 문자 내용 | 1차 발송 실패 시 재발송 | 각 사 정책에 따른 발송 기록 보관 기간 |
>
> 이전 방법: 발송 시 암호화된 네트워크(HTTPS)로 전송. 국외 이전을 원하지 않으시면 문자 메시지 방법을 쓰지 않으시면 됩니다.

**English:**

> **Mobile phone number (two-step verification by text message)**
> - What: your mobile number, only if you, as an owner or admin, choose "Text message" as a two-step verification
>   method.
> - Why: to text you a one-time code when you open the admin pages. We never use it for anything else, including
>   marketing.
> - How long: until you remove this method or your account is deleted. A send record holding only a one-way keyed
>   hash of the number is kept for 90 days to stop SMS fraud, then deleted.
> - Your choice: you can use an authenticator app or Google 2-Step Verification instead.
> - Who processes it: to deliver the text, the number and the message are sent, at the time of sending and over
>   encrypted connections, to Amazon Web Services, Inc. (USA; sent from its Seoul region) and, only if that delivery
>   fails, Plivo Inc. (USA). They keep delivery records under their own retention policies.

(Retention of AWS/Plivo delivery logs to be confirmed from their DPAs before publishing; owner decision 5.)

## CASA notes

- NIST SP 800-63B classes SMS (PSTN out-of-band) as a **restricted** authenticator: allowed if the verifier offers a
  non-restricted alternative, tells people the risk, and has a plan to move on. We meet all three: the authenticator
  app and Google 2-Step are always offered, and offered first; the notice is on the methods page and enrolment; SMS
  is opt-in, never default, and can be switched off fleet-wide (`CP_SMS=off`) with no lockout.
- CASA is built on OWASP ASVS 4.0.3. V2.7 (out-of-band verifiers): 2.7.1 SMS not offered by default, stronger
  alternatives first ✔; 2.7.2 expires in 10 minutes ✔; 2.7.3 single use, for this sign-in ✔ (bound to `session_id`);
  2.7.4 secure channel team server → CP → provider (TLS, signed calls) ✔; 2.7.5 stored hashed ✔; 2.7.6 ≥ 20 bits from a
  CSPRNG (`crypto.randomInt`, 6 digits ≈ 19.9 bits; the per-sign-in and per-person locks bound guessing, noted in the
  reply). 3.3.1 is about requiring a second factor for admin interfaces, which phase 1 already meets; SMS only widens
  the choice.
- Evidence to add to `docs/CASA-ADMIN-MFA.md`: the notice screenshot, the CP config showing provider keys only on the
  CP, the signed-call test, the carrier test result, the limit tests.

## Cost estimate (to confirm on AWS's and Plivo's price pages at setup)

- Per message, roughly: KR USD 0.02–0.04 on AWS (Plivo similar or higher); US ~0.01 plus carrier fees and a toll-free
  number (~USD 2/month); JP/ID several cents.
- Expected use is small: trusted devices last 30 days of idle, so an SMS admin needs a code per new device or after a
  month away. 50 hosted teams × 2 admins × 3 codes/month ≈ 300 texts ≈ **USD 10–15/month**, plus the carrier test.
- Worst case is capped by the global cap (300/day) and the AWS spend limit (proposed USD 100/month). SMS Protect AIT
  filtering, if turned on, adds a small per-message fee.

## Steps

1. Protocol: `shared/src/cloud-protocol/sms.ts` (types, paths, errors, signing-string prefix, parser, vectors).
2. CP (trina-cloud PR): migration `124_sms`, `src/sms/` send + limits + number check, AWS and Plivo clients, the two
   webhooks, status call, the 10-minute alert task, ops page with the test send, retention, `CP_SMS` off by default.
3. Team server: migration `141_a`, `auth/sms.ts` (codes, limits, CP client, availability cache), `methodsOf`/
   `checkCode`/binding changes, the API above, sweeper for unverified numbers and old rows, audit rows.
4. Web: methods page row, enrol dialog, step-up SMS view with state line, "Didn't get it?", paused state, setup
   choice; six languages.
5. Docs: decision `docs/decisions/<date>-admin-step-up-sms.md` (provider, CP-only keys, no SMS for self-hosted,
   restricted-authenticator rationale), `changes/admin-step-up-sms.md`, http-api reference, `docs/CASA-ADMIN-MFA.md`,
   the privacy draft handed to the owner.
6. Ops steps (owner) → carrier test → go-live (below).

## Tests

- `bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, `bun run docs:api`,
  `MIGRATIONS_BASE=origin/dev bun run check:migrations`.
- Protocol vectors: signing string, parser (strict keys), the path in the signature.
- Team server unit: code 6 digits from `randomInt`, 10-minute expiry, single use, newest-only, bound to the sign-in;
  each team-server limit; wrong SMS codes share the locks; enrol needs a step-up when a method exists; TOFU path tells
  the owners; remove refused as last method without Google; removing/changing the number ends its trusted devices
  and deletes rows; self-hosted (`isHosted` false) → 404 and no CP call; CP 404/503 → paused state; no number or code
  in logs or audit (planted-number test like `problem-reports.test.ts`).
- CP unit: only hosted tenant keys; replay and skew refused; allowlist and type check; every CP cap; AWS event mapping
  incl. unknown after 5 minutes; Plivo fallback once, only for eligible failures and ≥ 2 minutes left; `to_enc`
  nulled; SNS signature v2 only; Plivo signature; alert thresholds; kill switch.
- `tests/security`: no SMS route on a self-hosted server; an SMS code never steps up another sign-in; the number is
  never in a response except `last4`.
- Web unit and e2e (mock CP): enrol, step-up by SMS, 30 s "Didn't get it?", resend countdown, failure message,
  fallback line, paused state, phone width.

## QA plan (qa.trina.app, test data; real SMS only to our own test phones)

- Every role × 1440/390 × light/dark, desktop app and phone app WebView: enrol, step-up, resend, failure (forced via
  the mock/ops), paused, remove, change number, the first-time setup choice.
- Carrier test before go-live: from the ops "send a test SMS", 5 sends each to SKT, KT and LG U+ phones (and one per
  other allowed country): time to arrive, `[국제발신]` shown, receipts or unknown, the Plivo path forced once. Result
  goes to `docs/CASA-ADMIN-MFA.md` and the ops notes.
- Screen basics: language mix, plain words, notices match what happens, no endless spinners.

## Rollout and rollback

1. CP deploy with `CP_SMS=off` (no visible change). 2. Ops steps 1–10. 3. Carrier test. 4. `CP_SMS=on` with
   `CP_SMS_COUNTRIES=KR` (more countries one by one after their own test). 5. Team server 0.40.0 → qa.trina.app →
   hosted servers with the normal rollout.
- **Rollback, fast:** `CP_SMS=off`. Team servers show "paused"; SMS-only admins use recovery codes, Google, or add an
  authenticator; owner `mfa-reset` stays the last resort. No deploy needed.
- **Rollback, server 0.40.0 → 0.39.x:** the SMS tables are ignored. An admin whose only method was SMS has "no method"
  under 0.39.x and meets the first-time setup (trust on first use, owners told). Written in the release notes.
- **CP rollback:** the route disappears (404); team servers treat it as unavailable.

## Decisions

- New: `docs/decisions/<date>-admin-step-up-sms.md` (step 5). Changes the phase 1 sketch: CP caps per team 50/day
  (was 100), status by polling, Plivo resend done by the CP, `GET available`.

## Risks

- Korean carriers may not return receipts: handled as "unknown", never as failure; the 30 s link covers it.
- SMS pumping: allowlist + type check + caps + Protect + spend limits.
- SIM swap / interception: inherent to SMS; mitigated by "safer" notice, alternatives first, owner notice on number
  change.
- An SMS-only admin abroad or with a lost phone: recovery codes (made at first method) and owner `mfa-reset`.
- Migrations: `141_a` (team server), `124` (CP); both additive. Re-check numbers right before each PR.
- Six languages: about 25 new strings.

## Result

(Filled in at the end.)
