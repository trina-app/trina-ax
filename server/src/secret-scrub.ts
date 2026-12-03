// Strings that look like secrets, hidden whatever anyone stored (a step's record, a service's refusal words). A leaf
// module: it imports nothing, so any part of the server can use it without an import cycle (chat/step-record.ts,
// integrations/connections/refusal.ts).

/** A PEM private key block, whole (RSA, EC, OPENSSH, ENCRYPTED, PGP …), or up to a closing quote or the end when its
 * end was cut off. */
const PEM = /-----BEGIN ([A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?)-----[\s\S]*?(?:-----END \1-----|(?=["'])|$)/g

/** Token formats by their own prefix: these strings are secrets wherever they stand. */
const PREFIXED = new RegExp([
  // OpenAI / Anthropic and others' sk-…, pk-…, rk-…
  '\\b(?:sk|pk|rk)-[A-Za-z0-9_-]{12,}',
  // Stripe secret and restricted keys (pk_ is public, never hidden), webhook secrets
  '\\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}', '\\bwhsec_[A-Za-z0-9]{16,}',
  // GitHub, Slack (bot, user, app-level, refresh), AWS, Google API keys and OAuth access tokens
  '\\b(?:ghp|gho|ghs|ghu|ghr|github_pat|xox[abpsre]|AKIA|ASIA|AIza|ya29)[A-Za-z0-9_.-]{8,}', '\\bxapp-\\d-[A-Za-z0-9-]{10,}',
  // a Google OAuth client secret and a Google refresh token
  '\\bGOCSPX-[A-Za-z0-9_-]{10,}',
  // GitLab, Hugging Face, npm, PyPI, Notion, SendGrid, DigitalOcean, Shopify, Twilio-style keys, Doppler
  '\\bglpat-[A-Za-z0-9_-]{16,}', '\\bhf_[A-Za-z0-9]{20,}', '\\bnpm_[A-Za-z0-9]{30,}', '\\bpypi-[A-Za-z0-9_-]{30,}',
  '\\b(?:ntn|secret)_[A-Za-z0-9]{30,}', '\\bSG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}', '\\bdo[opr]_v1_[a-f0-9]{40,}',
  '\\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{20,}', '\\bdp\\.(?:st|pt|ct|sa)\\.[A-Za-z0-9_.-]{20,}',
].join('|'), 'g')

/** The words that name a secret field. */
const SECRET_WORDS = 'password|passwd|passphrase|pwd|secret|token|api[_-]?key|apikey|private[_-]?key|access[_-]?key|session(?:id)?|cookie|set-cookie|authorization|auth|otp|pin|credentials?'
/** A secret field and its value: `name: value`, `name=value`, `"name": "value"`. The name is one of SECRET_WORDS, alone
 * or at the end of a longer name after a separator (client_secret, x-api-key, AWS_SECRET_ACCESS_KEY, db.password), any
 * case; never a word that only starts or ends like one ("tokenizer", "authors", "spin"). */
// (no lookbehind in these: it turns off the fast regex engine, and a step's whole result is scrubbed; the character
// before a name is captured and put back instead)
const FIELD = new RegExp(`(^|[^A-Za-z0-9_.-])(["']?(?:[A-Za-z0-9]+[_.-])*(?:${SECRET_WORDS})(?![A-Za-z0-9_-])["']?\\s*[:=]\\s*)("[^"]*"|'[^']*'|[^\\s,;&}]+)`, 'gi')
/** The same in camelCase (clientSecret, refreshToken, idToken, privateKey, sessionId, _authToken): case-sensitive, so
 * "Spin" or "Appointment" never reads as one. */
const CAMEL_FIELD = /(^|[^A-Za-z0-9.-])(["']?[a-z][A-Za-z0-9]*(?:Password|Passwd|Passphrase|Secret|Token|ApiKey|Apikey|PrivateKey|AccessKey|SessionId|Session|Cookie|Credentials?|Auth|Otp|Pin)(?![A-Za-z0-9_-])["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&}]+)/g
/** A Google refresh token (1//0…), not inside an address path */
const GOOGLE_REFRESH = /(^|[^\w/])1\/\/0[A-Za-z0-9_-]{20,}/g
/** The password in an address: scheme://user:password@host (postgres://, mongodb+srv://, https://) */
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@]{1,200}:)[^\s@/]{1,500}@/gi
/** Every name=value pair of a Cookie header (a=b; c=d), not only the first */
const COOKIE_LINE = /\b((?:set-)?cookie\s*:[ \t]*)(?:[^\s;=,"']{1,200}=[^\s;,"']{0,4000};?[ \t]*)+/gi
/** Azure connection strings: AccountKey=…, SharedAccessKey=…, SharedAccessSignature=… */
const AZURE = /\b((?:AccountKey|SharedAccessKey|SharedAccessSignature)=)[^;\s"']+/gi

/** Strings that look like secrets in what a call took or gave back (a token, a key, a cookie, a password field),
 * hidden whatever the person stored: the record must never let the AI repeat one. */
export function scrubSecrets(s: string): string {
  return s
    .replace(PEM, '[hidden private key]')
    .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{4,}/g, '[hidden]')
    .replace(PREFIXED, '[hidden]')
    .replace(GOOGLE_REFRESH, '$1[hidden]')
    .replace(URL_PASSWORD, '$1[hidden]@')
    .replace(COOKIE_LINE, '$1[hidden]')
    .replace(AZURE, '$1[hidden]')
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [hidden]')
    .replace(FIELD, '$1$2[hidden]')
    .replace(CAMEL_FIELD, '$1$2[hidden]')
}
