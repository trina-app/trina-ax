# Admin step-up, phase 1b: a text message (SMS) code as a second factor

- Date (UTC): 2026-12-05 13:19 (revised the same day after an independent review)
- Branch: `plan/admin-step-up-sms` (the build goes on `feat/admin-step-up-sms`)
- Base: `origin/fix/admin-step-up-mfa` (PR #1094, phase 1, still in the dev merge queue when this was written). Rebase
  on `dev` once #1094 is merged.
- Status: team server side built (this branch); the hosting service side is a separate trina-cloud PR
- Where:
  - this repo: `server/src/auth` (SMS method, codes, limits), `shared/src/api/auth.ts`, `shared/src/cloud-protocol/sms.ts`
    (MIT, new), `web/src/components/stepup`, `web/src/components/settings/TwoStepSignIn.tsx`, six languages;
  - trina-cloud (control plane, CP): a new `src/sms/` module, one migration, two webhooks, ops alerts;
  - trina-ax-website: the privacy policy and Terms §12.2 text below.

  Why: the step-up and the methods page live here; provider keys may live only on the CP (see docs/REPOSITORY-RULES.md).
- Version impact: **minor, part of 0.39.0** (owner, 2026-12-05: ships with phase 1, #1094; the UI stays hidden while
  the hosting service says SMS is off). Reason: a new, visible method on the step-up screen and the methods page is a
  backward-compatible new feature (docs/RELEASE-CI.md "Version numbers": MINOR). A 0.39.x patch is not allowed for a
  new feature.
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
  ops alerts, "send a test SMS", kill switch;
- the privacy policy and Terms text (below), approved by the coordinator under the owner's delegation;
- the CASA evidence for SMS.

Out (launch): countries other than Korea (added one by one, below), US/CA, a number-type library, a send-state line on
the screen, an ops charts page, voice calls, WhatsApp/Kakao, SMS for self-hosted servers or for members, sign-in
codes, phone-app approval (phase 1 "Later").

## Owner decisions (2026-12-05)

- Korea (`+82`) first. Other countries only by allowlist, after their own delivery test, and only where AWS needs no
  sender registration. US/CA later.
- Spend: AWS SMS monthly spend limit USD 100; global cap 300 texts a day; 50 a day per team; 10 a day for trial **and
  free-plan** teams; Plivo credit with no auto-recharge.
- AWS SMS Protect: protect configuration ON, AIT filter mode ON.
- The CP does the Plivo resend.

## How it fits phase 1

- `StepUpMethod` gains `'sms'`. `methodsOf()` returns `{ totp, google, sms }`; `hasStepUpMethod` counts `sms`
  **whenever a verified `mfa_sms` row exists**, even when the CP is off, answers 404, or the server is no longer hosted.
  Otherwise `CP_SMS=off` would drop SMS-only admins into trust-on-first-use (password-only enrolment) fleet-wide.
  Such a person steps up with a recovery code (or Google), then may add another method. Test below.
- A passing SMS code does what an authenticator code does: `sessions.mfa_at`, trusted device (sliding 30 days), audit
  `auth.mfa_verified` with `method: 'sms'`. Wrong SMS codes use the same counters and locks (per sign-in 10, per person
  10 in 15 minutes, `STEP_UP_LOCK_MS`).
- `verifyMfa` accepts only an SMS code with `purpose = 'step_up'` bound to **the same `session_id`**, and only the
  person's newest live one. Enrol codes are accepted only by the enrol-confirm call, same session.
- Adding, changing or removing the number needs a step-up with a method the person already has (Review 2 item 3).
  First method ever: the same trust-on-first-use rule as the authenticator (password or Google).
- **Every add, change or remove of a number emails the person and the owners** (and shows in the owners' notices),
  so a SIM swap or a hijacked admin is seen. Audit `auth.mfa_sms_added | changed | removed { country }`.
- Removing SMS mirrors `methodsOf`: allowed when another method remains (authenticator, or Google vouched).
- Trusted-device binding: the SMS method id is **appended to `deviceBound` only when an `mfa_sms` row exists**, so the
  upgrade leaves every existing hash (and trusted device) as it is. Changing or removing the number ends the devices
  it trusted.
- `resetMfa` (owner `mfa-reset`, tenant `mfa-reset`) also deletes `mfa_sms` and `mfa_sms_codes`, so a reset after a
  SIM swap removes the attacker's number.
- Demotion to member deletes `mfa_sms` and `mfa_sms_codes` (the purpose has ended).
- Recovery codes are made at the first method, SMS included (exists).
- Offered only when `isHosted(cfg)` and the CP's `available` says on. Elsewhere enrol/send answer `404 sms_unavailable`
  and the UI shows no Add. An enrolled person on a paused server sees the row as paused (above).

## Team server ↔ CP

Channel: the Drive broker's signed call, reused as `problem-report.ts` does (`driveBrokerAuthorization`, Ed25519 over a
fixed `POST`, the path, ts, nonce and body hash; ±60 s; a nonce once). The path is in the signed string, so no other
broker signature verifies here. The CP accepts **only a served hosted team's primary tenant key** (`teamOfKey`); a
registered or unknown key gets `403 not_hosted`. Nothing in the body names the team. The two paths join `isSignedCall`
in trina-cloud `src/app.ts`.

`shared/src/cloud-protocol/sms.ts` (MIT, vendored into trina-cloud):

| Call | Body | Answer |
|---|---|---|
| `POST /api/sms/v1/send` | `{ v: 1, id, to, code, locale, purpose: 'enrol' \| 'step_up' }`; `id` = UUID from the team server (idempotency key), `to` E.164, `code` 6 digits | `{ ok: true, id }` or an error below |
| `POST /api/sms/v1/available` | `{ v: 1 }` | `{ on: boolean, countries: string[] }` (cached by the team server for 1 hour) |

Errors (`{ error: { code } }`): `invalid_request` 400, `unauthorized` 401, `not_hosted` 403, `refused_number` 422
(not an allowed number), `rate_limited` 429 (with `retryAfterSec`), `sms_off` 503 (kill switch or global cap),
`provider_error` 502. A 404 means an older CP: SMS is unavailable.

- The **team server makes the code** (`crypto.randomInt`, 6 digits, 10 minutes, single use, hashed). The CP renders
  a fixed text per locale: `[Trina AX] Your code is 123456. It expires in 10 minutes. Don't share it.` (Korean:
  `[Trina AX] 인증번호 123456 (10분간 유효). 타인에게 알려주지 마세요.`). Carriers prefix `[국제발신]` in Korea (owner: OK).
  A team server cannot send any other text.
- **The CP does keep the code briefly** (for the Plivo resend of the same text): see "Number and code at rest".
- No status call: the team server never learns delivery results. The screen offers "Didn't get it?" after 30 s;
  delivery tracking and remediation are on the CP, for ops.

## CP side (trina-cloud `src/sms/`)

- `send.ts`: verify the call; check `to` matches `^\+8210\d{8}$` (Korea mobile only at launch; a number library comes
  with the second country); the limits (below); **insert the `sms_sends` row first**, then `SendTextMessage` of AWS
  End User Messaging SMS (`pinpoint-sms-voice-v2`, signed with `src/aws/sigv4.ts`, no SDK): `MessageType:
  TRANSACTIONAL`, `ConfigurationSetName`, `TimeToLive: 600`, the protect configuration, `MaxPrice`. An AWS throttle or
  5xx at send time goes straight to Plivo (`POST /v1/Account/{id}/Message/`, always with `log=false`).
- `events.ts`:
  - `POST /api/webhooks/sms-aws`: the configuration set's event destination through SNS. `src/mail/sns.ts
    handleSnsMessage` is split into a shared SNS verifier (topic allowlist, SignatureVersion 2 only, cert host rule,
    `webhook_inbox` dedupe) and per-provider handlers; SMS has its own `CP_SMS_SNS_TOPICS`.
  - `POST /api/webhooks/sms-plivo`: Plivo's status callback, verified with `X-Plivo-Signature-V3`.
  - Both join `WEBHOOK_PATHS` in `src/app.ts`.
  - **AWS events carry the full `destinationPhoneNumber` and may arrive up to 72 h after the send.** Raw events are
    never stored or logged (`webhook_inbox` keeps only the body's sha256); a handler reads the message id, `isFinal`
    and `messageStatus` and drops the rest. AWS and Plivo error bodies are never logged or stored either (they can echo
    the number): only the HTTP status and a fixed error class.
- Status mapping, by `isFinal` + `messageStatus` (not by event name; AWS says DELIVERED and SUCCESSFUL can be
  interchangeable by country):
  - `DELIVERED`, `SUCCESSFUL` → delivered;
  - `UNREACHABLE`, `CARRIER_UNREACHABLE`, `BLOCKED`, `CARRIER_BLOCKED`, `TTL_EXPIRED`, `SPAM` → failed, **fallback**;
  - `UNROUTABLE` (our own AWS config is broken) → failed, **fallback + a critical alert**;
  - `INVALID`, `INVALID_MESSAGE`, `PROTECT_BLOCKED` → failed, no fallback (Plivo would fail too, or we blocked it);
  - a final `UNKNOWN` → unknown; any other final status we do not recognise → failed, no fallback;
  - no final event 5 minutes after the send → unknown, never failed (Korean carriers may return no receipt).
- **Plivo resend, at most once per send**, only when: the failure is fallback-eligible, the code has ≥ 2 minutes
  left, and **no newer send exists for the same key and number hash** (a newer code has replaced it). Same text.
  Counted in every cap.
- **Number and code at rest on the CP:** `to_enc` and `text_enc` (the rendered text, which holds the code) are
  envelope-sealed in `sms_sends` and set to NULL at the send's final status or at the code's expiry (10 minutes),
  whichever comes first. A sweep **every 2 minutes** does this (not the daily `retention.ts` prune). For caps the CP
  keeps `number_hash` = HMAC-SHA256 with a CP secret, 90 days.
- `ops.ts`: "send a test SMS" for the carrier test (ops console, own budget). No charts page.
- Kill switch `CP_SMS=on|off` (off: `sms_off`, `available` says off). `CP_SMS_COUNTRIES` (allowlist, start `KR`),
  `CP_SMS_GLOBAL_DAY` (300).

## Data model

Team server, migration **`141_a_step_up_sms.sql`** (component A; `140_a` is phase 1's; dev's highest is `139_a`, the
highest overall `704_g`. Re-check with `MIGRATIONS_BASE=origin/dev bun run check:migrations` before the PR). Additive:

```sql
-- one number per person; phone_enc sealed with the server vault like the TOTP secret (rekeyMfa covers it)
CREATE TABLE mfa_sms (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,              -- method id, appended to the trusted-device binding
  phone_enc BLOB NOT NULL,
  last4 TEXT NOT NULL,
  country TEXT NOT NULL,         -- ISO 3166 alpha-2
  consent_at TEXT NOT NULL,      -- the consent line was shown and ticked
  verified_at TEXT,              -- NULL while enrolling; unverified rows go after 15 minutes (sweeper)
  created_at TEXT NOT NULL
);
-- one row per send; the code hash dies with use or expiry, the row after 30 days; no number, no code
CREATE TABLE mfa_sms_codes (
  id TEXT PRIMARY KEY,           -- also the CP send id
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  purpose TEXT NOT NULL,         -- enrol | step_up
  code_hash TEXT,                -- NULL once used or expired
  expires_at TEXT NOT NULL,
  used_at TEXT,
  result TEXT NOT NULL,          -- accepted | refused | rate_limited | off | error (the CP's answer to the send)
  created_at TEXT NOT NULL
);
CREATE INDEX mfa_sms_codes_user ON mfa_sms_codes(user_id, created_at);
```

- A new send to the same person invalidates their earlier live codes (only the newest counts).
- Removing the method, `resetMfa`, demotion to member and account deletion delete both tables' rows of the person.

CP, migration **`124_sms.sql`** (trina-cloud, highest on dev `123`):
- `sms_sends` (id, team_id, key_id, purpose, country, number_hash, to_enc, text_enc, provider, provider_message_id,
  status, fallback_of, price_usd, created_at, final_at); metadata 90 days (`retention.ts`).
- `webhook_inbox` rebuilt to add `'sms'` to its `provider` CHECK, the same way 090 did. **A deliberate exception to
  the additive rule**, written as such in the file (SQLite cannot change a CHECK): same columns, all rows copied; the
  previous release writes only the old providers, which still pass, so rollback stays safe.

## Team server API (`shared/src/api/auth.ts`)

- `POST /api/me/mfa/sms/enrol` `{ phone, consent: true }`: step-up rules as `startMfaEnrolment`; sends an `enrol` code.
- `POST /api/me/mfa/sms/enrol/confirm` `{ code }`: verifies the number (same session, `enrol` code); this sign-in
  stepped up, device trusted, recovery codes if none; person and owners emailed.
- `POST /api/me/mfa/sms/send`: a `step_up` code to the enrolled number → `{ last4, resendAfterSec }`.
- `POST /api/me/mfa/verify` accepts the SMS code (rules above).
- `DELETE /api/me/mfa/sms`: in a stepped-up sign-in; refused when no other method remains.
- `Me.session.stepUp` gains `sms: { last4, paused: boolean } | null` and `smsAvailable: boolean`.

## UI flows (six languages, plain words)

- **Settings › Two-step verification** (Google-style list): Google 2-Step · **Text message "•••• 1234"** (Change,
  Remove; "paused" when the CP is off) · Authenticator app · Recovery codes · Trusted devices. Add only on hosted
  servers with SMS on. Under the SMS row, one muted line: "Text messages can be intercepted. An authenticator app or
  Google 2-Step Verification is safer."
- **Enrol** (dialog after the step-up, or the third choice in the first-time setup, after Google and the
  authenticator): `+82` fixed at launch + number → the consent line (below, required tick) → "Send code" → 6 boxes
  (`MfaCodeForm`) → done (recovery codes if first). A refused number: "We can't send texts to this number. Use another
  number or method."
- **Step-up**, when SMS is last-used: "We'll text a code to •••• 1234" + **Send code** (never sent on its own, so
  opening Admin costs nothing until asked), then the code field. Other ways stay under "Try another way".
- **"Didn't get it?"** after 30 s: **Resend** (greyed with a countdown until the limit allows), **Confirm with
  Google** (if linked), **Authenticator app**, **Use a recovery code**. Limits reached: "Too many codes. Try again at
  14:05, or use another way."
- **Paused** (CP off, 404, or not hosted any more): "Text messages are paused right now. Use a recovery code or
  another way." Nobody is locked out.

## Fraud limits (SMS pumping)

| Where | Limit |
|---|---|
| Team server, per person | 1 send a minute, 5 an hour, 10 a day |
| CP, per team | 50 a day; trial and free-plan teams 10 a day |
| CP, per number (hash, across teams) | 10 a day |
| CP, global | `CP_SMS_GLOBAL_DAY` 300 a day → past it `sms_off` until the UTC day ends, and a critical alert |
| CP, per key burst (sends) | 10 a minute |

- About 30 trial or free teams at their cap can use up the global 300 for the day. Accepted: SMS pauses fleet-wide
  until the day ends, nobody is locked out (other methods, recovery codes), ops are alerted.
- Number check: Korea mobile `+8210` + 8 digits only at launch; other countries by `CP_SMS_COUNTRIES` after their test.
- AWS SMS Protect ON (country rules = allowlist, AIT filter mode on). AWS spend limit, Plivo credit without
  auto-recharge and a CloudWatch billing alarm bound the cost.

## Delivery tracking and ops alerts

- Every send is a CP row (inserted before the AWS call) with its provider, status and price; the team server keeps
  only its own result row.
- CP task every 10 minutes, per country over the last 50 sends or the last hour (at least 10 sends): failed ≥ 20%
  → warning through the existing `Alerter` (Telegram, kept in `ops_alerts`), dedupe `sms-country:<cc>`. The unknown-rate
  alert has a **per-country threshold set from that country's carrier test; off for KR** until there is a baseline.
- `UNROUTABLE` → critical at once; global cap hit → critical.
- Remediation for ops: the alert names the country and provider; ops can switch `CP_SMS=off` or drop a country from the
  allowlist; people use their other methods meanwhile.
- Logs: send id, team id, country, provider, status, price. Never the number, the code, a raw event or an error body.

## AWS and Plivo setup (owner/ops steps, need the spend OK; NOT done by this work)

1. AWS End User Messaging SMS in the CP's region (`ap-northeast-2`, same as SES): request production access (leave
   the sandbox) with the use case "one-time codes for administrators", the sample text and opt-in description.
2. Set the account monthly SMS spend limit to USD 100.
3. Origination: KR needs no registration (international route, `[국제발신]`). Each later country only if it needs no
   sender registration. US/CA later (toll-free number + registration).
4. Configuration set `trina-sms-otp` → event destination SNS topic (attribute `SignatureVersion=2`) → HTTPS
   subscription to `https://<cp>/api/webhooks/sms-aws`; all `TEXT_*` events. Topic ARN into `CP_SMS_SNS_TOPICS`.
5. Protect configuration: country rules = allowlist (KR), AIT filter mode ON; attach to the configuration set.
6. IAM: a user or role for the CP allowed only `sms-voice:SendTextMessage` on that configuration set; keys into SOPS →
   `LoadCredential=` (as `docs/oauth-login.md`).
7. Plivo: account + KYC, accept Plivo's DPA, credit (no auto-recharge), geo permissions = allowlist, status callback
   URL, auth id/token into SOPS → `LoadCredential=`.
8. A CloudWatch billing alarm on the SMS spend.
9. Test phones on SKT, KT and LG U+ (plus an MVNO if at hand).
10. Pre-publish checks and the customer notice (Privacy, "Publishing").

## Privacy (PIPA)

- AWS and Plivo are processors (처리위탁, Art. 26), not third-party provision. Art. 26(1) needs a written processing
  contract: AWS's DPA in its Service Terms; Plivo's DPA accepted at setup (ops step 7).
- Overseas transfer: Art. 28-8(1)3 가 (processing needed for the service the person chose) with the 28-8(2) items in
  the policy; the consent line repeats them on the enrol screen as cheap insurance.
- Collected only from owners/admins who choose SMS; verified by code; used only for codes; shown only to the person,
  as the last 4 digits; never to owners, ops or logs.
- Team server: sealed at rest; deleted when the method is removed, at `mfa-reset`, on demotion to member, or when the
  account or team is deleted; backup copies go when those backups expire. Send results (no number, no code) 30 days.
- CP: the number and the code, sealed, until the send is final or the code expires (≤ 10 minutes plus the 2-minute
  sweep; the policy says "at most 15 minutes"). A keyed hash of the number, the country, time and result for 90 days.
- Plivo always gets `log=false` (text not logged, number masked).

### Text to publish (fixed by the independent review, adopted verbatim)

**Consent line** (enrol screen, required tick; web i18n, en and ko; the other four languages translate the English):

- EN: "Your mobile number is used only to text you two-step verification codes. It is kept encrypted on your team's
  server until you remove this method. For each text, the number and code are sent to Amazon Web Services (Seoul) and,
  only if that fails, Plivo (USA). You don't have to add a number: an authenticator app or Google 2-Step Verification
  works the same. [Privacy policy]"
- KO: "휴대전화번호는 2단계 인증번호 문자 발송에만 사용합니다. 이 방법을 삭제할 때까지 팀 서버에 암호화해 보관합니다.
  문자를 보낼 때마다 번호와 인증번호가 Amazon Web Services(서울)로, 실패한 경우에만 Plivo(미국)로 전송됩니다. 번호를
  등록하지 않아도 인증 앱이나 Google 2단계 인증으로 똑같이 이용할 수 있습니다. [개인정보 처리방침]"

**Privacy policy, new bullet at the top** (next to the error-report and push bullets) — trina-ax-website
`src/legal/privacy.en.md` (the EN text). The site has no Korean policy file today; the KO text goes into a Korean
version when one is added (or the Korean section of the same page if the site adds one first).

- EN: "**Text-message codes for owners and admins (hosted servers only).** If you, as an owner or admin, choose "Text
  message" as a two-step verification method, your team's server keeps your mobile number encrypted and shows only its
  last 4 digits. It is used only to send you verification codes, never for marketing. It is deleted when you remove the
  method, stop being an owner or admin, or your account or team is deleted; copies in the server's backups go when
  those backups expire. For each code, your team's server sends the number and code to our SMS relay (run by Trina
  Inc. on AWS in Seoul), which sends the text through Amazon Web Services and, only if that delivery fails, Plivo (§5).
  The relay keeps the number and code, encrypted, only until the text is delivered or has failed, at most 15 minutes.
  For 90 days, to stop SMS fraud, it keeps a keyed hash of the number (not the number), the country, the time and the
  result. Your team's server keeps the time and result of each send (no number, no code) for 30 days. You can use an
  authenticator app or Google 2-Step Verification instead; then your number is not collected or transferred. Legal
  basis for the transfers: PIPA Art. 28-8(1)3 (processing needed to provide the service you chose)."
- KO: "**관리자 2단계 인증 문자(호스팅 서버만).** 소유자·관리자가 2단계 인증 방법으로 '문자 메시지'를 직접 선택한 경우, 팀
  서버가 휴대전화번호를 암호화해 보관하고 화면에는 끝 4자리만 표시합니다. 인증번호 발송에만 사용하며 마케팅 등 다른
  목적으로 쓰지 않습니다. 이 방법을 삭제하거나, 소유자·관리자가 아니게 되거나, 계정 또는 팀이 삭제되면 파기하며, 백업에
  남은 사본은 해당 백업의 보관 기간이 끝날 때 함께 파기됩니다. 인증번호를 보낼 때마다 팀 서버가 번호와 인증번호를 트리나의
  문자 중계 서버(AWS 서울)에 보내고, 중계 서버는 Amazon Web Services를 통해, 그 발송이 실패한 경우에만 Plivo를 통해 문자를
  보냅니다(§5). 중계 서버는 번호와 인증번호를 암호화해 발송이 완료되거나 실패할 때까지, 최대 15분만 보관합니다. 부정 발송
  방지를 위해 번호를 알아볼 수 없게 변환한 키 해시값, 국가, 발송 시각과 결과를 90일간 보관한 뒤 파기합니다. 팀 서버는 각
  발송의 시각과 결과(번호·인증번호 제외)를 30일간 보관합니다. 동의하지 않으셔도 인증 앱이나 Google 2단계 인증으로 같은
  기능을 이용할 수 있으며, 이 경우 번호를 수집·이전하지 않습니다. 국외 이전 근거: 개인정보 보호법 제28조의8 제1항
  제3호(정보주체가 선택한 서비스 제공에 필요한 처리위탁)."

**§5 transfer table, two new rows** (columns: Recipient | Country | What | Why | How / when | Kept for):

- EN:
  - `Amazon Web Services, Inc. (AWS End User Messaging SMS); contact: [AWS privacy contact]` | Republic of Korea (AWS
    Asia Pacific (Seoul) region); texts to Korean numbers are handed to carriers over an international SMS route |
    Mobile number and the text (with the one-time code) of an owner or admin who chose text-message codes | Sending
    two-step verification codes | Over an encrypted connection, each time a code is sent | Delivery records under
    AWS's service terms [period to confirm with AWS]; the relay deletes its copy within 15 minutes
  - `Plivo Inc.; contact: privacy@plivo.com [confirm]` | United States | The same, only for a text AWS could not
    deliver | Backup route for verification codes | Over an encrypted connection, only after a failed AWS delivery |
    Sent with logging off: message text not logged and the number masked in Plivo's records, which Plivo keeps for up
    to 90 days
- KO:
  - Amazon Web Services, Inc. | 대한민국(AWS 서울 리전), 국내 이동통신사 전달 시 국제 문자망 경유 | 문자 인증을 선택한
    소유자·관리자의 휴대전화번호, 인증번호가 담긴 문자 내용 | 2단계 인증번호 발송 | 발송 시마다 암호화된 연결로 전송 | AWS
    서비스 약관에 따른 발송 기록 보관 기간[확인 필요]
  - Plivo Inc. | 미국 | 동일(AWS 발송 실패 시에만) | 예비 발송 경로 | AWS 발송 실패 시에만 암호화된 연결로 전송 | 로그
    기록 끔: 문자 내용 미기록·번호 가림 처리, 최대 90일

**Terms §12.2** (trina-ax-website `src/legal/terms.en.md`), add to the sub-processor list: "Amazon Web Services, Inc.
(text-message verification codes, Seoul region) and Plivo Inc. (backup route for those codes, United States)".

### Publishing (before `CP_SMS=on`)

1. Pre-publish checks: confirm AWS's retention of SMS delivery records (or keep the `[period to confirm with AWS]`
   bracket) and fill in AWS's privacy contact; check Plivo's contact address on its current policy page.
