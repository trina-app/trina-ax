// The side panel (docs/decisions/20261129-chrome-side-panel.md): a chat right in Chrome, about the page the person is
// on. The screen only; whose AI answers is an engine (panel-engine.ts): the team's Trina AI (panel-trina.ts) in this
// version, signed in with this profile's link (no sign-in in the profile), the same chats as the app. A turn sent here
// works in this profile, on the tab the person is on (panel-targets.ts, runs.ts hereRun). Lean: recent chats, one chat,
// the composer with "this page" and a screenshot, the AI's cards (a question, a site), Stop, and "Open in <app>" for
// everything else. All words from messages.ts (i18n.ts). Never innerHTML.
import type { PanelStatus, PageContext } from './panel-worker'
import { pageToAttach } from './panel-page'
import type { PanelCard, PanelCardAnswer, PanelChat, PanelEngine, PanelEvent, PanelMessage } from './panel-engine'
import { TrinaEngine } from './panel-trina'
import { LocalEngine } from './panel-local'
import { t, uiLanguage, useLocale } from './i18n'
import { parse, stepLine, withoutImages, type Block, type Inline } from './panel-md'

const app = document.getElementById('app')!
const trina = new TrinaEngine()
/** the engines this panel offers (a picker shows once there is more than one) */
const local = [new LocalEngine('claude-code'), new LocalEngine('codex')]
const engines: PanelEngine[] = [trina, ...local]
let engine: PanelEngine = engines[0]!

let status: PanelStatus = { linked: false, online: false }
let started = false
let chromeWindow: number | null = null
let chats: PanelChat[] = []
let chat: PanelChat | null = null
let messages: PanelMessage[] = []
let cards: PanelCard[] = []
let view: 'chat' | 'list' | 'menu' = 'chat'
let draft = ''
let aboutPage = true
let page: PageContext | null = null
let shot: { blob: Blob; name: string } | null = null
let busySending = false
let note = ''

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { cls?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  const { cls, ...rest } = props
  Object.assign(e, rest)
  if (cls) e.className = cls
  e.append(...kids)
  return e
}

const ask = <T>(msg: Record<string, unknown>) => chrome.runtime.sendMessage<T>(msg)

// ---------------------------------------------------------------- the engine's events
let unsubscribe: (() => void) | null = null
function useEngine(e: PanelEngine) {
  unsubscribe?.()
  engine = e
  unsubscribe = e.subscribe(onEvent)
}

function onEvent(e: PanelEvent) {
  switch (e.type) {
    case 'state': return render()
    case 'reload': if (chat) void openChat(chat.id, true); return
    case 'chat':
      chats = e.chat ? [e.chat, ...chats.filter((c) => c.id !== e.chatId)].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 20) : chats.filter((c) => c.id !== e.chatId)
      if (chat && e.chatId === chat.id) chat = e.chat
      return render()
    case 'cardClosed':
      cards = cards.filter((c) => c.requestId !== e.requestId)
      return renderMessages()
  }
  const chatId = e.type === 'message' ? e.message.chatId : e.chatId
  if (!chat || chatId !== chat.id) return
  switch (e.type) {
    case 'message':
      if (!messages.some((m) => m.id === e.message.id)) messages.push(e.message)
      break
    case 'delta': {
      const m = messages.find((x) => x.id === e.messageId)
      if (!m) break
      const base = e.reset ? m.content.slice(0, e.offset) : m.content
      if (e.offset <= base.length) m.content = base.slice(0, e.offset) + e.text
      break
    }
    case 'step': {
      const m = messages.find((x) => x.id === e.messageId)
      if (!m) break
      const i = m.steps.findIndex((s) => s.id === e.step.id)
      if (i >= 0) m.steps[i] = e.step; else m.steps.push(e.step)
      break
    }
    case 'done':
      if (messages.some((m) => m.id === e.message.id)) messages = messages.map((m) => (m.id === e.message.id ? e.message : m))
      else messages.push(e.message)
      break
    case 'attachments': {
      const m = messages.find((x) => x.id === e.messageId)
      if (m) m.attachments = e.attachments
      break
    }
    case 'card':
      if (!cards.some((c) => c.requestId === e.card.requestId)) cards.push(e.card)
      break
  }
  renderMessages()
}

