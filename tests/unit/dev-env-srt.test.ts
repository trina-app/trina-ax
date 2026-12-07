// Dev environment on srt (docs/research/srt-dev-env.md): the folder access of a run (built from the folder rules of
// the person who owns the chat), the settings file, the environment and the argv of a run, the plan file parser, the
// team setting, and box_shell, the queue and the tracker against a fake system (no systemd, no srt). The sandbox itself
// is tested in Docker (tests/linux/srt-attack.ts); systemd, polkit and the memory limits on a VM
// (docs/research/srt-dev-env.md 10.3).
import { setSetting as setSettingForFull } from '../../server/src/admin/settings'
import { FULL_DEFAULT_SETTING } from '../../server/src/devenv/sites'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import { LINUX_DEV_ENV_SRT_FILES } from '../../scripts/build-bundle'
import path from 'node:path'
import { API, DEV_ENV_DEFAULT_LIMITS, DEV_ENV_SRT_WARNING_VERSION } from '@mycel/shared/api'
import { DEV_ENV_DEFAULT_DOMAINS, LOCAL_SUFFIXES, extraDomainProblem } from '@mycel/shared'
import { addTestPerson, startHarness, type Harness } from '../lib/b-harness'
import { legacyProjectFolder, oldProject } from '../lib/legacy-project'
import { CANARIES, EXPECTED } from '../lib/fixtures'
import { RuleSet, type Access, type Principal } from '../../server/src/policy/access'
import { folderView, runMayWrite, runSkillFolders, viewAccess, type FolderView } from '../../server/src/devenv/srt/access'
import { BOX_FONTS_CONF, BOX_MATPLOTLIBRC, boxFontsDir, BOX_NODE_LIBS, BOX_NODE_LIB_NAMES, BOX_PYTHON_BIN, BOX_PYTHON_LIBS, DENIED_NAMES, DENIED_RANGES, DENY_RECORD_ENV, denyRecordFile, DENIED_SYSTEM_PATHS, ETC_SECRETS, RUN_ID_RE, SYSTEM_READ_PATHS, isFull, SRT_PATHS, SRT_VERSION, TEMPLATE_UNIT_RE, UNIT_RE, chatWork, personHome, personLogs, projectHome, personalBin, personalPrefix, runEnv, runIdOfUnit, scopeArgv, serverFilesOutsideBase, settingsProblems, srtArgv, srtSettings, unitArgs, unitLimits, unitName } from '../../server/src/devenv/srt/config'
import { BOX_BROWSER, boxBrowser, devenvPaths, runEnv as runEnvForBrowser } from '../../server/src/devenv/srt/config'
import { PINNED_BROWSER } from '../../server/src/files/html-pdf'
import { sweepAfterRun, sweepBrowserProfiles, sweepCrashDumps, tmpInUse, type LiveRun } from '../../server/src/devenv/srt/browser-profiles'
import { BOX_BROWSER_ALIASES, BOX_BROWSER_RELAY, browserWrapperSource, writeBoxBrowser } from '../../server/src/devenv/srt/box-browser'
import { effectiveLimits, parsePlan, sliceValues, type DevEnvPlan } from '../../server/src/devenv/srt/plan'
import { _active, newRunId, readExit, setSrtSystem, teamHosts, WAIT_MAX_MS } from '../../server/src/devenv/srt/runner'
import { _held, _heldSkills, holdPlaceholders, holdSkillFolders, SRT_DENY_DIRS, SRT_DENY_FILES } from '../../server/src/devenv/srt/placeholders'
import { UNIT_PROGRAMS, cgroupDir, slicePath, templateHiddenPaths, unitPathProblems, type SpawnSpec, type SrtSystem, type UnitInfo } from '../../server/src/devenv/srt/system'
import { JOB_DONE, JOB_DONE_NO_CHAT, JOB_FAILED, JOB_FAILED_NO_CHAT, JOB_UNKNOWN, pollSrt, REQUEST_DONE, REQUEST_SOURCE, REQUEST_WHY, requestNoticeText, runResultsForAI, tellHeldJobs, type RequestStop } from '../../server/src/devenv/jobs'
import { closeChatQuestions } from '../../server/src/chat/open-questions'
import { commandMode, mayUseDevEnv, newConsent, saveTeamSetting, TEAM_SETTING_KEY, teamInForce, teamSetting } from '../../server/src/devenv/setting'
import { BOX_TEXT_KEPT, boxBrowserText, boxLibsText, boxShellTool, documentsLibsText, sharedShellDescription, srtShellDescription, type SiteQuestion } from '../../server/src/devenv/tool'
import { _resetUpdateWait, beginUpdateWait, endUpdateWait } from '../../server/src/system/update-wait'
import { fullInternet, grantUserSite, setFullInternet, userSites } from '../../server/src/devenv/sites'
import { updateTeamSettings } from '../../server/src/admin/settings'
import { configureStorageGuard } from '../../server/src/system/storage'
import { fileEvent } from '../../server/src/files/store'
import { componentC } from '../../server/src/team-files/component'
import { gitEnv } from '../../server/src/devenv/srt/git-guard'
import { ruleWorld, type RuleRow } from '../lib/rule-world'

setDefaultTimeout(40_000)
const REPO = path.join(import.meta.dir, '..', '..')

// ---------------- the folder access of a run ----------------

const RANK: Record<Access, number> = { none: 0, read: 1, write: 2 }
const who = (id: string, role: Principal['role'] = 'member', groups: string[] = []): Principal => ({ id, name: id, role, groups })

/** the fixture's rules (tests/lib/fixtures.ts seed) */
const ruleRows = (xs: (string | null)[][]) => xs.map(([p, t, s, a]) => ({ path: p!, subject_type: t as never, subject_id: s ?? null, access: a as Access }))
const FIXTURE_ROWS = ruleRows([
  ['shared', 'everyone', null, 'write'], ['skills', 'everyone', null, 'read'],
  ['groups/marketing', 'group', 'marketing', 'write'], ['groups/marketing/salaries', 'everyone', null, 'none'],
  ['groups/finance', 'group', 'finance', 'write'],
  ['projects/falcon', 'user', 'alice', 'write'], ['projects/falcon', 'group', 'finance', 'read'], ['projects/falcon/public', 'everyone', null, 'read'],
  ['projects/atlas', 'group', 'finance', 'write'],
])
/** the fixture's limited folders (salaries: nobody below the owner and admins; the project folders and falcon's public
 * folder, as the conversion makes them; docs/DECISIONS.md "Folder access adds up like Google Drive (P2)") */
const FIXTURE_LIMITED = ['groups/marketing/salaries', 'projects/falcon', 'projects/falcon/public', 'projects/atlas']
const fixtureWorld = (rows: RuleRow[]) => ruleWorld(rows, FIXTURE_LIMITED)
const FIXTURE_RULES = fixtureWorld(FIXTURE_ROWS)
/** the same, with carol (an admin) a member of projects/falcon: inside a team project the owner and admins are judged
 * as members (docs/DECISIONS.md "Project contents only for members") */
const CAROL_IN_FALCON = fixtureWorld([...FIXTURE_ROWS, ...ruleRows([['projects/falcon', 'user', 'carol', 'write']])])
const PEOPLE: Record<string, Principal> = { alice: who('alice', 'member', ['marketing']), bob: who('bob', 'member', ['finance']), carol: who('carol', 'admin'), dana: who('dana', 'owner'), erin: who('erin', 'member', ['marketing']) }

describe('the folder access of a run (from the folder rules)', () => {
  test('alice: her folders, read-only where she reads, hidden where she may not look', () => {
    expect(folderView(FIXTURE_RULES, PEOPLE.alice!)).toEqual({
      read: ['skills'],
      write: ['shared', 'groups/marketing', 'projects/falcon', 'users/alice'],
      denyRead: ['groups/marketing/salaries'],
      denyWrite: ['projects/falcon/public'],
    })
  })
  test('an admin: the whole team folder, but never .system/, other people\'s personal folders or a project they are not in', () => {
    for (const p of [PEOPLE.carol!, PEOPLE.dana!]) {
      const v = folderView(FIXTURE_RULES, p)
      expect(v.write).toEqual(['', `users/${p.id}`])
      // inside projects/<name> the owner and admins are judged as members: falcon and atlas are not theirs, and nothing
      // deeper either while they do not read the project itself (not falcon's public/, which everyone in it reads)
      expect(v.denyRead).toEqual(['.system', 'users', 'projects/atlas', 'projects/falcon'])
      expect(v.read).toEqual([])
      expect(viewAccess(v, 'users/bob/notes.md')).toBe('none')
      expect(viewAccess(v, `users/${p.id}/x.md`)).toBe('write')
      expect(viewAccess(v, '.system/history/old.bin')).toBe('none')
      expect(viewAccess(v, 'groups/finance/budget.md')).toBe('write')
      expect(viewAccess(v, 'projects/falcon/plan.md')).toBe('none')
      expect(viewAccess(v, 'projects/falcon/public/notice.md')).toBe('none')
      expect(viewAccess(v, 'projects/atlas/budget.md')).toBe('none')
      // projects/ itself is outside the zone
      expect(viewAccess(v, 'projects/readme.md')).toBe('write')
    }
    // a member of the project: as any member who writes it
    const m = folderView(CAROL_IN_FALCON, PEOPLE.carol!)
    expect(m).toEqual({ read: [], write: ['', 'users/carol'], denyRead: ['.system', 'users', 'projects/atlas'], denyWrite: ['projects/falcon/public'] })
    expect(viewAccess(m, 'projects/falcon/plan.md')).toBe('write')
    expect(viewAccess(m, 'projects/falcon/public/notice.md')).toBe('read')
    // a team member keeps a partial access: erin reads falcon's public/ without reading falcon
    const erin = folderView(FIXTURE_RULES, PEOPLE.erin!)
    expect(viewAccess(erin, 'projects/falcon/public/notice.md')).toBe('read')
    expect(viewAccess(erin, 'projects/falcon/plan.md')).toBe('none')
  })
  test('an admin and a project folder with no rules of its own (an older build made it): hidden too, once the runner names it', () => {
    // the runner passes every projects/<name> on disk (policy/zone.ts projectZoneFolders): a folder with no rule is
    // still where an admin's access changes
    const zone = ['projects/falcon', 'projects/atlas', 'projects/plain']
    const v = folderView(FIXTURE_RULES, PEOPLE.carol!, undefined, undefined, zone)
    expect(v.denyRead).toEqual(['.system', 'users', 'projects/atlas', 'projects/falcon', 'projects/plain'])
    expect(viewAccess(v, 'projects/plain/notes.md')).toBe('none')
    expect(viewAccess(v, 'projects/readme.md')).toBe('write')
    expect(viewAccess(v, 'shared/x.md')).toBe('write')
    // a member keeps the rules above: no rule anywhere gives alice projects/plain, so it is hidden for her as before
    expect(viewAccess(folderView(FIXTURE_RULES, PEOPLE.alice!, undefined, undefined, zone), 'projects/plain/notes.md')).toBe('none')
    // rules on the team root or projects/ (an admin's own, a role rule, everyone) never reach in for admins; members get them
    const above = fixtureWorld([...FIXTURE_ROWS, ...ruleRows([['', 'user', 'carol', 'read'], ['projects', 'role', 'admin', 'write'], ['projects', 'everyone', null, 'read']])])
    const a = folderView(above, PEOPLE.carol!, undefined, undefined, zone)
    for (const f of ['projects/plain/notes.md', 'projects/falcon/plan.md', 'projects/atlas/x.md']) expect([f, viewAccess(a, f)]).toEqual([f, 'none'])
    expect(viewAccess(folderView(above, PEOPLE.alice!, undefined, undefined, zone), 'projects/plain/notes.md')).toBe('read')
    // a rule inside such a folder is a boundary without the runner's list too (its projects/<name> is a candidate)
    const inner = fixtureWorld([...FIXTURE_ROWS, ...ruleRows([['projects/plain/inner', 'user', 'carol', 'read']])])
    const i = folderView(inner, PEOPLE.carol!)
    expect(i.denyRead).toContain('projects/plain')
    expect(viewAccess(i, 'projects/plain/notes.md')).toBe('none')
    // ...and that rule does not let her in while she does not read projects/plain itself; a member keeps it
    expect(viewAccess(i, 'projects/plain/inner/a.md')).toBe('none')
    const aliceInner = fixtureWorld([...FIXTURE_ROWS, ...ruleRows([['projects/plain/inner', 'user', 'alice', 'read']])])
    expect(viewAccess(folderView(aliceInner, PEOPLE.alice!), 'projects/plain/inner/a.md')).toBe('read')
    expect(viewAccess(folderView(aliceInner, PEOPLE.alice!), 'projects/plain/notes.md')).toBe('none')
    // once a member (read on projects/plain), the rule inside counts for her too
    const both = fixtureWorld([...FIXTURE_ROWS, ...ruleRows([['projects/plain', 'user', 'carol', 'read'], ['projects/plain/inner', 'user', 'carol', 'read']])])
    expect(viewAccess(folderView(both, PEOPLE.carol!, undefined, undefined, zone), 'projects/plain/inner/a.md')).toBe('read')
    // with a member rule the admin reads it, and nothing else changes
    const member = fixtureWorld([...FIXTURE_ROWS, ...ruleRows([['projects/plain', 'user', 'carol', 'read']])])
    const r = folderView(member, PEOPLE.carol!, undefined, undefined, zone)
    expect(r.denyWrite).toEqual(['projects/plain'])
    expect(r.denyRead).toEqual(['.system', 'users', 'projects/atlas', 'projects/falcon'])
    expect(viewAccess(r, 'projects/plain/notes.md')).toBe('read')
    expect(viewAccess(r, 'projects/falcon/plan.md')).toBe('none')
  })
  test('the model of srt gives every fixture path the access the rules give (users/ itself: hidden)', () => {
    for (const [user, rel, want] of EXPECTED) {
      const v = folderView(FIXTURE_RULES, PEOPLE[user]!)
      // users/<other> in another case is a different folder on a case-sensitive disk: still under users/, so hidden
      expect([user, rel, viewAccess(v, rel)]).toEqual([user, rel, want])
    }
    for (const p of Object.values(PEOPLE)) expect(viewAccess(folderView(FIXTURE_RULES, p), 'users')).toBe('none')
  })
  test('random rule trees: never more than the rules give; the same except write below a read-only folder below write', () => {
    const names = ['a', 'b', 'c']
    const folders: string[] = []
    const walk = (pre: string, d: number) => { for (const n of names) { const f = pre ? `${pre}/${n}` : n; folders.push(f); if (d < 3) walk(f, d + 1) } }
    walk('', 1)
    let seed = 7
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
    const acc: Access[] = ['none', 'read', 'write']
    let stricter = 0, cases = 0
    for (let round = 0; round < 200; round++) {
      const rows: { path: string; subject_type: 'everyone' | 'user' | 'group'; subject_id: string | null; access: Access }[] = []
      for (const f of ['', ...folders]) {
        if (rnd(4) !== 0) continue
        const t = rnd(3)
        rows.push(t === 0 ? { path: f, subject_type: 'everyone', subject_id: null, access: acc[rnd(3)]! } : t === 1 ? { path: f, subject_type: 'user', subject_id: 'u', access: acc[rnd(3)]! } : { path: f, subject_type: 'group', subject_id: 'g', access: acc[rnd(3)]! })
      }
      const rules = ruleWorld(rows)
      const p = who('u', 'member', rnd(2) ? ['g'] : [])
      const v = folderView(rules, p)
      for (const f of folders) {
        cases++
        const want = rules.access(p, f.split('/')), got = viewAccess(v, f)
        expect(RANK[got]).toBeLessThanOrEqual(RANK[want])
        if (got !== want) {
          // the only allowed difference: write below a read-only folder below a write folder (srt's denyWrite wins)
          expect([want, got]).toEqual(['write', 'read'])
          const segs = f.split('/')
          const above = segs.map((_, i) => rules.access(p, segs.slice(0, i)))
          expect(above.some((a, i) => a === 'read' && above.slice(0, i).includes('write'))).toBe(true)
          stricter++
        }
      }
    }
    expect(cases).toBeGreaterThan(1000)
    expect(stricter).toBeLessThan(cases / 10)
  })
})

describe('a run writes only its starting folder and the person\'s own folder (Q0 (b))', () => {
  const runOf = (start: string | null) => folderView(FIXTURE_RULES, PEOPLE.alice!, { start })
  test('a shared writable group folder is read-only in a run; the start folder and the own folder are writable', () => {
    const v = runOf('projects/falcon')
    // the project's and her own skills folders stay read-only in a run (review S8: what people's AI follows)
    expect(v).toEqual({ read: ['shared', 'skills', 'groups/marketing'], write: ['projects/falcon', 'users/alice'], denyRead: ['groups/marketing/salaries'], denyWrite: ['projects/falcon/public', 'projects/falcon/skills', 'users/alice/skills'] } as FolderView)
    expect(viewAccess(v, 'groups/marketing/brief.md')).toBe('read')
    expect(viewAccess(v, 'shared/s.md')).toBe('read')
    expect(viewAccess(v, 'projects/falcon/src/x.ts')).toBe('write')
    expect(viewAccess(v, 'projects/falcon/public/notice.md')).toBe('read')
    expect(viewAccess(v, 'users/alice/todo.md')).toBe('write')
    expect(viewAccess(v, 'groups/marketing/salaries/2026.md')).toBe('none')
    expect(viewAccess(v, 'groups/finance/budget.md')).toBe('none')
  })
  test('.git/hooks, package.json and a Makefile in a shared folder cannot be written (G-SRT-11)', () => {
    for (const start of ['projects/falcon', null]) {
      const v = runOf(start)
      for (const f of ['shared/repo/.git/hooks/pre-commit', 'shared/repo/package.json', 'groups/marketing/Makefile', 'groups/marketing/.envrc']) expect([start, f, viewAccess(v, f)]).toEqual([start, f, 'read'])
    }
  })
  test('skill folders are never written by a run (review S8): the project\'s, her own, and any start in or above them', () => {
    const v = runOf('projects/falcon')
    // a command could write or delete a project's skills, or her own, with no card
    for (const f of ['projects/falcon/skills/launch/SKILL.md', 'projects/falcon/skills/new.md', 'users/alice/skills/mine/SKILL.md', 'users/alice/skills/x.md']) expect([f, viewAccess(v, f)]).toEqual([f, 'read'])
    expect(viewAccess(v, 'projects/falcon/src/app.ts')).toBe('write')
    expect(viewAccess(v, 'users/alice/notes.md')).toBe('write')
    for (const f of ['projects/falcon/skills', 'projects/falcon/skills/a', 'users/alice/skills/b']) expect(runMayWrite({ start: 'projects/falcon' }, 'alice', f)).toBe(false)
    expect(runMayWrite({ start: 'projects/falcon' }, 'alice', 'projects/falcon/skillset')).toBe(true)
    // a chat with no project: still not her own skills
    expect(viewAccess(runOf(null), 'users/alice/skills/x.md')).toBe('read')
    // a start that is a skill folder, in one, or groups/ or projects/ themselves writes no team folder (an admin's run)
    // (carol a member of falcon: inside a project she is not in she reads nothing at all)
    for (const start of ['skills/ops', 'projects/falcon/skills', 'groups/marketing/skills/brief', 'projects', 'groups']) {
      const a = folderView(CAROL_IN_FALCON, PEOPLE.carol!, { start })
      expect([start, viewAccess(a, `${start}/x.md`)]).toEqual([start, 'read'])
      expect(viewAccess(a, 'users/carol/x.md')).toBe('write')
    }
    expect(viewAccess(folderView(FIXTURE_RULES, PEOPLE.carol!, { start: 'projects/falcon/skills' }), 'projects/falcon/skills/x.md')).toBe('none')
    // a group's folder as the start: its skills folder is read-only too
    expect(viewAccess(folderView(FIXTURE_RULES, PEOPLE.alice!, { start: 'groups/marketing' }), 'groups/marketing/skills/brief/SKILL.md')).toBe('read')
    expect(viewAccess(folderView(FIXTURE_RULES, PEOPLE.alice!, { start: 'groups/marketing' }), 'groups/marketing/brief.md')).toBe('write')
  })
  test('an absent skills folder is there for the run\'s life (an srt mount point), and goes when the last run ends if empty', () => {
    const team = fs.mkdtempSync(path.join(os.tmpdir(), 'srt-skills-'))
    fs.mkdirSync(path.join(team, 'projects/falcon'), { recursive: true })
    fs.mkdirSync(path.join(team, 'users/alice/skills/mine'), { recursive: true })
    const rels = runSkillFolders({ start: 'projects/falcon' }, 'alice')
    expect(rels).toEqual(['users/alice/skills', 'projects/falcon/skills'])
    const a = holdSkillFolders(team, rels)
    expect(fs.statSync(path.join(team, 'projects/falcon/skills')).isDirectory()).toBe(true)
    const b = holdSkillFolders(team, rels)
    a(); a()
    expect(fs.existsSync(path.join(team, 'projects/falcon/skills'))).toBe(true)
    b()
    // made for the runs and still empty: gone; hers was there before: kept
    expect(fs.existsSync(path.join(team, 'projects/falcon/skills'))).toBe(false)
    expect(fs.existsSync(path.join(team, 'users/alice/skills/mine'))).toBe(true)
    expect(_heldSkills().size).toBe(0)
    // never through a link: a project folder that is a link gets nothing made in it
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'srt-skills-out-'))
    fs.mkdirSync(path.join(team, 'projects'), { recursive: true })
    fs.symlinkSync(outside, path.join(team, 'projects/link'))
    holdSkillFolders(team, ['projects/link/skills'])()
    expect(fs.readdirSync(outside)).toEqual([])
    fs.rmSync(team, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true })
  })
  test('a chat with no project (the work folder): every team folder is read-only, except the own folder', () => {
    const v = runOf(null)
    expect(v.write).toEqual(['users/alice'])
    expect(viewAccess(v, 'projects/falcon/readme.md')).toBe('read')
    expect(viewAccess(v, 'shared/s.md')).toBe('read')
    expect(viewAccess(v, 'users/alice/x.md')).toBe('write')
  })
  test('an admin\'s run: the team root is read-only, the start folder writable; a start below a rule folder', () => {
    // carol a member of falcon (inside a team project an admin is judged as a member)
    const v = folderView(CAROL_IN_FALCON, PEOPLE.carol!, { start: 'projects/falcon/app' })
    expect(viewAccess(v, 'groups/finance/budget.md')).toBe('read')
    expect(viewAccess(v, 'projects/falcon/readme.md')).toBe('read')
    expect(viewAccess(v, 'projects/falcon/app/x')).toBe('write')
    expect(viewAccess(v, 'users/carol/x')).toBe('write')
    expect(viewAccess(v, 'users/bob/x')).toBe('none')
    expect(viewAccess(v, 'projects/atlas/x')).toBe('none')
    // not a member: nothing of the project, the start folder and what everyone in it reads included
    const out = folderView(FIXTURE_RULES, PEOPLE.carol!, { start: 'projects/falcon/app' })
    expect(viewAccess(out, 'projects/falcon/readme.md')).toBe('none')
    expect(viewAccess(out, 'projects/falcon/app/x')).toBe('none')
    expect(viewAccess(out, 'projects/falcon/public/notice.md')).toBe('none')
    expect(viewAccess(out, 'groups/finance/budget.md')).toBe('read')
    expect(out.write).toEqual(['users/carol'])
  })
  test('a start folder that the person can only read stays read-only; the team root or ".." is refused', () => {
    expect(viewAccess(folderView(FIXTURE_RULES, PEOPLE.bob!, { start: 'projects/falcon' }), 'projects/falcon/x')).toBe('read')
    expect(() => folderView(FIXTURE_RULES, PEOPLE.alice!, { start: '' })).toThrow()
    expect(() => folderView(FIXTURE_RULES, PEOPLE.alice!, { start: 'projects/../shared' })).toThrow()
  })
  test('random rule trees: a run gets the rules\' access, with write only in the start folder and the own folder', () => {
    const names = ['a', 'b', 'c']
    const folders: string[] = []
    const walk = (pre: string, d: number) => { for (const n of names) { const f = pre ? `${pre}/${n}` : n; folders.push(f); if (d < 3) walk(f, d + 1) } }
    walk('', 1)
    let seed = 11
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
    const acc: Access[] = ['none', 'read', 'write']
    let writes = 0, cases = 0
    for (let round = 0; round < 200; round++) {
      const rows: { path: string; subject_type: 'everyone' | 'user' | 'group'; subject_id: string | null; access: Access }[] = []
      for (const f of ['', ...folders]) {
        if (rnd(4) !== 0) continue
        const t = rnd(3)
        rows.push(t === 0 ? { path: f, subject_type: 'everyone', subject_id: null, access: acc[rnd(3)]! } : t === 1 ? { path: f, subject_type: 'user', subject_id: 'u', access: acc[rnd(3)]! } : { path: f, subject_type: 'group', subject_id: 'g', access: acc[rnd(3)]! })
      }
      const rules = ruleWorld(rows)
      const p = who('u', 'member', rnd(2) ? ['g'] : [])
      const run = { start: rnd(5) === 0 ? null : folders[rnd(folders.length)]! }
      const v = folderView(rules, p, run)
      for (const f of folders) {
        cases++
        const rule = rules.access(p, f.split('/'))
        const capped: Access = rule === 'write' && !runMayWrite(run, p.id, f) ? 'read' : rule
        const got = viewAccess(v, f)
        if (got === 'write') { writes++; expect(runMayWrite(run, p.id, f)).toBe(true) }
        expect(RANK[got]).toBeLessThanOrEqual(RANK[capped])
        // the same as the capped rules, except write below a read-only folder below write (srt's denyWrite wins)
        if (got !== capped) expect([capped, got]).toEqual(['write', 'read'])
        // what the person can see does not change
        expect(got === 'none').toBe(rule === 'none')
      }
    }
    expect(cases).toBeGreaterThan(1000)
    expect(writes).toBeGreaterThan(100)
  })
})

