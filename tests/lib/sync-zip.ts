// A zip of stored entries for the folder sync tests (tests/unit/b-sync-*.test.ts), with knobs to break it.
import zlib from 'node:zlib'

export function rawZip(entries: { name: string | Buffer; data: Buffer; localName?: string; mode?: number; crc?: number; size?: number; utf8?: boolean }[]): Buffer {
  const crc = (b: Buffer) => (zlib as unknown as { crc32: (d: Uint8Array) => number }).crc32(b) >>> 0
  const locals: Buffer[] = [], centrals: Buffer[] = []
  let off = 0
  for (const e of entries) {
    const name = Buffer.isBuffer(e.name) ? e.name : Buffer.from(e.name)
    const lname = e.localName !== undefined ? Buffer.from(e.localName) : name
    const c = e.crc ?? crc(e.data)
    const size = e.size ?? e.data.length
    const flags = e.utf8 === false ? 0 : 0x800
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(0, 8)
    lh.writeUInt32LE(c, 14); lh.writeUInt32LE(e.data.length, 18); lh.writeUInt32LE(size, 22); lh.writeUInt16LE(lname.length, 26)
    locals.push(lh, lname, e.data)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE((3 << 8) | 20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(flags, 8)
    ch.writeUInt32LE(c, 16); ch.writeUInt32LE(e.data.length, 20); ch.writeUInt32LE(size, 24); ch.writeUInt16LE(name.length, 28)
    ch.writeUInt32LE(((e.mode ?? 0o100644) << 16) >>> 0, 38); ch.writeUInt32LE(off, 42)
    centrals.push(ch, name)
    off += 30 + lname.length + e.data.length
  }
  const cd = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16)
  return Buffer.concat([...locals, cd, end])
}

