// Windows: the exe is a console program (Chrome and the AI apps talk to it over stdin and stdout), so a double-click
// opens a console window. In setup mode it lets go of that window at once (FreeConsole: the window closes when no
// program uses it); the installer's own windows follow. Elsewhere, or when it cannot, nothing happens.
export function hideConsole(): void {
  if (process.platform !== 'win32') return
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { dlopen, FFIType } = require('bun:ffi') as typeof import('bun:ffi')
    const k = dlopen('kernel32.dll', { FreeConsole: { args: [], returns: FFIType.i32 } })
    k.symbols.FreeConsole()
  } catch { /* the window stays: the setup works the same */ }
}