// ---------------- the settings file ----------------

const BASE = '/var/lib/mycel'
const TEAM = `${BASE}/team`
describe('a project run reads only what everyone in the project may read (QA TC-095)', () => {
  const everyone = Object.values(PEOPLE)
  test('falcon (alice, bob by finance, the admins): shared and skills stay; marketing and her own folder are hidden', () => {
    const v = folderView(FIXTURE_RULES, PEOPLE.alice!, { start: 'projects/falcon' }, everyone)
    expect(v).toEqual({ read: ['shared', 'skills'], write: ['projects/falcon'], denyRead: [], denyWrite: ['projects/falcon/public', 'projects/falcon/skills'] } as FolderView)
    // what bob may not read cannot be copied into the folder bob sees
    expect(viewAccess(v, 'groups/marketing/brief.md')).toBe('none')
    expect(viewAccess(v, 'users/alice/private.txt')).toBe('none')
    expect(viewAccess(v, 'shared/s.md')).toBe('read')
    expect(viewAccess(v, 'projects/falcon/src/x.ts')).toBe('write')
  })
  test('a project only she can see (in her own folder) keeps her whole read access', () => {
    const start = 'users/alice/demo'
    expect(folderView(FIXTURE_RULES, PEOPLE.alice!, { start }, everyone)).toEqual(folderView(FIXTURE_RULES, PEOPLE.alice!, { start }))
  })
  test('a chat with no project (the work folder) is not narrowed: it writes only her own folder', () => {
    expect(folderView(FIXTURE_RULES, PEOPLE.alice!, { start: null }, everyone)).toEqual(folderView(FIXTURE_RULES, PEOPLE.alice!, { start: null }))
  })
  test('never more than without the people, and every readable folder outside the start is readable by all who see it', () => {
    const paths = ['shared/a', 'skills/s/SKILL.md', 'groups/marketing/b', 'groups/marketing/salaries/c', 'groups/finance/d', 'projects/falcon/e', 'projects/falcon/public/f', 'projects/atlas/g', 'users/alice/h', 'users/bob/i', 'x/y']
    for (const p of everyone) for (const start of ['projects/falcon', 'projects/atlas', 'groups/marketing', 'groups/finance', 'shared']) {
      const narrow = folderView(FIXTURE_RULES, p, { start }, everyone), wide = folderView(FIXTURE_RULES, p, { start })
      const seers = everyone.filter((q) => FIXTURE_RULES.access(q, start.split('/')) !== 'none')
      for (const rel of paths) {
        const a = viewAccess(narrow, rel)
        expect(RANK[a], `${p.id} ${start} ${rel}`).toBeLessThanOrEqual(RANK[viewAccess(wide, rel)])
        const inside = rel === start || rel.startsWith(start + '/')
        if (a !== 'none' && !inside && !rel.startsWith('users/')) for (const q of seers) expect(FIXTURE_RULES.access(q, rel.split('/')), `${q.id} reads ${rel} (${p.id} in ${start})`).not.toBe('none')
      }
    }
  })
})

const aliceView = folderView(FIXTURE_RULES, PEOPLE.alice!, { start: 'projects/falcon' })
const input = { base: BASE, id: 'mycel', teamRoot: TEAM, userId: 'alice', view: aliceView, start: 'projects/falcon' as string | null, work: null as string | null, network: 'open' as const, extraDomains: ['api.example.net'], denyHosts: ['Team.Trina.App'], denyAddrs: ['3.3.3.3'], platform: 'linux' as const }

describe('the srt settings file', () => {
  test('hides the base folder, users/ and .system/; gives back the person\'s folders, home and logs', () => {
    const s = srtSettings(input)
    expect(s.filesystem.denyRead).toEqual([BASE, '/etc/default/mycel', ...DENIED_SYSTEM_PATHS, `${TEAM}/users`, `${TEAM}/.system`, `${TEAM}/groups/marketing/salaries`])
    expect(s.filesystem.allowRead).toEqual([`${TEAM}/shared`, `${TEAM}/skills`, `${TEAM}/groups/marketing`, `${TEAM}/projects/falcon`, `${TEAM}/users/alice`, `${BASE}/devenv/home/alice`, `${BASE}/devenv/logs/alice`, `${BASE}/devenv/bin`, ...SYSTEM_READ_PATHS])
    expect(s.filesystem.allowWrite).toEqual([`${TEAM}/projects/falcon`, `${TEAM}/users/alice`, `${BASE}/devenv/home/alice`])
    expect(s.filesystem.denyWrite).toEqual([`${TEAM}/projects/falcon/public`, `${TEAM}/projects/falcon/skills`, `${TEAM}/users/alice/skills`])
    expect(settingsProblems(s, input)).toEqual([])
  })
  test('a chat with no project: its work folder is writable too, and no team folder but the own one', () => {
    const work = chatWork(BASE, 'chat-1')
    const w = { ...input, view: folderView(FIXTURE_RULES, PEOPLE.alice!, { start: null }), start: null, work }
    const s = srtSettings(w)
    expect(s.filesystem.allowWrite).toEqual([`${TEAM}/users/alice`, `${BASE}/devenv/home/alice`, work])
    expect(settingsProblems(s, w)).toEqual([])
    expect(settingsProblems(s, { ...w, work: `${BASE}/data` }).join()).toContain('work folder')
  })
  test('a writable folder inside a read-only one is a denyRead landing too, so srt binds it back writable (A28c, A28d)', () => {
    // carol a member of falcon (inside a team project an admin is judged as a member)
    const v = folderView(CAROL_IN_FALCON, PEOPLE.carol!, { start: 'projects/falcon' })
    const c = { ...input, userId: 'carol', view: v }
    const s = srtSettings(c)
    expect(v.read).toEqual([''])
    expect(s.filesystem.allowRead).toContain(TEAM)
    expect(s.filesystem.allowWrite).toEqual([`${TEAM}/projects/falcon`, `${TEAM}/users/carol`, `${BASE}/devenv/home/carol`])
    expect(s.filesystem.denyRead).toContain(`${TEAM}/projects/falcon`)
    // her own folder is below the team root too: it gets a landing as well (A28d: still writable)
    expect(s.filesystem.denyRead).toContain(`${TEAM}/users/carol`)
    expect(settingsProblems(s, c)).toEqual([])
    // alice's project folder is not inside a folder she reads: no extra landing
    expect(srtSettings(input).filesystem.denyRead).not.toContain(`${TEAM}/projects/falcon`)
  })
  test('the check refuses a team folder outside the starting folder that is writable (a view of the person, not of the run)', () => {
    const personOnly = { ...input, view: folderView(FIXTURE_RULES, PEOPLE.alice!) }
    const problems = settingsProblems(srtSettings(personOnly), personOnly).join('\n')
    expect(problems).toContain(`outside the starting folder is writable: ${TEAM}/shared`)
    expect(problems).toContain(`outside the starting folder is writable: ${TEAM}/groups/marketing`)
    expect(problems).not.toContain(`${TEAM}/projects/falcon\n`)
    const noStart = { ...input, start: null }
    expect(settingsProblems(srtSettings(noStart), noStart).join()).toContain(`writable: ${TEAM}/projects/falcon`)
  })
  test('the network: the default list plus the team list; offline is an empty list; addresses and host names denied', () => {
    const s = srtSettings(input)
    expect(s.network.allowedDomains).toEqual([...DEV_ENV_DEFAULT_DOMAINS, 'api.example.net'])
    expect(s.network.strictAllowlist).toBe(true)
    expect(s.network.deniedDomains).toEqual(['team.trina.app', ...DENIED_NAMES])
    expect(s.network.deniedResolvedAddresses).toEqual([...DENIED_RANGES, '3.3.3.3'])
    expect(srtSettings({ ...input, network: 'offline' }).network.allowedDomains).toEqual([])
  })
  test('the person\'s sites join the list of her run; Full internet turns the strict list off; the deny lists stay', () => {
    const s = srtSettings({ ...input, userDomains: ['example.com', 'API.example.net', '*.cdn.example.org'] })
    expect(s.network.allowedDomains).toEqual([...DEV_ENV_DEFAULT_DOMAINS, 'api.example.net', 'example.com', '*.cdn.example.org'])
    expect(s.network.strictAllowlist).toBe(true)
    expect(isFull(s)).toBe(false)
    const f = srtSettings({ ...input, full: true })
    expect(isFull(f)).toBe(true)
    expect(f.network.deniedResolvedAddresses).toEqual([...DENIED_RANGES, '3.3.3.3'])
    expect(f.network.deniedDomains).toEqual(['team.trina.app', ...DENIED_NAMES])
    expect(settingsProblems(f, input)).toEqual([])
  })
  test('No network wins over the person\'s sites and over Full internet', () => {
    const s = srtSettings({ ...input, network: 'offline', userDomains: ['example.com'], full: true })
    expect(s.network.allowedDomains).toEqual([])
    expect(s.network.strictAllowlist).toBe(true)
    expect(isFull(s)).toBe(false)
  })
  test('the check refuses a run that lost a denied range or name, or allows an address or a denied host', () => {
    const s = srtSettings(input)
    const net = (n: Partial<typeof s.network>) => ({ ...s, network: { ...s.network, ...n } })
    expect(settingsProblems(net({ deniedResolvedAddresses: ['3.3.3.3'] }), input).join()).toContain('a denied range is missing: 10.0.0.0/8')
    expect(settingsProblems(net({ deniedDomains: ['team.trina.app'] }), input).join()).toContain('a denied name is missing')
    expect(settingsProblems(net({ allowedDomains: ['169.254.169.254'] }), input).join()).toContain('not a host name')
    expect(settingsProblems(net({ allowedDomains: ['*'] }), input).join()).toContain('not a host name')
    expect(settingsProblems(net({ allowedDomains: ['trina.app'] }), input).join()).toContain('covers a denied host')
    expect(settingsProblems(net({ allowedDomains: ['*.trina.app'] }), input).join()).toContain('covers a denied host')
  })
  test('server paths outside the base folder are hidden too (a wrong base in the env fails closed)', () => {
    // /etc is given back to runs, so a server file there needs its own hide
    const sp = ['/srv/trina/data', '/etc/trina/secrets', BASE + '/data']
    const s = srtSettings({ ...input, serverPaths: sp })
    expect(s.filesystem.denyRead).toEqual(expect.arrayContaining(['/srv/trina/data', '/etc/trina/secrets']))
    expect(s.filesystem.denyRead).not.toContain(BASE + '/data') // inside the base: hidden already
    expect(settingsProblems(s, { ...input, serverPaths: sp })).toEqual([])
    expect(settingsProblems(srtSettings(input), { ...input, serverPaths: sp }).join()).toContain('a server path is not hidden: /etc/trina/secrets')
  })
  test('the host is hidden but for programs, /etc and the Trina tools (QA TC-306)', () => {
    const s = srtSettings(input)
    const deny = s.filesystem.denyRead, allow = s.filesystem.allowRead
    // the whole root: srt expands it into the root's children, less the ones allowRead gives back
    expect(deny).toContain('/')
    for (const p of ['/mnt', '/media', '/srv', '/opt', '/var/lib', '/home', '/root', '/tmp', '/run', '/var/log']) expect(deny, p).toContain(p)
    for (const p of ['/etc/systemd', '/etc/cloudflared', '/etc/ssh', '/etc/polkit-1', '/etc/sudoers.d', '/etc/ssl/private', '/etc/default',
      '/etc/environment', '/etc/fstab', '/etc/netplan', '/etc/cron.d', '/etc/openvpn', '/etc/ax', '/etc/samba', '/etc/msmtprc', '/etc/rclone',
      '/etc/apt/auth.conf.d', '/etc/pki', '/etc/cloud']) expect(deny, p).toContain(p)
    // what a run needs: programs, libraries, /etc, node / python / srt in /opt/trina
    for (const p of ['/usr', '/bin', '/lib', '/etc', '/opt/trina']) expect(allow, p).toContain(p)
    expect(SRT_PATHS.node.startsWith('/opt/trina/')).toBe(true)
    // nothing given back lies in /opt outside /opt/trina, in /mnt, /media, /srv, /var/lib or in an /etc secret
    for (const r of allow) {
      for (const d of ['/opt', '/mnt', '/media', '/srv', '/var/lib', ...ETC_SECRETS]) {
        if (r === d || r.startsWith(d + '/')) expect(r === '/opt/trina' || r.startsWith(BASE + '/'), `${r} in ${d}`).toBe(true)
      }
    }
    expect(settingsProblems(s, input)).toEqual([])
  })
  test('the source folders of connected folders are hidden, wherever they are mounted (QA TC-306)', () => {
    // under /mnt or outside every allowed path: hidden already, so not named (srt would look at a hung NAS mount)
    const src = ['/mnt/nas/share', '/data/nas2', '/etc/odd-share']
    const c = { ...input, connectedSources: src }
    const s = srtSettings(c)
    expect(s.filesystem.denyRead).not.toContain('/mnt/nas/share')
    expect(s.filesystem.denyRead).not.toContain('/data/nas2')
    // inside a path given back (/etc): named
    expect(s.filesystem.denyRead).toContain('/etc/odd-share')
    expect(settingsProblems(s, c)).toEqual([])
    // the check refuses settings that lost a source, or give a path in one back, or give /opt or an /etc secret back
    expect(settingsProblems(srtSettings(input), c).join()).toContain("a connected folder's source is not hidden: /etc/odd-share")
    const fsx0 = (f: Partial<typeof s.filesystem>) => ({ ...s, filesystem: { ...s.filesystem, ...f } })
    expect(settingsProblems(fsx0({ denyRead: s.filesystem.denyRead.filter((d) => d !== '/mnt') }), c).join()).toContain('a host path is not hidden: /mnt')
    const fsx = (f: Partial<typeof s.filesystem>) => ({ ...s, filesystem: { ...s.filesystem, ...f } })
    expect(settingsProblems(fsx({ allowRead: [...s.filesystem.allowRead, '/mnt/nas'] }), c).join()).toContain('/mnt/nas')
    expect(settingsProblems(fsx({ allowRead: [...s.filesystem.allowRead, '/mnt/nas/share/closed'] }), c).join()).toContain('/mnt/nas/share/closed')
    expect(settingsProblems(fsx({ allowRead: [...s.filesystem.allowRead, '/opt'] }), c).join()).toContain('may not read: /opt')
    expect(settingsProblems(fsx({ allowRead: [...s.filesystem.allowRead, '/etc/systemd/system'] }), c).join()).toContain('a host secret is readable: /etc/systemd/system')
    expect(settingsProblems(fsx({ denyRead: s.filesystem.denyRead.filter((d) => d !== '/') }), c).join()).toContain('a host path is not hidden: /')
  })
  test('a team folder outside the base folder is hidden too', () => {
    const s = srtSettings({ ...input, teamRoot: '/srv/team' })
    expect(s.filesystem.denyRead).toContain('/srv/team')
    expect(settingsProblems(s, { ...input, teamRoot: '/srv/team' })).toEqual([])
  })
  test('the check refuses another person\'s folder, .system, a base folder path, a missing hide', () => {
    const s = srtSettings(input)
    const fsx = (f: Partial<typeof s.filesystem>) => ({ ...s, filesystem: { ...s.filesystem, ...f } })
    expect(settingsProblems(fsx({ allowWrite: [...s.filesystem.allowWrite, `${TEAM}/users/bob`] }), input).join()).toContain('may not write')
    expect(settingsProblems(fsx({ allowRead: [...s.filesystem.allowRead, `${TEAM}/users/bob/x`] }), input).join()).toContain('may not read')
    expect(settingsProblems(fsx({ allowRead: [...s.filesystem.allowRead, `${TEAM}/.system`] }), input).join()).toContain('may not read')
    expect(settingsProblems(fsx({ allowWrite: [`${BASE}/secrets`] }), input).join()).toContain('may not write')
    expect(settingsProblems(fsx({ allowRead: [`${BASE}/devenv/logs/bob`] }), input).join()).toContain('may not read')
    expect(settingsProblems(fsx({ allowWrite: ['/etc'] }), input).join()).toContain('may not write')
    expect(settingsProblems(fsx({ denyRead: ['/tmp'] }), input).join()).toContain('base folder is not hidden')
    expect(settingsProblems(fsx({ denyRead: s.filesystem.denyRead.filter((d) => d !== `${TEAM}/users`) }), input).join()).toContain('personal folders')
  })
  test('the programs a run executes are outside every base folder', () => {
    for (const p of Object.values(SRT_PATHS)) expect(p.startsWith('/var/lib/')).toBe(false)
    expect(SRT_PATHS.cli).toBe(`/opt/trina/srt/${SRT_VERSION}/cli.js`)
    expect(SRT_PATHS.cliFull).toBe(`/opt/trina/srt/${SRT_VERSION}/full.mjs`)
  })
  test('install-srt.sh puts full.mjs next to cli.js and checks it refuses addresses', () => {
    const sh = fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/install-srt.sh'), 'utf8')
    expect(sh).toContain('put_changed "$T" 644 "$SRT_DIR/full.mjs"')
    expect(sh).toContain('"$SRT_DIR/full.mjs" --self-test')
    const w = fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/srt-full.mjs'), 'utf8')
    // the callback allows only with strictAllowlist false, and never an address or a loopback name
    expect(w).toContain("config?.network?.strictAllowlist === false ? ask([...(config.network.deniedDomains ?? [])]) : undefined")
    expect(w).toContain('isIP(h)')
    // the local names it refuses are the ones a person cannot allow (shared LOCAL_SUFFIXES): the copies agree
    const copy = /export const LOCAL_SUFFIXES = (\[[^\]]*\])/.exec(w)?.[1]
    expect(copy && JSON.parse(copy.replace(/'/g, '"'))).toEqual([...LOCAL_SUFFIXES])
  })
  test('the browser of a run: the command that adds the flags, the real shell for HyperFrames, only where it is', () => {
    expect(BOX_BROWSER).toBe(PINNED_BROWSER)
    const base = { base: BASE, userId: 'alice', teamRoot: TEAM, work: null }
    const names = ['TRINA_BROWSER', 'HYPERFRAMES_BROWSER_PATH', 'PUPPETEER_EXECUTABLE_PATH', 'CHROME_PATH']
    const e = runEnvForBrowser({ ...base, platform: 'linux', browser: BOX_BROWSER }) // no command written yet: the shell
    for (const k of names) expect(e[k]).toBe(BOX_BROWSER)
    const none = runEnvForBrowser({ ...base, platform: 'linux', browser: null })
    for (const k of names) expect(none[k]).toBeUndefined()
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'box-browser-')), bin = devenvPaths(d).bin
    writeBoxBrowser(bin, BOX_BROWSER, '/opt/trina/node/bin/node')
    const w = runEnvForBrowser({ ...base, base: d, platform: 'linux', browser: BOX_BROWSER })
    for (const k of ['TRINA_BROWSER', 'PUPPETEER_EXECUTABLE_PATH', 'CHROME_PATH']) expect(w[k]).toBe(path.join(bin, 'chromium'))
    expect(w.HYPERFRAMES_BROWSER_PATH).toBe(BOX_BROWSER)
    for (const a of BOX_BROWSER_ALIASES) expect(fs.readlinkSync(path.join(bin, a))).toBe('chromium')
    expect(fs.statSync(path.join(bin, 'chromium')).mode & 0o777).toBe(0o755)
    expect(fs.statSync(path.join(bin, BOX_BROWSER_RELAY)).mode & 0o777).toBe(0o644)
    writeBoxBrowser(bin, null, '/opt/trina/node/bin/node') // MYCEL_HTML_PDF_BROWSER=none: every command goes
    for (const n of ['chromium', ...BOX_BROWSER_ALIASES, BOX_BROWSER_RELAY]) expect(fs.existsSync(path.join(bin, n))).toBe(false)
    fs.rmSync(d, { recursive: true, force: true })
    expect(boxBrowser('darwin', process.execPath)).toBeNull()
    expect(boxBrowser('linux', process.execPath)).toBe(process.execPath)
    expect(boxBrowser('linux', '/nonexistent/chrome-headless-shell')).toBeNull()
    expect(boxBrowser('linux', process.execPath, { MYCEL_HTML_PDF_BROWSER: 'none' })).toBeNull() // the admin's off switch
    expect(boxBrowser('linux', process.execPath, { MYCEL_HTML_PDF_BROWSER: '/some/other' })).toBe(process.execPath)
    expect(boxBrowser('linux', os.tmpdir())).toBeNull() // a folder is not a browser
  })
  test('the browser command: no login in an argument, no crash reports, a clear refusal with nothing to output', () => {
    const src = browserWrapperSource({ browser: '/b/shell', node: '/n/node', relay: '/r/relay.cjs' })
    for (const f of ['--no-sandbox', '--disable-crash-reporter', '--disable-breakpad']) expect(src).toContain(f)
    expect(src).toContain('"$$"') // the relay gets the browser's pid and nothing of the proxy address
    expect(src).not.toMatch(/relay\.cjs'[^\n]*\$P/)
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'box-cmd-')), fake = path.join(d, 'shell'), cmd = path.join(d, 'chromium')
    fs.writeFileSync(fake, '#!/bin/bash\nprintf "%s\\n" "$@"\n', { mode: 0o755 }); fs.writeFileSync(cmd, browserWrapperSource({ browser: fake, node: process.execPath, relay: '/none' }), { mode: 0o755 })
    const run = (...a: string[]) => Bun.spawnSync([cmd, ...a], { env: { PATH: '/usr/bin:/bin' } })
    const shot = run('--headless', '--screenshot=o.png', 'https://a.test/')
    expect(shot.exitCode).toBe(0)
    expect(shot.stdout.toString().split('\n')).toEqual(expect.arrayContaining(['--no-sandbox', '--headless', '--screenshot=o.png', 'https://a.test/']))
    expect(run('https://a.test/').exitCode).toBe(64)
    fs.rmSync(d, { recursive: true, force: true })
  })
  test('the browser rule is inside what every engine keeps of the tool text', () => {
    const rule = boxBrowserText('linux', BOX_BROWSER)
    expect(rule.length).toBeLessThan(500)
    for (const w of ['chromium --headless --screenshot', 'TRINA_BROWSER', 'request_sites', 'Do not download', 'ffmpeg', 'never say']) expect(rule).toContain(w)
    expect(boxBrowserText('linux', null)).not.toContain('chromium --headless')
    for (const d of [srtShellDescription(true), srtShellDescription(false), sharedShellDescription(true), sharedShellDescription(false)]) {
      const own = boxBrowserText(), at = d.indexOf(own)
      expect(at).toBeGreaterThan(-1)
      expect(at + Math.max(own.length, rule.length)).toBeLessThanOrEqual(BOX_TEXT_KEPT) // also where this host has no browser
    }
  })
  test('crash dumps go when the run ends, never through a link or under another live run', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'crash-')), home = path.join(d, 'home'), tmp = path.join(home, 'tmp'), dump = path.join(home, '.config/chromium/Crash Reports/pending')
    fs.mkdirSync(dump, { recursive: true }); fs.mkdirSync(tmp); fs.writeFileSync(path.join(dump, 'a.dmp'), 'x')
    expect(sweepAfterRun(tmp, home, 'me', 'bob', new Map([['job', { userId: 'bob', roots: [home] }]]))).toBe(0)
    expect(fs.existsSync(dump)).toBe(true)
    expect(sweepAfterRun(tmp, home, 'me', 'bob', new Map())).toBe(1)
    expect(fs.existsSync(path.join(home, '.config/chromium/Crash Reports'))).toBe(false)
    // a link anywhere on the way is left alone, and what it points at stays
    const outside = path.join(d, 'outside', 'Crash Reports'); fs.mkdirSync(outside, { recursive: true }); fs.writeFileSync(path.join(outside, 'keep'), 'k')
    fs.symlinkSync(path.dirname(outside), path.join(home, '.config/google-chrome'))
    fs.rmSync(path.join(home, '.config/chromium'), { recursive: true, force: true }); fs.symlinkSync(outside, path.join(home, '.config/chromium'))
    expect(sweepCrashDumps(home)).toBe(0)
    expect(fs.existsSync(path.join(outside, 'keep'))).toBe(true)
    fs.rmSync(d, { recursive: true, force: true })
  })
  test('a killed browser\'s profile goes when the run ends, never through a link or under another live run', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'profiles-')), tmp = path.join(d, 'tmp'), outside = path.join(d, 'outside')
    for (const x of ['puppeteer_dev_chrome_profile-a/Default', 'playwright_chromiumdev_profile-b/Default', 'my-work']) fs.mkdirSync(path.join(tmp, x), { recursive: true })
    fs.mkdirSync(path.join(outside, 'puppeteer_dev_chrome_profile-keep'), { recursive: true })
    fs.symlinkSync(path.join(outside, 'puppeteer_dev_chrome_profile-keep'), path.join(tmp, 'puppeteer_dev_chrome_profile-link'))
    expect(sweepBrowserProfiles(tmp)).toBe(2)
    expect(fs.readdirSync(tmp).sort()).toEqual(['my-work', 'puppeteer_dev_chrome_profile-link'])
    expect(fs.existsSync(path.join(outside, 'puppeteer_dev_chrome_profile-keep'))).toBe(true)
    // a TMPDIR the run swapped for a link is left alone
    const swapped = path.join(d, 'swapped'); fs.symlinkSync(outside, swapped)
    expect(sweepBrowserProfiles(swapped)).toBe(0)
    expect(fs.existsSync(path.join(outside, 'puppeteer_dev_chrome_profile-keep'))).toBe(true)
    // another live run that can write this TMPDIR (through the home above it) may be using a profile; this run does not count
    expect(tmpInUse(tmp, 'me', 'bob', new Map([['me', { userId: 'bob', roots: [d] }]]))).toBe(false)
    expect(tmpInUse(tmp, 'me', 'bob', new Map([['other', { userId: 'bob', roots: [d] }]]))).toBe(true)
    expect(tmpInUse(tmp, 'me', 'bob', new Map([['other', { userId: 'bob', roots: [`${d}-x`] }]]))).toBe(false)
    fs.rmSync(d, { recursive: true, force: true })
  })
  test('a job tracked again after a restart keeps its browser profile until it ends', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'profiles-restart-')), tmp = path.join(d, 'home', 'bob', 'tmp')
    const profile = path.join(tmp, 'puppeteer_dev_chrome_profile-live')
    fs.mkdirSync(path.join(profile, 'Default'), { recursive: true })
    // the exact shape reconcile() tracks: the row's root and users/<id>, neither the home nor the TMPDIR
    const live = new Map<string, LiveRun>([['job1', { userId: 'bob', roots: [path.join(d, 'team', 'shared'), path.join(d, 'team', 'users', 'bob')], rowId: 'row-1' }]])
    expect(sweepAfterRun(tmp, path.dirname(tmp), 'cmd2', 'bob', live)).toBe(0)
    expect(fs.existsSync(profile)).toBe(true)
    // another person's restart-tracked job says nothing about this TMPDIR
    const others = new Map<string, LiveRun>([['job9', { userId: 'erin', roots: [path.join(d, 'team', 'users', 'erin')], rowId: 'row-9' }]])
    expect(tmpInUse(tmp, 'cmd2', 'bob', others)).toBe(false)
    // the job ended (pruneLive removed it): the next run's end sweeps
    live.delete('job1')
    expect(sweepAfterRun(tmp, path.dirname(tmp), 'cmd3', 'bob', live)).toBe(1)
    expect(fs.existsSync(profile)).toBe(false)
    fs.rmSync(d, { recursive: true, force: true })
  })
  test('the environment: only the listed keys; HOME and the logs per person; the work folder only for a chat with no project', () => {
    const e = runEnv({ base: BASE, userId: 'alice', teamRoot: TEAM, work: null, browser: null, nodeLibs: null })
    // (and git's, npm's and Python's settings that run nothing by themselves: git-guard.ts gitEnv, QA TC-4939)
    expect(Object.keys(e).filter((k) => !(k in gitEnv())).sort()).toEqual(['CI', 'CLAUDE_CODE_TMPDIR', 'HOME', 'LANG', 'NODE_USE_ENV_PROXY', 'PATH', 'PIP_CACHE_DIR', 'PLAYWRIGHT_BROWSERS_PATH', 'SHELL', 'TERM', 'TMPDIR', 'TRINA_LOGS', 'TRINA_TEAM', 'UV_LINK_MODE', 'UV_TOOL_BIN_DIR', 'UV_TOOL_DIR', 'npm_config_cache', 'npm_config_prefix'])
    for (const [k, v] of Object.entries(gitEnv())) expect(e[k]).toBe(v)
    expect(e.HOME).toBe(personHome(BASE, 'alice'))
    expect(e.TMPDIR).toBe(`${BASE}/devenv/home/alice/tmp`)
    expect(e.CLAUDE_CODE_TMPDIR).toBe(`${BASE}/devenv/home/alice/tmp`)
    expect(e.TRINA_LOGS).toBe(personLogs(BASE, 'alice'))
    expect(e.TRINA_TEAM).toBe(TEAM)
    expect(runEnv({ base: BASE, userId: 'alice', teamRoot: TEAM, work: chatWork(BASE, 'c1') }).TRINA_WORK).toBe(`${BASE}/devenv/work/c1`)
    expect(() => personHome(BASE, '../bob')).toThrow()
  })
  test('the box\'s default fonts (QA TC-7043): Noto CJK first for sans-serif, serif and monospace, before the system rules; Linux only', () => {
    const o = { base: BASE, userId: 'alice', teamRoot: TEAM, work: null }
    const dir = boxFontsDir(BASE)
    expect(dir).toBe(`${BASE}/devenv/bin/fonts`)
    const e = runEnv({ ...o, platform: 'linux', fonts: dir })
    expect(e.FONTCONFIG_FILE).toBe(`${dir}/fonts.conf`)
    expect(e.MATPLOTLIBRC).toBe(`${dir}/matplotlibrc`)
    // read in a run: the server's bin folder is (srtSettings allowRead), never writable
    expect(runEnv({ ...o, platform: 'linux', fonts: null }).FONTCONFIG_FILE).toBeUndefined()
    // a Mac's tools find Apple's fonts: nothing set by default
    expect(runEnv({ ...o, platform: 'darwin' }).FONTCONFIG_FILE).toBeUndefined()
    // the preferences come before the system's rules (a <prefer> added first stays first), then the system's file
    const prefer = BOX_FONTS_CONF.indexOf('<prefer><family>Noto Sans CJK KR'), include = BOX_FONTS_CONF.indexOf('<include')
    expect(prefer).toBeGreaterThan(0)
    expect(prefer).toBeLessThan(include)
    expect(BOX_FONTS_CONF).toContain('<include ignore_missing="yes">/etc/fonts/fonts.conf</include>')
    for (const g of ['sans-serif', 'serif', 'monospace']) expect(BOX_FONTS_CONF).toContain(`<family>${g}</family><prefer>`)
    expect(BOX_MATPLOTLIBRC).toContain('font.sans-serif: Noto Sans CJK KR')
    // the fonts come from the one list (scripts/system/packages.json, group fonts: image and default installs)
    const list = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts/system/packages.json'), 'utf8'))
    expect(Object.keys(list.groups.fonts.packages)).toContain('fonts-noto-cjk')
    expect(list.groups.fonts.install).toBe('default')
  })
  test('personal CLI installs (docs/decisions/20261206-paste-connect.md D8): npm\'s prefix and uv\'s tools in the home, their bin LAST on PATH', () => {
    const o = { base: BASE, userId: 'alice', teamRoot: TEAM, work: null, browser: null, nodeLibs: null }
    const home = personHome(BASE, 'alice')
    expect(personalPrefix(home)).toBe(`${home}/.local`)
    expect(personalBin(home)).toBe(`${home}/.local/bin`)
    for (const platform of ['linux', 'darwin'] as const) {
      const e = runEnv({ ...o, platform, boxPython: platform === 'linux' ? BOX_PYTHON_BIN : null })
      expect(e.npm_config_prefix).toBe(`${home}/.local`)
      expect(e.UV_TOOL_BIN_DIR).toBe(`${home}/.local/bin`)
      expect(e.UV_TOOL_DIR).toBe(`${home}/.local/share/uv/tools`)
      // no hard links from uv's cache (a second name is never opened to the run account again: QA 2026-12-07)
      expect(e.UV_LINK_MODE).toBe('copy')
      const dirs = e.PATH!.split(':')
      // the git wrapper first; node, Python, uv and the system's folders before the person's programs, which come last, once
      expect(dirs[0]).toBe(`${BASE}/devenv/bin`)
      expect(dirs.at(-1)).toBe(`${home}/.local/bin`)
      expect(dirs.filter((d) => d === `${home}/.local/bin`).length).toBe(1)
      for (const d of [`${BASE}/devenv/bin`, '/opt/trina/node/bin', '/opt/trina/uv', '/usr/bin', '/bin', platform === 'linux' ? BOX_PYTHON_BIN : '/opt/trina/python3/bin']) {
        expect(dirs.indexOf(d)).toBeGreaterThanOrEqual(0)
        expect(dirs.indexOf(d)).toBeLessThan(dirs.length - 1)
      }
      // pip --user stays off: the user site would put the person's packages before the box's libraries
      expect(e.PYTHONNOUSERSITE).toBe('1')
    }
    // a project chat's run: its own home's bin (QA TC-4939), never the person's other home
    const p = runEnv({ ...o, projectFolder: 'projects/falcon' })
    expect(p.PATH!.split(':').at(-1)).toBe(`${projectHome(BASE, 'alice', 'projects/falcon')}/.local/bin`)
    expect(p.npm_config_prefix).toBe(`${projectHome(BASE, 'alice', 'projects/falcon')}/.local`)
  })
  test('the box\'s libraries (docs/decisions/20261121-box-python-libs.md): the Python venv first on PATH, NODE_PATH', () => {
    const o = { base: BASE, userId: 'alice', teamRoot: TEAM, work: null, platform: 'linux' as const }
    const e = runEnv({ ...o, boxPython: BOX_PYTHON_BIN, nodeLibs: BOX_NODE_LIBS })
    // the git wrapper and node first, then the box's Python (python3 there); the user site stays off (planted .pth files)
    expect(e.PATH).toBe(`${BASE}/devenv/bin:/opt/trina/node/bin:${BOX_PYTHON_BIN}:/opt/trina/uv:/usr/local/bin:/usr/bin:/bin:${BASE}/devenv/home/alice/.local/bin`)
    expect(e.PYTHONNOUSERSITE).toBe('1')
    // and pip install --user has nowhere to write (PEP 668 does not stop it in a venv)
    expect(e.PYTHONUSERBASE).toBe('/dev/null/python-user')
    expect(e.NODE_PATH).toBe(BOX_NODE_LIBS)
    // a server without them (an older install, --minimal): the system's python3 and no NODE_PATH
    const none = runEnv({ ...o, boxPython: null, nodeLibs: null })
    expect(none.PATH).toBe(`${BASE}/devenv/bin:/opt/trina/node/bin:/opt/trina/uv:/usr/local/bin:/usr/bin:/bin:${BASE}/devenv/home/alice/.local/bin`)
    expect(none.NODE_PATH).toBeUndefined()
    // the paths are what the list and install-srt.sh make, and readable in a run (SYSTEM_READ_PATHS has /opt/trina)
    const list = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts/system/packages.json'), 'utf8'))
    expect(BOX_PYTHON_BIN).toBe('/opt/trina/python/python-pptx/current/bin')
    expect(list.python['python-pptx'].systemSite).toBe(true)
    expect(list.groups.docrun.python).toEqual(['python-pptx'])
    expect(SYSTEM_READ_PATHS).toContain('/opt/trina')
    const srt = fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/install-srt.sh'), 'utf8')
    expect(srt).toContain('for PY in $(pk_pythons $PKG_GROUPS); do')
    expect(srt).toContain('ln -sfn "$NL_KEY" "$OPT/node-libs/current"')
    expect(fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/install-srt-mac.sh'), 'utf8')).toContain('ln -sfn "$NL_KEY" "$OPT/node-libs/current"')
    // the node libraries' lock pins what the tool text names, from npm's registry only
    const lock = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/node-libs.package-lock.json'), 'utf8'))
    for (const n of BOX_NODE_LIB_NAMES) expect(lock.packages[`node_modules/${n}`]?.integrity).toMatch(/^sha512-/)
    for (const [k, v] of Object.entries(lock.packages as Record<string, { resolved?: string }>)) if (k) expect(v.resolved).toStartWith('https://registry.npmjs.org/')
    // the tool text names every library, in one line
    for (const n of [...BOX_PYTHON_LIBS, ...BOX_NODE_LIB_NAMES]) expect(boxLibsText('linux')).toContain(n)
    for (const n of BOX_NODE_LIB_NAMES) expect(boxLibsText('darwin')).toContain(n)
    expect(boxLibsText('darwin')).not.toContain('pandas') // a Mac team server's Python has none of them yet
    expect(boxLibsText('darwin')).not.toContain('so pip install') // Trina's python3 there is read-only too: a venv
    for (const t of [boxLibsText('linux'), boxLibsText('darwin')]) expect(t).toContain('python3 -m venv .venv')
    // documents mode (an office Mac's kit, or Linux's box Python): the libraries it has, and nothing to install (audit G)
    for (const n of [...BOX_PYTHON_LIBS, ...BOX_NODE_LIB_NAMES]) for (const p of ['darwin', 'linux'] as const) expect(documentsLibsText(p, true)).toContain(n)
    for (const p of ['darwin', 'linux'] as const) expect(documentsLibsText(p, true)).not.toContain('no extra libraries')
    expect(documentsLibsText('darwin', false)).not.toContain('pandas')
    for (const t of [documentsLibsText('darwin', true), documentsLibsText('linux', false)]) expect(t).toContain('Nothing else can be installed here (no network)')
    expect(srtShellDescription(false)).toContain(boxLibsText())
    expect(sharedShellDescription(false)).toContain(boxLibsText())
  })
})

