// Keys on a web page (docs/decisions/20261124-browser-key-guard.md, docs/decisions/20261129-page-keys-class.md).
// What the desktop app's browser reads from a page (read_page, find, get_page_text, a script's output, a network body)
// goes into the AI's input and from there into records; a key a service shows on its API key page must not. The server
// runs every browser result through scanPageText before anything else sees it.
//
// Two separate answers, so that a public page is never withheld:
//  1. Spans. Only the parts that are shaped like a secret are replaced: a provider key format (secrets.ts
//     findLikelySecrets: sk-, sk-ant-, gh*_, xox*-, AKIA, AIza, …, and MORE_PREFIXES here), a JWT, a private key block,
//     a "password: …" / "API_KEY=…" value, a generated-looking value a few words after a word that names a key
//     ("REST API 키  1a2b…", "Client Secret  Xy3Kp9QwZe"), a secret query value in an address (?token=…, &sig=…). The
//     rest of the page stays as it is, word for word.
//  2. A key screen (the caller then refuses screenshots and scripts and tells the AI to hand over). Only when a key is
//     confirmed on screen: a span that is a real key (confirms below) outside an address and outside a hidden form
//     field, or a sentence that says a key is shown only once ("You won't be able to see it again") on a page that
//     also shows a generated-looking value. What does not confirm a key, and is only hidden: a value in an address (a
//     screenshot does not show it; a sign-in return carries a code), a hidden form field's value (a form's CSRF token:
//     Cookpad, StubHub, GitHub's sign-in page), a value after a bare "key" / "token" / "secret" that is not long and
//     random ("dblp key: conf/cvpr/…"), a sample in documentation ("for example, AKIAIOSFODNN7EXAMPLE", Slack's
//     "xoxp-111-222-333-…"), a JWT without its signature, a publishable key (pk_live_…), Basic credentials.
// It errs towards not finding on ordinary pages: words, Korean text, numbers, dates, UUIDs, hashes in links, paths,
// version strings, token counts and documentation placeholders stay as they are (tests/unit/page-keys.test.ts, and the
// regression corpus tests/fixtures/page-keys: public pages that must pass unchanged, key pages that must be caught).
import { findLikelySecrets, findSecrets, looksRandom, secretValue, type SecretSpan } from './secrets'

export interface PageKeyScan {
  /** the text with every key-like value replaced by the marker */
  text: string
  /** how many values were replaced */
  hidden: number
  /** a key is confirmed on screen (see the top of this file) */
  keyScreen: boolean
}

/** `prev`: a character the match may not follow (checked by hand: a leading look-behind makes every regular expression
 * try every position, about 40 ms a pattern on 2 MB of text) */
interface Pattern { kind: string; re: RegExp; prev?: RegExp }
const WORD_CHAR = /[A-Za-z0-9]/

