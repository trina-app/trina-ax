// Korean labels that name a service's key or token, not a password ("토큰: …", "인증키=…"), for the message box's
// hold on send (web/src/components/chat/SecretWarning.tsx hasLikelyKey). Kept out of shared/src/secrets.ts, which the
// Chrome extension bundles. Words to find, not screen text (tests/unit/i18n-languages.test.ts allows them here).
const KOREAN_KEY_LABEL_BEFORE = /(?:토큰|인증키)["'`]?\s*[:=]\s*["'`]?$/u

/** Whether the text right before a labelled value ends in a Korean label naming a key or a token. */
export function koreanKeyLabelBefore(before: string): boolean {
  return KOREAN_KEY_LABEL_BEFORE.test(before)
}
