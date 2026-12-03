// Text conflicts of the folder sync that wait for the AI to combine them (plan docs/AGENTS/plan/20261202-0756-terminal-
// project-git.md, "Applying a send" step 5; docs/decisions/20261202-folder-sync.md).
//
// - A send with text conflicts: the clean files are written at once, and the team file stays at each conflict. The
//   computer's commit is kept at refs/pending/<id>; the merged tree with the conflict markers is kept at
//   refs/pending-markers/<id> (so a prune never drops it). A sync_pending row lists each path with three blobs: the
//   team's (ours), the computer's (theirs) and the one with markers (merged).
// - That chat's turn reads the markers at chat:sync/<id>/<path> (server/src/sync/place.ts) and writes the combined file
//   into the team file with its usual edit tool.
// - The next sync (any call: link, changes, send; service.ts teamCommit) sees each conflict path combined: the team file
//   is gone, or it is not the team blob any more and holds no conflict marker. When every path of a row is combined,
//   the team-side commit is the merge (parents: main and the pending ref), the refs are deleted and the row is done.
//   Each send with text conflicts gets its own row; one combined write can close two rows on the same file.
// - Left 24 h (PENDING_MAX_MS): closePendingAsCopy. The team file stays, the computer's version becomes a conflict
//   copy (conflictCopyName, through TeamFiles as the sender), the refs are deleted, and the chat gets one step line.
//   The folder's restore (a later PR) closes open rows the same way (why 'restore').
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { AppContext } from '../context'
import { newId } from '../db'
import { getChatRuntime } from '../chat/runtime'
import { isSharedRow } from '../chat/chat-audience'
import { stepToOthers } from '../chat/turn'
import { publicStep, type StoredStep } from '../chat/store'
import { savableAsText } from '../team-files/service'
import { hashFile } from '../team-files/place'
import { personLocale } from '../files/media-text'
import type { GitRepo } from './tree'
import type { Root, SyncService } from './service'
import type { TextConflict } from './merge'

export const PENDING_MAX_MS = 24 * 3600_000

export interface PendingRow { id: string; root_id: string; user_id: string | null; chat_id: string | null; turn_id: string | null; ref: string; conflicts_json: string; created_at: string }

export const pendingRef = (id: string) => `refs/pending/${id}`
export const markersRef = (id: string) => `refs/pending-markers/${id}`
export const conflictsOf = (r: PendingRow): TextConflict[] => { try { return JSON.parse(r.conflicts_json) as TextConflict[] } catch { return [] } }

const COLS = 'id, root_id, user_id, chat_id, turn_id, ref, conflicts_json, created_at'

/** The open rows of a synced folder, oldest first. */
export function openPendingRows(ctx: AppContext, rootId: string): PendingRow[] {
  return ctx.db.query(`SELECT ${COLS} FROM sync_pending WHERE root_id = ? AND done_at IS NULL ORDER BY created_at, id`).all(rootId) as PendingRow[]
}

/** The open rows of a chat (chat:sync/). */
export function openPendingOfChat(ctx: AppContext, chatId: string): PendingRow[] {
  return ctx.db.query(`SELECT ${COLS} FROM sync_pending WHERE chat_id = ? AND done_at IS NULL ORDER BY created_at, id`).all(chatId) as PendingRow[]
}