// prefixes secrets.ts does not know (it knows sk-, sk-ant-, sk_live_, gh*_, glpat-, xox*-, AKIA, AIza, npm_, hf_, ntn_,
// lin_api_, gsk_, eyJ…). Not after a letter or a digit; after "_" or "=" they still count ("API_KEY=…").
const MORE_PREFIXES: Pattern[] = [
  { kind: 'google-oauth', re: /(?:ya29\.[A-Za-z0-9_-]{20,}|GOCSPX-[A-Za-z0-9_-]{20,})/g },
  { kind: 'sendgrid', re: /SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g },
  { kind: 'shopify', re: /shp(?:at|ss|ca|pa)_[A-Fa-f0-9]{32}/g },
  // Toss Payments: test_ck_…, live_sk_…, test_gsk_…
  { kind: 'toss', re: /(?:test|live)_g?(?:ck|sk)_[A-Za-z0-9]{16,}/g },
  { kind: 'xai', re: /xai-[A-Za-z0-9]{32,}/g },
  { kind: 'perplexity', re: /pplx-[A-Za-z0-9]{32,}/g },
  { kind: 'replicate', re: /r8_[A-Za-z0-9]{30,}/g },
  { kind: 'figma', re: /figd_[A-Za-z0-9_-]{30,}/g },
  { kind: 'supabase', re: /(?:sbp_[a-f0-9]{30,}|sb_secret_[A-Za-z0-9_-]{20,})/g },
  { kind: 'digitalocean', re: /do[opr]_v1_[a-f0-9]{40,}/g },
  { kind: 'postman', re: /PMAK-[A-Za-z0-9-]{30,}/g },
  { kind: 'sentry', re: /sntr[ysu]_[A-Za-z0-9_=+/-]{30,}/g },
  { kind: 'grafana', re: /gl(?:sa|c)_[A-Za-z0-9_=+/-]{30,}/g },
  { kind: 'atlassian', re: /ATATT[A-Za-z0-9_=-]{30,}/g },
  { kind: 'doppler', re: /dp\.(?:pt|st|sa|ct|scim|audit)\.[A-Za-z0-9]{30,}/g },
  { kind: 'pypi', re: /pypi-[A-Za-z0-9_-]{50,}/g },
  { kind: 'slack-app', re: /xapp-\d-[A-Za-z0-9-]{20,}/g },
  { kind: 'stripe-webhook', re: /whsec_[A-Za-z0-9+/=]{24,}/g },
  { kind: 'mapbox', re: /[spt]k\.eyJ[A-Za-z0-9_.-]{20,}/g },
  { kind: 'airtable', re: /pat[A-Za-z0-9]{14}\.[a-f0-9]{64}/g },
  { kind: 'elevenlabs', re: /sk_[a-f0-9]{40,}/g },
  { kind: 'mailgun', re: /key-[a-f0-9]{32}(?![A-Za-z0-9])/g },
  { kind: 'new-relic', re: /NRAK-[A-Z0-9]{27}/g },
  { kind: 'square', re: /sq0(?:atp|csp)-[A-Za-z0-9_-]{22,}/g },
  { kind: 'twilio', re: /SK[0-9a-f]{32}(?![A-Za-z0-9])/g },
  // a bot token: "<8-10 digits>:AA<33>" (Telegram), "<id>.<6>.<27+>" (Discord)
  { kind: 'telegram', re: /\d{8,10}:AA[A-Za-z0-9_-]{33}(?![A-Za-z0-9_-])/g },
  { kind: 'discord', re: /[MNO][A-Za-z0-9_-]{23,27}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,40}(?![A-Za-z0-9_-])/g, prev: /[A-Za-z0-9_.-]/ },
]

// Words that name a key, a token or a secret (a label on a page), not inside a longer word (checked by hand). Two
// strengths: a word that only a credential has ("API key", "Client Secret", "Auth Token", "REST API 키", "인증키") and a
// bare word ("key", "token", "secret", "password", "토큰") that pages use for much else (a citation key, a CSRF token).
// "key" alone only where it is not a database's or a public one (NOT_A_KEY: "Primary key", "Public key").
const EN_KEY_WORD = /(?:(?:api|access|secret|private|signing|license|app|admin|master|service|encryption|client)[\s_-]?keys?(?:[\s_-]?id)?|(?:client|app|api|signing|webhook|shared|consumer)[\s_-]?secrets?|secret|(?:auth|access|refresh|bearer|bot|api|personal[\s_-]access|integration|id|session)[\s_-]?tokens?|token|password|passcode|key)(?![A-Za-z])/gi
/** a bare word: a value after it confirms a key only when it is long and random (strongValue) */
const EN_WEAK = /^(?:secret|token|password|passcode|key)$/i
const NOT_A_KEY = /(?:primary|foreign|sort|partition|composite|unique|public|publishable|candidate|natural|surrogate)[\s_-]$/i
// one alternation per line (tests/unit/i18n-languages.test.ts allows Korean here on these lines only)
const KO_KEY_WORD = /(?:인증\s?키|비밀\s?키|보안\s?키|액세스\s?키|접근\s?키|시크릿\s?키|앱\s?키)/g
const KO_WEAK_KEY_WORD = /(?:비밀번호|비번|패스워드|암호(?!화)|시크릿(?!\s?키)|토큰)/g
const KO_NAMED_KEY = /(?:REST API|API|JavaScript|Native|Admin|Client|Secret)\s?키/g
const OTHER_KEY_WORD = /(?:APIキー|アクセスキー|秘密鍵|密钥|秘钥|clave(?: de API| secreta| de acceso)|kunci (?:API|rahasia|akses))/gi
const OTHER_WEAK_KEY_WORD = /(?:シークレット|トークン|令牌)/g
/** characters after the key word where its value may be (a label and its value are apart on a page) */
const VALUE_WINDOW = 120

