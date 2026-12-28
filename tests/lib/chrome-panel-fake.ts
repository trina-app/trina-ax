// The side panel (chrome-extension/src/panel.ts) on its own, for look and layout tests: the unpacked extension's
// panel.html in a real Chromium, with the worker, the team server and the desktop app faked inside the page (an init
// script): chrome.runtime.sendMessage answers as the worker does, fetch and WebSocket as the team's API, and
// sendNativeMessage as the desktop app (or as no app at all). No server, no AI: the screen only.
import type { BrowserContext, Page } from '@playwright/test'

export interface FakeMessage {
  id: string
  chatId: string
  role: 'user' | 'assistant'
  content: string
  attachments: { id: string; name: string; kind: string }[]
  steps: { id: string; label: string; status: 'running' | 'ok' | 'error'; tool?: string }[]
  status: string
  createdAt: string
}
export interface FakeChat { id: string; title: string; updatedAt: string; runState: 'idle' | 'queued' | 'running'; projectId: null; deletedAt: null }
export interface PanelFake {
  locale: string
  page: { title: string; url: string } | null
  chats: FakeChat[]
  messages: Record<string, FakeMessage[]>
  cards?: Record<string, { turnId: string; request: Record<string, unknown> }[]>
  /** the desktop app's answer to engine.status per engine; missing: no app (the native host is not there) */
  native?: Record<string, unknown>
}

/** The init script (runs before the panel's own code; serialised, so it uses nothing from outside). */
export function panelFakeScript(o: PanelFake) {
  if (!location.pathname.endsWith('/panel.html')) return
  const c = (globalThis as any).chrome
  const w = window as any
  w.__sent = []
  const origin = 'https://team.example'
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
  c.runtime.sendMessage = async (m: any) => {
    switch (m?.type) {
      case 'panel.status': return { linked: true, online: true, origin, team: 'Acme', user: 'Mina', label: 'Work', locale: o.locale }
      case 'panel.page': return o.page ? { ...o.page, ...(m.selection ? {} : {}) } : null
      case 'panel.signIn': return { origin, token: 'tok', expiresAt: '2099-01-01T00:00:00Z' }
      case 'panel.capture': return png
      default: return null
    }
  }
  const port = () => ({ postMessage() {}, disconnect() {}, onDisconnect: { addListener() {} }, onMessage: { addListener() {} } })
  c.runtime.connect = port
  c.runtime.sendNativeMessage = async (_h: string, m: any) => {
    const s = o.native?.[m?.engine]
    if (!s) throw new Error('Specified native messaging host not found.')
    return s
  }
  c.runtime.connectNative = port
  const get = c.storage.local.get.bind(c.storage.local)
  c.storage.local.get = async (k: any) => {
    const got = await get(k)
    if (k === 'link' || (Array.isArray(k) && k.includes('link'))) got.link = { origin, token: 'link-token', linkId: 'l1', label: 'Work', locale: o.locale }
    return got
  }
  const json = (v: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
  let n = 0
  w.fetch = async (input: any, init?: any) => {
    const u = new URL(typeof input === 'string' ? input : input.url)
    const method = (init?.method ?? 'GET').toUpperCase()
    const p = u.pathname
    let m: RegExpMatchArray | null
    if (u.origin !== origin) return new Response(null, { status: 404 })
    if (method === 'GET' && p === '/api/chats') return json({ items: o.chats })
    if (method === 'POST' && p === '/api/chats') { const chat = { id: `new-${++n}`, title: '', updatedAt: new Date().toISOString(), runState: 'idle', projectId: null, deletedAt: null }; o.chats.unshift(chat as FakeChat); return json(chat) }
    if (method === 'POST' && p === '/api/uploads') { const f = (init.body as FormData).get('name'); w.__sent.push({ upload: f }); return json({ id: `up-${++n}` }) }
    if ((m = p.match(/^\/api\/chats\/([^/]+)$/))) return json(o.chats.find((x) => x.id === m![1]) ?? { id: m[1], title: '', updatedAt: '', runState: 'idle', projectId: null, deletedAt: null })
    if ((m = p.match(/^\/api\/chats\/([^/]+)\/messages$/)) && method === 'GET') return json({ items: o.messages[m[1]!] ?? [] })
    if ((m = p.match(/^\/api\/chats\/([^/]+)\/messages$/)) && method === 'POST') {
      const body = JSON.parse(init.body)
      w.__sent.push({ chatId: m[1], ...body })
      const at = new Date().toISOString()
      const aid = `a-${++n}`
      w.__lastAssistant = aid
      return json({
        userMessage: { id: `u-${++n}`, chatId: m[1], role: 'user', content: body.content, attachments: [], steps: [], status: 'done', createdAt: at },
        assistantMessage: { id: aid, chatId: m[1], role: 'assistant', content: '', attachments: [], steps: [], status: 'streaming', createdAt: at },
      })
    }
    if ((m = p.match(/^\/api\/chats\/([^/]+)\/requests$/))) return json({ items: o.cards?.[m[1]!] ?? [] })
    // a card's answer, as the panel sends it (a test reads it in __sent)
    if (method === 'POST' && (m = p.match(/^\/api\/turns\/([^/]+)\/answer$/))) { w.__sent.push({ turnId: m[1], answer: JSON.parse(init.body) }); return json(null, 204) }
    return json(null, 204)
  }
  // the team's realtime socket: says hello; a test pushes the AI's events with window.__push(type, data)
  w.WebSocket = class { onmessage: any; onclose: any; constructor() { w.__ws = this; setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: 'hello' }) }), 20) } close() {} send() {} }
  w.__push = (type: string, data: unknown) => w.__ws?.onmessage?.({ data: JSON.stringify({ type, data }) })
}

