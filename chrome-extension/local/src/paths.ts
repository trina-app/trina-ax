// Where the local program keeps its few files (docs/decisions/20261201-chrome-standalone-local-mcp.md,
// docs/decisions/20261202-chrome-local-installer.md):
//   Mac, Linux (setup command, Mac installer)  ~/.trina-chrome/            0700, this OS user's only
//     bin/trina-chrome                         the program
//     run/<8 hex>.sock                         one socket per browser profile whose extension is connected now (0600)
//   Linux package                              the program is /opt/trina-chrome/trina-chrome (root's); the rest as above
//   Windows                                    %LOCALAPPDATA%\trina-chrome\  (the person's own folder: only they can open it)
//     bin\trina-chrome.exe                     the program
//     host\com.mycel.chrome_local.json         the helper's manifest the registry points the browsers at
//     run\<8 hex>.json                         one file per connected profile: its named pipe and token
//   everywhere                                 dev (after `install --dev`), state.json (the AI apps set up for this
//                                              person), setup.log (what the last setup changed)
// No other settings: the site settings live in each profile's extension.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHROME_LOCAL_DIR, CHROME_LOCAL_LINUX_DIR } from '../../../shared/src/chrome-local'
import { chromeExtensionIds } from '../../../shared/src/chrome-native'
import { chromeEnv, type ChromeEnv } from '../../../desktop/src/common/chrome-profiles'

export interface Paths {
  base: string
  bin: string
  run: string
  program: string
  devFlag: string
  /** Windows: the helper's manifest folder (the registry names the file in it); elsewhere unused */
  host: string
  state: string
  log: string
  /** the program was installed by a Linux package (root's file, not ours to replace or delete) */
  packaged?: true
}

export type Sys = 'darwin' | 'linux' | 'win32'
export const sysOf = (p: string = process.platform): Sys => (p === 'win32' ? 'win32' : p === 'darwin' ? 'darwin' : 'linux')

/** the program's file name on this system */
export const programName = (sys: Sys) => (sys === 'win32' ? 'trina-chrome.exe' : 'trina-chrome')

/** The person's own folder for the program: ~/.trina-chrome, or %LOCALAPPDATA%\trina-chrome on Windows. */
export function baseFor(home: string = os.homedir(), sys: Sys = sysOf(), env: NodeJS.ProcessEnv = process.env): string {
  if (sys !== 'win32') return path.join(home, CHROME_LOCAL_DIR)
  const local = env.LOCALAPPDATA && path.win32.isAbsolute(env.LOCALAPPDATA) ? env.LOCALAPPDATA : path.win32.join(home, 'AppData', 'Local')
  return path.win32.join(local, 'trina-chrome')
}

export function pathsFor(home: string = os.homedir(), sys: Sys = sysOf(), env: NodeJS.ProcessEnv = process.env): Paths {
  return pathsIn(baseFor(home, sys, env), sys)
}

/** The program's own folder when it runs from where setup put it (the helper Chrome starts, the MCP an AI app starts): it
 * keeps using that folder, whatever HOME the process that started it has. A Linux package's program (/opt/…) uses the
 * running person's ~/.trina-chrome for everything but itself. */
export function pathsOfProgram(execPath: string = process.execPath, sys: Sys = sysOf(), home: string = os.homedir(), env: NodeJS.ProcessEnv = process.env): Paths | null {
  const p = sys === 'win32' ? path.win32 : path.posix
  const bin = p.dirname(execPath)
  const base = p.dirname(bin)
  if (sys === 'win32') return p.basename(bin).toLowerCase() === 'bin' && p.basename(base).toLowerCase() === 'trina-chrome' ? pathsIn(base, sys) : null
  if (sys === 'linux' && bin === CHROME_LOCAL_LINUX_DIR) return { ...pathsIn(path.join(home, CHROME_LOCAL_DIR), sys), program: execPath, packaged: true }
  return p.basename(bin) === 'bin' && p.basename(base) === CHROME_LOCAL_DIR ? pathsIn(base, sys) : null
}