// "shown only once" (a page that has just made a key), with a key word near it (REVEAL_NEAR characters either side).
// Not a "Do not show this again" box or a banner that will not come back.
const EN_REVEAL = /(?:won['’]?t|will not|cannot|can['’]?t|unable to|not be able to) (?:be able to )?(?:see|view|access|retrieve|copy|recover)(?: (?:it|this|them|(?:the|your|this) (?:[a-z]+ ){0,2}(?:key|token|secret)s?))? again|(?:key|token|secret|it) (?:will not|won['’]?t) be (?:shown|displayed|visible|accessible) again|(?:shown|displayed|visible) only once|only (?:be )?(?:shown|displayed|visible) once|make sure (?:to|you) copy (?:it|this|your|the) (?:new )?(?:[a-z]+ ){0,2}(?:key|token|secret)|(?:cannot|can['’]?t|can not|won['’]?t|will not) be (?:viewed|seen|shown|displayed|retrieved|recovered)(?: again|,? except (?:for )?(?:immediately )?after (?:creation|it is created))|can only be (?:viewed|seen|shown|displayed|copied) once|only time (?:that )?(?:the |your )?(?:[a-z]+ ){0,3}can be (?:viewed|seen|copied|downloaded)/gi
const KO_REVEAL = /(?:다시(?:는)?\s?(?:볼|확인할|조회할|복사할)\s?수\s?없|한\s?번만\s?(?:표시|보여|확인|노출)|지금\s?복사해)/g
const OTHER_REVEAL = /(?:二度と表示されません|一度しか表示されません|(?:不会|无法|不能)再次(?:显示|查看)|仅显示一次|只(?:会)?显示一次|no (?:podrás|podrá) (?:volver a )?ver|solo se (?:mostrará|muestra) una vez|tidak (?:akan )?(?:dapat|bisa) (?:dilihat|melihatnya) lagi|hanya ditampilkan sekali)/gi
const REVEAL_NEAR = 300

// A sample in documentation: the value says so ("AKIAIOSFODNN7EXAMPLE", "sk-...your-key"), or the words just before it
// do ("for example, AIza…", "such as wrkspc_01…", "e.g."). Hidden as text all the same; it only confirms no key.
const SAMPLE_VALUE = /example|sample|dummy|placeholder|notreal|not-real|redacted|your[_-]?(?:api|key|token|secret)|xxxxx|0{8,}|1234567890|abcdef(?:12|gh)/i
const EN_SAMPLE_BEFORE = /\b(?:for example|for instance|e\.g\.|such as|example:|sample:|an example|this example|the example|looks? like)/gi
const KO_SAMPLE_BEFORE = /(?:예를\s?들어|예시|예:)/g
const OTHER_SAMPLE_BEFORE = /(?:例えば|例如|示例|por ejemplo|contoh)/gi
/** characters before a value where such words make it a sample (a paragraph's line and its child's in read_page) */
const SAMPLE_NEAR = 280

/** an address in text (a link, the page's own address on read_page's first line), up to a space or a quote */
const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`]+/gi
/** an attribute that holds an address in read_page's outline */
const HREF = /\b(?:href|src|url)="[^"]*"/g
/** a hidden form field in read_page's outline (one line: `- textbox "name" [ref_3] type=hidden value="…" (hidden)`,
 * or `[ref=e3]` / `type="hidden"`): its value is not on screen */
const HIDDEN_FIELD = /^[ \t]*- [a-z]+\b[^\n]*\[ref[_=][A-Za-z0-9]+\] type="?hidden\b[^\n]*$/gm
/** a query or fragment value named like a key (the name ends so: access_token, client_secret, X-Amz-Signature) */
const ADDRESS_VALUE = /[?&#;](?:[A-Za-z0-9_.-]*?(?:token|secret|password|passwd|pwd|signature|sig|apikey|api_key|api-key|key|code|session|sessionid|sid|jwt|auth|authorization|credential))=([^&#\s"'<>`]+)/gi

const UUID_ONLY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** a run that may be a value: starts with a letter or digit, 10+ characters of what keys are written with */
const VALUE_RUN = /[A-Za-z0-9][A-Za-z0-9_+/=%~.-]{9,}/g

