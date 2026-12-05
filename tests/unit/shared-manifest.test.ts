// shared/src/manifest: the folder walk moved from the server's dev environment, and the folder sync's one exclusion
// table (plan docs/AGENTS/plan/20261202-0756-terminal-project-git.md, PR 0b). Every row and refusal of the table has a
// case here; the walk and the table must also load and run in Node (the desktop app), not only in Bun.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { EXCLUDE_RULES, excludedPath, foldCollisions, judgeName, judgePath, pathKey, segmentKey } from '../../shared/src/manifest/exclude'
import { foldKey } from '../../shared/src/manifest/fold'
import { sameStat, SKIP_NAMES, skipName, SNAPSHOT_MAX_FILES, walkFolder } from '../../shared/src/manifest/walk'
import { foldKey as serverFoldKey } from '../../server/src/policy/names'
import * as snapshot from '../../server/src/devenv/snapshot'

const ROOT = path.resolve(import.meta.dir, '../..')
const DIR = path.join(ROOT, 'shared/src/manifest')

const rule = (name: string, top = false) => { const v = judgeName(name, top); return v.kind === 'exclude' ? v.rule : v.kind === 'refuse' ? `refuse:${v.reason}` : 'ok' }

describe('exclusion table: each row', () => {
  test('.git and every .git* name, in any case, width or with marks; GIT~1', () => {
    for (const n of ['.git', '.gitattributes', '.gitmodules', '.gitignore', '.github', '.GIT', '.Git', '．ｇｉｔ', '.git\u034f', '.g\u200bit', '\u200b.git', '.git.', '.GIT. ', '.git...', 'GIT~1', 'git~1', 'Git~1.']) expect([n, rule(n)]).toEqual([n, 'git'])
    expect(rule('git')).toBe('ok')
    expect(rule('my.git')).toBe('ok')
  })

  test('folders that tools make again, dist and build included, folded', () => {
    for (const n of ['node_modules', '.next', '.venv', '__pycache__', '.cache', '.turbo', '.svelte-kit', '.parcel-cache', 'dist', 'build', 'DIST', 'Build', 'Node_Modules', 'ｄｉｓｔ', 'dist.', 'build ']) expect([n, rule(n)]).toEqual([n, 'generated'])
    for (const n of ['distance', 'builder', 'src', 'build.ts']) expect([n, rule(n)]).toEqual([n, 'ok'])
  })

  test('.env, .env.*, .env-*, .envrc', () => {
    for (const n of ['.env', '.env.local', '.env.production', '.env-dev', '.envrc', '.ENV', '.Env.Local', '.env.']) expect([n, rule(n)]).toEqual([n, 'env'])
    for (const n of ['.environment', 'env', '.envy', 'x.env']) expect([n, rule(n)]).toEqual([n, 'ok'])
  })

  test('tool settings that run programs or hold tokens', () => {
    for (const n of ['mise.toml', '.mise.toml', '.vscode', '.idea', '.npmrc', '.yarnrc', '.yarnrc.yml', 'bunfig.toml', '.netrc', 'Mise.TOML', '.VSCode', '.NPMRC']) expect([n, rule(n)]).toEqual([n, 'tool-settings'])
    for (const n of ['package.json', 'tsconfig.json', 'vscode', 'mise.toml.bak']) expect([n, rule(n)]).toEqual([n, 'ok'])
  })

  test('keys: *.pem, id_rsa*, id_ed25519*, *.p12; not *.key (Keynote)', () => {
    for (const n of ['server.pem', 'CERT.PEM', 'id_rsa', 'id_rsa.pub', 'ID_RSA', 'id_ed25519', 'id_ed25519.pub', 'bundle.p12', 'x.pem.']) expect([n, rule(n)]).toEqual([n, 'keys'])
    for (const n of ['deck.key', 'Pitch.KEY', 'pem', 'my_id_rsa']) expect([n, rule(n)]).toEqual([n, 'ok'])
  })

  test('files that the operating system makes', () => {
    for (const n of ['.DS_Store', '.ds_store', 'Thumbs.db', 'THUMBS.DB']) expect([n, rule(n)]).toEqual([n, 'os-files'])
  })

  test('.system only at the top', () => {
    expect(rule('.system', true)).toBe('system')
    expect(rule('.SYSTEM', true)).toBe('system')
    expect(rule('.system', false)).toBe('ok')
    expect(judgePath('.system/git/x.git')).toEqual({ kind: 'exclude', rule: 'system', segment: '.system' })
    expect(judgePath('src/.system/a.txt')).toEqual({ kind: 'ok' })
  })

  test('every row has a case above', () => {
    expect(EXCLUDE_RULES.map((r) => r.id).sort()).toEqual(['env', 'generated', 'git', 'keys', 'os-files', 'system', 'tool-settings'])
  })

  test('the generated row is the dev environment skip list, with .git in its own row', () => {
    for (const n of SKIP_NAMES) expect([n, excludedPath(n)]).toEqual([n, true])
  })
})

