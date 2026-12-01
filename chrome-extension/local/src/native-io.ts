import { StringDecoder } from 'node:string_decoder'

// Chrome's native messaging framing on stdin/stdout: each message is a 4-byte length in this computer's byte order and
// that many bytes of UTF-8 JSON. Chrome takes at most 1 MB per message from a host; it may send a host larger ones (a
// screenshot in a result), up to MAX_IN here.
export const MAX_OUT = 1024 * 1024
export const MAX_IN = 64 * 1024 * 1024

/** Encode one message (null: too large for Chrome to take) */
export function frame(m: unknown): Buffer | null {
  const body = Buffer.from(JSON.stringify(m), 'utf8')
  if (body.length > MAX_OUT) return null
  const head = Buffer.alloc(4)
  head.writeUInt32LE(body.length, 0)
  return Buffer.concat([head, body])
}

/** A reader that turns stdin chunks into messages; `onMessage` gets each parsed one, `onEnd` when the stream ended or
 * broke (a message too large, or not JSON: Chrome never sends either) */
export class FrameReader {
  private buf: Buffer = Buffer.alloc(0)
  constructor(private onMessage: (m: unknown) => void, private onEnd: () => void) {}
  push(chunk: Buffer) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk
    for (;;) {
      if (this.buf.length < 4) return
      const n = this.buf.readUInt32LE(0)
      if (n > MAX_IN) return this.onEnd()
      if (this.buf.length < 4 + n) return
      const body = this.buf.subarray(4, 4 + n)
      this.buf = this.buf.subarray(4 + n)
      let m: unknown
      try { m = JSON.parse(body.toString('utf8')) } catch { return this.onEnd() }
      this.onMessage(m)
    }
  }
}

/** Newline-separated JSON on a socket: one object per line, a line past `max` closes the reader */
export class LineReader {
  private buf = ''
  /** a character split across two chunks stays whole (Korean page text) */
  private dec = new StringDecoder('utf8')
  constructor(private onLine: (m: unknown) => void, private onTooLong: () => void, private max = 70 * 1024 * 1024) {}
  push(chunk: Buffer | string) {
    this.buf += typeof chunk === 'string' ? chunk : this.dec.write(chunk)
    for (;;) {
      const i = this.buf.indexOf('\n')
      if (i < 0) { if (this.buf.length > this.max) { this.buf = ''; this.onTooLong() } return }
      const line = this.buf.slice(0, i)
      this.buf = this.buf.slice(i + 1)
      if (!line.trim()) continue
      try { this.onLine(JSON.parse(line)) } catch { /* not JSON: skipped */ }
    }
  }
}