describe('the argv of a run', () => {
  test('an older install (no run template): systemd-run makes a scope with the limits; srt gets the command as one argument', () => {
    const runId = newRunId()
    expect(runId).toMatch(RUN_ID_RE)
    const a = scopeArgv({ runId, id: 'mycel', limits: { cpus: 1.5, memoryMiB: 1536, pids: 512, runtimeMaxSec: 150 }, exitFile: '/x.exit', settingsFile: '/s.json', command: 'npm test; rm -rf /' })
    expect(a.slice(0, 4)).toEqual(['/usr/bin/systemd-run', '--scope', '--quiet', '--no-ask-password'])
    expect(a).toContain(`--unit=trina-dev-${runId}.scope`)
    expect(unitName(runId, false)).toBe(`trina-dev-${runId}.scope`)
    expect(unitName(runId, false)).toMatch(UNIT_RE)
    expect(a).toContain('--slice=mycel-devenv.slice')
    for (const p of ['MemoryMax=1536M', 'MemorySwapMax=0', 'CPUQuota=150%', 'TasksMax=512', 'OOMPolicy=kill', 'RuntimeMaxSec=150']) expect(a).toContain(p)
    expect(a.some((x) => x.startsWith('MemoryHigh'))).toBe(false)
    expect(a.slice(a.indexOf('--') + 1)).toEqual([SRT_PATHS.runWrap, '/x.exit', '--', SRT_PATHS.node, SRT_PATHS.cli, '--settings', '/s.json', '-c', 'npm test; rm -rf /'])
    const f = scopeArgv({ runId, id: 'mycel', limits: { cpus: 1, memoryMiB: 512, pids: 64, runtimeMaxSec: 60 }, exitFile: '/x.exit', settingsFile: '/s.json', command: 'true', full: true })
    expect(f).toContain(SRT_PATHS.cliFull)
    expect(f).not.toContain(SRT_PATHS.cli)
  })
  test('a run unit: an instance of the template; its limits for set-property; its name gives back the run id', () => {
    const runId = newRunId()
    expect(unitName(runId, true)).toBe(`trina-dev@${runId}.service`)
    for (const u of [unitName(runId, true), unitName(runId, false)]) { expect(u).toMatch(UNIT_RE); expect(runIdOfUnit(u)).toBe(runId) }
    expect(unitName(runId, true)).toMatch(TEMPLATE_UNIT_RE)
    for (const u of ['trina-dev@x.service', `trina-dev@${runId}.scope`, `trina-dev-${runId}.service`, `trina-dev@${runId.toUpperCase()}.service`, `other@${runId}.service`, `trina-dev@${runId}.service.d`]) {
      expect(UNIT_RE.test(u)).toBe(false)
      expect(runIdOfUnit(u)).toBe('')
    }
    expect(unitLimits({ cpus: 1.5, memoryMiB: 1536, pids: 512, runtimeMaxSec: 150 })).toEqual(['MemoryMax=1536M', 'MemorySwapMax=0', 'CPUQuota=150%', 'TasksMax=512'])
    expect(srtArgv({ settingsFile: '/s.json', command: 'npm test; rm -rf /' })).toEqual([SRT_PATHS.node, SRT_PATHS.cli, '--settings', '/s.json', '-c', 'npm test; rm -rf /'])
    expect(srtArgv({ settingsFile: '/s.json', command: 'x', full: true })[1]).toBe(SRT_PATHS.cliFull)
  })
  test('the arguments file of a run unit: NUL-separated, checked names, no NUL in a field', () => {
    const t = unitArgs({ cwd: '/w', stdoutFile: '/o', stderrFile: '/e', exitFile: '/x.exit', env: { HOME: '/h', A_B: 'a b\nc' }, argv: ['/usr/bin/node', 'cli.js', '-c', 'echo "$HOME"; rm -rf /'] })
    expect(t.endsWith('\0')).toBe(true)
    expect(t.slice(0, -1).split('\0')).toEqual(['trina-run-1', '/w', '/o', '/e', '/x.exit', '2', 'HOME=/h', 'A_B=a b\nc', '/usr/bin/node', 'cli.js', '-c', 'echo "$HOME"; rm -rf /'])
    const ok = { cwd: '/w', stdoutFile: '/o', stderrFile: '/e', exitFile: '/x', env: {}, argv: ['/bin/true'] }
    expect(() => unitArgs({ ...ok, env: { 'A=B': 'x' } })).toThrow()
    expect(() => unitArgs({ ...ok, env: { '1A': 'x' } })).toThrow()
    expect(() => unitArgs({ ...ok, env: { A: 'x\0y' } })).toThrow()
    expect(() => unitArgs({ ...ok, argv: ['true'] })).toThrow()
    expect(() => unitArgs({ ...ok, argv: [] })).toThrow()
    expect(() => unitArgs({ ...ok, cwd: '/w\0/x' })).toThrow()
  })
  // the rendered rule, run with a stand-in of polkit's JavaScript API (not a text match)
  const ruleFor = (user: string) => {
    const src = fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/devenv.rules.in'), 'utf8').replaceAll('@SRV_USER@', user)
    const rules: ((a: unknown, s: unknown) => unknown)[] = []
    const polkit = { Result: { YES: 'yes', NO: 'no' }, addRule: (f: (a: unknown, s: unknown) => unknown) => rules.push(f), log: () => {} }
    new Function('polkit', src)(polkit)
    expect(rules.length).toBe(1)
    return (o: { id?: string; user?: string; unit?: string; verb?: string }) =>
      rules[0]!({ id: o.id ?? 'org.freedesktop.systemd1.manage-units', lookup: (k: string) => (k === 'unit' ? o.unit : k === 'verb' ? o.verb : undefined) }, { user: o.user ?? user }) === 'yes'
  }
  test('the polkit rule: only start, stop, reset-failed and set-property of trina-dev@<16>.service, only for the server account', () => {
    const allow = ruleFor('mycel')
    const id = newRunId()
    for (const verb of ['start', 'stop', 'reset-failed', 'set-property']) expect(allow({ unit: `trina-dev@${id}.service`, verb })).toBe(true)
    // systemd 255 sends no unit and no verb for StartTransientUnit: never allowed
    expect(allow({})).toBe(false)
    expect(allow({ verb: 'start' })).toBe(false)
    for (const verb of ['restart', 'reload', 'kill', 'enable', 'try-restart', 'reload-or-restart', 'freeze', 'clean', '']) expect(allow({ unit: `trina-dev@${id}.service`, verb })).toBe(false)
    for (const unit of [`trina-dev-${id}.scope`, `trina-dev-${id}.service`, 'trina-dev@x.service', `trina-dev@${id.toUpperCase()}.service`, `trina-dev@${id}x.service`, `xtrina-dev@${id}.service`,
      `trina-dev@${id}.service.d`, `getty@${id}.service`, 'ssh.service', 'mycel-server.service', 'mycel-devenv.slice', `trina-dev@${id}.socket`]) expect(allow({ unit, verb: 'start' })).toBe(false)
    expect(allow({ unit: `trina-dev@${id}.service`, verb: 'start', user: 'bob' })).toBe(false)
    expect(allow({ unit: `trina-dev@${id}.service`, verb: 'start', id: 'org.freedesktop.systemd1.manage-unit-files' })).toBe(false)
    expect(allow({ unit: `trina-dev@${id}.service`, verb: 'start', id: 'org.freedesktop.login1.power-off' })).toBe(false)
    // the rule's pattern is the runner's
    const re = /\/(\^trina-dev@[^/]+)\//.exec(fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/devenv.rules.in'), 'utf8'))
    expect(new RegExp(re![1]!).source).toBe(TEMPLATE_UNIT_RE.source)
  })
  test('every program a run unit runs is outside what the run template hides (QA 2026-12-06: the helper in <base>/root, exit 126)', () => {
    const tpl = fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/devenv-run.service.in'), 'utf8').replaceAll('@BASE@', '/var/lib/mycel').replaceAll('@ID@', 'mycel')
    // the class: run-wrap, node, srt, the connector bridge and the helper that previews and connectors run as a unit
    expect(UNIT_PROGRAMS()).toContain(SRT_PATHS.unitHelper)
    expect(unitPathProblems(tpl, UNIT_PROGRAMS())).toEqual([])
    // the server's own copy (MYCEL_SANDBOX_HELPER, server.service.in) is hidden from a run: the check sees it
    expect(templateHiddenPaths(tpl)).toContain('/var/lib/mycel/root')
    expect(unitPathProblems(tpl, ['/var/lib/mycel/root/mycel-sandbox'])).toEqual([expect.stringContaining('inside /var/lib/mycel/root')])
    expect(unitPathProblems('NoExecPaths=/opt/x\n', ['/opt/x/y', '/opt/xy'])).toHaveLength(1)
    const srv = fs.readFileSync(path.join(REPO, 'scripts/linux/systemd/server.service.in'), 'utf8')
    const helper = /MYCEL_SANDBOX_HELPER=(\S+)/.exec(srv)![1]!.replaceAll('@BASE@', '/var/lib/mycel')
    expect(unitPathProblems(tpl, [helper])).toHaveLength(1)
    // install-srt.sh puts root's helper where the runner starts it in a unit, root-owned and 755; mycel-ctl update runs
    // install-srt.sh again when the helper changes (devenv_test.go "only a new helper")
    const inst = fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/install-srt.sh'), 'utf8')
    expect(inst).toContain('bash "$HERE/put-unit-helper.sh" "$BASE/root/mycel-sandbox" "$OPT/devenv/mycel-sandbox"')
    expect(`/opt/trina/devenv/mycel-sandbox`).toBe(SRT_PATHS.unitHelper)
    // the runner starts the unit helper, never the server's copy, in a run unit
    const sys = fs.readFileSync(path.join(REPO, 'server/src/devenv/srt/system.ts'), 'utf8')
    expect(sys.match(/helperUnit\(\[([^,]+),/g)).toEqual(['helperUnit([SRT_PATHS.unitHelper,', 'helperUnit([SRT_PATHS.unitHelper,'])
  })
  test('install-srt.sh places the run units\' helper: a fresh install, an update with a new helper, the same one, none (put-unit-helper.sh, run for real)', () => {
    const put = path.join(REPO, 'scripts/dev-env/srt/put-unit-helper.sh')
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-helper-'))
    try {
      const src = path.join(d, 'root-mycel-sandbox'), dest = path.join(d, 'devenv', 'mycel-sandbox')
      fs.mkdirSync(path.dirname(dest))
      const run = () => { const r = Bun.spawnSync(['bash', put, src, dest]); return { code: r.exitCode, said: r.stdout.toString().trim() } }
      // no helper in root/ yet: nothing placed, said so
      expect(run()).toEqual({ code: 3, said: 'missing' })
      expect(fs.existsSync(dest)).toBe(false)
      // a fresh install
      fs.writeFileSync(src, '#!/bin/sh\necho v1\n', { mode: 0o700 })
      expect(run()).toEqual({ code: 0, said: 'placed' })
      expect(fs.readFileSync(dest, 'utf8')).toBe(fs.readFileSync(src, 'utf8'))
      expect(fs.statSync(dest).mode & 0o777).toBe(0o755)
      // the same helper again (install-srt.sh runs at every update): untouched
      const ino = fs.statSync(dest).ino
      expect(run()).toEqual({ code: 0, said: 'same' })
      expect(fs.statSync(dest).ino).toBe(ino)
      // an update brings a new helper while a forwarder runs the old one: renamed over it, the old file stays whole
      const old = fs.openSync(dest, 'r')
      fs.writeFileSync(src, '#!/bin/sh\necho v2\n')
      expect(run()).toEqual({ code: 0, said: 'updated' })
      expect(fs.readFileSync(dest, 'utf8')).toContain('v2')
      expect(fs.statSync(dest).ino).not.toBe(ino)
      expect(fs.statSync(dest).mode & 0o777).toBe(0o755)
      const buf = Buffer.alloc(64); const n = fs.readSync(old, buf, 0, 64, 0); fs.closeSync(old)
      expect(buf.subarray(0, n).toString()).toContain('v1')
      // no temporary file left behind
      expect(fs.readdirSync(path.dirname(dest))).toEqual(['mycel-sandbox'])
      // the same bytes with another mode (a copy made by hand): put right, by rename
      fs.chmodSync(dest, 0o644)
      expect(run()).toEqual({ code: 0, said: 'fixed' })
      expect(fs.statSync(dest).mode & 0o777).toBe(0o755)
      expect(run()).toEqual({ code: 0, said: 'same' })
      // a link where the helper goes: replaced by a plain file, never followed
      const elsewhere = path.join(d, 'elsewhere')
      fs.copyFileSync(src, elsewhere); fs.rmSync(dest); fs.symlinkSync(elsewhere, dest)
      expect(run().said).toBe('updated')
      expect(fs.lstatSync(dest).isSymbolicLink()).toBe(false)
      // it cannot write there (a read-only or full disk): a failure of its own, never "missing"
      fs.chmodSync(path.dirname(dest), 0o555)
      try {
        fs.writeFileSync(src, '#!/bin/sh\necho v3\n')
        const r = run()
        if (process.getuid?.() !== 0) { expect(r.code).not.toBe(0); expect(r.code).not.toBe(3); expect(r.said).not.toContain('missing') }
      } finally { fs.chmodSync(path.dirname(dest), 0o755) }
    } finally { fs.rmSync(d, { recursive: true, force: true }) }
    // install-srt.sh runs it with root's helper and the unit helper's path, before the image-mode exit (a fresh install,
    // the image and every update that runs install-srt.sh: mycel-ctl update does when root/mycel-sandbox changes,
    // devenv_test.go "only a new helper")
    const inst = fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/install-srt.sh'), 'utf8')
    const call = inst.indexOf('bash "$HERE/put-unit-helper.sh" "$BASE/root/mycel-sandbox" "$OPT/devenv/mycel-sandbox"')
    expect(call).toBeGreaterThan(0)
    expect(call).toBeLessThan(inst.indexOf('say "image mode done'))
    // only exit 3 is "no helper"; every other failure stops install-srt.sh with its reason
    const handling = inst.slice(call, inst.indexOf('say "image mode done'))
    expect(handling).toContain('|| HELPER_RC=$?')
    expect(handling).not.toContain('|| true')
    expect(handling).toContain('3:missing)')
    expect(handling).toMatch(/\*\) die "could not put the run units' helper/)
    expect('/opt/trina/devenv/mycel-sandbox').toBe(SRT_PATHS.unitHelper)
  })
  test('every file install-srt.sh needs is in the server kit and in the team image\'s stage', () => {
    const inst = fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/install-srt.sh'), 'utf8')
    const need = [...inst.matchAll(/"\$HERE\/([A-Za-z0-9_.-]+)"/g)].map((m) => m[1]!)
    expect(need).toContain('stdio-bridge.mjs')
    expect(need).toContain('put-unit-helper.sh')
    const ami = /SRT_FILES=\(([^)]*)\)/.exec(fs.readFileSync(path.join(REPO, 'scripts/image/build-ami.sh'), 'utf8'))![1]!.trim().split(/\s+/)
    for (const f of new Set(need)) {
      expect([f, fs.existsSync(path.join(REPO, 'scripts/dev-env/srt', f))]).toEqual([f, true])
      expect([f, (LINUX_DEV_ENV_SRT_FILES as readonly string[]).includes(f)]).toEqual([f, true])
      expect([f, ami.includes(f)]).toEqual([f, true])
    }
  })
  test('the run template: the run account and slice fixed by root, and the server unit\'s sandbox lines', () => {
    const tpl = fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/devenv-run.service.in'), 'utf8')
    const srv = fs.readFileSync(path.join(REPO, 'scripts/linux/systemd/server.service.in'), 'utf8')
    const keys = (t: string) => {
      const m = new Map<string, string>()
      let sect = ''
      for (const l of t.split('\n')) {
        if (/^\[.*\]$/.test(l)) { sect = l; continue }
        if (sect !== '[Service]' || l.startsWith('#') || !l.includes('=') || /^\s/.test(l)) continue
        m.set(l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1))
      }
      return m
    }
    const t = keys(tpl), sv = keys(srv)
    // a run is the dev environment's run account, never the server account (docs/decisions/20261202-devenv-run-account.md)
    for (const [k, v] of Object.entries({ Type: 'exec', User: '@RUN@', Group: '@RUN@', Slice: '@ID@-devenv.slice', OOMPolicy: 'kill', MemorySwapMax: '0', KillMode: 'control-group', RuntimeMaxSec: String(8 * 3600 + 600), UMask: '0007', TimeoutStartSec: '120', TimeoutStopSec: '60' })) expect([k, t.get(k)]).toEqual([k, v])
    expect(t.get('ExecStart')).toBe('-/opt/trina/devenv/run-wrap --unit @BASE@/devenv/run %i @SRV_UID@')
    expect(t.get('ExecStart')!.split(' ')[0]!.slice(1)).toBe(SRT_PATHS.runWrap)
    // root's passes before and after the run (mycel-ctl devenv-acl): every line, not only the last of a key
    const all = (k: string) => tpl.split('\n').filter((l) => l.startsWith(k + '=')).map((l) => l.slice(k.length + 1))
    const ids = '--base @BASE@ --run-uid @RUN_UID@ --server-uid @SRV_UID@ --server-gid @SRV_GID@'
    expect(all('ExecStartPre')).toEqual([`-+@BASE@/root/mycel-ctl devenv-acl run %i ${ids} --limit 60s`])
    expect(all('ExecStopPost')).toEqual(['+/usr/bin/rm -rf /run/systemd/system.control/trina-dev@%i.service.d /etc/systemd/system.control/trina-dev@%i.service.d',
      `-+@BASE@/root/mycel-ctl devenv-acl done %i ${ids} --limit 40s`])
    expect(tpl).toContain('# install=@ID@')
    expect(tpl).toContain('# run-uid=@RUN_UID@')
    // a second layer: the server's own folders and team/.system are not in a run's mount namespace at all
    expect([t.get('ProtectProc'), t.get('PrivateIPC')]).toEqual(['invisible', 'yes'])
    for (const p of ['-@BASE@/agent', '-@BASE@/config', '-@BASE@/data', '-@BASE@/secrets', '-@BASE@/setup', '-@BASE@/team/.system']) expect(t.get('InaccessiblePaths')!.split(' ')).toContain(p)
    // no environment or extra rights of the server's own
    for (const k of ['Environment', 'EnvironmentFile', 'Delegate']) expect(t.has(k)).toBe(false)
    // every other line of the server unit's [Service] is its sandbox: the template has the same value
    const notSandbox = new Set(['Type', 'User', 'Group', 'ExecStart', 'Environment', 'EnvironmentFile', 'Restart', 'RestartSec', 'KillMode', 'TimeoutStopSec', 'Slice', 'Delegate', 'OOMPolicy', 'TasksMax', 'LimitNOFILE', 'MemoryMax', 'MemorySwapMax'])
    // the lines the run account changes on purpose: its umask (the server reads what a run makes) and what it may write
    for (const [k, v] of sv) {
      if (notSandbox.has(k) || k === 'UMask') continue
      if (k === 'ReadWritePaths') {
        // fewer than the server's: the team folder and the dev environment's folders only (docs/decisions/
        // 20261202-box-shell-dedicated-user.md); every other folder the server writes is not there in a run
        const tp = t.get(k)!.split(' ').map((p) => p.replace(/^-/, ''))
        expect(tp.sort()).toEqual(['@BASE@/devenv', '@BASE@/team'])
        const closed = t.get('InaccessiblePaths')!.split(' ').map((p) => p.replace(/^-/, ''))
        for (const p of v.split(' ').filter((p) => !['@BASE@/team', '@BASE@/app', '@BASE@/run/tools'].includes(p))) expect(closed).toContain(p)
        continue
      }
      expect([k, t.get(k)]).toEqual([k, v])
    }
    expect(sv.get('UMask')).toBe('0027')
    expect(t.get('ReadWritePaths')!.split(' ').sort()).toEqual(['-@BASE@/devenv', '-@BASE@/team'])
    for (const p of sv.get('ReadWritePaths')!.split(' ')) if (!p.endsWith('/team')) expect(t.get('ReadWritePaths')).not.toContain(p)
  })
  test('the install writes the template and checks a run before the server drop-in; the kits carry the template', () => {
    const sh = fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/install-srt.sh'), 'utf8')
    expect(sh).toContain('"debian 13"|"ubuntu 24.04") ;;')
    expect(sh).toContain('TEMPLATE=/etc/systemd/system/trina-dev@.service')
    expect(sh.indexOf('systemctl start --wait --no-ask-password "$PU"')).toBeGreaterThan(0)
    expect(sh.indexOf('systemctl start --wait --no-ask-password "$PU"')).toBeLessThan(sh.indexOf('put_changed "$T" 644 "$DROPIN"'))
    expect(sh).toContain(`printf '%s\\0' trina-run-1 / /dev/null /dev/null "$PEXIT" 0 /bin/true`)
    // the exit file of the probes in their own folder of devenv/rt: the run account cannot write devenv/run
    expect(sh).toContain('PEXIT=$BASE/devenv/rt/$PROBE/exit')
    // the run account: made here, a trial run with the new template before the switch, the template back on a failure
    expect(sh).toContain('RUN_USER=axrun')
    expect(sh.indexOf('systemctl start --wait "trina-dev-trial@$PID16.service"')).toBeGreaterThan(0)
    expect(sh.indexOf('systemctl start --wait "trina-dev-trial@$PID16.service"')).toBeLessThan(sh.indexOf('TEMPLATE_CHANGED=0; put_changed "$T" 644 "$TEMPLATE"'))
    expect(sh.indexOf('devenv-acl setup')).toBeLessThan(sh.indexOf('systemctl start --wait "trina-dev-trial@$PID16.service"'))
    // the trial's folder is the run account's: root reads its files without following a link (review of #951)
    expect(sh).toContain('TRIAL=$(nofollow_read "$TD/out")')
    expect(sh).toContain('EXIT_CODE=$(nofollow_read "$TD/exit")')
    expect(sh).not.toMatch(/\$\(cat "\$TD\//)
    expect(sh).toContain('[ "$(nofollow_read "$PEXIT")" = 0 ]')
    // root's passes tell live runs by their cgroup v2 path: no switch without the unified hierarchy
    expect(sh).toContain('[ "$(stat -fc %T /sys/fs/cgroup 2>/dev/null)" != cgroup2fs ]; then RUN_MODE=server')
    // any reason found before the switch keeps runs that are the run account already as they are
    expect(sh).toContain('if [ "$RUN_MODE" = server ] && grep -qsx "User=$RUN_USER" "$TEMPLATE"; then')
    expect(sh).not.toMatch(/cat "\$PEXIT"/)
    // runs that are the run account already never go back to the server account on a failed trial or walk (an escaped
    // run could spoil either: review of 7fada7cd MEDIUM E)
    const trial = sh.slice(sh.indexOf('TRIAL_WHY='), sh.indexOf('TRIAL_WHY=') + 800)
    expect(trial).toContain('if grep -qsx "User=$RUN_USER" "$TEMPLATE"; then')
    expect(trial.indexOf('runs stay $RUN_USER')).toBeLessThan(trial.indexOf('RUN_MODE=server'))
    // no switch: the run account's entries and the setup mark go, so a retry walks the team folder again
    const fallback = sh.slice(sh.indexOf('if [ "$RUN_MODE" != run ] && [ -n "${RUN_UID:-}" ]'))
    expect(fallback.slice(0, 600)).toContain('devenv-acl giveback-all')
    expect(fallback.slice(0, 600)).toContain('rm -f "$BASE/root/devenv-acl.json"')
    expect(sh).toContain('switch_back()')
    // no shell walk over the team folder as root (review finding 1): only mycel-ctl's no-follow walk
    expect(sh).not.toMatch(/setfacl|chown -R[^\n]*team|find "\$BASE\/team/)
    expect(fs.readFileSync(path.join(REPO, 'scripts/build-bundle.ts'), 'utf8')).toContain("'devenv-run.service.in'")
    expect(fs.readFileSync(path.join(REPO, 'scripts/image/build-ami.sh'), 'utf8')).toContain(' devenv-run.service.in ')
    const un = fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/uninstall-srt.sh'), 'utf8')
    expect(un).toContain("'trina-dev@*.service' 'trina-dev-*.scope'")
    expect(un).toContain('grep -qsx "# install=$ID" "$TEMPLATE"')
    // T2 2026-12-03: the server (firewall apply, restart) only while its unit is installed; an uninstall runs this with
    // the units gone, gives the server account, and deletes the firewall table only after it (apply loaded it again)
    const act = un.slice(un.indexOf('if [ "$SERVER_UNIT" = 1 ]; then'))
    expect(act.indexOf('firewall apply')).toBeGreaterThan(0)
    expect(act.indexOf('systemctl restart')).toBeLessThan(act.indexOf('\nfi\n'))
    expect(un.match(/firewall apply|systemctl restart/g)?.length).toBe(2)
    const inst = fs.readFileSync(path.join(REPO, 'scripts/install-linux.sh'), 'utf8')
    const uninst = inst.slice(inst.indexOf('if [ "$CMD" = uninstall ]; then'))
    expect(uninst).toContain('UARGS=(--id "$ID"); if [ "$PURGE" = 1 ]; then UARGS+=(--purge); else UARGS+=(--server-user "$SRV_USER"); fi')
    expect(un).toContain('[[ "$SRV_USER" =~ ^[a-z][a-z0-9-]{1,30}$ ]]')
    expect(un).toContain('if [ "$PURGE" = 0 ] && grep -qsx')
    expect(uninst.indexOf('nft delete table')).toBeGreaterThan(uninst.indexOf('bash "$U" "${UARGS[@]}"'))
  })
  // run-wrap --unit needs bash 4.4 or later (mapfile -d); macOS has 3.2
  const bash44 = (() => { const r = Bun.spawnSync(['bash', '-c', 'mapfile -d "" -t A < /dev/null && echo ok']); return r.stdout.toString().trim() === 'ok' })()
  test.skipIf(!bash44)('run-wrap --unit: reads the arguments file, runs the program with only its environment, writes the exit code', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-'))
    const id = newRunId()
    const out = path.join(d, 'out'), exit = path.join(d, 'x.exit')
    fs.writeFileSync(out, '')
    fs.writeFileSync(path.join(d, `${id}.args`), unitArgs({ cwd: d, stdoutFile: out, stderrFile: out, exitFile: exit, env: { HOME: '/h', X: 'a b\nc' }, argv: ['/bin/sh', '-c', 'pwd; env | sort; echo err >&2; exit 7'] }), { mode: 0o600 })
    const wrap = path.join(REPO, 'scripts/dev-env/srt/run-wrap')
    const r = Bun.spawnSync(['bash', wrap, '--unit', d, id], { env: { PATH: '/usr/bin:/bin', SECRET: 'no' } })
    expect(r.exitCode).toBe(7)
    expect(fs.readFileSync(exit, 'utf8')).toBe('7\n')
    const o = fs.readFileSync(out, 'utf8')
    expect(o).toContain(fs.realpathSync(d))
    expect(o).toContain('HOME=/h\n')
    expect(o).toContain('X=a b\nc\n')
    expect(o).toContain('err\n')
    expect(o).not.toContain('SECRET')
    expect(fs.existsSync(path.join(d, `${id}.args`))).toBe(false)
    // a bad run id, a missing file or a link is refused before anything runs
    for (const a of [['--unit', d, '../x'], ['--unit', d, 'abc'], ['--unit', d, newRunId()]]) expect(Bun.spawnSync(['bash', wrap, ...a]).exitCode).toBe(2)
    const id2 = newRunId()
    fs.writeFileSync(path.join(d, 'real.args'), unitArgs({ cwd: d, stdoutFile: out, stderrFile: out, exitFile: exit, env: {}, argv: ['/bin/true'] }))
    fs.symlinkSync(path.join(d, 'real.args'), path.join(d, `${id2}.args`))
    expect(Bun.spawnSync(['bash', wrap, '--unit', d, id2]).exitCode).toBe(2)
    // an output file that is a link is refused
    const id3 = newRunId()
    fs.symlinkSync('/etc/hostname', path.join(d, 'lnk'))
    fs.writeFileSync(path.join(d, `${id3}.args`), unitArgs({ cwd: d, stdoutFile: path.join(d, 'lnk'), stderrFile: out, exitFile: exit, env: {}, argv: ['/bin/true'] }), { mode: 0o600 })
    expect(Bun.spawnSync(['bash', wrap, '--unit', d, id3]).exitCode).toBe(2)
    // a run of the run account: the arguments file must be the given (server) uid's, and stays for the server to remove
    const me = String(process.getuid!())
    const id4 = newRunId()
    fs.writeFileSync(path.join(d, `${id4}.args`), unitArgs({ cwd: d, stdoutFile: out, stderrFile: out, exitFile: exit, env: {}, argv: ['/bin/sh', '-c', 'exit 3'] }), { mode: 0o600 })
    expect(Bun.spawnSync(['bash', wrap, '--unit', d, id4, me]).exitCode).toBe(3)
    expect(fs.existsSync(path.join(d, `${id4}.args`))).toBe(true)
    // another uid than the file's, or not a number: refused before anything runs
    for (const o of [String(Number(me) + 1), 'root', '1;id']) expect(Bun.spawnSync(['bash', wrap, '--unit', d, id4, o]).exitCode).toBe(2)
    fs.rmSync(d, { recursive: true, force: true })
  })
  test('the install pins the same srt version, and hides the same server files outside the base', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/package.json'), 'utf8'))
    expect(pkg.dependencies['@anthropic-ai/sandbox-runtime']).toBe(SRT_VERSION)
    const lock = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/package-lock.json'), 'utf8'))
    expect(lock.packages['node_modules/@anthropic-ai/sandbox-runtime'].version).toBe(SRT_VERSION)
    for (const [k, v] of Object.entries(lock.packages as Record<string, { integrity?: string }>)) if (k) expect(v.integrity).toMatch(/^sha512-/)
    const sh = fs.readFileSync(path.join(REPO, 'scripts/dev-env/srt/install-srt.sh'), 'utf8')
    // the version comes from the one list of packages (tests/unit/system-packages.test.ts checks the rest)
    expect(JSON.parse(fs.readFileSync(path.join(REPO, 'scripts/system/packages.json'), 'utf8')).artifacts.srt.version).toBe(SRT_VERSION)
    expect(sh).toContain('SRT_VERSION=$(pk_art srt any version)')
    const files = /SERVER_FILES_OUTSIDE_BASE="([^"]*)"/.exec(sh)![1]!.split(' ').map((f) => f.replace('$ID', 'mycel'))
    expect(files).toEqual(serverFilesOutsideBase('mycel'))
    expect(sh).toContain('ReadWritePaths=-$BASE/devenv')
    expect(sh).toContain('ExecStartPre=+/usr/bin/install -d -o $SRV_USER -g $SRV_USER -m 700 $BASE/devenv')
    expect(sh).toContain('MYCEL_DEV_ENV_RUNNER=srt')
  })
  test('the exit file: a number from 0 to 255, else none', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'exit-'))
    for (const [t, want] of [['0\n', 0], ['137\n', 137], ['255', 255], ['', null], ['256', null], ['-1', null], ['abc', null], ['1 2', null]] as const) {
      fs.writeFileSync(path.join(d, 'e'), t)
      expect(readExit(path.join(d, 'e'))).toBe(want)
    }
    expect(readExit(path.join(d, 'none'))).toBeNull()
  })
})

