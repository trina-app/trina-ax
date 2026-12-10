// A password, code, API key or token the person gave in the chat and the AI typed into a web page
// (docs/decisions/20261130-browser-like-claude.md). The AI types it like Claude does; what the server keeps of it is
// hygiene: from that call on, the value joins the turn's redactor (chat/turn.ts addTypedSecrets), so the answer, its
// steps and audit lines, a file the AI writes and later browser results of the turn show HIDDEN in its place. The
// person's own message keeps what they wrote (their chat, as in Claude); step records keep typed text only as its
// length anyway (step-record.ts TYPED_ARG).
//
// Which typed values count: one the person gave as a secret, that is one in their own recent messages of this chat that
// is shaped like a key (secrets.ts) or long and generated-looking, or that follows a word naming a secret ("password",
// "비밀번호", "code", "인증번호", "API key", …) within a few words. A search term or a name they typed stays as it is.
import { findLikelySecrets, findSecrets, looksRandom } from '@mycel/shared'
import { hideWith, MIN_SECRET } from '../integrations/connections/hide'
import { redactorOf, type Redactor } from '../integrations/connections/redact'

/** the shortest and longest value taken (a 4-digit PIN; a long token) */
const MIN = 4
const MAX = 2048
/** characters before the value in the person's message where a secret word counts */
const WINDOW = 24
/** words that name a secret, in the app's languages (not inside a longer word) */
const SECRET_WORD = /(?<![A-Za-z0-9])(?:passwords?|passwd|passcodes?|pass|pw|pwd|pins?|otp|2fa|mfa|codes?|tokens?|keys?|secrets?|credentials?)(?![A-Za-z0-9])|비밀번호|비번|암호|패스워드|인증\s?번호|인증\s?코드|코드|토큰|키|시크릿|パスワード|暗証番号|コード|トークン|キー|密码|口令|验证码|密钥|令牌|contraseñas?|claves?|códigos?|kata\s?sandi|sandi|kode|kunci/i

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The text a browser call types into a page: computer `type`, form_input's value, the same inside a batch. */
export function typedValues(tool: string, args: unknown): string[] {
  if (!isObj(args)) return []
  if (tool === 'computer') return args.action === 'type' && typeof args.text === 'string' ? [args.text] : []
  if (tool === 'form_input') return typeof args.value === 'string' ? [args.value] : []
  if (tool === 'browser_batch' && Array.isArray(args.actions)) return args.actions.filter(isObj).flatMap((a) => (typeof a.name === 'string' ? typedValues(a.name, a.input) : []))
  return []
}

/** Is this value one the person gave as a secret in one of their messages? */
function givenAsSecret(v: string, messages: readonly string[]): boolean {
  for (const m of messages) {
    let at = m.indexOf(v)
    while (at >= 0) {
      // the whole value, not a piece of a longer word
      const before = m[at - 1] ?? ' '
      const after = m[at + v.length] ?? ' '
      if (!/[A-Za-z0-9]/.test(before) && !/[A-Za-z0-9]/.test(after)) {
        if (SECRET_WORD.test(m.slice(Math.max(0, at - WINDOW), at))) return true
        if (/^\S+$/.test(v) && (looksRandom(v) || findSecrets(v).some((s) => s.end - s.start >= v.length - 2))) return true
      }
      at = m.indexOf(v, at + 1)
    }
  }
  return false
}

/** The typed values that the person gave as secrets (see the top of this file), each once. */
export function secretsGiven(typed: readonly string[], messages: readonly string[]): string[] {
  const out = new Set<string>()
  for (const raw of typed) {
    const v = raw.trim()
    if (v.length < MIN || v.length > MAX || /\n/.test(v)) continue
    // a provider key or token shape typed anywhere: hidden whether or not the person's message says so
    if (findLikelySecrets(v).some((s) => s.end - s.start >= v.length - 2)) { out.add(v); continue }
    if (givenAsSecret(v, messages)) out.add(v)
  }
  return [...out]
}

/** how many of the person's own newest messages in the chat are looked at ("the one I gave you" earlier) */
const RECENT = 50

/** The person's own newest messages in this chat (a shared chat: only theirs; another person's words never count). */
export function ownRecentMessages(db: { query(sql: string): { all(...a: unknown[]): unknown[] } }, chatId: string, userId: string): string[] {
  const rows = db.query("SELECT content FROM messages WHERE chat_id = ? AND role = 'user' AND (author_id IS NULL OR author_id = ?) ORDER BY created_at DESC LIMIT ?").all(chatId, userId, RECENT) as { content: string | null }[]
  return rows.map((r) => r.content ?? '').filter(Boolean)
}