/** Keep a send's text conflicts (see the header). Returns the row's id. */
export async function openPending(ctx: AppContext, repo: GitRepo, o: { rootId: string; userId: string; chatId: string; turnId: string | null; theirs: string; markersTree: string; conflicts: TextConflict[] }): Promise<string> {
  const id = newId()
  const markers = await repo.commit(o.markersTree, [], { name: o.userId, email: `${o.userId}@users.invalid` }, 'conflicts that wait to be combined')
  if (!(await repo.casRef(pendingRef(id), o.theirs, null)) || !(await repo.casRef(markersRef(id), markers, null))) throw new Error('folder sync: the pending refs could not be made')
  ctx.db.query('INSERT INTO sync_pending (id, root_id, user_id, chat_id, turn_id, ref, conflicts_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, o.rootId, o.userId, o.chatId, o.turnId, pendingRef(id), JSON.stringify(o.conflicts), new Date().toISOString())
  return id
}

/** A line that only conflict markers start (git's own: 7 characters and a space or the end of the line). */
export const hasMarkers = (text: string) => /^(<{7}|>{7})( |$)/m.test(text) && /^={7}$/m.test(text)

/**
 * The rows whose every conflict path is combined in the team folder now (see the header), with the computer's commit.
 * `now`: the team file's blob id per path (null: gone); `read`: its bytes.
 */
export async function combinedRows(repo: GitRepo, rows: readonly PendingRow[], now: (p: string) => string | null, read: (p: string) => Buffer | null): Promise<{ row: PendingRow; commit: string | null }[]> {
  const out: { row: PendingRow; commit: string | null }[] = []
  for (const row of rows) {
    const commit = await repo.ref(row.ref)
    // a row whose ref is gone (a crash between the two steps of a close): it is closed with no merge
    if (!commit) { out.push({ row, commit: null }); continue }
    const done = conflictsOf(row).every((c) => {
      const oid = now(c.path)
      if (oid === null) return true
      if (oid === c.ours) return false
      const b = read(c.path)
      return !!b && !hasMarkers(b.toString('utf8'))
    })
    if (done) out.push({ row, commit })
  }
  return out
}

/** Close a row: its refs are deleted, then done_at is set. */
export async function closeRow(ctx: AppContext, repo: GitRepo, row: PendingRow): Promise<void> {
  for (const ref of [row.ref, markersRef(row.id)]) await repo.run(['update-ref', '-d', ref], { okCodes: [1, 128] })
  ctx.db.query('UPDATE sync_pending SET done_at = ? WHERE id = ?').run(new Date().toISOString(), row.id)
}

/**
 * A row no one combined (24 h) or that a restore closes: the team file stays, the computer's version is written as a
 * conflict copy as the sender (a team file gone meanwhile gets the computer's version back: the edit wins), the refs
 * are deleted, and the chat gets one step line. Paths are relative to the synced folder.
 */
export async function closePendingAsCopy(sync: SyncService, root: Root, repo: GitRepo, row: PendingRow, why: 'expired' | 'restore'): Promise<{ path: string; copy: string }[]> {
  const kept: { path: string; copy: string }[] = []
  const ctx = sync.ctx
  const userId = row.user_id
  if (userId && ctx.db.query('SELECT 1 FROM users WHERE id = ?').get(userId)) {
    const tmp = path.join(ctx.config.dataDir, 'sync', 'tmp')
    fs.mkdirSync(tmp, { recursive: true, mode: 0o700 })
    for (const c of conflictsOf(row)) {
      try {
        const bytes = await repo.blob(c.theirs)
        const sha = crypto.createHash('sha256').update(bytes).digest('hex')
        const rel = `${root.folder}/${c.path}`
        const now = await hashFile(path.join(sync.teamRoot, rel)).catch(() => null)
        if (now === sha) continue
        const by = { turnId: null, tool: 'sync' }
        const text = savableAsText(c.path) && !bytes.includes(0) ? decode(bytes) : null
        let res
        if (text !== null) res = sync.files.save(userId, rel, text, null, by)
        else {
          const file = path.join(tmp, crypto.randomUUID())
          fs.writeFileSync(file, bytes, { mode: 0o600 })
          try { res = await sync.files.writeIfUnchanged(userId, rel, { file, sha256: sha }, null, by) } finally { fs.rmSync(file, { force: true }) }
        }
        kept.push({ path: c.path, copy: res.path.slice(root.folder.length + 1) })
      } catch (e) { ctx.log.warn('folder sync: a waiting conflict was not kept as a copy', { err: e, id: row.id }) }
    }
  }
  await closeRow(ctx, repo, row)
  if (kept.length) stepLine(ctx, row, root, kept, why)
  return kept
}

/** Close every row of this folder older than PENDING_MAX_MS (under the folder's lock). */
export async function expirePending(sync: SyncService, root: Root, repo: GitRepo, now = Date.now()): Promise<number> {
  let n = 0
  for (const row of openPendingRows(sync.ctx, root.row.id)) {
    if (now - Date.parse(row.created_at) < PENDING_MAX_MS) continue
    await closePendingAsCopy(sync, root, repo, row, 'expired')
    n++
  }
  return n
}

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
function decode(b: Uint8Array): string | null { try { return UTF8.decode(b) } catch { return null } }

const last = (p: string) => p.slice(p.lastIndexOf('/') + 1)

type L = 'ko' | 'en' | 'id' | 'ja' | 'es' | 'zh'
/** The step line in the six languages (the turn person's language, as the server's other step notices) */
const LINE: Record<'kept' | 'back' | 'plain' | 'former', Record<L, string>> = {
  kept: {
    en: "{person}'s changes to {file} are kept as {copy}.",
    ko: '{person}님이 {file}에서 바꾼 내용은 {copy}에 따로 남겼어요.',
    id: 'Perubahan {person} pada {file} disimpan sebagai {copy}.',
    ja: '{person}さんによる{file}の変更は{copy}として残しました。',
    es: 'Los cambios de {person} en {file} se guardan como {copy}.',
    zh: '{person}对{file}的修改已另存为{copy}。',
  },
  back: {
    en: "{person}'s version of {file} is back in the folder.",
    ko: '{file}: {person}님이 바꾼 내용을 폴더에 다시 넣었어요.',
    id: 'Versi {person} dari {file} dikembalikan ke folder.',
    ja: '{file}は{person}さんの版をフォルダーに戻しました。',
    es: 'La versión de {person} de {file} está de nuevo en la carpeta.',
    zh: '{file}已按{person}的版本放回文件夹。',
  },
  plain: {
    en: 'Changes from a computer are kept as a conflict copy.',
    ko: '컴퓨터에서 바꾼 내용을 충돌 사본으로 남겼어요.',
    id: 'Perubahan dari komputer disimpan sebagai salinan konflik.',
    ja: 'コンピューターでの変更を競合コピーとして残しました。',
    es: 'Los cambios de un equipo se guardan como copia en conflicto.',
    zh: '来自电脑的修改已另存为冲突副本。',
  },
  former: { en: 'Former member', ko: '이전 멤버', id: 'Mantan anggota', ja: '以前のメンバー', es: 'Antiguo miembro', zh: '前成员' },
}
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (all, k: string) => v[k] ?? all)