const pieceAvg = (alnum: string) => alnum.length / Math.max(1, (alnum.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g) ?? []).length)
/** a path of words ("conf/cvpr/Fu0YBY0LW022", "rec/journals/corr/abs-2112"): half or more of its parts are words */
function pathOfWords(v: string): boolean {
  const parts = v.split('/').filter(Boolean)
  if (parts.length < 2) return false
  return parts.filter((p) => /^(?:[a-z]{2,}|[A-Z][a-z]+|[A-Z]{2,5})$/.test(p.replace(/[-_.]/g, ''))).length * 2 >= parts.length
}

/**
 * Whether a run next to a key word looks generated: random-looking (secrets.ts looksRandom: 20+ letters and digits in
 * short pieces), long hex with letters and digits, or 10+ characters with digits and letters in short pieces (a
 * 10-character client secret "Xy3Kp9QwZe", a base32 secret "JBSWY3DPEHPK3PXP7Q2M"). Not a word, a camelCase name, a path
 * of words, a number, a date, a version, a UUID (an id) or an 0x address (a wallet, a hash).
 */
export function keyish(run: string): boolean {
  const v = run.replace(/\.+$/, '')
  if (/^0x[0-9a-f]+$/i.test(v) || UUID_ONLY.test(v) || pathOfWords(v)) return false
  const alnum = v.replace(/[^A-Za-z0-9]/g, '')
  if (alnum.length < 10) return false
  const digit = /[0-9]/.test(alnum)
  const lower = /[a-z]/.test(alnum)
  const upper = /[A-Z]/.test(alnum)
  if (looksRandom(v)) return true
  if (!digit || !(lower || upper)) return false
  if (alnum.length >= 16 && /^[0-9a-fA-F]+$/.test(alnum)) return true
  if (alnum.length >= 16) return pieceAvg(alnum) < 2.5
  return lower && upper && pieceAvg(alnum) < 2.5
}

/** a value that is a key whatever its label says: long and random, or 32+ hex */
const strongValue = (v: string) => !pathOfWords(v) && (looksRandom(v) || /^[0-9a-fA-F]{32,}$/.test(v.replace(/[-]/g, '')))

function patternSpans(text: string, patterns: readonly Pattern[], spans: SecretSpan[]) {
  for (const p of patterns) {
    p.re.lastIndex = 0
    for (let m = p.re.exec(text); m; m = p.re.exec(text)) {
      if (m.index > 0 && (p.prev ?? WORD_CHAR).test(text[m.index - 1]!)) continue
      spans.push({ start: m.index, end: m.index + m[0].length, kind: p.kind })
    }
  }
}

/** Ranges of the text, sorted and merged, for "is this inside one / does this touch one" in log time. */
class Ranges {
  private r: [number, number][] = []
  constructor(ranges: [number, number][]) {
    ranges.sort((a, b) => a[0] - b[0])
    for (const x of ranges) {
      const last = this.r[this.r.length - 1]
      if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1])
      else this.r.push([x[0], x[1]])
    }
  }
  /** the last range that starts at or before the position */
  private before(at: number): [number, number] | undefined {
    let lo = 0
    let hi = this.r.length - 1
    let found: [number, number] | undefined
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (this.r[mid]![0] <= at) { found = this.r[mid]; lo = mid + 1 } else hi = mid - 1
    }
    return found
  }
  inside(s: { start: number; end: number }): boolean { const r = this.before(s.start); return !!r && s.end <= r[1] }
  touches(s: { start: number; end: number }): boolean { const r = this.before(s.end - 1); return !!r && r[1] > s.start }
}
function rangesOf(text: string, ...res: RegExp[]): Ranges {
  const out: [number, number][] = []
  for (const re of res) {
    re.lastIndex = 0
    for (let m = re.exec(text); m; m = re.exec(text)) out.push([m.index, m.index + m[0].length])
  }
  return new Ranges(out)
}