describe('refused names', () => {
  test("':' (also fullwidth, which NFKC folds to ':')", () => {
    expect(rule('a:b.txt')).toBe('refuse:colon')
    expect(rule('file.txt:stream')).toBe('refuse:colon')
    expect(rule('a\uff1ab')).toBe('refuse:colon')
  })

  test('8.3 short names (~1)', () => {
    for (const n of ['PROGRA~1', 'REPORT~2.DOC', 'abc~12', 'ABCDEF~1.']) expect([n, rule(n)]).toEqual([n, 'refuse:short name'])
    expect(rule('a~b.txt')).toBe('ok')
    expect(rule('~1draft')).toBe('ok')
  })

  test('control characters', () => {
    for (const n of ['a\u0001b', 'tab\there', 'line\nbreak', 'del\u007f', 'c1\u0085']) expect([n, rule(n)]).toEqual([n, 'refuse:control character'])
  })

  test('format characters: bidi controls, zero-width marks, the byte order mark', () => {
    for (const n of ['invoice\u202egpj.exe', 'a\u200bb', 'a\u200db', 'a\u2066b\u2069', '\ufeffname', 'a\u00adb']) expect([JSON.stringify(n), rule(n)]).toEqual([JSON.stringify(n), 'refuse:format character'])
  })

  test('Windows device names, after NFKC, with a type or trailing dots', () => {
    for (const n of ['CON', 'con', 'PRN', 'AUX', 'NUL', 'nul.txt', 'NUL .txt', 'COM1', 'COM9', 'LPT1', 'lpt9.log', 'COM¹', 'LPT²', 'ＣＯＮ', 'CON.', 'con ', 'CONIN$', 'conout$']) expect([n, rule(n)]).toEqual([n, 'refuse:device name'])
    for (const n of ['console', 'CONTRIBUTING.md', 'null', 'COM10', 'auxiliary']) expect([n, rule(n)]).toEqual([n, 'ok'])
  })

  test('names Windows cannot store are refused on every computer (Windows QA W4): < > " | ? *, a trailing dot or space', () => {
    for (const n of ['what"ever.txt', 'q?.txt', 'a*b', 'a<b', 'a>b', 'pipe|name']) expect([n, rule(n)]).toEqual([n, 'refuse:windows character'])
    for (const n of ['trail.', 'notes..', 'space ', 'mixed. ']) expect([n, rule(n)]).toEqual([n, 'refuse:trailing dot or space'])
    // allowed on Windows: full-width look-alikes, a dot or space inside, a leading dot
    for (const n of ['q？.txt', 'a ＂b', 'a.b.c', 'two words.txt', '.hidden', 'v1.2']) expect([n, rule(n)]).toEqual([n, 'ok'])
    expect(judgePath('docs/q?.txt')).toEqual({ kind: 'refuse', reason: 'windows character', segment: 'q?.txt' })
    expect(judgePath('old./a.txt')).toEqual({ kind: 'refuse', reason: 'trailing dot or space', segment: 'old.' })
    // the table still wins: an excluded name with a trailing dot is left out quietly
    expect(judgePath('.env.')).toEqual({ kind: 'exclude', rule: 'env', segment: '.env.' })
  })

  test('the table wins over a refusal: a listed name is left out, not refused', () => {
    expect(rule('GIT~1')).toBe('git')
    expect(rule('.env\u200b')).toBe('env')
  })
})

