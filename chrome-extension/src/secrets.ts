// Secret-looking values in what the AI is shown, and whether something the AI (or a page) is about to send carries one
// (docs/AGENTS/plan/20261206-0832-chrome-secret-taint-guard.md). Known key shapes first (sk-, ghp_, xox?-, AKIA, AIza,
// JWTs, …) and a generic "<word>_<live|test|…>_<random>" shape with an entropy floor, so ordinary ids, hashes in class
// names and words are not taken for keys. A carried secret is found as it is, URL-encoded, base64 / base64url, hex, in
// upper or lower case, and split across query, form or JSON values. Pure: tests/unit/chrome-ext-secret-taint.test.ts.

export interface FoundSecret { value: string; kind: string }

/** a value must be at least this long to be recorded (shorter ones would match by chance) */
const MIN_LEN = 16
/** what one text may add at most (a page listing thousands of tokens is not a key page) */
const MAX_PER_TEXT = 40
/** how much of a text is scanned */
const MAX_SCAN_CHARS = 1_000_000

const B = '(?<![A-Za-z0-9_\\-])'
const E = '(?![A-Za-z0-9_\\-])'
const re = (s: string) => new RegExp(`${B}${s}${E}`, 'g')

const KNOWN: [string, RegExp][] = [
  ['API key', re('sk-(?:ant-|proj-|svcacct-|admin-|or-)?[A-Za-z0-9_\\-]{20,}')],
  ['GitHub token', re('(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}')],
  ['GitHub token', re('github_pat_[A-Za-z0-9_]{40,}')],
  ['Slack token', re('xox[abposre]-[A-Za-z0-9\\-]{10,}')],
  ['Slack token', re('xapp-[A-Za-z0-9\\-]{20,}')],
  ['AWS key', re('(?:AKIA|ASIA)[A-Z0-9]{16}')],
  ['Google key', re('AIza[0-9A-Za-z_\\-]{35}')],
  ['Google token', re('ya29\\.[A-Za-z0-9_\\-]{30,}')],
  ['token', re('eyJ[A-Za-z0-9_\\-]{8,}\\.eyJ[A-Za-z0-9_\\-]{8,}\\.[A-Za-z0-9_\\-]{16,}')],
  ['GitLab token', re('glpat-[A-Za-z0-9_\\-]{20,}')],
  ['Stripe key', re('(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{20,}')],
  ['webhook secret', re('whsec_[A-Za-z0-9+/=]{24,}')],
  ['npm token', re('npm_[A-Za-z0-9]{36}')],
  ['Hugging Face token', re('hf_[A-Za-z0-9]{30,}')],
  ['SendGrid key', re('SG\\.[A-Za-z0-9_\\-]{16,}\\.[A-Za-z0-9_\\-]{16,}')],
  ['Shopify token', re('shp(?:at|ss|ca|pa)_[a-fA-F0-9]{32}')],
  ['DigitalOcean token', re('do[pro]_v1_[a-f0-9]{64}')],
]
/** <service>_<live|test|…>_<random>, <service>_<random 32+>: many services' keys (nmb_live_…, lin_api_…, pk keys are not secret) */
const GENERIC: RegExp[] = [
  re('(?!pk_)[A-Za-z][A-Za-z0-9]{1,11}_(?:live|test|prod|secret|sk|pat|key|token|api|tok)_[A-Za-z0-9]{20,}'),
  re('(?!pk_)[A-Za-z]{2,10}_[A-Za-z0-9]{32,}'),
]
/** api_key = "…", "client_secret": "…": a value labeled as a secret */
const LABELED = /(?:api[_ -]?key|secret[_ -]?key|client[_ -]?secret|access[_ -]?key|access[_ -]?token|auth[_ -]?token|private[_ -]?key|secret)["']?\s*[:=]\s*["']?([A-Za-z0-9_\-+/=.]{20,200})/gi
const PEM = /-----BEGIN [A-Z ]*PRIVATE KEY-----\s*([A-Za-z0-9+/=\s]{40,}?)-----END/g

/** the entropy floor (bits per character) after a key's known prefix (sk-, ghp_, <word>_live_ …): low enough that no
 * random key misses it (32 random hex characters: 2,000,000 draws, lowest 2.45), high enough for a run of one letter */
export const PREFIXED_FLOOR = 2.2

/** bits per character */
export function entropy(s: string): number {
  const n = new Map<string, number>()
  for (const c of s) n.set(c, (n.get(c) ?? 0) + 1)
  let h = 0
  for (const k of n.values()) { const p = k / s.length; h -= p * Math.log2(p) }
  return h
}

/** random enough to be a key: letters and digits mixed, high entropy (not a word, a date, an id of one kind of char) */
function randomLooking(s: string, min = 3.3): boolean {
  const core = s.replace(/[^A-Za-z0-9]/g, '')
  return core.length >= MIN_LEN && /[0-9]/.test(core) && /[A-Za-z]/.test(core) && entropy(core) >= min
}

/** The random part after a key's prefix (sk-proj-, nmb_live_, ghp_, AKIA, a JWT's header): the part that tells one key from another */
export function coreOf(value: string): string {
  const jwt = /^eyJ[^.]+\.([^.]+)\.([^.]+)$/.exec(value)
  if (jwt) return jwt[2].length >= MIN_LEN ? jwt[2] : `${jwt[1]}${jwt[2]}`
  if (/^(?:AKIA|ASIA)/.test(value)) return value.slice(4)
  const m = /^(?:[A-Za-z]{1,12}[_\-.])(?:[A-Za-z]{1,10}[_\-])*(?=[A-Za-z0-9])/.exec(value)
  const rest = m ? value.slice(m[0].length) : value
  return rest.length >= 12 ? rest : value
}

/** The secret-looking values in a text (each once). */
export function findSecrets(text: string): FoundSecret[] {
  const t = text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text
  const out = new Map<string, FoundSecret>()
  const add = (value: string, kind: string) => {
    if (out.size >= MAX_PER_TEXT || value.length < MIN_LEN || out.has(value)) return
    out.set(value, { value, kind })
  }
  // entropy floors: 32 random hex characters mostly measure 3.1 to 3.9 bits (a floor of 3.4 missed one key in ten; 2.8
  // still missed about 3.5 in a million, lowest seen 2.45). A known prefix already says it is a key: PREFIXED_FLOOR
  for (const [kind, rx] of KNOWN) for (const m of t.matchAll(rx)) if (randomLooking(coreOf(m[0]), PREFIXED_FLOOR)) add(m[0], kind)
  const [labeledKind, bare] = GENERIC
  for (const m of t.matchAll(labeledKind)) if (randomLooking(coreOf(m[0]), PREFIXED_FLOOR)) add(m[0], 'key')
  // <word>_<32+>: only mixed-case random parts (a build hash such as main_<hex sha> in a page's file names is no key)
  for (const m of t.matchAll(bare)) { const c = coreOf(m[0]); if (/[a-z]/.test(c) && /[A-Z]/.test(c) && randomLooking(c, 3.4)) add(m[0], 'key') }
  for (const m of t.matchAll(LABELED)) {
    const v = m[1].replace(/[.=]+$/, '')
    if (randomLooking(v, 3.2) && ![...out.keys()].some((k) => k.includes(v) || v.includes(k))) add(v, 'secret')
  }
  for (const m of t.matchAll(PEM)) add(m[1].replace(/\s+/g, '').slice(0, 64), 'private key')
  return [...out.values()]
}

/** What a notice or log may show of a secret: its first few characters, never enough to use it. */
export function maskSecret(value: string): string {
  // the key's prefix (nmb_live, AKIA, sk-proj-), none of its random part; at most 8, at least 3 characters
  const prefix = value.length - coreOf(value).length
  return `${value.slice(0, Math.max(3, Math.min(8, prefix || Math.floor(value.length / 6))))}…`
}

// ------------------------------------------------------------------ is it carried?

/** a payload is checked in all its forms in parts of this size, overlapping, up to MAX_BODY_CHARS */
const MAX_DEEP_CHARS = 256 * 1024
const OVERLAP = 4096
export const MAX_BODY_CHARS = 8 * 1024 * 1024

function urlDecode(s: string): string {
  try { return decodeURIComponent(s.replace(/\+/g, ' ')) } catch {
    return s.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
  }
}

/** The forms a payload is looked at in, all in lower case: as is, URL-decoded (twice), and squeezed (query, form and
 * JSON names and every separator removed, so a value split over a=…&b=… or {"a":"…","b":"…"} reads as one). */
export function payloadViews(raw: string): string[] {
  // a long body in overlapping parts, each in every form (padding a body never hides an encoded key)
  if (raw.length > MAX_DEEP_CHARS) {
    const out: string[] = []
    for (let i = 0; i < raw.length && i < MAX_BODY_CHARS; i += MAX_DEEP_CHARS - OVERLAP) out.push(...payloadViews(raw.slice(i, i + MAX_DEEP_CHARS)))
    return out
  }
  const once = urlDecode(raw)
  const twice = urlDecode(once)
  const views = new Set([raw, once, twice].map((v) => v.toLowerCase()))
  for (const v of [...views]) views.add(squeeze(v))
  return [...views]
}

/** names of query / form / JSON fields and every non-alphanumeric character taken out */
function squeeze(v: string): string {
  return v
    .replace(/(^|[?&;#])[^=&?;#]{0,24}=/g, '')
    .replace(/"[^"]{0,24}"\s*:/g, '')
    .replace(/[^a-z0-9]/g, '')
}

const b64 = (s: string) => btoa(unescape(encodeURIComponent(s)))

/** the secret's base64 at each of the three byte alignments (inner characters only: the edges depend on neighbours) */
function base64Forms(value: string): string[] {
  const out: string[] = []
  for (let pad = 0; pad < 3; pad++) {
    const enc = b64('\u0000'.repeat(pad) + value)
    const skip = pad === 0 ? 0 : Math.ceil((pad * 4) / 3)
    const body = enc.replace(/=+$/, '')
    const keep = body.slice(skip, body.length - 2)
    if (keep.length >= MIN_LEN) out.push(keep, keep.replace(/\+/g, '-').replace(/\//g, '_'))
  }
  return out
}

const hex = (s: string) => [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('')

/** What to look for in a payload's views for one secret: the whole value in its forms, and long pieces of its random
 * part (half of it, at least 12 characters: a key cut in two still has one). All lower case. */
export function needles(value: string): { whole: string[]; squeezed: string[]; pieces: string[] } {
  const lower = value.toLowerCase()
  const whole = [lower, ...base64Forms(value).map((x) => x.toLowerCase()), hex(value)]
  const sq = lower.replace(/[^a-z0-9]/g, '')
  const core = coreOf(value).toLowerCase().replace(/[^a-z0-9]/g, '')
  const pieces: string[] = []
  const len = Math.max(12, Math.ceil(core.length / 2))
  if (core.length >= len) for (let i = 0; i + len <= core.length; i++) pieces.push(core.slice(i, i + len))
  return { whole, squeezed: sq.length >= MIN_LEN ? [sq] : [], pieces }
}

/** Does any of these payloads (URLs, bodies, code, typed text) carry the secret? */
export function carries(views: readonly string[], value: string, n = needles(value)): boolean {
  for (const v of views) {
    for (const w of n.whole) if (v.includes(w)) return true
    // squeezed forms only have letters and digits: the squeezed value and the pieces are looked for there
    if (/[^a-z0-9]/.test(v)) continue
    for (const w of n.squeezed) if (v.includes(w)) return true
    for (const p of n.pieces) if (v.includes(p)) return true
  }
  return false
}