/** read_page's own marks between a label and its value: refs, attribute names, find's "at (x, y)" */
const MARKUP = /\[ref[_=][A-Za-z0-9]+\]|\b(?:type|value|placeholder|href|level)=|\bat \(\d+, \d+\)/g
/** read_page's roles and states: not words of the page */
const OUTLINE_WORDS = new Set(['generic', 'textbox', 'searchbox', 'button', 'link', 'checkbox', 'radio', 'tab', 'menuitem', 'option', 'switch', 'combobox', 'slider', 'spinbutton', 'treeitem', 'heading', 'img', 'list', 'listitem', 'navigation', 'main', 'banner', 'contentinfo', 'form', 'table', 'row', 'cell', 'columnheader', 'dialog', 'region', 'complementary', 'article', 'paragraph', 'group', 'label', 'progressbar', 'status', 'alert', 'iframe', 'video', 'audio', 'hidden', 'checked', 'disabled', 'expanded', 'selected', 'required', 'text', 'password', 'true', 'false', 'code'])
/** the word right before a value that makes it an id, not a key ("commit 3f2a9c…", "Request ID …") */
const ID_WORDS = new Set(['commit', 'sha', 'hash', 'checksum', 'digest', 'revision', 'rev', 'build', 'id', 'ids', 'uuid', 'order', 'invoice', 'ticket', 'tracking', 'transaction', 'txn', 'request', 'trace', 'version', 'fingerprint', 'sid'])
/** at most this many page words between a key word and its value ("API key", "Your API key is", "인증키(Encoding)") */
const GAP_WORDS = 4
const GAP_WORD = /[A-Za-z\u00C0-\u024F]{2,}|[\uAC00-\uD7A3]+|[\u3040-\u30FF\u4E00-\u9FFF]+/g

/** Whether the text between a key word and a value is a label's gap, not a sentence that goes on to something else.
 * After a bare word at most one word ("Token  …", "Your token is …"; not "the secret. In this example, …"). */
function labelGap(gap: string, weak = false): boolean {
  const words = (gap.replace(MARKUP, ' ').match(GAP_WORD) ?? []).filter((w) => !OUTLINE_WORDS.has(w.toLowerCase()))
  if (words.length > (weak ? 1 : GAP_WORDS)) return false
  const last = words[words.length - 1]?.toLowerCase()
  return !last || !ID_WORDS.has(last)
}

/** where each key word ends, and whether it is a bare word: a whole word, and "key" alone not a database's or a public
 * one */
function keyWords(text: string, first = false): { end: number; weak: boolean }[] {
  const out: { end: number; weak: boolean }[] = []
  EN_KEY_WORD.lastIndex = 0
  for (let m = EN_KEY_WORD.exec(text); m; m = EN_KEY_WORD.exec(text)) {
    if (m.index > 0 && /[A-Za-z]/.test(text[m.index - 1]!)) continue
    if (m[0].toLowerCase() === 'key' && NOT_A_KEY.test(text.slice(Math.max(0, m.index - 16), m.index))) continue
    const weak = EN_WEAK.test(m[0])
    // a bare word inside a name in code ("token_hex(16)", "key_id", "secret.compare") labels nothing
    if (weak && /^[_.(]?[A-Za-z(]/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 2)) && /[_.(]/.test(text[m.index + m[0].length] ?? '')) continue
    out.push({ end: m.index + m[0].length, weak })
    if (first) return out
  }
  for (const [re, weak] of [[KO_KEY_WORD, false], [KO_NAMED_KEY, false], [OTHER_KEY_WORD, false], [KO_WEAK_KEY_WORD, true], [OTHER_WEAK_KEY_WORD, true]] as const) {
    re.lastIndex = 0
    for (let m = re.exec(text); m; m = re.exec(text)) {
      out.push({ end: m.index + m[0].length, weak })
      if (first) return out
    }
  }
  return out
}

/** generated-looking values within VALUE_WINDOW characters after a key word, outside addresses; after a bare word a
 * value that is not long and random only gets hidden ('near-bare-word': it confirms no key) */
function labelledNearby(text: string, skip: Ranges, spans: SecretSpan[]) {
  const seen = new Map<number, SecretSpan>()
  for (const { end: from, weak } of keyWords(text)) {
    const window = text.slice(from, from + VALUE_WINDOW)
    VALUE_RUN.lastIndex = 0
    for (let v = VALUE_RUN.exec(window); v; v = VALUE_RUN.exec(window)) {
      const start = from + v.index
      // a run cut by the window's end goes on in the text: take all of it
      let end = start + v[0].length
      if (v.index + v[0].length === window.length) while (end < text.length && /[A-Za-z0-9_+/=%~.-]/.test(text[end]!)) end++
      const run = text.slice(start, end).replace(/\.+$/, '')
      const span = { start, end: start + run.length, kind: weak && !strongValue(run) ? 'near-bare-word' : 'near-key-word' }
      const had = seen.get(start)
      if (skip.touches(span) || !keyish(run) || !labelGap(window.slice(0, v.index), weak)) continue
      if (had) { if (span.kind === 'near-key-word') had.kind = 'near-key-word'; continue }
      seen.set(start, span)
      spans.push(span)
    }
  }
}

const decodeSafe = (v: string) => { try { return decodeURIComponent(v) } catch { return v } }

function addressValues(text: string, spans: SecretSpan[]) {
  ADDRESS_VALUE.lastIndex = 0
  for (let m = ADDRESS_VALUE.exec(text); m; m = ADDRESS_VALUE.exec(text)) {
    const value = m[1]!
    // generated-looking only: an offer code or a ship code in a link stays, so the AI can still follow it
    if (value.length < 8 || !secretValue(value) || !keyish(decodeSafe(value))) continue
    const start = m.index + m[0].length - value.length
    spans.push({ start, end: start + value.length, kind: 'address' })
  }
}

function merged(spans: SecretSpan[]): SecretSpan[] {
  spans.sort((a, b) => a.start - b.start || b.end - a.end)
  const out: SecretSpan[] = []
  for (const s of spans) {
    const last = out[out.length - 1]
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end)
    else out.push({ ...s })
  }
  return out
}

