// The two zips of the folder sync (docs/decisions/20261202-folder-sync.md, "Desktop app"): the app writes the zip of a
// send, and reads the zip of a receive (GET /api/sync/:id/changes, server/src/routes/sync.ts).
//
// - Send: stored entries only (no compression), UTF-8 names, a Unix mode per entry (made by Unix: the server reads the
//   exec bit from it), the CRC and the sizes in the local header, no zip64. The server's reader (server/src/sync/zip.ts
//   readSendZip) refuses anything else; tests/unit/e-folder-sync.test.ts sends this zip through it.
// - Receive: read from a file on disk through its central directory, one entry at a time (never the whole zip in
//   memory). Stored or deflate (the server streams deflate with data descriptors: the central directory has the real
//   sizes). Refused: zip64, encryption, an entry over its cap, an entry that inflates to more or less than it says or
//   fails its CRC, and a name that is not UTF-8.
import fs from 'node:fs'
import zlib from 'node:zlib'

const crc32 = (b: Uint8Array): number => (zlib as unknown as { crc32: (d: Uint8Array) => number }).crc32(b) >>> 0

export interface ZipIn { name: string; data: Uint8Array; exec: boolean }

/** A zip of stored entries (see the header). */
export function storedZip(entries: readonly ZipIn[]): Buffer {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let off = 0
  for (const e of entries) {
    const name = Buffer.from(e.name.normalize('NFC'), 'utf8')
    const data = Buffer.from(e.data.buffer, e.data.byteOffset, e.data.byteLength)
    const crc = crc32(data)
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(0x0800, 6)
    lh.writeUInt16LE(0, 8)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(data.length, 18)
    lh.writeUInt32LE(data.length, 22)
    lh.writeUInt16LE(name.length, 26)
    parts.push(lh, name, data)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    // made by Unix (3), version 2.0
    ch.writeUInt16LE((3 << 8) | 20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(0x0800, 8)
    ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(data.length, 20)
    ch.writeUInt32LE(data.length, 24)
    ch.writeUInt16LE(name.length, 28)
    // a regular file, its mode in the high 16 bits
    ch.writeUInt32LE(((0o100000 | (e.exec ? 0o755 : 0o644)) << 16) >>> 0, 38)
    ch.writeUInt32LE(off, 42)
    central.push(ch, name)
    off += 30 + name.length + data.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(off, 16)
  return Buffer.concat([...parts, cd, end])
}

/** The size of a stored zip of these entries, before it is made (to cut a send into parts). */
export const storedZipSize = (entries: readonly { name: string; size: number }[]) =>
  22 + entries.reduce((n, e) => n + 76 + 2 * Buffer.byteLength(e.name.normalize('NFC')) + e.size, 0)

export class BadReceive extends Error { constructor(why: string) { super(why); this.name = 'BadReceive' } }

interface Central { name: string; method: number; flags: number; crc: number; csize: number; usize: number; local: number }

const UTF8 = new TextDecoder('utf-8', { fatal: true })

/**
 * The entries of a zip file, read through its central directory. `max(name)`: the largest real size an entry of that
 * name may have. `maxEntries`: at most this many. Throws BadReceive.
 */
export function* readZipFile(file: string, o: { max: (name: string) => number; maxEntries: number }): Generator<{ name: string; data: Buffer }> {
  const fd = fs.openSync(file, 'r')
  try {
    const size = fs.fstatSync(fd).size
    const read = (at: number, n: number): Buffer => {
      const b = Buffer.alloc(n)
      let got = 0
      while (got < n) {
        const k = fs.readSync(fd, b, got, n - got, at + got)
        if (k <= 0) break
        got += k
      }
      if (got !== n) throw new BadReceive('the zip ends too soon')
      return b
    }
    const tailLen = Math.min(size, 22 + 0xffff)
    const tail = read(size - tailLen, tailLen)
    let eocd = -1
    for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
    if (eocd < 0) throw new BadReceive('no end of central directory')
    const count = tail.readUInt16LE(eocd + 10)
    const cdSize = tail.readUInt32LE(eocd + 12)
    const cdOff = tail.readUInt32LE(eocd + 16)
    if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) throw new BadReceive('zip64')
    if (count > o.maxEntries) throw new BadReceive('too many entries')
    if (cdOff + cdSize > size) throw new BadReceive('central directory out of range')
    const cd = read(cdOff, cdSize)
    const list: Central[] = []
    let p = 0
    for (let n = 0; n < count; n++) {
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw new BadReceive('bad central directory entry')
      const flags = cd.readUInt16LE(p + 8)
      const method = cd.readUInt16LE(p + 10)
      const crc = cd.readUInt32LE(p + 16)
      const csize = cd.readUInt32LE(p + 20)
      const usize = cd.readUInt32LE(p + 24)
      const nameLen = cd.readUInt16LE(p + 28)
      const extraLen = cd.readUInt16LE(p + 30)
      const commentLen = cd.readUInt16LE(p + 32)
      const local = cd.readUInt32LE(p + 42)
      if (p + 46 + nameLen > cd.length) throw new BadReceive('bad central directory entry')
      let name: string
      try { name = UTF8.decode(cd.subarray(p + 46, p + 46 + nameLen)) } catch { throw new BadReceive('a name is not UTF-8') }
      p += 46 + nameLen + extraLen + commentLen
      if (csize === 0xffffffff || usize === 0xffffffff || local === 0xffffffff) throw new BadReceive('zip64')
      if (flags & 1) throw new BadReceive('encrypted')
      if (method !== 0 && method !== 8) throw new BadReceive(`compression method ${method}`)
      list.push({ name, method, flags, crc, csize, usize, local })
    }
    for (const e of list) {
      if (e.name.endsWith('/')) continue
      const cap = o.max(e.name)
      if (e.usize > cap) throw new BadReceive('an entry is over its size limit')
      const lh = read(e.local, 30)
      if (lh.readUInt32LE(0) !== 0x04034b50) throw new BadReceive('bad local header')
      const start = e.local + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28)
      if (start + e.csize > size) throw new BadReceive('an entry is out of range')
      const raw = read(start, e.csize)
      let data: Buffer
      if (e.method === 0) {
        if (e.csize !== e.usize) throw new BadReceive('a stored entry with two sizes')
        data = raw
      } else {
        try { data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, e.usize) }) } catch { throw new BadReceive('an entry is larger than it says, or damaged') }
      }
      if (data.length !== e.usize) throw new BadReceive('an entry is not the size it says')
      if (crc32(data) !== e.crc) throw new BadReceive('an entry fails its check sum')
      yield { name: e.name, data }
    }
  } finally {
    fs.closeSync(fd)
  }
}
