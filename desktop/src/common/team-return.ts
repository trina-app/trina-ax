// The browser's way back to the app for "Sign in" on the first screen (docs/decisions/20261231-app-sign-in.md, RFC 8252): one
// listener on 127.0.0.1 (./loopback.ts) at a port the system picks, for one sign-in, by its `state`:
//
// - `GET /app-callback?state&team=<host>`: only while the app does not know the team: the website's /connect page says
//   which one (remembered from the download, or typed). The browser's request is kept waiting: the app checks the team and
//   sends the same tab on to it (`go`), or ends it with words (`end`).
// - `GET /app-callback?state&code`: the team's /connect-app page after "Continue": the one-time sign-in code. Worth
//   nothing without the app's verifier.
//
// Each once, from its own Host, as a page load, the state compared in constant time; anything else is 404 and uses nothing
// up. It closes after the code, after TEAM_RETURN_TTL_MS, or when the app closes it. Pure apart from node:http.
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { installerTeamHost } from '@mycel/shared/installer-team'
import { sameState } from './console-return'
import { closeLoopback, DONE_PAGE_HEADERS, donePage, listenLoopback, ownPageLoad } from './loopback'

export const TEAM_CALLBACK_PATH = '/app-callback'
export const TEAM_RETURN_TTL_MS = 10 * 60_000
const B64URL43 = /^[A-Za-z0-9_-]{43}$/

/** The query read strictly: `state` and one of `code` or `team`, each once, nothing else; null otherwise. */
export function teamCallback(url: string | undefined): { state: string; code: string } | { state: string; team: string } | null {
  if (!url || url.length > 1024) return null
  const q = url.indexOf('?')
  if (q < 0 || url.slice(0, q) !== TEAM_CALLBACK_PATH) return null
  const p = [...new URLSearchParams(url.slice(q + 1))]
  const get = (k: string) => p.find(([x]) => x === k)?.[1]
  const state = get('state'), code = get('code'), team = get('team')
  if (p.length !== 2 || !state || !B64URL43.test(state)) return null
  if (code !== undefined) return B64URL43.test(code) ? { state, code } : null
  const host = team !== undefined ? installerTeamHost(team) : null
  return host ? { state, team: host } : null
}

/** The browser tab that said which team it is, waiting to be sent on. */
export interface WaitingTab { team: string; go: (url: string) => void; end: () => void }

export class TeamReturn {
  readonly port: number
  /** the website's answer, or null (closed, or nothing came in time) */
  readonly team: Promise<WaitingTab | null>
  /** the team's answer, or null (closed, or nothing came in time) */
  readonly code: Promise<string | null>
  private gotTeam!: (t: WaitingTab | null) => void
  private gotCode!: (c: string | null) => void
  private waiting: WaitingTab | null = null
  private stage: 'team' | 'code' | 'closed'
  private readonly timer: ReturnType<typeof setTimeout>

  /** `asksTeam`: the app does not know the team yet. `words`: the browser's pages, in the app's language. */
  static async open(o: { state: string; asksTeam: boolean; words: { done: () => string; back: () => string }; timeoutMs?: number }): Promise<TeamReturn | null> {
    if (!B64URL43.test(o.state)) return null
    const l = await listenLoopback()
    return l && new TeamReturn(l.server, l.port, o)
  }

  private constructor(private readonly server: Server, port: number, private readonly o: { state: string; asksTeam: boolean; words: { done: () => string; back: () => string }; timeoutMs?: number }) {
    this.port = port
    this.stage = o.asksTeam ? 'team' : 'code'
    this.team = new Promise((r) => (this.gotTeam = r))
    this.code = new Promise((r) => (this.gotCode = r))
    this.timer = setTimeout(() => this.close(), o.timeoutMs ?? TEAM_RETURN_TTL_MS)
    this.timer.unref?.()
    server.on('request', (req, res) => this.answer(req, res))
  }

  close() {
    if (this.stage === 'closed') return
    this.stage = 'closed'
    clearTimeout(this.timer)
    this.gotTeam(null)
    this.gotCode(null)
    // a tab that still waits gets its words before the connections close
    this.waiting?.end()
    this.server.close()
    setTimeout(() => closeLoopback(this.server), 1000).unref?.()
  }

  private page(res: ServerResponse, text: string, then?: () => void) {
    const body = donePage(text)
    res.writeHead(200, { ...DONE_PAGE_HEADERS, 'Content-Length': String(Buffer.byteLength(body)) })
    res.end(body, then)
  }

  private answer(req: IncomingMessage, res: ServerResponse) {
    const q = ownPageLoad(req, this.port) ? teamCallback(req.url) : null
    if (!q || !sameState(q.state, this.o.state) || ('team' in q ? 'team' : 'code') !== this.stage) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' })
      res.end('Not found')
      return
    }
    if ('code' in q) {
      this.gotCode(q.code)
      this.page(res, this.o.words.done(), () => this.close())
      return
    }
    this.stage = 'code'
    let left = false
    const once = (f: () => void) => () => {
      if (left) return
      left = true
      this.waiting = null
      f()
    }
    let to = ''
    const leave = once(() => {
      if (!to) return this.page(res, this.o.words.back())
      res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Connection: 'close' })
      res.end()
    })
    this.waiting = { team: q.team, go: (url) => { to = url; leave() }, end: leave }
    this.gotTeam(this.waiting)
  }
}