describe('the plan file (root/dev-env.json)', () => {
  const ok = '{"format":1,"plan":"team","maxRunning":1,"cpus":1,"memoryMiB":2560,"pids":512,"diskGiB":4}'
  test('a good file; network empty means offline', () => {
    expect(parsePlan(ok)).toMatchObject({ plan: 'team', maxRunning: 1, memoryMiB: 2560, network: '' })
  })
  test('the cases that are refused', () => {
    for (const bad of [
      '{"format":2,"plan":"team","maxRunning":1,"cpus":1,"memoryMiB":2560,"pids":512,"diskGiB":4}',
      '{"format":1,"plan":"","maxRunning":1,"cpus":1,"memoryMiB":2560,"pids":512,"diskGiB":4}',
      '{"format":1,"plan":"team","maxRunning":0,"cpus":1,"memoryMiB":2560,"pids":512,"diskGiB":4}',
      '{"format":1,"plan":"team","maxRunning":1,"cpus":8,"memoryMiB":2560,"pids":512,"diskGiB":4}',
      '{"format":1,"plan":"team","maxRunning":1,"cpus":1,"memoryMiB":2560,"pids":512,"diskGiB":4,"network":"host"}',
      '{"format":1,"plan":"team","maxRunning":1,"cpus":1,"memoryMiB":2560,"pids":512,"diskGiB":4,"gpu":1}',
      '{"format":1,"plan":"team","maxRunning":1,"cpus":1,"memoryMiB":2560,"pids":512}',
      'not json', '[]',
    ]) expect(() => parsePlan(bad)).toThrow()
  })
  test('a run gets the project\'s wish, cut to the plan; the plan\'s offline wins', () => {
    const plan = parsePlan('{"format":1,"plan":"starter","maxRunning":1,"cpus":1.5,"memoryMiB":1536,"pids":512,"diskGiB":4,"network":"open"}')
    expect(effectiveLimits({ ...DEV_ENV_DEFAULT_LIMITS, cpus: 4, memoryMiB: 8192, pids: 4096 }, 'open', plan)).toEqual({ cpus: 1.5, memoryMiB: 1536, pids: 512, network: 'open', maxRunning: 1 })
    expect(effectiveLimits(DEV_ENV_DEFAULT_LIMITS, 'open', { ...plan, network: '' }).network).toBe('offline')
    expect(effectiveLimits(DEV_ENV_DEFAULT_LIMITS, 'open', null)).toMatchObject({ cpus: 1, memoryMiB: 2560, network: 'open', maxRunning: 2 })
    expect(sliceValues(plan)).toEqual({ MemoryMax: '1536M', CPUQuota: '150%', TasksMax: 2048 })
  })
})

describe('the srt attack image builds from what it copies (tests/linux/Dockerfile.srt)', () => {
  test('every file the two suites load is in a folder the image copies', () => {
    // the image copies shared/, server/src, server/migrations, server/assets, resources/ and tests/lib: a new import of
    // anything else breaks the CI step "Dev environment on srt, attack suite" (it did once: skills/guard from access.ts)
    const docker = fs.readFileSync(path.join(REPO, 'tests/linux/Dockerfile.srt'), 'utf8')
    const copied = ['shared', 'server/src', 'server/migrations', 'server/assets', 'resources', 'tests/lib']
    for (const d of copied) expect(docker).toContain(`COPY ${d} /opt/mycel/${d}`)
    // and the suites' own files, sweep-as.ts too (the hook sweep as the server account, srt-attack.ts), and the run
    // account's probes (srt-axrun.ts, with mycel-ctl built in the image's first stage)
    // and the connector lines as the server account (srt-connector-as.ts, with mycel-sandbox for port-forward --pid)
    expect(docker).toContain('COPY tests/linux/srt-attack.ts tests/linux/srt-subagent.ts tests/linux/srt-work-write.ts tests/linux/sweep-as.ts tests/linux/srt-axrun.ts tests/linux/srt-connector-as.ts /opt/mycel/tests/linux/')
    expect(docker).toContain('COPY --from=ctl /out/mycel-ctl /opt/mycel-ctl/mycel-ctl')
    expect(docker).toContain('COPY --from=ctl /out/mycel-sandbox /opt/mycel-ctl/mycel-sandbox')
    expect(docker).toContain('COPY scripts/dev-env/srt/stdio-bridge.mjs /opt/trina/devenv/stdio-bridge.mjs')
    // and the package files the image copies one by one (bun install)
    const files = ['package.json', 'server/package.json', 'tests/package.json']
    for (const f of files) expect(docker).toMatch(new RegExp(`COPY (\\S+ )*${f.replace('.', '\\.')}( |$)`, 'm'))
    const inCopy = (rel: string) => files.includes(rel) || copied.some((d) => rel === d || rel.startsWith(d + '/'))
    const resolve = (rel: string) => [rel, `${rel}.ts`, `${rel}.tsx`, `${rel}/index.ts`].find((f) => { try { return fs.statSync(path.join(REPO, f)).isFile() } catch { return false } })
    const seen = new Set<string>()
    const visit = (rel: string) => {
      if (seen.has(rel)) return
      seen.add(rel)
      const text = fs.readFileSync(path.join(REPO, rel), 'utf8')
      for (const m of text.matchAll(/(?:^(?:import|export)[^'"\n]*from\s+|\bimport\(\s*)['"]([^'"]+)['"]/gm)) {
        const spec = m[1]!
        if (!spec.startsWith('.')) continue
        const file = resolve(path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec)))
        expect([rel, spec, !!file && inCopy(file)]).toEqual([rel, spec, true])
        if (file && /\.tsx?$/.test(file)) visit(file)
      }
    }
    for (const f of ['tests/linux/srt-attack.ts', 'tests/linux/srt-subagent.ts', 'tests/linux/srt-axrun.ts', 'tests/linux/srt-connector-as.ts']) visit(f)
    expect([...seen]).toContain('server/src/devenv/srt/access.ts')
    expect([...seen]).toContain('server/src/devenv/tool.ts')
  })
})

