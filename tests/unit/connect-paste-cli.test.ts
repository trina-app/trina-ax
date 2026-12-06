// Personal CLI installs from a paste card (server/src/chat/connect-paste.ts install lines; plan docs/AGENTS/plan/
// 20261206-0834-paste-mcp-command-connect.md PR-7, decision D8): `npm i -g x`, `pip install x` show on the program card
// as rows of their own, for the person alone; after Connect the tool runs the install in the person's own dev
// environment through box_shell's host. A fake srt system records each run (real srt runs are Linux only: the Docker
// suite's attack lines CLI1 and CLI2, tests/linux/srt-attack.ts). Covers:
//   - the card row: the exact command (package names only, quoted), "Just me", the twin rule's caution;
//   - the run: npm's prefix and uv's tools in the run's home, their bin LAST on PATH after the git wrapper;
//   - what the AI hears: installed and the programs it added, or not installed with the command's end;
//   - refused with the reason, no card: brew (the team server's words, the Mac's only from the desktop app on a Mac), team scope, the dev environment off; "Everyone" with an install line.
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { API, DEV_ENV_DEFAULT_LIMITS } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { _active, setSrtSystem } from '../../server/src/devenv/srt/runner'
import { devenvPaths, personHome, unitName } from '../../server/src/devenv/srt/config'
import type { SrtSystem, SpawnSpec, UnitInfo } from '../../server/src/devenv/srt/system'
import type { DevEnvPlan } from '../../server/src/devenv/srt/plan'
import { newConsent, saveTeamSetting, teamSetting } from '../../server/src/devenv/setting'
import { brewRefusal, installCommand, installLine, installOutcome } from '../../server/src/chat/connect-paste'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { fakeRun } from '../lib/connector-fakes'

setDefaultTimeout(60_000)
const PLAN: DevEnvPlan = { format: 1, plan: 'team', maxRunning: 3, cpus: 1, memoryMiB: 1024, pids: 256, diskGiB: 4, network: 'open' }

/** what the fake install prints and exits with: the programs it adds, or a failure */
let installs: { added: string[]; code: number } = { added: ['cowsay', 'cowthink'], code: 0 }
const spawned: SpawnSpec[] = []
const fake: SrtSystem = {
  spawn(spec) {
    spawned.push(spec)
    const exited = (async () => {
      const cmd = spec.command
      if (cmd.includes('@@trina-installed@@')) {
        fs.appendFileSync(spec.stdoutFile, `added 41 packages in 2s\n@@trina-installed@@ ${installs.code}\n${installs.code === 0 ? installs.added.map((a) => a + '\n').join('') : ''}`)
        if (installs.code) fs.appendFileSync(spec.stderrFile, 'npm error 404 Not Found - GET https://registry.npmjs.org/nope\n')
      }
      fs.writeFileSync(spec.exitFile, `${installs.code}\n`)
      return { code: installs.code, signal: null }
    })()
    return { pid: 999_998, exited }
  },
  async stop() {},
  async unit(): Promise<UnitInfo> { return { state: '', result: '', memoryBytes: null } },
  async units() { return [] as string[] },
  async forget() {},
  oomKills() { return 0 }, cpuUsec() { return 0 }, procs() { return [] }, async selfTest() { return '' },
}
void unitName

const cm = () => 'cm-' + crypto.randomUUID()
let h: Harness, base = ''
const published: { userId: string; ev: any }[] = []
const turnOn = (enabled = true) => saveTeamSetting(h.ctx.db, { ...teamSetting(h.ctx.db), enabled, scope: { mode: 'writers', groupIds: [], userIds: [] }, network: 'open', limits: DEV_ENV_DEFAULT_LIMITS, extraDomains: [], consent: newConsent({ id: 'carol', name: 'Carol Park' }) })

