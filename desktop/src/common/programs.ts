// Finding and starting a program the person connected (common/local-apps.ts), on each system. No Electron here, and
// every lookup goes through a `ProgramHost`, so the Windows rules are tested on any computer.
//
// Windows (docs/decisions/20261124-windows-local-apps.md):
// - A name without a path is looked for in PATH with PATHEXT's endings in order (`aside` → aside.exe, aside.cmd …),
//   never as a bare file without an ending (npm puts a sh script by that name beside its .cmd) and never in the current
//   folder.
// - .exe and .com start directly. Node refuses .cmd and .bat without a shell (CVE-2024-27980), so:
//   - an npm shim (`npx.cmd`, an npm-installed `aside.cmd`) is read, and the node.exe and script it would start are
//     started directly: no shell, so any argument reaches the program as it is;
//   - any other .cmd or .bat runs through `cmd.exe /d /s /v:off /c "…"`, and only when no argument holds what cmd
//     reads even inside quotes (" % ! ^, line breaks): such an argument is refused, never escaped (cmd's escaping is
//     not reliable: BatBadBut, 2024).
// - Anything else (.ps1, .js, .vbs …) is refused with words.
// - A listed app's own install folders (LocalAppPreset.knownPaths) are tried after PATH, and PATH is read again from the
//   registry at check time (the app's own PATH is the one it started with). A listed app that names the program it
//   expects (windowsProduct) never gets an .exe whose version information says another product: that is read from the
//   file's bytes (peProductName), never by running it (docs/decisions/20261202-local-app-known-paths.md).
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BATCH_REFUSED, BATCH_REFUSED_RE, windowsShare } from '@mycel/shared/api/local-apps'

export { windowsShare }

/** The computer a program is looked for on (tests: a fake one). */
export interface ProgramHost {
  platform: string
  env: NodeJS.ProcessEnv
  home: string
  /** a file (not a folder) is at this path */
  isFile(p: string): boolean
  /** POSIX: its mode lets it run (never asked on Windows) */
  isExecutable(p: string): boolean
  /** a small text file's content (an npm shim), null when it cannot be read or is larger than `max` bytes */
  readText(p: string, max: number): string | null
  /** Windows: the ProductName in an .exe's version information, read from its bytes (never run); null: none, or it
   * cannot be read */
  productName?(p: string): string | null
  /** Windows: the system's and then the person's Path as the registry holds them now (entries not expanded); null: not
   * read (another system, or reg.exe failed). Async: it never blocks the app's main process */
  registryPath?(): Promise<string[] | null>
  /** a folder's entries (the Start Menu search; default: the file system) */
  list?(dir: string): { name: string; dir: boolean }[]
}

export function realProgramHost(): ProgramHost {
  return {
    platform: process.platform,
    env: process.env,
    home: os.homedir(),
    isFile: (p) => { try { return fs.statSync(p).isFile() } catch { return false } },
    isExecutable: (p) => { try { return (fs.statSync(p).mode & 0o111) !== 0 } catch { return false } },
    readText: (p, max) => { try { return fs.statSync(p).size > max ? null : fs.readFileSync(p, 'utf8') } catch { return null } },
    productName: (p) => withFileReader(p, peProductName),
    registryPath: async () => (process.platform === 'win32' ? readRegistryPath(process.env) : null),
  }
}

const hostOf = (h?: Partial<ProgramHost>): ProgramHost => ({ ...realProgramHost(), ...h })
const isWin = (h: ProgramHost) => h.platform === 'win32'

/** PATHEXT's endings, lower-case, in order (Windows' own when it is not set or holds nothing usable). */
export function pathExts(env: NodeJS.ProcessEnv): string[] {
  const own = (env.PATHEXT ?? env.PathExt ?? '').split(';').map((x) => x.trim().toLowerCase()).filter((x) => /^\.[a-z0-9]{1,10}$/.test(x))
  return own.length ? [...new Set(own)] : ['.com', '.exe', '.bat', '.cmd']
}

/** A full path as Windows writes one: a drive (C:\ or C:/) or a share (\\server\share). */
const winAbsolute = (p: string) => /^[A-Za-z]:[\\/]/.test(p)

// windowsShare (shared/src/api/local-apps.ts): a share or device path is never looked at, and refused with words
export const SHARE_REFUSED = (command: string) => `${command.slice(0, 200)} is on a network share or a device path (it starts with \\\\). Only programs on this computer can be connected: copy it to a folder on this computer and use that path.`