describe('paths', () => {
  test('a file under an excluded folder is excluded, from the top down', () => {
    expect(judgePath('web/node_modules/react/index.js')).toEqual({ kind: 'exclude', rule: 'generated', segment: 'node_modules' })
    expect(judgePath('a/.GIT/config')).toEqual({ kind: 'exclude', rule: 'git', segment: '.GIT' })
    expect(judgePath('scene/dist/a:b')).toEqual({ kind: 'exclude', rule: 'generated', segment: 'dist' })
    expect(judgePath('ab:c/dist')).toEqual({ kind: 'refuse', reason: 'colon', segment: 'ab:c' })
    expect(judgePath('src/index.html')).toEqual({ kind: 'ok' })
    expect(excludedPath('src/.env.local')).toBe(true)
    expect(excludedPath('src/app.ts')).toBe(false)
  })

  test('bad paths are refused', () => {
    for (const p of ['', '/etc/passwd', 'C:/x', 'c:x', 'a\\b', 'a\0b', 'a//b', 'a/', './a', 'a/../b', '..', 'a/.../b', 'a/ /b', '. .', 'a/\u200b/b']) expect([JSON.stringify(p), judgePath(p).kind]).toEqual([JSON.stringify(p), 'refuse'])
  })

  test('segmentKey and pathKey', () => {
    expect(segmentKey('.GIT. ')).toBe('.git')
    expect(segmentKey('Ｌｏｇｏ.PNG')).toBe('logo.png')
    expect(segmentKey('a\u200bb\ufe0f')).toBe('ab')
    expect(pathKey('Src/Logo.PNG')).toBe('src/logo.png')
  })

  test('fold collisions: files and folders, case, width, trailing dots and marks', () => {
    expect(foldCollisions(['Logo.png', 'logo.png', 'other.png'])).toEqual([['Logo.png', 'logo.png']])
    expect(foldCollisions(['Src/a.js', 'src/b.js'])).toEqual([['Src', 'src']])
    expect(foldCollisions(['ｆｉｌｅ.txt', 'file.txt'])).toEqual([['ｆｉｌｅ.txt', 'file.txt']])
    expect(foldCollisions(['notes.', 'notes'])).toEqual([['notes.', 'notes']])
    expect(foldCollisions(['a\u200bb', 'ab'])).toEqual([['a\u200bb', 'ab']])
    expect(foldCollisions(['a/b.txt', 'a/c.txt', 'a/b.txt'])).toEqual([])
  })

  test('foldKey is one function for the server and shared', () => {
    expect(serverFoldKey).toBe(foldKey)
    expect(foldKey('ＡＢＣ')).toBe('abc')
  })
})