const hasKeyWord = (text: string) => keyWords(text, true).length > 0
/** a sentence that says a key is shown only once, with a key word near it */
export const revealsKey = (text: string): boolean => revealAt(text).length > 0

/** the value says it is a sample, or the words just before it do */
function sample(text: string, s: { start: number; end: number }): boolean {
  if (SAMPLE_VALUE.test(text.slice(s.start, s.end))) return true
  const before = text.slice(Math.max(0, s.start - SAMPLE_NEAR), s.start)
  for (const re of [EN_SAMPLE_BEFORE, KO_SAMPLE_BEFORE, OTHER_SAMPLE_BEFORE]) {
    re.lastIndex = 0
    if (re.test(before)) return true
  }
  return false
}

// kinds that are a key by their format alone (secrets.ts LIKELY and MORE_PREFIXES); the others are checked in confirms
const FORMAT_KINDS = new Set(['anthropic', 'openai', 'stripe', 'github', 'gitlab', 'slack', 'aws', 'google', 'ai-pm', 'npm', 'huggingface', 'sk-key', 'notion', 'linear', 'groq', ...MORE_PREFIXES.map((p) => p.kind)])
/** a JWT with its three parts and a signature (the header alone is often a sample or an id token's start in docs) */
const SIGNED_JWT = /^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{16,}$/
/** a JWT read_page cut at 60 characters ("eyJ….eyJ…" and "…"): its signature is there on the page */
const CUT_JWT = /^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/
const STALE_JWT_S = 5 * 365 * 86_400
/** what a JWT's middle part says, if it can be read */
function jwtClaims(jwt: string): Record<string, unknown> | null {
  const part = jwt.split('.')[1]
  if (!part) return null
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/')
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
    const json = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))))
    return json && typeof json === 'object' ? json : null
  } catch { return null }
}
/**
 * A JWT that is a credential on screen: signed (or cut by read_page right before its signature), and not a sample:
 * not expired, not issued more than five years ago without an expiry (Wikipedia's and jwt.io's examples are from
 * 2015 and 2018), no sample claims ("John Doe", "1234567890").
 */
function liveJwt(v: string, cut: boolean): boolean {
  if (!SIGNED_JWT.test(v) && !(cut && CUT_JWT.test(v))) return false
  const claims = jwtClaims(v)
  if (!claims) return true // a cut middle part cannot be read: a signed token all the same
  if (SAMPLE_VALUE.test(JSON.stringify(claims)) || /john doe|jane doe/i.test(JSON.stringify(claims))) return false
  const now = Date.now() / 1000
  if (typeof claims.exp === 'number') return claims.exp > now
  return !(typeof claims.iat === 'number' && claims.iat < now - STALE_JWT_S)
}

/** the known format a value is written in (its whole length, or nearly), if any */
function formatOf(v: string): string | null {
  const found: SecretSpan[] = [...findLikelySecrets(v)]
  patternSpans(v, MORE_PREFIXES, found)
  const f = found.find((x) => x.start === 0 && x.end >= v.length * 0.8 && (FORMAT_KINDS.has(x.kind) || x.kind === 'private-key'))
  return f ? f.kind : null
}

