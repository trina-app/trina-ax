// The one list of system packages and downloaded programs (scripts/system/packages.json): its shape, read by bun. The
// shell scripts read it through scripts/system/packages.sh; tests/unit/system-packages.test.ts checks that both readers
// agree, that the list is well formed and that no install or image script keeps a list of its own.
//
//   bun scripts/system/packages.ts check     the list is well formed (exit 1 and the problems otherwise)
//   bun scripts/system/packages.ts linux     the Linux copy of the list (root/packages.json of a Linux bundle)
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const LIST_FILE = path.join(import.meta.dir, 'packages.json')

export type Install = 'always' | 'default' | 'on-request'
export const INSTALLS: readonly Install[] = ['always', 'default', 'on-request']
/** conditions a package may name in "when" (packages.sh pk_packages evaluates them) */
export const WHENS = ['userns-restricted'] as const
/** names packages.sh takes as a profile, so no group may have them */
export const PROFILES = ['minimal', 'default'] as const
export const PLATFORMS = ['linux-amd64', 'linux-arm64', 'darwin-arm64', 'darwin-amd64', 'any'] as const
/** the platforms an artifact must have a version, url and sha256 for: every Linux server and, for the browser, every
 * office Mac (office-install.sh) */
export const REQUIRED_PLATFORMS: Record<string, readonly string[]> = {
  'chrome-headless-shell': ['linux-amd64', 'linux-arm64', 'darwin-arm64', 'darwin-amd64'],
  node: ['linux-amd64', 'linux-arm64', 'darwin-arm64', 'darwin-amd64'],
  cpython: ['darwin-arm64', 'darwin-amd64'],
  uv: ['linux-amd64', 'linux-arm64', 'darwin-arm64', 'darwin-amd64'],
  libreoffice: ['darwin-arm64', 'darwin-amd64'],
  srt: ['any'],
  hyperframes: ['any'],
}

/** min: one floor for every system, or one per distribution ({ "debian-13": ">=V" }: a security fix that only that
 * distribution has; the others install the package with no floor) */
export interface PackageSpec { min?: string | Record<string, string>; on?: string[]; when?: (typeof WHENS)[number] }
export interface Group { install: Install; for: string; packages?: Record<string, string | PackageSpec>; remove?: string[]; artifacts?: string[]; python?: string[] }
/** revoked: versions that must not stay on a machine even when newer than the pin (a bad pin rolled back: packages.sh
 * switches back to version and removes them) */
export interface Artifact { version: string; for: string; revoked?: string[]; platforms: Record<string, { url: string; sha256: string; size: number; dir?: string }> }
/** a Python program in a venv of its own (packages.sh pk_python_install): its version, the Python it needs (">=3.N"),
 * the program in the venv's bin/, and every wheel it installs as "name==version": "sha256 sha256 ..." (one sha256 per
 * wheel a list system can use; scripts/system/python-lock.ts writes them from the project's uv.lock). A set of libraries
 * (program "python", e.g. doc-kit-mac) is no package of its own: its version is the date of its lock */
export interface PythonProgram { version: string; for: string; python: string; program: string; requirements: Record<string, string>
  /** true: the venv sees the system's site-packages (python3 -m venv --system-site-packages), for the dev environment's
   * Python: apt's libraries plus the venv's */
  systemSite?: boolean }
export interface PackageList {
  format: 1
  _about?: string[]
  distros: Record<string, { id: string; version: string; suite: string }>
  arches: string[]
  groups: Record<string, Group>
  artifacts: Record<string, Artifact>
  python?: Record<string, PythonProgram>
}

export const readList = (file = LIST_FILE): PackageList => JSON.parse(fs.readFileSync(file, 'utf8')) as PackageList

