// Personal CLI installs from a paste card (server/src/chat/connect-paste.ts install lines; plan docs/AGENTS/plan/
// 20261206-0834-paste-mcp-command-connect.md PR-7, decision D8): `npm i -g x`, `pip install x` show on the program card
// as rows of their own, for the person alone; after Connect the tool runs the install in the person's own dev
// environment through box_shell's host. A fake srt system records each run (real srt runs are Linux only: the Docker
// suite's attack lines CLI1 and CLI2, tests/linux/srt-attack.ts). Covers:
//   - the card row: the exact command (package names only, quoted), "Just me", the twin rule's caution;
//   - the run: npm's prefix and uv's tools in the run's home, their bin LAST on PATH after the git wrapper;
//   - what the AI hears: installed and the programs it added, or not installed with the command's end;
//   - refused with the reason, no card: brew (the team server's words, the Mac's only from the desktop app on a Mac), team scope, the dev environment off; "Everyone" with an install line;
//   - an install line that does not run here: its real cause (confidential or shared chat, off for the team, the person
//     not in scope, no dev environment), told to the AI and shown on the card, never "the server is broken";
//   - a pasted program that never answers MCP (a setup step such as `npx skills add …`): not saved, the AI told it is a
//     setup command (owner 2026-12-10).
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
import { brewRefusal, commandsOff, installCommand, installLine, installOutcome, NOT_CONNECTOR_NOTE } from '../../server/src/chat/connect-paste'
import { tr } from '../../server/src/chat/i18n'
import { B_TOOL_DESCRIPTIONS } from '../../server/src/chat/tools'
import { TERMINAL_HEAVY_JOBS_RULE } from '../../server/src/chat/prompt'
import { sharedShellDescription, srtShellDescription } from '../../server/src/devenv/tool'
import { DEV_ENV_DEFAULT_DOMAINS } from '@mycel/shared'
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
  // a program whose arguments name `skills` exits at once, as `npx skills add …` does (a setup step, not an MCP server)
  integrationsOf(h.ctx, { programs: { start: async (s) => { const r = fakeRun({ hide: s.hide }); if (s.spec.args.includes('skills')) queueMicrotask(() => r.crash()); return r }, cap: () => 6, problem: async () => '' } })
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

describe('a setup recipe goes to the server\'s own ways, never to connect_service pasted (owner 2026-12-10: "이게 서버에선 안되나?")', () => {
  test('connect_service: pasted is only an MCP server\'s command or config; a recipe signs in by name, installs with box_shell, adds skills as the person\'s own', () => {
    const d = B_TOOL_DESCRIPTIONS.connect_service
    expect(d).toContain("pasted is only for an MCP server's command or config")
    expect(d).toContain('A setup recipe (install a command-line tool, log in with it, add skills')
    expect(d).toContain('is not a connector: never pass it as pasted')
    expect(d).toContain('connect it by its name alone')
    expect(d).toContain('if a connection to it exists, this reconnects it')
    expect(d).toContain('install the command-line tool with box_shell')
    expect(d).toContain("as the person's own skills")
    expect(d).toContain("Use the person's computer only when the server has no way to do it.")
  })
  test('box_shell and the heavy-jobs rule: a login goes through the service\'s MCP connector on the server; the computer only without one', () => {
    for (const t of [srtShellDescription(false), srtShellDescription(true)]) {
      expect(t).toContain("sign in through its MCP connector on the server instead (connect_service with the service's name when it is in the app's list)")
      expect(t).toContain('tell the person to do a login on their own computer only when the service has no such connector')
    }
    expect(sharedShellDescription(false)).toContain('signs in through its MCP connector on the server (connect_service), not a CLI login')
    expect(TERMINAL_HEAVY_JOBS_RULE).toContain('Setting up a service is not heavy work')
    expect(TERMINAL_HEAVY_JOBS_RULE).toContain('use the computer for it only when the server has no way to do it')
  })
  test('GitHub release downloads reach their host now (release-assets), as before (objects)', () => {
    expect(DEV_ENV_DEFAULT_DOMAINS).toContain('release-assets.githubusercontent.com')
    expect(DEV_ENV_DEFAULT_DOMAINS).toContain('objects.githubusercontent.com')
  })
})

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
    const offSaid = (await doneOf(off.messageId)).content
    expect(offSaid).toContain('the team has the dev environment turned off')
    expect(offSaid).toContain('never that the server is broken')
    expect(cards(off.turnId)).toHaveLength(0)
  })
})

