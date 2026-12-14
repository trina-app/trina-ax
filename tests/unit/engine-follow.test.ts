// The daily engine follow (scripts/ci/engine-follow.ts, .github/workflows/engine-follow.yml): which release is newer,
// what never reaches an issue or a PR (secrets and sign-in values), which release notes are flagged, how the pin and
// the guides move. No network here: the parts that fetch are thin around these.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { alreadyOpen, bumpFiles, checkBumpDir, checkCatalogFile, checkGateArtifact, claudeSections, CLAUDE_GUIDES, codexTagVersion, compareVersions, moveGuidePins, newerThan, readGateResult, redact, setPin, summarize } from '../../scripts/ci/engine-follow'
import crypto from 'node:crypto'
import os from 'node:os'
import { grantOf, loadWorkflows } from '../../scripts/ci/workflow-permissions'

const ROOT = path.join(import.meta.dir, '..', '..')

describe('versions', () => {
  test('newer only for a plain release above the pin', () => {
    expect(compareVersions('2.1.333', '2.1.330')).toBe(1)
    expect(compareVersions('2.1.40', '2.1.333')).toBe(-1)
    expect(newerThan('2.1.333', '2.1.330')).toBeNull() // the stable channel behind the pin: nothing to do
    expect(newerThan('2.1.333', '2.1.340')).toBe('2.1.340')
    expect(newerThan('2.1.333', '2.1.333')).toBeNull()
    for (const bad of ['2.1.340-beta.1', 'latest', '', null, '2.1.340\n<html>']) expect(newerThan('2.1.333', bad)).toBeNull()
    expect(codexTagVersion('rust-v0.172.0')).toBe('0.172.0')
    for (const t of ['rust-v0.162.0-alpha.3', 'v0.172.0', 'rust-v0.172', 'rust-v0.172.0 ']) expect(codexTagVersion(t), t).toBe(t.trim() === 'rust-v0.172.0' ? '0.172.0' : null)
  })
})

describe('redact: nothing secret reaches an issue or a PR', () => {
  test('keys, tokens, sign-in values and private keys are blanked', () => {
    const secrets = [
      'sk-ant-oat01-' + 'A'.repeat(90), 'sk-ant-oat02-' + 'b'.repeat(60), 'sk-ant-api03-' + 'C'.repeat(80), 'sk-proj-' + 'D'.repeat(40),
      'sk-or-v1-' + 'e'.repeat(60), 'mpx_' + 'F'.repeat(43), 'ghp_' + 'G'.repeat(36), 'github_pat_' + 'H'.repeat(60),
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.' + 'I'.repeat(30),
    ]
    const text = [
      ...secrets.map((s) => `token in a log: ${s} end`),
      'Authorization: Bearer abcdefghijklmnop1234',
      'open https://claude.ai/oauth/authorize?code=true&client_id=c1&code_challenge=XyZ123456789&state=ST4TE123 now',
      'callback?code=AUTHCODE123#state', '"api_key": "abcdefghijklmnopqrstuv"', 'password=hunter2hunter2hunter2',
      '-----BEGIN OPENSSH PRIVATE KEY-----\nAAAAB3NzaC1yc2E\n-----END OPENSSH PRIVATE KEY-----',
    ].join('\n')
    const out = redact(text)
    for (const s of [...secrets, 'abcdefghijklmnop1234', 'XyZ123456789', 'ST4TE123', 'AUTHCODE123', 'abcdefghijklmnopqrstuv', 'hunter2hunter2hunter2', 'AAAAB3NzaC1yc2E']) expect(out).not.toContain(s)
    expect(out).toContain('[private key]')
  })
  test('ordinary test output stays readable; a runaway line is cut', () => {
    const t = 'PASS init: main tools are Task, WebSearch and ours only\nFAIL rounds: {"status":"done","n":2}\n40/41 checks passed (claude 2.1.340)'
    expect(redact(t)).toBe(t)
    expect(redact('x'.repeat(5000)).length).toBeLessThan(2100)
  })
})

describe('release notes', () => {
  const changelog = '# Changelog\n\n## 2.1.341\n\n- Added a built-in plugin that loads in -p\n- [VSCode] Improved the built-in plugin tab\n- Fixed a typo in the welcome screen\n\n## 2.1.340\n\n- Changed `--tools` to accept\n  two spellings\n- Changed the setup-token sign-in link\n\n## 2.1.333\n\n- old item\n'
  test('the sections after the pin up to the new version, items joined across lines', () => {
    const s = claudeSections(changelog, '2.1.333', '2.1.341')
    expect(s.map((x) => x.version)).toEqual(['2.1.341', '2.1.340'])
    expect(s[1]!.items[0]).toBe('Changed `--tools` to accept two spellings')
  })
  test('flagged: what touches the locked profile; not editor-only items or plain fixes', () => {
    const out = summarize('claude', claudeSections(changelog, '2.1.333', '2.1.341'), '2.1.333', '2.1.341')
    expect(out).toContain('[built-in plugins / mods] Added a built-in plugin that loads in -p')
    expect(out).toContain('[tools] Changed `--tools`')
    expect(out).toContain('[sign-in / tokens] Changed the setup-token sign-in link')
    expect(out).not.toContain('[VSCode]')
    expect(out).not.toContain('typo')
    expect(out).toContain('3 of 5 items flagged')
  })
})