const NAME = /^[a-z0-9][a-z0-9.+-]*$/
const FLOOR = /^>=[0-9][0-9A-Za-z.+:~-]*$/
const GROUP = /^[a-z][a-z0-9-]*$/
const PY_VERSION = /^[0-9][0-9A-Za-z.!+]*$/
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)
const extra = (o: object, allowed: string[]) => Object.keys(o).filter((k) => !allowed.includes(k))

/** What is wrong with the list (empty: nothing). linux: the Linux copy (linuxList), which has no darwin platforms. */
export function listProblems(j: unknown, opts: { linux?: boolean } = {}): string[] {
  const p: string[] = []
  if (!j || typeof j !== 'object' || Array.isArray(j)) return ['the list is not a JSON object']
  const l = j as PackageList
  if (l.format !== 1) p.push(`format is ${String(l.format)}, not 1`)
  for (const k of extra(l, ['format', '_about', 'distros', 'arches', 'groups', 'artifacts', 'python'])) p.push(`unknown key ${k}`)
  // a TAB or a line break would break packages.sh's flat lines; a space would split a name
  const walk = (v: unknown, at: string): void => {
    if (typeof v === 'string') { if (/[\t\n\r]/.test(v)) p.push(`${at}: a TAB or line break`) }
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`))
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (/[\s]/.test(k)) p.push(`${at}: the key "${k}" has a space`); walk(x, `${at}.${k}`) }
  }
  walk(l, 'list')
  const distros = l.distros && typeof l.distros === 'object' ? l.distros : {}
  if (!Object.keys(distros).length) p.push('no distros')
  for (const [k, d] of Object.entries(distros)) {
    if (!d || typeof d !== 'object') { p.push(`distro ${k}: not an object`); continue }
    if (!['debian', 'ubuntu'].includes(d.id)) p.push(`distro ${k}: id ${d.id} (debian or ubuntu)`)
    if (typeof d.version !== 'string' || !/^[0-9]+(\.[0-9]+)?$/.test(d.version)) p.push(`distro ${k}: version must be a string like "13" or "24.04"`)
    if (k !== `${d.id}-${d.version}`) p.push(`distro ${k}: the key must be <id>-<version>`)
    if (typeof d.suite !== 'string' || !/^[a-z]+$/.test(d.suite)) p.push(`distro ${k}: no suite (the release's code name)`)
  }
  const arches = Array.isArray(l.arches) ? l.arches : []
  if (!arches.length || arches.some((a) => !['amd64', 'arm64'].includes(a)) || new Set(arches).size !== arches.length) p.push('arches must be amd64 and/or arm64, each once')
  const targets = new Set([...Object.keys(distros), ...Object.keys(distros).flatMap((d) => arches.map((a) => `${d}/${a}`))])
  const artifacts = l.artifacts && typeof l.artifacts === 'object' ? l.artifacts : {}
  const groups = l.groups && typeof l.groups === 'object' ? l.groups : {}
  const pythons = l.python && typeof l.python === 'object' && !Array.isArray(l.python) ? l.python : {}
  if (l.python !== undefined && pythons !== l.python) p.push('python must be an object')
  if (!Object.values(groups).some((g) => g?.install === 'always')) p.push('no group with install "always"')
  for (const [g, v] of Object.entries(groups)) {
    const at = `group ${g}`
    if (!GROUP.test(g) || (PROFILES as readonly string[]).includes(g)) p.push(`${at}: bad name (a-z, 0-9, -; not ${PROFILES.join(' or ')})`)
    if (!v || typeof v !== 'object') { p.push(`${at}: not an object`); continue }
    for (const k of extra(v, ['install', 'for', 'packages', 'remove', 'artifacts', 'python'])) p.push(`${at}: unknown key ${k}`)
    if (!INSTALLS.includes(v.install)) p.push(`${at}: install must be ${INSTALLS.join(', ')}`)
    if (typeof v.for !== 'string' || !v.for) p.push(`${at}: say what it is for ("for")`)
    if (!v.packages && !v.artifacts && !v.python) p.push(`${at}: no packages, no artifacts and no python`)
    for (const [n, s] of Object.entries(v.packages ?? {})) {
      if (!NAME.test(n)) p.push(`${at}: bad package name ${n}`)
      const spec: PackageSpec = typeof s === 'string' ? { min: s } : s
      if (typeof s !== 'string' && (!s || typeof s !== 'object' || Array.isArray(s))) { p.push(`${at}: ${n}: "" , ">=V" or an object`); continue }
      if (typeof s === 'object') for (const k of extra(s, ['min', 'on', 'when'])) p.push(`${at}: ${n}: unknown key ${k}`)
      if (typeof spec.min === 'string' && spec.min !== '' && !FLOOR.test(spec.min)) p.push(`${at}: ${n}: the floor must be ">=<version>" (dpkg), not ${spec.min}`)
      if (spec.min !== undefined && typeof spec.min !== 'string') {
        if (!spec.min || typeof spec.min !== 'object' || Array.isArray(spec.min) || !Object.keys(spec.min).length) p.push(`${at}: ${n}: "min" is ">=V" or { "<distro>": ">=V" }`)
        else for (const [d, v] of Object.entries(spec.min)) {
          if (!has(distros, d)) p.push(`${at}: ${n}: "min" names a distro the list does not have: ${d}`)
          if (typeof v !== 'string' || !FLOOR.test(v)) p.push(`${at}: ${n}: the floor for ${d} must be ">=<version>" (dpkg), not ${String(v)}`)
        }
      }
      if (spec.on !== undefined && (!Array.isArray(spec.on) || !spec.on.length || spec.on.some((o) => !targets.has(o)))) p.push(`${at}: ${n}: "on" names a distro (or distro/arch) the list does not have`)
      if (spec.when !== undefined && !(WHENS as readonly string[]).includes(spec.when)) p.push(`${at}: ${n}: unknown "when" ${spec.when}`)
    }
    for (const n of v.remove ?? []) if (!NAME.test(n)) p.push(`${at}: bad package to remove ${n}`)
    for (const a of v.artifacts ?? []) if (!has(artifacts, a)) p.push(`${at}: no artifact ${a}`)
    if (v.python !== undefined && !Array.isArray(v.python)) p.push(`${at}: python must be a list of program names`)
    for (const y of Array.isArray(v.python) ? v.python : []) {
      if (!has(pythons, y)) p.push(`${at}: no python program ${y}`)
      // a venv needs the interpreter and its venv module from apt, in the same group (a group alone must work); a Mac
      // group (name ends in -mac) has no apt: its Python is the cpython artifact, in the same group
      else if (g.endsWith('-mac')) { if (!(v.artifacts ?? []).includes('cpython')) p.push(`${at}: python program ${y} needs the artifact cpython in the group`) }
      else for (const need of ['python3', 'python3-venv']) if (!has(v.packages ?? {}, need)) p.push(`${at}: python program ${y} needs the package ${need} in the group`)
    }
    // an always group installs on every system of the list
    if (v.install === 'always') {
      for (const t of Object.keys(distros).flatMap((d) => arches.map((a) => [d, a] as const))) {
        if (!packagesFor(l, t[0], t[1], [g]).length) p.push(`${at}: no package for ${t[0]} ${t[1]}`)
      }
    }
  }
  for (const [n, a] of Object.entries(artifacts)) {
    const at = `artifact ${n}`
    if (!GROUP.test(n)) p.push(`${at}: bad name`)
    if (!a || typeof a !== 'object') { p.push(`${at}: not an object`); continue }
    for (const k of extra(a, ['version', 'for', 'revoked', 'platforms'])) p.push(`${at}: unknown key ${k}`)
    if (typeof a.version !== 'string' || !/^[0-9][0-9A-Za-z.+-]*$/.test(a.version)) p.push(`${at}: no version`)
    if (a.revoked !== undefined) {
      if (!Array.isArray(a.revoked) || a.revoked.some((v) => typeof v !== 'string' || !/^[0-9][0-9.]*$/.test(v))) p.push(`${at}: revoked must be a list of versions`)
      else if (a.revoked.includes(a.version)) p.push(`${at}: revoked names the pinned version ${a.version}`)
    }
    if (typeof a.for !== 'string' || !a.for) p.push(`${at}: say what it is for ("for")`)
    const plats = a.platforms && typeof a.platforms === 'object' ? a.platforms : {}
    for (const need of REQUIRED_PLATFORMS[n] ?? []) if (!has(plats, need) && !(opts.linux && need.startsWith('darwin-'))) p.push(`${at}: no ${need}`)
    if (!Object.keys(plats).length) p.push(`${at}: no platforms`)
    for (const [pl, f] of Object.entries(plats)) {
      const pa = `${at} ${pl}`
      if (!(PLATFORMS as readonly string[]).includes(pl)) p.push(`${pa}: unknown platform (${PLATFORMS.join(', ')})`)
      if (!f || typeof f !== 'object') { p.push(`${pa}: not an object`); continue }
      for (const k of extra(f, ['url', 'sha256', 'size', 'dir'])) p.push(`${pa}: unknown key ${k}`)
      if (typeof f.url !== 'string' || !/^https:\/\/[A-Za-z0-9./_+%@-]+$/.test(f.url)) p.push(`${pa}: the url must be https`)
      else if (typeof a.version === 'string' && !f.url.includes(a.version)) p.push(`${pa}: the url does not name version ${a.version} (a version moved without its files?)`)
      if (typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)) p.push(`${pa}: no sha256 (64 hex characters)`)
      if (!Number.isInteger(f.size) || f.size <= 0) p.push(`${pa}: no size (bytes)`)
      if (f.dir !== undefined && (typeof f.dir !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(f.dir) || f.dir.includes('..'))) p.push(`${pa}: bad dir (a folder name, no ..)`)
    }
  }
  // the Linux copy has no Mac-only artifact (linuxList)
  for (const [n, need] of Object.entries(REQUIRED_PLATFORMS)) if (!has(artifacts, n) && !(opts.linux && need.every((x) => x.startsWith('darwin-')))) p.push(`no artifact ${n}`)
  for (const [n, y] of Object.entries(pythons)) {
    const at = `python ${n}`
    if (!GROUP.test(n)) p.push(`${at}: bad name`)
    if (!y || typeof y !== 'object') { p.push(`${at}: not an object`); continue }
    for (const k of extra(y, ['version', 'for', 'python', 'program', 'requirements', 'systemSite'])) p.push(`${at}: unknown key ${k}`)
    if (y.systemSite !== undefined && y.systemSite !== true) p.push(`${at}: systemSite is true or left out`)
    if (typeof y.version !== 'string' || !PY_VERSION.test(y.version)) p.push(`${at}: no version`)
    if (typeof y.for !== 'string' || !y.for) p.push(`${at}: say what it is for ("for")`)
    if (typeof y.python !== 'string' || !/^>=3\.[0-9]+$/.test(y.python)) p.push(`${at}: python must be ">=3.N" (the oldest Python it runs on)`)
    if (typeof y.program !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(y.program)) p.push(`${at}: program must be a file name in the venv's bin/`)
    const reqs = y.requirements && typeof y.requirements === 'object' && !Array.isArray(y.requirements) ? y.requirements : null
    if (!reqs || !Object.keys(reqs).length) { p.push(`${at}: no requirements`); continue }
    for (const [r, h] of Object.entries(reqs)) {
      // exact pins only ("name==version"), and one or more sha256: pip --require-hashes refuses anything else anyway
      if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?==[0-9][0-9A-Za-z.!+]*$/.test(r)) p.push(`${at}: ${r}: a requirement is "name==version" (a normalized name)`)
      if (typeof h !== 'string' || !/^[0-9a-f]{64}( [0-9a-f]{64})*$/.test(h)) p.push(`${at}: ${r}: the sha256 of its wheels, separated by one space`)
    }
    if (y.program !== 'python' && !has(reqs, `${n}==${y.version}`)) p.push(`${at}: the requirements do not pin ${n}==${y.version} itself (a version moved without its wheels?)`)
    if (!Object.values(groups).some((g) => g?.python?.includes(n))) p.push(`${at}: no group installs it`)
  }
  return p
}

