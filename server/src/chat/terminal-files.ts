// terminal_files on the server (docs/decisions/20261201-terminal-shared-heavy-jobs.md; input: shared/src/terminal-tools.ts
// TerminalFilesInput, the desktop's form TerminalFilesCall). The smallest way across between the team and the chat's
// folder on the person's computer, for heavy work run there (a video render, a build):
//   - `in`: team files (or files sent in this chat) read and checked as the person exactly as file_upload does
//     (chat/browser-upload.ts prepareBrowserUpload: read permission, the safety check, the stored keys, the shared chat's
//     file-read card, at most BROWSER_UPLOAD_MAX_FILES / _BYTES); the desktop gets file_upload's single-use download
//     tickets (realtime/browser-uploads.ts), asks on its bar and writes each with `wx`.
//   - `out`: paths in that folder; the desktop gets single-use upload tickets (realtime/terminal-out.ts), asks on its bar
//     and sends each file once (PUT /api/terminal/files/:ticket). When the call's result comes, each file received is
//     saved where this chat saves files, through placeProduced with every check a produced file gets there: in a chat
//     shared with people, attached to the answer (chat:files/, which everyone in it opens); in a shared project chat,
//     the project's folder; otherwise the person's own folder (users/<id>/). Never over a file: a taken name gets " (2)".
//     Where more people would see it than the person, the wider-audience card asks first (their Always holds).
import fs from 'node:fs'
import path from 'node:path'
import { TERMINAL_FILES_MAX, TERMINAL_FILES_OUT_MAX_BYTES, type BrowserResult } from '@mycel/shared/api'
import { chatFilePath } from '@mycel/shared/places'
import { placeProduced } from '../tools/make-file'
import { componentC } from '../team-files/component'
import { freeName } from '../team-files/place'
import { authorize } from '../policy/authorize'
import { Denied, ToolError } from '../policy/errors'
import { badSegment } from '../policy/names'
import { inAnySkills } from '../skills/guard'
import { PLACE_WORDS } from '../files/places'
import type { OutReceived } from '../realtime/terminal-out'
import { BUSY_TEXT, prepareBrowserUpload, type UploadFileReady } from './browser-upload'
import { toolContext } from './tools'
import type { ReadSource } from './read-scope'
import { instructionLike, type TurnExec } from './turn'

/** A path in the chat's folder on the computer the AI may name for `out`: relative, no `..`, no hidden part, never
 * node_modules or .git at any depth (the desktop checks again, with the real path). The reason, or null. */
const APP_DATA = new Set(['library', 'appdata', 'application support'])
export function outPathRefusal(p: string): string | null {
  if (!p.trim() || p.length > 1200) return 'an empty or too long path'
  if (/[\u0000-\u001f\u007f]/.test(p)) return 'a path with control characters'
  if (p.startsWith('/') || p.startsWith('~') || /^[A-Za-z]:/.test(p) || p.includes('\\')) return 'not a path relative to the chat\'s folder'
  const segs = p.split('/').filter((s) => s !== '' && s !== '.')
  if (!segs.length) return 'not a file'
  if (segs.some((s) => s === '..')) return 'a path that leaves the chat\'s folder'
  if (segs.some((s) => s.startsWith('.'))) return 'a hidden file or folder'
  if (segs.some((s) => s.toLowerCase() === 'node_modules' || s.toLowerCase() === '.git')) return 'node_modules or .git'
  // an app's own data (keychains, cookies, settings): never, in any folder (security review of #919)
  if (segs.some((s) => APP_DATA.has(s.toLowerCase()))) return 'an app\'s own data (Library, AppData, Application Support)'
  return null
}

export type FilesPlan =
  | { refused: string; summary: string }
  | { dir: 'in'; files: UploadFileReady[]; prepare: (callId: string, deadline: number, windowId: string) => Record<string, unknown> | string }
  | { dir: 'out'; paths: string[]; prepare: (callId: string, deadline: number, windowId: string) => Record<string, unknown> | string; folder: () => string | null }

