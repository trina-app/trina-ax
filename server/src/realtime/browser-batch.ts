// A browser_batch that stopped at a step whose site nobody allowed yet goes on from that step once the person allows it,
// in the same tool call: the AI gets one answer with every step's result, numbered as it sent them (the 2026-11-29
// benchmark: every first "allow" cost a whole batch sent again). Both callers use it: the in-app AI (chat/tools.ts)
// and the person's MCP apps (connectors/remote-mcp/browser.ts). The steps before the stop ran and are not run again.
import type { BrowserResult } from '@mycel/shared/api'

/** what the desktop pane and the extension write when a batch stops (desktop/src/main/pane/pane.ts, chrome-extension/src/tools.ts) */
const STOPPED_AT = /Stopped at action (\d+); the remaining (\d+) were not run\./
const STEP = /^\[(\d+)\/(\d+)\] /gm

/** the last match of `re` that starts before `end` */
function lastMatch(re: RegExp, text: string, end: number): RegExpExecArray | null {
  const g = new RegExp(re.source, 'g')
  let last: RegExpExecArray | null = null
  for (let m = g.exec(text); m && m.index < end; m = g.exec(text)) { last = m; if (m[0] === '') g.lastIndex++ }
  return last
}

export class BatchResume {
  /** the results of the steps that ran before each stop */
  private before: BrowserResult['content'] = []
  /** how many of the batch's steps are behind the current call */
  private offset = 0
  private total: number

  constructor(private args: Record<string, unknown>) {
    this.total = Array.isArray(args.actions) ? args.actions.length : 0
  }

  /** The arguments that go on from the step that stopped `r`, or null when that step is not known (an older app, or
   * not a batch of the original shape): then the caller says to run the remaining steps again, as before. */
  next(current: Record<string, unknown>, r: BrowserResult): Record<string, unknown> | null {
    const actions = Array.isArray(current.actions) ? current.actions : null
    if (!actions) return null
    // the extension and the desktop pane send one text with every step's lines, then the screenshots (all of steps
    // before the stop: the stopped step did not run); a stand-in may send a text per line
    // the LAST stop line and the last line of that step before it: a page's own text (an earlier step read it) may
    // say the same words, and must never make steps that ran run again
    let at = -1, stopIdx = -1, stopPos = -1
    for (let i = r.content.length - 1; i >= 0 && stopIdx < 0; i--) {
      const c = r.content[i]!
      const m = c.type === 'text' ? lastMatch(STOPPED_AT, c.text, c.text.length) : null
      if (m) { at = Number(m[1]); stopIdx = i; stopPos = m.index }
    }
    if (at < 1 || at > actions.length) return null
    // the stopped step's own lines ("[n/m] navigate failed:" and its error) go; the steps before it stay
    const line = new RegExp(`(^|\\n)\\[${at}/${actions.length}\\] `)
    let j = stopIdx, pos = stopPos
    for (let i = stopIdx; i >= 0; i--) {
      const c = r.content[i]!
      const m = c.type === 'text' ? lastMatch(line, c.text, i === stopIdx ? stopPos : c.text.length) : null
      if (m) { j = i; pos = m.index; break }
    }
    const cut = r.content[j]!
    const head = cut.type === 'text' ? cut.text.slice(0, pos) : ''
    this.before.push(...this.renumber([...r.content.slice(0, j), ...(head.trim() ? [{ type: 'text' as const, text: head }] : []), ...r.content.slice(j + 1).filter((c) => c.type === 'image')]))
    this.offset += at - 1
    return { ...current, actions: actions.slice(at - 1) }
  }

  /** The answer of the last call with the earlier steps' results in front, numbered as the AI sent them. */
  result(r: BrowserResult): BrowserResult {
    if (!this.before.length && !this.offset) return r
    const content = [...this.before, ...this.renumber(r.content)]
    return { ...r, content, ...(r.error !== undefined ? { error: this.renumberText(r.error) } : {}) }
  }

  private renumber(content: BrowserResult['content']): BrowserResult['content'] {
    return content.map((c) => (c.type === 'text' ? { ...c, text: this.renumberText(c.text) } : c))
  }

  private renumberText(t: string): string {
    if (!this.offset) return t
    return t
      .replace(STEP, (_m, n: string) => `[${Number(n) + this.offset}/${this.total}] `)
      .replace(new RegExp(STOPPED_AT.source, 'g'), (_m, n: string, rest: string) => `Stopped at action ${Number(n) + this.offset}; the remaining ${rest} were not run.`)
  }
}