/** The groups a profile or group names stand for, in list order (packages.sh pk_groups). */
export function groupsFor(l: PackageList, names: string[]): string[] {
  return Object.entries(l.groups).filter(([g, v]) => names.includes(g)
    || (names.includes('minimal') && v.install === 'always')
    || (names.includes('default') && (v.install === 'always' || v.install === 'default'))).map(([g]) => g)
}

/** The Python programs of a profile or groups (packages.sh pk_pythons), each once, in list order. */
export function pythonsFor(l: PackageList, names: string[]): string[] {
  const out: string[] = []
  for (const g of groupsFor(l, names)) for (const y of l.groups[g]!.python ?? []) if (!out.includes(y)) out.push(y)
  return out
}

/** The requirements file pip installs a Python program from (packages.sh pk_python_requirements): one line per wheel,
 * "name==version --hash=sha256:..." with every sha256 of the list. */
export function pythonRequirements(l: PackageList, name: string): string {
  const y = l.python?.[name]
  if (!y) throw new Error(`no python program ${name}`)
  return Object.entries(y.requirements).map(([r, h]) => `${r}${h.split(' ').map((x) => ` --hash=sha256:${x}`).join('')}\n`).join('')
}

/** The apt packages for a system (packages.sh pk_packages), each once, in list order. */
export function packagesFor(l: PackageList, distro: string, arch: string, names: string[], when: { usernsRestricted?: boolean } = {}): string[] {
  const out: string[] = []
  for (const g of groupsFor(l, names)) {
    for (const [n, s] of Object.entries(l.groups[g]!.packages ?? {})) {
      const spec: PackageSpec = typeof s === 'string' ? { min: s } : s
      if (spec.on && !spec.on.some((o) => o === distro || o === `${distro}/${arch}`)) continue
      if (spec.when === 'userns-restricted' && !when.usernsRestricted) continue
      if (!out.includes(n)) out.push(n)
    }
  }
  return out
}