/** The program to start: a full path as it is (`~/`, on Windows also `~\`, is the home folder), a bare name found in
 * `dirs`. null: not found. */
export function resolveProgram(command: string, dirs: string[], h?: Partial<ProgramHost>): string | null {
  return candidates(command, dirs, hostOf(h))[0] ?? null
}

/** What a listed app adds to the lookup (LocalAppPreset): its install folders' paths as written there, and the
 * ProductName its Windows .exe must have. */
export interface ProgramLookup { knownPaths?: readonly string[]; windowsProduct?: string }

/** The program a command names, as resolveProgram finds it, then (a bare name only) the listed app's known paths; on
 * Windows an .exe or .com whose version information is not `windowsProduct` is skipped (`skipped` names it). */
export function findProgram(command: string, dirs: string[], h: Partial<ProgramHost> | undefined, o: ProgramLookup = {}): { program: string | null; skipped: { path: string; product: string | null }[] } {
  const host = hostOf(h)
  const win = isWin(host)
  const bare = !command.includes('/') && !(win && command.includes('\\')) && !/^~/.test(command)
  const known = bare ? (o.knownPaths ?? []).map((k) => expandKnownPath(k, host)).filter((p): p is string => !!p) : []
  const list = [...candidates(command, dirs, host)]
  for (const k of known) {
    const ok = win ? !windowsShare(k) && host.isFile(k) : host.isFile(k) && host.isExecutable(k)
    if (ok) list.push(k)
  }
  const seen = new Set<string>()
  const skipped: { path: string; product: string | null }[] = []
  for (const p of list) {
    const id = win ? p.toLowerCase() : p
    if (seen.has(id)) continue
    seen.add(id)
    if (win && o.windowsProduct && /\.(exe|com)$/i.test(p)) {
      const product = host.productName?.(p)?.trim() ?? null
      if (product?.toLowerCase() !== o.windowsProduct.toLowerCase()) { skipped.push({ path: p, product }); continue }
    }
    return { program: p, skipped }
  }
  return { program: null, skipped }
}

/** Every file a command names, in the order they are tried (resolveProgram takes the first). */
function candidates(command: string, dirs: string[], host: ProgramHost): string[] {
  if (isWin(host)) return windowsCandidates(command, dirs, host)
  const c = command.startsWith('~/') ? path.posix.join(host.home, command.slice(2)) : command
  const runnable = (p: string) => host.isFile(p) && host.isExecutable(p)
  if (c.includes('/')) return path.posix.isAbsolute(c) && runnable(c) ? [c] : []
  return dirs.map((d) => path.posix.join(d, c)).filter(runnable)
}

function windowsCandidates(command: string, dirs: string[], host: ProgramHost): string[] {
  // a share or device path: refused before any file check (windowsShare)
  if (windowsShare(command)) return []
  const w = path.win32
  const c = /^~[\\/]/.test(command) ? w.join(host.home, command.slice(2)) : command
  const exts = pathExts(host.env)
  const own = w.extname(c).toLowerCase()
  // a name with one of PATHEXT's endings is tried as it is; otherwise each ending is added, in PATHEXT's order, and a
  // file named with another ending (tool.ps1) last, so the person hears it is not a kind Windows starts (launchFor),
  // not that it is missing
  const names = (base: string) => (own && exts.includes(own) ? [base] : [...exts.map((e) => base + e), ...(own ? [base] : [])])
  if (c.includes('\\') || c.includes('/')) {
    if (!winAbsolute(c)) return []
    const at = names(w.normalize(c)).find((p) => host.isFile(p))
    return at ? [at] : []
  }
  const out: string[] = []
  for (const d of dirs) {
    if (!winAbsolute(d) || windowsShare(d)) continue
    // the first file by PATHEXT's order in each folder, as Windows takes it
    const at = names(w.join(d, c)).find((p) => host.isFile(p))
    if (at) out.push(at)
  }
  return out
}

/** Windows' own folders for the variables that name them, when the variable is not set */
const WIN_VAR_FALLBACK: Record<string, (home: string) => string> = {
  LOCALAPPDATA: (home) => path.win32.join(home, 'AppData', 'Local'),
  APPDATA: (home) => path.win32.join(home, 'AppData', 'Roaming'),
  USERPROFILE: (home) => home,
}

