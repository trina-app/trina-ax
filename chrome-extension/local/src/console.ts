// Windows: the exe is built as a GUI program (build.ts windowsGuiSubsystem, docs/decisions/20261204-win-installer-gui-
// subsystem.md), so a double-click (the installer), Settings › Apps' uninstall and Chrome's start of the helper open no
// console window. (A console program cannot hide its window from inside: FreeConsole detaches it, but Bun 1.3's runtime
// keeps its own handles to that console open, so the window stayed for the whole setup; checked on Windows 11.)
// Chrome, the AI apps and a redirected terminal give it pipes or files, which it writes to as before. Typed in a
// terminal without a redirect it has no console of its own: it attaches to that terminal's console and writes there.

/** The terminal to write to when the program was typed in one and its output is not redirected (Windows); null:
 * process.stdout as it is (another system, a pipe or a file, or no terminal at all: a double-click) */
export function terminalOutput(): ((s: string) => void) | null {
  if (process.platform !== 'win32') return null
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { dlopen, FFIType } = require('bun:ffi') as typeof import('bun:ffi')
    const k = dlopen('kernel32.dll', {
      GetStdHandle: { args: [FFIType.i32], returns: FFIType.i64 },
      GetFileType: { args: [FFIType.i64], returns: FFIType.u32 },
      AttachConsole: { args: [FFIType.u32], returns: FFIType.i32 },
    })
    const h = k.symbols.GetStdHandle(-11) as bigint
    // FILE_TYPE_DISK (1) or FILE_TYPE_PIPE (3): redirected, stdout works as it is
    const type = h > 0n ? k.symbols.GetFileType(h) : 0
    if (type === 1 || type === 3) return null
    // ATTACH_PARENT_PROCESS: the console of the terminal that started us (none after a double-click: nothing to do)
    if (!k.symbols.AttachConsole(0xffffffff)) return null
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('node:fs') as typeof import('node:fs')
    const fd = fs.openSync('CONOUT$', 'w')
    return (s) => { try { fs.writeSync(fd, s) } catch { /* the terminal went away */ } }
  } catch { return null }
}