/** The flat lines packages.sh reads (its pk_flat, with bun or jq): the same text, for the test that compares them. */
/** a P line's floor (packages.sh): the version, or "<distro>=<version>,..." for a floor per distribution */
const floorField = (m: PackageSpec['min']) => typeof m === 'object' && m
  ? Object.entries(m).map(([d, v]) => `${d}=${v.replace(/^>=/, '')}`).join(',')
  : (m ?? '').replace(/^>=/, '')

export function flatLines(l: PackageList): string {
  const o: string[] = []
  const f = (x: unknown) => x === undefined || x === null || x === '' ? '-' : String(x)
  const t = (...a: unknown[]) => o.push(a.map(f).join('\t'))
  for (const [k, d] of Object.entries(l.distros)) t('D', k, d.id, d.version, d.suite)
  for (const a of l.arches) t('A', a)
  for (const [g, v] of Object.entries(l.groups)) {
    t('G', g, v.install)
    for (const [n, s] of Object.entries(v.packages ?? {})) {
      const p: PackageSpec = typeof s === 'string' ? { min: s } : s
      t('P', g, n, floorField(p.min), (p.on ?? []).join(','), p.when)
    }
    for (const n of v.remove ?? []) t('R', g, n)
    for (const a of v.artifacts ?? []) t('GA', g, a)
    for (const y of v.python ?? []) t('GY', g, y)
  }
  for (const [n, a] of Object.entries(l.artifacts)) for (const [p, x] of Object.entries(a.platforms)) t('F', n, p, a.version, x.url, x.sha256, x.size, x.dir)
  for (const [n, a] of Object.entries(l.artifacts)) for (const v of a.revoked ?? []) t('X', n, v)
  for (const [n, y] of Object.entries(l.python ?? {})) t('Y', n, y.version, y.python.replace(/^>=/, ''), y.program, y.systemSite ? 1 : '')
  for (const [n, y] of Object.entries(l.python ?? {})) for (const [r, h] of Object.entries(y.requirements)) t('W', n, r, h)
  return o.join('\n')
}

