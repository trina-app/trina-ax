// A program on this computer that the person pasted into a chat and added on the card (docs/decisions/
// 20261206-paste-connect.md D5, the desktop handover): the desktop manager (desktop/src/common/local-apps.ts) asks for
// each value the program has none of on this computer yet in its confirm (the settings it names and its secret
// arguments), puts a secret argument's value in place only at the start (the team server knows its name alone), never
// also into the environment, hides it in what goes back, and does not start one whose value is missing. The confirm
// window's answer (common/local-confirm.ts readAnswer) counts only with every field filled, one line each.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawn } from 'node:child_process'
import path from 'node:path'
import type { LocalAppSpec, LocalCall } from '@mycel/shared/api'
import { envValues, HIDDEN_VALUE, LocalApps } from '../../desktop/src/common/local-apps'
import { localConfirmView, readAnswer } from '../../desktop/src/common/local-confirm'

setDefaultTimeout(30_000)
const FAKE = path.join(import.meta.dir, '..', 'fixtures', 'local-apps', 'fake-mcp.ts')
const TEAM = 'team-1'
const KEY = 'sk-pasted-0123456789abcdef'
const spec: LocalAppSpec = { adapter: 'mcp', command: process.execPath, args: [FAKE, '--api-key', { secret: 'API_KEY' }], env: ['FAKE_TOKEN'] }

function harness(o: { values?: Record<string, string>; fill?: Record<string, string> | null } = {}) {
  const asked: { fields: string[]; lines: string[] }[] = []
  const settings: Record<string, string> = { ...o.values }
  const confirmed = new Map<string, string>()
  const spawned: { args: readonly string[]; env: Record<string, string | undefined> }[] = []
  const apps = new LocalApps({
    // as main/local-apps.ts: the window's values are kept before it answers yes
    confirm: async (c) => { asked.push({ fields: c.fields, lines: c.lines }); if (o.fill === null) return false; Object.assign(settings, o.fill ?? {}); return true },
    confirmed: (team, id) => confirmed.get(`${team}/${id}`) ?? null,
    setConfirmed: (team, id, h) => { confirmed.set(`${team}/${id}`, h) },
    settings: () => ({ ...settings }),
    isRoot: () => false,
    spawn: ((file: string, args: readonly string[], opts: { env?: Record<string, string | undefined> }) => { spawned.push({ args, env: opts.env ?? {} }); return spawn(file, args, opts as never) }) as never,
  })
  let n = 0
  const call = (message: Record<string, unknown>) => apps.call(TEAM, { callId: `c-${++n}`, turnId: null, connectionId: 'conn-p', name: 'Pasted', spec, message, deadline: Date.now() + 10_000 } satisfies LocalCall)
  const init = () => call({ jsonrpc: '2.0', id: `i${n}`, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })
  const tool = (name: string, args: Record<string, unknown> = {}) => call({ jsonrpc: '2.0', id: `t${n}`, method: 'tools/call', params: { name, arguments: args } })
  const text = (r: Awaited<ReturnType<typeof call>>) => ((r.message?.result as { content?: { text: string }[] })?.content ?? [])[0]?.text
  return { apps, asked, spawned, init, tool, text }
}
const all: LocalApps[] = []
afterAll(() => { for (const a of all) a.stopAll() })

describe('a pasted program on this computer', () => {
  test('the confirm asks for each value it has none of; the secret argument is put in place at the start, hidden in what goes back, never in its environment', async () => {
    const h = harness({ fill: { API_KEY: KEY, FAKE_TOKEN: 'tok-1234567' } })
    all.push(h.apps)
    expect(await h.init()).toMatchObject({ ok: true })
    expect(h.asked).toEqual([{ fields: ['FAKE_TOKEN', 'API_KEY'], lines: [`${process.execPath.includes(' ') ? `'${process.execPath}'` : process.execPath} ${FAKE} --api-key ••••`] }])
    expect(h.spawned[0]!.args).toContain(KEY)
    expect(h.spawned[0]!.env.API_KEY).toBeUndefined()
    expect(h.spawned[0]!.env.FAKE_TOKEN).toBe('tok-1234567')
    const argv = h.text(await h.tool('argv'))!
    expect(argv).not.toContain(KEY)
    expect(argv).toContain(HIDDEN_VALUE)
  })

  test('values kept on this computer already: nothing to fill, the plain confirm', async () => {
    const h = harness({ values: { API_KEY: KEY, FAKE_TOKEN: 'tok-1234567' } })
    all.push(h.apps)
    expect(await h.init()).toMatchObject({ ok: true })
    expect(h.asked[0]!.fields).toEqual([])
  })

  test('Cancel in the window: nothing starts', async () => {
    const h = harness({ fill: null })
    all.push(h.apps)
    expect(await h.init()).toMatchObject({ ok: false, failure: 'declined' })
    expect(h.spawned).toHaveLength(0)
  })

  test('a secret argument with no value on this computer: it does not start, and says which', async () => {
    const h = harness({ fill: { FAKE_TOKEN: 'tok-1234567' } })
    all.push(h.apps)
    const r = await h.init()
    expect(r).toMatchObject({ ok: false, failure: 'start_failed' })
    expect(r.error).toContain('API_KEY')
    expect(h.spawned).toHaveLength(0)
  })

  test('envValues: a value that is only a secret argument\'s stays out of the environment', () => {
    expect(envValues({ adapter: 'mcp', command: 'x', args: [{ secret: 'A' }, { secret: 'B' }], env: ['B'] }, { A: '1', B: '2', C: '3' })).toEqual({ B: '2', C: '3' })
  })

  test('the window\'s answer counts only with every field filled, one line each', () => {
    expect(readAnswer(['API_KEY'], { yes: true, values: { API_KEY: ' k-1 ' } })).toEqual({ API_KEY: 'k-1' })
    expect(readAnswer(['API_KEY'], { yes: true, values: { API_KEY: '' } })).toBeNull()
    expect(readAnswer(['API_KEY'], { yes: true, values: { API_KEY: 'a\nb' } })).toBeNull()
    expect(readAnswer(['API_KEY'], { yes: true, values: {} })).toBeNull()
    expect(readAnswer(['API_KEY'], { yes: false, values: { API_KEY: 'k' } })).toBeNull()
    expect(readAnswer(['bad name'], { yes: true, values: { 'bad name': 'k' } })).toBeNull()
    // extra values are dropped
    expect(readAnswer(['A'], { yes: true, values: { A: 'x', PATH: '/evil' } })).toEqual({ A: 'x' })
  })

  test('the window\'s words in every language', () => {
    for (const L of ['ko', 'en', 'id', 'ja', 'es', 'zh'] as const) {
      const v = localConfirmView(L, { name: 'Pasted', team: 'Acme', lines: ['npx x --key ••••'], program: '/usr/bin/npx', fields: ['API_KEY'] })
      expect(v.fieldsLabel.length).toBeGreaterThan(0)
      expect(v.fieldHint.length).toBeGreaterThan(0)
      expect(v.from).toContain('Pasted')
    }
  })
})