const escapeRe = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The turn's redactor with the typed secrets added: a value of MIN_SECRET or more in every form the stored keys get
 * (redactorOf), a shorter one (a 6-digit code, a short password) as written, never inside a longer word or number.
 * Throws as redactorOf does (SecretTooLarge): the caller keeps the stored redactor then. */
export function redactorWithTyped(stored: Redactor, typed: readonly string[]): Redactor {
  if (stored.withheld || !typed.length) return stored
  const long = typed.filter((v) => v.length >= MIN_SECRET)
  const base = long.length ? redactorOf([...stored.values, ...long]) : stored
  const short = typed.filter((v) => v.length < MIN_SECRET)
  if (!short.length) return base
  const res = [...base.res, ...short.map((v) => new RegExp(`(?<![A-Za-z0-9])${escapeRe(v)}(?![A-Za-z0-9])`, 'g'))]
  return { hide: (s) => (s ? hideWith(res, s) : s), values: [...base.values, ...short], res }
}

/** how many words after a word naming a secret are looked at for its value ("my password for it is X") */
const WORDS_AFTER = 4
/** the words that name only a secret (a password, a PIN, a one-time code): a value after them in a message counts even
 * when the AI never types it. Bare "code", "key", "token" are left out here: in ordinary chats they name much else
 * ("error code 4F2", "the code is in src/app.ts"); a key-shaped value is found by its shape anyway. */
// (a word inside a generated run counts as no word: '_' or '-' before it, '_' after it, as base64url ids have them:
// "DYC9H_Pin-P2Mfu…" once took the rest for a PIN in the merge queue)
const STRONG_WORD = /(?<![A-Za-z0-9_-])(?:passwords?|passwd|passcodes?|pwd|pins?|otp|2fa|mfa|one-time\s?code|verification\s?code|security\s?code)(?![A-Za-z0-9_])|비밀번호|비번|암호|패스워드|인증\s?번호|인증\s?코드|パスワード|暗証番号|認証コード|密码|口令|验证码|contraseñas?|código\s+de\s+verificación|kata\s?sandi|kode\s+(?:otp|verifikasi)/giu
const SECRET_WORD_G = STRONG_WORD
/** a token that is an address, a domain or an e-mail: never the secret itself */
const ADDRESS = /^(?:https?:\/\/|www\.)|@|^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+$/u
const trimEnd = (t: string) => t.replace(/[.,;:。、)\]」』]+$/u, '')

/** a word that starts a long run of letters, digits, '-' and '_' (a base64url id: "pin-bp-IOA4_ULzZsQbo8GkL") is part of
 * the run, not a word naming a secret; a real "pin-1234" or "password:x" is shorter or has another character */
const GENERATED_RUN = 16
function insideGeneratedRun(m: string, at: number, len: number): boolean {
  let a = at
  while (a > 0 && /[A-Za-z0-9_-]/.test(m[a - 1]!)) a--
  let b = at + len
  while (b < m.length && /[A-Za-z0-9_-]/.test(m[b]!)) b++
  return b - a >= GENERATED_RUN && b > at + len && /[-_]/.test(m[at + len]!)
}

/**
 * The secrets the person gave in their own messages (within a few words after a word naming a secret, the first token
 * with a digit or a symbol that is not an address; or a key-shaped span), each once: the turn's redactor hides them in
 * the answer, the steps and the audit, also in a later turn of the chat ("the one I gave you"). A plain word after such a
 * word ("code review", "key points") is not one.
 */
export function givenSecrets(messages: readonly string[]): string[] {
  const out = new Set<string>()
  for (const m of messages) {
    for (const x of m.matchAll(SECRET_WORD_G)) {
      if (insideGeneratedRun(m, x.index!, x[0].length)) continue
      const rest = m.slice(x.index! + x[0].length, x.index! + x[0].length + 200)
      const tokens = rest.split(/[\s"'“”‘’(<>\[]+/u).filter(Boolean).slice(0, WORDS_AFTER)
      for (const raw of tokens) {
        const t = trimEnd(raw.replace(/^[:=：]+/u, ''))
        if (t.length < MIN || t.length > MAX || ADDRESS.test(t)) continue
        if (!/[0-9]|[^\p{L}\p{N}]/u.test(t)) continue
        out.add(t)
        break
      }
    }
    // a span may start with its label ("Bearer …", "password: …"): only the value itself
    for (const sp of findLikelySecrets(m)) {
      const v = trimEnd(m.slice(sp.start, sp.end).trim().split(/\s+/).pop() ?? '').replace(/^[:=：]+/u, '')
      if (v.length >= MIN) out.add(v)
    }
  }
  return [...out]
}