// ---------------------------------------------------------------- chats
async function loadChats() {
  const e = engine
  try { const got = await e.recentChats(); if (engine === e) chats = got } catch { /* the list stays */ }
}

async function openChat(id: string, quiet = false) {
  const e = engine
  try {
    const got = await e.openChat(id)
    if (engine !== e) return // the person switched engines meanwhile: this answer is not for the screen
    chat = got.chat
    messages = got.messages
    cards = got.cards
    if (got.chat.shared) aboutPage = false
    view = 'chat'
  } catch {
    if (!quiet) note = t('panelOpenFailed')
  }
  render(true)
}

function newChat() {
  chat = null
  messages = []
  cards = []
  view = 'chat'
  aboutPage = true
  render(true)
}

const running = () => !!chat && (chat.runState !== 'idle' || messages.some((m) => m.role === 'assistant' && m.status === 'streaming'))

// ---------------------------------------------------------------- the page in front
async function refreshPage() {
  if (chromeWindow === null) return
  page = await ask<PageContext | null>({ type: 'panel.page', windowId: chromeWindow, selection: false }).catch(() => null)
  render()
}

async function takeShot() {
  if (chromeWindow === null) return
  note = ''
  const data = await ask<string | null>({ type: 'panel.capture', windowId: chromeWindow }).catch(() => null)
  if (!data) { note = t('panelShotFailed'); return render() }
  const host = page ? (() => { try { return new URL(page!.url).hostname } catch { return 'page' } })() : 'page'
  shot = { blob: await (await fetch(data)).blob(), name: `screenshot-${host}.png` }
  render()
}

// ---------------------------------------------------------------- sending
async function send() {
  const text = draft.trim()
  if ((!text && !shot) || busySending || engine.state().ready !== true) return
  busySending = true
  note = ''
  render()
  try {
    const got = aboutPage && chromeWindow !== null ? await ask<PageContext | null>({ type: 'panel.page', windowId: chromeWindow, selection: true }).catch(() => null) : null
    // a page the AI never uses (the team's own, a browser page) is never attached (QA TC-9608: the team's page went with
    // the first message unasked)
    const p = pageToAttach(got)
    const win = chromeWindow
    const r = await engine.send(chat?.id ?? null, {
      text, page: p, screenshot: shot?.blob ?? null,
      // the tab the AI works on for this answer: the one in front now, in this window (panel-targets.ts)
      beforeSend: async (chatId) => { if (win !== null) await ask({ type: 'panel.send', chatId, windowId: win }).catch(() => null) },
    })
    if (!chat || chat.id !== r.chat.id) { messages = []; cards = [] }
    chat = r.chat
    for (const m of r.messages) if (!messages.some((x) => x.id === m.id)) messages.push(m)
    draft = ''
    shot = null
    aboutPage = false
  } catch (e) {
    note = engine.sendError?.(e) ?? t('panelSendFailed')
  } finally {
    busySending = false
  }
  render(true)
}

async function stop() {
  if (chat) await engine.cancel(chat.id)
}

async function answer(c: PanelCard, a: PanelCardAnswer) {
  cards = cards.filter((x) => x.requestId !== c.requestId)
  renderMessages()
  try { await engine.answer(c, a) } catch { note = t('panelSendFailed'); render() }
}

// ---------------------------------------------------------------- rendering
function inlineNodes(list: Inline[]): Node[] {
  return list.map((n) => {
    switch (n.t) {
      case 'text': return document.createTextNode(n.v)
      case 'code': return el('code', { textContent: n.v })
      case 'strong': return el('strong', {}, ...inlineNodes(n.c))
      case 'em': return el('em', {}, ...inlineNodes(n.c))
      case 'link': return el('a', { href: n.href, target: '_blank', rel: 'noopener noreferrer' }, ...inlineNodes(n.c))
    }
  })
}