2. Publish the policy bullet, the §5 rows and Terms §12.2 on trina-ax-website; the effective date is the real
   publish date.
3. Email customers about the new sub-processors **at least 7 days before `CP_SMS=on`** (Terms §12.2 and privacy §11
   promise notice before a sub-processor is added / material changes).
4. Lawyer check recommended, **non-blocking** (the live policy is already marked "lawyer review pending").

## CASA notes

- NIST SP 800-63B classes SMS (PSTN out-of-band) as a **restricted** authenticator: allowed if the verifier offers a
  non-restricted alternative, tells people the risk, and has a plan to move on. We meet all three: the authenticator
  app and Google 2-Step are always offered, and offered first; the notice is on the methods page and enrolment; SMS is
  opt-in, never default, and can be switched off fleet-wide (`CP_SMS=off`) with no lockout (a paused SMS still counts
  as a method; recovery codes exist).
- CASA is built on OWASP ASVS 4.0.3. V2.7 (out-of-band verifiers): 2.7.1 SMS not offered by default, stronger
  alternatives first ✔; 2.7.2 expires in 10 minutes ✔; 2.7.3 single use, bound to the sign-in ✔; 2.7.4 secure channel
  team server → CP → provider (TLS, signed calls) ✔; 2.7.5 the team server stores only a hash ✔ — **the CP holds the
  rendered text, sealed, for the Plivo resend until the send is final or the code expires (≤ 10 minutes, swept every 2
  minutes)**, stated in the reply; 2.7.6 CSPRNG code, and ASVS's own text says "typically a six digital random number is
  sufficient" ✔ (the locks bound guessing). 3.3.1 (MFA for admin interfaces) is met by phase 1; SMS only widens the
  choice.
