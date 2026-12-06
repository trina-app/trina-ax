// The skill the installer adds to Claude Code and Codex, and takes away again (docs/decisions/
// 20261206-chrome-agent-skill.md). One folder `trina-chrome` per app:
//   Claude Code  $CLAUDE_CONFIG_DIR/skills/trina-chrome, else ~/.claude/skills/trina-chrome
//   Codex        ~/.agents/skills/trina-chrome (Codex's user skill folder: checked with Codex 0.162 on 2026-12-06)
// Never the person's own file: a folder is ours only when it holds our marker `.trina-chrome-skill.json` with the
// sha256 of every file we wrote, and only an unchanged one is rewritten or removed. A folder of the same name the
// person made, a symlink in its place, or our file they edited is left as it is (and the log says so). Real files, no
// symlinks; the same on Mac, Windows and Linux.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { codexAgentYaml, SKILL_NAME, skillMarkdown } from './skill-text'
import type { Sys } from './paths'

export const SKILL_MARKER = '.trina-chrome-skill.json'
export type SkillApp = 'claude' | 'codex'
/** what happened to one app's skill: written (new or updated), already current, left because it is the person's (or
 * was changed), removed, or not there */
export type SkillState = 'added' | 'current' | 'kept' | 'removed' | 'absent' | 'failed'
export interface SkillResult { app: SkillApp; dir: string; state: SkillState }

/** our marker: each file we wrote and its sha256 (while a write is under way, the old and the new one: a write cut short
 * by a crash or a failed rename still counts as ours, never as the person's edit) */
interface Marker { by: 'trina-chrome'; version: string; files: Record<string, string | string[]> }
const sums = (v: string | string[]) => (Array.isArray(v) ? v : [v])
/** a temporary file of ours left by a write that did not finish (writeAtomic) */
const OUR_TMP = /^(SKILL\.md|openai\.yaml|\.trina-chrome-skill\.json)\.\d+\.[0-9a-f]{6}\.tmp$/

const sha = (text: string | Buffer) => crypto.createHash('sha256').update(text).digest('hex')
const pathOf = (sys: Sys) => (sys === 'win32' ? path.win32 : path.posix)

/** The skill folder of each app (whether or not the app is installed) */
export function skillDir(app: SkillApp, home: string, env: NodeJS.ProcessEnv, sys: Sys): string {
  const p = pathOf(sys)
  if (app === 'claude') {
    // a relative CLAUDE_CONFIG_DIR would mean another folder from every working folder (the MCP starts in a project's):
    // not used
    const cfg = String(env.CLAUDE_CONFIG_DIR ?? '').trim()
    return p.join(cfg && p.isAbsolute(cfg) ? cfg : p.join(home, '.claude'), 'skills', SKILL_NAME)
  }
  return p.join(home, '.agents', 'skills', SKILL_NAME)
}

/** the files of one app's skill: name in the folder → text */
export function skillFiles(app: SkillApp, version: string): Record<string, string> {
  return app === 'codex'
    ? { 'SKILL.md': skillMarkdown(version), 'agents/openai.yaml': codexAgentYaml() }
    : { 'SKILL.md': skillMarkdown(version) }
}

const isLink = (f: string) => { try { return fs.lstatSync(f).isSymbolicLink() } catch { return false } }
const exists = (f: string) => { try { fs.lstatSync(f); return true } catch { return false } }

function readMarker(dir: string): Marker | null {
  const f = path.join(dir, SKILL_MARKER)
  if (isLink(f)) return null
  try {
    const m = JSON.parse(fs.readFileSync(f, 'utf8')) as Marker
    if (m?.by !== 'trina-chrome' || !m.files || typeof m.files !== 'object') return null
    if (!Object.values(m.files).every((v) => sums(v).every((x) => typeof x === 'string'))) return null
    // only plain names inside the folder (a marker someone wrote can never point us outside it)
    for (const n of Object.keys(m.files)) if (!/^[A-Za-z0-9_.-]+([\\/][A-Za-z0-9_.-]+)?$/.test(n) || n.split(/[\\/]/).includes('..')) return null
    return m
  } catch { return null }
}

/**
 * Whose the folder is: 'none' (not there), 'ours' (our marker, every file we wrote unchanged), 'changed' (our marker,
 * but a file was edited or replaced) or 'theirs' (no marker of ours, or a symlink in its place).
 */
export function skillOwner(dir: string): { owner: 'none' | 'ours' | 'changed' | 'theirs'; marker?: Marker } {
  if (!exists(dir)) return { owner: 'none' }
  if (isLink(dir) || !fs.lstatSync(dir).isDirectory()) return { owner: 'theirs' }
  const m = readMarker(dir)
  if (!m) return { owner: 'theirs' }
  for (const [name, sum] of Object.entries(m.files)) {
    const f = path.join(dir, name)
    // a file not there while a write of ours was under way (old and new sums): ours; deleted otherwise: the person's
    // choice (it is not brought back)
    if (!exists(f)) { if (Array.isArray(sum)) continue; return { owner: 'changed', marker: m } }
    try {
      if (isLink(f) || isLink(path.dirname(f)) || !sums(sum).includes(sha(fs.readFileSync(f)))) return { owner: 'changed', marker: m }
    } catch { return { owner: 'changed', marker: m } }
  }
  return { owner: 'ours', marker: m }
}