/** A variable's value, its name read without case as Windows does */
function winEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const k = Object.keys(env).find((x) => x.toUpperCase() === name.toUpperCase())
  return k === undefined ? undefined : env[k]
}

/** `%NAME%` in a Windows path replaced by its value (LOCALAPPDATA, APPDATA and USERPROFILE fall back to Windows' own
 * folders). null: a variable that is not set, or a value that could make it something else than a folder on this
 * computer (a `%`, `;`, `"`, a control character, a share); the whole result must then be a full local path. */
export function expandWinVars(s: string, env: NodeJS.ProcessEnv, home: string): string | null {
  let bad = false
  const out = s.replace(/%([A-Za-z_][A-Za-z0-9_()]*)%/g, (_all, name: string) => {
    const v = winEnv(env, name) || WIN_VAR_FALLBACK[name.toUpperCase()]?.(home)
    if (!v || /[%;"\u0000-\u001f]/.test(v) || windowsShare(v)) { bad = true; return '' }
    return v
  })
  if (bad || out.includes('%')) return null
  const p = path.win32.normalize(out)
  return winAbsolute(p) && !windowsShare(p) ? p : null
}

/** A listed app's known path (LocalAppPreset.knownPaths) on this computer: `~` is the home folder, and on Windows
 * `%NAME%` its value (expandWinVars). null: it cannot be made a full local path. */
export function expandKnownPath(template: string, h?: Partial<ProgramHost>): string | null {
  const host = hostOf(h)
  if (isWin(host)) {
    const t = /^~[\\/]/.test(template) ? path.win32.join(host.home, template.slice(2)) : template
    return expandWinVars(t, host.env, host.home)
  }
  const t = template.startsWith('~/') ? path.posix.join(host.home, template.slice(2)) : template
  return path.posix.isAbsolute(t) && !/[\0\n]/.test(t) ? path.posix.normalize(t) : null
}

/** SystemRoot when it is a full local path, else C:\Windows (a program from System32 is started by its full path) */
export function systemRoot(env: NodeJS.ProcessEnv): string {
  const v = winEnv(env, 'SystemRoot') ?? winEnv(env, 'windir')
  return v && /^[A-Za-z]:\\[^%;"\u0000-\u001f]*$/.test(v) ? v : 'C:\\Windows'
}

/** The value of `Path` in what `reg query <key> /v Path` printed, or null */
export function parseRegQuery(text: string): string | null {
  const m = /^\s+Path\s+REG_(?:EXPAND_)?SZ\s+(.*?)\s*$/im.exec(text)
  return m ? m[1]! : null
}

/** One program run with a fixed argument list (no shell): its exit code (null: it did not start or timed out) and output */
export type RunFile = (file: string, args: string[], opts: { shell: false; windowsHide: true; timeout: number; maxBuffer: number }) => Promise<{ code: number | null; stdout: string }>
const runFile: RunFile = (file, args, opts) => new Promise((resolve) => {
  try {
    execFile(file, args, { ...opts, encoding: 'utf8' }, (err, stdout) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : null) : 0, stdout: String(stdout ?? '') }))
  } catch { resolve({ code: null, stdout: '' }) }
})

/** The system's and the person's Path now (the registry: a program installed after this app started adds its folder
 * there, and this app's own PATH is the one it started with). reg.exe from System32 by its full path, no shell, async
 * (never blocks the app's main process), 2 s at most per key, both keys at once. Entries are not expanded
 * (expandWinVars). reg.exe writes in the console's code page: a typed-out entry with letters outside it may not match a
 * folder and is then skipped (entries written with %USERPROFILE% and the like are read fine). */
export async function readRegistryPath(env: NodeJS.ProcessEnv, run: RunFile = runFile): Promise<string[] | null> {
  const reg = path.win32.join(systemRoot(env), 'System32', 'reg.exe')
  const keys = ['HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', 'HKCU\\Environment']
  const values = await Promise.all(keys.map(async (key) => {
    try {
      const r = await run(reg, ['query', key, '/v', 'Path'], { shell: false, windowsHide: true, timeout: 2000, maxBuffer: 256 * 1024 })
      return r.code === 0 ? parseRegQuery(r.stdout) : null
    } catch { return null }
  }))
  if (values.every((v) => v === null)) return null
  return values.flatMap((v) => (v ?? '').split(';').map((x) => x.trim()).filter(Boolean))
}