function blockNodes(list: Block[]): Node[] {
  return list.map((b) => {
    switch (b.t) {
      case 'p': return el('p', {}, ...inlineNodes(b.c))
      case 'h': return el(`h${b.level + 2}` as 'h3', {}, ...inlineNodes(b.c))
      case 'ul': return el('ul', {}, ...b.items.map((i) => el('li', {}, ...inlineNodes(i))))
      case 'ol': return el('ol', {}, ...b.items.map((i) => el('li', {}, ...inlineNodes(i))))
      case 'quote': return el('blockquote', {}, ...inlineNodes(b.c))
      case 'pre': return el('pre', {}, el('code', { textContent: b.v }))
      case 'hr': return el('hr')
      case 'table': return tableNode(b)
    }
  })
}

/** A Markdown table inside its own scroller: a wide table scrolls sideways in the narrow panel, the page stays put. */
function tableNode(b: Extract<Block, { t: 'table' }>): HTMLElement {
  const cell = (tag: 'th' | 'td', c: Inline[], k: number) => {
    const e = el(tag, {}, ...inlineNodes(c))
    const a = b.align[k]
    if (a) e.style.textAlign = a
    return e
  }
  return el('div', { cls: 'table-wrap' }, el('table', {},
    el('thead', {}, el('tr', {}, ...b.head.map((c, k) => cell('th', c, k)))),
    el('tbody', {}, ...b.rows.map((r) => el('tr', {}, ...r.map((c, k) => cell('td', c, k))))),
  ))
}

const appUrl = (chatId?: string) => engine.appUrl(chatId) ?? '#'

function messageNode(m: PanelMessage): HTMLElement {
  if (m.role === 'user') {
    return el('div', { cls: 'msg user' },
      ...(m.content ? [el('div', { cls: 'bubble', textContent: m.content })] : []),
      ...(m.attachments.length ? [el('div', { cls: 'files' }, ...m.attachments.map((a) => el('span', { cls: 'file', textContent: a.name })))] : []))
  }
  // a team path in words, as the web app's step list says it ("파일 읽기 · 첨부한 파일 › page.txt", never users/<id>/.attachments/…)
  const steps = m.steps.slice(-3).map((s) => el('div', { cls: `step ${s.status}`, textContent: stepLine(s, uiLanguage()) }))
  const more = m.steps.length > 3 ? [el('div', { cls: 'step more', textContent: t('panelMoreSteps', [String(m.steps.length - 3)]) })] : []
  const body = m.content ? blockNodes(parse(engine.id === 'trina' ? m.content : withoutImages(m.content))) : m.status === 'streaming' ? [el('p', { cls: 'dim', textContent: t('panelWorking') })] : []
  const end = m.status === 'error' ? [el('p', { cls: 'error', textContent: m.error?.message || t('panelError') })] : m.status === 'stopped' ? [el('p', { cls: 'dim', textContent: t('panelStopped') })] : []
  const files = m.attachments.length ? [el('div', { cls: 'files' }, ...m.attachments.map((a) => el('a', { cls: 'file', textContent: a.name, href: appUrl(m.chatId), target: '_blank', rel: 'noopener' })))] : []
  return el('div', { cls: 'msg ai' }, ...more, ...steps, el('div', { cls: 'md' }, ...body), ...files, ...end)
}