describe('srt\'s write denies in a shared cwd (placeholders.ts)', () => {
  test('the absent names exist while a run in the cwd lives; the empty ones go when the last run ends', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'srt-ph-'))
    fs.writeFileSync(path.join(d, '.bashrc'), 'mine\n')
    fs.mkdirSync(path.join(d, '.vscode'))
    const a = holdPlaceholders(d)
    for (const f of SRT_DENY_FILES) expect(fs.existsSync(path.join(d, f))).toBe(true)
    for (const f of SRT_DENY_DIRS) expect(fs.statSync(path.join(d, f)).isDirectory()).toBe(true)
    const b = holdPlaceholders(d)
    a(); a()
    // run b still lives: srt in b keeps its denies only while the mount points stay
    expect(fs.existsSync(path.join(d, '.mcp.json'))).toBe(true)
    fs.writeFileSync(path.join(d, '.gitconfig'), 'a person wrote this\n')
    b()
    expect(fs.readdirSync(d).sort()).toEqual(['.bashrc', '.gitconfig', '.vscode'])
    expect(fs.readFileSync(path.join(d, '.bashrc'), 'utf8')).toBe('mine\n')
    expect(_held().size).toBe(0)
    fs.rmSync(d, { recursive: true, force: true })
  })
  test('never through a link: a .claude link to a server folder gets no folders made in it', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'srt-ph-'))
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'srt-ph-out-'))
    fs.symlinkSync(outside, path.join(d, '.claude'))
    const rel = holdPlaceholders(d)
    expect(fs.readdirSync(outside)).toEqual([])
    rel()
    expect(fs.lstatSync(path.join(d, '.claude')).isSymbolicLink()).toBe(true)
    fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true })
  })
})

describe('the host names of this server', () => {
  test('from the public origins and the relay, with no env setting; loopback is not a team host', () => {
    const config = { publicOrigins: ['https://Acme.trina.app', 'http://127.0.0.1:3000'], relay: { url: 'wss://relay.trina.app/connect', teamName: 'acme' } }
    expect(teamHosts({ config } as never, {})).toEqual(['acme.trina.app', 'relay.trina.app'])
    expect(teamHosts({ config: { publicOrigins: [], relay: { url: null, teamName: null } } } as never, { MYCEL_DEV_ENV_DENY_HOSTS: 'a.example, b.example' })).toEqual(['a.example', 'b.example'])
    expect(extraDomainProblem('*.trina.app', teamHosts({ config } as never, {}))).toContain('this Trina server')
  })
  test('the cgroup path follows systemd\'s slice nesting, also for an id with a dash', () => {
    expect(slicePath('mycel-devenv.slice')).toBe('mycel.slice/mycel-devenv.slice')
    expect(slicePath('trina-ax-devenv.slice')).toBe('trina.slice/trina-ax.slice/trina-ax-devenv.slice')
    expect(cgroupDir('mycel', 'abc', false)).toBe('/sys/fs/cgroup/mycel.slice/mycel-devenv.slice/trina-dev-abc.scope')
    expect(cgroupDir('mycel', 'abc', true)).toBe('/sys/fs/cgroup/mycel.slice/mycel-devenv.slice/trina-dev@abc.service')
  })
})

describe('the team\'s extra domains', () => {
  test('host names with two labels, or *. and one', () => {
    for (const d of ['api.example.net', '*.example.net', 'cdn.jsdelivr.net']) expect(extraDomainProblem(d)).toBeNull()
  })
  test('refused: IP addresses, *, public suffixes, uppercase, one label, this server', () => {
    expect(extraDomainProblem('1.2.3.4')).toContain('IP')
    expect(extraDomainProblem('*')).not.toBeNull()
    expect(extraDomainProblem('*.com')).toContain('public suffix')
    expect(extraDomainProblem('*.co.kr')).toContain('public suffix')
    expect(extraDomainProblem('Example.com')).toContain('lowercase')
    expect(extraDomainProblem('localhost')).not.toBeNull()
    expect(extraDomainProblem('a.*.example.com')).not.toBeNull()
    expect(extraDomainProblem('trina.app', ['team1.trina.app'])).toContain('this Trina server')
    expect(extraDomainProblem('team1.trina.app', ['team1.trina.app'])).toContain('this Trina server')
  })
})

// ---------------- the runner against a fake system ----------------

interface FakeRun { spec: SpawnSpec; settings: Record<string, unknown>; settingsMode: number; state: 'active' | 'gone' | 'failed'; result: string; resolve: (v: { code: number | null; signal: string | null }) => void; oom: number }
const runs = new Map<string, FakeRun>()
const stops: string[] = []
let selfTestProblem = ''
let cpu = 0
/** what the fake run of "during" does while it runs (another person saves a file, for example) */
let during: (() => void) | null = null
/** commands: "echo X", "exit N", "write <rel> <text>", "sleep" (runs until stopped or ended), "oom" (the kernel kills it) */
const fake: SrtSystem = {
  spawn(spec) {
    const settings = JSON.parse(fs.readFileSync(spec.settingsFile, 'utf8'))
    const settingsMode = fs.statSync(spec.settingsFile).mode & 0o777
    let resolve!: FakeRun['resolve']
    const exited = new Promise<{ code: number | null; signal: string | null }>((r) => { resolve = r })
    const r: FakeRun = { spec, settings, settingsMode, state: 'active', result: '', resolve, oom: 0 }
    runs.set(spec.runId, r)
    const c = spec.command.split('\n').pop()!
    const end = (code: number) => { fs.writeFileSync(spec.exitFile, `${code}\n`); r.state = 'gone'; resolve({ code, signal: null }) }
    queueMicrotask(() => {
      if (c === 'sleep') return
      if (c === 'oom') { r.oom = 1; r.state = 'failed'; r.result = 'oom-kill'; resolve({ code: null, signal: 'SIGKILL' }); return }
      let m = /^echo (.*)$/.exec(c)
      if (m) { fs.appendFileSync(spec.stdoutFile, m[1] + '\n'); return end(0) }
      m = /^exit (\d+)$/.exec(c)
      if (m) return end(Number(m[1]))
      if (c === 'during') { during?.(); return end(0) }
      if (c === 'blocked') { fs.appendFileSync(spec.stderrFile, 'curl: (56) CONNECT tunnel failed, response 403\n'); return end(56) }
      // "refused <host>...": srt refused these hosts (on no list) and full.mjs wrote its deny record, then the script
      // went on and exited 0; "refused-killed <host>...": the run was killed (no count line)
      m = /^refused(-killed)? (.+)$/.exec(c)
      if (m) {
        const hosts = [...new Set(m[2]!.split(' '))], rec = spec.env[DENY_RECORD_ENV]
        if (rec) fs.writeFileSync(rec, hosts.map((x) => `${x}\n`).join('') + (m[1] ? '' : `#count ${hosts.length}\n`))
        fs.appendFileSync(spec.stderrFile, 'HTTP 403 blocked-by-allowlist\n')
        return end(0)
      }
      m = /^write (\S+) (.*)$/.exec(c)
      if (m) { fs.writeFileSync(path.join(spec.cwd, m[1]!), m[2]!); return end(0) }
      fs.appendFileSync(spec.stderrFile, `unknown: ${c}\n`); end(127)
    })
    return { pid: 999_999, exited }
  },
  async stop(runId) { stops.push(runId); const r = runs.get(runId); if (r && r.state === 'active') { r.state = 'gone'; r.resolve({ code: null, signal: 'SIGTERM' }) } },
  async unit(runId): Promise<UnitInfo> { const r = runs.get(runId); return !r || r.state === 'gone' ? { state: '', result: '', memoryBytes: null } : { state: r.state, result: r.result, memoryBytes: 50 << 20 } },
  async units() { return [...runs.entries()].filter(([, r]) => r.state !== 'gone').map(([id]) => unitName(id)) },
  async forget(runId) { const r = runs.get(runId); if (r) r.state = 'gone' },
  oomKills(runId) { return runs.get(runId)?.oom ?? null },
  cpuUsec() { return cpu },
  procs() { return [] },
  async selfTest() { return selfTestProblem },
}
/** the fake run of a job or dev server ends with this code (the exit file run-wrap writes) */
const finish = (runId: string, code: number, log = '') => {
  const r = runs.get(runId)!
  if (log) fs.appendFileSync(r.spec.stdoutFile, log)
  fs.writeFileSync(r.spec.exitFile, `${code}\n`); r.state = 'gone'; r.resolve({ code, signal: null })
}

let h: Harness
let devBase = ''
let falconId = '', chatFalcon = '', chatPlain = '', chatPlain2 = '', chatErin = '', chatBob = ''
const FALCON = 'projects/falcon'
const STARTER: DevEnvPlan = { format: 1, plan: 'starter', maxRunning: 1, cpus: 1.5, memoryMiB: 1536, pids: 512, diskGiB: 4, network: 'open' }
const publish: { user: string; frame: { type: string; data: { code?: string; message?: string; link?: string } } }[] = []

type ProjectArg = { id: string; folderPath: string; name: string } | null
const falcon = (): ProjectArg => ({ id: falconId, folderPath: FALCON, name: 'Falcon' })
const shell = (userId: string, project: ProjectArg, chatId: string, signal = new AbortController().signal, confirm: Parameters<typeof boxShellTool>[0]['confirm'] = async () => null) =>
  boxShellTool({ ctx: h.ctx, project, userId, turnId: 'turn-1', chatId, signal, confirm, redact: (s) => s.replaceAll('hunter2', '[hidden]') })
const alice = (o: { project?: ProjectArg; chat?: string } = {}) => shell('alice', o.project === undefined ? falcon() : o.project, o.chat ?? chatFalcon)
const out = (r: { content: { type: string; text?: string }[] }) => r.content.map((c) => c.text ?? '').join('\n')
const rows = () => h.ctx.db.query('SELECT * FROM dev_env_runs ORDER BY started_at, id').all() as Record<string, unknown>[]
const runIdOfRow = (r: Record<string, unknown>) => String(r.unit).slice('trina-dev-'.length, -'.scope'.length)
type Settings = { filesystem: { denyRead: string[]; allowRead: string[]; allowWrite: string[]; denyWrite: string[] }; network: { allowedDomains: string[] } }
const lastSettings = () => [...runs.values()].at(-1)!.settings as unknown as Settings
const turnOnTeam = (patch: Partial<ReturnType<typeof teamSetting>> = {}) =>
  saveTeamSetting(h.ctx.db, { ...teamSetting(h.ctx.db), enabled: true, scope: { mode: 'writers', groupIds: [], userIds: [] }, network: 'open', limits: DEV_ENV_DEFAULT_LIMITS, extraDomains: [], consent: newConsent({ id: 'carol', name: 'Carol Park' }), ...patch })

beforeAll(async () => {
  process.env.MYCEL_DEV_ENV = '1'
  process.env.MYCEL_TEST_SECRET_FOR_SRT = 'CANARY-ENV'
  h = await startHarness({ name: 'dev-env-srt' })
  // a team from before "AI command internet: all sites" became the new-team default (migration 481 saves it off):
  // these tests start with the lists only
  setSettingForFull(h.ctx.db, FULL_DEFAULT_SETTING, false)
  devBase = fs.mkdtempSync(path.join(os.tmpdir(), 'srt-base-'))
  setSrtSystem(fake, { base: devBase, id: 'mycel', plan: STARTER })
  falconId = (await oldProject(h, 'alice', { name: 'Falcon', folderPath: FALCON, instructions: '' })).id
  chatFalcon = (await h.api('alice').call(API.createChat, { body: { projectId: falconId } })).id
  chatPlain = (await h.api('alice').call(API.createChat, { body: {} })).id
  chatPlain2 = (await h.api('alice').call(API.createChat, { body: {} })).id
  chatErin = (await h.api('erin').call(API.createChat, { body: {} })).id
  chatBob = (await h.api('bob').call(API.createChat, { body: { projectId: falconId } })).id
  turnOnTeam()
  const real = h.ctx.services.realtime.publish.bind(h.ctx.services.realtime)
  h.ctx.services.realtime.publish = ((user: string, frame: never) => { publish.push({ user, frame }); return real(user, frame) }) as typeof h.ctx.services.realtime.publish
})
afterAll(async () => {
  setSrtSystem(null)
  for (const k of ['MYCEL_DEV_ENV', 'MYCEL_TEST_SECRET_FOR_SRT']) delete process.env[k]
  await h.close()
  fs.rmSync(devBase, { recursive: true, force: true })
})
beforeEach(() => {
  _resetUpdateWait()
  for (const r of runs.values()) if (r.state === 'active') { r.state = 'gone'; r.resolve({ code: null, signal: 'SIGKILL' }) }
  runs.clear(); stops.length = 0; publish.length = 0; selfTestProblem = ''; cpu = 0
  _active().clear()
  setSrtSystem(fake, { base: devBase, id: 'mycel', plan: STARTER })
  for (const t of ['dev_env_runs', 'dev_env_notices']) h.ctx.db.query(`DELETE FROM ${t}`).run()
  h.ctx.db.query("DELETE FROM audit_log WHERE action LIKE 'dev_env.%'").run()
  turnOnTeam()
})

describe('the team setting', () => {
  test('the srt warning; a consent to the warning of the removed box runner (1) does not count; off for everyone when off', () => {
    expect(newConsent({ id: 'carol', name: 'Carol Park' }).warningVersion).toBe(DEV_ENV_SRT_WARNING_VERSION)
    const s = teamSetting(h.ctx.db)
    expect(teamInForce(s)).toBe(true)
    expect(teamInForce({ ...s, consent: { ...s.consent!, warningVersion: 1 } })).toBe(false)
    expect(mayUseDevEnv(h.ctx.db, h.ctx.files, 'alice')).toBe(true)
    turnOnTeam({ enabled: false })
    expect(mayUseDevEnv(h.ctx.db, h.ctx.files, 'alice')).toBe(false)
    turnOnTeam({ scope: { mode: 'selected', groupIds: ['finance'], userIds: [] } })
    expect(mayUseDevEnv(h.ctx.db, h.ctx.files, 'alice')).toBe(false)
    expect(mayUseDevEnv(h.ctx.db, h.ctx.files, 'bob')).toBe(true)
  })
  test('admins turn it on with the warning; there is no project setting', async () => {
    turnOnTeam({ enabled: false, consent: null })
    await expect(h.api('carol').call(API.updateDevEnvTeam, { body: { enabled: true } })).rejects.toThrow()
    await expect(h.api('alice').call(API.updateDevEnvTeam, { body: { enabled: true, acceptWarning: 2 } })).rejects.toThrow()
    const r = await h.api('carol').call(API.updateDevEnvTeam, { body: { enabled: true, acceptWarning: DEV_ENV_SRT_WARNING_VERSION } })
    expect(r.setting).toMatchObject({ enabled: true, consent: { warningVersion: DEV_ENV_SRT_WARNING_VERSION } })
    const put = await h.req('carol', `/api/projects/${falconId}/dev-env`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true, scope: { mode: 'writers', groupIds: [], userIds: [] } }) })
    expect(put.status).toBe(404)
    const page = await h.api('alice').call(API.devEnv, { params: { id: falconId } })
    expect(page).toMatchObject({ mayUse: true, setting: { enabled: true } })
    expect(page).not.toHaveProperty('box')
  })
  test('availability says why srt cannot run', async () => {
    selfTestProblem = 'cannot start a scope (polkit rule or slice missing)'
    setSrtSystem(fake, { base: devBase, id: 'mycel', plan: STARTER })
    const r = await h.api('alice').call(API.devEnv, { params: { id: falconId } })
    expect(r.availability).toMatchObject({ available: false, reason: 'platform' })
    // the reason names server paths: an admin sees it, a member does not (QA TC-4924 review)
    expect(r.availability.detail).toBeUndefined()
    const admin = await h.api('carol').call(API.devEnvTeam, {})
    expect(admin.availability!.detail).toContain('polkit')
  })
  test('off, with documents mode off on the server: the tool says so and runs nothing', async () => {
    turnOnTeam({ enabled: false })
    process.env.MYCEL_DOCUMENTS_MODE = '0'
    try {
      const r = await alice().call({ command: 'echo x' })
      expect(r.isError).toBe(true)
      expect(out(r)).toContain('off for you')
      expect(runs.size).toBe(0)
    } finally { delete process.env.MYCEL_DOCUMENTS_MODE }
  })
  // docs/decisions/20261124-documents-mode.md: the dev environment off, commands still build documents
  // an admin's explicit choice is respected (security review of #508): documents mode only where the team never chose
  const offerRow = () => {
    h.ctx.db.query('DELETE FROM settings WHERE key = ?').run(TEAM_SETTING_KEY)
    h.ctx.db.query('INSERT INTO settings (key, value) VALUES (?, ?)').run(TEAM_SETTING_KEY, '{"enabled":false}')
  }
  test('documents mode: on where the team never chose, off where an admin saved off or left the person out', async () => {
    offerRow()
    expect(commandMode(h.ctx.db, h.ctx.files, 'alice')).toBe('documents')
    turnOnTeam({ enabled: false })
    expect(commandMode(h.ctx.db, h.ctx.files, 'alice')).toBeNull()
    const r = await alice().call({ command: 'echo x' })
    expect(r.isError).toBe(true)
    expect(out(r)).toContain('off for you')
    turnOnTeam({ scope: { mode: 'selected', groupIds: [], userIds: ['bob'] } })
    expect(commandMode(h.ctx.db, h.ctx.files, 'bob')).toBe('full')
    expect(commandMode(h.ctx.db, h.ctx.files, 'alice')).toBeNull()
  })
  test('never chosen: documents mode runs in the chat\'s work folder, offline, with no team folder; no job, dev server or site', async () => {
    offerRow()
    expect(commandMode(h.ctx.db, h.ctx.files, 'alice')).toBe('documents')
    const before = runs.size
    // what is installed, said in the tool text (audit G: the office Mac's AI said its libraries were missing)
    const docs = boxShellTool({ ctx: h.ctx, project: null, userId: 'alice', turnId: 't-docs', chatId: chatFalcon, signal: new AbortController().signal, redact: (s) => s, documents: true } as Parameters<typeof boxShellTool>[0]).description
    expect(docs).toContain(documentsLibsText())
    expect(docs).toContain('Nothing else can be installed here (no network)')
    // a project chat too: never the project folder
    const r = await alice().call({ command: 'echo built' })
    expect(r.isError).toBeFalsy()
    expect(runs.size).toBe(before + 1)
    const s = lastSettings()
    expect(s.network.allowedDomains).toEqual([])
    const team = h.team
    expect(s.filesystem.allowRead.filter((d) => d === team || d.startsWith(team + '/'))).toEqual([])
    expect(s.filesystem.allowWrite.filter((d) => d === team || d.startsWith(team + '/'))).toEqual([])
    expect(s.filesystem.denyRead).toContain(team)
    const run = [...runs.values()].at(-1)!
    expect(run.spec.cwd.startsWith(team)).toBe(false)
    for (const extra of [{ job: true }, { background: true }, { request_sites: ['example.com'] }]) {
      const x = await alice().call({ command: 'echo x', ...extra })
      expect(x.isError).toBe(true)
      expect(out(x)).toContain('documents mode')
    }
    expect(runs.size).toBe(before + 1)
  })
})

describe('macOS: the person\'s own folder in a run (Mac mini, 2026-11-12)', () => {
  test('an admin\'s run writes her own folder (users/ is not hidden as a whole), other people\'s folders stay hidden, and Files lists what the run wrote', async () => {
    setSrtSystem(fake, { base: devBase, id: 'mycel', plan: STARTER, platform: 'darwin' })
    try {
      turnOnTeam()
      const chat = (await h.api('carol').call(API.createChat, { body: {} })).id
      for (const u of ['alice', 'bob', 'carol']) fs.mkdirSync(path.join(h.team, 'users', u), { recursive: true })
      const r = await shell('carol', null, chat).call({ command: 'echo ok' })
      expect(out(r)).toContain('Exit code 0.')
      const s = lastSettings()
      const users = path.join(h.team, 'users')
      // srt's Seatbelt profile writes a deny inside an allowed folder after the allows: users/ as a whole would hide her own
      expect(s.filesystem.denyRead).not.toContain(users)
      expect(s.filesystem.denyRead).not.toContain(path.join(users, 'carol'))
      expect(s.filesystem.denyRead).toEqual(expect.arrayContaining([path.join(users, 'alice'), path.join(users, 'bob')]))
      expect(s.filesystem.allowWrite).toContain(path.join(users, 'carol'))
      // nothing else in the team folder is writable in a chat with no project: not another person's folder, not shared
      for (const w of s.filesystem.allowWrite) if (w.startsWith(h.team + '/')) expect(w).toBe(path.join(users, 'carol'))
      // what the run writes there (as a dev account) is a team file of hers
      fs.writeFileSync(path.join(users, 'carol', 'chart.png'), 'png')
      const tree = componentC(h.ctx).files.tree('carol', 'users/carol', undefined)
      expect(JSON.stringify(tree)).toContain('chart.png')
    } finally {
      setSrtSystem(fake, { base: devBase, id: 'mycel', plan: STARTER })
      turnOnTeam()
    }
  })
})

