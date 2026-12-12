// An AI app starts `trina-chrome mcp` once per session and keeps it for days. When <app> in Chrome updates the program
// on disk, that session still runs the old one, with the old tools (2026-12-09: a session from before file_upload said
// there was no upload tool and worked around it). The MCP server remembers its program file as it started; on a tool
// call (at most once a minute) it looks at the file again, and only when the file changed asks the new one its version.
// A newer release than this process adds a note to every tool result from then on: what was updated and how to
// reconnect in this app. Rejected: tools/list_changed (the client would ask this same old process again) and handing
// the session over to the new program (no exec on Windows; the session's run, window, tab group and calls in flight
// would be lost). docs/AGENTS/plan/20261212-0257-chrome-mcp-stale-after-update.md
import fs from 'node:fs'
import { CHROME_LOCAL_MCP_NAME } from '../../../shared/src/chrome-local'
import { spawnSafe } from './child'
import { newerVersion } from './skill'
import { EXT } from './tools'

/** how often a session looks at its program file again */
export const STALE_LOOK_MS = 60_000
/** how long the new program may take to say its version */
export const VERSION_ASK_MS = 10_000

/** the program file's identity: replaced (a copy renamed over it, a package upgrade, Windows' rename to .old) it changes;
 * null: not there */
export function programStamp(file: string): string | null {
  try { const s = fs.statSync(file); return `${s.size}:${Math.round(s.mtimeMs)}:${s.ino}` } catch { return null }
}

/** `<program> version`: its first line when it is a version; null when it did not answer in time */
export function askVersion(file: string, ms = VERSION_ASK_MS): Promise<string | null> {
  return new Promise((resolve) => {
    let out = ''
    let done = false
    const finish = (v: string | null) => { if (!done) { done = true; clearTimeout(timer); resolve(v) } }
    let child: ReturnType<typeof spawnSafe>
    try { child = spawnSafe(file, ['version'], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, TRINA_CHROME_NO_DIALOG: '1' } }) } catch { resolve(null); return }
    const timer = setTimeout(() => { try { child.kill() } catch { /* gone */ } finish(null) }, ms)
    child.stdout?.on('data', (c: Buffer) => { if (out.length < 200) out += c.toString('utf8') })
    child.on('error', () => finish(null))
    child.on('close', (code) => {
      const v = out.split(/\r?\n/)[0]?.trim() ?? ''
      finish(code === 0 && /^\d+\.\d+\.\d+[\w.+-]{0,30}$/.test(v) ? v : null)
    })
  })
}

export interface StaleDeps {
  /** this process's program file (where it was started from) */
  file: string
  /** this process's version */
  version: string
  now?: () => number
  stamp?: (file: string) => string | null
  ask?: (file: string) => Promise<string | null>
}

export class StaleCheck {
  private start: string | null
  private lastLook = Number.NEGATIVE_INFINITY
  /** the file's stamp whose version was asked */
  private asked: string | null = null
  private installed: string | null = null
  private looking: Promise<void> | null = null

  constructor(private d: StaleDeps) { this.start = (d.stamp ?? programStamp)(d.file) }

  get version() { return this.d.version }

  /** A newer version installed over this process's program file, or null. Looks at the file at most every STALE_LOOK_MS
   * and asks a changed file its version once. */
  async check(): Promise<string | null> {
    const now = (this.d.now ?? Date.now)()
    if (!this.looking && now - this.lastLook >= STALE_LOOK_MS) {
      this.lastLook = now
      this.looking = this.look().catch(() => {}).finally(() => { this.looking = null })
    }
    if (this.looking) await this.looking
    return this.installed
  }

  private async look(): Promise<void> {
    const s = (this.d.stamp ?? programStamp)(this.d.file)
    // gone (an uninstall, or the moment of a rename): what was known stays
    if (!s) return
    if (s === this.start) { this.installed = null; this.asked = null; return }
    if (s === this.asked) return
    const v = await (this.d.ask ?? askVersion)(this.d.file)
    // no answer: asked again at the next look
    if (v === null) return
    this.asked = s
    this.installed = newerVersion(v, this.d.version) ? v : null
  }
}

/** how the person reconnects the MCP server in their app (clientName in mcp.ts) */
export function reconnectSteps(client: string): string {
  if (client === 'Claude Code') return `in Claude Code type /mcp, pick ${CHROME_LOCAL_MCP_NAME} and choose Reconnect (or start a new Claude Code session)`
  if (client === 'Codex') return 'quit and reopen Codex, or start a new Codex session'
  if (client === 'Claude') return 'quit and reopen the Claude app'
  return `restart ${client}, or start a new session there`
}

/** the note at the end of a tool result while a newer version is installed */
export function staleNote(installed: string, running: string, client: string): string {
  return `Note from ${EXT}: it was updated on this computer to version ${installed}, but this ${client} session still runs version ${running}, from before the update, so tools and fixes added since are missing here. Tell the user, and ask them to reconnect it: ${reconnectSteps(client)}. Until then use the tools you have; do not work around a missing one another way.`
}
