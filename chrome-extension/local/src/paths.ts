// Where the local program keeps its few files (docs/decisions/20261201-chrome-standalone-local-mcp.md):
//   ~/.trina-chrome/          0700, this OS user's only
//     bin/trina-chrome        the program (the setup command puts it here)
//     run/<8 hex>.sock        one socket per browser profile whose extension is connected now (0600)
//     dev                     present only after `install --dev` (tests): the public dev extension id is let in
// Nothing else: no log, no settings (the site settings live in each profile's extension).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHROME_LOCAL_DIR } from '../../../shared/src/chrome-local'
import { chromeExtensionIds } from '../../../shared/src/chrome-native'
import { chromeEnv, type ChromeEnv } from '../../../desktop/src/common/chrome-profiles'

export interface Paths { base: string; bin: string; run: string; program: string; devFlag: string }

export function pathsFor(home: string = os.homedir()): Paths {
  const base = path.join(home, CHROME_LOCAL_DIR)
  return pathsIn(base)
}

/** The program's own folder when it runs from ~/.trina-chrome/bin (the helper Chrome starts, the MCP an AI app starts):
 * it keeps using the folder it was installed into, whatever HOME the process that started it has. */
export function pathsOfProgram(execPath: string = process.execPath): Paths | null {
  const bin = path.dirname(execPath)
  const base = path.dirname(bin)
  return path.basename(bin) === 'bin' && path.basename(base) === CHROME_LOCAL_DIR ? pathsIn(base) : null
}

function pathsIn(base: string): Paths {
  return { base, bin: path.join(base, 'bin'), run: path.join(base, 'run'), program: path.join(base, 'bin', 'trina-chrome'), devFlag: path.join(base, 'dev') }
}

/** A folder only this OS user can open: made 0700 when missing; refused when it is a symlink or another user's; its mode
 * tightened to 0700 when it is ours but looser. */
export function privateDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const st = fs.lstatSync(dir)
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`${dir} is not a folder of its own`)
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
