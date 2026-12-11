// Installing a catalog tool on the team server (docs/AGENTS/plan/20261210-1714-team-cli-tools.md section 2).
//
// The download and the unpacking or `npm ci` happen in an srt run of their own (the install profile): network only to
// the source's hosts, the only writable folder a staging folder of this install, no team folder, no data/ or secrets/,
// no token (a tool has none yet). Then the server, outside the sandbox, checks what the run left: the archive's sha256
// against the pin, or the lockfile against the reviewed one; a tree with no link out of it, no setuid or setgid bit,
// no device, FIFO or socket, and within the size cap. Only then is it renamed into
// <base>/devenv/team-tools/<id>/<version> (the server account's; a run account only reads it) and `current` switched.
// `npm ci --ignore-scripts` never runs an install script, and `npm audit signatures` checks the registry signatures and
// provenance attestations of what it installed. Finally `<tool> --version` runs once in a run with no network.
//
// Where runs are an account of their own (axrun, docs/decisions/20261202-devenv-run-account.md), mycel-ctl devenv-acl
// must learn team-tools/.staging (write) and team-tools/<id> (read) before this works on the systemd path; the files a
// run account wrote are then copied, not renamed, into place. That is part of the run path (PR 2); the Docker direct
// path runs as the server account and needs neither.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DENIED_NAMES, DENIED_RANGES, devenvPaths, devPlatform, hostLists, RUN_ID_RE, serverFilesOutsideBase, SRT_PATHS, type DevPlatform, type ScopeLimits } from '../srt/config'
import type { SrtSystem } from '../srt/system'
import { catalogEntry, LOCKS_DIR, pinOf, type CatalogEntry, type Pin, type ToolPlatform } from './catalog'

/** at most this much unpacked per installed version (InstallContext.maxToolBytes overrides it) */
export const MAX_TOOL_BYTES = 400 * 1024 * 1024
/** all team tools together (InstallContext.maxAllBytes overrides it) */
export const MAX_ALL_BYTES = 2048 * 1024 * 1024
/** one install run: the download, the unpacking or npm ci and the signature check */
export const INSTALL_LIMITS: ScopeLimits = { cpus: 1, memoryMiB: 1024, pids: 256, runtimeMaxSec: 15 * 60 }
export const SMOKE_LIMITS: ScopeLimits = { cpus: 0.5, memoryMiB: 512, pids: 64, runtimeMaxSec: 60 }

/** run-wrap's exit file: the command's exit code (the same reading as runner.ts readExit, without its imports) */
export function readExit(file: string): number | null {
  let t = ''
  try { t = fs.readFileSync(file, 'utf8').slice(0, 16).trim() } catch { return null }
  if (!/^\d{1,3}$/.test(t)) return null
  const n = Number(t)
  return n <= 255 ? n : null
}

const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
const VERSION_RE = /^\d+\.\d+\.\d+$/

/** A catalog tool's id, or a throw: every path below is built from it, and Remove deletes `tool(id)` */
const catalogId = (id: string) => {
  if (!catalogEntry(id)) throw new Error(`not a catalog tool: ${String(id).slice(0, 40)}`)
  return id
}

export const teamToolPaths = (base: string) => {
  const root = path.join(devenvPaths(base).root, 'team-tools')
  return {
    root,
    /** staging folders of installs in progress (one per install run; removed after) */
    staging: path.join(root, '.staging'),
    tool: (id: string) => path.join(root, catalogId(id)),
    version: (id: string, version: string) => {
      if (!VERSION_RE.test(version)) throw new Error(`not a pinned version: ${version.slice(0, 40)}`)
      return path.join(root, catalogId(id), version)
    },
    current: (id: string) => path.join(root, catalogId(id), 'current'),
  }
}

/** Which tool platform this server is, or null when the catalog has none for it. */
export function toolPlatform(arch: string = process.arch, platform: string = process.platform): ToolPlatform | null {
  if (platform !== 'linux') return null
  return arch === 'x64' ? 'linux-x64' : arch === 'arm64' ? 'linux-arm64' : null
}