/** The program runs as this person's own install: from their folder (baseFor: ~/.trina-chrome, %LOCALAPPDATA%\trina-chrome)
 * or as the Linux package. Only then may it point their AI apps and their browsers at itself: a copy run from anywhere
 * else (a QA folder, an unpacked build) would otherwise repoint the person's real entries to a file that goes away
 * (QA 2026-12-11: ~/.codex/config.toml took a throwaway copy's path through the extension's local.setupApps). */
export function ownInstall(p: Pick<Paths, 'base' | 'packaged'>, home: string = os.homedir(), sys: Sys = sysOf(), env: NodeJS.ProcessEnv = process.env): boolean {
  if (p.packaged) return true
  const x = sys === 'win32' ? path.win32 : path.posix
  // the running program's path comes resolved through links (/tmp → /private/tmp, a linked HOME, a junction), HOME as set
  const real = (f: string) => {
    if (sys !== sysOf()) return x.resolve(f)
    try { return fs.realpathSync.native(f) } catch { /* not made yet */ }
    try { return x.join(fs.realpathSync.native(x.dirname(f)), x.basename(f)) } catch { return x.resolve(f) }
  }
  const a = real(p.base)
  const b = real(baseFor(home, sys, env))
  return sys === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function pathsIn(base: string, sys: Sys): Paths {
  const p = sys === 'win32' ? path.win32 : path.posix
  return {
    base,
    bin: p.join(base, 'bin'),
    run: p.join(base, 'run'),
    program: p.join(base, 'bin', programName(sys)),
    devFlag: p.join(base, 'dev'),
    host: p.join(base, 'host'),
    state: p.join(base, 'state.json'),
    log: p.join(base, 'setup.log'),
  }
}

/** A folder only this OS user can open: made 0700 when missing; refused when it is a symlink (or, on Windows, a
 * junction) or another user's; its mode tightened to 0700 when it is ours but looser. On Windows the person's
 * %LOCALAPPDATA% already belongs to them alone. */
export function privateDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const st = fs.lstatSync(dir)
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`${dir} is not a folder of its own`)
  if (process.platform === 'win32') return
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) throw new Error(`${dir} belongs to another user`)
  if ((st.mode & 0o077) !== 0) fs.chmodSync(dir, 0o700)
}

/** the public dev id is let in only after `install --dev` (tests and development) */
export const devAllowed = (p: Paths) => fs.existsSync(p.devFlag)
export const extensionIds = (p: Paths) => chromeExtensionIds(devAllowed(p))

/** The browsers' folders and programs; the MYCEL_CHROME_DATA_DIRS / MYCEL_CHROME_BINARIES overrides (a test's own
 * browser) only after `install --dev`. */
export const browserEnv = (p: Paths): ChromeEnv => chromeEnv(devAllowed(p))

/** a short random name */
export const randomHex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('')

/** This installation of the program (docs/decisions/20261204-chrome-profile-auto-on.md): made once by install (kept
 * over an update), gone with Remove (the folder goes). A profile that kept "allow all sites" from an earlier installation
 * drops its grants when the id differs. null: the folder cannot be written. */
export function installId(p: Paths, make = true): string | null {
  const f = path.join(p.base, 'install-id')
  try { const v = fs.readFileSync(f, 'utf8').trim(); if (/^[0-9a-f]{32}$/.test(v)) return v } catch { /* not made yet */ }
  if (!make) return null
  try { privateDir(p.base); const v = randomHex(16); fs.writeFileSync(f, `${v}\n`, { mode: 0o600, flag: 'wx' }); return v } catch {
    try { const v = fs.readFileSync(f, 'utf8').trim(); return /^[0-9a-f]{32}$/.test(v) ? v : null } catch { return null }
  }
}