/** The step line words: "Raka's changes to index.html are kept as index (Conflict copy - Raka 2026-12-02 14.05).html." */
export function keptLine(person: string, kept: readonly { path: string; copy: string }[], locale: L = 'en'): string {
  const line = kept.map((k) => fill(LINE[k.copy === k.path ? 'back' : 'kept'][locale], { person, file: last(k.path), copy: last(k.copy) })).join(' ')
  return line.length > 500 ? `${line.slice(0, 497)}...` : line
}

/** One step line on the answer of the row's turn (or the chat's newest answer), shown to everyone in the chat: in a
 * shared chat the file names only to those who may see those paths (StoredStep.sv). */
function stepLine(ctx: AppContext, row: PendingRow, root: Root, kept: { path: string; copy: string }[], _why: 'expired' | 'restore') {
  if (!row.chat_id) return
  try {
    const rt = getChatRuntime(ctx)
    const msg = (row.turn_id
      ? ctx.db.query("SELECT id, steps FROM messages WHERE turn_id = ? AND role = 'assistant' AND chat_id = ? AND status != 'streaming' ORDER BY created_at DESC LIMIT 1").get(row.turn_id, row.chat_id)
      : null) as { id: string; steps: string | null } | null
      // never an answer still streaming: its turn writes its steps again at the end
      ?? ctx.db.query("SELECT id, steps FROM messages WHERE chat_id = ? AND role = 'assistant' AND status != 'streaming' ORDER BY created_at DESC LIMIT 1").get(row.chat_id) as { id: string; steps: string | null } | null
    if (!msg) return
    const chat = rt.store.chatRow(row.chat_id)
    if (!chat || chat.deleted_at) return
    const asker = (row.turn_id ? (ctx.db.query('SELECT user_id FROM turns WHERE id = ?').get(row.turn_id) as { user_id: string } | null)?.user_id : null) ?? chat.user_id
    const locale = personLocale(ctx.db, asker)
    const person = (ctx.db.query('SELECT name FROM users WHERE id = ?').get(row.user_id ?? '') as { name: string } | null)?.name ?? LINE.former[locale]
    const full = keptLine(person, kept, locale)
    const at = new Date().toISOString()
    const shared = isSharedRow(chat)
    const st: StoredStep = {
      id: `sync-${row.id}`, kind: 'tool', tool: 'sync', status: 'ok', startedAt: at, endedAt: at,
      label: shared ? LINE.plain[locale] : full,
      ...(shared ? { sv: { label: full, paths: kept.flatMap((k) => [`${root.folder}/${k.path}`, `${root.folder}/${k.copy}`]) } } : {}),
    }
    let steps: StoredStep[] = []
    try { steps = JSON.parse(msg.steps ?? '[]') as StoredStep[] } catch { steps = [] }
    if (!Array.isArray(steps)) steps = []
    steps.push(st)
    ctx.db.query('UPDATE messages SET steps = ? WHERE id = ?').run(JSON.stringify(steps), msg.id)
    const own: StoredStep = st.sv ? { ...publicStep(st), label: st.sv.label } : st
    rt.hub.publish(asker, { type: 'message.step', data: { chatId: row.chat_id, messageId: msg.id, step: own } })
    stepToOthers(rt, row.chat_id, msg.id, asker, st)
  } catch (e) { ctx.log.warn('folder sync: the step line of a kept conflict was not written', { err: e, id: row.id }) }
}
