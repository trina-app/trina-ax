// Export (design tab 6 "내보내기"): chats as Markdown, memories as CSV, the team folder as is — so a team can move to
// another product. One .tar.zst (optionally age-encrypted with a password: .tar.zst.age, opens with `age -d`) written
// to users/<owner>/exports/ in the team folder. Component G.
//
// Privacy: nobody, the owner included, reads other people's conversations or memories (tab 1/7), so chats and
// memories are the requesting owner's own; the files part is the team folder without .system/, without other
// people's private users/<id>/ folders (tab 6 "내보내기") and without earlier exports.
import fsp from 'node:fs/promises'
import path from 'node:path'
import type { Database } from 'bun:sqlite'
import { PRODUCT, UserId } from '@mycel/shared'
import { DEFAULT_LOCALE, type Locale } from '@mycel/shared/api'
import { walkTree } from './manifest'
import { inZone } from '../policy/zone'
import { ageEncrypt, writeAtomic, zstdCompress } from './streams'
import { tarStream, type TarEntryInput } from './tar'
import { dbQuoteStore, quoteFor, quotePreview } from '../chat/reply-quote'
import { tr } from '../chat/i18n'

export interface ExportRequest {
  ownerId: string
  /** language of the Markdown headings (the person exporting) */
  locale?: Locale
  what: ('chats' | 'memories' | 'files')[]
  password?: string
  /** hides the person's stored connection secrets (integrations/connections/redact.ts) in the chat titles: the file
   * names and the headings (QA SEC-16, B-W5-1). A title made before the fix can still hold one in the database. */
  hide?: (text: string) => string
  /** a path inside a team project (projects/<name>/…) goes in only while the person reads it, as the Files tree judges
   * it (docs/DECISIONS.md "Project contents only for members": the owner reads a project only as a member); without
   * this, none does */
  readable?: (rel: string) => boolean
  /** a shared project chat the person made goes in only while they still see its project (chat/shared.ts); without
   * this, none does */
  sharedVisible?: (chatId: string) => boolean
  /** a shared project chat's answers hidden from the person (chat/shared-answers.ts): one line each in the Markdown.
   * Without this, every answer of a shared chat is that line */
  sharedWithheld?: (chatId: string) => ReadonlySet<string>
}

export interface ChatRow { id: string; title: string; created_at: string; updated_at: string; engine: string; active_leaf_id: string | null; shared_at?: string | null }
export interface MsgRow { id: string; parent_id: string | null; role: 'user' | 'assistant'; content: string; created_at: string; status: string; engine: string | null; model: string | null; attachments?: string
  /** a people message of a shared chat (chat/people-messages.ts): who wrote it, to the people there (not to the AI), and
   * the names of its files kept with the chat (a team folder file is counted, not named: each person sees those by their
   * own access) */
  people?: { author: string; files?: string[]; teamFiles?: number } }

const enc = (s: string) => Buffer.from(s, 'utf8')

function slug(s: string): string {
  const t = s.normalize('NFC').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  return t || 'chat'
}

/** The visible path of a chat: from the active leaf up through parent_id; all messages by time when there is no tree. */
export function chatPath(rows: MsgRow[], activeLeaf: string | null): MsgRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]))
  if (activeLeaf && byId.has(activeLeaf)) {
    const out: MsgRow[] = []
    const seen = new Set<string>()
    let cur: MsgRow | undefined = byId.get(activeLeaf)
    while (cur && !seen.has(cur.id)) { seen.add(cur.id); out.unshift(cur); cur = cur.parent_id ? byId.get(cur.parent_id) : undefined }
    return out
  }
  return [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at))
}