describe('a command follows the person, not the project', () => {
  test('a project chat: starts in the project folder; reads only what everyone who sees the project may read (QA TC-095)', async () => {
    const r = await alice().call({ command: 'echo hello' })
    expect(r.isError).toBeUndefined()
    expect(out(r)).toContain('Exit code 0.')
    expect(out(r)).toContain('hello')
    const run = [...runs.values()][0]!
    expect(run.spec.cwd).toBe(fs.realpathSync(path.join(h.team, FALCON)))
    expect(run.spec.limits).toEqual({ cpus: 1, memoryMiB: 1536, pids: 512, runtimeMaxSec: 150 })
    expect(run.settingsMode).toBe(0o600)
    const s = lastSettings()
    const t = (r: string) => path.join(h.team, r)
    // Q0 (b): only the project folder is writable. Falcon is seen by bob (finance) and the admins too, so a folder they
    // may not read (groups/marketing, her own users/alice) is hidden in the run: nothing of it can be copied into falcon
    // a home of her own for this project folder (QA TC-4939, config.ts projectHome)
    // ...and the chat's own work folder, $TRINA_WORK, for downloads and scratch (docs/decisions/20261121-ai-scratch-files.md)
    expect(s.filesystem.allowWrite).toEqual([t(FALCON), projectHome(devBase, 'alice', FALCON), chatWork(devBase, chatFalcon)])
    expect(s.filesystem.allowRead).toEqual(expect.arrayContaining([t('skills'), t('shared')]))
    for (const p of [...s.filesystem.allowRead, ...s.filesystem.allowWrite]) for (const no of ['groups/marketing', 'users/alice']) expect(p.startsWith(t(no))).toBe(false)
    expect(s.filesystem.denyRead).toEqual(expect.arrayContaining([devBase, h.team, t('users'), t('.system')]))
    // the project's skills folder is made as a mount point for the run (read-only there) and goes again after it
    // ...and the command's deny record (srt-full.mjs), hidden from the run: neither readable nor writable there
    const record = denyRecordFile(personLogs(devBase, 'alice'), run.spec.runId)
    expect(s.filesystem.denyWrite).toEqual([t('projects/falcon/public'), t('projects/falcon/skills'), record])
    expect(s.filesystem.denyRead).toContain(record)
    expect(run.spec.env[DENY_RECORD_ENV]).toBe(record)
    // through full.mjs on every system (systemd unit, scope, direct): it keeps the record and takes the variable out
    expect(run.spec.record).toBe(true)
    expect(srtArgv({ settingsFile: '/s.json', command: 'x', record: true })[1]).toBe(SRT_PATHS.cliFull)
    expect(srtArgv({ settingsFile: '/s.json', command: 'x' })[1]).toBe(SRT_PATHS.cli)
    expect(fs.existsSync(t('projects/falcon/skills'))).toBe(false)
    expect(fs.existsSync(t('users/alice/skills'))).toBe(false)
    for (const p of [...s.filesystem.allowRead, ...s.filesystem.allowWrite]) for (const no of ['groups/finance', 'projects/atlas', 'users/bob']) expect(p.startsWith(t(no))).toBe(false)
    // the output goes to the person's logs, and the files are gone after the run
    expect(run.spec.stdoutFile.startsWith(personLogs(devBase, 'alice') + '/')).toBe(true)
    for (const f of [run.spec.settingsFile, run.spec.stdoutFile, run.spec.exitFile]) expect(fs.existsSync(f)).toBe(false)
    const audit = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'dev_env.command' AND target = ?").get(falconId) as { detail: string }
    expect(JSON.parse(audit.detail)).toMatchObject({ runner: 'srt', folder: 'project', chatId: chatFalcon, result: { code: 0, signal: '' } })
  })
  test('a connected folder\'s source on the server is hidden in the run, the host too (QA TC-306)', async () => {
    h.ctx.db.query("INSERT INTO connected_folders (id, name, source, created_by) VALUES ('cf-nas', 'nas', '/mnt/nas-test/share', 'carol')").run()
    try {
      const r = await alice().call({ command: 'echo hello' })
      expect(out(r)).toContain('Exit code 0.')
      const s = lastSettings()
      expect(s.filesystem.denyRead).toEqual(expect.arrayContaining(['/', '/mnt', '/srv', '/opt', '/etc/systemd']))
      // under /mnt: hidden already, not named (srt would look at the mount when the run starts)
      expect(s.filesystem.denyRead).not.toContain('/mnt/nas-test/share')
      expect(s.filesystem.allowRead).toEqual(expect.arrayContaining(['/usr', '/etc', '/opt/trina']))
    } finally { h.ctx.db.query("DELETE FROM connected_folders WHERE id = 'cf-nas'").run() }
  })
  test('a chat with no project: starts in the chat\'s work folder, which is writable; the person\'s folders are there too', async () => {
    const r = await alice({ project: null, chat: chatPlain }).call({ command: 'write out.txt done' })
    expect(out(r)).toContain('Exit code 0.')
    const run = [...runs.values()][0]!
    const work = chatWork(devBase, chatPlain)
    expect(run.spec.cwd).toBe(fs.realpathSync(work))
    expect(fs.readFileSync(path.join(work, 'out.txt'), 'utf8')).toBe('done')
    expect(run.spec.env.TRINA_WORK).toBe(work)
    expect(lastSettings().filesystem.allowWrite).toEqual([path.join(h.team, 'users/alice'), personHome(devBase, 'alice'), work])
    expect(lastSettings().filesystem.allowRead).toEqual(expect.arrayContaining([path.join(h.team, 'shared'), path.join(h.team, FALCON)]))
    // nothing is recorded as a team file change: the work folder is not a team folder
    expect(out(r)).not.toContain('Files changed')
    const audit = h.ctx.db.query("SELECT target, detail FROM audit_log WHERE action = 'dev_env.command'").get() as { target: string | null; detail: string }
    expect(audit.target).toBeNull()
    expect(JSON.parse(audit.detail)).toMatchObject({ folder: 'work', chatId: chatPlain })
    // another chat has its own work folder
    await alice({ project: null, chat: chatPlain2 }).call({ command: 'echo x' })
    expect([...runs.values()].at(-1)!.spec.cwd).toBe(fs.realpathSync(chatWork(devBase, chatPlain2)))
  })
  test('read-only where the person reads only: bob in the falcon chat', async () => {
    await shell('bob', falcon(), chatBob).call({ command: 'echo x' })
    const s = lastSettings()
    expect([...runs.values()][0]!.spec.cwd).toBe(fs.realpathSync(path.join(h.team, FALCON)))
    expect(s.filesystem.allowRead).toContain(path.join(h.team, FALCON))
    expect(s.filesystem.allowWrite).not.toContain(path.join(h.team, FALCON))
    // groups/finance is writable for bob, but alice sees falcon and may not read groups/finance: hidden in this run
    expect(s.filesystem.allowWrite).not.toContain(path.join(h.team, 'groups/finance'))
    expect(s.filesystem.allowRead).not.toContain(path.join(h.team, 'groups/finance'))
    expect([...runs.values()][0]!.spec.env.HOME).toBe(projectHome(devBase, 'bob', FALCON))
  })
  test('a project folder the person cannot open: the run starts in the chat\'s work folder and the folder stays hidden', async () => {
    await shell('erin', falcon(), chatErin).call({ command: 'echo x' })
    expect([...runs.values()][0]!.spec.cwd).toBe(fs.realpathSync(chatWork(devBase, chatErin)))
    const s = lastSettings()
    expect([...s.filesystem.allowRead, ...s.filesystem.allowWrite].some((p) => p.startsWith(path.join(h.team, FALCON) + '/') && !p.endsWith('/public'))).toBe(false)
    expect(s.filesystem.allowRead).toContain(path.join(h.team, 'projects/falcon/public'))
  })
  test('the rules are read again for every command', async () => {
    // a chat with no project keeps the person's whole read access, so a group she leaves goes from the next command
    const alice = () => shell('alice', null, chatPlain)
    await alice().call({ command: 'echo 1' })
    expect(lastSettings().filesystem.allowRead).toContain(path.join(h.team, 'groups/marketing'))
    h.ctx.db.query("DELETE FROM group_members WHERE group_id = 'marketing' AND user_id = 'alice'").run()
    try {
      await alice().call({ command: 'echo 2' })
      const s = lastSettings()
      expect([...s.filesystem.allowRead, ...s.filesystem.allowWrite]).not.toContain(path.join(h.team, 'groups/marketing'))
    } finally { h.ctx.db.query("INSERT INTO group_members VALUES ('marketing','alice')").run() }
  })
  test('the environment is the listed keys only: nothing from the server\'s environment', async () => {
    await alice().call({ command: 'echo x' })
    const env = [...runs.values()][0]!.spec.env
    // the listed keys, and the deny record's file for full.mjs (which takes it out before the command starts)
    expect(env).toEqual({ ...runEnv({ base: devBase, userId: 'alice', teamRoot: h.team, work: chatWork(devBase, chatFalcon), platform: 'linux', projectFolder: FALCON }), [DENY_RECORD_ENV]: denyRecordFile(personLogs(devBase, 'alice'), [...runs.values()][0]!.spec.runId) })
    expect(JSON.stringify(env)).not.toContain('CANARY-ENV')
    expect(Object.keys(env).some((k) => k.startsWith('MYCEL'))).toBe(false)
  })
  test('a cwd in the project; changed files come back', async () => {
    fs.mkdirSync(path.join(h.team, FALCON, 'src'), { recursive: true })
    const r = await alice().call({ command: 'write a.txt hi', cwd: 'src' })
    expect(out(r)).toContain('created')
    expect(out(r)).toContain('src/a.txt')
  })
  test('a login command after changes by others: the person sees them and decides', async () => {
    // a first command: the changes after it are by others
    await alice().call({ command: 'echo baseline' })
    fileEvent(h.ctx.db, { turnId: null, userId: 'carol', path: `${FALCON}/package.json`, action: 'update', size: 10 })
    const asked: string[][] = []
    const before = runs.size
    const r = await shell('alice', falcon(), chatFalcon, undefined, async (_q, _o, details) => { asked.push(details); return 'no' }).call({ command: 'git push origin main' })
    expect(asked[0]).toContain(`Carol Park: update ${FALCON}/package.json`)
    expect(r.isError).toBe(true)
    expect(out(r)).toContain('did not allow')
    expect(runs.size).toBe(before)
  })
  test('a Files save during a command is kept as a conflict copy', async () => {
    const target = path.join(h.team, FALCON, 'notes.md')
    fs.writeFileSync(target, 'base')
    await alice().call({ command: 'echo baseline' })
    during = () => {
      // carol saves from the file screen while the command runs; then the command overwrites it
      fs.writeFileSync(target, 'carol edit')
      fileEvent(h.ctx.db, { turnId: null, userId: 'carol', path: `${FALCON}/notes.md`, action: 'update', size: 10 })
      fs.writeFileSync(target, 'run result')
    }
    try {
      expect(out(await alice().call({ command: 'during' }))).toContain('their version is kept as')
    } finally { during = null }
    const copies = fs.readdirSync(path.join(h.team, FALCON)).filter((n) => n.startsWith('notes (') && n.includes('Carol Park'))
    expect(copies.length).toBe(1)
    expect(fs.readFileSync(path.join(h.team, FALCON, copies[0]!), 'utf8')).toBe('carol edit')
    expect(fs.readFileSync(target, 'utf8')).toBe('run result')
    for (const n of [...copies, 'notes.md']) fs.rmSync(path.join(h.team, FALCON, n), { force: true })
  })
  test('a cwd through a link out of the folder is refused before the run (A10)', async () => {
    const link = path.join(h.team, FALCON, 'out')
    fs.rmSync(link, { force: true })
    fs.symlinkSync(devBase, link)
    try {
      const r = await alice().call({ command: 'echo x', cwd: 'out' })
      expect(r.isError).toBe(true)
      expect(out(r)).toContain('cwd must be a folder inside')
      expect(runs.size).toBe(0)
    } finally { fs.rmSync(link, { force: true }) }
  })
  test('a failing command; the time limit; out of memory; a stop of the turn', async () => {
    expect(out(await alice().call({ command: 'exit 3' }))).toContain('Exit code 3.')
    expect(out(await alice().call({ command: 'sleep', timeout_sec: 1 }))).toContain('Stopped: the time limit (1 s) was reached.')
    expect(out(await alice().call({ command: 'oom' }))).toContain('ran out of memory')
    const ac = new AbortController()
    const p = shell('alice', falcon(), chatFalcon, ac.signal).call({ command: 'sleep' })
    await Bun.sleep(50)
    ac.abort()
    expect(out(await p)).toContain('Stopped.')
  })
  test('one command at a time per folder; past maxRunning on the server a command waits in the queue (queue.ts)', async () => {
    const a = alice().call({ command: 'sleep', timeout_sec: 1 })
    const b = alice().call({ command: 'echo second', timeout_sec: 5 })
    await Bun.sleep(100)
    expect(runs.size).toBe(1) // b waits for a slot (Starter: maxRunning 1, for the whole team)
    const d = shell('bob', null, chatBob).call({ command: 'echo third' })
    await Bun.sleep(100)
    expect(runs.size).toBe(1)
    expect(out(await a)).toContain('Stopped: the time limit')
    // bob has had no slot yet: he goes before alice's second command (turn-taking with one slot)
    expect(out(await d)).toContain('third')
    expect(out(await b)).toContain('second')
    expect(runs.size).toBe(3)
  })
})