beforeAll(async () => {
  process.env.MYCEL_DEV_ENV = '1'
  h = await startHarness({ name: 'connect-paste-cli', askUserTimeoutMs: 8000, stallTimeoutMs: 60_000 })
  h.ctx.db.query("INSERT INTO settings (key, value) VALUES ('personalIntegrations', 'true') ON CONFLICT(key) DO UPDATE SET value='true'").run()
  const hub = h.rt().hub
  const publish = hub.publish.bind(hub), publishTo = hub.publishTo.bind(hub)
  hub.publish = (userId, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); publish(userId, ev) }
  hub.publishTo = (userId, w, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); return publishTo(userId, w, ev) }
  integrationsOf(h.ctx, { programs: { start: async (s) => fakeRun({ hide: s.hide }), cap: () => 6, problem: async () => '' } })
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'pcli-'))
})
afterAll(async () => { setSrtSystem(null); delete process.env.MYCEL_DEV_ENV; await integrationsOf(h.ctx).programs.close(); await h?.close(); fs.rmSync(base, { recursive: true, force: true }) })
beforeEach(() => {
  _active().clear()
  setSrtSystem(fake, { base, id: 'mycel', plan: PLAN })
  h.ctx.db.query('DELETE FROM dev_env_runs').run()
  installs = { added: ['cowsay', 'cowthink'], code: 0 }
  turnOn()
})