/** The program of an installed version, relative to its folder. */
export function binOf(e: CatalogEntry, pin: Pin, platform: ToolPlatform): string {
  return e.source.type === 'npm' ? e.source.bin : path.join('pkg', e.source.bin(pin.version, platform))
}

export interface InstallSettingsInput { base: string; id: string; teamRoot: string; staging: string; tmp: string; hosts: readonly string[]; platform?: DevPlatform }

/** srt settings of an install run: read and write only its staging folder and TMPDIR, reach only `hosts`. */
export function installSettings(i: InstallSettingsInput) {
  const host = hostLists(i.platform ?? devPlatform())
  return {
    filesystem: {
      denyRead: [...new Set([i.base, i.teamRoot, ...serverFilesOutsideBase(i.id), ...host.denied])],
      allowRead: [...new Set([i.staging, i.tmp, ...host.read])],
      allowWrite: [i.staging, i.tmp],
      denyWrite: [] as string[],
    },
    network: {
      allowedDomains: [...i.hosts],
      deniedDomains: [...DENIED_NAMES],
      deniedResolvedAddresses: [...DENIED_RANGES],
      allowLocalBinding: false,
      strictAllowlist: true,
    },
    mandatoryDenySearchDepth: 3,
  }
}

/** What is wrong with an install run's settings (empty = good). */
export function installSettingsProblems(s: ReturnType<typeof installSettings>, i: InstallSettingsInput): string[] {
  const out: string[] = []
  const host = hostLists(i.platform ?? devPlatform())
  if (!s.filesystem.denyRead.includes(i.base)) out.push('the base folder is not hidden')
  if (!s.filesystem.denyRead.includes(i.teamRoot)) out.push('the team folder is not hidden')
  for (const w of s.filesystem.allowWrite) if (w !== i.staging && w !== i.tmp) out.push(`writable: ${w}`)
  for (const r of s.filesystem.allowRead) if (r !== i.staging && r !== i.tmp && !host.read.includes(r)) out.push(`readable: ${r}`)
  if (s.network.strictAllowlist !== true) out.push('the network is not a strict allowlist')
  for (const h of s.network.allowedDomains) if (!i.hosts.includes(h)) out.push(`an unlisted host: ${h}`)
  for (const r of DENIED_RANGES) if (!s.network.deniedResolvedAddresses.includes(r)) out.push(`a denied range is missing: ${r}`)
  return out
}

/** The shell line of an install run (srt -c). Every value comes from the catalog and its pin, quoted anyway. */
export function installCommand(e: CatalogEntry, pin: Pin, platform: ToolPlatform): string {
  if (e.source.type === 'npm') {
    return [
      'set -eu',
      'cd "$TRINA_STAGE"',
      'npm ci --ignore-scripts --omit=dev --no-audit --no-fund --loglevel=error',
      'npm audit signatures',
    ].join('\n')
  }
  const asset = pin.assets?.[platform]
  if (!asset) throw new Error(`no ${platform} archive pinned for ${e.id}`)
  return [
    'set -eu',
    'cd "$TRINA_STAGE"',
    `curl -fsSL --proto '=https' --max-filesize ${MAX_TOOL_BYTES} -o archive.tar.gz ${sq(asset.url)}`,
    // the pinned sha256 before anything reads the archive (the server checks it again after the run)
    `echo ${sq(`${asset.sha256}  archive.tar.gz`)} | sha256sum -c --quiet -`,
    'mkdir pkg',
    // no owner, no permissions beyond the umask's, no absolute names, nothing outside pkg
    'tar -xzf archive.tar.gz -C pkg --no-same-owner --no-same-permissions --no-overwrite-dir',
  ].join('\n')
}

export interface TreeProblem { path: string; why: string }

/** Walks an unpacked tree with lstat: no link that points out of it, no setuid or setgid bit, nothing but files,
 * folders and links; and its size. */
