// What the AI reads from a terminal tab: the screen as the person sees it in the dock
// (docs/decisions/20261204-terminal-screen-model.md). One headless xterm per tab (@xterm/headless 6.0.0, the xterm the
// dock draws with), fed with the same bytes as they come. A read takes only the lines it needs from the screen and its
// scrollback, so a line editor's redraws (PSReadLine, zsh, bash), cursor moves (ConPTY), carriage-return progress bars,
// wrapped long lines and a cleared screen come out as they look, not as the bytes that drew them.
// Unit-tested in tests/unit/e-term-screen.test.ts with recorded byte streams.
import { Terminal } from '@xterm/headless'

/** rows kept above the screen: the most a read asks for (terminal_read takes at most 2000 lines) */
export const SCREEN_SCROLLBACK = 2000
/** at most this many characters in one read (the end is kept) */
export const SCREEN_MAX_CHARS = 100_000
/** the first line of a read while a full-screen program (less, vim, top) has the screen */
export const ALT_SCREEN_NOTE = '[A full-screen program is open in this tab (for example less, vim or top). This is its screen as the user sees it now.]'

export class TermScreen {
  private term: Terminal
  private disposed = false
  /** reads waiting for the parser (resolved by dispose: xterm drops a write callback once disposed) */
  private waiting = new Set<() => void>()

  constructor(cols = 80, rows = 24, scrollback = SCREEN_SCROLLBACK) {
    // (the buffer is a "proposed" API in the headless build; the version is pinned and tests read it)
    this.term = new Terminal({ cols, rows, scrollback, allowProposedApi: true })
  }

  /** More output of the tab (parsed in order; a read waits for what came before it). */
  write(data: string) {
    if (this.disposed || !data) return
    // xterm throws once more than 50 MB waits to be parsed (a fast `yes` or `cat` of a huge file): that chunk is left
    // out of the screen model, never thrown into the output handler of the main process (batch 20261204a review)
    try { this.term.write(data) } catch { /* the screen catches up with what comes next */ }
  }

  resize(cols: number, rows: number) {
    if (!this.disposed) this.term.resize(Math.max(2, Math.round(cols)), Math.max(1, Math.round(rows)))
  }

  /** Every byte written so far is on the screen. */
  flushed(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    return new Promise((resolve) => {
      const done = () => { this.waiting.delete(done); resolve() }
      this.waiting.add(done)
      try { this.term.write('', done) } catch { done() }
    })
  }

  /** The last `n` lines as the person sees them: wrapped rows joined into their line, trailing spaces and the empty
   * rows below the cursor left out, at most `maxChars` characters (the end is kept). While a full-screen program has
   * the screen: that screen, under ALT_SCREEN_NOTE. */
  async lines(n: number, maxChars = SCREEN_MAX_CHARS): Promise<string> {
    await this.flushed()
    if (this.disposed) return ''
    const b = this.term.buffer.active
    const out: string[] = []
    if (b.type === 'alternate') {
      for (let y = 0; y < this.term.rows; y++) out.push((b.getLine(y)?.translateToString(true) ?? '').replace(/\s+$/, ''))
      while (out.length && !out[out.length - 1]) out.pop()
      return cap([ALT_SCREEN_NOTE, ...out.slice(-Math.max(1, n))].join('\n'), maxChars)
    }
    // the last row with something on it, the cursor's row at least
    const cursor = b.baseY + b.cursorY
    let y = b.length - 1
    while (y > cursor && !b.getLine(y)?.translateToString(true)) y--
    while (y >= 0 && out.length < n) {
      let start = y
      while (start > 0 && b.getLine(start)?.isWrapped) start--
      let s = ''
      for (let k = start; k <= y; k++) s += b.getLine(k)?.translateToString(k === y) ?? ''
      s = s.replace(/\s+$/, '')
      // (empty rows at the bottom, the cursor's own empty row too, do not count as lines)
      if (s || out.length) out.push(s)
      y = start - 1
    }
    out.reverse()
    while (out.length && !out[out.length - 1]) out.pop()
    while (out.length && !out[0]) out.shift()
    return cap(out.join('\n'), maxChars)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    for (const done of [...this.waiting]) done()
    this.term.dispose()
  }
}

const cap = (s: string, max: number) => (s.length > max ? s.slice(s.length - max) : s)