export const MD_WORDS: Record<Locale, { untitled: string; user: string; withheld: string; people: string; files: string; teamFiles: string }> = {
  ko: { untitled: '(제목 없음)', user: '사용자', withheld: '(볼 수 없는 자료를 참고한 답이라 가려졌어요)', people: '사람들에게', files: '첨부', teamFiles: '팀 폴더 파일 %n개' },
  en: { untitled: '(untitled)', user: 'User', withheld: "(Hidden: this answer used material you can't open)", people: 'to people', files: 'Attached', teamFiles: '%n team folder file(s)' },
  id: { untitled: '(tanpa judul)', user: 'Pengguna', withheld: '(Disembunyikan: jawaban ini memakai materi yang tidak bisa Anda buka)', people: 'untuk orang-orang', files: 'Lampiran', teamFiles: '%n file folder tim' },
  ja: { untitled: "（無題）", user: "ユーザー", withheld: "（開けない資料を参照した回答のため表示されません）", people: "人へ", files: "添付", teamFiles: "チームフォルダのファイル%n件" },
  es: { untitled: "(sin título)", user: "Usuario", withheld: "(Oculta: esta respuesta usó material que usted no puede abrir)", people: "a las personas", files: "Adjuntos", teamFiles: "%n archivo(s) de la carpeta del equipo" },
  zh: { untitled: "（无标题）", user: "用户", withheld: "（已隐藏：这条回答使用了你无法打开的资料）", people: "发给其他人", files: "附件", teamFiles: "团队文件夹中的%n个文件" },
}

/** One chat as Markdown, headings in the language of the person exporting. `withheld`: answers hidden from them (a
 * shared chat's, chat/shared-answers.ts): one line each, no model or content. */
export function chatMarkdown(chat: ChatRow, msgs: MsgRow[], locale: Locale = DEFAULT_LOCALE, withheld: (id: string) => boolean = () => false): string {
  const w = MD_WORDS[locale] ?? MD_WORDS.en
  const lines = [`# ${chat.title || w.untitled}`, '', `- created: ${chat.created_at}`, `- updated: ${chat.updated_at}`, `- engine: ${chat.engine}`, '']
  for (const m of msgs) {
    if (m.role === 'assistant' && withheld(m.id)) { lines.push(`## AI · ${m.created_at}`, '', w.withheld, ''); continue }
    if (m.people) {
      const files = [...(m.people.files ?? []), ...(m.people.teamFiles ? [w.teamFiles.replace('%n', String(m.people.teamFiles))] : [])]
      lines.push(`## ${m.people.author} (${w.people}) · ${m.created_at}`, '', ...(m.content ? [m.content, ''] : []), ...(files.length ? [`${w.files}: ${files.join(', ')}`, ''] : []))
      continue
    }
    lines.push(`## ${m.role === 'user' ? w.user : 'AI'} · ${m.created_at}${m.model ? ` · ${m.model}` : ''}${m.status !== 'done' ? ` · (${m.status})` : ''}`, '', m.content, '')
  }
  return lines.join('\n')
}

const csvCell = (s: string) => /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s

export function memoriesCsv(rows: { id: string; text: string; created_at: string; source_chat_id: string | null }[]): string {
  return '﻿' + ['id,text,created_at,source_chat_id', ...rows.map((r) => [r.id, r.text, r.created_at, r.source_chat_id ?? ''].map(csvCell).join(','))].join('\r\n') + '\r\n'
}

/**
 * Folders of the team folder the export leaves out: .system/, the owner's earlier exports and every OTHER person's
 * users/<id>/ (design tab 6 "내보내기": other people's private folders are not exported; the owner's own is).
 */
export async function exportExcludes(teamRoot: string, ownerId: string): Promise<string[]> {
  const out = [PRODUCT.systemDir, `users/${ownerId}/exports`]
  let names: string[] = []
  try { names = await fsp.readdir(path.join(teamRoot, 'users')) } catch {}
  for (const n of names) if (n !== ownerId) out.push(`users/${n}`)
  return out
}