/** root/packages.flat of a Linux bundle: a first line with the sha256 of the list's bytes, then its flat lines. packages.sh
 * reads it with awk alone when the sha256 is the list's (pk__flat_file), so root needs neither bun nor jq. */
export function flatFile(listText: string): string {
  return `#sha256 ${createHash('sha256').update(listText).digest('hex')}\n${flatLines(JSON.parse(listText) as PackageList)}\n`
}

/** The platforms a Linux server reads (packages.sh pk_platform on Linux, and "any"). */
const LINUX_PLATFORM = (p: string) => p.startsWith('linux-') || p === 'any'
const LINUX_ABOUT = ['The Linux copy of scripts/system/packages.json, made by scripts/build-bundle.ts (packages.ts linuxList): only',
  'the platforms of a Linux server, so a change of an office Mac\'s download changes no byte here and is no root update.']

/** root/packages.json of a Linux bundle: the list without the darwin platforms of its artifacts and with a fixed _about,
 * so a Mac-only change of scripts/system/packages.json leaves the file byte for byte the same (no root release, which
 * restarts the launcher and loads the firewall again on every server: PR #164 review, question 7). Groups, packages,
 * distros, arches and revoked versions are the list's. The image builds compare a kit's root/packages.json with this
 * of their checkout (scripts/image/build.sh, build-ami.sh). */