// ---------------------------------------------------------------- an .exe's version information, read, never run

/** reads `len` bytes at `off` of one file, null when the file has fewer */
export type ByteReader = (off: number, len: number) => Buffer | null

/** the most of a resource section read (version information sits in it; real ones are a few KB to a few MB) */
const RSRC_MAX = 8 * 1024 * 1024

/** `fn` with a reader of the file at `p` (null when it cannot be opened) */
export function withFileReader<T>(p: string, fn: (read: ByteReader) => T | null): T | null {
  let fd: number | null = null
  try {
    fd = fs.openSync(p, 'r')
    const size = fs.fstatSync(fd).size
    const f = fd
    return fn((off, len) => {
      if (!Number.isSafeInteger(off) || !Number.isSafeInteger(len) || off < 0 || len < 0 || off + len > size) return null
      const b = Buffer.alloc(len)
      return fs.readSync(f, b, 0, len, off) === len ? b : null
    })
  } catch { return null } finally { if (fd !== null) try { fs.closeSync(fd) } catch { /* closed */ } }
}

/** The ProductName in a PE file's (an .exe's) version information (VS_VERSIONINFO › StringFileInfo › any table ›
 * ProductName), from its resources; every offset is checked, nothing is run. null: not a PE file, or no such value. */
export function peProductName(read: ByteReader): string | null {
  const dos = read(0, 64)
  if (!dos || dos.toString('latin1', 0, 2) !== 'MZ') return null
  const pe = dos.readUInt32LE(0x3c)
  if (pe > 64 * 1024) return null
  const head = read(pe, 24)
  if (!head || head.toString('latin1', 0, 4) !== 'PE\0\0') return null
  const sections = head.readUInt16LE(6), optSize = head.readUInt16LE(20)
  if (sections === 0 || sections > 96 || optSize < 96) return null
  const opt = read(pe + 24, optSize)
  if (!opt) return null
  const magic = opt.readUInt16LE(0)
  const dd = magic === 0x10b ? 96 : magic === 0x20b ? 112 : -1
  if (dd < 0 || opt.length < dd + 24 || opt.readUInt32LE(dd - 4) < 3) return null
  const rsrcRva = opt.readUInt32LE(dd + 16), rsrcSize = opt.readUInt32LE(dd + 20)
  if (!rsrcRva || !rsrcSize) return null
  const table = read(pe + 24 + optSize, sections * 40)
  if (!table) return null
  let at = -1
  for (let i = 0; i < sections; i++) {
    const va = table.readUInt32LE(i * 40 + 12), vsize = Math.max(table.readUInt32LE(i * 40 + 8), table.readUInt32LE(i * 40 + 16)), raw = table.readUInt32LE(i * 40 + 20)
    if (rsrcRva >= va && rsrcRva < va + vsize) { at = raw + (rsrcRva - va); break }
  }
  if (at < 0) return null
  const rsrc = read(at, Math.min(rsrcSize, RSRC_MAX))
  if (!rsrc) return null
  const u16 = (o: number) => (o >= 0 && o + 2 <= rsrc.length ? rsrc.readUInt16LE(o) : -1)
  const u32 = (o: number) => (o >= 0 && o + 4 <= rsrc.length ? rsrc.readUInt32LE(o) : -1)
  // a resource directory's entry: by id (RT_VERSION = 16), or the first; its offset with the subdirectory bit
  const entry = (dir: number, id: number | null): number => {
    const named = u16(dir + 12), ids = u16(dir + 14)
    if (named < 0 || ids < 0) return -1
    for (let i = 0; i < named + ids && i < 512; i++) {
      const e = dir + 16 + i * 8
      const name = u32(e), off = u32(e + 4)
      if (name < 0 || off < 0) return -1
      if (id === null || (!(name & 0x80000000) && name === id)) return off
    }
    return -1
  }
  const sub = (off: number) => (off >= 0 && off & 0x80000000 ? off & 0x7fffffff : -1)
  const types = sub(entry(0, 16)), names = types >= 0 ? sub(entry(types, null)) : -1
  const leaf = names >= 0 ? entry(names, null) : -1
  if (leaf < 0 || leaf & 0x80000000) return null
  const dataRva = u32(leaf), dataSize = u32(leaf + 4)
  if (dataRva < 0 || dataSize < 0) return null
  const v = dataRva - rsrcRva
  if (v < 0 || v + dataSize > rsrc.length) return null
  return versionString(rsrc.subarray(v, v + dataSize), 'ProductName')
}

