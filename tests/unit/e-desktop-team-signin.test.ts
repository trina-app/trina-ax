// "Sign in" on the desktop app's first screen (docs/decisions/20261231-app-sign-in.md): the team out of the installer's file
// name (shared/src/installer-team.ts, desktop/src/main/team-signin.ts) and the browser's way back
// (desktop/src/common/team-return.ts). Real sockets on this computer, nothing outside it.
import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadHrefForTeam, installerTeam, installerTeamHost } from '@mycel/shared/installer-team'
import { newState } from '../../desktop/src/common/console-return'
import { teamCallback, TeamReturn } from '../../desktop/src/common/team-return'
import { INSTALLER_NAME_FILE, mountedImages, oneTeam, readInstallerTeam, TeamSignIn, type TeamSignInOptions } from '../../desktop/src/main/team-signin'

const CODE = 'Q29kZUNvZGVDb2RlQ29kZUNvZGVDb2RlQ29kZUNvZGU'
const B = 'Trina-AX'

describe('the team in an installer\'s file name', () => {
  test('read from a Mac and a Windows name, also from a second download of it', () => {
    for (const [file, host] of [
      ['Trina-AX-0.55.0-mac-universal--acme.trina.app.dmg', 'acme.trina.app'],
      ['/Users/a/Downloads/Trina-AX-0.55.0-mac-universal--acme.trina.app (1).dmg', 'acme.trina.app'],
      ['Trina-AX-0.55.0-mac-universal--acme.trina.app(2).dmg', 'acme.trina.app'],
      ['Trina-AX-0.55.0-mac-universal--acme.trina.app-2.dmg', 'acme.trina.app'],
      ['C:\\Users\\a\\Downloads\\Trina-AX-Setup-0.55.0-win-x64--ax.my-company.co.kr (1).exe', 'ax.my-company.co.kr'],
      ['trina-ax-0.55.0--ACME.trina.app.DMG', 'acme.trina.app'],
    ]) expect({ file, host: installerTeam(file!, B) }).toEqual({ file: file!, host: host! })
  })
  test('anything else names no team', () => {
    for (const file of ['Trina-AX-0.55.0-mac-universal.dmg', 'Claude--acme.trina.app.dmg', 'Trina-AX-1--../../x.dmg', 'Trina-AX-1--evil.com@acme.trina.app.dmg',
      'Trina-AX-1--localhost.dmg', 'Trina-AX-1--127.0.0.1.dmg', 'Trina-AX-1--acme.trina.app:8443.dmg', 'Trina-AX-1--acme.trina.app#x.dmg', 'Trina-AX-1--acme.trina.app.zip', 'Trina-AX-1--.dmg', `Trina-AX-1--${'a'.repeat(300)}.com.dmg`])
      expect({ file, host: installerTeam(file, B) }).toEqual({ file, host: null })
    expect(installerTeamHost('xn--9n2bp8q.example')).toBe('xn--9n2bp8q.example')
  })
  test('two installers of different teams: no guess; development addresses never', () => {
    const f = (h: string) => `/x/Trina-AX-0.55.0-mac-universal--${h}.dmg`
    expect(oneTeam([f('acme.trina.app'), '/x/Other.dmg', f('acme.trina.app')])).toBe('acme.trina.app')
    expect(oneTeam([f('acme.trina.app'), f('beta.trina.app')])).toBeNull()
    expect(oneTeam([])).toBeNull()
    expect(oneTeam([f('acme.localhost')])).toBeNull()
  })
  test('the mounted images out of hdiutil\'s list', () => {
    expect(mountedImages('<dict><key>image-path</key>\n\t<string>/a/Trina &amp; co.dmg</string><key>x</key><string>/no</string></dict>')).toEqual(['/a/Trina & co.dmg'])
  })
  test('Windows: the name the installer wrote next to the app, kept after an update takes it away', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'team-signin-')), userData = mkdtempSync(join(tmpdir(), 'team-signin-'))
    const read = (mas = false) => readInstallerTeam({ userData, platform: 'win32', mas, execPath: join(dir, 'Trina AX.exe') })
    expect(await read()).toBeNull()
    writeFileSync(join(dir, INSTALLER_NAME_FILE), 'Trina-AX-Setup-0.55.0-win-x64--acme.trina.app.exe')
    expect(await read(true)).toBeNull()
    expect(await read()).toBe('acme.trina.app')
    writeFileSync(join(dir, INSTALLER_NAME_FILE), 'Trina-AX-Setup-0.56.0-win-x64.exe')
    expect(await read()).toBe('acme.trina.app')
    writeFileSync(join(userData, 'installer-team.json'), '{"team":"http://127.0.0.1"}')
    expect(await read()).toBeNull()
  })
  test('the Windows installer writes that file, only its name, and not on an update', () => {
    const code = readFileSync(join(import.meta.dir, '../../desktop/build-resources/installer.nsh'), 'utf8').split('\n').filter((l) => !l.trimStart().startsWith(';')).join('\n')
    const macro = /!macro customInstall\n([\s\S]*?)!macroend/.exec(code)?.[1] ?? ''
    expect(macro).toMatch(/^\s*\$\{ifNot\} \$\{isUpdated\}\n/)
    expect(macro).toContain(`FileOpen $0 "$INSTDIR\\${INSTALLER_NAME_FILE}" w`)
    expect(macro).toContain('FileWrite $0 "$EXEFILE"')
    expect(macro).not.toContain('$EXEPATH')
  })
  test('the download link names the team only at an ordinary https address', () => {
    const page = 'https://ax.trina.app/download'
    expect(downloadHrefForTeam(page, 'https://acme.trina.app')).toBe(`${page}?team=acme.trina.app`)
    for (const o of ['http://acme.trina.app', 'https://acme.example.com:8443', 'https://192.168.0.10', 'http://127.0.0.1:47820', 'https://macmini', 'null', '']) expect(downloadHrefForTeam(page, o)).toBe(page)
    expect(downloadHrefForTeam('', 'https://acme.trina.app')).toBe('')
  })
})

