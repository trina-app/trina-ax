# The text-message check says only what the screen can't show: one consent line, one remember tick, no step bar

- Date: 2026-12-15
- Status: accepted
- Supersedes: in [20261205-admin-step-up-sms](20261205-admin-step-up-sms.md) and the plan
  [20261205-1319-admin-step-up-sms](../AGENTS/plan/20261205-1319-admin-step-up-sms.md) "Privacy", the long consent
  paragraph on the enrol screen; the "This is a shared computer" tick of the step-up
- Branch: fix/sms-check-lean (the owner, 2026-12-15; plan
  [20261215-1020-sms-check-lean](../AGENTS/plan/20261215-1020-sms-check-lean.md))

- **Ask (owner, 2026-12-15, after doing the check for real):** "UX 검수 다시 한번해. 그리고 UI도 너무 구리고 텍스트가
  너무너무 많아."
- **Rule:**
  - The enrol screen's consent is one line on the required tick, the purpose only ("번호를 인증 문자에만 쓰는 데
    동의해요" / "I agree my number is used only for these codes"), with the privacy policy link. How long the number is
    kept, who sends the text (Google, Firebase Authentication) and the transfer abroad are in the privacy policy (its
    text-message section and the transfer table), not repeated on screen.
  - One tick "Remember this device for 30 days", on by default, in place of the "remembered for 30 days" line and the
    "This is a shared computer" tick; cleared, the step-up sends `trustDevice: false` as before. The desktop and phone
    apps, always remembered, show nothing.
  - No step bar for the two text steps; the country is a "+82" picker inside the number field; the button says what
    it does ("Send code"); a number already added is one button "Text a code to •••• 1234". Error lines do not add "or
    use another way" when "Choose another way" is right below.
  - A limit says when it lifts: the phone-check page's `closed` `rate_limited` may carry `retryAfterSec` (the
    control plane's seconds, 1 to 86400); the screen shows "today/tomorrow" and the time in the viewer's zone. The page
    sends it first and then the plain close, so a team page without the field keeps working (the short line).
  - The "texts can be intercepted" line stays on the Settings › Security row (where the person picks a method), not in
    the step-up.
- **Why:** office workers read none of the small print and the owner found the screens wordy. The legal basis for the
  transfer is PIPA Art. 28-8(1)3 (processing needed for the service the person chose), whose items must be in the
  privacy policy; the plan put them on screen only "as cheap insurance". Google, Toss and Slack show one short line and
  a link.
- **Left out:** the framed page (account.trina.app/phone-check) is trina-cloud's, changed in its own PR (no title,
  no "Google sends the text" line, "인증번호" in place of "코드").
- **Version impact:** patch (words and layout of existing screens; an optional, additive field in the frame contract).