- Evidence for `docs/CASA-ADMIN-MFA.md`: the notice screenshot, CP config showing provider keys only on the CP, the
  signed-call test, the carrier test, the limit tests, the sweep test (code and number gone).

## Cost estimate (to confirm on AWS's and Plivo's price pages at setup)

- Korea, roughly USD 0.02–0.04 a text on AWS (Plivo similar or higher). Other countries are added later with their
  own price check.
- Expected: trusted devices last 30 days of idle, so an SMS admin needs a code per new device or after a month away.
  50 hosted teams × 2 admins × 3 codes/month ≈ 300 texts ≈ **USD 10–15/month**, plus the carrier test and the small
  Protect AIT fee per text.
- Worst case: the global cap (300/day) and the AWS spend limit (USD 100/month).

## Steps

1. Protocol: `shared/src/cloud-protocol/sms.ts` (types, paths, errors, signing-string prefix, parser, vectors).
2. CP (trina-cloud PR): migration `124_sms` (with the `webhook_inbox` rebuild), shared SNS verifier split out of
   `sns.ts`, `src/sms/` send + limits + Korea number check, AWS and Plivo clients, the two webhooks (`WEBHOOK_PATHS`),
   the 2-minute sweep, the 10-minute alert task, "send a test SMS", retention, `CP_SMS` off by default.