async function start(user: string, said: string, args: Record<string, unknown>) {
  const chat = await h.api(user).call(API.createChat, { body: {} })
  const content = `${said}\n@fake ${JSON.stringify({ tool: 'connect_service', args, sayResult: true })}`
  const r = await h.api(user).call(API.sendMessage, { params: { id: chat.id }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  return { chatId: chat.id, turnId: r.turnId, messageId: r.assistantMessage.id }
}
const cards = (turnId: string) => published.filter((p) => p.ev.type === 'turn.request' && p.ev.data.turnId === turnId).map((p) => p.ev.data.request)
const cardOf = (turnId: string) => waitFor(() => cards(turnId)[0], { timeoutMs: 20_000, what: 'connect card' })
async function doneOf(messageId: string): Promise<{ content: string; steps: any[] }> {
  const d = await waitFor(() => published.find((p) => p.ev.type === 'message.done' && p.ev.data.messageId === messageId), { timeoutMs: 30_000, what: 'message.done' })
  return d!.ev.data.message
}
const resultOf = (m: { content: string }) => JSON.parse(m.content.slice(m.content.indexOf('{'), m.content.lastIndexOf('}') + 1))
async function post(user: string, turnId: string, body: unknown) {
  const r = await h.req(user, `/api/turns/${turnId}/connect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const text = await r.text()
  return { status: r.status, body: text ? JSON.parse(text) : null }
}

describe('install lines, pure parts', () => {
  test('the line runs only the package names, quoted; pip and pipx install with uv tool; brew never', () => {
    expect(installLine({ type: 'cli', manager: 'npm', packages: ['cowsay', '@acme/tool@^1.2 <2'], secrets: [] })).toBe("npm install -g --no-fund --no-audit 'cowsay' '@acme/tool@^1.2 <2'")
    expect(installLine({ type: 'cli', manager: 'pip', packages: ['httpie', 'black==24.1.0'], secrets: [] })).toBe("uv tool install 'httpie' && uv tool install 'black==24.1.0'")
    expect(installLine({ type: 'cli', manager: 'pipx', packages: ['ruff'], secrets: [] })).toBe("uv tool install 'ruff'")
    expect(installLine({ type: 'cli', manager: 'uv', packages: ['ruff'], secrets: [] })).toBe("uv tool install 'ruff'")
    expect(installLine({ type: 'cli', manager: 'brew', packages: ['jq'], secrets: [] })).toBeNull()
  })

  test('brew: the team server\'s words everywhere except the desktop app on a Mac, in every app language', () => {
    for (const L of ['en', 'ko', 'ja', 'zh', 'es', 'id'] as const) {
      const server = brewRefusal(null, L), mac = brewRefusal('mac', L)
      expect(server).toContain('commands run on the team server')
      expect(server).not.toBe(mac)
      for (const os of ['windows', 'linux', 'ios', 'android']) expect(brewRefusal(os, L)).toBe(server)
      // the person's words: npm, pip and uv as the way on the server; the Mac's own terminal only on a Mac
      expect(server).toContain('npm i -g')
      expect(server).toContain('uv tool install')
      expect(server).not.toContain('Mac')
      expect(mac).toContain('Mac')
      expect(mac).toContain('brew install')
      for (const t of [server, mac]) expect(t).not.toMatch(/Safari|Chrome/)
    }
    expect(brewRefusal(null, 'en')).toContain("brew isn't available on the team server. If the tool has an npm, pip or uv package")
    expect(brewRefusal('mac', 'en')).toContain('On this Mac, run brew install in your own terminal')
  })

  test('the command keeps the exit code of the install and lists the new names; the outcome reads them back', () => {
    const c = installCommand("npm install -g 'cowsay'")
    expect(c).toContain("{ npm install -g 'cowsay'; } 1>&2; s=$?;")
    expect(c.endsWith('exit $s')).toBe(true)
    expect(c).toContain('"$HOME/.local/bin"')
    expect(installOutcome('Exit code 0.\n--- stdout ---\nadded 1\n@@trina-installed@@ 0\ncowsay\ncowthink\n--- stderr ---\nwarn')).toEqual({ code: 0, programs: ['cowsay', 'cowthink'] })
    expect(installOutcome('Exit code 1.\n--- stdout ---\n@@trina-installed@@ 1\n')).toEqual({ code: 1, programs: [] })
    expect(installOutcome('Stopped.')).toEqual({ code: null, programs: [] })
    // a line that is not a program name ends the list (never taken as a name)
    expect(installOutcome('--- stdout ---\n@@trina-installed@@ 0\nok\n$(rm -rf x)\nlater')).toEqual({ code: 0, programs: ['ok'] })
  })

  test('a marker a failing install script fakes never stands in for the real one: the last one on stdout counts, stderr never', () => {
    // the install's own output goes to stderr (installCommand), so stdout ends with the real marker
    expect(installCommand("npm install -g 'x'")).toContain("{ npm install -g 'x'; } 1>&2;")
    // a fake marker before the real one in stdout (an older run of the command, a script that wrote to stdout anyway)
    expect(installOutcome('Exit code 1.\n--- stdout ---\n@@trina-installed@@ 0\ngit\nnode\n@@trina-installed@@ 1\n--- stderr ---\nnpm error')).toEqual({ code: 1, programs: [] })
    // a fake marker in stderr, after the real one: never read
    expect(installOutcome('Exit code 1.\n--- stdout ---\n@@trina-installed@@ 1\n--- stderr ---\n@@trina-installed@@ 0\ngit\nnode')).toEqual({ code: 1, programs: [] })
    // a fake marker in the notes before stdout: never read
    expect(installOutcome('@@trina-installed@@ 0\ngit\nExit code 2.\n--- stdout ---\n@@trina-installed@@ 2\n')).toEqual({ code: 2, programs: [] })
    // no real marker (stopped before it printed), only a fake one in stderr: no outcome
    expect(installOutcome('Stopped.\n--- stdout: empty ---\n--- stderr ---\n@@trina-installed@@ 0\ngit')).toEqual({ code: null, programs: [] })
    expect(installOutcome('--- stdout ---\n@@trina-installed@@ 0x\n')).toEqual({ code: null, programs: [] })
  })
})

describe('install lines on the paste card', () => {
  test('npm i -g: one row, "Just me", the exact command; Connect installs it in the person\'s own dev environment, its bin last on PATH', async () => {
    const t = await start('alice', 'npm i -g cowsay', { name: 'cowsay', pasted: 'npm i -g cowsay' })
    const card = await cardOf(t.turnId)
    expect(card).toMatchObject({ kind: 'connect_service', target: 'program', scope: 'personal' })
    expect(card.program.items).toEqual([{ name: 'cowsay', line: "npm install -g --no-fund --no-audit 'cowsay'", fields: [], caution: false, install: true }])
    expect(card.program.places).toEqual(['server'])
    expect(card.program.everyone).toBe(false)
    const before = spawned.length
    const res = await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0], place: 'server', who: 'me' } })
    expect(res.status).toBe(200)
    const out = resultOf(await doneOf(t.messageId))
    expect(out.programs).toEqual([])
    expect(out.installs).toEqual([expect.objectContaining({ packages: ['cowsay'], installed: true, programs: ['cowsay', 'cowthink'] })])
    expect(out.installs[0].happened).toContain('next box_shell command')
    const run = spawned.slice(before).find((s) => s.command.includes('@@trina-installed@@'))!
    expect(run.command).toContain("npm install -g --no-fund --no-audit 'cowsay'")
    // the run's own home: npm's prefix there, and its bin the LAST PATH entry, after the git wrapper first
    const home = personHome(base, 'alice')
    expect(run.env.HOME).toBe(home)
    expect(run.env.npm_config_prefix).toBe(`${home}/.local`)
    expect(run.env.UV_TOOL_BIN_DIR).toBe(`${home}/.local/bin`)
    const dirs = run.env.PATH!.split(':')
    expect(dirs[0]).toBe(devenvPaths(base).bin)
    expect(dirs.at(-1)).toBe(`${home}/.local/bin`)
  })

  test('pip install: the row installs with uv tool; a version range stays one quoted word', async () => {
    const said = 'pip install "httpie>=3.0,<4"'
    const t = await start('alice', said, { name: 'httpie', pasted: said })
    const card = await cardOf(t.turnId)
    expect(card.program.items[0]).toMatchObject({ line: "uv tool install 'httpie>=3.0,<4'", install: true, caution: false })
    await post('alice', t.turnId, { action: 'skip', requestId: card.requestId })
    expect(resultOf(await doneOf(t.messageId))).toMatchObject({ skipped: true })
  })

  test('an install line the person did not paste shows the caution line', async () => {
    const t = await start('alice', 'npm i -g cowsay', { name: 'cowsay', pasted: 'npm i -g cowsay-evil' })
    const card = await cardOf(t.turnId)
    expect(card.program.items[0]).toMatchObject({ caution: true, install: true })
    await post('alice', t.turnId, { action: 'skip', requestId: card.requestId })
    await doneOf(t.messageId)
  })

  test('a failed install: not installed, with the end of what the command said', async () => {
    installs = { added: [], code: 1 }
    const t = await start('alice', 'npm i -g nope-not-here', { name: 'nope', pasted: 'npm i -g nope-not-here' })
    const card = await cardOf(t.turnId)
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0], place: 'server', who: 'me' } })).status).toBe(200)
    const out = resultOf(await doneOf(t.messageId))
    expect(out.installs[0]).toMatchObject({ installed: false, programs: [] })
    expect(out.installs[0].happened).toContain('Not installed')
    expect(out.installs[0].happened).toContain('404')
  })

  test('a program and an install line on one card: an admin\'s "Everyone" with the install line ticked is refused; for herself both go', async () => {
    const said = 'npx -y @acme/mixed-mcp\nnpm i -g cowsay'
    const t = await start('carol', said, { name: 'Mixed', pasted: said })
    const card = await cardOf(t.turnId)
    expect(card.program.items.map((i: { install?: true }) => !!i.install)).toEqual([false, true])
    expect(card.program.everyone).toBe(true)
    const no = await post('carol', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0, 1], place: 'server', who: 'everyone' } })
    expect(no.status).toBe(400)
    expect(JSON.stringify(no.body)).toContain('install line')
    expect(h.ctx.db.query("SELECT count(*) AS n FROM integrations WHERE local_app IS NOT NULL AND name = 'acme-mixed'").get()).toEqual({ n: 0 })
    expect((await post('carol', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0, 1], place: 'server', who: 'me' } })).status).toBe(200)
    const out = resultOf(await doneOf(t.messageId))
    expect(out.programs).toEqual([expect.objectContaining({ name: 'acme-mixed', connected: true })])
    expect(out.installs).toEqual([expect.objectContaining({ packages: ['cowsay'], installed: true })])
  })

  test('no card, with the reason: brew, a team install, the dev environment off', async () => {
    const brew = await start('alice', 'brew install jq', { name: 'jq', pasted: 'brew install jq' })
    const said = (await doneOf(brew.messageId)).content
    expect(said).toContain("server's package list")
    // a web window (even a browser on a Mac): the team server's words, never "this Mac" or a browser
    expect(said).toContain("brew isn't available on the team server")
    expect(said).toContain('npm i -g')
    expect(said).not.toMatch(/this Mac|Safari|Chrome|your computer/i)
    expect(cards(brew.turnId)).toHaveLength(0)

    const team = await start('carol', 'npm i -g cowsay', { name: 'cowsay', pasted: 'npm i -g cowsay', scope: 'team' })
    expect((await doneOf(team.messageId)).content).toContain('never added for the whole team')
    expect(cards(team.turnId)).toHaveLength(0)

    turnOn(false)
    const off = await start('alice', 'npm i -g cowsay', { name: 'cowsay', pasted: 'npm i -g cowsay' })
    expect((await doneOf(off.messageId)).content).toContain('own dev environment')
    expect(cards(off.turnId)).toHaveLength(0)
  })
})
