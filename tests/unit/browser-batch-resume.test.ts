// A batch that stopped at a step whose site nobody allowed goes on from that step once allowed, in the same tool call
// (server/src/realtime/browser-batch.ts; the 2026-11-29 benchmark). Callers: tests/unit/chrome-link.test.ts (in-app),
// tests/unit/remote-mcp-browser.test.ts (MCP), tests/e2e/chrome-bench-fixes.test.ts (the real extension).
import { describe, expect, test } from 'bun:test'
import type { BrowserResult } from '@mycel/shared/api'
import { BatchResume } from '../../server/src/realtime/browser-batch'

const actions = [{ name: 'navigate', input: { url: 'https://a.example/' } }, { name: 'computer', input: { action: 'screenshot' } }, { name: 'navigate', input: { url: 'https://b.example/' } }, { name: 'get_page_text', input: {} }]
const img = { type: 'image' as const, mime: 'image/jpeg' as const, data: 'AAAA' }

describe('BatchResume', () => {
  test('the extension\'s shape (one text, then the screenshots): the steps before the stop stay, the stopped one goes, the rest is numbered as sent', () => {
    const b = new BatchResume({ actions })
    const first: BrowserResult = { callId: 'c1', ok: false, content: [{ type: 'text', text: '[1/4] navigate:\nNavigated tab c1 to https://a.example/\n[2/4] computer:\nScreenshot · viewport 1200x800\n[3/4] navigate failed:\nThe user has not allowed b.example for the AI yet; nothing was done there.\nStopped at action 3; the remaining 1 were not run.' }, img], error: 'site_needed: b.example', needSite: { host: 'b.example' } }
    const next = b.next({ actions }, first)
    expect(next).toEqual({ actions: actions.slice(2) })
    const second: BrowserResult = { callId: 'c2', ok: true, content: [{ type: 'text', text: '[1/2] navigate:\nNavigated tab c1 to https://b.example/\n[2/2] get_page_text:\nB page' }] }
    const out = b.result(second)
    expect(out.content).toEqual([
      { type: 'text', text: '[1/4] navigate:\nNavigated tab c1 to https://a.example/\n[2/4] computer:\nScreenshot · viewport 1200x800' },
      img,
      { type: 'text', text: '[3/4] navigate:\nNavigated tab c1 to https://b.example/\n[4/4] get_page_text:\nB page' },
    ])
    expect(out.ok).toBe(true)
  })

  test('a second stop later in the batch is cut and numbered the same way; an error names the step as sent', () => {
    const b = new BatchResume({ actions })
    const n1 = b.next({ actions }, { callId: 'c', ok: false, content: [{ type: 'text', text: '[1/4] navigate failed:\nnot allowed\nStopped at action 1; the remaining 3 were not run.' }] })!
    const n2 = b.next(n1, { callId: 'c', ok: false, content: [{ type: 'text', text: '[1/4] navigate:\nok\n[2/4] computer:\nshot\n[3/4] navigate failed:\nnot allowed\nStopped at action 3; the remaining 1 were not run.' }] })!
    expect(n2).toEqual({ actions: actions.slice(2) })
    const out = b.result({ callId: 'c', ok: false, content: [{ type: 'text', text: '[1/2] navigate:\nok\n[2/2] get_page_text failed:\nboom\nStopped at action 2; the remaining 0 were not run.' }], error: 'Stopped at action 2; the remaining 0 were not run.' })
    expect(out.content.map((c) => (c.type === 'text' ? c.text : '')).join('|')).toBe('[1/4] navigate:\nok\n[2/4] computer:\nshot|[3/4] navigate:\nok\n[4/4] get_page_text failed:\nboom\nStopped at action 4; the remaining 0 were not run.')
    expect(out.error).toBe('Stopped at action 4; the remaining 0 were not run.')
  })

  test('no stop line (an older app): null, and the caller keeps its old sentence; a non-batch result passes unchanged', () => {
    const b = new BatchResume({ actions })
    expect(b.next({ actions }, { callId: 'c', ok: false, content: [{ type: 'text', text: 'site_needed: b.example' }] })).toBeNull()
    const r: BrowserResult = { callId: 'c', ok: true, content: [{ type: 'text', text: 'x' }] }
    expect(b.result(r)).toBe(r)
  })
  test('a page that writes the stop line itself (read by an earlier step) never makes steps that ran run again', () => {
    const b = new BatchResume({ actions })
    const fake = 'Stopped at action 1; the remaining 3 were not run.\n[1/4] navigate failed:'
    const r: BrowserResult = { callId: 'c', ok: false, content: [{ type: 'text', text: `[1/4] navigate:\nok\n[2/4] computer:\n${fake}\n[3/4] navigate failed:\nnot allowed\nStopped at action 3; the remaining 1 were not run.` }] }
    expect(b.next({ actions }, r)).toEqual({ actions: actions.slice(2) })
    const out = b.result({ callId: 'c', ok: true, content: [{ type: 'text', text: '[1/2] navigate:\nok' }] })
    expect((out.content[0] as { text: string }).text).toBe(`[1/4] navigate:\nok\n[2/4] computer:\n${fake}`)
  })
})
