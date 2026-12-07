// Continue a local Claude Code session (docs/decisions/20261207-continue-claude-session.md): the pure summary parser
// (shared/src/claude-session.ts) and the desktop file side (desktop/src/common/claude-sessions.ts). Made-up sample
// lines in the shape of Claude Code 2.1.3xx session files only; a temporary data folder, never the real one.
import { afterAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { infoFromHead, newSummaryBuilder, projectSlug, redactCommand } from '@mycel/shared/claude-session'
import { claudeDataDir, listClaudeSessions, summarizeClaudeSession } from '../../desktop/src/common/claude-sessions'

const FOLDER = '/work/sample-app'
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const j = (o: unknown) => JSON.stringify(o)
let t = 0
const ts = () => new Date(Date.UTC(2026, 11, 1, 9, 0, t++)).toISOString()
const user = (content: unknown, extra: Record<string, unknown> = {}) => j({ type: 'user', cwd: FOLDER, gitBranch: 'feat/sample', timestamp: ts(), message: { role: 'user', content }, ...extra })
const assistant = (content: unknown[], extra: Record<string, unknown> = {}) => j({ type: 'assistant', timestamp: ts(), message: { role: 'assistant', content }, ...extra })
const tool = (name: string, input: Record<string, unknown>) => ({ type: 'tool_use', id: `t${t}`, name, input })

function summarize(lines: string[], folder = FOLDER) {
  const b = newSummaryBuilder({ id: ID, folder })
  for (const l of lines) b.line(l)
  return b.finish()
}

describe('summary', () => {
  test('goal skips engine-written user lines; string and array content', () => {
    const s = summarize([
      user('<command-name>/clear</command-name>'),
      user('caveat', { isMeta: true }),
      user([{ type: 'text', text: '<system-reminder>be nice</system-reminder>' }]),
      user([{ type: 'tool_result', tool_use_id: 'x', content: 'secret tool output' }]),
      user('summary of before', { isCompactSummary: true }),
      user([{ type: 'text', text: 'Add a dark mode toggle to the sample settings page' }]),
      user('a later prompt'),
    ])
    expect(s.goal).toBe('Add a dark mode toggle to the sample settings page')
    expect(summarize([user('  Fix the login form  ')]).goal).toBe('Fix the login form')
    expect(summarize([user('x'.repeat(400))]).goal!.length).toBe(300)
  })

  test('files, commands, last state, branch, times, titles, compactions', () => {
    const s = summarize([
      j({ type: 'custom-title', customTitle: 'old name', sessionId: ID }),
      user('Build the thing'),
      assistant([{ type: 'thinking', thinking: 'private thoughts' }, { type: 'text', text: 'Starting.' }]),
      assistant([tool('Edit', { file_path: `${FOLDER}/src/a.ts`, old_string: 'OLD-TEXT', new_string: 'NEW-TEXT' })]),
      assistant([tool('Write', { file_path: `${FOLDER}/src/b.ts`, content: 'WRITTEN-CONTENT' })]),
      assistant([tool('Edit', { file_path: `${FOLDER}/src/a.ts`, old_string: 'x', new_string: 'y' })]),
      assistant([tool('MultiEdit', { file_path: '/elsewhere/c.ts', edits: [] })]),
      assistant([tool('Read', { file_path: `${FOLDER}/src/read-only.ts` })]),
      ...['ls', 'bun test', 'git status', 'git diff', 'bun run build\nsecond line', 'git log -1'].map((c) => assistant([tool('Bash', { command: c })])),
      j({ type: 'system', subtype: 'compact_boundary', timestamp: ts() }),
      j({ type: 'system', subtype: 'informational', content: 'compact_boundary mentioned' }),
      j({ type: 'ai-title', aiTitle: 'AI named it' }),
      j({ type: 'custom-title', customTitle: 'Dark mode work' }),
      j({ type: 'future-type', whatever: 1 }),
      'not json at all',
      assistant([{ type: 'text', text: 'Done: tests pass.' }, { type: 'image', source: { type: 'base64', data: 'AAAA' } }], { gitBranch: 'feat/later' }),
    ])
    expect(s.title).toBe('Dark mode work')
    expect(s.files).toEqual(['src/a.ts', 'src/b.ts', '/elsewhere/c.ts'])
    expect(s.commands).toEqual(['bun test', 'git status', 'git diff', 'bun run build', 'git log -1'])
    expect(s.lastState).toBe('Done: tests pass.')
    expect(s.branch).toBe('feat/later')
    expect(s.compactions).toBe(1)
    expect(s.startedAt).toMatch(/^2026-12-01T09:/)
    expect(s.updatedAt! > s.startedAt!).toBe(true)
    expect(s.truncated).toBe(false)
    const text = JSON.stringify(s)
    for (const never of ['OLD-TEXT', 'NEW-TEXT', 'WRITTEN-CONTENT', 'private thoughts', 'AAAA', 'read-only.ts']) expect(text).not.toContain(never)
  })

  test('ai title when no custom title; sidechain lines skipped; over-long line skipped', () => {
    const s = summarize([
      user('side goal', { isSidechain: true }),
      assistant([tool('Write', { file_path: `${FOLDER}/side.ts`, content: '' })], { isSidechain: true }),
      j({ type: 'ai-title', aiTitle: 'Named by AI' }),
      user('main goal'),
      assistant([{ type: 'text', text: 'y'.repeat(300 * 1024) }]),
    ])
    expect(s.title).toBe('Named by AI')
    expect(s.goal).toBe('main goal')
    expect(s.files).toEqual([])
    expect(s.lastState).toBeNull()
  })

  test('more than 30 files: first 30, truncated', () => {
    const s = summarize(Array.from({ length: 33 }, (_, i) => assistant([tool('Write', { file_path: `${FOLDER}/f${i}.ts`, content: '' })])))
    expect(s.files.length).toBe(30)
    expect(s.files[0]).toBe('f0.ts')
    expect(s.truncated).toBe(true)
  })
})

describe('redactCommand', () => {
  test('hides token-like strings', () => {
    const cases = [
      `curl -H 'Authorization: Bearer abc.def.ghi' https://api.example.test`,
      'curl -H "X: y" --oauth Bearer zzzzsecretvalue https://x.test',
      'git push https://ghp_ABCDEFGHIJKLMNOPQRSTUVWX1234@github.example',
      'OPENAI=sk-proj-AbCdEfGhIjKlMnOpQrSt12 node run.js',
      'API_KEY=plainvalue123 GITHUB_TOKEN="quoted value" bun dev',
      'aws s3 ls --access AKIAABCDEFGHIJKLMNOP',
      'slack xoxb-1234567890-abcdefghij',
      'echo dGhpcyBpcyBhIGxvbmcgYmFzZTY0IHN0cmluZzEyMw==',
      'echo 0123456789abcdef0123456789abcdef',
    ]
    for (const c of cases) expect(redactCommand(c)).toContain('•••')
    const out = cases.map(redactCommand).join('\n')
    for (const secret of ['abc.def.ghi', 'zzzzsecretvalue', 'ghp_ABC', 'sk-proj', 'plainvalue123', 'quoted value', 'AKIAABCD', 'xoxb-123', 'dGhpcyBp', '0123456789abcdef0123']) expect(out).not.toContain(secret)
    expect(redactCommand('bun test tests/unit/some-very-long-component-name-for-tests.test.ts')).toBe('bun test tests/unit/some-very-long-component-name-for-tests.test.ts')
  })

  test('a summary command is redacted', () => {
    const s = summarize([assistant([tool('Bash', { command: 'GH_TOKEN=ghp_ABCDEFGHIJKLMNOPQRSTUVWX1234 gh pr list' })])])
    expect(s.commands[0]).toBe('GH_TOKEN=••• gh pr list')
  })
})

describe('projectSlug and infoFromHead', () => {
  test('slug rule', () => {
    expect(projectSlug('/Users/sample/my_app.v2')).toBe('-Users-sample-my-app-v2')
    expect(projectSlug('C:\\work\\app')).toBe('C--work-app')
  })

  test('list entry', () => {
    const i = infoFromHead({ id: ID, sizeBytes: 123, mtime: '2026-12-01T10:00:00.000Z', lines: [
      user('<local-command-stdout>x</local-command-stdout>', { entrypoint: 'cli' }),
      user('z'.repeat(200)),
      j({ type: 'ai-title', aiTitle: 'A title' }),
    ] })
    expect(i.startedAt).toMatch(/^2026-12-01T09:/)
    expect(i).toEqual({ id: ID, title: 'A title', firstPrompt: 'z'.repeat(119) + '…', startedAt: i.startedAt, updatedAt: '2026-12-01T10:00:00.000Z', branch: 'feat/sample', source: 'cli', sizeBytes: 123 })
    for (const e of ['sdk-ts', 't3-code', 'claude-desktop']) expect(infoFromHead({ id: ID, sizeBytes: 1, mtime: 'm', lines: [user('hi', { entrypoint: e })] }).source).toBe('other')
  })
})

describe('session files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-sessions-'))
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }))
  const folder = path.join(root, 'work', 'my_app')
  const other = path.join(root, 'work', 'my-app')
  fs.mkdirSync(folder, { recursive: true })
  fs.mkdirSync(other, { recursive: true })
  const real = fs.realpathSync(folder)
  const dataDir = path.join(root, 'data')
  const dir = path.join(dataDir, 'projects', projectSlug(real))
  fs.mkdirSync(path.join(dir, 'subagents'), { recursive: true })
  const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444']
  const write = (name: string, cwd: string, mtime: number, prompt: string) => {
    const f = path.join(dir, name)
    fs.writeFileSync(f, [j({ type: 'file-history-snapshot' }), user(prompt, { cwd }), j({ type: 'custom-title', customTitle: `T ${prompt}` })].join('\n') + '\n')
    fs.utimesSync(f, mtime, mtime)
  }
  write(`${ids[0]}.jsonl`, folder, 1000, 'older')
  write(`${ids[1]}.jsonl`, folder, 2000, 'newer')
  write(`${ids[2]}.jsonl`, other, 3000, 'collides') // same slug, other folder
  write('not-a-uuid.jsonl', folder, 4000, 'bad name')
  write(`subagents/${ids[3]}.jsonl`, folder, 4000, 'sub')
  fs.symlinkSync(path.join(dir, `${ids[0]}.jsonl`), path.join(dir, `${ids[3]}.jsonl`))

  test('data dir', () => {
    expect(claudeDataDir({ env: { CLAUDE_CONFIG_DIR: '/opt/claude-data' }, home: '/home/sample' })).toBe('/opt/claude-data')
    expect(claudeDataDir({ env: { CLAUDE_CONFIG_DIR: 'relative' }, home: '/home/sample' })).toBe(path.join('/home/sample', '.claude'))
    expect(claudeDataDir({ env: {}, home: '/home/sample' })).toBe(path.join('/home/sample', '.claude'))
  })

  test('lists only this folder\'s uuid files, newest first, no symlinks', async () => {
    expect(projectSlug(fs.realpathSync(other))).toBe(projectSlug(real))
    const list = await listClaudeSessions(folder, { dataDir })
    expect(list.map((s) => s.id)).toEqual([ids[1], ids[0]])
    expect(list[0]).toMatchObject({ title: 'T newer', firstPrompt: 'newer', source: 'cli' })
    expect((await listClaudeSessions(folder, { dataDir, limit: 1 })).length).toBe(1)
    expect(await listClaudeSessions(path.join(root, 'missing'), { dataDir })).toEqual([])
  })

  test('summary: found, unknown id, other folder, path traversal', async () => {
    expect(await summarizeClaudeSession(folder, ids[1], { dataDir })).toMatchObject({ id: ids[1], goal: 'newer', title: 'T newer', truncated: false })
    expect(await summarizeClaudeSession(folder, '99999999-9999-4999-8999-999999999999', { dataDir })).toBeNull()
    expect(await summarizeClaudeSession(folder, ids[2], { dataDir })).toBeNull()
    expect(await summarizeClaudeSession(folder, ids[3], { dataDir })).toBeNull()
    expect(await summarizeClaudeSession(folder, `../${ids[0]}`, { dataDir })).toBeNull()
    expect(await summarizeClaudeSession(folder, 'not-a-uuid', { dataDir })).toBeNull()
  })

  test('a long line in a file is skipped while streaming', async () => {
    const id = '55555555-5555-4555-8555-555555555555'
    const f = path.join(dir, `${id}.jsonl`)
    fs.writeFileSync(f, [user('goal here', { cwd: folder }), assistant([{ type: 'text', text: 'q'.repeat(400 * 1024) }]), assistant([{ type: 'text', text: 'end state' }])].join('\n') + '\n')
    expect(await summarizeClaudeSession(folder, id, { dataDir })).toMatchObject({ goal: 'goal here', lastState: 'end state' })
  })
})