/** The call's files checked before anything goes to the desktop (a refusal: nothing is sent). */
export async function planTerminalFiles(exec: TurnExec, args: Record<string, unknown>): Promise<FilesPlan> {
  const { rt, spec } = exec
  const hasIn = args.in !== undefined, hasOut = args.out !== undefined
  if (hasIn === hasOut) return { refused: 'Nothing was copied: give exactly one of in (team files to copy to the computer) or out (files of the chat\'s folder on the computer to bring into the team).', summary: 'terminal_files -> refused (in or out)' }
  const list = hasIn ? args.in : args.out
  if (!Array.isArray(list) || !list.length || list.some((f) => typeof f !== 'string')) return { refused: `Nothing was copied: ${hasIn ? 'in' : 'out'} must be a list of 1 to ${TERMINAL_FILES_MAX} paths.`, summary: 'terminal_files -> refused (bad list)' }
  if (list.length > TERMINAL_FILES_MAX) return { refused: `Nothing was copied: one call copies at most ${TERMINAL_FILES_MAX} files, and this one names ${list.length}. Copy fewer at a time.`, summary: 'terminal_files -> refused (too many)' }
  if (hasIn) {
    // file_upload's own read and checks, as the person of this turn (its words say "attached": the AI hears "copied")
    const got = await prepareBrowserUpload(exec, { files: list }, 'terminal_files')
    if ('refused' in got) return { refused: got.refused.replace(/^Nothing was attached/, 'Nothing was copied'), summary: got.summary.replace(/^file_upload/, 'terminal_files') }
    const files = got.files
    return {
      dir: 'in', files,
      prepare: (callId, deadline, windowId) => {
        const ids = rt.relay.uploads.issue(files.map((f) => ({ userId: spec.userId, windowId, callId, name: f.name, bytes: f.bytes, sha256: f.sha256, expiresAt: deadline, recheck: f.recheck })))
        if (!ids) return BUSY_TEXT.replace(/^Nothing was attached/, 'Nothing was copied')
        return { in: files.map((f, i) => ({ name: f.name, ticket: ids[i]!, size: f.bytes.length, sha256: f.sha256 })) }
      },
    }
  }
  const paths = (list as string[]).map((p) => p.trim())
  for (const p of paths) {
    const why = outPathRefusal(p)
    if (why) return { refused: `Nothing was copied: "${p.slice(0, 200)}" is ${why}. Give paths inside the chat's folder on the computer, relative to it (e.g. "out/video.mp4").`, summary: 'terminal_files -> refused (bad out path)' }
  }
  if (new Set(paths).size !== paths.length) return { refused: 'Nothing was copied: the same file is named more than once. Name each file once.', summary: 'terminal_files -> refused (named twice)' }
  let made: string | null = null
  return {
    dir: 'out', paths,
    folder: () => made,
    prepare: (callId, deadline, windowId) => {
      const base = path.join(rt.ctx.engineConfig.dataDir, 'work')
      fs.mkdirSync(base, { recursive: true, mode: 0o700 })
      made = fs.mkdtempSync(path.join(base, 'terminal-out-'))
      const ids = rt.relay.terminalOut.issue(made, paths.map((p) => ({ userId: spec.userId, windowId, callId, path: p, expiresAt: deadline })))
      return { out: paths.map((p, i) => ({ path: p, ticket: ids[i]! })) }
    },
  }
}

const mb = (n: number) => (n / 1024 ** 2).toFixed(1)
const fileLink = (p: string) => `[${p.split('/').pop()}](/files/view?path=${encodeURIComponent(p)})`

/** Where `out` files of this chat land: the chat (a chat shared with people), the shared project's folder, or the
 * person's own folder. */
export function outPlace(exec: TurnExec): { kind: 'chat' } | { kind: 'folder'; folder: string; own: boolean } {
  if (exec.shared?.kind === 'people') return { kind: 'chat' }
  if (exec.shared?.kind === 'project' && exec.shared.project.folder_path && !exec.shared.project.trashed_with) return { kind: 'folder', folder: exec.shared.project.folder_path.replace(/\/+$/, ''), own: false }
  return { kind: 'folder', folder: `users/${exec.spec.userId}`, own: true }
}

