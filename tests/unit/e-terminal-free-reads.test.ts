// Free reads on the person's computer, as in Claude Code (docs/decisions/20261210-free-reads-like-claude-code.md):
// a line that only reads runs with no card anywhere in the home folder, with or without the chat's folder; secret places
// and walks of the home folder still ask; writes, redirects into files, rm, curl and installs keep asking; `for` loops
// are unrolled; `readsOnly` lets the run skip the folder question.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decide, readsOnly, runsFolderCode, secretPath, secretRoots, tokenize, type TermRule } from '../../desktop/src/common/terminal-rules'
import type { WinFs } from '../../desktop/src/common/terminal-rules-ps'
import { checkCommand } from '../../desktop/src/common/terminal-guard'

let base = ''
let home = ''
let site = ''
let ts = ''
let appData = ''
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'free-reads-')))
  home = join(base, 'home')
  site = join(home, 'work', 'Site')
  ts = join(home, 'treesoop')
  mkdirSync(join(site, 'src'), { recursive: true })
  writeFileSync(join(site, 'package.json'), JSON.stringify({ scripts: { build: 'x' } }))
  for (const r of ['trina-ax', 'team-ax']) {
    mkdirSync(join(ts, r), { recursive: true })
    if (spawnSync('git', ['init', '-q', join(ts, r)]).status !== 0) throw new Error('git init failed')
  }
  mkdirSync(join(ts, 'trina-ax', 'website', 'src'), { recursive: true })
  writeFileSync(join(ts, 'trina-ax', 'website', 'src', 'site.ts'), 'export const PLANS = []\n')
  mkdirSync(join(ts, 'team-ax-wt', 'plans'), { recursive: true })
  mkdirSync(join(home, '.ssh'), { recursive: true })
  writeFileSync(join(home, '.ssh', 'id_ed25519'), 'key')
  mkdirSync(join(home, '.config', 'gh'), { recursive: true })
  mkdirSync(join(home, 'Library', 'Application Support', 'Google', 'Chrome'), { recursive: true })
  writeFileSync(join(ts, '.env'), 'SECRET=1')
  writeFileSync(join(ts, '.env.example'), 'SECRET=')
  writeFileSync(join(ts, 'notes.md'), 'n')
  // a link in the home folder to a secret place, and one out of the home folder
  symlinkSync(join(home, '.ssh'), join(ts, 'keys'))
  mkdirSync(join(base, 'elsewhere'), { recursive: true })
  symlinkSync(join(base, 'elsewhere'), join(ts, 'out'))
  appData = join(home, 'Library', 'Application Support', 'Trina AX')
  mkdirSync(appData, { recursive: true })
})
afterAll(() => {
  if (base.startsWith(realpathSync(tmpdir()))) rmSync(base, { recursive: true, force: true })
})

let n = 0
const rule = (pattern: string, folder = site): TermRule => ({ id: `r${++n}`, pattern, folder, at: '2026-12-10T00:00:00Z' })
const d = (command: string, o: { folder?: string; rules?: TermRule[] } = {}) =>
  decide({ command, folder: o.folder ?? home, home, platform: 'darwin', shell: 'posix', rules: o.rules ?? [], secret: [appData] })
const free = (command: string, o: { folder?: string; rules?: TermRule[] } = {}) => { const x = d(command, o); return x.kind === 'allow' && x.rules.length === 0 }
const reads = (command: string) => readsOnly(command, { platform: 'darwin', shell: 'posix' })

/** the owner's line of 2026-12-10, word for word (the repositories it names, here) */
const OWNER_LINE = `cd ~/treesoop && for d in trina-ax team-ax; do echo "== $d"; git -C $d remote get-url origin 2>/dev/null; git -C $d log -1 --format='%ad %s' --date=short 2>/dev/null; git -C $d rev-list --count HEAD 2>/dev/null; done; echo; grep -n -A12 "PLANS\\b\\|FREE_PLAN\\|KRW_REFERENCE" trina-ax/website/src/site.ts | head -70; echo; ls team-ax-wt/plans | tail -40`

describe("the owner's read-only line", () => {
  test('runs with no card from the home folder (no folder linked) and from a project folder', () => {
    expect(d(OWNER_LINE)).toEqual({ kind: 'allow', rules: [] })
    expect(d(OWNER_LINE, { folder: site })).toEqual({ kind: 'allow', rules: [] })
  })
  test('is a read: no folder question', () => {
    expect(reads(OWNER_LINE)).toBe(true)
  })
})

