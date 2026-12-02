// Test helper (tests/security/files-toctou-race.test.ts): swaps two names over and over with the system's atomic
// exchange, so one of them is always there: a folder, then a link, then the folder again. Linux renameat2
// RENAME_EXCHANGE, macOS renamex_np RENAME_SWAP. Runs until it is killed. Usage: bun swap-flipper.ts <a> <b>
import { dlopen, FFIType, ptr } from 'bun:ffi'

const [a, b] = process.argv.slice(2)
if (!a || !b) throw new Error('usage: swap-flipper.ts <a> <b>')
const A = Buffer.from(a + '\0'), B = Buffer.from(b + '\0')
if (process.platform === 'darwin') {
  const L = dlopen('libSystem.B.dylib', { renamex_np: { args: [FFIType.ptr, FFIType.ptr, FFIType.u32], returns: FFIType.i32 } }).symbols
  for (;;) L.renamex_np(ptr(A), ptr(B), 2)
} else {
  const L = dlopen('libc.so.6', { renameat2: { args: [FFIType.i32, FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 } }).symbols
  for (;;) L.renameat2(-100, ptr(A), -100, ptr(B), 2)
}