function get(port: number, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ status: number; body: string; location?: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, ...headers }, agent: false }, (res) => {
      let body = ''
      res.on('data', (d) => (body += d))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, location: res.headers.location }))
    })
    req.on('error', reject)
    req.end()
  })
}
const words = { done: () => 'done words', back: () => 'back words' }

describe('the way back from the browser', () => {
  let r: TeamReturn | null = null
  afterEach(() => { r?.close(); r = null })

  test('the query: the state and the team, with a code or without, once each', () => {
    const state = newState()
    expect(teamCallback(`/app-callback?state=${state}&code=${CODE}&team=acme.trina.app`)).toEqual({ state, code: CODE, team: 'acme.trina.app' })
    expect(teamCallback(`/app-callback?team=Acme.trina.app&state=${state}`)).toEqual({ state, team: 'acme.trina.app' })
    for (const q of [`state=${state}`, `code=${CODE}`, `state=${state}&code=short`, `state=${state}&code=${CODE}`, `state=${state}&code=short&team=acme.trina.app`, `state=${state}&code=${CODE}&code=${CODE}`, `state=${state}&code=${CODE}&team=acme.trina.app&x=1`, `state=${state}&team=localhost`, `state=${state}&team=https://acme.trina.app`])
      expect(teamCallback(`/app-callback?${q}`)).toBeNull()
    expect(teamCallback(`/console-callback?state=${state}&code=${CODE}`)).toBeNull()
  })
  test('a code with the right state, once; everything else is 404 and uses nothing up', async () => {
    const state = newState()
    r = (await TeamReturn.open({ state, asksTeam: false, words }))!
    r.from = 'acme.trina.app'
    const good = `/app-callback?state=${state}&code=${CODE}&team=acme.trina.app`
    for (const [path, headers, method] of [[`/app-callback?state=${newState()}&code=${CODE}&team=acme.trina.app`], [`/app-callback?state=${state}&code=${CODE}`], [good, { host: 'evil.example' }], [good, { 'sec-fetch-mode': 'cors' }], [good, { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' }], [good, {}, 'POST'],
      // the team is known: nobody gets to name another
      [`/app-callback?state=${state}&team=evil.example.com`]] as [string, Record<string, string>?, string?][])
      expect((await get(r.port, path, headers, method)).status).toBe(404)
    const res = await get(r.port, good, { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })
    expect(res).toMatchObject({ status: 200 })
    expect(res.body).toContain('done words')
    expect(await r.code).toBe(CODE)
    await expect(get(r.port, good)).rejects.toThrow()
  })
  test('a team not known yet: the same tab goes on to it, then brings the code', async () => {
    const state = newState()
    r = (await TeamReturn.open({ state, asksTeam: true, words }))!
    // no code before a team
    expect((await get(r.port, `/app-callback?state=${state}&code=${CODE}&team=acme.trina.app`)).status).toBe(404)
    const tab = get(r.port, `/app-callback?state=${state}&team=acme.trina.app`)
    const w = (await r.team)!
    expect(w.team).toBe('acme.trina.app')
    r.from = w.team
    w.go('https://acme.trina.app/connect-app?x')
    w.end()
    expect(await tab).toMatchObject({ status: 302, location: 'https://acme.trina.app/connect-app?x' })
    expect((await get(r.port, `/app-callback?state=${state}&team=beta.trina.app`)).status).toBe(404)
    expect((await get(r.port, `/app-callback?state=${state}&code=${CODE}&team=acme.trina.app`)).status).toBe(200)
    expect(await r.code).toBe(CODE)
  })
  test('a code of another team than the one asked ends the sign-in, and nobody gets it', async () => {
    const state = newState()
    r = (await TeamReturn.open({ state, asksTeam: false, words }))!
    r.from = 'evil.example.com'
    const res = await get(r.port, `/app-callback?state=${state}&code=${CODE}&team=acme.trina.app`)
    expect(res.body).toContain('back words')
    expect(await r.code).toBeNull()
  })
  test('closed while a tab waits: it is told to go back to the app; the timeout closes too', async () => {
    const state = newState()
    r = (await TeamReturn.open({ state, asksTeam: true, words }))!
    const tab = get(r.port, `/app-callback?state=${state}&team=acme.trina.app`)
    await r.team
    r.close()
    expect(await tab).toMatchObject({ status: 200 })
    expect((await tab).body).toContain('back words')
    expect(await r.code).toBeNull()
    r = (await TeamReturn.open({ state, asksTeam: true, words, timeoutMs: 30 }))!
    expect(await r.team).toBeNull()
  })
})

describe('Sign in', () => {
  const setup = (addTeam: TeamSignInOptions['addTeam']) => {
    const urls: URL[] = []
    return { urls, s: new TeamSignIn({ addTeam, openExternal: (u) => urls.push(new URL(u)), locale: () => 'en', words, connectPage: 'https://site.example/connect' }) }
  }
  const opened = async (urls: URL[], n: number) => { for (let i = 0; urls.length < n && i < 200; i++) await Bun.sleep(5); return urls[n - 1]! }

  test('a known team: its page with the challenge; the app\'s own page gets the code and the verifier', async () => {
    let page: string | null | undefined = ''
    const { s, urls } = setup(async (a, confirmed, connect) => { expect([a, confirmed]).toEqual(['acme.trina.app', false]); page = await connect('https://acme.trina.app', true); return { ok: true, teamId: 't' } })
    const done = s.start('acme.trina.app')
    const u = await opened(urls, 1)
    expect(u.origin + u.pathname).toBe('https://acme.trina.app/connect-app')
    await get(Number(u.searchParams.get('port')), `/app-callback?state=${u.searchParams.get('state')}&code=${CODE}&team=acme.trina.app`)
    expect(await done).toEqual({ address: 'acme.trina.app', result: { ok: true, teamId: 't' } })
    const m = /^\/app-signin#c=([\w-]{43})&v=([\w-]{43})$/.exec(page!)!
    expect(m[1]).toBe(CODE)
    expect(createHash('sha256').update(m[2]!).digest('base64url')).toBe(u.searchParams.get('challenge')!)
    // the secret never went to the browser
    expect(u.href).not.toContain(m[2]!)
  })
  test('no team known: the website says which; one the app must ask about first opens no sign-in page', async () => {
    const { s, urls } = setup(async () => ({ ok: false, error: 'confirmOutside', message: 'm', host: 'ax.example.com' }))
    const done = s.start(null)
    const u = await opened(urls, 1)
    expect(u.origin + u.pathname).toBe('https://site.example/connect')
    expect(u.searchParams.get('challenge')).toBeNull()
    const res = await get(Number(u.searchParams.get('port')), `/app-callback?state=${u.searchParams.get('state')}&team=ax.example.com`)
    expect(res.body).toContain('back words')
    expect(await done).toMatchObject({ address: 'ax.example.com', result: { error: 'confirmOutside' } })
    expect(urls.length).toBe(1)
  })
  test('pressed again: the one before ends as cancelled', async () => {
    const { s, urls } = setup(async (_a, _c, connect) => ((await connect('https://acme.trina.app', true)) ? { ok: true, teamId: 't' } : { ok: false, error: 'cancelled', message: '' }))
    const first = s.start('acme.trina.app')
    await opened(urls, 1)
    const second = s.start('acme.trina.app')
    expect((await first).result).toMatchObject({ error: 'cancelled' })
    await opened(urls, 2)
    s.cancel()
    expect((await second).result).toMatchObject({ error: 'cancelled' })
  })
  test('pressed again while the team is being checked: the first opens no page and adds nothing', async () => {
    let answer = () => {}
    const got: unknown[] = []
    const { s, urls } = setup(async (_a, _c, connect) => { await new Promise<void>((r) => (answer = r)); got.push(await connect('https://acme.trina.app', got.length === 0)); return { ok: false, error: 'cancelled', message: '' } })
    const first = s.start('acme.trina.app')
    while (!s['cur']) await Bun.sleep(1)
    await Bun.sleep(5)
    const release = answer
    const second = s.start('acme.trina.app')
    await Bun.sleep(20)
    release()
    await first
    expect(got).toEqual([null])
    // a team server without the page: its own sign-in page, no browser
    answer()
    await second
    expect(got).toEqual([null, undefined])
    expect(urls).toEqual([])
  })
})
