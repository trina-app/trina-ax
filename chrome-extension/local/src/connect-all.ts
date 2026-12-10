// "Connect all profiles" (docs/decisions/20261201-chrome-standalone-local-mcp.md): every Chrome, Edge and Brave profile
// of this OS user (Local State, named by its own name or Google account), each one turned on for the person's AI apps:
// a profile with the extension is opened on the extension's page `pair.html#local` (it turns standalone on and checks
// the helper: no click); a profile without it is opened on the extension's store page (one Add to Chrome there), then
// watched until the extension is in, then opened on the same page. Skipped profiles are left alone. The same code runs
// in the setup command, in the helper (the popup's button) and in the MCP tool.
import { browserBinary, browserDataDirs, chromeStoreUrl, installedId, listProfiles, openProfile, type BrowserId, type ChromeEnv } from '../../../desktop/src/common/chrome-profiles'
import type { ConnectRow, LocalProfile } from '../../../shared/src/chrome-local'
import path from 'node:path'

export interface ConnectDeps {
  env: ChromeEnv
  ids: string[]
  /** profiles connected now (their helper answers), by key */
  live: () => Promise<Map<string, LocalProfile>>
  /** open a profile on a URL (openProfile) */
  open?: (browser: BrowserId, dir: string, url: string) => Promise<boolean>
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

export const profileKey = (browser: string, dir: string) => `${browser}/${dir}`
/** why a row did not connect when its person turned it off there */
export const TURNED_OFF = 'the user turned it off in that profile; ask them to click the Trina AX extension icon there and press "Turn on in this profile"'
/** how long a profile opened on the page has to connect, and how long a store page is watched for the install */
export const CONNECT_WAIT_MS = 30_000
export const INSTALL_WAIT_MS = 10 * 60_000
const POLL_MS = 1500

export function opener(env: ChromeEnv): (browser: BrowserId, dir: string, url: string) => Promise<boolean> {
  return async (browser, dir, url) => {
    const { dirs, overridden } = browserDataDirs(env)
    const dataDir = dirs[browser]
    const binary = browserBinary(browser, env)
    if (!dataDir || !binary) return false
    return openProfile({ binary, dataDir, passDataDir: overridden, dir, url })
  }
}

export class ConnectAll {
  rows: ConnectRow[] = []
  private skip: Set<string>
  private stopped = false
  private changed: () => void
  constructor(private d: ConnectDeps, o: { skip?: Iterable<string>; stores: boolean; onChange?: (rows: ConnectRow[], done: boolean) => void }) {
    this.skip = new Set(o.skip ?? [])
    this.stores = o.stores
    this.changed = () => o.onChange?.(this.rows.map((r) => ({ ...r })), this.done())
  }
  private stores: boolean

  done(): boolean { return this.rows.every((r) => r.state === 'connected' || r.state === 'skipped' || r.state === 'failed' || (r.state === 'install' && !this.stores)) }
  stop() { this.stopped = true }

  setSkip(key: string, skip: boolean) {
    if (skip) this.skip.add(key)
    else this.skip.delete(key)
    const r = this.rows.find((x) => x.key === key)
    if (!r) return
    if (skip && r.state !== 'connected') { r.state = 'skipped'; delete r.reason }
    else if (!skip && r.state === 'skipped') { r.state = 'connecting'; void this.one(r) }
    this.changed()
  }

  /** Run it: resolves once every row is final, or after `waitMs` (the rows keep changing after that) */
  async run(waitMs = Infinity): Promise<ConnectRow[]> {
    const profiles = listProfiles(this.d.env, this.d.ids)
    const live = await this.d.live()
    this.rows = profiles.map((p) => {
      const key = profileKey(p.browser, p.dir)
      const on = live.get(key)
      const state: ConnectRow['state'] = this.skip.has(key) ? 'skipped' : on?.off ? 'failed' : on ? 'connected' : 'connecting'
      return { key, name: p.name || p.email || p.dir, ...(p.email ? { email: p.email } : {}), browser: p.browser, state, ...(on?.off ? { reason: TURNED_OFF } : {}) }
    })
    this.changed()
    const all = Promise.all(this.rows.filter((r) => r.state === 'connecting').map((r) => this.one(r)))
    const sleep = this.d.sleep ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)))
    if (Number.isFinite(waitMs)) await Promise.race([all, sleep(waitMs)])
    else await all
    return this.rows.map((r) => ({ ...r }))
  }

  private async one(r: ConnectRow): Promise<void> {
    const open = this.d.open ?? opener(this.d.env)
    const now = this.d.now ?? Date.now
    const sleep = this.d.sleep ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)))
    const [browser, ...rest] = r.key.split('/')
    const dir = rest.join('/')
    const folder = () => { const root = browserDataDirs(this.d.env).dirs[browser as BrowserId]; return root ? path.join(root, dir) : null }
    const set = (state: ConnectRow['state'], reason?: string) => { if (r.state === 'skipped') return; r.state = state; if (reason) r.reason = reason; else delete r.reason; this.changed() }
    let id = folder() ? installedId(folder()!, this.d.ids) : null
    if (!id) {
      set('install')
      if (!this.stores) return
      if (!(await open(browser as BrowserId, dir, chromeStoreUrl(browser as BrowserId)))) return set('failed', 'the browser could not be opened')
      const until = now() + INSTALL_WAIT_MS
      while (!id) {
        if (this.stopped || (r.state as string) === 'skipped') return
        if (now() > until) return set('failed', 'the extension was not added in 10 minutes')
        await sleep(POLL_MS * 2)
        id = folder() ? installedId(folder()!, this.d.ids) : null
      }
      set('connecting')
    }
    if ((r.state as string) === 'skipped' || this.stopped) return
    if (!(await open(browser as BrowserId, dir, `chrome-extension://${id}/pair.html#local`))) return set('failed', 'the browser could not be opened')
    const until = now() + CONNECT_WAIT_MS
    for (;;) {
      if (this.stopped || (r.state as string) === 'skipped') return
      const got = (await this.d.live()).get(r.key)
      // its person turned it off there: said at once (the extension tells the program so), never waited on
      if (got?.off) return set('failed', TURNED_OFF)
      if (got) return set('connected')
      if (now() > until) return set('failed', 'the profile did not answer in 30 seconds; ask the user to open that profile and click the Trina AX extension icon there')
      await sleep(POLL_MS)
    }
  }
}

/** The checklist as text (the setup command, the MCP tool) */
export function checklistText(rows: ConnectRow[]): string {
  const word: Record<ConnectRow['state'], string> = { connected: 'connected', connecting: 'connecting…', install: 'needs the extension (its store page: press Add to Chrome there; it connects by itself right after)', skipped: 'skipped', failed: 'did not work' }
  if (!rows.length) return 'No Chrome, Edge or Brave profiles were found on this computer.'
  return rows.map((r) => `- ${r.name}${r.email && r.email !== r.name ? ` (${r.email})` : ''} · ${r.browser}: ${word[r.state]}${r.reason ? `: ${r.reason}` : ''}`).join('\n')
}