export function checkTree(root: string, maxBytes: number = MAX_TOOL_BYTES): { bytes: number; problems: TreeProblem[] } {
  const problems: TreeProblem[] = []
  let bytes = 0
  const real = fs.realpathSync(root)
  const walk = (dir: string) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name)
      const st = fs.lstatSync(p)
      if (st.isSymbolicLink()) {
        const target = fs.readlinkSync(p)
        const to = path.resolve(path.dirname(p), target)
        if (path.isAbsolute(target) || !(to === real || to.startsWith(real + path.sep))) problems.push({ path: path.relative(real, p), why: `a link out of the tree (${target})` })
        continue
      }
      if (st.mode & 0o6000) problems.push({ path: path.relative(real, p), why: 'a setuid or setgid bit' })
      if (st.isDirectory()) { walk(p); continue }
      if (!st.isFile()) { problems.push({ path: path.relative(real, p), why: 'not a file, folder or link' }); continue }
      bytes += st.size
      if (bytes > maxBytes) { problems.push({ path: path.relative(real, p), why: `over ${Math.round(maxBytes / (1 << 20))} MB unpacked` }); return }
    }
  }
  walk(real)
  return { bytes, problems }
}

const sha256File = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')

/** Checks what an install run left in staging, outside the sandbox. Returns the folder to move into place. */
export function verifyStaging(e: CatalogEntry, pin: Pin, platform: ToolPlatform, staging: string, maxBytes = MAX_TOOL_BYTES): { dir: string; bytes: number } {
  if (e.source.type === 'npm') {
    const lock = path.join(staging, 'package-lock.json')
    if (sha256File(lock) !== pin.lockSha256) throw new Error(`${e.id}: the lockfile changed during the install`)
    for (const f of fs.readdirSync(staging)) if (!['package.json', 'package-lock.json', 'node_modules'].includes(f)) fs.rmSync(path.join(staging, f), { recursive: true, force: true })
  } else {
    const archive = path.join(staging, 'archive.tar.gz')
    const want = pin.assets?.[platform]?.sha256
    if (!want || sha256File(archive) !== want) throw new Error(`${e.id}: the downloaded archive does not match the pinned sha256`)
    fs.rmSync(archive)
  }
  const { bytes, problems } = checkTree(staging, maxBytes)
  if (problems.length) throw new Error(`${e.id}: the installed files are not safe to keep: ${problems.slice(0, 5).map((p) => `${p.path}: ${p.why}`).join('; ')}`)
  const bin = path.join(staging, binOf(e, pin, platform))
  const st = fs.lstatSync(bin, { throwIfNoEntry: false })
  if (!st) throw new Error(`${e.id}: the program ${binOf(e, pin, platform)} is not in the install`)
  return { dir: staging, bytes }
}

/** Makes the tree read-only for everyone but its owner (the server account): folders 0755, files 0644 or 0755. */
export function sealTree(root: string) {
  const walk = (p: string) => {
    const st = fs.lstatSync(p)
    if (st.isSymbolicLink()) return
    if (st.isDirectory()) { fs.chmodSync(p, 0o755); for (const n of fs.readdirSync(p)) walk(path.join(p, n)); return }
    fs.chmodSync(p, st.mode & 0o111 ? 0o755 : 0o644)
  }
  walk(root)
}

export interface InstallContext {
  base: string
  /** the install id (<ID>): the slice name and the server's own files */
  id: string
  teamRoot: string
  system: SrtSystem
  platform?: ToolPlatform | null
  /** how long a run may take before it is stopped */
  timeoutMs?: number
  /** a run's id (tests) */
  runId?: () => string
  maxToolBytes?: number
  maxAllBytes?: number
}

export interface RunResult { code: number | null; stdout: string; stderr: string }