function cardNode(c: PanelCard): HTMLElement {
  if (c.kind === 'ask_user' && 'question' in c) {
    const q = c as Extract<PanelCard, { kind: 'ask_user' }>
    const box = el('div', { cls: 'card' }, el('div', { cls: 'card-q', textContent: q.question }))
    const picked = new Set<string>()
    const opts = q.options ?? []
    const row = el('div', { cls: 'card-actions' })
    for (const o of opts) {
      const b = el('button', { textContent: o.label, onclick: () => {
        if (!q.multiple) return void answer(c, { kind: 'ask_user', answer: o.value })
        if (picked.has(o.value)) picked.delete(o.value); else picked.add(o.value)
        b.classList.toggle('on', picked.has(o.value))
      } })
      row.append(b)
    }
    box.append(row)
    if (q.allowText || !opts.length || q.multiple) {
      const input = el('input', { type: 'text', placeholder: t('panelAnswerPlaceholder') })
      box.append(el('form', { cls: 'card-text', onsubmit: (e: Event) => {
        e.preventDefault()
        const v = input.value.trim()
        void answer(c, { kind: 'ask_user', answer: q.multiple ? [...picked, ...(v ? [v] : [])] : v || null })
      } }, input, el('button', { type: 'submit', cls: 'primary', textContent: t('panelAnswer') })))
    }
    box.append(el('button', { cls: 'link', textContent: t('panelSkip'), onclick: () => void answer(c, { kind: 'ask_user', answer: null }) }))
    return box
  }
  if (c.kind === 'browser_site' && 'host' in c) {
    const b = c as Extract<PanelCard, { kind: 'browser_site' }>
    const site = b.site
    return el('div', { cls: 'card' },
      el('div', { cls: 'card-q', textContent: b.profile ? t('panelSiteAskIn', [b.host, b.profile]) : t('panelSiteAsk', [b.host]) }),
      el('div', { cls: 'card-actions' },
        el('button', { cls: 'primary', textContent: t('panelAllowOnce'), onclick: () => void answer(c, { kind: 'browser_site', decision: 'once' }) }),
        ...(site && !b.noAlways ? [el('button', { textContent: t('panelAllowAlways', [site]), onclick: () => void answer(c, { kind: 'browser_site', decision: 'always' }) })] : []),
        ...(b.allSites ? [el('button', { textContent: t('panelAllowAll'), onclick: () => void answer(c, { kind: 'browser_site', decision: 'all' }) })] : []),
        el('button', { textContent: t('panelDeny'), onclick: () => void answer(c, { kind: 'browser_site', decision: 'deny' }) }),
      ),
      // "모든 프로필에 적용": the same for every profile of the person, now and later, only where the server says it takes
      // that answer (docs/decisions/20261130-browser-all-profiles.md)
      ...(b.allProfiles ? [el('button', { cls: 'link', textContent: t('panelAllowAllProfiles'), onclick: () => void answer(c, { kind: 'browser_site', decision: 'all_profiles' }) })] : []))
  }
  // a card the panel does not show (a connection, a dev-environment site): the app answers it
  return el('div', { cls: 'card' }, el('div', { cls: 'card-q', textContent: t('panelCardInApp') }),
    el('a', { cls: 'button primary', href: appUrl(chat?.id), target: '_blank', rel: 'noopener', textContent: t('panelOpenInApp') }))
}

function header(): HTMLElement {
  return el('header', {},
    el('button', { cls: 'icon', title: t('panelChats'), ariaLabel: t('panelChats'), textContent: '☰', onclick: () => { view = view === 'list' ? 'chat' : 'list'; if (view === 'list') void loadChats().then(() => render()); render() } }),
    el('div', { cls: 'title', textContent: view === 'list' ? t('panelChats') : chat?.title || t('panelNewChat') }),
    ...(engines.length > 1 ? [enginePicker()] : []),
    el('button', { cls: 'icon', title: t('panelNewChat'), ariaLabel: t('panelNewChat'), textContent: '＋', onclick: newChat }),
    el('a', { cls: 'icon', title: t('panelOpenInApp'), ariaLabel: t('panelOpenInApp'), textContent: '↗', href: appUrl(chat?.id), target: '_blank', rel: 'noopener' }),
    el('button', { cls: 'icon', title: t('panelBrowser'), ariaLabel: t('panelBrowser'), textContent: '⋯', onclick: () => { view = view === 'menu' ? 'chat' : 'menu'; render() } }),
  )
}

/** Whose AI answers (shown once there is more than one engine): a new chat with the picked one. */
function enginePicker(): HTMLElement {
  const sel = el('select', { cls: 'engine', ariaLabel: t('panelEngine'), onchange: () => {
    const next = engines.find((x) => x.id === sel.value)
    if (!next || next === engine) return
    useEngine(next)
    chats = []
    newChat()
    void engine.start().then(async () => { if (engine.state().ready) await loadChats(); render() })
  } }, ...engines.map((x) => el('option', { value: x.id, textContent: x.label(), selected: x === engine })))
  return sel
}

