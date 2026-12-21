// The answer card of AI apps (web/mcp-apps/ask-answer/view.tsx): what it reads from a tool result (only well-formed
// pictures and buttons from _meta), and what it shows per status: the answer as markdown without raw HTML, pictures,
// file chips and sources for a done answer, the buttons of a question while the team's AI asks, else the Trina link.
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { askOutOf, AskView, choicesOf, previewsOf, type AskOut } from '../../mcp-apps/ask-answer/view'

const open = () => {}
const html = (out: AskOut | null, more: Partial<Parameters<typeof AskView>[0]> = {}) => renderToStaticMarkup(<AskView out={out} question="Q4?" open={open} {...more} />)

describe('reading a tool result', () => {
  test('pictures: only data URLs of web image types', () => {
    const r = { _meta: { 'trina/previews': { 'a.png': 'data:image/png;base64,AAAA', 'b.svg': 'data:image/svg+xml;base64,AAAA', 'c.png': 'https://x.example/c.png', 'd.png': 'data:image/png;base64,AA"onload=' } } }
    expect(previewsOf(r)).toEqual({ 'a.png': 'data:image/png;base64,AAAA' })
    expect(previewsOf(null)).toEqual({})
  })
  test('buttons: only well-formed ones, at most three cards', () => {
    const ok = { request_id: 'r', question: 'Send?', token: 't', options: [{ label: 'Yes', value: 'y' }] }
    expect(choicesOf({ _meta: { 'trina/choices': [ok, { request_id: 'x' }, { ...ok, options: [{ label: 1 }] }] } })).toEqual([ok])
    expect(choicesOf({ _meta: { 'trina/choices': 'no' } })).toEqual([])
  })
  test('the result: structuredContent, else the JSON text', () => {
    expect(askOutOf({ structuredContent: { status: 'done', ask_id: 'a', answer: 'x' } })?.status).toBe('done')
    expect(askOutOf({ content: [{ type: 'text', text: '{"status":"running","ask_id":"a"}' }] })?.status).toBe('running')
  })
})

describe('the card', () => {
  test('a done answer: markdown without raw HTML, a picture, file chips, sources and the Trina link', () => {
    const s = html({ status: 'done', ask_id: 'a1', answer: '**Up 25%**\n\n<img src=x onerror=alert(1)>\n\n| a | b |\n|---|---|\n| 1 | 2 |', url: 'https://team.example/c/1',
      sources: ['shared/finance/sales.xlsx'], files: [{ path: 'users/me/chart.png', name: 'chart.png', kind: 'image', size: 10 }, { path: 'users/me/sum.pdf', name: 'sum.pdf', kind: 'pdf', size: 2048 }] },
    { previews: { 'users/me/chart.png': 'data:image/png;base64,AAAA' } })
    expect(s).toContain('<strong>Up 25%</strong>')
    expect(s).toContain('<table')
    expect(s).not.toContain('onerror')
    expect(s).toContain('src="data:image/png;base64,AAAA"')
    expect(s).toContain('sum.pdf')
    expect(s).toContain('2 KB')
    expect(s).toContain('sales.xlsx')
    expect(s).toContain('Open in Trina')
  })
  test('while the team\'s AI asks: its question and buttons; without a way to press, the Trina note', () => {
    const out: AskOut = { status: 'needs_you', ask_id: 'a1', url: 'https://team.example/c/1', reason: 'Open the url.' }
    const c = [{ request_id: 'r', question: 'Send to **finance**?', token: 't', options: [{ label: 'Send', value: 'y' }, { label: 'Do not send', value: 'n' }] }]
    const asking = html(out, { choices: c, choose: async () => null })
    expect(asking).toContain('The team&#x27;s AI asks you')
    expect(asking).toContain('<strong>finance</strong>')
    expect(asking).toContain('Do not send')
    expect(asking).not.toContain('Open the url.')
    const plain = html(out)
    expect(plain).toContain('Your OK is needed in Trina')
    expect(plain).not.toContain('Do not send')
  })
})
