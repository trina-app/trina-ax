// The zip of a send (plan "Zip caps on real bytes"). The caps count real bytes, not what the zip says: each entry is
// inflated with a hard output cap and must come out at its declared size and CRC. Refused as a whole (nothing is
// written): more than SYNC_ENTRIES_MAX entries, an entry over SYNC_ENTRY_MAX, more than SYNC_ZIP_MAX in all, zip64,
// encryption, a damaged directory, two entries with one name, an entry whose central-directory name differs from its
// local-header name, a name that is not UTF-8, and a link or other special entry. Folder entries are ignored.
import zlib from 'node:zlib'
import { SYNC_ENTRIES_MAX, SYNC_ENTRY_MAX, SYNC_ZIP_MAX } from '@mycel/shared/api'
import { entryData, readCentral, ZipProblem } from '../files/zip-guard'

export interface SentFile { path: string; bytes: Buffer; exec: boolean }

export class BadZip extends Error { constructor(why: string) { super(why); this.name = 'BadZip' } }

const UTF8 = new TextDecoder('utf-8', { fatal: true })
const crc32 = (b: Uint8Array): number => (zlib as unknown as { crc32: (d: Uint8Array) => number }).crc32(b) >>> 0
const S_IFMT = 0o170000, S_IFREG = 0o100000, S_IFDIR = 0o040000

/** The files of a send's zip (see the header). Throws BadZip. */
export function readSendZip(zip: Uint8Array, caps = { total: SYNC_ZIP_MAX, entry: SYNC_ENTRY_MAX, entries: SYNC_ENTRIES_MAX }): SentFile[] {
  if (zip.length === 0) return []
  let entries
  try { entries = readCentral(zip, { total: caps.total, entries: caps.entries }) } catch (e) {
    throw new BadZip(e instanceof ZipProblem ? e.why : 'damaged zip')
  }
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  const seen = new Set<string>()
  const out: SentFile[] = []
  let total = 0
  for (const e of entries) {
    // the local header's name must be the central directory's name, byte for byte
    if (e.local + 30 > zip.length || v.getUint32(e.local, true) !== 0x04034b50) throw new BadZip('bad local header')
    const ln = v.getUint16(e.local + 26, true)
    const local = zip.subarray(e.local + 30, e.local + 30 + ln)
    if (local.length !== e.nameBytes.length || !local.every((b, i) => b === e.nameBytes[i])) throw new BadZip('an entry has two names')
    let name: string
    try { name = UTF8.decode(e.nameBytes) } catch { throw new BadZip('a name is not UTF-8') }
    if (seen.has(name)) throw new BadZip('two entries with one name')
    seen.add(name)
    const unix = e.madeBy === 3 ? (e.external >>> 16) & 0xffff : 0
    const type = unix & S_IFMT
    if (name.endsWith('/') || type === S_IFDIR) continue
    if (unix && type !== S_IFREG && type !== 0) throw new BadZip('a link or special entry')
    if (e.usize > caps.entry) throw new BadZip('an entry is over the size limit')
    const data = (() => { try { return entryData(zip, e) } catch { throw new BadZip('damaged entry') } })()
    let bytes: Buffer
    if (e.method === 0) {
      if (e.csize !== e.usize) throw new BadZip('stored entry with two sizes')
      bytes = Buffer.from(data)
    } else {
      try { bytes = zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, Math.min(e.usize, caps.entry)) }) } catch {
        throw new BadZip('an entry is larger than it says, or damaged')
      }
    }
    if (bytes.length !== e.usize) throw new BadZip('an entry is not the size it says')
    if (crc32(bytes) !== e.crc) throw new BadZip('an entry fails its check sum')
    total += bytes.length
    if (total > caps.total) throw new BadZip('the zip expands over the limit')
    out.push({ path: name.normalize('NFC'), bytes, exec: (unix & 0o111) !== 0 })
  }
  // two names that are one after NFC (a decomposed and a composed name)
  if (new Set(out.map((f) => f.path)).size !== out.length) throw new BadZip('two entries with one name')
  return out
}