/** The popup's linked screen (name, tasks with Stop, Disconnect) or its Connect screen, inside the panel. */
function popupFrame(): HTMLElement {
  return el('iframe', { cls: 'popup', src: 'popup.html?in=panel', title: t('panelBrowser') })
}

function actButton(): HTMLButtonElement {
  return running()
    ? el('button', { cls: 'stop', textContent: t('panelStop'), onclick: () => void stop() })
    : el('button', { cls: 'primary send', textContent: t('panelSend'), disabled: busySending || (!draft.trim() && !shot), onclick: () => void send() })
}

function composer(): HTMLElement {
  const box = el('textarea', { value: draft, rows: 2, placeholder: t('panelPlaceholder'), oninput: () => { draft = box.value; const b = app.querySelector<HTMLButtonElement>('.act button.send'); if (b) b.disabled = !draft.trim() && !shot } })
  box.onkeydown = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void send() } }
  const sendBtn = actButton()
  const chips = el('div', { cls: 'chips' })
  // no "this page" chip on a page the AI never uses (the team's own, a browser page): nothing of it goes with a message
  const shown = pageToAttach(page)
  if (shown) {
    const label = aboutPage ? t('panelThisPage', [shown.title || shown.url]) : t('panelAskAboutPage')
    chips.append(el('button', { cls: `chip${aboutPage ? ' on' : ''}`, title: shown.url, ariaPressed: String(aboutPage), textContent: label, onclick: () => { aboutPage = !aboutPage; render() } }))
    chips.append(el('button', { cls: 'chip', textContent: t('panelScreenshot'), onclick: () => void takeShot() }))
  }
  if (shot) chips.append(el('span', { cls: 'chip on' }, shot.name, el('button', { cls: 'x', ariaLabel: t('panelRemove'), textContent: '×', onclick: () => { shot = null; render() } })))
  const out = el('footer', {}, chips)
  if (aboutPage && chat?.shared) out.append(el('p', { cls: 'note', textContent: t('panelSharedNote') }))
  if (note) out.append(el('p', { cls: 'error', textContent: note }))
  out.append(el('div', { cls: 'row' }, box, el('div', { cls: 'act' }, sendBtn)))
  // the person's own Claude Code or Codex without <app>: plain words and one Set up button (the desktop app does it)
  const local = engine instanceof LocalEngine ? engine : null
  const hint = local?.note() ?? null
  if (local && hint) {
    out.append(el('div', { cls: 'setup' },
      el('p', { cls: 'note', textContent: hint.text, ...(hint.running ? { role: 'status' } : {}) }),
      ...(hint.result ? [el('p', { cls: 'error', textContent: hint.result })] : []),
      ...(hint.action ? [el('button', { cls: 'primary', textContent: hint.action, onclick: () => void local.setup() })] : [])))
  }
  queueMicrotask(() => { if (document.activeElement === document.body) box.focus() })
  return out
}