/** A StringFileInfo value of a VS_VERSIONINFO block, by its key */
function versionString(b: Buffer, want: string): string | null {
  const align = (o: number) => (o + 3) & ~3
  // one block: its length, its value's length and type, its key, where its value and children start
  const block = (o: number, end: number) => {
    if (o + 6 > end) return null
    const len = b.readUInt16LE(o), vlen = b.readUInt16LE(o + 2), type = b.readUInt16LE(o + 4)
    if (len < 6 || o + len > end) return null
    let k = o + 6, key = ''
    while (k + 2 <= o + len && b.readUInt16LE(k) !== 0 && key.length < 64) { key += String.fromCharCode(b.readUInt16LE(k)); k += 2 }
    const value = align(k + 2)
    return { key, end: o + len, value, vlen: type === 1 ? vlen * 2 : vlen }
  }
  const children = (p: NonNullable<ReturnType<typeof block>>, valueBytes: number) => {
    const out: NonNullable<ReturnType<typeof block>>[] = []
    let o = align(p.value + valueBytes)
    for (let n = 0; o < p.end && n < 256; n++) {
      const c = block(o, p.end)
      if (!c) break
      out.push(c)
      o = align(c.end)
    }
    return out
  }
  const root = block(0, b.length)
  if (!root || root.key !== 'VS_VERSION_INFO') return null
  for (const sfi of children(root, root.vlen)) {
    if (sfi.key !== 'StringFileInfo') continue
    for (const tbl of children(sfi, 0)) {
      for (const s of children(tbl, 0)) {
        if (s.key !== want) continue
        let text = ''
        for (let o = s.value; o + 2 <= s.end; o += 2) { const c = b.readUInt16LE(o); if (c === 0) break; text += String.fromCharCode(c) }
        return text
      }
    }
  }
  return null
}

/** How to start a program found by resolveProgram with these arguments, or why it cannot be. `verbatim`: the arguments
 * are one command line for cmd.exe as they are (Node's windowsVerbatimArguments). */
export type Launch = { file: string; args: string[]; verbatim?: true; via?: 'npm' | 'cmd'; env?: Record<string, string> } | { refused: 'unsupported' | 'unsafe_arg'; error: string }

/** what cmd.exe reads even inside "…": never passed through it (BATCH_REFUSED, the list the words say) */
const CMD_UNSAFE = BATCH_REFUSED_RE
/** what cmd.exe passes on as it is without quotes */
const CMD_PLAIN = /^[A-Za-z0-9_\-.:/\\@+~]+$/

export function launchFor(program: string, args: string[], h?: Partial<ProgramHost>): Launch {
  const host = hostOf(h)
  if (!isWin(host)) return { file: program, args }
  const ext = path.win32.extname(program).toLowerCase()
  if (ext === '.exe' || ext === '.com') return { file: program, args }
  if (ext === '.cmd' || ext === '.bat') {
    const shim = readNpmShim(program, host)
    if (shim) return { file: shim.file, args: [...shim.args, ...args], via: 'npm' }
    return cmdLaunch(program, args, host)
  }
  return { refused: 'unsupported', error: `${path.win32.basename(program)} is a ${ext || 'file without an ending'}: only .exe, .com, .cmd and .bat programs can be started on Windows` }
}

/** cmd.exe for a .cmd or .bat that is not an npm shim: `/d` (no AutoRun commands), `/v:off` (no !…! values), `/s /c`
 * with the whole line in quotes, each argument as it is or in "…". Refused: an argument (or the path) with what cmd
 * would read in it, so nothing reaches cmd that runs as something else than it reads. */