/** Whether a span is a key on screen, so the page is a key screen (see the top of this file). */
function confirms(text: string, s: SecretSpan, addresses: Ranges, hiddenFields: Ranges): boolean {
  const v = text.slice(s.start, s.end)
  if (s.kind === 'url-credentials') return keyish(v.slice(v.indexOf(':') + 1)) && !sample(text, s) && !placeholder(v)
  if (s.kind === 'address' || addresses.inside(s)) return false
  if (sample(text, s)) return false
  const format = FORMAT_KINDS.has(s.kind)
  // a hidden field's value is not on screen; only a key format there counts (a copy button's full key)
  if (!format && hiddenFields.inside(s)) return false
  if (format) {
    if (s.kind === 'stripe') return !/^pk_/.test(v) // a publishable key is public by design
    // Slack's own format: a long numeric team or user id ("xoxp-111-222-333-…" in docs is not), or a rotating token's
    // long generated end ("xoxe.xoxp-1-Mi0y…")
    if (s.kind === 'slack') return /-\d{8,}-/.test(v) || /-[A-Za-z0-9]{40,}$/.test(v)
    return true
  }
  switch (s.kind) {
    // a private key block with some of its body (read_page may cut it); a block's header alone in a guide is not one
    case 'private-key': return /PRIVATE KEY-----\s*(?:\\n)?[A-Za-z0-9+/=]{20,}/.test(v)
    case 'jwt': return liveJwt(v, text.startsWith('…', s.end))
    case 'bearer': {
      const t = v.replace(/^Bearer\s+/i, '')
      if (text.startsWith('...', s.end) || (text.startsWith('…', s.end) && !t.startsWith('eyJ'))) return false
      return t.startsWith('eyJ') ? liveJwt(t, text.startsWith('…', s.end)) : strongValue(t)
    }
    case 'labelled':
    case 'assignment':
    case 'near-key-word': {
      // a value of a known format after a label is judged by its format (a docs sample "xoxp-111-222-…", an old JWT)
      if (v.startsWith('eyJ')) return liveJwt(v, text.startsWith('…', s.end))
      const kind = formatOf(v)
      return kind ? confirms(text, { ...s, kind }, addresses, hiddenFields) : keyish(v)
    }
    default: return false // near-bare-word, basic-auth
  }
}

/** where a sentence says a key is shown only once, with a key word near it */
function revealAt(text: string): number[] {
  const out: number[] = []
  for (const re of [EN_REVEAL, KO_REVEAL, OTHER_REVEAL]) {
    re.lastIndex = 0
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (hasKeyWord(text.slice(Math.max(0, m.index - REVEAL_NEAR), m.index + m[0].length + REVEAL_NEAR))) out.push(m.index)
    }
  }
  return out
}
/** characters around such a sentence where the page shows the new key (a dialog, a banner above a table) */
const SHOWN_NEAR = 1_200
/** a generated-looking value on screen near a "shown only once" sentence (outside addresses and hidden fields, not a
 * sample): the page shows the key it has just made. A documentation page that only says so shows none. */
function revealsShownKey(text: string, addresses: Ranges, hiddenFields: Ranges): boolean {
  for (const at of revealAt(text)) {
    const from = Math.max(0, at - SHOWN_NEAR)
    const near = text.slice(from, at + SHOWN_NEAR)
    VALUE_RUN.lastIndex = 0
    for (let v = VALUE_RUN.exec(near); v; v = VALUE_RUN.exec(near)) {
      const run = v[0].replace(/\.+$/, '')
      const span = { start: from + v.index, end: from + v.index + run.length }
      if (keyish(run) && !addresses.touches(span) && !hiddenFields.inside(span) && !sample(text, span) && !afterIdWord(text, span.start)) return true
    }
  }
  return false
}
/** the value comes right after a word that makes it an id ("id": "100bf38c…" in a sample response) */
function afterIdWord(text: string, at: number): boolean {
  const words = (text.slice(Math.max(0, at - 120), at).replace(MARKUP, ' ').match(GAP_WORD) ?? []).filter((w) => !OUTLINE_WORDS.has(w.toLowerCase()))
  const last = words[words.length - 1]?.toLowerCase()
  return !!last && ID_WORDS.has(last)
}

/** a known key prefix right after a letter: get_page_text joins inline elements ("Client secretGOCSPX-…",
 * "Secret keysk_live_…"), which the patterns above, made not to match inside a word, leave out */
