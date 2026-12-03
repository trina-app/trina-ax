// Windows: who serves a helper's named pipe (re-audit 2026-12-03 P2-2; the same check as the desktop app's Go helper,
// desktop/native/term/pair_windows.go). Bun's own pipe client cannot be opened at identification level, so before a
// session connects it opens the pipe once itself through kernel32 with SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION
// (the server cannot act as this user on this handle), asks for the serving process (GetNamedPipeServerProcessId) and
// compares that process's user with this one's. Nothing is written on this handle.
//
// 'other': the server runs as another user, or it could not be looked at (no server pid, a process this user may not
// open or whose token it may not read: exactly what another user's process is), as the Go helper decides: the session
// does not connect. 'unknown' only when the check cannot be made at all (no bun:ffi) or the pipe cannot be opened (busy,
// or gone): the session goes on, and the handshake (peers.ts) still sends nothing before the server proves it knows
// the token. The decision (ownerOf) is unit-tested with a fake API; the kernel32 calls are not run in CI.
import type { Pointer } from 'bun:ffi'
import type { Sys } from './paths'

export type PipeOwner = 'mine' | 'other' | 'unknown'

const GENERIC_READ = 0x80000000
const GENERIC_WRITE = 0x40000000
const OPEN_EXISTING = 3
const SECURITY_SQOS_PRESENT = 0x00100000
const SECURITY_IDENTIFICATION = 0x00010000
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
const TOKEN_QUERY = 0x0008
const TOKEN_USER_CLASS = 1
const INVALID_HANDLE = 0xffffffffffffffffn

export type Api = {
  open(name: string): bigint
  close(h: bigint): void
  serverPid(h: bigint): number
  processUser(pid: number | null): { sid: Pointer; buf: Uint8Array } | null
  equal(a: Pointer, b: Pointer): boolean
}

let api: Api | null | undefined

async function load(): Promise<Api | null> {
  if (api !== undefined) return api
  try {
    const { dlopen, FFIType, ptr } = await import('bun:ffi')
    const k32 = dlopen('kernel32.dll', {
      CreateFileW: { args: [FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.u64], returns: FFIType.u64 },
      CloseHandle: { args: [FFIType.u64], returns: FFIType.i32 },
      GetNamedPipeServerProcessId: { args: [FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
      OpenProcess: { args: [FFIType.u32, FFIType.i32, FFIType.u32], returns: FFIType.u64 },
      GetCurrentProcess: { args: [], returns: FFIType.u64 },
    })
    const adv = dlopen('advapi32.dll', {
      OpenProcessToken: { args: [FFIType.u64, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
      GetTokenInformation: { args: [FFIType.u64, FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
      IsValidSid: { args: [FFIType.ptr], returns: FFIType.i32 },
      EqualSid: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    })
    const k = k32.symbols
    const a = adv.symbols
    const asBig = (v: unknown) => BigInt(v as number | bigint)
    api = {
      open(name) {
        const w = Buffer.from(`${name}\0`, 'utf16le')
        return asBig(k.CreateFileW(ptr(w), (GENERIC_READ | GENERIC_WRITE) >>> 0, 0, null, OPEN_EXISTING, SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, 0n))
      },
      close(h) { k.CloseHandle(h) },
      serverPid(h) {
        const out = new Uint32Array(1)
        return k.GetNamedPipeServerProcessId(h, ptr(out)) ? out[0]! : 0
      },
      processUser(pid) {
        // null: this process
        let proc = 0n
        if (pid === null) proc = asBig(k.GetCurrentProcess())
        else {
          proc = asBig(k.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid))
          if (proc === 0n) return null
        }
        try {
          const tok = new BigUint64Array(1)
          if (!a.OpenProcessToken(proc, TOKEN_QUERY, ptr(tok))) return null
          try {
            const buf = new Uint8Array(512)
            const len = new Uint32Array(1)
            if (!a.GetTokenInformation(tok[0]!, TOKEN_USER_CLASS, ptr(buf), buf.length, ptr(len))) return null
            // TOKEN_USER { SID_AND_ATTRIBUTES User { PSID Sid; DWORD Attributes } }: the SID's address first; it points
            // into the same buffer, which is kept alive with it
            const sid = Number(new DataView(buf.buffer).getBigUint64(0, true)) as Pointer
            if (!sid || !a.IsValidSid(sid)) return null
            return { sid, buf }
          } finally { k.CloseHandle(tok[0]!) }
        } finally { if (pid !== null) k.CloseHandle(proc) }
      },
      equal(x, y) { return !!a.EqualSid(x, y) },
    }
  } catch {
    api = null
  }
  return api
}

/** The decision, given the calls (pure: tests/unit/chrome-local-windows.test.ts). Once the pipe is open, anything
 * that cannot be checked is 'other' (review of #1001: another user's process is what fails to open). */
export function ownerOf(w: Api, name: string): PipeOwner {
  let h = 0n
  try { h = w.open(name) } catch { return 'unknown' }
  if (h === INVALID_HANDLE || h === 0n) return 'unknown'
  try {
    const pid = w.serverPid(h)
    if (!pid) return 'other'
    const me = w.processUser(null)
    const them = w.processUser(pid)
    if (!me || !them) return 'other'
    return w.equal(me.sid, them.sid) ? 'mine' : 'other'
  } catch {
    return 'other'
  } finally {
    try { w.close(h) } catch { /* closed */ }
  }
}

/** Who serves the pipe `name` (Windows only; elsewhere 'unknown': a Unix socket is in a folder only this user opens) */
export async function pipeOwner(name: string, sys: Sys): Promise<PipeOwner> {
  if (sys !== 'win32' || process.platform !== 'win32') return 'unknown'
  const w = await load()
  return w ? ownerOf(w, name) : 'unknown'
}