describe('moving the pin', () => {
  test('versions.json: only that key, the note after a version dropped', () => {
    const v = '{\n  "claude-code": "2.1.333",\n  "codex-cli": "0.163.0",\n  "x": "2.1.333"\n}\n'
    expect(setPin(v, 'claude', '2.1.340')).toBe('{\n  "claude-code": "2.1.340",\n  "codex-cli": "0.163.0",\n  "x": "2.1.333"\n}\n')
    expect(setPin(v, 'codex', '0.172.0')).toContain('"codex-cli": "0.172.0"')
    expect(() => setPin('{}', 'claude', '2.1.340')).toThrow()
  })
  test('the guides: the install lines only, every guide the docs test checks', () => {
    expect(moveGuidePins('curl -fsSL https://claude.ai/install.sh | bash -s 2.1.333 and `claude install 2.1.333`; tested on 2.1.333', '2.1.333', '2.1.340'))
      .toBe('curl -fsSL https://claude.ai/install.sh | bash -s 2.1.340 and `claude install 2.1.340`; tested on 2.1.333')
    const docsTest = fs.readFileSync(path.join(ROOT, 'tests/unit/docs-claude-pin.test.ts'), 'utf8')
    for (const g of CLAUDE_GUIDES) expect(docsTest).toContain(`'${g}'`)
  })
})

describe('the duplicate check fails closed', () => {
  test('a failed or unreadable lookup counts as open (skip the version); only two clean zeros mean nothing is open', () => {
    const calls: string[][] = []
    const gh = (answers: { exitCode: number; stdout: string }[]) => (a: string[]) => { calls.push(a); return answers.shift() ?? { exitCode: 1, stdout: '' } }
    expect(alreadyOpen('claude', '2.1.340', gh([{ exitCode: 0, stdout: '0\n' }, { exitCode: 0, stdout: '0\n' }]))).toBe(false)
    expect(alreadyOpen('claude', '2.1.340', gh([{ exitCode: 0, stdout: '1\n' }]))).toBe(true)
    expect(alreadyOpen('claude', '2.1.340', gh([{ exitCode: 1, stdout: '' }]))).toBe(true) // gh failed: treated as open
    expect(alreadyOpen('codex', '0.180.0', gh([{ exitCode: 0, stdout: '0' }, { exitCode: 4, stdout: '' }]))).toBe(true)
    expect(alreadyOpen('codex', '0.180.0', gh([{ exitCode: 0, stdout: '' }]))).toBe(true) // no answer
    expect(alreadyOpen('codex', '0.180.0', gh([{ exitCode: 0, stdout: 'rate limited' }]))).toBe(true)
    expect(calls[0]).toContain('"Claude Code 2.1.340" in:title')
  })
})