describe('reads anywhere in the home folder', () => {
  test('list, read, search and git reads, by ~, relative and absolute paths', () => {
    for (const c of ['ls ~/treesoop', 'ls -la ../../treesoop', `cat ${join(ts, 'notes.md')}`, 'head -20 ~/treesoop/notes.md', 'tail -n 5 ~/treesoop/notes.md',
      'wc -l ~/treesoop/notes.md', 'grep -rn PLANS ~/treesoop/trina-ax', 'rg -n PLANS ~/treesoop/trina-ax', 'find ~/treesoop -name "*.md" -type f',
      'find ~/treesoop -maxdepth 2 -newer ~/treesoop/notes.md', 'du -sh ~/treesoop/trina-ax', 'stat ~/treesoop/notes.md', 'file ~/treesoop/notes.md',
      'git -C ~/treesoop/trina-ax status', 'git -C ~/treesoop/trina-ax log --oneline -5', 'git -C ~/treesoop/trina-ax branch -l', 'git -C ~/treesoop/trina-ax remote -v',
      'cd ~/treesoop/trina-ax && git log -1', 'cd ~/treesoop && ls | sort | uniq -c | head', 'cat ~/treesoop/.env.example', 'echo; pwd; which git',
      'ls ~/treesoop 2>&1 | cut -c1-40', 'basename ~/treesoop/notes.md'])
      expect([c, free(c, { folder: site })]).toEqual([c, true])
  })
  test('a git read in a sub-folder of a repository reads that repository', () => {
    expect(free('git -C ~/treesoop/trina-ax/website log -1')).toBe(true)
    expect(free('cd ~/treesoop/trina-ax/website/src && git status')).toBe(true)
  })
  test('the read-only set keeps working in the chat\'s own folder', () => {
    expect(free('ls src && cat package.json', { folder: site })).toBe(true)
  })
})

