// "Sign in" on the first screen (docs/decisions/20261231-app-sign-in.md). The person signs in to their team in the system
// browser, where they often are signed in already, and the app gets a one-time code bound to it (PKCE S256).
//
// 1. Which team: the installer's file name (readInstallerTeam), or the website's /connect page.
// 2. The team is checked like a typed address (AppWindow.addTeam): it answers, it is not renamed or suspended, and one the
//    hosted service does not run is asked about on the app's own screen before any sign-in page opens.
// 3. The browser opens <team>/connect-app with the state, the challenge and this app's port; "Continue" there comes back
//    to 127.0.0.1 with the code and the team it is for (../common/team-return.ts), which must be the team asked: another
//    server could send the browser on to the person's own team and get that team's code opened on its own page.
// 4. The app opens <team>/app-signin#c=<code>&v=<verifier> in its own window, which spends the code. The verifier never
//    leaves the app before that. An older team server has no /connect-app: its own sign-in page opens in the app instead.
import { execFile } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { APP_DOWNLOADS } from '@mycel/shared/app-downloads'
import { installerTeam } from '@mycel/shared/installer-team'
import { PRODUCT } from '@mycel/shared/product'
import { parseTeamAddress } from '../common/address'
import { newState, pkcePair } from '../common/console-return'
import { TeamReturn, type WaitingTab } from '../common/team-return'
import type { AddTeamResult } from './app-window'

/** what the Windows installer writes next to the app: its own file name (build-resources/installer.nsh) */
export const INSTALLER_NAME_FILE = 'installer-name.txt'
const KEPT = 'installer-team.json'

/** The disk images mounted now, out of `hdiutil info -plist`. */
export const mountedImages = (plist: string): string[] =>
  [...plist.matchAll(/<key>image-path<\/key>\s*<string>([^<]*)<\/string>/g)].map((m) => m[1]!.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'))

/** The one team these installers name; none, or two different ones: null (never a guess). */
export function oneTeam(files: readonly string[]): string | null {
  const hosts = new Set(files.map((f) => installerTeam(f, PRODUCT.artifactBase)).filter((h): h is string => {
    const p = h ? parseTeamAddress(h) : null
    return !!p?.ok && !p.dev
  }))
  return hosts.size === 1 ? [...hosts][0]! : null
}

/** The team the app's installer was downloaded for, or null. Kept from the first time it is seen: a disk image is ejected
 * sooner or later. Not in the Mac App Store build (no installer, and the sandbox has no hdiutil). */
export async function readInstallerTeam(o: { userData: string; platform: NodeJS.Platform; mas: boolean; execPath: string }): Promise<string | null> {
  if (o.mas) return null
  let files: string[] = []
  if (o.platform === 'darwin') {
    files = mountedImages(await new Promise<string>((r) => execFile('/usr/bin/hdiutil', ['info', '-plist'], { timeout: 5000, maxBuffer: 8 << 20 }, (e, out) => r(e ? '' : out))))
  } else if (o.platform === 'win32') {
    try { files = [readFileSync(join(dirname(o.execPath), INSTALLER_NAME_FILE), 'utf8').trim()] } catch {}
  }
  const kept = join(o.userData, KEPT)
  const now = oneTeam(files)
  if (now) {
    try { writeFileSync(kept, JSON.stringify({ team: now })) } catch {}
    return now
  }
  try {
    const p = parseTeamAddress(String((JSON.parse(readFileSync(kept, 'utf8')) as { team?: unknown }).team))
    return p.ok && !p.dev ? p.host : null
  } catch {
    return null
  }
}

export interface TeamSignInOptions {
  /** AppWindow.addTeam: `connect` runs once the team answered and was not refused; its page opens (undefined: the team's
   * own), null stops */
  addTeam: (address: string, confirmed: boolean, connect: (origin: string, appConnect: boolean) => Promise<string | null | undefined>) => Promise<AddTeamResult>
  openExternal: (url: string) => void
  locale: () => string
  words: { done: () => string; back: () => string }
  /** the website's page that knows the team (tests: another address) */
  connectPage?: string
}

/** The website's page that says which team: next to the download page. */
export const connectPage = (): string | null => {
  try { return new URL('/connect', APP_DOWNLOADS.page).href } catch { return null }
}

export class TeamSignIn {
  private cur: TeamReturn | null = null
  constructor(private readonly o: TeamSignInOptions) {}

  /** The sign-in under way stops (another one starts, the window closes). */
  cancel() {
    this.cur?.close()
    this.cur = null
  }

  /** `team`: the address to sign in to, or null to ask the browser. `confirmed`: the person's yes to an address the
   * hosted service does not run. `address` in the answer: the team it was about. */
  async start(team: string | null, confirmed = false): Promise<{ address: string; result: AddTeamResult }> {
    this.cancel()
    const cancelled = (address = '') => ({ address, result: { ok: false, error: 'cancelled', message: '' } as AddTeamResult })
    const state = newState()
    const { verifier, challenge } = pkcePair()
    const page = team ? null : (this.o.connectPage ?? connectPage())
    if (!team && !page) return cancelled()
    const ret = await TeamReturn.open({ state, asksTeam: !team, words: this.o.words })
    if (!ret) return cancelled(team ?? '')
    this.cur?.close()
    this.cur = ret
    let tab: WaitingTab | null = null
    try {
      if (page) {
        this.o.openExternal(`${page}?${new URLSearchParams({ state, port: String(ret.port), lang: this.o.locale() })}`)
        tab = await ret.team
        if (!tab) return cancelled()
      }
      const address = team ?? tab!.team
      const result = await this.o.addTeam(address, confirmed, async (origin, appConnect) => {
        // started again or closed while the team was checked: no page opens and nothing is added
        if (this.cur !== ret) return null
        if (!appConnect) return undefined
        ret.from = new URL(origin).host
        const url = `${origin}/connect-app?${new URLSearchParams({ state, port: String(ret.port), challenge })}`
        if (tab) tab.go(url)
        else this.o.openExternal(url)
        const code = await ret.code
        return code && `/app-signin#c=${code}&v=${verifier}`
      })
      return { address, result }
    } finally {
      ret.close()
      if (this.cur === ret) this.cur = null
    }
  }
}