/** write by a temporary file and a rename: a symlink in its place is replaced, never followed */
function writeAtomic(file: string, text: string) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`
  fs.writeFileSync(tmp, text, { mode: 0o644, flag: 'wx' })
  try { fs.renameSync(tmp, file) } catch (e) { fs.rmSync(tmp, { force: true }); throw e }
}
const writeMarker = (dir: string, m: Marker) => writeAtomic(path.join(dir, SKILL_MARKER), `${JSON.stringify(m, null, 2)}\n`)

/** Put (or update) one app's skill. Never touches a folder that is not ours and unchanged. */
export function installSkill(app: SkillApp, dir: string, version: string): SkillState {
  // a folder named for another system (a test of Windows paths on a Mac) is never written here
  if (!path.isAbsolute(dir)) return 'failed'
  const files = skillFiles(app, version)
  const want = Object.fromEntries(Object.entries(files).map(([n, t]) => [n, sha(t)]))
  const { owner, marker } = skillOwner(dir)
  if (owner === 'theirs' || owner === 'changed') return 'kept'
  if (owner === 'ours' && marker && marker.version === version && JSON.stringify(marker.files) === JSON.stringify(want)) return 'current'
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o755 })
    if (isLink(dir)) return 'kept'
    // the marker first, with the old and the new sums: whatever happens below, the folder stays ours
    const during: Record<string, string[]> = {}
    for (const n of new Set([...Object.keys(marker?.files ?? {}), ...Object.keys(want)])) during[n] = [...new Set([...sums(marker?.files[n] ?? []), ...(want[n] ? [want[n]!] : [])])]
    // with the version it had (0.0.0 when new): a write cut short is finished by the next MCP start (refreshSkills)
    writeMarker(dir, { by: 'trina-chrome', version: marker?.version ?? '0.0.0', files: during })
    // a file we wrote before and no longer write goes (only an unchanged one: owner is 'ours' here)
    for (const n of Object.keys(marker?.files ?? {})) if (!(n in files)) fs.rmSync(path.join(dir, n), { force: true })
    for (const [name, text] of Object.entries(files)) {
      const f = path.join(dir, name)
      fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o755 })
      if (isLink(path.dirname(f))) return 'failed'
      writeAtomic(f, text)
    }
    writeMarker(dir, { by: 'trina-chrome', version, files: want })
    return 'added'
  } catch { return 'failed' }
}

/** Take one app's skill away: only ours and unchanged. Files the person added to the folder stay (and so does the
 * folder then). */
export function removeSkill(dir: string): SkillState {
  if (!path.isAbsolute(dir)) return 'absent'
  const { owner, marker } = skillOwner(dir)
  if (owner === 'none') return 'absent'
  if (owner !== 'ours' || !marker) return 'kept'
  try {
    for (const n of Object.keys(marker.files)) fs.rmSync(path.join(dir, n), { force: true })
    fs.rmSync(path.join(dir, SKILL_MARKER), { force: true })
    // a temporary file of ours a cut-short write left
    for (const sub of ['.', 'agents']) try { for (const n of fs.readdirSync(path.join(dir, sub))) if (OUR_TMP.test(n)) fs.rmSync(path.join(dir, sub, n), { force: true }) } catch { /* none */ }
    // the empty folders we made (agents/, then the skill folder); never skills/ or anything above it
    for (const sub of [...new Set(Object.keys(marker.files).map((n) => path.dirname(n)).filter((d) => d !== '.'))]) {
      try { fs.rmdirSync(path.join(dir, sub)) } catch { /* the person's files in it */ }
    }
    try { fs.rmdirSync(dir) } catch { /* the person's files in it */ }
    return 'removed'
  } catch { return 'failed' }
}

/** a release version is newer than another (x.y.z; a pre-release or development build never counts as newer: chrome-v
 * releases are plain x.y.z, docs/RELEASE-CI.md) */
export function newerVersion(a: string, b: string): boolean {
  const pa = /^(\d+)\.(\d+)\.(\d+)$/.exec(a)
  if (!pa) return false
  const pb = /^(\d+)\.(\d+)\.(\d+)/.exec(b)
  if (!pb) return true
  for (let i = 1; i <= 3; i++) if (Number(pa[i]) !== Number(pb[i])) return Number(pa[i]) > Number(pb[i])
  return false
}

/** Bring every skill of ours up to this version (the MCP server's start, as it rewrites the helper's manifests): only
 * a folder that is ours and unchanged, only forward (an older copy of the program never takes it back); nothing is
 * added where there is none. */
export function refreshSkills(home: string, env: NodeJS.ProcessEnv, sys: Sys, version: string): void {
  for (const app of ['claude', 'codex'] as const) {
    const dir = skillDir(app, home, env, sys)
    const { owner, marker } = skillOwner(dir)
    if (owner === 'ours' && marker && newerVersion(version, marker.version)) installSkill(app, dir, version)
  }
}

/** one line for the log about an app's skill */
export function skillLine(r: SkillResult): string | null {
  const who = r.app === 'claude' ? 'Claude Code' : 'Codex'
  switch (r.state) {
    case 'added': return `✓ Added the skill "${SKILL_NAME}" for ${who} (${r.dir})`
    case 'current': return `✓ The skill "${SKILL_NAME}" for ${who} is up to date (${r.dir})`
    case 'kept': return `! ${r.dir} is yours (or was changed since setup); it was left as it is.`
    case 'removed': return `✓ Removed the skill "${SKILL_NAME}" from ${who} (${r.dir})`
    case 'failed': return `! Could not write the skill for ${who} (${r.dir}).`
    default: return null
  }
}