let lastScroll = 0
function render(scrollEnd = false) {
  useLocale(status.locale)
  document.documentElement.lang = uiLanguage()
  const keep = document.activeElement instanceof HTMLTextAreaElement ? { start: document.activeElement.selectionStart, end: document.activeElement.selectionEnd } : null
  const list = app.querySelector('.messages')
  const atEnd = !list || list.scrollHeight - list.scrollTop - list.clientHeight < 40
  lastScroll = list?.scrollTop ?? lastScroll
  app.replaceChildren()
  if (!status.linked) {
    app.append(el('section', { cls: 'empty' },
      el('h1', { textContent: t('panelNotLinkedTitle') }), el('p', { textContent: t('panelNotLinkedBody') })), popupFrame())
    return
  }
  const st = engine.state()
  if (st.ready !== true) {
    app.append(header(), el('section', { cls: 'empty' },
      el('h1', { textContent: st.title }),
      ...(st.body ? [el('p', { textContent: st.body })] : []),
      ...(st.steps?.length ? [el('ol', {}, ...st.steps.map((x) => el('li', { textContent: x })))] : []),
      ...(st.retry ? [el('button', { cls: 'primary', textContent: t('panelRetry'), onclick: async () => { await engine.start(); if (engine.state().ready) await loadChats(); render() } })] : [])))
    return
  }
  app.append(header())
  if (view === 'menu') { app.append(popupFrame()); return }
  if (view === 'list') {
    app.append(el('nav', { cls: 'chats' },
      ...(chats.length ? chats.map((c) => el('button', { cls: `chat-row${chat?.id === c.id ? ' current' : ''}`, onclick: () => void openChat(c.id) },
        el('span', { cls: 'chat-title', textContent: c.title || t('panelNewChat') }), ...(c.runState !== 'idle' ? [el('span', { cls: 'dot on' })] : [])))
        : [el('p', { cls: 'dim', textContent: t('panelNoChats') })]),
      el('a', { cls: 'link', href: appUrl(), target: '_blank', rel: 'noopener', textContent: t('panelAllChats') })))
    return
  }
  if (!status.online) app.append(el('p', { cls: 'banner', textContent: t('panelOffline') }))
  const body = el('main', { cls: 'messages' })
  app.append(body, composer())
  fillMessages(body)
  body.scrollTop = scrollEnd || atEnd ? body.scrollHeight : lastScroll
  if (keep) { const ta = app.querySelector('textarea'); if (ta) { ta.focus(); ta.setSelectionRange(keep.start, keep.end) } }
}

function fillMessages(body: HTMLElement) {
  body.replaceChildren()
  if (!messages.length) body.append(el('section', { cls: 'empty' }, el('h1', { textContent: t('panelEmptyTitle') }), el('p', { textContent: t('panelEmptyBody') })))
  for (const m of messages) body.append(messageNode(m))
  for (const c of cards) body.append(cardNode(c))
}

/** A live change of the open chat: only the messages and the Send/Stop button change (the box keeps its text, its
 * cursor and a Korean or Japanese word being composed). */
function renderMessages() {
  const body = app.querySelector<HTMLElement>('main.messages')
  if (!body || view !== 'chat') return render()
  const atEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 40
  fillMessages(body)
  if (atEnd) body.scrollTop = body.scrollHeight
  const slot = app.querySelector<HTMLElement>('.act')
  if (slot) slot.replaceChildren(actButton())
}

// ---------------------------------------------------------------- start
async function begin() {
  started = true
  await engine.start()
  if (engine.state().ready) await loadChats()
  render()
}

let port: chrome.runtime.Port | null = null
function connectPort() {
  port = chrome.runtime.connect({ name: 'panel' })
  if (chromeWindow !== null) port.postMessage({ type: 'window', windowId: chromeWindow })
  // the worker went to sleep and came back: tell it again that this window's panel is open
  port.onDisconnect.addListener(() => { port = null; setTimeout(connectPort, 500) })
}

async function start() {
  // the window this panel belongs to: its own (Chrome's side panel), or the one named when the panel page is opened in
  // a window of its own (?window=<id>: a test, or a person who keeps it in a separate window)
  const named = Number(new URLSearchParams(location.search).get('window'))
  chromeWindow = Number.isInteger(named) && named > 0 ? named : (await chrome.windows.getCurrent().catch(() => null))?.id ?? null
  connectPort()
  useEngine(engines[0]!)
  status = await ask<PanelStatus>({ type: 'panel.status' })
  render()
  if (status.linked) await begin()
  void refreshPage()
  chrome.tabs.onActivated.addListener((i) => { if (i.windowId === chromeWindow) void refreshPage() })
  chrome.tabs.onUpdated.addListener((_id, change, tab) => { if (tab.windowId === chromeWindow && tab.active && (change.status === 'complete' || change.url)) void refreshPage() })
  // the link changes while the panel is open (connected, disconnected, online)
  setInterval(async () => {
    const s = await ask<PanelStatus>({ type: 'panel.status' }).catch(() => status)
    const was = status
    status = s
    if (s.linked && !started) await begin()
    if (!s.linked && started) { started = false; trina.stopAll(); chat = null; messages = []; cards = [] }
    if (was.linked !== s.linked || was.online !== s.online || was.locale !== s.locale) render()
  }, 2000)
}

void start()