describe('an install line that does not run here: the real cause, for the AI and on the card', () => {
  const stub = (o: { devEnv?: object; host?: boolean; down?: 'member' | 'staff'; chatId?: string; userId?: string; L?: 'en' | 'ko' }) => ({
    devEnv: o.devEnv, boxShellHost: o.host ? {} : null, devEnvDown: o.down ?? null,
    spec: { locale: o.L ?? 'en', chatId: o.chatId ?? 'chat-none', userId: o.userId ?? 'alice' }, rt: { db: h.ctx.db, files: h.rt().files },
  }) as any
  test('each cause has its own words; box_shell offered in a home of the person\'s own is none', async () => {
    expect(commandsOff(stub({ devEnv: { project: null }, host: true }))).toBeNull()
    expect(commandsOff(stub({ devEnv: { project: null, shared: {} }, host: true }))?.key).toBe('installOffShared')
    // the dev environment on, box_shell left out for another reason: no confidential chat is inferred from it
    expect(commandsOff(stub({ devEnv: { project: null } }))?.key).toBe('installOffHere')
    const secret = (await h.api('alice').call(API.createChat, { body: {} })).id
    h.ctx.db.query('INSERT INTO safe_ops_chats(chat_id, material) VALUES (?, 1) ON CONFLICT(chat_id) DO UPDATE SET material=1').run(secret)
    try { expect(commandsOff(stub({ chatId: secret }))?.key).toBe('installOffConfidential'); expect(commandsOff(stub({ chatId: secret, devEnv: { project: null } }))?.key).toBe('installOffConfidential') } finally { h.ctx.db.query('DELETE FROM safe_ops_chats WHERE chat_id = ?').run(secret) }
    expect(commandsOff(stub({ down: 'member' }))?.key).toBe('installOffServer')
    turnOn(false)
    expect(commandsOff(stub({}))).toMatchObject({ key: 'installOffTeam', vars: { where: expect.stringContaining('›') } })
    turnOn()
    saveTeamSetting(h.ctx.db, { ...teamSetting(h.ctx.db), scope: { mode: 'selected', groupIds: [], userIds: ['bob'] } })
    expect(commandsOff(stub({ userId: 'alice' }))?.key).toBe('installOffScope')
    expect(commandsOff(stub({ userId: 'bob' }))?.key).toBe('installOffHere')
    delete process.env.MYCEL_DEV_ENV
    try { expect(commandsOff(stub({}))?.key).toBe('installOffServer') } finally { process.env.MYCEL_DEV_ENV = '1' }
  })

  test('the words: the cause and who fixes it, in every app language, never "broken"', () => {
    const keys = ['installOffConfidential', 'installOffShared', 'installOffScope', 'installOffTeam', 'installOffServer', 'installOffHere'] as const
    for (const L of ['en', 'ko', 'ja', 'zh', 'es', 'id'] as const) {
      const said = keys.map((k) => tr(k, L, { where: 'W' }))
      expect(new Set(said).size).toBe(keys.length)
      for (const t of said) expect(t).not.toMatch(/broken|not accepting|\{where\}/i)
      expect(tr('installOffScope', L, { where: 'W' })).toContain('W')
      expect(tr('installOffTeam', L, { where: 'W' })).toContain('W')
    }
    expect(tr('installOffConfidential', 'en')).toContain('confidential chat')
    expect(tr('installOffScope', 'en', { where: 'Admin' })).toContain("You're not among the people your team lets run commands")
  })

  test('a program and an install line, the person out of scope: the card shows the cause, the AI hears it', async () => {
    saveTeamSetting(h.ctx.db, { ...teamSetting(h.ctx.db), scope: { mode: 'selected', groupIds: [], userIds: ['bob'] } })
    const said = 'npx -y @acme/scoped-mcp\nnpm i -g cowsay'
    const t = await start('alice', said, { name: 'Scoped', pasted: said })
    const card = await cardOf(t.turnId)
    expect(card.program.items.map((i: { install?: true }) => !!i.install)).toEqual([false])
    expect(card.program.notes).toEqual([expect.stringContaining("You're not among the people your team lets run commands")])
    await post('alice', t.turnId, { action: 'skip', requestId: card.requestId })
    const out = resultOf(await doneOf(t.messageId))
    expect(out.note).toContain('this person is not among the people the team lets run commands')
    expect(out.note).not.toContain('commands do not run for this person here')
  })
})

describe('a pasted program that never answers MCP is not a connector', () => {
  test('`npx skills add …` exits at once: nothing saved, the card closes, the AI hears it is a setup command', async () => {
    const said = 'npx skills add acme/skills'
    const t = await start('alice', said, { name: 'skills', pasted: said })
    const card = await cardOf(t.turnId)
    const res = await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0], place: 'server', who: 'me' } })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ state: 'skipped', lastError: expect.stringContaining("isn't a connector") })
    const out = resultOf(await doneOf(t.messageId))
    expect(out.programs).toEqual([{ name: 'skills', connected: false, status: 'not_a_connector', happened: NOT_CONNECTOR_NOTE }])
    expect(NOT_CONNECTOR_NOTE).toContain('box_shell')
    expect(h.ctx.db.query("SELECT count(*) AS n FROM integrations WHERE local_app IS NOT NULL AND name = 'skills'").get()).toEqual({ n: 0 })
  })

  test('one that answers initialize is saved and connected', async () => {
    const said = 'npx -y @acme/answers-mcp'
    const t = await start('alice', said, { name: 'Answers', pasted: said })
    const card = await cardOf(t.turnId)
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, program: { items: [0], place: 'server', who: 'me' } })).body).toMatchObject({ state: 'connected' })
    const out = resultOf(await doneOf(t.messageId))
    expect(out.programs).toEqual([expect.objectContaining({ connected: true })])
    expect(h.ctx.db.query("SELECT count(*) AS n FROM integrations WHERE local_app IS NOT NULL AND status = 'connected' AND local_app LIKE '%answers-mcp%'").get()).toEqual({ n: 1 })
  })
})