export function linuxList(listText: string): string {
  const l = JSON.parse(listText) as PackageList
  // a Mac-only artifact (no Linux platform, e.g. cpython of a Mac team server) and the Mac groups (name ends in -mac)
  // are not in the Linux copy: a Mac-only change changes no root byte of a Linux server
  const groups = Object.fromEntries(Object.entries(l.groups).filter(([g]) => !g.endsWith('-mac')))
  // an artifact that only Mac groups list (an office Mac's fonts, platform "any") is not in it either
  const macOnly = (n: string) => Object.values(l.groups).some((g) => g.artifacts?.includes(n)) && !Object.values(groups).some((g) => g.artifacts?.includes(n))
  const artifacts = Object.fromEntries(Object.entries(l.artifacts).filter(([n]) => !macOnly(n)).map(([n, a]) =>
    [n, { ...a, platforms: Object.fromEntries(Object.entries(a.platforms).filter(([p]) => LINUX_PLATFORM(p))) }] as const).filter(([, a]) => Object.keys(a.platforms).length > 0))
  // and no Python program that only Mac groups install (doc-kit-mac)
  const python = l.python && Object.fromEntries(Object.entries(l.python).filter(([n]) => Object.values(groups).some((g) => g.python?.includes(n))))
  return `${JSON.stringify({ ...l, _about: LINUX_ABOUT, groups, artifacts, ...(python ? { python } : {}) }, null, 2)}\n`
}

if (import.meta.main) {
  const cmd = process.argv[2]
  if (cmd === 'linux') { process.stdout.write(linuxList(fs.readFileSync(process.argv[3] ?? LIST_FILE, 'utf8'))); process.exit(0) }
  if (cmd !== 'check') { console.error('usage: bun scripts/system/packages.ts check | linux [<list>]'); process.exit(2) }
  const problems = listProblems(readList())
  for (const x of problems) console.error(`packages.json: ${x}`)
  if (problems.length) process.exit(1)
  console.log('packages.json: ok')
}