/** A people message's files for its export line: names of the files kept with the chat, a count of team folder files. */
function peopleFiles(raw: string): { files?: string[]; teamFiles?: number } {
  let list: unknown
  try { list = JSON.parse(raw) } catch { return {} }
  if (!Array.isArray(list) || !list.length) return {}
  const items = list.filter((a): a is { name?: unknown; source?: unknown } => !!a && typeof a === 'object')
  const files = items.filter((a) => a.source !== 'team' && typeof a.name === 'string').map((a) => String(a.name).replace(/[\r\n]+/g, ' '))
  const team = items.filter((a) => a.source === 'team').length
  return { ...(files.length ? { files } : {}), ...(team ? { teamFiles: team } : {}) }
}

/** What decides which chats of a person an export holds (the owner's export here, and every member's own export,
 * system/my-export.ts): one rule for both. */
export type OwnChatsRequest = Pick<ExportRequest, 'ownerId' | 'hide' | 'sharedVisible' | 'sharedWithheld' | 'locale'>

/**
 * The person's own chats, one at a time (a long history is never all in memory): only chats they made
 * (`chats.user_id`), not deleted, a shared project chat only while they still see its project. Never a chat of
 * somebody else, also not one shared with them. The title comes with stored secrets hidden (QA SEC-16); `msgs` is the
 * visible path of the chat; `withheld` says which answers are hidden from the person (one line each, no content).
 */
export function* ownChats(db: Database, req: OwnChatsRequest): Generator<{ chat: ChatRow; msgs: MsgRow[]; withheld: (id: string) => boolean }> {
  const chats = (db.query('SELECT id, title, created_at, updated_at, engine, active_leaf_id, shared_at FROM chats WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at, id').all(req.ownerId) as ChatRow[])
    .filter((c) => !c.shared_at || !!req.sharedVisible?.(c.id))
  const q = db.query('SELECT id, parent_id, role, content, created_at, status, engine, model, attachments, reply_kind, reply_id, reply_quote FROM messages WHERE chat_id = ?')
  // the chat's people messages (chat/people-messages.ts), by time with the conversation, marked as people's words; a
  // deleted one is left out, and so is a comment under an answer hidden from the person (its answer_id)
  const pq = db.query('SELECT p.id, p.answer_id, p.content, p.created_at, p.reply_kind, p.reply_id, p.reply_quote, p.attachments, COALESCE(u.name, p.author_id, \'?\') AS author FROM chat_people_messages p LEFT JOIN users u ON u.id = p.author_id WHERE p.chat_id = ? AND p.deleted_at IS NULL ORDER BY p.created_at, p.id')
  const quotes = dbQuoteStore(db)
  const L = req.locale ?? DEFAULT_LOCALE
  const others = db.query("SELECT 1 FROM messages WHERE chat_id = ? AND role = 'user' AND author_id IS NOT NULL AND author_id <> ? LIMIT 1")
  const hide = req.hide ?? ((t: string) => t)
  for (const raw of chats) {
    const chat = { ...raw, title: hide(raw.title) }
    // a shared chat, or one others wrote in before it stopped being shared (chat/shared.ts severalAuthors): the
    // answers hidden from the person are one line (without the check, every answer is)
    const hidden = chat.shared_at || others.get(chat.id, req.ownerId) ? req.sharedWithheld?.(chat.id) ?? null : undefined
    const withheld = hidden === undefined ? () => false : (id: string) => !hidden || hidden.has(id)
    // a quote-reply as the person sees it now (chat/reply-quote.ts: an answer hidden from them, a deleted message)
    type Q = { reply_kind?: string | null; reply_id?: string | null; reply_quote?: string | null }
    const quoted = (r: Q, text: string) => {
      const x = r.reply_kind || r.reply_quote ? quoteFor(db, quotes, chat.id, r, req.ownerId, withheld) : undefined
      return x ? `> ↩ ${quotePreview(x, { withheld: tr('replyQuoteWithheld', L), deleted: tr('replyQuoteDeleted', L) })}\n\n${text}` : text
    }
    const path = (chatPath(q.all(chat.id) as (MsgRow & Q)[], chat.active_leaf_id) as (MsgRow & Q)[]).map((m) => (m.role === 'user' ? { ...m, content: quoted(m, m.content) } : m))
    const people = (pq.all(chat.id) as ({ id: string; answer_id: string | null; content: string; created_at: string; author: string; attachments: string } & Q)[])
      .filter((p) => !p.answer_id || !withheld(p.answer_id))
      .map((p): MsgRow => ({ id: p.id, parent_id: null, role: 'user', content: quoted(p, p.content), created_at: p.created_at, status: 'done', engine: null, model: null, people: { author: p.author, ...peopleFiles(p.attachments) } }))
    const msgs: MsgRow[] = []
    let i = 0
    for (const m of path) { while (i < people.length && people[i]!.created_at < m.created_at) msgs.push(people[i++]!); msgs.push(m) }
    while (i < people.length) msgs.push(people[i++]!)
    yield { chat, msgs, withheld }
  }
}

