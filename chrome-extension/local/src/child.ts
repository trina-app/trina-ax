// Every program the local program starts goes through here (re-audit 2026-12-03 P2-1). The Windows installer is
// double-clicked in Downloads, so that is its working folder; cmd.exe running an npm `.cmd` shim looks for `node` in
// the working folder first, and a `node.exe` planted there ran. So each child gets:
//   - a working folder nobody else can write: System32 on Windows, `/` elsewhere;
//   - PATH with absolute entries only (an empty or relative entry means the working folder);
//   - on Windows NoDefaultCurrentDirectoryInExePath=1, so cmd.exe and CreateProcess never look in the working folder.
// main.ts also sets the last two for the whole process on Windows and leaves the working folder (hardenProcess), so a
// program started elsewhere (the browser, from desktop/src/common/chrome-profiles.ts) is covered too. Programs are
// always named by their full path. tests/unit/chrome-local-windows.test.ts checks that no other file of
// chrome-extension/local/src imports node:child_process.
import { execFileSync, spawn, spawnSync, type ExecFileSyncOptions, type SpawnOptions, type SpawnSyncOptions } from 'node:child_process'
import path from 'node:path'
import { sysOf, type Sys } from './paths'

/** Windows' own folder (never a relative SystemRoot) */
export const windowsRoot = (env: NodeJS.ProcessEnv = process.env) => (env.SystemRoot && path.win32.isAbsolute(env.SystemRoot) ? env.SystemRoot : 'C:\\Windows')

/** a working folder only the system's administrators can write */
export const safeCwd = (sys: Sys = sysOf(), env: NodeJS.ProcessEnv = process.env) => (sys === 'win32' ? path.win32.join(windowsRoot(env), 'System32') : '/')

/** a child's environment: PATH without empty or relative entries; on Windows, never the working folder for programs */
export function childEnv(sys: Sys = sysOf(), env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env }
  const p = sys === 'win32' ? path.win32 : path.posix
  const sep = sys === 'win32' ? ';' : ':'
  for (const k of Object.keys(out)) {
    const v = out[k]
    if (k.toUpperCase() !== 'PATH' || typeof v !== 'string') continue
    out[k] = v.split(sep).filter((x) => { const t = x.trim().replace(/^"(.*)"$/, '$1'); return !!t && p.isAbsolute(t) }).join(sep)
  }
  if (sys === 'win32') out.NoDefaultCurrentDirectoryInExePath = '1'
  return out
}

/** the options every child gets on top of the caller's */
export function childOptions<T extends { env?: NodeJS.ProcessEnv }>(o: T, sys: Sys = sysOf()): T & { cwd: string; env: NodeJS.ProcessEnv; windowsHide: true } {
  return { ...o, cwd: safeCwd(sys, o.env ?? process.env), env: childEnv(sys, o.env ?? process.env), windowsHide: true }
}

export interface ChildApi {
  execFileSync: typeof execFileSync
  spawnSync: typeof spawnSync
  spawn: typeof spawn
}
const real: ChildApi = { execFileSync, spawnSync, spawn }

export function execSafe(file: string, args: string[], o: ExecFileSyncOptions = {}, sys: Sys = sysOf(), via: ChildApi = real) {
  return via.execFileSync(file, args, childOptions(o, sys))
}
export function spawnSyncSafe(file: string, args: string[], o: SpawnSyncOptions = {}, sys: Sys = sysOf(), via: ChildApi = real) {
  return via.spawnSync(file, args, childOptions(o, sys))
}
export function spawnSafe(file: string, args: string[], o: SpawnOptions = {}, sys: Sys = sysOf(), via: ChildApi = real) {
  return via.spawn(file, args, childOptions(o, sys))
}

/** Windows: the whole process leaves its working folder (Downloads, for the installer) and never runs a program from
 * the working folder; children inherit both */
export function hardenProcess(sys: Sys = sysOf(), env: NodeJS.ProcessEnv = process.env, chdir: (d: string) => void = process.chdir): void {
  if (sys !== 'win32') return
  env.NoDefaultCurrentDirectoryInExePath = '1'
  try { chdir(safeCwd(sys, env)) } catch { /* every child gets its own working folder anyway */ }
}