describe('the walk', () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-walk-'))

  test('lists regular files only, enter decides, links are not followed', () => {
    const root = tmp()
    try {
      fs.mkdirSync(path.join(root, 'p/src'), { recursive: true })
      fs.mkdirSync(path.join(root, 'p/node_modules/x'), { recursive: true })
      fs.writeFileSync(path.join(root, 'p/src/a.js'), 'a')
      fs.writeFileSync(path.join(root, 'p/node_modules/x/i.js'), 'i')
      fs.writeFileSync(path.join(root, 'outside.txt'), 'o')
      fs.symlinkSync(path.join(root, 'outside.txt'), path.join(root, 'p/link.txt'))
      fs.symlinkSync(root, path.join(root, 'p/up'))
      const seen: string[] = [], skipped: string[] = []
      const r = walkFolder(root, 'p', { enter: (rel, e) => (skipName(e.name) ? (skipped.push(rel), 'skip') : 'go'), file: (rel) => seen.push(rel) })
      expect(r).toEqual({ truncated: false })
      expect(seen).toEqual(['p/src/a.js'])
      expect(skipped).toEqual(['p/node_modules'])
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })

  test('truncated past maxFiles', () => {
    const root = tmp()
    try {
      for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(root, `f${i}`), String(i))
      const seen: string[] = []
      expect(walkFolder(root, '', { enter: () => 'go', file: (rel) => seen.push(rel), maxFiles: 3 })).toEqual({ truncated: true })
      expect(seen.length).toBe(3)
      expect(SNAPSHOT_MAX_FILES).toBe(20_000)
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })

  test('sameStat: size, mtime, ctime and inode must all be equal', () => {
    const e = { size: 1, mtimeMs: 2, ctimeMs: 3, ino: 4, sha256: 'x' }
    expect(sameStat(e, { size: 1, mtimeMs: 2, ctimeMs: 3, ino: 4 })).toBe(true)
    expect(sameStat(undefined, { size: 1, mtimeMs: 2, ctimeMs: 3, ino: 4 })).toBe(false)
    for (const k of ['size', 'mtimeMs', 'ctimeMs', 'ino'] as const) expect(sameStat(e, { size: 1, mtimeMs: 2, ctimeMs: 3, ino: 4, [k]: 9 })).toBe(false)
  })

  test('the server dev environment uses the shared rules (re-exported, same objects)', () => {
    expect(snapshot.SKIP_NAMES).toBe(SKIP_NAMES)
    expect(snapshot.skipName).toBe(skipName)
    expect(snapshot.SNAPSHOT_MAX_FILES).toBe(SNAPSHOT_MAX_FILES)
    // the dev environment's list is unchanged: dist and build are still skipped there, case-sensitive
    expect([...SKIP_NAMES].sort()).toEqual(['.cache', '.git', '.next', '.parcel-cache', '.svelte-kit', '.turbo', '.venv', '__pycache__', 'build', 'dist', 'node_modules'])
    expect([skipName('dist'), skipName('Dist'), skipName('.env.local'), skipName('.envrc')]).toEqual([true, false, true, false])
  })
})

describe('shared/src/manifest runs outside Bun', () => {
  test('imports only node: built-ins and ./*.ts of its own folder (nothing from server/)', () => {
    for (const f of fs.readdirSync(DIR).filter((n) => n.endsWith('.ts'))) {
      const src = fs.readFileSync(path.join(DIR, f), 'utf8')
      expect([f, /\bBun\./.test(src.replace(/^\s*\/\/.*$/gm, ''))]).toEqual([f, false])
      for (const m of src.matchAll(/^import .* from '([^']+)'/gm)) expect([f, m[1], /^node:[a-z]+$/.test(m[1]!) || /^\.\/[a-z-]+\.ts$/.test(m[1]!)]).toEqual([f, m[1], true])
    }
  })

  test('Node loads the walk and the table and runs them', () => {
    if (!Bun.which('node')) return
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-node-'))
    try {
      fs.mkdirSync(path.join(root, 'dist'))
      fs.writeFileSync(path.join(root, 'dist/out.js'), 'x')
      fs.writeFileSync(path.join(root, 'index.html'), 'h')
      const walk = pathToFileURL(path.join(DIR, 'walk.ts')).href, exclude = pathToFileURL(path.join(DIR, 'exclude.ts')).href
      const script = `Promise.all([import(${JSON.stringify(walk)}), import(${JSON.stringify(exclude)})]).then(([w, x]) => {
        const files = []
        const r = w.walkFolder(${JSON.stringify(root)}, '', { enter: (rel) => x.excludedPath(rel) ? 'skip' : 'go', file: (rel) => files.push(rel) })
        console.log(JSON.stringify({ files, truncated: r.truncated, com: x.judgeName('COM\u00b9', false).kind, git: x.judgePath('a/.GIT./x').kind }))
      }, (e) => { console.error(e.code ?? '', e.message); process.exit(1) })`
      // Node 22 before 22.18 strips types only with the flag; newer Node accepts the flag too
      const p = Bun.spawnSync(['node', '--experimental-strip-types', '--disable-warning=ExperimentalWarning', '-e', script], { cwd: ROOT })
      expect({ out: p.stdout.toString().trim(), err: p.stderr.toString().trim().split('\n')[0] }).toEqual({ out: JSON.stringify({ files: ['index.html'], truncated: false, com: 'refuse', git: 'exclude' }), err: '' })
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
})