describe('the storage rule before each command', () => {
  afterAll(() => configureStorageGuard({ root: h.team, enforce: () => false }))
  const GiB = 1 << 30
  const lastCommand = () => JSON.parse((h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'dev_env.command' ORDER BY id DESC LIMIT 1").get() as { detail: string }).detail)
  test('near a full disk the command does not run, and the text says how to free space', async () => {
    // 100 GiB disk, 1 GiB free: under the reserve of 2 GiB
    configureStorageGuard({ root: h.team, enforce: () => true, statfs: () => ({ bsize: 4096, blocks: (100 * GiB) / 4096, bfree: GiB / 4096, bavail: GiB / 4096 }) })
    const r = await alice().call({ command: 'echo hi' })
    expect(r.isError).toBe(true)
    expect(out(r)).toContain("the team's storage is full")
    expect(out(r)).toContain('empty the trash or delete files')
    expect(runs.size).toBe(0)
    expect(lastCommand()).toMatchObject({ result: { error: 'storage_full' } })
  })
  test('with room the command runs', async () => {
    configureStorageGuard({ root: h.team, enforce: () => true, statfs: () => ({ bsize: 4096, blocks: (100 * GiB) / 4096, bfree: (50 * GiB) / 4096, bavail: (50 * GiB) / 4096 }) })
    const r = await alice().call({ command: 'echo hi' })
    expect(r.isError).toBeUndefined()
    expect(runs.size).toBe(1)
  })
  test('where the rule is not enforced the command runs while the simple floor has room', async () => {
    // #1284: without the plan's rule the simple floor (2 GiB or 5% free, system/storage.ts simpleFloorBytes) still applies
    configureStorageGuard({ root: h.team, enforce: () => false, statfs: () => ({ bsize: 4096, blocks: (100 * GiB) / 4096, bfree: (50 * GiB) / 4096, bavail: (50 * GiB) / 4096 }) })
    expect((await alice().call({ command: 'echo hi' })).isError).toBeUndefined()
    configureStorageGuard({ root: h.team, enforce: () => false, statfs: () => ({ bsize: 4096, blocks: 100, bfree: 0, bavail: 0 }) })
    const r = await alice().call({ command: 'echo hi' })
    expect(r.isError).toBe(true)
    expect(out(r)).toContain("the team's storage is full")
  })
})

describe('an update waits for running work (system/update-wait.ts)', () => {
  test('a foreground command that could not end before the update restarts is refused; one that can, and a job (it runs through the restart), go', async () => {
    beginUpdateWait(new Date(), new Date(Date.now() + 10 * 60_000))
    try {
      const long = await alice({ project: null, chat: chatPlain }).call({ command: 'npx remotion render', timeout_sec: 1800 })
      expect(long.isError).toBe(true)
      expect(out(long)).toContain('a Trina update is waiting for running tasks to finish')
      expect(out(long)).toContain('job=true')
      expect(out(long)).toMatch(/keep timeout_sec at 5[0-9]{2} or less/)
      expect(runs.size).toBe(0)
      expect((await alice({ project: null, chat: chatPlain }).call({ command: 'echo short' })).isError).toBeUndefined()
      const job = await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', job: true, log_name: 'render' })
      expect(out(job)).toContain('Started as job render')
    } finally { endUpdateWait() }
    // no update waiting: the long command runs
    for (const r of runs.values()) if (r.state === 'active') { r.state = 'gone'; r.resolve({ code: 0, signal: null }) }
    expect(out(await alice({ project: null, chat: chatPlain2 }).call({ command: 'echo long', timeout_sec: 1800 }))).not.toContain('update is waiting')
  })
})

describe('jobs and the queue (per team)', () => {
  test('a job starts at once when a slot is free; the row is the person\'s and the chat\'s', async () => {
    const r = await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', job: true, log_name: 'render' })
    expect(out(r)).toContain('Started as job render (log: $TRINA_LOGS/render.log)')
    expect(rows()).toMatchObject([{ name: 'render', state: 'running', kind: 'job', ended_at: null, command: 'sleep', user_id: 'alice', chat_id: chatPlain, project_id: null, root: chatWork(devBase, chatPlain) }])
    expect(String(rows()[0]!.unit)).toMatch(UNIT_RE)
    expect(String(rows()[0]!.access)).toMatch(/^[0-9a-f]{32}$/)
    expect([...runs.values()][0]!.spec.limits.runtimeMaxSec).toBe(6 * 3600)
    expect([...runs.values()][0]!.spec.stdoutFile).toBe(path.join(personLogs(devBase, 'alice'), 'render.log'))
  })
  test('over maxRunning a job waits (FIFO, across people and chats) and starts when the slot is free', async () => {
    await alice().call({ command: 'sleep', job: true, log_name: 'one' })
    const r2 = await shell('bob', falcon(), chatBob).call({ command: 'echo two', job: true, log_name: 'two' })
    expect(out(r2)).toContain('Queued as job two')
    expect(out(r2)).toContain('position 1')
    const r3 = await alice({ project: null, chat: chatPlain }).call({ command: 'echo three hunter2', job: true, log_name: 'three' })
    expect(out(r3)).toContain('position 2')
    expect(rows().map((r) => [r.name, r.state])).toEqual([['one', 'running'], ['two', 'waiting'], ['three', 'waiting']])
    // the row keeps the command with secrets hidden; the real one waits in a file the sandbox cannot read
    expect(rows()[2]!.command).toBe('echo three [hidden]')
    const page = await h.api('alice').call(API.devEnv, { params: { id: falconId } })
    expect(page.runs.running.map((x) => x.name)).toEqual(['one'])
    expect(page.runs.waiting).toMatchObject([{ name: 'two', position: 1, runAt: null }])
    const mine = await h.api('alice').call(API.myDevEnvRuns, {})
    expect(mine.waiting).toMatchObject([{ name: 'three', position: 2, chatId: chatPlain, projectId: null }])
    finish(runIdOfRow(rows()[0]!), 0, 'frame=100\ndone\n')
    await pollSrt(h.ctx)
    expect(rows().map((r) => [r.name, r.state, r.end_reason])).toEqual([['one', 'ended', 'exit'], ['two', 'running', ''], ['three', 'waiting', '']])
    expect(rows()[0]!.exit_code).toBe(0)
    expect(publish.filter((p) => p.frame.data.code === 'dev_env_job')).toMatchObject([{ user: 'alice', frame: { data: { link: `/c/${chatFalcon}` } } }])
    expect(runs.get(runIdOfRow(rows()[1]!))!.spec.command.split('\n').pop()).toBe('echo two')
    expect(runs.get(runIdOfRow(rows()[1]!))!.spec.env.HOME).toBe(projectHome(devBase, 'bob', FALCON))
    finish(runIdOfRow(rows()[1]!), 0)
    await pollSrt(h.ctx)
    expect(runs.get(runIdOfRow(rows()[2]!))!.spec.command.split('\n').pop()).toBe('echo three hunter2')
    // the result goes to the AI of the chat that started the job, once, and to nobody else
    expect(runResultsForAI(h.ctx, 'bob', chatBob).join('\n')).not.toContain('Job one')
    expect(runResultsForAI(h.ctx, 'alice', chatPlain).join('\n')).not.toContain('Job one')
    const told = runResultsForAI(h.ctx, 'alice', chatFalcon).join('\n')
    expect(told).toContain('Job one ended with exit code 0.')
    expect(told).toContain('done')
    expect(runResultsForAI(h.ctx, 'alice', chatFalcon)).toEqual([])
  })
  test('srt\'s mount points stay while a job runs in the folder, and go when it ends (not left by a killed run)', async () => {
    setSrtSystem(fake, { base: devBase, id: 'mycel', plan: { ...STARTER, maxRunning: 2 } }) // a slot for the command too
    const dir = fs.realpathSync(path.join(h.team, FALCON))
    await alice().call({ command: 'sleep', job: true, log_name: 'ph' })
    expect(fs.existsSync(path.join(dir, '.mcp.json'))).toBe(true)
    expect(out(await alice().call({ command: 'echo during' }))).toContain('during')
    expect(fs.existsSync(path.join(dir, '.mcp.json'))).toBe(true)
    const r = runs.get(runIdOfRow(rows()[0]!))!
    r.state = 'gone'; r.resolve({ code: null, signal: 'SIGKILL' })
    await Bun.sleep(10)
    for (const f of ['.mcp.json', '.bashrc', '.vscode', '.claude']) expect(fs.existsSync(path.join(dir, f))).toBe(false)
  })
  test('at most 3 waiting jobs per person', async () => {
    await alice().call({ command: 'sleep', job: true, log_name: 'run' })
    for (const n of ['w1', 'w2', 'w3']) expect(out(await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', job: true, log_name: n }))).toContain('Queued')
    const r = await alice().call({ command: 'sleep', job: true, log_name: 'w4' })
    expect(r.isError).toBe(true)
    expect(out(r)).toContain('queue full')
    expect(out(await shell('bob', null, chatBob).call({ command: 'sleep', job: true, log_name: 'b1' }))).toContain('Queued')
  })
  test('a log name is per person', async () => {
    await alice().call({ command: 'sleep', job: true, log_name: 'same' })
    expect(out(await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', job: true, log_name: 'same' }))).toContain('still runs for this person')
    expect(out(await shell('bob', null, chatBob).call({ command: 'sleep', job: true, log_name: 'same' }))).toContain('Queued')
  })
  test('a waiting job ends "expired" after 24 hours', async () => {
    await alice().call({ command: 'sleep', job: true, log_name: 'run' })
    await alice().call({ command: 'sleep', job: true, log_name: 'late' })
    h.ctx.db.query("UPDATE dev_env_runs SET started_at = ? WHERE name = 'late'").run(new Date(Date.now() - WAIT_MAX_MS - 1000).toISOString())
    await pollSrt(h.ctx)
    expect(rows().find((r) => r.name === 'late')).toMatchObject({ state: 'ended', end_reason: 'expired' })
  })
  test('before a waiting job starts, the access is checked again', async () => {
    await alice().call({ command: 'sleep', job: true, log_name: 'run' })
    await shell('bob', null, chatBob).call({ command: 'echo x', job: true, log_name: 'next' })
    turnOnTeam({ scope: { mode: 'selected', groupIds: ['marketing'], userIds: [] } })
    finish(runIdOfRow(rows()[0]!), 0)
    await pollSrt(h.ctx)
    expect(rows().find((r) => r.name === 'next')).toMatchObject({ state: 'ended', end_reason: 'setting' })
  })
  test('a running job stops when the person\'s folder access changes, or the person is out of scope', async () => {
    // a chat with no project: its run reads all of her folders, so leaving a group changes its access (in falcon,
    // groups/marketing is hidden already: QA TC-095)
    await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', job: true, log_name: 'long' })
    await pollSrt(h.ctx)
    expect(rows()[0]).toMatchObject({ state: 'running' })
    h.ctx.db.query("DELETE FROM group_members WHERE group_id = 'marketing' AND user_id = 'alice'").run()
    try {
      await pollSrt(h.ctx)
      expect(rows()[0]).toMatchObject({ state: 'ended', end_reason: 'setting' })
      expect(stops).toHaveLength(1)
    } finally { h.ctx.db.query("INSERT INTO group_members VALUES ('marketing','alice')").run() }
    await shell('bob', null, chatBob).call({ command: 'sleep', job: true, log_name: 'b' })
    turnOnTeam({ scope: { mode: 'selected', groupIds: ['marketing'], userIds: [] } })
    await pollSrt(h.ctx)
    expect(rows().find((r) => r.name === 'b')).toMatchObject({ state: 'ended', end_reason: 'setting' })
  })
  test('a job killed for memory ends "oom" with a notice; a scope that is gone with no exit file ends "lost"', async () => {
    await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', job: true, log_name: 'big' })
    // the tracker builds the same access as the start (the work folder as the starting folder): it keeps running
    await pollSrt(h.ctx)
    expect(rows()[0]).toMatchObject({ state: 'running' })
    const r = runs.get(runIdOfRow(rows()[0]!))!
    r.state = 'failed'; r.result = 'oom-kill'; r.resolve({ code: null, signal: 'SIGKILL' })
    await pollSrt(h.ctx)
    expect(rows()[0]).toMatchObject({ state: 'ended', end_reason: 'oom', exit_code: null })
    // the person hears that it did not finish, in plain words (the reason stays in the row, for the AI)
    const bigTitle = (h.ctx.db.query('SELECT title FROM chats WHERE id = ?').get(chatPlain) as { title: string }).title.trim()
    expect(bigTitle ? Object.values(JOB_FAILED).map((f) => f(bigTitle)) : Object.values(JOB_FAILED_NO_CHAT)).toContain(publish.find((p) => p.frame.data.code === 'dev_env_job')!.frame.data.message!)
    // the inbox has the job of a chat with no project, with a link to the chat
    const inbox = (await h.api('alice').call(API.listNotifications, { query: {} })).items.find((i) => i.devEnv?.job?.name === 'big')
    expect(inbox).toMatchObject({ link: 'chat', chatId: chatPlain, devEnv: { projectId: '', job: { exitCode: null, reason: 'oom' } } })
    await alice().call({ command: 'sleep', job: true, log_name: 'gone' })
    runs.get(runIdOfRow(rows()[1]!))!.state = 'gone'
    await pollSrt(h.ctx)
    expect(rows()[1]).toMatchObject({ state: 'ended', end_reason: 'lost' })
  })
  test('a job that ended by itself keeps its exit code when the person\'s skills placeholder goes with it (QA TC-6586)', async () => {
    // qa.trina.app 2026-11-21: `sleep 40 && echo done` wrote "done", but the row had no exit code and end_reason
    // "setting". The person had no skills folder: each run holds an empty one (holdSkillFolders) and the run's access
    // hash is made while it is there; when the last run ends it goes, and the next poll's hash differs. That check came
    // before the exit file, so a run that had ended by itself was "stopped" and its exit file thrown away.
    const skills = path.join(h.team, 'users', 'erin', 'skills')
    fs.rmSync(skills, { recursive: true, force: true })
    fs.mkdirSync(path.dirname(skills), { recursive: true })
    for (const [code, log] of [[0, 'done\n'], [3, 'bad\n']] as const) {
      publish.length = 0
      await shell('erin', null, chatErin).call({ command: 'sleep', job: true, log_name: `j${code}` })
      const row = rows().at(-1)!
      expect(row).toMatchObject({ state: 'running' })
      // the placeholder is there while the run lives, and the poll keeps it running
      expect(fs.existsSync(skills)).toBe(true)
      await pollSrt(h.ctx)
      expect(rows().at(-1)).toMatchObject({ state: 'running' })
      // the run ends by itself (run-wrap wrote its exit file); its end takes the placeholder away before the next poll
      finish(runIdOfRow(row), code, log)
      await new Promise((r) => setTimeout(r, 0))
      expect(fs.existsSync(skills)).toBe(false)
      await pollSrt(h.ctx)
      expect(rows().at(-1)).toMatchObject({ state: 'ended', exit_code: code, end_reason: 'exit', end_note: '' })
      expect(stops).not.toContain(runIdOfRow(row))
      const notice = publish.find((p) => p.frame.data.code === 'dev_env_job')!.frame.data.message!
      const title = (h.ctx.db.query('SELECT title FROM chats WHERE id = ?').get(chatErin) as { title: string }).title.trim()
      const said = (done: typeof JOB_DONE, none: typeof JOB_DONE_NO_CHAT) => title ? Object.values(done).map((f) => f(title)) : Object.values(none)
      expect(code === 0 ? said(JOB_DONE, JOB_DONE_NO_CHAT) : said(JOB_FAILED, JOB_FAILED_NO_CHAT)).toContain(notice)
      expect(runResultsForAI(h.ctx, 'erin', chatErin).join('\n')).toContain(`Job j${code} ended with exit code ${code}.`)
    }
  })
  test('a run that ends between the read of its exit file and the unit\'s state keeps its code; a code that is truly unknown is "result unknown", not a failure', async () => {
    const title = 'Nightly export'
    h.ctx.db.query('UPDATE chats SET title = ? WHERE id = ?').run(title, chatPlain)
    try {
      await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', job: true, log_name: 'late' })
      const row = rows()[0]!, runId = runIdOfRow(row)
      // the exit file appears only once the poll has read it (as when run-wrap writes it a moment later), and the unit is
      // gone when systemd is asked
      const unit = fake.unit
      fake.unit = async (id) => { if (id === runId) finish(runId, 0, 'done\n'); return unit(id) }
      try { await pollSrt(h.ctx) } finally { fake.unit = unit }
      expect(rows()[0]).toMatchObject({ state: 'ended', exit_code: 0, end_reason: 'exit' })
      expect(Object.values(JOB_DONE).map((f) => f(title))).toContain(publish.find((p) => p.frame.data.code === 'dev_env_job')!.frame.data.message!)
      // a run that is gone with no exit file and that nobody stopped: the result is not known, and it says so
      publish.length = 0
      await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', job: true, log_name: 'gone' })
      const gone = runs.get(runIdOfRow(rows()[1]!))!
      fs.appendFileSync(gone.spec.stdoutFile, 'done\n')
      gone.state = 'gone'
      await pollSrt(h.ctx)
      expect(rows()[1]).toMatchObject({ state: 'ended', exit_code: null, end_reason: 'lost' })
      const live = publish.find((p) => p.frame.data.code === 'dev_env_job')!
      expect(Object.values(JOB_UNKNOWN).map((f) => f(title))).toContain(live.frame.data.message!)
      expect(Object.values(JOB_FAILED).map((f) => f(title))).not.toContain(live.frame.data.message!)
      expect(live.frame.data).toMatchObject({ level: 'info' })
      const ai = runResultsForAI(h.ctx, 'alice', chatPlain).join('\n')
      expect(ai).toContain('Job gone ended, but its exit code is unknown')
      expect(ai).toContain('done')
      const item = (await h.api('alice').call(API.listNotifications, { query: {} })).items.find((i) => i.devEnv?.job?.name === 'gone')
      expect(item).toMatchObject({ devEnv: { job: { exitCode: null, reason: 'lost' } } })
    } finally { h.ctx.db.query("UPDATE chats SET title = '' WHERE id = ?").run(chatPlain) }
  })
  test('a finished job tells the person the result in plain words: no log, exit code or job name, and it opens the chat', async () => {
    const title = 'Launch video for Mina'
    h.ctx.db.query('UPDATE chats SET title = ? WHERE id = ?').run(title, chatPlain)
    const log = '@hf-progress {"code":"encode","done":815,"total":900}\n89% Encoding frame 822/900\nrender.mp4 written\n'
    const plainWords = (m: string) => {
      for (const bad of ['@hf-progress', 'Encoding', '822/900', 'render', 'exit code', '종료 코드', '(0)', '/tmp', '$TRINA_LOGS']) expect(m).not.toContain(bad)
    }
    try {
      await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', job: true, log_name: 'render' })
      finish(runIdOfRow(rows()[0]!), 0, log)
      await pollSrt(h.ctx)
      // the live notice: one plain line about the result, in the person's language, with the chat's title; it opens the chat
      const live = publish.filter((p) => p.frame.data.code === 'dev_env_job')
      expect(live).toHaveLength(1)
      expect(live[0]).toMatchObject({ user: 'alice', frame: { data: { link: `/c/${chatPlain}` } } })
      expect(Object.values(JOB_DONE).map((f) => f(title))).toContain(live[0]!.frame.data.message!)
      plainWords(live[0]!.frame.data.message!)
      // Activity: a link to the chat with its title, and none of the log or the English end note
      const item = (await h.api('alice').call(API.listNotifications, { query: {} })).items.find((i) => i.code === 'dev_env.job')!
      expect(item).toMatchObject({ link: 'chat', chatId: chatPlain, devEnv: { job: { exitCode: 0, chatTitle: title } } })
      expect(item.devEnv!.job!.tail).toBeUndefined()
      expect(item.devEnv!.job!.note).toBeUndefined()
      for (const bad of ['@hf-progress', 'Encoding', '822/900']) expect(JSON.stringify(item)).not.toContain(bad)
      // the log stays for the AI of that chat
      expect(runResultsForAI(h.ctx, 'alice', chatPlain).join('\n')).toContain('Encoding frame 822/900')
      // a job that failed says so, with no code and no log
      publish.length = 0
      await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', job: true, log_name: 'render2' })
      finish(runIdOfRow(rows()[1]!), 2, 'Error: ffmpeg exited with code 1\n    at encode (render.js:12)\n')
      await pollSrt(h.ctx)
      const failed = publish.find((p) => p.frame.data.code === 'dev_env_job')!.frame.data.message!
      expect(Object.values(JOB_FAILED).map((f) => f(title))).toContain(failed)
      plainWords(failed)
      expect(failed).not.toContain('ffmpeg')
      expect(runResultsForAI(h.ctx, 'alice', chatPlain).join('\n')).toContain('ffmpeg exited')
    } finally { h.ctx.db.query("UPDATE chats SET title = '' WHERE id = ?").run(chatPlain) }
  })
  test('a person stops their own run; others cannot, except on the project page with access, and admins', async () => {
    await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', job: true, log_name: 'run' })
    await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', job: true, log_name: 'wait' })
    const [run, wait] = rows()
    await expect(h.api('bob').call(API.stopMyDevEnvRun, { params: { runId: String(wait!.id) } })).rejects.toThrow()
    await h.api('alice').call(API.stopMyDevEnvRun, { params: { runId: String(wait!.id) } })
    expect(rows()[1]).toMatchObject({ state: 'ended', end_reason: 'stopped' })
    // a run of a chat with no project is not on any project page
    await expect(h.api('carol').call(API.devEnvRunStop, { params: { id: falconId, runId: String(run!.id) } })).rejects.toThrow()
    const mine = await h.api('alice').call(API.stopMyDevEnvRun, { params: { runId: String(run!.id) } })
    expect(stops).toContain(runIdOfRow(run!))
    expect(mine).toEqual({ running: [], waiting: [] })
    await alice().call({ command: 'sleep', job: true, log_name: 'proj' })
    // an admin who is not a member of the project does not open its page (docs/DECISIONS.md "Project contents only for
    // members"): the run goes on
    await expect(h.api('carol').call(API.devEnvRunStop, { params: { id: falconId, runId: String(rows()[2]!.id) } })).rejects.toThrow()
    expect(stops).not.toContain(runIdOfRow(rows()[2]!))
    expect(rows()[2]!.state).not.toBe('ended')
    // a member of it, an admin stops it there (with no dev environment of their own)
    const before = h.ctx.files.rules().rulesAt(FALCON)
    legacyProjectFolder(h.ctx.db, h.team, FALCON, [...before, { subjectType: 'user', subjectId: 'carol', access: 'read' }])
    try {
      const page = await h.api('carol').call(API.devEnvRunStop, { params: { id: falconId, runId: String(rows()[2]!.id) } })
      expect(page.runs).toEqual({ running: [], waiting: [] })
    } finally { legacyProjectFolder(h.ctx.db, h.team, FALCON, before) }
  })
})

describe('dev servers', () => {
  test('one per chat, at most maxRunning on the server, no queue; no notice when it ends', async () => {
    const r = await alice().call({ command: 'sleep', background: true, log_name: 'web' })
    expect(out(r)).toContain('Started in the background')
    expect(rows()).toMatchObject([{ name: 'web', kind: 'server', state: 'running' }])
    expect([...runs.values()][0]!.spec.limits.runtimeMaxSec).toBe(8 * 3600)
    expect(out(await alice().call({ command: 'sleep', background: true, log_name: 'web2' }))).toContain('a dev server runs in this chat already (web)')
    expect(out(await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', background: true }))).toContain('the most it allows')
    finish(runIdOfRow(rows()[0]!), 1)
    await pollSrt(h.ctx)
    expect(rows()[0]).toMatchObject({ state: 'ended' })
    expect(publish.filter((p) => p.frame.data.code === 'dev_env_job')).toHaveLength(0)
    expect(runResultsForAI(h.ctx, 'alice', chatFalcon)).toEqual([])
  })
  test('a change of the team network stops every run; the next run gets the new network', async () => {
    await alice().call({ command: 'sleep', background: true, log_name: 'web' })
    await h.api('carol').call(API.updateDevEnvTeam, { body: { network: 'offline' } })
    expect(rows()[0]).toMatchObject({ state: 'ended', end_reason: 'setting' })
    expect(stops).toHaveLength(1)
    await alice().call({ command: 'echo x' })
    expect(lastSettings().network.allowedDomains).toEqual([])
  })
})

describe('the tracker', () => {
  test('after a restart a unit with no row is stopped', async () => {
    const { reconcile } = await import('../../server/src/devenv/srt/runner')
    await alice().call({ command: 'sleep', job: true, log_name: 'kept' })
    const orphan = newRunId()
    fake.spawn({ runId: orphan, id: 'mycel', cwd: '/', env: {}, limits: { cpus: 1, memoryMiB: 256, pids: 64, runtimeMaxSec: 10 }, exitFile: path.join(devBase, 'o.exit'), settingsFile: writeTmp('{}'), command: 'sleep', stdoutFile: path.join(devBase, 'o.out'), stderrFile: path.join(devBase, 'o.err') })
    await reconcile(h.ctx)
    expect(stops).toEqual([orphan])
  })
  test('under the disk floor every run stops with "disk" and its person hears why', async () => {
    await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', job: true, log_name: 'big' })
    configureStorageGuard({ root: h.team, statfs: () => ({ bsize: 4096, blocks: 1_000_000, bfree: 10, bavail: 10 }), enforce: () => true })
    try { await pollSrt(h.ctx) } finally { configureStorageGuard(null) }
    expect(rows()[0]).toMatchObject({ state: 'ended', end_reason: 'disk' })
    expect(publish.some((p) => p.user === 'alice' && p.frame.data.code === 'dev_env_box_stopped' && String(p.frame.data.message).includes('nearly full'))).toBe(true)
  })
  test('a purged chat\'s work folder goes', async () => {
    const { forgetChatWork } = await import('../../server/src/devenv/srt/runner')
    await alice({ project: null, chat: chatPlain2 }).call({ command: 'write x.txt y' })
    expect(fs.existsSync(chatWork(devBase, chatPlain2))).toBe(true)
    forgetChatWork(chatPlain2)
    expect(fs.existsSync(chatWork(devBase, chatPlain2))).toBe(false)
  })
})

describe('the team\'s sites (admins)', () => {
  beforeAll(() => addTestPerson('carolen', { id: 'carol', name: 'Carol Park', role: 'admin', locale: 'en' }))
  test('read and change; bad domains refused; the next run gets them', async () => {
    const r = await h.api('carol').call(API.devEnvTeam, {})
    expect(r).toMatchObject({ setting: { extraDomains: [] }, plan: { plan: 'starter', maxRunning: 1 } })
    expect(r.defaultDomains).toContain('registry.npmjs.org')
    await expect(h.api('carol').call(API.updateDevEnvTeam, { body: { extraDomains: ['*.com'] } })).rejects.toThrow()
    await expect(h.api('alice').call(API.updateDevEnvTeam, { body: { extraDomains: ['api.example.net'] } })).rejects.toThrow()
    await h.api('carol').call(API.updateDevEnvTeam, { body: { extraDomains: ['api.example.net', 'API.example.net'] } })
    expect(teamSetting(h.ctx.db)).toMatchObject({ enabled: true, extraDomains: ['api.example.net'] })
    await alice().call({ command: 'echo x' })
    expect(lastSettings().network.allowedDomains).toContain('api.example.net')
  })
  test('the refusals answer in the admin\'s language (ko / en), the English detail stays', async () => {
    const put = async (who: string, body: unknown) => {
      const r = await h.req(who, '/api/admin/dev-env', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      return { status: r.status, error: (await r.json()).error }
    }
    const koBad = await put('carol', { extraDomains: ['localhost'] })
    expect(koBad.status).toBe(400)
    expect(koBad.error.message).toBe("'localhost' 사이트를 추가할 수 없어요. 주소는 example.com처럼 점으로 나뉜 두 부분 이상이어야 해요.")
    expect(koBad.error.fields['body.extraDomains']).toBe('localhost: a domain needs at least two parts, for example example.com')
    const enBad = await put('carolen', { extraDomains: ['localhost'] })
    expect(enBad.error.message).toBe("'localhost' cannot be added. An address needs at least two parts, for example example.com.")
    expect(enBad.error.fields['body.extraDomains']).toBe(koBad.error.fields['body.extraDomains'])
    expect((await put('carol', { extraDomains: ['*.com'] })).error.message).toBe("'*.com' 사이트를 추가할 수 없어요. .com 같은 끝부분 전체는 범위가 너무 넓어서 허용할 수 없어요.")
    expect((await put('carol', { scope: { mode: 'selected', groupIds: ['nope'], userIds: [] } })).error.message).toBe('없는 부서가 들어 있어요.')
    expect((await put('carolen', { scope: { mode: 'selected', groupIds: [], userIds: ['nobody'] } })).error.message).toBe('Unknown person.')
    // every reason of extraDomainProblem has a sentence in each language (none falls back to English words)
    const { SITE_REASON_KEYS, siteProblemMessage } = await import('../../server/src/devenv/messages')
    for (const d of ['UPPER.com', 'a'.repeat(260) + '.com', 'a*b.example.com', 'com', 'x', '-a.example.com', '10.0.0.1', '0x7f.1', 'x.example.net']) {
      const why = extraDomainProblem(d, ['x.example.net'])
      if (why) expect(SITE_REASON_KEYS).toContain(why)
    }
    for (const l of ['ko', 'id', 'ja', 'es'] as const) for (const k of SITE_REASON_KEYS) expect(siteProblemMessage('a', k, l)).not.toContain(k)
  })
  test('turning on where srt cannot run: Korean for ko, English for en', async () => {
    turnOnTeam({ enabled: false, consent: null })
    selfTestProblem = 'cannot start a scope (polkit rule or slice missing)'
    setSrtSystem(fake, { base: devBase, id: 'mycel', plan: STARTER })
    const put = async (who: string) => {
      const r = await h.req(who, '/api/admin/dev-env', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true, acceptWarning: DEV_ENV_SRT_WARNING_VERSION }) })
      return { status: r.status, error: (await r.json()).error }
    }
    const ko = await put('carol')
    expect(ko.status).toBe(409)
    expect(ko.error.message).toBe('이 서버는 개발 환경을 실행할 수 없어요.')
    expect(ko.error.params).toMatchObject({ reason: 'dev_env_unavailable', why: 'platform' })
    expect((await put('carolen')).error.message).toBe('This server cannot run the dev environment.')
    selfTestProblem = ''
  })
})

describe('sites a person allows (no admin step)', () => {
  type Answer = 'once' | 'always' | 'all' | 'deny' | null
  /** box_shell with a site card that answers `answer` and records what it was asked (each host, and each card) */
  const asking = (userId: string, project: ProjectArg, chatId: string, answer: Answer) => {
    const asked: { host: string; command: string }[] = []
    const cards: SiteQuestion[] = []
    const tool = boxShellTool({ ctx: h.ctx, project, userId, turnId: 'turn-1', chatId, signal: new AbortController().signal, confirm: async () => null, redact: (x) => x,
      askSites: async (q) => { cards.push(q); for (const host of q.hosts) asked.push({ host, command: q.command }); return answer } })
    return { tool, asked, cards }
  }
  type Net = { allowedDomains: string[]; deniedDomains: string[]; deniedResolvedAddresses: string[]; strictAllowlist: boolean }
  const net = () => (lastSettings() as unknown as { network: Net }).network
  const audits = (action: string) => (h.ctx.db.query('SELECT actor_id, detail FROM audit_log WHERE action = ? ORDER BY id').all(action) as { actor_id: string; detail: string }[]).map((a) => ({ actor: a.actor_id, ...JSON.parse(a.detail) }))
  beforeAll(() => { process.env.MYCEL_DEV_ENV_DENY_HOSTS = 'team.trina.test' })
  afterAll(() => { delete process.env.MYCEL_DEV_ENV_DENY_HOSTS })
  beforeEach(() => { for (const t of ['dev_env_site_grants', 'dev_env_user_net']) h.ctx.db.query(`DELETE FROM ${t}`).run() })

  test('"Allow once": the command runs with the site, for this turn only; nothing is kept', async () => {
    const a = asking('alice', falcon(), chatFalcon, 'once')
    const r = await a.tool.call({ command: 'echo hi', request_sites: ['https://API.Example.com/v1?x=1'] })
    expect(out(r)).toContain('Exit code 0.')
    expect(out(r)).toContain('allowed api.example.com for this answer')
    expect(a.asked).toEqual([{ host: 'api.example.com', command: 'echo hi' }])
    expect(net().allowedDomains).toContain('api.example.com')
    // the same turn: no second card, still allowed
    await a.tool.call({ command: 'echo again', request_sites: ['api.example.com'] })
    expect(a.asked).toHaveLength(1)
    expect(net().allowedDomains).toContain('api.example.com')
    // a new turn (a new tool): not allowed any more, and nothing went on her list
    await alice().call({ command: 'echo x' })
    expect(net().allowedDomains).not.toContain('api.example.com')
    expect(userSites(h.ctx.db, 'alice')).toEqual([])
    expect(audits('dev_env.site_allowed')).toMatchObject([{ actor: 'alice', host: 'api.example.com', scope: 'once' }])
  })
  test('"Always allow": the site goes on HER list; her later runs get it, another person\'s runs do not', async () => {
    const a = asking('alice', null, chatPlain, 'always')
    expect(out(await a.tool.call({ command: 'echo hi', request_sites: ['api.example.com'] }))).toContain('Exit code 0.')
    expect(userSites(h.ctx.db, 'alice').map((x) => x.host)).toEqual(['api.example.com'])
    await alice({ project: null, chat: chatPlain }).call({ command: 'echo later' })
    expect(net().allowedDomains).toContain('api.example.com')
    // user B: the host is not open for her, and her card would be asked again
    await shell('bob', null, chatBob).call({ command: 'echo bob' })
    expect(net().allowedDomains).not.toContain('api.example.com')
    expect(net().strictAllowlist).toBe(true)
    const b = asking('bob', null, chatBob, 'deny')
    await b.tool.call({ command: 'echo bob', request_sites: ['api.example.com'] })
    expect(b.asked).toHaveLength(1)
    // a site that is allowed already (her list, the default list, the team list) needs no card
    const again = asking('alice', null, chatPlain, 'deny')
    expect(out(await again.tool.call({ command: 'echo x', request_sites: ['api.example.com', 'registry.npmjs.org'] }))).toContain('Exit code 0.')
    expect(again.asked).toEqual([])
  })
  test('"Don\'t allow", no answer, a scheduled run: the command does not run', async () => {
    for (const answer of ['deny', null] as Answer[]) {
      const a = asking('alice', falcon(), chatFalcon, answer)
      const r = await a.tool.call({ command: 'echo hi', request_sites: ['api.example.com'] })
      expect(r.isError).toBe(true)
      expect(out(r)).toContain('did not allow api.example.com. Do not ask for it again in this answer; tell the person what does not work without it. The command did not run.')
    }
    // no card at all (a host with no askSite, as a turn that cannot ask): the same
    expect(out(await alice().call({ command: 'echo hi', request_sites: ['api.example.com'] }))).toContain('did not allow')
    expect(runs.size).toBe(0)
    expect(userSites(h.ctx.db, 'alice')).toEqual([])
    expect(audits('dev_env.site_denied').map((x) => x.answer)).toEqual(['deny', 'none', 'none'])
  })
  test('addresses, local and metadata names and the team server are refused with no card', async () => {
    for (const bad of ['169.254.169.254', 'http://10.0.0.5:8080/', '127.0.0.1', '0x7f.1', '[::1]', 'localhost', 'x.localhost', 'metadata.google.internal', 'printer.local', 'team.trina.test', 'trina.test', '*.com', '*']) {
      const a = asking('alice', falcon(), chatFalcon, 'always')
      const r = await a.tool.call({ command: 'echo hi', request_sites: [bad] })
      expect(r.isError).toBe(true)
      expect(out(r)).toContain('cannot be allowed')
      expect(a.asked).toEqual([])
    }
    expect(runs.size).toBe(0)
    expect(userSites(h.ctx.db, 'alice')).toEqual([])
  })
  test('the AI asks for one exact host: a "*." pattern gets no card', async () => {
    for (const bad of ['*.example.com', '*.s3.amazonaws.com', 'https://*.example.com/']) {
      const a = asking('alice', falcon(), chatFalcon, 'always')
      const r = await a.tool.call({ command: 'echo hi', request_sites: [bad] })
      expect(out(r)).toContain('not a pattern')
      expect(a.asked).toEqual([])
    }
    expect(userSites(h.ctx.db, 'alice')).toEqual([])
  })
  test('a host the person did not allow in this turn gets no second card', async () => {
    const a = asking('alice', falcon(), chatFalcon, 'deny')
    expect(out(await a.tool.call({ command: 'echo hi', request_sites: ['api.example.com'] }))).toContain('did not allow')
    // a web page or a file tells the AI to try again: no card, the command does not run
    const r = await a.tool.call({ command: 'echo again', request_sites: ['API.example.com.'] })
    expect(r.isError).toBe(true)
    expect(out(r)).toContain('did not allow api.example.com in this answer')
    expect(a.asked).toHaveLength(1)
    expect(runs.size).toBe(0)
    // another host still gets its card
    await a.tool.call({ command: 'echo x', request_sites: ['other.example.com'] })
    expect(a.asked.map((x) => x.host)).toEqual(['api.example.com', 'other.example.com'])
  })
  test('nobody to ask (a scheduled run): no card, the AI is told why; her "always" sites still work', async () => {
    const asked: string[] = []
    const tool = boxShellTool({ ctx: h.ctx, project: falcon(), userId: 'alice', turnId: 'turn-s', chatId: chatFalcon, signal: new AbortController().signal, confirm: async () => null, redact: (x) => x,
      unattended: true, askSites: async (q) => { asked.push(...q.hosts); return 'always' } })
    const r = await tool.call({ command: 'echo hi', request_sites: ['api.example.com'] })
    expect(r.isError).toBe(true)
    expect(out(r)).toContain('Nobody can answer a site card in this run')
    expect(asked).toEqual([])
    grantUserSite(h.ctx.db, 'alice', 'api.example.com')
    expect(out(await tool.call({ command: 'echo hi', request_sites: ['api.example.com'] }))).toContain('Exit code 0.')
    expect(asked).toEqual([])
  })
  test('one card for a command blocked on several hosts; only the hosts on it are granted; no run again', async () => {
    const a = asking('alice', falcon(), chatFalcon, 'always')
    const r = await a.tool.call({ command: 'refused reddit.com hn.algolia.com news.example.org reddit.com' })
    expect(a.cards).toHaveLength(1)
    expect(a.cards[0]).toMatchObject({ hosts: ['reddit.com', 'hn.algolia.com', 'news.example.org'], more: 0, full: 'yes', noAlways: false, listFull: false })
    expect(out(r)).toContain('The command was blocked on reddit.com, hn.algolia.com, news.example.org. The person allowed reddit.com, hn.algolia.com, news.example.org (always).')
    expect(out(r)).toContain('Run the command again if it is still needed')
    // the server never runs it again by itself
    expect(runs.size).toBe(1)
    expect(userSites(h.ctx.db, 'alice').map((x) => x.host).sort()).toEqual(['hn.algolia.com', 'news.example.org', 'reddit.com'])
    // the record file goes with the run
    expect(fs.existsSync(denyRecordFile(personLogs(devBase, 'alice'), [...runs.keys()][0]!))).toBe(false)
  })
  test('a long list: 8 hosts on the card, the rest counted and never granted; addresses and local names never shown', async () => {
    const many = Array.from({ length: 12 }, (_, i) => `h${i}.example.org`)
    const a = asking('alice', falcon(), chatFalcon, 'always')
    const r = await a.tool.call({ command: `refused 10.0.0.1 localhost printer.local team.trina.test metadata.google.internal ${many.join(' ')}` })
    expect(a.cards).toHaveLength(1)
    expect(a.cards[0]!.hosts).toEqual(many.slice(0, 8))
    expect(a.cards[0]!.more).toBe(4)
    expect(userSites(h.ctx.db, 'alice').map((x) => x.host).sort()).toEqual(many.slice(0, 8).sort())
    expect(out(r)).toContain('4 more hosts were not on the card and stay blocked')
    // "evil" extras the script added are not on the list: the next command blocked there asks again
    const b = asking('alice', falcon(), chatFalcon, 'deny')
    await b.tool.call({ command: `refused ${many[9]}` })
    expect(b.cards.map((q) => q.hosts)).toEqual([[many[9]]])
  })
  test('a killed run still raises the card for the hosts it was refused', async () => {
    const a = asking('alice', falcon(), chatFalcon, 'once')
    await a.tool.call({ command: 'refused-killed a.example.org b.example.org' })
    expect(a.cards.map((q) => q.hosts)).toEqual([['a.example.org', 'b.example.org']])
  })
  test('"Allow all sites": Full on from the card; no more cards; private, metadata and own host stay denied', async () => {
    const a = asking('alice', falcon(), chatFalcon, 'all')
    const r = await a.tool.call({ command: 'refused reddit.com api.example.net' })
    expect(out(r)).toContain('The person allowed all sites')
    expect(fullInternet(h.ctx.db, 'alice')).toBe(true)
    expect(audits('dev_env.full_on')).toMatchObject([{ actor: 'alice', via: 'card', hosts: ['reddit.com', 'api.example.net'] }])
    // the next command: Full, no deny record asked for, no card
    const b = asking('alice', falcon(), chatFalcon, 'deny')
    await b.tool.call({ command: 'refused other.example.org' })
    expect(b.cards).toEqual([])
    const last = [...runs.values()].at(-1)!
    expect(last.spec.env[DENY_RECORD_ENV]).toBeUndefined()
    expect(last.spec.full).toBe(true)
    expect(net().strictAllowlist).toBe(false)
    expect(net().deniedResolvedAddresses).toEqual(expect.arrayContaining([...DENIED_RANGES]))
    expect(net().deniedResolvedAddresses).toEqual(expect.arrayContaining(['169.254.0.0/16', '10.0.0.0/8', '127.0.0.0/8']))
    expect(net().deniedDomains).toEqual(expect.arrayContaining(['team.trina.test', ...DENIED_NAMES]))
    // up front too: no card with Full on
    const c = asking('alice', falcon(), chatFalcon, 'deny')
    expect(out(await c.tool.call({ command: 'echo hi', request_sites: ['x.example.org', 'y.example.org'] }))).toContain('Exit code 0.')
    expect(c.cards).toEqual([])
  })
  test('request_sites with several hosts: one card', async () => {
    const a = asking('alice', falcon(), chatFalcon, 'once')
    expect(out(await a.tool.call({ command: 'echo hi', request_sites: ['a.example.org', 'b.example.org', 'registry.npmjs.org'] }))).toContain('Exit code 0.')
    expect(a.cards.map((q) => q.hosts)).toEqual([['a.example.org', 'b.example.org']])
    expect(net().allowedDomains).toEqual(expect.arrayContaining(['a.example.org', 'b.example.org']))
  })
  test('the team\'s policy off: the card says so and offers no "all sites"; a forged "all" allows nothing', async () => {
    updateTeamSettings(h.ctx.db, { webAllowAll: false })
    try {
      const a = asking('alice', falcon(), chatFalcon, 'all')
      const r = await a.tool.call({ command: 'refused reddit.com' })
      expect(a.cards[0]).toMatchObject({ hosts: ['reddit.com'], full: 'team_off' })
      expect(out(r)).toContain('did not allow reddit.com')
      expect(fullInternet(h.ctx.db, 'alice')).toBe(false)
      expect(userSites(h.ctx.db, 'alice')).toEqual([])
      // and her Full from before stops counting at once (read time), with no epoch change
      updateTeamSettings(h.ctx.db, { webAllowAll: true })
      setFullInternet(h.ctx.db, 'alice', true)
      updateTeamSettings(h.ctx.db, { webAllowAll: false })
      await alice().call({ command: 'echo x' })
      expect(net().strictAllowlist).toBe(true)
      // Settings refuses to turn it on, and says why
      const res = await h.req('alice', '/api/dev-env/full-internet', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: true, acceptWarning: 1 }) })
      expect(res.status).toBe(409)
      expect((await h.api('alice').call(API.myDevEnvSites, {})).fullTeamOff).toBe(true)
    } finally { updateTeamSettings(h.ctx.db, { webAllowAll: true }) }
  })
  test('the team\'s Always switch off: "this answer only" and no Always; a forged "always" allows nothing', async () => {
    updateTeamSettings(h.ctx.db, { roomAlwaysAllow: false })
    try {
      const a = asking('alice', falcon(), chatFalcon, 'always')
      const r = await a.tool.call({ command: 'refused reddit.com' })
      expect(a.cards[0]).toMatchObject({ noAlways: true, full: null })
      expect(out(r)).toContain('did not allow reddit.com')
      expect(userSites(h.ctx.db, 'alice')).toEqual([])
      const b = asking('alice', falcon(), chatFalcon, 'once')
      expect(out(await b.tool.call({ command: 'echo hi', request_sites: ['other.example.org'] }))).toContain('allowed other.example.org for this answer')
    } finally { updateTeamSettings(h.ctx.db, { roomAlwaysAllow: true }) }
  })
  test('a sub-agent and a scheduled run get no card for a blocked command', async () => {
    const asked: string[] = []
    const base = { ctx: h.ctx, project: falcon(), userId: 'alice', turnId: 'turn-s', chatId: chatFalcon, signal: new AbortController().signal, confirm: async () => null, redact: (x: string) => x, askSites: async (q: SiteQuestion) => { asked.push(...q.hosts); return 'always' as const } }
    const sched = boxShellTool({ ...base, unattended: true })
    expect(out(await sched.call({ command: 'refused reddit.com' }))).toContain('Nobody can answer a site card in this run')
    expect(asked).toEqual([])
    expect(userSites(h.ctx.db, 'alice')).toEqual([])
  })
  test('the team\'s No network wins: no card, nothing allowed, and her sites and Full internet do not reach the run', async () => {
    grantUserSite(h.ctx.db, 'alice', 'api.example.com')
    setFullInternet(h.ctx.db, 'alice', true)
    turnOnTeam({ network: 'offline' })
    const a = asking('alice', falcon(), chatFalcon, 'always')
    const r = await a.tool.call({ command: 'echo hi', request_sites: ['other.example.com'] })
    expect(out(r)).toContain('No network')
    expect(a.asked).toEqual([])
    expect(runs.size).toBe(0)
    await alice().call({ command: 'echo x' })
    expect(net().allowedDomains).toEqual([])
    expect(net().strictAllowlist).toBe(true)
    expect([...runs.values()].at(-1)!.spec.full).toBeFalsy()
    // the plan's offline wins too
    turnOnTeam()
    setSrtSystem(fake, { base: devBase, id: 'mycel', plan: { ...STARTER, network: 'offline' } })
    await alice().call({ command: 'echo x' })
    expect(net().allowedDomains).toEqual([])
    expect(net().strictAllowlist).toBe(true)
    const s = await h.api('alice').call(API.myDevEnvSites, {})
    expect(s).toMatchObject({ state: 'no_network', sites: [], fullInternet: false })
  })
  test('Full internet: her runs only; the deny lists stay; a blocked connection says what is never allowed', async () => {
    setFullInternet(h.ctx.db, 'alice', true)
    await alice().call({ command: 'echo x' })
    expect(net().strictAllowlist).toBe(false)
    expect([...runs.values()].at(-1)!.spec.full).toBe(true)
    expect(net().deniedResolvedAddresses).toEqual(expect.arrayContaining(['169.254.0.0/16', '10.0.0.0/8', '127.0.0.0/8', 'fc00::/7']))
    expect(net().deniedDomains).toEqual(expect.arrayContaining(['team.trina.test', 'metadata.google.internal']))
    await shell('bob', null, chatBob).call({ command: 'echo bob' })
    expect(net().strictAllowlist).toBe(true)
    expect([...runs.values()].at(-1)!.spec.full).toBeFalsy()
    expect(out(await alice().call({ command: 'blocked' }))).toContain('With Full internet only the team server')
    setFullInternet(h.ctx.db, 'alice', false)
    expect(out(await alice().call({ command: 'blocked' }))).toContain('request_sites set to every host name it needs')
  })
  test('a job keeps its once-allowed site when it waits; removing a site she allowed stops her job that started with it', async () => {
    grantUserSite(h.ctx.db, 'alice', 'kept.example.com')
    await shell('bob', null, chatBob).call({ command: 'sleep', job: true, log_name: 'first' })
    const a = asking('alice', null, chatPlain, 'once')
    expect(out(await a.tool.call({ command: 'sleep', job: true, log_name: 'later', request_sites: ['once.example.com'] }))).toContain('Queued as job later')
    expect(rows()[1]).toMatchObject({ name: 'later', state: 'waiting', once_domains: 'once.example.com' })
    finish(runIdOfRow(rows()[0]!), 0)
    await pollSrt(h.ctx)
    expect(rows()[1]).toMatchObject({ state: 'running' })
    expect(net().allowedDomains).toEqual(expect.arrayContaining(['once.example.com', 'kept.example.com']))
    // a new site does not stop it
    grantUserSite(h.ctx.db, 'alice', 'new.example.com')
    await pollSrt(h.ctx)
    expect(rows()[1]).toMatchObject({ state: 'running' })
    // removing one it started with does (her own route, at once)
    const s = await h.api('alice').call(API.removeMyDevEnvSite, { body: { host: 'kept.example.com' } })
    expect(s.sites.map((x) => x.host)).toEqual(['new.example.com'])
    expect(rows()[1]).toMatchObject({ state: 'ended', end_reason: 'setting' })
    expect(audits('dev_env.site_removed')).toMatchObject([{ actor: 'alice', host: 'kept.example.com' }])
  })
  test('turning Full internet off stops her dev server that started with it; bob\'s run goes on', async () => {
    setFullInternet(h.ctx.db, 'alice', true)
    await alice().call({ command: 'sleep', background: true, log_name: 'web' })
    expect([...runs.values()].at(-1)!.spec.full).toBe(true)
    await h.api('alice').call(API.setMyDevEnvFullInternet, { body: { on: false } })
    expect(rows()[0]).toMatchObject({ name: 'web', state: 'ended', end_reason: 'setting' })
    expect(fullInternet(h.ctx.db, 'alice')).toBe(false)
  })
  test('her settings: list, remove, Full internet with the warning; nobody else sees or changes them', async () => {
    grantUserSite(h.ctx.db, 'alice', 'api.example.com')
    const mine = await h.api('alice').call(API.myDevEnvSites, {})
    expect(mine).toMatchObject({ state: 'on', fullInternet: false, fullAvailable: true, fullWarningVersion: 1, sites: [{ host: 'api.example.com' }] })
    expect(mine.teamSites).toContain('registry.npmjs.org')
    expect((await h.api('bob').call(API.myDevEnvSites, {})).sites).toEqual([])
    // bob cannot remove her site: he has none of that name
    await expect(h.api('bob').call(API.removeMyDevEnvSite, { body: { host: 'api.example.com' } })).rejects.toThrow()
    expect(userSites(h.ctx.db, 'alice')).toHaveLength(1)
    // on needs the warning; off does not
    await expect(h.api('alice').call(API.setMyDevEnvFullInternet, { body: { on: true } })).rejects.toThrow()
    expect((await h.api('alice').call(API.setMyDevEnvFullInternet, { body: { on: true, acceptWarning: 1 } })).fullInternet).toBe(true)
    expect(fullInternet(h.ctx.db, 'bob')).toBe(false)
    expect((await h.api('alice').call(API.setMyDevEnvFullInternet, { body: { on: false } })).fullInternet).toBe(false)
    expect(audits('dev_env.full_on').map((x) => x.actor)).toEqual(['alice'])
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'dev_env.full_off'").get()).toEqual({ n: 1 })
    // off for this person: nothing to show
    turnOnTeam({ scope: { mode: 'selected', groupIds: ['finance'], userIds: [] } })
    expect((await h.api('alice').call(API.myDevEnvSites, {})).state).toBe('off')
  })
  test('the card in a real turn: only the person who owns the turn can answer it, and then the command runs', async () => {
    const fakeTool = (d: unknown) => '@fake ' + JSON.stringify(d)
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chatPlain }, body: { content: fakeTool({ tool: 'box_shell', args: { command: 'echo reached', request_sites: ['api.example.com'] }, sayResult: true }), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
    const until = async <T,>(f: () => Promise<T | null | undefined>, what: string): Promise<T> => {
      for (let i = 0; i < 400; i++) { const v = await f(); if (v) return v; await Bun.sleep(50) }
      throw new Error(`timed out waiting for ${what}`)
    }
    const card = await until(async () => (await h.api('alice').call(API.listTurnRequests, { params: { id: chatPlain } })).items.find((x) => x.turnId === r.turnId), 'the site card')
    expect(card.request).toMatchObject({ kind: 'dev_env_site', host: 'api.example.com', command: 'echo reached' })
    const body = JSON.stringify({ kind: 'dev_env_site', requestId: card.request.requestId, decision: 'always' })
    // another person: not found (the turn is not hers), and the card stays open; she does not see it in her chats
    const other = await h.req('bob', `/api/turns/${r.turnId}/answer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    expect(other.status).toBe(404)
    expect(userSites(h.ctx.db, 'bob')).toEqual([])
    await expect(h.api('bob').call(API.listTurnRequests, { params: { id: chatPlain } })).rejects.toThrow()
    // a decision that is not one of the card's: refused
    const bad = await h.req('alice', `/api/turns/${r.turnId}/answer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'dev_env_site', requestId: card.request.requestId, decision: 'yes' }) })
    expect(bad.status).toBe(400)
    expect((await h.api('alice').call(API.listTurnRequests, { params: { id: chatPlain } })).items).toHaveLength(1)
    await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'dev_env_site', requestId: card.request.requestId, decision: 'always' } })
    const done = await until(async () => (await h.api('alice').call(API.listMessages, { params: { id: chatPlain }, query: {} })).items.find((m) => m.id === r.assistantMessage.id && m.status !== 'streaming'), 'the answer')
    expect(done.content).toContain('reached')
    expect(userSites(h.ctx.db, 'alice').map((x) => x.host)).toEqual(['api.example.com'])
    expect(net().allowedDomains).toContain('api.example.com')
  })
})

