// The web address card showed its address twice: in the question (for apps that show no details, the Chrome side panel)
// and in the 주소 block with the marked parts (QA 0.47.1-dev). The card shows the question without that paragraph
// (components/chat/AskCard.tsx questionShown).
import { describe, expect, test } from 'bun:test'
import { questionShown } from '../../src/components/chat/AskCard'

describe('questionShown', () => {
  const url = 'https://httpbin.org/anything/c2fsyxj5ltk4nzy1ndmy'
  test('a paragraph that only repeats a shown detail goes; the rest stays', () => {
    expect(questionShown(`The AI wants to open this page.\n\n${url}\n\nPart of this address is long.`, [{ label: 'Address', text: url }])).toBe('The AI wants to open this page.\n\nPart of this address is long.')
  })
  test('the question has the address as written, the detail decoded: the same address', () => {
    const enc = 'https://example.org/%ED%95%9C%EA%B8%80/c2fsyxj5ltk4nzy1ndmy'
    expect(questionShown(`The AI wants to open this page.\n\n${enc}`, [{ label: 'Address', text: decodeURIComponent(enc) }])).toBe('The AI wants to open this page.')
  })
  test('no detail, a folded detail, or nothing that repeats one: the question as it is', () => {
    const q = `The AI wants to open this page.\n\n${url}`
    expect(questionShown(q)).toBe(q)
    expect(questionShown(q, [{ label: 'Address', text: url, hidden: true }])).toBe(q)
    expect(questionShown(q, [{ label: 'Address', text: 'https://other.example/' }])).toBe(q)
    // never the whole question
    expect(questionShown(url, [{ label: 'Address', text: url }])).toBe(url)
  })
})