3. Team server: migration `141_a`, `auth/sms.ts` (codes, limits, CP client, availability cache), `methodsOf`/
   `hasStepUpMethod`/`checkCode`/`deviceBound`/`resetMfa`/demotion changes, the API above, emails to the person and
   owners, sweeper, audit rows.
4. Web: methods page row, enrol dialog with consent line, step-up SMS view, "Didn't get it?", paused state, setup
   choice; six languages.
5. Docs: decision `docs/decisions/<date>-admin-step-up-sms.md` (provider, CP-only keys and the CP's brief hold of the
   code, no SMS for self-hosted, restricted-authenticator rationale), `changes/admin-step-up-sms.md`, http-api
   reference, `docs/CASA-ADMIN-MFA.md`; trina-ax-website PR with the text above.
6. Ops steps (owner) → carrier test → publishing → go-live (below).

## Tests

- `bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, `bun run docs:api`,
  `MIGRATIONS_BASE=origin/dev bun run check:migrations`.
- Protocol vectors: signing string, parser (strict keys), the path in the signature; `available` is a POST.
- Team server unit:
  - code 6 digits from `randomInt`, 10-minute expiry, single use, newest-only;
  - verify accepts only `step_up` codes of the same session; enrol-confirm only `enrol` codes of the same session;
  - per-person limits; wrong SMS codes share the locks;
  - **`hasStepUpMethod` stays true with a verified number when the CP is off, answers 404, or the server is not hosted
    any more** (no trust-on-first-use path opens);
  - enrol needs a step-up when a method exists; remove refused when no other method remains (mirrors `methodsOf`);
  - add/change/remove emails the person and the owners;
  - `deviceBound` unchanged for people without `mfa_sms` (an upgrade keeps their devices); changing or removing the
    number ends its devices;
  - `resetMfa` and demotion delete `mfa_sms` and `mfa_sms_codes`;
  - self-hosted → 404 and no CP call; no number or code in logs or audit (planted-number test).
- CP unit:
  - only hosted tenant keys; replay and skew refused; `+8210` + 8 digits only; every cap incl. free-plan = trial;
  - the row exists before the AWS call; mapping by `isFinal` + `messageStatus` (UNROUTABLE → fallback + critical,
    final UNKNOWN → unknown, unrecognised final → failed without fallback, no event in 5 minutes → unknown);
  - Plivo resend once, only eligible, ≥ 2 minutes left, skipped when a newer send exists for the key and number hash,
    always `log=false`;
  - the 2-minute sweep nulls `to_enc` and `text_enc` at final status or expiry;
  - **planted-number test on both webhook paths and on AWS/Plivo error bodies: the number appears in no log, no
    `webhook_inbox` row and no `sms_sends` column other than the sealed `to_enc`**;
  - SNS verifier: SignatureVersion 2 only, `CP_SMS_SNS_TOPICS` only, SES path unchanged; Plivo signature;
  - migration 124 keeps every `webhook_inbox` row; alert thresholds (KR unknown alert off); kill switch.
- `tests/security`: no SMS route on a self-hosted server; an SMS code never steps up another sign-in; the number is
  never in a response except `last4`.
- Web unit and e2e (mock CP): enrol with the consent tick, step-up by SMS, "Didn't get it?" at 30 s, resend
  countdown, paused state, phone width.

## QA plan (qa.trina.app, test data; real SMS only to our own test phones)

- Every role × 1440/390 × light/dark, desktop app and phone app WebView: enrol, step-up, resend, paused (CP off),
  remove, change number (emails arrive), `mfa-reset`, demotion, the first-time setup choice.
- Carrier test before go-live: from "send a test SMS", 5 sends each to SKT, KT and LG U+ phones: time to arrive,
  `[국제발신]` shown, receipts or unknown (this sets the KR unknown baseline), the Plivo path forced once. Result goes to
  `docs/CASA-ADMIN-MFA.md` and the ops notes. Each later country repeats it before it joins the allowlist.
- Screen basics: language mix, plain words, notices match what happens, no endless spinners.

## Rollout and rollback

1. CP deploy with `CP_SMS=off` (no visible change). 2. Ops steps 1–9. 3. Carrier test. 4. Publishing steps 1–3
   (customer email ≥ 7 days before step 5). 5. `CP_SMS=on`, `CP_SMS_COUNTRIES=KR`. 6. Team server 0.39.0 →
   qa.trina.app → hosted servers with the normal rollout.
- **Rollback, fast:** `CP_SMS=off`. Team servers show "paused"; SMS still counts as a method, so nobody falls into
  trust-on-first-use. SMS-only admins step up with a recovery code (or Google, if vouched), and after that may add
  an authenticator; owner `mfa-reset` is the last resort. No deploy needed.
- **Rollback, server 0.39.0 → 0.38.x:** the SMS tables are ignored. An admin whose only method was SMS has "no method"
  under 0.39.x and meets the first-time setup (trust on first use, owners told). Written in the release notes.
- **CP rollback:** the routes disappear (404); team servers treat SMS as paused. Migration 124's rebuilt
  `webhook_inbox` still accepts the old providers.

## Decisions

- New: `docs/decisions/<date>-admin-step-up-sms.md` (step 5). Changes the phase 1 sketch: CP cap per team 50/day
  (was 100), no status call, the CP does the Plivo resend and holds the code briefly, `available` call, Korea first.

## Risks

- Korean carriers may not return receipts: "unknown", never failure; the KR unknown alert is off until the baseline.
- SMS pumping: Korea-only number check, caps, Protect with AIT filter, spend limits.
- SIM swap / interception: inherent to SMS (NIST "restricted"); "safer" notice, alternatives first, email to the
  person and owners on every number change, `mfa-reset` removes the number.
- The CP briefly holds number and code: sealed, swept every 2 minutes, stated in the policy and CASA reply.
- AWS events carry the number for up to 72 h: never stored or logged, tested.
- Migrations: `141_a` (team server, additive); CP `124` (a deliberate rebuild of `webhook_inbox`, like 090).
- Six languages: about 25 new strings; the consent line's EN/KO text is fixed above.

## Result

Team server side (this repo), on this branch:

- `shared/src/cloud-protocol/sms.ts` (MIT) with vectors; `server/migrations/141_a_step_up_sms.sql`; `server/src/auth/sms.ts`
  and the routes `POST /api/me/mfa/sms/enrol`, `/enrol/confirm`, `/send`, `DELETE /api/me/mfa/sms`, `verifyMfa` with
  `method: 'sms'`; `methodsOf` / `hasStepUpMethod` / `deviceBound` / `resetMfa` / demotion / account cleanup / rekey /
  sweeper; Settings › Two-step verification row, enrol dialog with the consent line, step-up view, "Didn't get it?",
  paused state, the setup's third choice; six languages; tests (unit, security, web unit, e2e with a mocked server).
- Differences from the text above, all small:
  - `mfa_sms` has its own `id` primary key with two partial unique indexes (one confirmed and one being confirmed per
    person), so changing the number keeps the old one in force until the new one is confirmed; it also has
    `key_version` (the vault's, like `user_mfa`). `mfa_sms_codes` has `sms_id` (an enrol code confirms only the number
    it went to). Still additive.
  - The binding of trusted devices gains the method id only while a **confirmed** number exists (a number being
    confirmed changes nothing), so starting an enrolment never ends a device.
  - `verifyMfa` takes `method: 'sms'` for a text-message code (6 digits are otherwise an authenticator code), so one
    guess is never tried against two secrets.
  - "Emails the person and the owners": the team server has no mail sender of its own. Add, change and remove tell
    the person and the owners with an Activity notice (`signin_sms_added | changed | removed`), as the other
    two-step changes do. **Follow-up before SMS goes live widely:** a mail path through the hosting service (CP) so
    add, change and remove of a number also e-mail the person and the owners (tracked by the coordinator; not in this
    PR).
  - Review of #1103: the sweeper also removes numbers and sends of people who are no longer an owner or admin, or are
    deleted (a demotion made by an older build after a rollback); a 422 or 429 without a JSON error code is a failed
    send; a number that no longer opens with the server's key (a restore without it) shows "broken, set it up again"
    (`stepUp.sms.broken`, send answers `409 sms_broken`), like a broken authenticator.
  - The privacy link on the consent line points at the hosting service console's `/legal/privacy`
    (`APP_PRIVACY_PATH`), which carries the SMS section once trina-ax-website publishes it.