describe('what still asks', () => {
  test('writes, redirects into files, removals, the network, installs', () => {
    for (const c of ['rm -rf ~/treesoop/notes.md', 'cat ~/treesoop/notes.md > copy.md', 'ls ~/treesoop >> list.txt', 'echo hi > ~/treesoop/x',
      'curl https://example.com', 'wget https://example.com', 'npm install', 'git -C ~/treesoop/trina-ax pull', 'git -C ~/treesoop/trina-ax remote show origin',
      'git -C ~/treesoop/trina-ax remote add x https://h/x.git', 'git -C ~/treesoop/trina-ax tag v1', 'git -C ~/treesoop/trina-ax branch new',
      'git -C ~/treesoop/trina-ax diff --no-index ~/treesoop/notes.md ~/.ssh/id_ed25519', 'git -C ~/treesoop/trina-ax log --output=x',
      'sort -o out.txt ~/treesoop/notes.md', 'uniq ~/treesoop/notes.md out.txt', 'find ~/treesoop -delete', 'find ~/treesoop -exec cat {} ;',
      'find -L ~/treesoop -name x', 'rg --pre cat x ~/treesoop', 'rg -z x ~/treesoop', 'rg -L x ~/treesoop', 'file -C ~/treesoop/notes.md',
      'touch ~/treesoop/x', 'mv ~/treesoop/notes.md ~/x', 'cp ~/treesoop/notes.md ~/x', 'tee ~/treesoop/x', 'sed -i s/a/b/ ~/treesoop/notes.md'])
      expect([c, d(c, { folder: site }).kind]).toEqual([c, 'ask'])
  })
  test('secret places and secret files, also through a link', () => {
    for (const c of ['cat ~/.ssh/id_ed25519', 'ls ~/.ssh', 'cat ~/treesoop/keys/id_ed25519', 'ls ~/treesoop/keys', 'cat ~/treesoop/.env', 'head ~/treesoop/.env',
      'cd ~/.ssh && ls', 'ls ~/.config/gh', 'ls "$HOME/.ssh"', `ls '${join(home, 'Library', 'Application Support', 'Google', 'Chrome')}'`, `ls '${appData}'`,
      'grep -n x ~/treesoop/.env', 'git -C ~/.ssh log', 'cat .env', 'git -C ~/treesoop/trina-ax blame --contents=../../.ssh/id_ed25519 x',
      'git -C ~/treesoop/trina-ax blame --contents ~/.ssh/id_ed25519 x', 'git -C ~/treesoop/trina-ax blame --contents .env x',
      // (security review: zsh modifiers on a loop's value, git outside a repository or with relative paths to secrets)
      'for d in Xpre; do rg x notes.md $d:s/X/--/:s/e/e=rm/; done', 'for d in Xdelete; do find notes.md $d:s/X/-/; done', 'for d in Xssh/config; do cat ~/$d:s/X/./; done',
      'for d in a; do cat "$d:h"; done', 'for d in a; do cat $d[1]; done', 'git -C ~ diff .ssh treesoop', 'git -C ~/treesoop diff keys notes.md',
      'git -C ~/treesoop/trina-ax blame --contents ../keys/id_ed25519 x', 'cat ~/.ssh/id_ed25519_work'])
      expect([c, d(c, { folder: ts }).kind]).toEqual([c, 'ask'])
  })
  test('the deny list: places and names', () => {
    const roots = secretRoots(home, [appData])
    expect(secretPath(join(home, '.aws', 'credentials'), roots)).toBe(true)
    expect(secretPath(join(home, 'Library', 'Keychains', 'login.keychain-db'), roots)).toBe(true)
    expect(secretPath(join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default', 'Cookies'), roots)).toBe(true)
    expect(secretPath(join(home, 'work', 'server.pem'), roots)).toBe(true)
    expect(secretPath(join(home, 'work', '.env.local'), roots)).toBe(true)
    expect(secretPath(join(home, 'work', '.env.example'), roots)).toBe(false)
    expect(secretPath(join(home, 'work', 'notes.md'), roots)).toBe(false)
    expect(secretPath(join(appData, 'Local Storage'), roots)).toBe(true)
    // Windows paths, case-folded, either slash
    expect(secretPath('C:\\Users\\Me\\.SSH\\id_rsa', secretRoots('C:\\Users\\me'))).toBe(true)
  })
  test('outside the home folder, and links out of it', () => {
    expect(d('cat /etc/hosts').kind).toBe('ask')
    expect(d('ls ~/treesoop/out').kind).toBe('ask')
  })
  test('walks of the home folder or of a folder that holds a secret place: listing names is free, reading contents asks', () => {
    // (docs/decisions/20261215-chat-any-folder.md: a chat with no folder runs in the home folder and finds files there)
    for (const c of ['find ~ -name x', 'du -sh ~', 'ls -R ~', 'find . -name x', 'du -sh ~/Library', 'rg --files ~', 'find ~ -maxdepth 5 -type d -name .git'])
      expect([c, free(c)]).toEqual([c, true])
    for (const c of ['grep -r x ~', 'rg x', 'rg token ~/.config', 'grep -r x ~/Library', 'find ~/.ssh -name x', 'ls -R ~/.ssh', 'find / -name x', 'find ~ -name x -exec cat {} ;', 'find -L ~ -name x'])
      expect([c, free(c)]).toEqual([c, false])
    // the same walk from a folder in the home folder is fine
    expect(free('cd ~/work/Site && rg x')).toBe(true)
  })
  test('a glob whose matches are plain names is read as those; one that names a flag, a link or a secret asks', () => {
    expect(free('ls ~/treesoop/*.md')).toBe(true)
    expect(free('find ~/treesoop -name "*.md"')).toBe(true)
    expect(free('cat ~/treesoop/.e*')).toBe(false)
    expect(free('ls ~/treesoop/k*')).toBe(false)
    expect(free('cat ~/.ssh/*')).toBe(false)
  })
  test('after a part that is not a read, a read with a path needs its own rule', () => {
    expect(d('npm run build && cat ~/treesoop/notes.md', { folder: site, rules: [rule('npm run *')] }).kind).toBe('ask')
  })
  test('a line that left the folder with cd: a rule of the folder covers nothing there', () => {
    expect(d('npm run build', { folder: site, rules: [rule('npm run *')] }).kind).toBe('allow')
    expect(d('cd ~/treesoop && npm run build', { folder: site, rules: [rule('npm run *')] })).toEqual({ kind: 'ask', offer: [], why: 'outside' })
  })
})

describe('for loops', () => {
  test('unrolled: the body once per value, the value put in', () => {
    const t = tokenize('for d in a b; do ls "$d" ${d}/x; done')!
    const words = t.map((x) => (x.t === 'w' ? x.w.value : x.t === 'op' ? x.op : '>'))
    expect(words).toEqual(['ls', 'a', 'a/x', ';', 'ls', 'b', 'b/x'])
  })
  test('what is not a plain loop is not read', () => {
    for (const c of ['for path in /tmp; do ls; done', 'for PATH in /tmp; do ls; done', 'for d in a b; do ls $d; done; echo $d', 'for d in a; do for e in b; do ls; done; done',
      'for d in "a b"; do ls $d; done', 'for d in *; do ls $d; done', 'for d in a; do ls $d; done | sh', 'for d in a; do ls $d; done > out', 'for d; do ls; done',
      'for d in a; do ls $e; done', 'echo $HOME', 'for d in a; do if true; then ls; fi; done', 'for d in ~/x; do ls $d; done'])
      expect([c, tokenize(c)]).toEqual([c, null])
  })
  test('a loop that writes still asks', () => {
    expect(d('for f in a b; do rm ~/treesoop/$f; done').kind).toBe('ask')
    expect(d('for f in a b; do cat ~/treesoop/$f > ~/treesoop/$f.bak; done').kind).toBe('ask')
  })
})

describe('readsOnly: the folder question', () => {
  test('a read needs no folder, whatever its paths', () => {
    expect(reads('ls ~/treesoop')).toBe(true)
    expect(reads('cat ~/.ssh/id_ed25519')).toBe(true)
    expect(reads('git -C ~/treesoop/trina-ax log -1')).toBe(true)
  })
  test('work that writes, runs or reaches out keeps the folder question', () => {
    for (const c of ['npm run build', 'echo x > f', 'rm f', 'curl https://x', 'sort -o x y', 'find . -delete', 'uniq a b', 'git pull', 'git commit -m x', 'ls && touch x', 'python3 x.py'])
      expect([c, reads(c)]).toEqual([c, false])
  })
  test('Windows PowerShell: its read-only cmdlets and git reads', () => {
    expect(readsOnly('Get-ChildItem C:\\Users\\me\\work', { platform: 'win32', shell: 'powershell' })).toBe(true)
    expect(readsOnly('git log -1', { platform: 'win32', shell: 'powershell' })).toBe(true)
    expect(readsOnly('Remove-Item x', { platform: 'win32', shell: 'powershell' })).toBe(false)
    expect(readsOnly('ls', { platform: 'linux', shell: 'fish' })).toBe(false)
  })
})

describe('Windows PowerShell: reads anywhere in the home folder', () => {
  // a small Windows file system: C:\Users\me (home) with work\Site, docs\a.txt and .ssh\id_rsa
  const dirs = new Set(['c:\\users\\me', 'c:\\users\\me\\work', 'c:\\users\\me\\work\\site', 'c:\\users\\me\\docs', 'c:\\users\\me\\.ssh'])
  const files = new Set(['c:\\users\\me\\docs\\a.txt', 'c:\\users\\me\\.ssh\\id_rsa'])
  const fs: WinFs = {
    lstat: (p) => (dirs.has(p.toLowerCase()) ? 'dir' : files.has(p.toLowerCase()) ? 'file' : 'missing'),
    realpath: (p) => (dirs.has(p.toLowerCase()) || files.has(p.toLowerCase()) ? p : null),
    gitRunsPrograms: () => false,
  }
  const w = (command: string, folder = 'C:\\Users\\me\\work\\Site') => decide({ command, folder, home: 'C:\\Users\\me', platform: 'win32', shell: 'powershell', rules: [], winFs: fs })
  test('a read of another folder in the home folder, and from the home folder itself', () => {
    expect(w('Get-Content C:\\Users\\me\\docs\\a.txt')).toEqual({ kind: 'allow', rules: [] })
    expect(w('Get-ChildItem docs', 'C:\\Users\\me')).toEqual({ kind: 'allow', rules: [] })
  })
  test('a secret place asks', () => {
    expect(w('Get-Content C:\\Users\\me\\.ssh\\id_rsa').kind).toBe('ask')
    expect(w('Get-ChildItem .ssh', 'C:\\Users\\me').kind).toBe('ask')
  })
  test('outside the home folder asks', () => {
    expect(w('Get-Content C:\\Windows\\win.ini').kind).toBe('ask')
  })
})

describe("received team files ask only before a line that runs the folder's code (asks audit #4)", () => {
  const code = (c: string) => runsFolderCode(c, { platform: 'darwin', shell: 'posix' })
  test('scripts, build and test tools, runners, git hooks, editors', () => {
    for (const c of ['npm run build', 'npm --version', 'bun test', 'make', 'python3 x.py', 'node -v', './run.sh', 'bin/dev', 'cargo test', 'go run .', 'npx remotion render',
      'git commit -m x', 'git pull', 'git fetch', 'git reset --hard', 'git gc', 'git add .', 'code .', 'open x.command', 'ls && npm test', 'echo $(id)', 'FOO=1 ls', 'xargs rm', 'awk -f x.awk a', 'sed -f s.sed a'])
      expect([c, code(c)]).toEqual([c, true])
  })
  test('reads and plain file commands do not', () => {
    for (const c of ['ls', 'cat a.txt', 'git status', 'git log -1', 'ffmpeg -i a.mp4 b.mp4', 'cp a b', 'mkdir out', 'printf x', 'rm x', 'curl -O https://x/y'])
      expect([c, code(c)]).toEqual([c, false])
  })
  test('PowerShell', () => {
    expect(runsFolderCode('npm run build', { platform: 'win32', shell: 'powershell' })).toBe(true)
    expect(runsFolderCode('Get-ChildItem', { platform: 'win32', shell: 'powershell' })).toBe(false)
  })
})

describe('Always for more lines (asks audit #9)', () => {
  test('a plain glob gets the program\'s rule and is covered by it', () => {
    writeFileSync(join(site, 'a.csv'), 'x')
    expect(d('cp *.csv src/', { folder: site })).toEqual({ kind: 'ask', offer: ['cp *'] })
    expect(d('cp *.csv src/', { folder: site, rules: [rule('cp *')] }).kind).toBe('allow')
  })
  test('a glob with a class, `~` or a name that is a flag, a dot name or a link: asked (security review, round 3)', () => {
    const g = join(home, 'g')
    mkdirSync(g, { recursive: true })
    writeFileSync(join(g, 'run.txt'), 'x')
    writeFileSync(join(g, '--pre=sh'), '')
    for (const c of ['rg PWN [[:punct:]]*', 'cat [[:alpha:]]', 'rg PWN *~zz', 'rg PWN *', 'cat ?-pre=sh', 'cat [r]un.txt'])
      expect([c, free(c, { folder: g })]).toEqual([c, false])
    const h = join(home, 'h')
    mkdirSync(h, { recursive: true })
    writeFileSync(join(h, 'a.txt'), 'x')
    writeFileSync(join(h, '.env'), 'S=1')
    // (`*` may match dot names when globdots or dotglob is on: a secret among them asks)
    expect(free('cat *', { folder: h })).toBe(false)
    expect(free('cat *.txt', { folder: h })).toBe(true)
    // `?` counts characters, not UTF-16 units
    symlinkSync(join(home, '.ssh', 'id_ed25519'), join(h, '\u{1F600}'))
    expect(free('cat ?', { folder: h })).toBe(false)
  })
  test('the home folder itself gets Always too', () => {
    expect(d('printf x', { folder: home })).toEqual({ kind: 'ask', offer: ['printf x'] })
  })
})

describe('final security review of #1345 (scratchpad/atk)', () => {
  const repoDir = () => {
    const r = join(ts, 'repo')
    if (spawnSync('git', ['init', '-q', r]).status !== 0) throw new Error('git init failed')
    writeFileSync(join(r, '.env'), 'S=1')
    return r
  }
  test('content walks that would read a .env or key file ask, unless the line leaves them out', () => {
    const r = repoDir()
    for (const [c, folder] of [['grep -rn SECRET .', ts], ['grep -r SECRET ~/treesoop', site], ['grep -rn S .', r], ['rg --hidden -uu SECRET .', ts], ['rg -uuu SECRET', ts], ['grep -rl . repo', ts], ['grep -r x treesoop', home]] as const)
      expect([c, free(c, { folder })]).toEqual([c, false])
    // left out by the line's own excludes, or hidden from rg: free
    expect(free('grep -rn SECRET --exclude=.env* .', { folder: r })).toBe(true)
    expect(free("rg --hidden -g '!.env*' SECRET .", { folder: r })).toBe(true)
    // (rg's hidden-file skip does not count: `-u -u`, a .ignore with `!.env` bring them back; re-review of #1345)
    expect(free('rg SECRET .', { folder: r })).toBe(false)
    // listing walks stay free
    for (const c of ['rg --files', 'find . -name .env -print', 'ls -R .'])
      expect([c, free(c, { folder: ts })]).toEqual([c, true])
    // `--files` as a pattern (`-e --files`) or after `--` is not a listing: rg reads the files (review of #1514)
    for (const c of ['rg --hidden -e --files -e key ~', 'rg -uuu -e --files -e key ~', 'rg -e --files -e SECRET ~', 'rg -- --files ~', 'rg -e --files -e key ~/treesoop', 'rg --regexp --files -e key ~/treesoop'])
      expect([c, d(c).kind]).toEqual([c, 'ask'])
    // a search-mode flag beside --files switches rg back to reading (the last mode wins): asked (re-review of #1514)
    for (const c of ['rg --files --hidden --json -e . ~', 'rg --files --json -e . ~', "rg --files --hidden -l -e '^key=AKIAS' ~", 'rg --files -c -e . ~',
      'rg --files --count -e . ~', 'rg --files --count-matches -e . ~', 'rg --files --files-with-matches -e . ~', 'rg --files --files-without-match -e . ~',
      'rg --files -lc -e . ~', 'rg --files -ul -e . ~', 'rg --files --json ~/treesoop', 'rg --files -l ~/treesoop', 'rg --files --json=x ~/treesoop'])
      expect([c, d(c).kind]).toEqual([c, 'ask'])
    // listings stay free: globs, types, depth, hidden, -uu, null, sorting
    for (const c of ['rg --files -g "*.md" ~/treesoop', 'rg --files ~', 'rg --hidden --files -uu ~', 'rg --files -g "*.md" --max-depth=3 ~', 'rg --files -tmd ~/treesoop', 'rg --files -0 --sort=path ~/treesoop'])
      expect([c, free(c)]).toEqual([c, true])
  })
  test('a rule never covers a part that names a secret; the home folder gets exact rules only', () => {
    expect(d('cat *', { folder: home })).toEqual({ kind: 'ask', offer: [], why: 'unshowable' })
    for (const c of ['cat .ssh/id_ed25519', 'cat treesoop/.env', 'cp .ssh/id_ed25519 x'])
      expect([c, d(c, { folder: home, rules: [rule('cat *', home), rule('cp *', home)] }).kind]).toEqual([c, 'ask'])
    expect(d('cp a b', { folder: home })).toEqual({ kind: 'ask', offer: ['cp a b'] })
  })
  test("git's option prefixes and branch writes", () => {
    const r = repoDir()
    for (const c of ['git diff --ext-dif', 'git log -p --ext-di', 'git show --textco', 'git show --show-sig', 'git log --show-signatur', 'git branch --sor=x',
      'git branch --set-up=other', 'git branch --unset-up', 'git branch --edit-desc', 'git branch --edit-d', 'git status --ignore-sub=none'])
      expect([c, free(c, { folder: r })]).toEqual([c, false])
    for (const c of ['git branch -a', 'git branch --list', 'git log --oneline -3', 'git status --porcelain'])
      expect([c, free(c, { folder: r })]).toEqual([c, true])
  })
  test('more secret places: shell history, CLI sign-ins, chat apps', () => {
    writeFileSync(join(home, '.zsh_history'), 'export TOKEN=x')
    writeFileSync(join(home, '.claude.json'), '{}')
    mkdirSync(join(home, '.tfx', 'keys'), { recursive: true })
    mkdirSync(join(home, '.config', 'gws-claude-x'), { recursive: true })
    for (const c of ['cat ~/.zsh_history', 'cat ~/.claude.json', 'ls ~/.tfx/keys', 'ls ~/.config/gws-claude-x'])
      expect([c, free(c, { folder: ts })]).toEqual([c, false])
    const roots = secretRoots(home)
    for (const p of ['Library/Application Support/Slack/x', 'Library/Group Containers/x', 'AppData/Roaming/Slack/x', '.config/trina/x', '.wrangler/config'])
      expect([p, secretPath(join(home, p), roots)]).toEqual([p, true])
  })
})

describe('re-review of #1345', () => {
  const repo2 = () => {
    const r = join(ts, 'repo2')
    mkdirSync(r, { recursive: true })
    writeFileSync(join(r, '.env'), 'S=1')
    writeFileSync(join(r, '.ignore'), '!.env\n')
    writeFileSync(join(r, 'a.txt'), 'x')
    return r
  }
  test('rg: hidden files count, include globs and types ask', () => {
    const r = repo2()
    for (const c of ['rg -u -u SECRET', 'rg -u -u -u SECRET .', 'rg -g .env SECRET', "rg -g '!.env' -g .env SECRET", 'rg -t env SECRET', "rg --type-add 'x:*.env' -tx SECRET", "rg --iglob '!.ENV' SECRET"])
      expect([c, free(c, { folder: r })]).toEqual([c, false])
    expect(free("rg -g '!.env' SECRET .", { folder: r })).toBe(true)
  })
  test('grep: an --include anywhere means the excludes do not count', () => {
    const r = repo2()
    for (const c of ["grep -r --exclude='*' --include='.e*v' SECRET .", 'grep -r --exclude=.env --include=* SECRET .', 'grep -r --include-dir=. --exclude=.env SECRET .'])
      expect([c, free(c, { folder: r })]).toEqual([c, false])
    expect(free('grep -r --exclude=.env SECRET .', { folder: r })).toBe(true)
  })
  test('a saved rule never covers a content walk that would read a secret', () => {
    const r = repo2()
    expect(d('grep -r x .', { folder: r, rules: [rule('grep *', r)] }).kind).toBe('ask')
    expect(d('rg x', { folder: r, rules: [rule('rg *', r)] }).kind).toBe('ask')
  })
  test('more secret places and names', () => {
    const roots = secretRoots(home)
    for (const p of ['Library/Preferences/.wrangler/config/default.toml', '.config/.wrangler/x', '.local/share/fish/fish_history', '.zhistory', '.zsh_sessions/x', '.config/rclone/rclone.conf', '.oci/config', '.config/sops/age/keys.txt', '.config/hcloud/cli.toml', '.config/doctl/config.yaml', 'Library/Application Support/Claude/x', 'w/.dev.vars', 'w/prod.tfvars', 'w/terraform.tfstate', 'w/terraform.tfstate.backup'])
      expect([p, secretPath(join(home, p), roots)]).toEqual([p, true])
  })
  test('OAuth client files, saved tokens and Firebase admin keys are secrets as data files only', () => {
    const roots = secretRoots(home)
    for (const p of ['w/firebase-adminsdk-abc12-1a2b3c.json', 'w/myapp-firebase-adminsdk-x1.json', 'w/client_secret_123-abc.apps.googleusercontent.com.json', 'w/client_secret.json', 'w/token.json', 'w/TOKEN.JSON'])
      expect([p, secretPath(join(home, p), roots)]).toEqual([p, true])
    for (const p of ['w/token.ts', 'w/token.js', 'w/tokens.json', 'w/token.json.md', 'w/client_secret.ts', 'w/firebase-adminsdk.ts', 'w/firebase-adminsdk-docs.md'])
      expect([p, secretPath(join(home, p), roots)]).toEqual([p, false])
  })
})

describe('content walks skip what the tool skips (follow-up of #1345)', () => {
  const fixture = () => {
    const r = join(ts, 'big')
    rmSync(r, { recursive: true, force: true })
    mkdirSync(join(r, 'node_modules', 'pkg'), { recursive: true })
    mkdirSync(join(r, '.work'), { recursive: true })
    mkdirSync(join(r, 'src'), { recursive: true })
    if (spawnSync('git', ['init', '-q', r]).status !== 0) throw new Error('git init failed')
    writeFileSync(join(r, '.gitignore'), 'node_modules/\n.work/\n')
    writeFileSync(join(r, 'node_modules', 'pkg', '.env'), 'S=1')
    writeFileSync(join(r, 'node_modules', 'pkg', 'key.pem'), 'k')
    writeFileSync(join(r, '.work', 'credentials.key'), 'k')
    writeFileSync(join(r, 'src', 'a.ts'), 'PLANS')
    writeFileSync(join(r, 'src', 'credentials.spec.ts'), 'x')
    writeFileSync(join(r, 'src', 'Credentials.tsx'), 'x')
    writeFileSync(join(r, '.env'), 'S=1')
    return r
  }
  test('rg leaves out what git ignores (node_modules, build folders) and .git', () => {
    const r = fixture()
    expect(free("rg -g '!.env*' PLANS", { folder: r })).toBe(true)
    expect(free('rg PLANS', { folder: r })).toBe(false)
    // -u and --no-ignore read the ignored folders: their key files count
    for (const c of ["rg -u -g '!.env*' PLANS", "rg --no-ignore -g '!.env*' PLANS", "rg --no-ignore-vcs -g '!.env*' PLANS"])
      expect([c, free(c, { folder: r })]).toEqual([c, false])
    // an exclude glob can leave a folder out for rg too
    expect(free("rg -u -g '!.env*' -g '!node_modules' -g '!.work' PLANS", { folder: r })).toBe(true)
  })
  test('a .rgignore or .ignore can bring an ignored file back: the whole tree counts then', () => {
    const r = fixture()
    writeFileSync(join(r, '.rgignore'), '!node_modules/\n')
    expect(free("rg -g '!.env*' PLANS", { folder: r })).toBe(false)
  })
  test('grep skips nothing by itself; --exclude-dir leaves a folder out', () => {
    const r = fixture()
    expect(free("grep -rn --exclude='.env*' PLANS .", { folder: r })).toBe(false)
    expect(free("grep -rn --exclude='.env*' --exclude-dir=node_modules --exclude-dir=.work PLANS .", { folder: r })).toBe(true)
  })
  test('code files named like credentials are not secrets; data files are', () => {
    const roots = secretRoots(home)
    expect(secretPath(join(home, 'w', 'credentials.spec.ts'), roots)).toBe(false)
    expect(secretPath(join(home, 'w', 'Credentials.tsx'), roots)).toBe(false)
    expect(secretPath(join(home, 'w', 'credentials.json'), roots)).toBe(true)
    expect(secretPath(join(home, 'w', 'credentials'), roots)).toBe(true)
    mkdirSync(join(home, 'w'), { recursive: true })
    writeFileSync(join(home, 'w', 'release-key.asc'), '-----BEGIN PGP PUBLIC KEY BLOCK-----\n')
    writeFileSync(join(home, 'w', 'me.asc'), '-----BEGIN PGP PRIVATE KEY BLOCK-----\n')
    expect(secretPath(join(home, 'w', 'release-key.asc'), roots)).toBe(false)
    expect(secretPath(join(home, 'w', 'me.asc'), roots)).toBe(true)
    for (const n of ['credentials-prod.json', 'gcp-credentials.json', 'credentials.yml.enc', 'credentials_x', 'credentials'])
      expect([n, secretPath(join(home, 'w', n), roots)]).toEqual([n, true])
    expect(secretPath(join(home, '.config', 'fish', 'fish_history'), roots)).toBe(true)
  })
  test('`!` in double quotes before . or /: read, and the guard lets it through', () => {
    const r = fixture()
    expect(free('rg -g "!.env*" PLANS', { folder: r })).toBe(true)
    expect(checkCommand('rg -g "!.env*" PLANS').ok).toBe(true)
    // a designator after it (with history on it would expand): still refused
    expect(checkCommand('rg -g "!node_modules" PLANS').ok).toBe(false)
    expect(tokenize('echo "!x"')).toBeNull()
  })
})

describe('re-review of #1352', () => {
  const fixture = () => {
    const r = join(ts, 'big2')
    rmSync(r, { recursive: true, force: true })
    mkdirSync(join(r, 'src'), { recursive: true })
    if (spawnSync('git', ['init', '-q', r]).status !== 0) throw new Error('git init failed')
    writeFileSync(join(r, '.gitignore'), '.env\n.ignore\nsecrets/\n')
    writeFileSync(join(r, '.env'), 'S=1')
    writeFileSync(join(r, 'src', 'a.ts'), 'S')
    return r
  }
  test('an include glob reads git-ignored files: the whole tree counts, and what the includes match', () => {
    const r = fixture()
    expect(free('rg S', { folder: r })).toBe(true)
    for (const c of ["rg -g '*' S", "rg -g '.e*' S", 'rg -g .env S', "rg -g '*.env' S", "rg -g '!a.ts' -g '*' S", 'rg -t env S', "rg --iglob '*.ts' S"])
      expect([c, free(c, { folder: r })]).toEqual([c, false])
    // an include no secret matches: free
    expect(free("rg -g '*.ts' S", { folder: r })).toBe(true)
    expect(free("grep -r --include='*.ts' S .", { folder: r })).toBe(true)
    expect(free("grep -r --include='*' S .", { folder: r })).toBe(false)
  })
  test('a .ignore or .rgignore that git ignores, or one in a folder above, still counts', () => {
    const r = fixture()
    writeFileSync(join(r, '.ignore'), '!.env\n')
    expect(free('rg S', { folder: r })).toBe(false)
    rmSync(join(r, '.ignore'))
    writeFileSync(join(r, 'src', '.env'), 'S=1')
    // (git ignores src/.env; with no ignore file of rg's, rg skips it too)
    expect(free('rg S', { folder: join(r, 'src') })).toBe(true)
    writeFileSync(join(r, '.rgignore'), '!.env\n')
    expect(free('rg S', { folder: join(r, 'src') })).toBe(false)
    expect(free('rg S .', { folder: r })).toBe(false)
  })
  test('a submodule or a repository inside is read whole', () => {
    const r = fixture()
    const sub = join(r, 'vendor')
    mkdirSync(sub, { recursive: true })
    spawnSync('git', ['init', '-q', sub])
    writeFileSync(join(sub, 'key.pem'), 'k')
    writeFileSync(join(sub, 'x.txt'), 'x')
    spawnSync('git', ['-C', sub, 'add', '-A'])
    spawnSync('git', ['-C', sub, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'x'])
    // untracked repository inside
    expect(free('rg S', { folder: r })).toBe(false)
    // and as a gitlink in the index
    spawnSync('git', ['-C', r, 'add', 'vendor'])
    expect(free('rg S', { folder: r })).toBe(false)
  })
})

describe('re-review of #1352, round 2', () => {
  const fixture = () => {
    const r = join(ts, 'big3')
    rmSync(r, { recursive: true, force: true })
    mkdirSync(join(r, 'src'), { recursive: true })
    if (spawnSync('git', ['init', '-q', r]).status !== 0) throw new Error('git init failed')
    writeFileSync(join(r, '.gitignore'), '.env\n')
    writeFileSync(join(r, '.env'), 'S=1')
    writeFileSync(join(r, 'src', 'a.ts'), 'S')
    return r
  }
  test('globs with braces, classes or backslashes can match anything', () => {
    const r = fixture()
    for (const c of ["rg -g '*.{env,ts}' S", "rg -g '[!x]env' S", "rg -g '\\.env' S", "grep -r --include='[!x]env' S .", "grep -r --include='*.{env,ts}' S ."])
      expect([c, free(c, { folder: r })]).toEqual([c, false])
    // an exclude the reader cannot follow leaves nothing out
    expect(free("grep -r --exclude='.e{nv,x}' S .", { folder: r })).toBe(false)
  })
  test('a .ignore or .rgignore above the repository counts too', () => {
    const outer = join(ts, 'outer')
    rmSync(outer, { recursive: true, force: true })
    mkdirSync(outer, { recursive: true })
    const r = join(outer, 'repo')
    mkdirSync(join(r, 'src'), { recursive: true })
    spawnSync('git', ['init', '-q', r])
    writeFileSync(join(r, '.gitignore'), '.env\n')
    writeFileSync(join(r, '.env'), 'S=1')
    expect(free('rg S', { folder: r })).toBe(true)
    writeFileSync(join(outer, '.rgignore'), '!.env\n')
    expect(free('rg S', { folder: r })).toBe(false)
  })
  test('.asc: a private key anywhere, a big file, a link to one or a file that is not regular count', () => {
    const roots = secretRoots(home)
    const w = join(home, 'w2')
    rmSync(w, { recursive: true, force: true })
    mkdirSync(w, { recursive: true })
    writeFileSync(join(w, 'mixed.asc'), '-----BEGIN PGP PUBLIC KEY BLOCK-----\nx\n-----END PGP PUBLIC KEY BLOCK-----\n-----BEGIN PGP PRIVATE KEY BLOCK-----\ny\n')
    writeFileSync(join(w, 'big.asc'), '-----BEGIN PGP PUBLIC KEY BLOCK-----\n' + 'x'.repeat(1_100_000))
    writeFileSync(join(w, 'pub.asc'), '-----BEGIN PGP PUBLIC KEY BLOCK-----\nx\n')
    writeFileSync(join(w, 'priv.txt'), '-----BEGIN PGP PRIVATE KEY BLOCK-----\n')
    symlinkSync(join(w, 'mixed.asc'), join(w, 'link.asc'))
    spawnSync('mkfifo', [join(w, 'pipe.asc')])
    expect(secretPath(join(w, 'pub.asc'), roots)).toBe(false)
    for (const n of ['mixed.asc', 'big.asc', 'link.asc', 'pipe.asc'])
      expect([n, secretPath(join(w, n), roots)]).toEqual([n, true])
  })
  test('more credential names', () => {
    const roots = secretRoots(home)
    for (const n of ['credential.json', 'service-account.json', 'service_account_prod.json', 'serviceaccount.json', 'app-sa-key.json', 'my_sa_key_2.json', 'credentialsprod.json', 'credentials2.yaml'])
      expect([n, secretPath(join(home, 'w', n), roots)]).toEqual([n, true])
    expect(secretPath(join(home, 'w', 'service-account.ts'), roots)).toBe(false)
  })
})