describe('the gate\'s artifact is data, never code', () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ef-gate-'))
  const locked = (v: string, extra: Record<string, unknown> = {}) => ({ client_version: v, models: [{ slug: 'gpt-x', shell_type: 'disabled', tool_mode: 'direct', apply_patch_tool_type: null, ...extra }] })
  test('only result.txt, catalog.json and logs/gate-*.log, as regular files', () => {
    const d = tmp()
    fs.writeFileSync(path.join(d, 'result.txt'), 'engine=codex\nversion=0.180.0\nok=true\nsteps=units:success\n')
    fs.mkdirSync(path.join(d, 'logs')); fs.writeFileSync(path.join(d, 'logs', 'gate-units.log'), 'PASS')
    fs.writeFileSync(path.join(d, 'catalog.json'), JSON.stringify(locked('0.180.0')))
    expect(checkGateArtifact(d)).toEqual(['catalog.json', 'logs/gate-units.log', 'result.txt'])
    for (const [name, make] of [
      ['a planted script', () => { fs.mkdirSync(path.join(d, 'scripts/ci'), { recursive: true }); fs.writeFileSync(path.join(d, 'scripts/ci/engine-follow.ts'), 'evil') }],
      ['a symlink', () => fs.symlinkSync('/etc/passwd', path.join(d, 'logs', 'gate-x.log'))],
      ['an archive', () => fs.writeFileSync(path.join(d, 'changed.tgz'), 'x')],
      ['another file', () => fs.writeFileSync(path.join(d, 'logs', 'notes.txt'), 'x')],
    ] as const) {
      make()
      expect(() => checkGateArtifact(d), name).toThrow()
      for (const p of ['scripts', 'logs/gate-x.log', 'changed.tgz', 'logs/notes.txt']) fs.rmSync(path.join(d, p), { recursive: true, force: true })
    }
    expect(checkGateArtifact(d)).toHaveLength(3)
  })
  test('result.txt must name what the check job asked for; anything odd is refused', () => {
    const want = { engine: 'codex' as const, version: '0.180.0' }
    expect(readGateResult('engine=codex\nversion=0.180.0\nok=true\nsteps=codex-managed:success units:success\n', want)).toEqual({ ok: true, steps: 'codex-managed:success units:success' })
    for (const bad of ['engine=claude\nversion=0.180.0\nok=true\n', 'engine=codex\nversion=0.181.0\nok=true\n', 'engine=codex\nversion=0.180.0\nok=yes\n',
      'engine=codex\nversion=0.180.0\nok=true\nsteps=$(curl evil)\n']) expect(() => readGateResult(bad, want), bad).toThrow()
  })
  test('the Codex catalog: that version\'s, every model locked, a regular file', () => {
    const d = tmp(), f = path.join(d, 'catalog.json')
    fs.writeFileSync(f, JSON.stringify(locked('0.180.0')))
    expect(checkCatalogFile(f, '0.180.0').models[0].slug).toBe('gpt-x')
    expect(() => checkCatalogFile(f, '0.181.0')).toThrow()
    fs.writeFileSync(f, JSON.stringify(locked('0.180.0', { shell_type: 'unified_exec' })))
    expect(() => checkCatalogFile(f, '0.180.0')).toThrow()
    fs.writeFileSync(f, 'not json')
    expect(() => checkCatalogFile(f, '0.180.0')).toThrow()
    fs.rmSync(f); fs.symlinkSync(path.join(d, 'elsewhere.json'), f)
    expect(() => checkCatalogFile(f, '0.180.0')).toThrow()
  })
})

describe('the report takes only the bytes the bump job made', () => {
  const make = (engine: 'claude' | 'codex', v: string) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ef-bump-'))
    const lines: string[] = []
    for (const f of bumpFiles(engine, v)) {
      fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true })
      const body = `content of ${f}`
      fs.writeFileSync(path.join(d, f), body)
      lines.push(`${engine}\t${f}\t${crypto.createHash('sha256').update(body).digest('hex')}`)
    }
    return { d, digests: lines.join('\n') }
  }
  test('the expected files with the bump job\'s digests pass', () => {
    const { d, digests } = make('codex', '0.180.0')
    expect(() => checkBumpDir(d, 'codex', '0.180.0', digests)).not.toThrow()
    const c = make('claude', '2.1.340')
    expect(() => checkBumpDir(c.d, 'claude', '2.1.340', c.digests)).not.toThrow()
  })
  test('a planted or changed artifact is refused', () => {
    const { d, digests } = make('codex', '0.180.0')
    fs.writeFileSync(path.join(d, 'versions.json'), '{"codex-cli": "0.180.0", "planted": true}')
    expect(() => checkBumpDir(d, 'codex', '0.180.0', digests)).toThrow(/digest/)
    const b = make('codex', '0.180.0')
    expect(() => checkBumpDir(b.d, 'codex', '0.180.0', '')).toThrow(/digest/) // no digests from the bump job
    expect(() => checkBumpDir(b.d, 'codex', '0.180.0', b.digests.replaceAll('codex\t', 'claude\t'))).toThrow(/digest/) // another engine's
    fs.mkdirSync(path.join(b.d, 'scripts/ci'), { recursive: true }); fs.writeFileSync(path.join(b.d, 'scripts/ci/engine-follow.ts'), 'evil')
    expect(() => checkBumpDir(b.d, 'codex', '0.180.0', b.digests)).toThrow(/files/)
    const l = make('codex', '0.180.0')
    fs.rmSync(path.join(l.d, 'versions.json')); fs.symlinkSync('/etc/hosts', path.join(l.d, 'versions.json'))
    expect(() => checkBumpDir(l.d, 'codex', '0.180.0', l.digests)).toThrow(/symlink/)
  })
  test('the same file list as the shell script and the docs test', () => {
    const report = fs.readFileSync(path.join(ROOT, 'scripts/ci/engine-follow-report.sh'), 'utf8')
    for (const f of [...bumpFiles('claude', '2.1.340'), 'scripts/linux/engines/codex-$2.model_catalog.json']) if (!f.includes('codex-2')) expect(report).toContain(f.replace('2.1.340', ''))
    expect(bumpFiles('claude', '2.1.340')).toEqual(expect.arrayContaining(CLAUDE_GUIDES))
  })
})