export async function runExport(db: Database, teamRoot: string, req: ExportRequest, progress: (f: number | null, msg: string) => void = () => {}): Promise<{ path: string; size: number }> {
  if (!UserId.safeParse(req.ownerId).success) throw new Error('bad owner id')
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const relDir = `users/${req.ownerId}/exports`
  const name = `${PRODUCT.id}-export-${stamp}.tar.zst${req.password ? '.age' : ''}`
  const root = `export-${stamp}`
  const walked = req.what.includes('files') ? await walkTree(teamRoot, { exclude: await exportExcludes(teamRoot, req.ownerId) }) : null
  // every path inside a team project judged on its own (a folder inside one the person cannot read stays out too)
  const keep = (rel: string) => !inZone(rel) || !!req.readable?.(rel)
  const tree = walked ? { files: walked.files.filter((f) => keep(f.rel)), dirs: walked.dirs.filter((d) => keep(d.rel)) } : null
  const total = tree ? tree.files.reduce((a, f) => a + f.size, 0) || 1 : 1

  // entries are produced one at a time while the archive is written: a long chat history is never all in memory
  async function* entries(): AsyncGenerator<TarEntryInput> {
    yield { name: root, type: 'dir' }
    if (req.what.includes('chats')) {
      progress(0.05, 'chats')
      yield { name: `${root}/chats`, type: 'dir' }
      const used = new Set<string>()
      for (const { chat: c, msgs, withheld } of ownChats(db, req)) {
        let base = `${c.created_at.slice(0, 10)} ${slug(c.title)}`
        if (used.has(base)) base += ` ${c.id.slice(-6)}`
        used.add(base)
        yield { name: `${root}/chats/${base}.md`, type: 'file', data: enc(chatMarkdown(c, msgs, req.locale, withheld)) }
      }
    }
    if (req.what.includes('memories')) {
      progress(0.1, 'memories')
      const rows = db.query('SELECT id, text, created_at, source_chat_id FROM memories WHERE user_id = ? ORDER BY created_at').all(req.ownerId) as { id: string; text: string; created_at: string; source_chat_id: string | null }[]
      yield { name: `${root}/memories.csv`, type: 'file', data: enc(memoriesCsv(rows)) }
    }
    if (tree) {
      progress(0.15, 'files')
      yield { name: `${root}/files`, type: 'dir' }
      for (const d of tree.dirs) yield { name: `${root}/files/${d.rel}`, type: 'dir', mode: d.mode, mtimeMs: d.mtimeMs }
      for (const f of tree.files) yield { name: `${root}/files/${f.rel}`, type: 'file', source: f.abs }
    }
  }
  let done = 0
  const tar = tarStream(entries(), (w) => { if (w.name.startsWith(`${root}/files/`)) { done += w.size; progress(0.15 + 0.8 * Math.min(1, done / total), 'files') } })
  const out = req.password ? ageEncrypt(zstdCompress(tar), req.password) : zstdCompress(tar)
  const dir = path.join(teamRoot, relDir)
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 })
  const w = await writeAtomic(out, path.join(dir, name), 0o600)
  progress(1, 'done')
  return { path: `${relDir}/${name}`, size: w.size }
}