export function cmdLaunch(program: string, args: string[], host: ProgramHost): Launch {
  const bad = [program, ...args].find((a) => CMD_UNSAFE.test(a))
  if (bad !== undefined) {
    return { refused: 'unsafe_arg', error: `${path.win32.basename(program)} is a batch file, which Windows runs through cmd.exe, and a value has a character cmd.exe would read (${BATCH_REFUSED.join(' ')} or a line break), so it was not run. Pass that value another way, or use the program's .exe.` }
  }
  const q = (a: string) => (CMD_PLAIN.test(a) ? a : `"${a}"`)
  const line = [`"${program}"`, ...args.map(q)].join(' ')
  const root = host.env.SystemRoot ?? host.env.SYSTEMROOT ?? host.env.windir ?? 'C:\\Windows'
  // NoDefaultCurrentDirectoryInExePath: a command the batch file runs is never looked for in its current folder first
  return { file: path.win32.join(root, 'System32', 'cmd.exe'), args: ['/d', '/s', '/v:off', '/c', `"${line}"`], verbatim: true, via: 'cmd', env: { NoDefaultCurrentDirectoryInExePath: '1' } }
}

/** the largest shim read (npm's are under 1 KB) */
const SHIM_MAX = 16 * 1024

/**
 * An npm shim's program and script, so they start without cmd.exe: cmd-shim's (`aside.cmd`: `"%_prog%" "%dp0%\…\cli.js"
 * %*`, _prog being `%dp0%\node.exe` or `node`) and npm's own (`npx.cmd`: `"%NODE_EXE%" "%NPX_CLI_JS%" %*`). Only a
 * last line made of: the program (a variable, or a path beside the shim), paths beside the shim that exist, plain flags,
 * and `%*` at the end. Its program must be node.exe (beside the shim, or in PATH) or an .exe beside the shim. null: not
 * such a shim (it then runs through cmd.exe).
 */
export function readNpmShim(file: string, h?: Partial<ProgramHost>): { file: string; args: string[] } | null {
  const host = hostOf(h)
  const w = path.win32
  const text = host.readText(file, SHIM_MAX)
  if (!text) return null
  const dir = w.dirname(file)
  const lines = text.split(/\r?\n/).map((l) => l.trim())
  // SET "NAME=value" lines, every value in order (the IF … ELSE branches give a variable two)
  const vars = new Map<string, string[]>()
  for (const l of lines) {
    const m = /^SET\s+"([A-Za-z_][A-Za-z0-9_]*)=([^"]*)"$/i.exec(l)
    if (m) vars.set(m[1]!.toUpperCase(), [...(vars.get(m[1]!.toUpperCase()) ?? []), m[2]!])
  }
  const last = [...lines].reverse().find((l) => /(^|\s)%\*$/.test(l))
  if (!last) return null
  // the command after cmd-shim's "endLocal & goto … & ": its last part
  const cmd = last.split(/\s&\s/).pop()!.trim()
  const tokens: string[] = []
  const re = /"([^"]*)"|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(cmd))) tokens.push(m[1] ?? m[2]!)
  if (tokens.length < 2 || tokens.pop() !== '%*') return null
  const besideShim = (v: string): string | null => {
    const r = /^%~?dp0%?\\?(.*)$/i.exec(v)
    if (!r) return null
    // relative to the shim's folder (npm's global layout uses ..\ too); it must be a file that is there
    const p = w.normalize(w.join(dir, r[1]!))
    return host.isFile(p) ? p : null
  }
  // a value: a path beside the shim, or a variable's first value that is one (depth 2), or `node` in PATH
  const value = (v: string, depth = 0): string | null => {
    const at = besideShim(v)
    if (at) return at
    const ref = /^%([A-Za-z_][A-Za-z0-9_]*)%$/.exec(v)
    if (ref && depth < 2) {
      for (const x of vars.get(ref[1]!.toUpperCase()) ?? []) { const r = value(x, depth + 1); if (r) return r }
      return null
    }
    if (/^node(\.exe)?$/i.test(v)) return resolveProgram('node.exe', (host.env.PATH ?? host.env.Path ?? '').split(';').filter(Boolean), host)
    return null
  }
  const prog = value(tokens[0]!)
  if (prog && windowsShare(prog)) return null
  if (!prog || w.extname(prog).toLowerCase() !== '.exe') return null
  // the program is node.exe, or an .exe the shim names beside itself
  if (w.basename(prog).toLowerCase() !== 'node.exe' && !besideShim(tokens[0]!)) return null
  const args: string[] = []
  for (const tok of tokens.slice(1)) {
    if (/^--?[A-Za-z0-9][A-Za-z0-9_.=-]*$/.test(tok)) { args.push(tok); continue }
    const p = /^%/.test(tok) ? value(tok) : null
    if (!p) return null
    args.push(p)
  }
  return { file: prog, args }
}