/** One received file saved where this chat saves files: the saved path, or the reason it was not. */
async function saveOne(exec: TurnExec, r: OutReceived, source: ReadSource[]): Promise<{ ok: true; path: string; size: number; link: string } | { ok: false; why: string }> {
  const { rt } = exec
  const name = r.path.split('/').filter(Boolean).pop()!.normalize('NFC')
  const bad = badSegment(name)
  if (bad) return { ok: false, why: `'${name}' cannot be a file name here: ${bad}` }
  if (instructionLike(name)) return { ok: false, why: `'${name}' is named like an instruction file the AI follows (CLAUDE.md, AGENTS.md, GEMINI.md, SKILL.md)` }
  if (r.size > TERMINAL_FILES_OUT_MAX_BYTES) return { ok: false, why: 'larger than 100 MB' }
  if (rt.files.quarantine.hasHash(r.sha256)) return { ok: false, why: 'the team\'s safety check holds this file' }
  const place = outPlace(exec)
  const call = { tool: 'terminal_files', args: { out: [r.path] } }
  const tc = toolContext(exec, exec.files, call).files
  const c = { ...tc, confirmWidening: (t: string, s: string[], b?: string) => exec.confirmWidening(t, s, b, call, source) }
  let target: string
  if (place.kind === 'chat') {
    if (exec.hiddenFromLater) return { ok: false, why: PLACE_WORDS.hiddenTurn }
    target = `chat:files/${name}`
  } else {
    target = `${place.folder}/${name}`
    if (inAnySkills(target)) return { ok: false, why: 'files are not put in a skills folder' }
    try {
      const w = authorize(rt.files.fx, rt.files.rules(), exec.livePrincipal(), target, 'write', { createDirs: true })
      // the person's own folder: a taken name gets "name (2).ext" (elsewhere placeProduced keeps a file the answer did
      // not read and saves the copy next to it)
      if (place.own) {
        const dirAbs = path.join(rt.files.fx.root, ...w.segs.slice(0, -1))
        if (w.exists || fs.existsSync(path.join(dirAbs, w.segs.at(-1)!))) target = [...w.segs.slice(0, -1), freeName(dirAbs, w.segs.at(-1)!)].join('/')
        else target = w.rel
      }
    } catch (e) {
      if (e instanceof Denied || e instanceof ToolError) return { ok: false, why: e.message }
      throw e
    }
    const no = await exec.confirmWidening(target, [], undefined, call, source)
    if (no) return { ok: false, why: no }
  }
  const release = place.kind === 'chat' ? exec.beginAttach() : () => {}
  try {
    if (place.kind === 'chat' && exec.hiddenFromLater) return { ok: false, why: PLACE_WORDS.hiddenTurn }
    const made = await placeProduced(rt.ctx, componentC(rt.ctx).files, c, target.split('/').filter(Boolean), r.file, 'terminal_files', undefined, { thisAnswerOnly: true, movedCheck: true, detail: { from: 'terminal' } })
    const chatFile = (made as { chatFile?: { id: string; name: string } }).chatFile
    const at = chatFile ? chatFilePath(chatFile.id, chatFile.name) : made.path
    return { ok: true, path: at, size: made.size, link: chatFile ? `attached to this answer as "${chatFile.name}" (path ${at})` : fileLink(made.path) }
  } catch (e) {
    exec.abort.signal.throwIfAborted()
    if (e instanceof ToolError || e instanceof Denied) return { ok: false, why: e.message }
    throw e
  } finally { release() }
}

/** The files an `out` call received, saved; the text for the AI (the call's own text first). Removes the call's folder. */
export async function saveTerminalOut(exec: TurnExec, callId: string | null, folder: string | null, r: BrowserResult): Promise<{ text: string; saved: { path: string; size: number }[]; failed: number }> {
  const got = callId ? exec.rt.relay.terminalOut.take(callId) : []
  const saved: { path: string; size: number }[] = []
  const lines: string[] = []
  let failed = 0
  try {
    const source: ReadSource[] = [{ type: 'user', id: exec.spec.userId, via: 'terminal' }]
    for (const f of got) {
      const one = await saveOne(exec, f, source)
      if (one.ok) { saved.push({ path: one.path, size: one.size }); lines.push(`- ${f.path}: saved as ${one.path} (${mb(one.size)} MB), ${one.link}`) }
      else { failed++; lines.push(`- ${f.path}: not saved: ${one.why}`) }
    }
  } finally {
    if (folder) fs.rmSync(folder, { recursive: true, force: true })
  }
  const said = r.content.map((c) => (c.type === 'text' ? c.text : '')).filter(Boolean).join('\n')
  const where = outPlace(exec)
  const head = !got.length ? 'No file came from the computer.' : `${saved.length} of ${got.length} file${got.length === 1 ? '' : 's'} saved ${where.kind === 'chat' ? 'to this chat (everyone in it opens them under your answer)' : where.own ? 'in the user\'s own folder' : 'in the project\'s folder'}:`
  return { text: [said, head, ...lines, saved.length ? 'Link the saved files in your answer.' : ''].filter(Boolean).join('\n'), saved, failed }
}