/** One srt run in a profile of this file: waits for its end, returns its exit code and output tails. */
export async function runOnce(ctx: InstallContext, o: { runId: string; settings: object; env: Record<string, string>; cwd: string; command: string; writable: string[]; limits: ScopeLimits }): Promise<RunResult> {
  if (!RUN_ID_RE.test(o.runId)) throw new Error('a run needs its run id')
  const d = devenvPaths(ctx.base)
  fs.mkdirSync(d.run, { recursive: true, mode: 0o700 })
  const settingsFile = path.join(d.run, `${o.runId}.json`)
  const stdoutFile = path.join(d.run, `${o.runId}.tool.out`), stderrFile = path.join(d.run, `${o.runId}.tool.err`), exitFile = path.join(d.run, `${o.runId}.tool.exit`)
  fs.writeFileSync(settingsFile, JSON.stringify(o.settings), { mode: 0o600, flag: 'wx' })
  for (const f of [stdoutFile, stderrFile]) fs.writeFileSync(f, '', { mode: 0o600, flag: 'wx' })
  try {
    const sp = await ctx.system.spawn({ runId: o.runId, id: ctx.id, cwd: o.cwd, env: o.env, limits: o.limits, exitFile, settingsFile, command: o.command, stdoutFile, stderrFile, writable: o.writable })
    const timeout = ctx.timeoutMs ?? o.limits.runtimeMaxSec * 1000
    const done = await Promise.race([sp.exited.then(() => true), Bun.sleep(timeout).then(() => false)])
    if (!done) { await ctx.system.stop(o.runId, sp.pid); await Promise.race([sp.exited, Bun.sleep(5000)]) }
    await ctx.system.forget(o.runId)
    const tail = (f: string) => { try { const s = fs.readFileSync(f, 'utf8'); return s.length > 8000 ? s.slice(-8000) : s } catch { return '' } }
    return { code: done ? readExit(exitFile) : null, stdout: tail(stdoutFile), stderr: tail(stderrFile) }
  } finally {
    for (const f of [settingsFile, stdoutFile, stderrFile, exitFile, `${exitFile}.tmp`]) { try { fs.rmSync(f, { force: true }) } catch {} }
  }
}

const rid = () => { const a = 'abcdefghijklmnopqrstuvwxyz0123456789'; return [...crypto.randomBytes(16)].map((b) => a[b % 36]).join('') }

function installEnv(home: string, tmp: string, stage: string): Record<string, string> {
  return {
    PATH: `${path.dirname(SRT_PATHS.node)}:/usr/local/bin:/usr/bin:/bin`,
    HOME: home, TMPDIR: tmp, CLAUDE_CODE_TMPDIR: tmp, TRINA_STAGE: stage,
    NODE_USE_ENV_PROXY: '1', LANG: 'C.UTF-8', TERM: 'dumb', CI: '1',
    npm_config_cache: path.join(tmp, '.npm'), npm_config_update_notifier: 'false', npm_config_fund: 'false',
  }
}

/** Sum of the installed versions of every tool (the 2 GB cap). */
export function installedBytes(base: string): number {
  const root = teamToolPaths(base).root
  if (!fs.existsSync(root)) return 0
  let n = 0
  for (const id of fs.readdirSync(root)) {
    if (id.startsWith('.')) continue
    for (const v of fs.readdirSync(path.join(root, id))) {
      if (!VERSION_RE.test(v)) continue
      try { n += checkTree(path.join(root, id, v), Number.MAX_SAFE_INTEGER).bytes } catch {}
    }
  }
  return n
}

/** Installs the catalog's pinned version of `e`; returns its folder and size. Throws an Error in words on failure;
 * nothing half-made is left behind. */