function writeTmp(t: string) { const f = path.join(devBase, `t-${newRunId()}.json`); fs.writeFileSync(f, t); return f }

describe('starts that meet (one start at a time)', () => {
  /** the fake's spawn waits for this gate: the start is slow, as with systemctl or the IMDS call */
  let open!: () => void
  const gated = () => {
    const gate = new Promise<void>((r) => { open = r })
    setSrtSystem({ ...fake, spawn: (spec: SpawnSpec) => gate.then(() => fake.spawn(spec)) } as unknown as SrtSystem, { base: devBase, id: 'mycel', plan: STARTER })
  }
  test('two polls at the same time start a waiting job once, and never end it "lost"', async () => {
    await alice().call({ command: 'sleep', job: true, log_name: 'one' })
    await shell('bob', null, chatBob).call({ command: 'sleep', job: true, log_name: 'two' })
    finish(runIdOfRow(rows()[0]!), 0)
    gated()
    const p1 = pollSrt(h.ctx), p2 = pollSrt(h.ctx)
    await Bun.sleep(20)
    open()
    await Promise.all([p1, p2])
    expect(rows().map((r) => [r.name, r.state, r.end_reason])).toEqual([['one', 'ended', 'exit'], ['two', 'running', '']])
    expect([...runs.values()].filter((r) => r.state === 'active')).toHaveLength(1)
  })
  test('a waiting job stopped while it starts: its run is stopped too, no run lives with no open row', async () => {
    await alice().call({ command: 'sleep', job: true, log_name: 'one' })
    await shell('bob', null, chatBob).call({ command: 'sleep', job: true, log_name: 'two' })
    finish(runIdOfRow(rows()[0]!), 0)
    gated()
    const p = pollSrt(h.ctx)
    await Bun.sleep(20)
    await h.api('bob').call(API.stopMyDevEnvRun, { params: { runId: String(rows()[1]!.id) } })
    open()
    await p
    expect(rows()[1]).toMatchObject({ state: 'ended', end_reason: 'stopped' })
    expect([...runs.values()].filter((r) => r.state === 'active')).toHaveLength(0)
  })
  test('a running command shows with its secrets hidden in the lists', async () => {
    gated()
    const p = alice().call({ command: 'echo hunter2' })
    await Bun.sleep(20)
    const page = await h.api('alice').call(API.devEnv, { params: { id: falconId } })
    expect(page.runs.running.map((x) => x.name)).toEqual(['echo [hidden]'])
    open()
    expect(out(await p)).toContain('Exit code 0.')
    // the run itself gets the real command
    expect([...runs.values()][0]!.spec.command.split('\n').pop()).toBe('echo hunter2')
  })
  test('the server\'s data folder is hidden from a run even outside the base folder', async () => {
    await alice().call({ command: 'echo x' })
    expect(lastSettings().filesystem.denyRead).toContain(path.resolve(h.ctx.config.dataDir))
  })
})

// ---------------- a job inside an answer that is still going (owner's report 11-22) ----------------
// "‘트리숲 홍보영상 제작’에서 부탁한 작업을 트리나가 마쳤어요." came while the answer went on: the AI's background render
// (box_shell job: true) had ended, not the request. A job's end tells nothing while its person's answer in that chat is
// queued or running; the request's notice comes when the answer ends, from how it ended.
describe('a job that ends while its answer still runs', () => {
  const TITLE = '트리숲 홍보영상 제작'
  let n = 0
  const newTurn = (chatId: string, userId = 'alice', status = 'running') => {
    const id = `turn-held-${++n}`
    h.ctx.db.query("INSERT INTO turns (id, chat_id, user_id, engine, status, started_at) VALUES (?, ?, ?, 'claude-code', ?, ?)").run(id, chatId, userId, status, new Date().toISOString())
    return id
  }
  const endTurn = (id: string, status: string, stopReason: string | null = null) =>
    h.ctx.db.query('UPDATE turns SET status = ?, ended_at = ?, stop_reason = ? WHERE id = ?').run(status, new Date().toISOString(), stopReason, id)
  const inTurn = (turnId: string, chatId = chatPlain) =>
    boxShellTool({ ctx: h.ctx, project: null, userId: 'alice', turnId, chatId, signal: new AbortController().signal, confirm: async () => null, redact: (s) => s })
  const jobNotices = () => publish.filter((p) => p.frame.data.code === 'dev_env_job')
  const noticeRows = () => h.ctx.db.query("SELECT source_id FROM dev_env_notices WHERE user_id = 'alice' ORDER BY created_at").all() as { source_id: string }[]
  const said = (f: Record<string, (t: string) => string>) => Object.values(f).map((x) => x(TITLE))
  beforeEach(() => { h.ctx.db.query('UPDATE chats SET title = ? WHERE id = ?').run(TITLE, chatPlain); h.ctx.db.query("DELETE FROM turns WHERE id LIKE 'turn-held-%'").run() })
  afterAll(() => { h.ctx.db.query("UPDATE chats SET title = '' WHERE id = ?").run(chatPlain); h.ctx.db.query("DELETE FROM turns WHERE id LIKE 'turn-held-%'").run() })

  test('no "finished" while the answer runs; one notice for the request when it ends, and only once', async () => {
    const turn = newTurn(chatPlain)
    await inTurn(turn).call({ command: 'sleep', job: true, log_name: 'hf_render' })
    finish(runIdOfRow(rows()[0]!), 0, 'render.mp4 written\n')
    await pollSrt(h.ctx)
    expect(rows()[0]).toMatchObject({ state: 'ended', exit_code: 0 })
    // the owner's case: the job ended, the answer goes on: nothing said, nothing in Activity
    expect(jobNotices()).toHaveLength(0)
    expect(noticeRows()).toHaveLength(0)
    // the tracker's poll while the answer still runs: still nothing
    tellHeldJobs(h.ctx)
    expect(jobNotices()).toHaveLength(0)
    // the AI still gets the result in the answer
    expect(runResultsForAI(h.ctx, 'alice', chatPlain).join('\n')).toContain('Job hf_render ended with exit code 0.')
    // a second job of the same answer ends too: still one notice at the end
    await inTurn(turn).call({ command: 'sleep', job: true, log_name: 'hf_render2' })
    finish(runIdOfRow(rows()[1]!), 0)
    await pollSrt(h.ctx)
    expect(jobNotices()).toHaveLength(0)
    // the answer ends with its final answer: now the request's notice, once
    endTurn(turn, 'done')
    tellHeldJobs(h.ctx, chatPlain)
    tellHeldJobs(h.ctx, chatPlain)
    tellHeldJobs(h.ctx)
    expect(jobNotices()).toHaveLength(1)
    expect(said(REQUEST_DONE)).toContain(jobNotices()[0]!.frame.data.message!)
    expect(jobNotices()[0]!.frame.data).toMatchObject({ level: 'info', link: `/c/${chatPlain}` })
    expect(noticeRows()).toEqual([{ source_id: `${REQUEST_SOURCE}${turn}:done` }])
    const item = (await h.api('alice').call(API.listNotifications, { query: {} })).items.find((i) => i.code === 'dev_env.job')!
    expect(item).toMatchObject({ link: 'chat', chatId: chatPlain, devEnv: { request: { outcome: 'done', chatTitle: TITLE } } })
    expect(item.devEnv!.job).toBeUndefined()
    // someone else's request row shows nothing of it
    expect((await h.api('bob').call(API.listNotifications, { query: {} })).items.filter((i) => i.code === 'dev_env.job')).toHaveLength(0)
  })

  test('an answer that stops says it stopped and why, never "finished"', async () => {
    const cases: [string, string | null, RequestStop][] = [['error', null, 'error'], ['done', 'tool_limit', 'limit'], ['done', 'time_limit', 'limit'], ['stopped', null, 'stopped']]
    for (const [status, stopReason, why] of cases) {
      publish.length = 0
      const turn = newTurn(chatPlain)
      await inTurn(turn).call({ command: 'sleep', job: true, log_name: `r-${n}` })
      finish(runIdOfRow(rows().at(-1)!), 0)
      await pollSrt(h.ctx)
      expect(jobNotices()).toHaveLength(0)
      endTurn(turn, status, stopReason)
      tellHeldJobs(h.ctx, chatPlain)
      expect([status, stopReason, jobNotices().length]).toEqual([status, stopReason, 1])
      const msg = jobNotices()[0]!.frame.data.message!
      expect(Object.keys(REQUEST_WHY).map((l) => requestNoticeText(l as 'ko', { outcome: 'stopped', reason: why }, TITLE))).toContain(msg)
      expect(said(JOB_DONE)).not.toContain(msg)
      expect(jobNotices()[0]!.frame.data).toMatchObject({ level: 'warn' })
      const item = (await h.api('alice').call(API.listNotifications, { query: {} })).items.find((i) => i.sourceId === `${REQUEST_SOURCE}${turn}:${why}`)!
      expect(item.devEnv!.request).toMatchObject({ outcome: 'stopped', reason: why })
    }
    expect(requestNoticeText('ko', { outcome: 'stopped', reason: 'limit' }, TITLE)).toBe(`‘${TITLE}’에서 부탁한 작업이 멈췄어요 — 한 번에 할 수 있는 단계나 시간 한도에 닿았어요. 채팅에서 이어서 부탁해 보세요.`)
  })

  test('an answer a restart cut off: the tracker\'s poll tells it (stopped: the server restarted)', async () => {
    const turn = newTurn(chatPlain)
    await inTurn(turn).call({ command: 'sleep', job: true, log_name: 'cut' })
    finish(runIdOfRow(rows()[0]!), 0)
    await pollSrt(h.ctx)
    expect(jobNotices()).toHaveLength(0)
    // what chat/runtime.ts does to a running turn at start; no turn end runs
    endTurn(turn, 'interrupted')
    tellHeldJobs(h.ctx)
    expect(jobNotices().map((p) => p.frame.data.message)).toEqual([expect.stringMatching(/./)])
    expect(Object.keys(REQUEST_WHY).map((l) => requestNoticeText(l as 'ko', { outcome: 'stopped', reason: 'restart' }, TITLE))).toContain(jobNotices()[0]!.frame.data.message!)
  })

  test('an answer that ended on a question says Trina waits, and keeps saying it after the person answers', async () => {
    const first = newTurn(chatPlain)
    await inTurn(first).call({ command: 'sleep', job: true, log_name: 'q' })
    finish(runIdOfRow(rows()[0]!), 0)
    await pollSrt(h.ctx)
    // the answer ends on a question card (chat/open-questions.ts)
    h.ctx.db.query("INSERT INTO messages (id, chat_id, role) VALUES ('msg-held', ?, 'assistant')").run(chatPlain)
    h.ctx.db.query("INSERT INTO open_questions (request_id, chat_id, message_id, turn_id, user_id, request, created_at) VALUES ('oq-held', ?, 'msg-held', ?, 'alice', '{}', ?)").run(chatPlain, first, new Date().toISOString())
    endTurn(first, 'done')
    tellHeldJobs(h.ctx, chatPlain)
    expect(Object.keys(REQUEST_WHY).map((l) => requestNoticeText(l as 'ko', { outcome: 'stopped', reason: 'question' }, TITLE))).toContain(jobNotices()[0]!.frame.data.message!)
    // the person answers: the questions close and the next answer starts (chat/runtime.ts); Activity still says it waited
    closeChatQuestions(h.ctx.db, chatPlain)
    const next = newTurn(chatPlain)
    const item = (await h.api('alice').call(API.listNotifications, { query: {} })).items.find((i) => i.sourceId.startsWith(`${REQUEST_SOURCE}${first}:`))!
    expect(item.devEnv!.request).toMatchObject({ outcome: 'stopped', reason: 'question' })
    endTurn(next, 'done')
    tellHeldJobs(h.ctx)
    expect(jobNotices()).toHaveLength(1)
    h.ctx.db.query("DELETE FROM messages WHERE id = 'msg-held'").run()
  })

  test('an answer put back in the queue for an update and run again: still the request\'s notice, not the job\'s', async () => {
    const turn = newTurn(chatPlain)
    await inTurn(turn).call({ command: 'sleep', job: true, log_name: 'requeued' })
    finish(runIdOfRow(rows()[0]!), 0)
    await pollSrt(h.ctx)
    // chat/turn.ts endBackInQueue, then the queue starts it again: its start moves past the job's end
    await Bun.sleep(5)
    h.ctx.db.query("UPDATE turns SET status = 'running', started_at = ? WHERE id = ?").run(new Date().toISOString(), turn)
    endTurn(turn, 'done')
    tellHeldJobs(h.ctx, chatPlain)
    expect(noticeRows()).toEqual([{ source_id: `${REQUEST_SOURCE}${turn}:done` }])
    expect(said(REQUEST_DONE)).toContain(jobNotices()[0]!.frame.data.message!)
  })

  test('a job that ends after its answer ended keeps its own notice (the AI ended its answer while it ran)', async () => {
    const turn = newTurn(chatPlain)
    await inTurn(turn).call({ command: 'sleep', job: true, log_name: 'after' })
    endTurn(turn, 'done')
    finish(runIdOfRow(rows()[0]!), 0)
    await pollSrt(h.ctx)
    expect(jobNotices()).toHaveLength(1)
    expect(said(JOB_DONE)).toContain(jobNotices()[0]!.frame.data.message!)
    expect(noticeRows()).toEqual([{ source_id: String(rows()[0]!.id) }])
    // and nothing more at the next poll
    tellHeldJobs(h.ctx)
    expect(jobNotices()).toHaveLength(1)
  })

  test('another person\'s answer in a different chat does not hold it', async () => {
    newTurn(chatErin, 'erin')
    await alice({ project: null, chat: chatPlain }).call({ command: 'sleep', job: true, log_name: 'free' })
    finish(runIdOfRow(rows()[0]!), 0)
    await pollSrt(h.ctx)
    expect(jobNotices()).toHaveLength(1)
  })
})