describe('the workflow', () => {
  const wf = loadWorkflows(ROOT)['engine-follow.yml']!
  const text = fs.readFileSync(path.join(ROOT, '.github/workflows/engine-follow.yml'), 'utf8')
  const report = fs.readFileSync(path.join(ROOT, 'scripts/ci/engine-follow-report.sh'), 'utf8')
  const code = (t: string) => t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')
  const jobs = wf.jobs as Record<string, any>
  test('read-only by default; write access only in the report job; no secrets but the job token', () => {
    expect(grantOf(wf.permissions)).toEqual({ contents: 1 })
    for (const [id, job] of Object.entries(jobs)) {
      const g = grantOf(job.permissions) ?? {}
      if (id === 'report') expect(g).toEqual({ contents: 2, 'pull-requests': 2, issues: 2 })
      else expect(Object.values(g).every((n) => n <= 1), id).toBe(true)
    }
    expect([...text.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1])).toEqual([])
    expect(code(text)).not.toMatch(/dev-build\.yml|gh pr merge|--admin|bun run queue|enqueue/)
  })
  test('the report job: no stored credentials, the token in its last step only', () => {
    const steps = jobs.report.steps as any[]
    expect(steps.find((s) => String(s.uses ?? '').startsWith('actions/checkout@')).with['persist-credentials']).toBe(false)
    const withToken = steps.filter((s) => JSON.stringify(s.env ?? {}).includes('github.token'))
    expect(withToken).toHaveLength(1)
    expect(withToken[0]).toBe(steps[steps.length - 1])
    expect(withToken[0].run).toBe('bash scripts/ci/engine-follow-report.sh publish')
    expect(JSON.stringify(jobs.report.env ?? {})).not.toContain('token')
    for (const id of ['check', 'gate', 'bump']) {
      const co = (jobs[id].steps as any[]).find((s) => String(s.uses ?? '').startsWith('actions/checkout@'))
      expect(co.with['persist-credentials'], id).toBe(false)
    }
  })
  test('nothing a gate uploaded is unpacked or run', () => {
    for (const t of [code(text), code(report)]) {
      expect(t).not.toMatch(/\btar\b|\bunzip\b|changed\.tgz/)
      expect(t).not.toMatch(/(bash|sh|bun|source|\.)\s+"?\$(dir|GATES|BUMPS|bump)\b/)
    }
    expect(code(report)).toMatch(/check-gate "\$dir"/)
    expect(code(report)).toContain('--catalog-file "$dir/catalog.json"')
    expect(jobs.bump.permissions).toEqual({ contents: 'read' })
    // the report runs only after the bump job succeeded, and checks the bump against the bump job's own outputs
    expect(String(jobs.report.if)).toContain("needs.bump.result == 'success'")
    expect(jobs.bump.outputs.digests).toBe('${{ steps.bump.outputs.digests }}')
    const build = (jobs.report.steps as any[]).find((x) => String(x.run ?? '').includes('engine-follow-report.sh build'))
    expect(build.env).toEqual({ BUMP_DIGESTS: '${{ needs.bump.outputs.digests }}' })
    expect(code(report)).toMatch(/check-bump "\$bump"/)
  })
  test('each gate leg tests only its own engine\'s version (empty: the leg skips)', () => {
    // `engine == 'claude' && claude || codex` fell through to the Codex version when Claude had nothing newer
    const gate = jobs.gate
    expect(gate.strategy.matrix.include).toEqual([
      { engine: 'claude', version: '${{ needs.check.outputs.claude }}' },
      { engine: 'codex', version: '${{ needs.check.outputs.codex }}' },
    ])
    expect(gate.env.VERSION).toBe('${{ matrix.version }}')
    // anywhere in the file: `a && b || c` is a ternary only when b can never be empty (a non-empty literal)
    for (const m of code(text).matchAll(/\$\{\{([\s\S]*?)\}\}/g)) {
      for (const f of m[1]!.matchAll(/&&\s*([^&|]+?)\s*\|\|/g)) expect(f[1], m[0]).toMatch(/^'[^']+'$/)
    }
  })
  test('every action is pinned by its commit', () => {
    for (const m of text.matchAll(/uses:\s*(\S+)/g)) expect(m[1], m[1]).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/)
  })
  test('the PR is a draft; a manual run writes nothing unless asked', () => {
    expect(report).toContain('gh pr create --draft')
    expect(code(report)).not.toMatch(/gh pr merge|--admin|gh pr ready/)
    expect(text).toMatch(/dry_run:[\s\S]*?default: true/)
    expect(text).toContain("DRY_RUN: ${{ (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.dry_run == false)) && '0' || '1' }}")
  })
})