export async function installTool(ctx: InstallContext, e: CatalogEntry, pin: Pin | null = pinOf(e.id)): Promise<{ dir: string; version: string; bytes: number }> {
  if (!pin) throw new Error(`${e.id} has no pinned version`)
  const platform = ctx.platform === undefined ? toolPlatform() : ctx.platform
  if (!platform) throw new Error('This server cannot run CLI tools yet (Linux x64 or arm64 only).')
  const p = teamToolPaths(ctx.base)
  const dest = p.version(e.id, pin.version)
  const maxTool = ctx.maxToolBytes ?? MAX_TOOL_BYTES
  if (fs.existsSync(dest)) {
    // an earlier install of this version: checked again (links, setuid bits, size, the program) before it is used
    const { bytes, problems } = checkTree(dest, maxTool)
    if (problems.length || !fs.lstatSync(path.join(dest, binOf(e, pin, platform)), { throwIfNoEntry: false })) throw new Error(`${e.id}: the installed ${pin.version} is not safe to use; remove it and add the tool again`)
    switchCurrent(ctx.base, e.id, pin.version)
    return { dir: dest, version: pin.version, bytes }
  }
  const runId = (ctx.runId ?? rid)()
  const staging = path.join(p.staging, `${e.id}-${runId}`)
  const stage = path.join(staging, 'stage'), home = path.join(staging, 'home'), tmp = path.join(devenvPaths(ctx.base).runTmp, runId)
  for (const d of [p.staging, stage, home, tmp]) fs.mkdirSync(d, { recursive: true, mode: 0o700 })
  try {
    if (e.source.type === 'npm') {
      const lockDir = path.join(LOCKS_DIR, e.id)
      if (sha256File(path.join(lockDir, 'package-lock.json')) !== pin.lockSha256) throw new Error(`${e.id}: the committed lockfile does not match its pin`)
      fs.copyFileSync(path.join(lockDir, 'package.json'), path.join(stage, 'package.json'))
      fs.copyFileSync(path.join(lockDir, 'package-lock.json'), path.join(stage, 'package-lock.json'))
    }
    const input: InstallSettingsInput = { base: ctx.base, id: ctx.id, teamRoot: ctx.teamRoot, staging, tmp, hosts: e.installHosts, platform: 'linux' }
    const settings = installSettings(input)
    const bad = installSettingsProblems(settings, input)
    if (bad.length) throw new Error(`the install's sandbox settings are wrong: ${bad.join('; ')}`)
    const r = await runOnce(ctx, { runId, settings, env: installEnv(home, tmp, stage), cwd: stage, command: installCommand(e, pin, platform), writable: [staging, tmp], limits: INSTALL_LIMITS })
    if (r.code !== 0) throw new Error(`${e.id}: the install failed (exit ${r.code ?? 'timeout'}): ${(r.stderr || r.stdout).trim().split('\n').slice(-3).join(' | ').slice(0, 500)}`)
    if (e.source.type === 'npm' && !/verified registry signature/i.test(r.stdout + r.stderr)) throw new Error(`${e.id}: npm audit signatures did not confirm the registry signatures`)
    const { bytes } = verifyStaging(e, pin, platform, stage, maxTool)
    // the program starts at all, with no network and nothing writable but its TMPDIR
    const smokeId = (ctx.runId ?? rid)()
    const smokeTmp = path.join(devenvPaths(ctx.base).runTmp, smokeId)
    fs.mkdirSync(smokeTmp, { recursive: true, mode: 0o700 })
    try {
      const sInput: InstallSettingsInput = { ...input, tmp: smokeTmp, hosts: [] }
      const sSettings = installSettings(sInput)
      sSettings.filesystem.allowWrite = [smokeTmp]
      const v = await runOnce(ctx, { runId: smokeId, settings: sSettings, env: { ...installEnv(smokeTmp, smokeTmp, stage), ...e.fixedEnv }, cwd: smokeTmp, command: `${sq(path.join(stage, binOf(e, pin, platform)))} --version`, writable: [smokeTmp], limits: SMOKE_LIMITS })
      if (v.code !== 0 || !(v.stdout + v.stderr).includes(pin.version)) throw new Error(`${e.id}: the installed program does not start (exit ${v.code}): ${(v.stderr + v.stdout).trim().slice(-600)}`)
    } finally { fs.rmSync(smokeTmp, { recursive: true, force: true }) }
    if (installedBytes(ctx.base) + bytes > (ctx.maxAllBytes ?? MAX_ALL_BYTES)) throw new Error(`${e.id}: the team's CLI tools would use more than ${Math.round((ctx.maxAllBytes ?? MAX_ALL_BYTES) / (1 << 20))} MB`)
    sealTree(stage)
    fs.mkdirSync(p.tool(e.id), { recursive: true, mode: 0o755 })
    fs.renameSync(stage, dest)
    switchCurrent(ctx.base, e.id, pin.version)
    return { dir: dest, version: pin.version, bytes }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

/** Points <tool>/current at a version, atomically (a new link renamed over the old one). */
export function switchCurrent(base: string, id: string, version: string) {
  const p = teamToolPaths(base)
  const link = p.current(id)
  const next = `${link}.${process.pid}.${Date.now()}`
  fs.symlinkSync(version, next)
  fs.renameSync(next, link)
}

/** Removes a tool's every version and its link. */
export function uninstallTool(base: string, id: string) {
  fs.rmSync(teamToolPaths(base).tool(id), { recursive: true, force: true })
}