/** Open the panel page for a window in a context that loaded the extension (with the fake) and wait for it to draw. */
export async function openFakePanel(ctx: BrowserContext, extId: string, o: PanelFake, size: { width: number; height: number }, scheme: 'light' | 'dark' = 'light'): Promise<Page> {
  const page = await ctx.newPage()
  await page.addInitScript(panelFakeScript, o)
  await page.setViewportSize(size)
  await page.emulateMedia({ colorScheme: scheme })
  await page.goto(`chrome-extension://${extId}/panel.html?window=1`)
  await page.locator('#app > *').first().waitFor()
  return page
}

const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 9, min)).toISOString()

/** A chat about a pricing page: a question, an answer with a heading, a list, a table, code and a link, after steps. */
export function pricingFixture(locale: 'ko' | 'en', native?: Record<string, unknown>): PanelFake {
  const ko = locale === 'ko'
  const chat: FakeChat = { id: 'c1', title: ko ? 'Acme 요금제 비교' : 'Acme plans compared', updatedAt: at(5), runState: 'idle', projectId: null, deletedAt: null }
  const other: FakeChat = { id: 'c2', title: ko ? '견적서 초안 다듬기' : 'Polish the quote draft', updatedAt: at(1), runState: 'idle', projectId: null, deletedAt: null }
  const answer = ko
    ? '### 요약\n이 페이지는 **Acme**의 요금제 세 가지를 비교해요. 팀이 10명이면 **Team** 요금제가 가장 맞아요.\n\n| 요금제 | 월 요금 | 사용자 | 저장 공간 |\n|---|---:|---|---|\n| Starter | $0 | 3명 | 5 GB |\n| Team | $12 | 50명 | 1 TB |\n| Business | $24 | 무제한 | 5 TB |\n\n- 연간 결제 시 **20% 할인**\n- Team부터 SSO와 감사 로그 지원\n\n견적 계산식:\n\n```\n10명 × $12 × 12개월 × 0.8 = $1,152\n```\n\n자세한 내용은 [요금 FAQ](https://acme.example/pricing#faq)를 보세요.'
    : '### Summary\nThis page compares **Acme**\'s three plans. For a team of 10, **Team** fits best.\n\n| Plan | Monthly | Users | Storage |\n|---|---:|---|---|\n| Starter | $0 | 3 | 5 GB |\n| Team | $12 | 50 | 1 TB |\n| Business | $24 | Unlimited | 5 TB |\n\n- **20% off** with yearly billing\n- SSO and audit logs from Team up\n\nThe quote:\n\n```\n10 users × $12 × 12 months × 0.8 = $1,152\n```\n\nSee the [pricing FAQ](https://acme.example/pricing#faq) for more.'
  const steps = [
    { id: 's1', label: ko ? '탭 확인' : 'Check the tabs', status: 'ok' as const, tool: 'tabs_context' },
    { id: 's2', label: ko ? '페이지 글 읽기' : 'Read the page text', status: 'ok' as const, tool: 'get_page_text' },
    { id: 's3', label: ko ? '페이지 구조 읽기' : 'Read the page', status: 'ok' as const, tool: 'read_page' },
    { id: 's4', label: ko ? '스크롤' : 'Scroll', status: 'ok' as const, tool: 'computer' },
    { id: 's5', label: ko ? '페이지 글 읽기' : 'Read the page text', status: 'ok' as const, tool: 'get_page_text' },
  ]
  return {
    locale,
    page: { title: ko ? '요금제 – Acme' : 'Pricing – Acme', url: 'https://acme.example/pricing' },
    chats: [chat, other],
    messages: {
      c1: [
        { id: 'm1', chatId: 'c1', role: 'user', content: ko ? '이 페이지 요금제를 표로 비교해 줘. 우리 팀은 10명이야.' : 'Compare the plans on this page in a table. We are 10 people.', attachments: [{ id: 'f1', name: 'page-acme.example.txt', kind: 'text' }], steps: [], status: 'done', createdAt: at(2) },
        { id: 'm2', chatId: 'c1', role: 'assistant', content: answer, attachments: [], steps, status: 'done', createdAt: at(3) },
      ],
    },
    ...(native ? { native } : {}),
  }
}

/** The desktop app's engine.status: ready, or blocked */
export const nativeReady = (engine: string) => ({ type: 'engine.status', engine, ready: true, mcp: { state: 'ready', name: 'trina-ax' } })