const GLUED = /[A-Za-z](?=sk-|sk_live_|sk_test_|rk_live_|gh[pousr]_|github_pat_|glpat-|xox[abposr]-|AKIA|ASIA|AIza|hf_|npm_|ntn_|lin_api_|gsk_|GOCSPX-|ya29\.|SG\.|xai-|pplx-|figd_|sbp_|whsec_|ATATT|PMAK-|NRAK-|sq0atp-|sq0csp-)/g
function gluedKeys(text: string, spans: SecretSpan[]) {
  GLUED.lastIndex = 0
  for (let m = GLUED.exec(text); m; m = GLUED.exec(text)) {
    const at = m.index + 1
    const piece = text.slice(at, at + 400)
    const found: SecretSpan[] = [...findLikelySecrets(piece)]
    patternSpans(piece, MORE_PREFIXES, found)
    for (const s of found) if (s.start === 0 && FORMAT_KINDS.has(s.kind)) spans.push({ start: at, end: at + s.end, kind: s.kind })
  }
}

/** a written-out placeholder ("<username>:<personal_token>", "[YOUR-PASSWORD]", "${PASSWORD}") is no value */
const placeholder = (v: string) => /^[<[{$]|:[<[{$]/.test(v)

/** kinds a hidden form field keeps (see findPageKeys) */
const HIDDEN_FIELD_KEEPS = new Set(['near-key-word', 'near-bare-word', 'labelled', 'assignment', 'bearer', 'basic-auth', 'address'])

/** Every key-like part of page text (see above), sorted, overlaps merged, and whether a key is confirmed on screen.
 * `onKeyScreen`: the caller knows the page is one (its read said so), so this text is scanned as a key screen's. */
export function findPageKeys(text: string, onKeyScreen = false): { spans: SecretSpan[]; keyScreen: boolean } {
  if (!text) return { spans: [], keyScreen: false }
  const addresses = rangesOf(text, ADDRESS, HREF)
  // a certificate or a public key block is public; only a private key block is a secret
  const found: SecretSpan[] = findLikelySecrets(text).filter((s) => s.kind !== 'private-key' || /PRIVATE KEY/.test(text.slice(s.start, s.end)))
  patternSpans(text, MORE_PREFIXES, found)
  gluedKeys(text, found)
  labelledNearby(text, addresses, found)
  addressValues(text, found)
  const hiddenFields = rangesOf(text, HIDDEN_FIELD)
  // a hidden form field keeps its value unless that is a key format (a copy button's full key, a JWT): a value there
  // next to a key word is a form's CSRF token, and the page passes unchanged
  const spans = found.filter((s) => (!HIDDEN_FIELD_KEEPS.has(s.kind) || !hiddenFields.inside(s)) && !(s.kind === 'url-credentials' && placeholder(text.slice(s.start, s.end))))
  const keyScreen = onKeyScreen || spans.some((s) => confirms(text, s, addresses, hiddenFields)) || revealsShownKey(text, addresses, hiddenFields)
  // on a key screen a key may have no known shape and no label next to it (find lists a field without its label):
  // every random-looking run and every generated-looking value goes too
  if (keyScreen) {
    for (const s of findSecrets(text)) spans.push(s)
    anyKeyish(text, addresses, spans)
  }
  return { spans: merged(spans), keyScreen }
}

/** every generated-looking run outside addresses, UUIDs too (some services use one as the key): a key screen's values,
 * labelled or not */
function anyKeyish(text: string, skip: Ranges, spans: SecretSpan[]) {
  VALUE_RUN.lastIndex = 0
  for (let v = VALUE_RUN.exec(text); v; v = VALUE_RUN.exec(text)) {
    const run = v[0].replace(/\.+$/, '')
    const span = { start: v.index, end: v.index + run.length, kind: 'on-key-screen' }
    if (!skip.touches(span) && (keyish(run) || UUID_ONLY.test(run))) spans.push(span)
  }
}

/** The text with every key-like part replaced by `mark` (see findPageKeys). */
export function scanPageText(text: string, mark: string, onKeyScreen = false): PageKeyScan {
  const { spans, keyScreen } = findPageKeys(text, onKeyScreen)
  if (!spans.length) return { text, hidden: 0, keyScreen }
  const parts: string[] = []
  let at = 0
  for (const s of spans) { parts.push(text.slice(at, s.start), mark); at = s.end }
  parts.push(text.slice(at))
  return { text: parts.join(''), hidden: spans.length, keyScreen }
}
