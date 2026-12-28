// The side panel (docs/decisions/20261129-chrome-side-panel.md): a chat right in Chrome, about the page the person is
// on. The screen only; whose AI answers is an engine (panel-engine.ts): the team's Trina AI (panel-trina.ts) in this
// version, signed in with this profile's link (no sign-in in the profile), the same chats as the app, or the person's
// own Claude Code or Codex through the desktop app (panel-local.ts). A turn sent here works in this profile, on the tab
// the person is on (panel-targets.ts, runs.ts hereRun). Lean: recent chats, one chat, one composer box ("this page",
// attach, whose AI answers, send/stop), the AI's cards (a question, a site), and "Open in <app>" for everything else.
// In <app>'s look (theme.css = the web app's tokens; panel.css), the web app's chat pieces: answers as plain text,
// steps folded into "N steps" once an answer ends, a round send. All words from messages.ts (i18n.ts). Never innerHTML.
// A message sent while an answer runs waits and goes when it ends, as in the web app (the engine's queue: the team's
// server for Trina, panel-queue.ts for the others), shown under the conversation with "Don't send".
import type { PanelStatus, PageContext } from './panel-worker'
import { pageToAttach } from './panel-page'
import { HISTORY_PERMISSIONS } from './history-filter'
import type { PanelCard, PanelCardAnswer, PanelChat, PanelEngine, PanelEvent, PanelMessage, PanelQueue } from './panel-engine'
import { QueueFull } from './panel-queue'
import { TrinaEngine } from './panel-trina'
import { LocalEngine } from './panel-local'
import { plainSpaces, t, uiLanguage, useLocale } from './i18n'
import { parse, stepLine, withoutImages, type Block, type Inline } from './panel-md'
import { icon, type IconName } from './panel-icons'
import { SMALL_UPLOAD_MAX } from '../../shared/src/api/common'
import type { AskFormAnswer, AskQuestion } from '../../shared/src/ask-questions'

const app = document.getElementById('app')!
const trina = new TrinaEngine()
/** the engines this panel offers (a picker shows once there is more than one) */
const local = [new LocalEngine('claude-code'), new LocalEngine('codex')]
const engines: PanelEngine[] = [trina, ...local]
let engine: PanelEngine = engines[0]!
/** the person's last pick of whose AI answers, in this profile */
const ENGINE_KEY = 'panelEngine'

let status: PanelStatus = { linked: false, online: false }
let started = false
let chromeWindow: number | null = null
let chats: PanelChat[] = []
let chat: PanelChat | null = null
let messages: PanelMessage[] = []
let cards: PanelCard[] = []
/** my messages of the open chat that wait for its answer to end */
let queue: PanelQueue | null = null
let view: 'chat' | 'list' | 'menu' = 'chat'
let draft = ''
let aboutPage = true
let page: PageContext | null = null
let shot: { blob: Blob; name: string } | null = null
/** files from the computer, sent with the next message (an engine that takes them only) */
let files: File[] = []
const FILES_MAX = 5
/** the open menu over the composer */
let menu: 'engine' | 'attach' | null = null
/** answers whose folded step list the person opened */
const openSteps = new Set<string>()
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
    case 'queue':
      if (chat && e.chatId === chat.id) { queue = e.queue; renderMessages() }
      return
  }
  const chatId = e.type === 'message' ? e.message.chatId : e.chatId
  if (!chat || chatId !== chat.id) return
  switch (e.type) {
    case 'message':
      if (!messages.some((m) => m.id === e.message.id)) messages.push(e.message)
      // a message of mine came in while some wait: ask what still waits (an answer to an add can come after its event)
      if (e.message.role === 'user' && queue?.items.length) { const id = chatId, en = engine; void en.queued(id).then((q) => { if (engine === en && chat?.id === id) { queue = q; renderMessages() } }).catch(() => {}) }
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
    queue = await e.queued(id).catch(() => null)
    if (engine !== e || chat?.id !== id) return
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
  queue = null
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
async function send(starter?: string) {
  // a starter goes as it is, with the page; the person's own draft stays in the box
  if (starter !== undefined) aboutPage = true
  const text = (starter ?? draft).trim()
  if ((!text && !shot && !files.length) || busySending || engine.state().ready !== true) return
  busySending = true
  note = ''
  menu = null
  render()
  // an answer runs: the message waits and goes when it ends (the web's "send ahead"), never a refusal
  const later = running() ? chat!.id : null
  // what the box held when it went: words typed meanwhile (the next message) stay in the box
  const sentDraft = draft
  try {
    const got = aboutPage && chromeWindow !== null ? await ask<PageContext | null>({ type: 'panel.page', windowId: chromeWindow, selection: true }).catch(() => null) : null
    // a page the AI never uses (the team's own, a browser page) is never attached (QA TC-9608: the team's page went with
    // the first message unasked)
    const p = pageToAttach(got)
    const win = chromeWindow
    const m = {
      text, page: p, screenshot: shot?.blob ?? null, ...(files.length ? { files } : {}),
      // a starter is the panel's own words, not typed by the person
      ...(starter !== undefined ? { notTyped: true as const } : {}),
      // the tab the AI works on for this answer: the one in front now, in this window (panel-targets.ts)
      windowId: win,
      beforeSend: async (chatId: string) => { if (win !== null) await ask({ type: 'panel.send', chatId, windowId: win }).catch(() => null) },
    }
    if (later) {
      const q = await engine.enqueue(later, m)
      if (chat?.id === later) queue = q
    } else {
      const r = await engine.send(chat?.id ?? null, m)
      if (!chat || chat.id !== r.chat.id) { messages = []; cards = []; queue = null }
      chat = r.chat
      for (const x of r.messages) if (!messages.some((y) => y.id === x.id)) messages.push(x)
      // it arrived while the chat was still answering: it waits
      if (r.queue) queue = r.queue
    }
    if (starter === undefined && draft === sentDraft) draft = ''
    shot = null
    files = []
    aboutPage = false
  } catch (e) {
    note = e instanceof QueueFull ? t('panelQueueFull') : engine.sendError?.(e) ?? t('panelSendFailed')
  } finally {
    busySending = false
  }
  render(true)
}

async function stop() {
  if (chat) await engine.cancel(chat.id)
}

/** "Don't send": one waiting message goes back (never sent); the focus moves to the next one's button, else the box */
async function unqueue(itemId: string) {
  if (!chat) return
  const id = chat.id
  const left = queue?.items.filter((i) => i.id !== itemId) ?? []
  focusNext = left.length ? `queue-x-${left[0]!.id}` : 'composer'
  try { const q = await engine.unqueue(id, itemId); if (chat?.id === id) queue = q } catch { /* the queue's own event says what is left */ }
  renderMessages()
}

async function sendQueuedNow() {
  if (!chat) return
  const id = chat.id
  focusNext = 'composer'
  try { const q = await engine.sendQueuedNow(id); if (chat?.id === id) queue = q } catch { note = t('panelSendFailed'); return render() }
  renderMessages()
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

/** a button with only an icon: its words are its label and tooltip */
function iconButton(name: IconName, label: string, onclick: () => void, o: { cls?: string; testId?: string; pressed?: boolean; key?: string } = {}): HTMLButtonElement {
  const b = el('button', { type: 'button', cls: o.cls ?? 'icon', title: label, ariaLabel: label, onclick }, icon(name))
  if (o.testId) { b.dataset.testid = o.testId; b.dataset.key = o.testId }
  if (o.key) b.dataset.key = o.key
  if (o.pressed !== undefined) b.setAttribute('aria-pressed', String(o.pressed))
  return b
}

function fileChip(name: string, href?: string | null): HTMLElement {
  const kids = [icon('file', 'sm'), el('span', { textContent: name })]
  return href ? el('a', { cls: 'file', href, target: '_blank', rel: 'noopener', title: name }, ...kids) : el('span', { cls: 'file', title: name }, ...kids)
}

function stepRow(s: PanelMessage['steps'][number], live: boolean): HTMLElement {
  // a team path in words, as the web app's step list says it ("파일 읽기 · 첨부한 파일 › page.txt", never users/<id>/.attachments/…)
  const mark = s.status === 'running' && live ? icon('loader', 'sm spin') : s.status === 'error' ? icon('alert', 'sm bad') : icon('check', 'sm ok')
  return el('li', { cls: `step ${s.status}` }, mark, el('span', { textContent: stepLine(s, uiLanguage()) }))
}

/** The AI's steps as the web app shows them: while it works, the last three (with how many came before); once it ends,
 * one quiet "N steps" line that opens the whole list. */
function stepsNode(m: PanelMessage): HTMLElement[] {
  if (!m.steps.length) return []
  const live = m.status === 'streaming'
  if (live) {
    const tail = m.steps.slice(-3)
    return [el('ul', { cls: 'steps' },
      ...(m.steps.length > 3 ? [el('li', { cls: 'step more', textContent: t('panelMoreSteps', [String(m.steps.length - 3)]) })] : []),
      ...tail.map((s) => stepRow(s, true)))]
  }
  const open = openSteps.has(m.id)
  const n = m.steps.length
  const toggle = el('button', { type: 'button', cls: 'steps-toggle', ariaExpanded: String(open), onclick: () => {
    if (openSteps.has(m.id)) openSteps.delete(m.id); else openSteps.add(m.id)
    renderMessages()
  } }, icon(open ? 'chevronDown' : 'chevronRight', 'sm'), el('span', { textContent: n === 1 ? t('panelStepsOne') : t('panelStepsMany', [String(n)]) }),
  ...(m.steps.some((s) => s.status === 'error') && m.status === 'error' ? [icon('alert', 'sm bad')] : []))
  toggle.dataset.testid = 'panel-steps-toggle'
  toggle.dataset.key = `steps-${m.id}`
  return [toggle, ...(open ? [el('ul', { cls: 'steps' }, ...m.steps.map((s) => stepRow(s, false)))] : [])]
}

function messageNode(m: PanelMessage): HTMLElement {
  if (m.role === 'user') {
    return el('div', { cls: 'msg user' },
      ...(m.content ? [el('div', { cls: 'bubble', textContent: m.content })] : []),
      ...(m.attachments.length ? [el('div', { cls: 'files' }, ...m.attachments.map((a) => fileChip(a.name)))] : []))
  }
  const body = m.content ? blockNodes(parse(engine.id === 'trina' ? m.content : withoutImages(m.content)))
    : m.status === 'streaming' ? [el('p', { cls: 'working', role: 'status' }, icon('loader', 'sm spin'), t('panelWorking'))] : []
  const end = m.status === 'error' ? [el('p', { cls: 'error', textContent: m.error?.message || t('panelError') })] : m.status === 'stopped' ? [el('p', { cls: 'dim', textContent: t('panelStopped') })] : []
  const out = m.attachments.length ? [el('div', { cls: 'files' }, ...m.attachments.map((a) => fileChip(a.name, engine.appUrl(m.chatId))))] : []
  return el('div', { cls: 'msg ai' }, ...stepsNode(m), el('div', { cls: 'md' }, ...body), ...out, ...end)
}

/** My waiting messages under the conversation, as the web app's (QueuedMessages): each a dimmed bubble with "Don't
 * send", then one line that says when they go, or why they wait, with "Send now". */
function queueNode(): HTMLElement | null {
  const q = queue
  if (!chat || !q?.items.length) return null
  const status = q.paused === 'stopped' ? t('panelQueueStopped')
    : q.paused === 'error' ? (q.error ? t('panelQueueErrorWhy', [q.error]) : t('panelQueueError'))
    : q.paused === 'away' ? t('panelQueueAway')
    : q.items.length > 1 ? t('panelQueueMany', [String(q.items.length)]) : t('panelQueueOne')
  const box = el('section', { cls: 'queue', ariaLabel: t('panelQueueLabel') },
    el('ul', {}, ...q.items.map((it) => el('li', { cls: 'msg user queued' },
      el('div', { cls: 'queued-row' },
        iconButton('x', t('panelQueueRemove'), () => void unqueue(it.id), { cls: 'icon sm', testId: 'panel-queue-remove', key: `queue-x-${it.id}` }),
        ...(it.content ? [el('div', { cls: 'bubble', textContent: it.content })] : [])),
      ...(it.attachments.length ? [el('div', { cls: 'files' }, ...it.attachments.map((a) => fileChip(a.name)))] : [])))),
    el('div', { cls: 'queue-status' },
      el('p', { cls: 'note', role: 'status', ariaLive: 'polite' }, icon('clock', 'sm'), el('span', { textContent: status })),
      ...(q.paused ? [(() => { const b = el('button', { type: 'button', cls: 'btn primary sm', textContent: t('panelQueueSendNow'), onclick: () => void sendQueuedNow() }); b.dataset.testid = 'panel-queue-send-now'; return b })()] : [])))
  box.dataset.testid = 'panel-queue'
  if (q.paused) box.dataset.paused = q.paused
  return box
}

/** The AI's card that asks several things at once (2-4, shared/src/ask-questions.ts), like the web app's: each question
 * with its own option buttons and, where it takes typing, its own box; one Answer sends them together (`{ form }`: the
 * server writes the text the AI reads), so one answer settles the missing choices and the go-ahead (QA 2026-12-20: the
 * panel showed only the numbered text and took one typed line, and an answer that left a line out asked again). */
function formCardNode(c: Extract<PanelCard, { kind: 'ask_user' }>, questions: AskQuestion[]): HTMLElement {
  const picks = questions.map(() => new Set<string>())
  const inputs: (HTMLInputElement | null)[] = questions.map(() => null)
  const values = (): AskFormAnswer[] => questions.map((q, i) => {
    const own = inputs[i]?.value.trim() ?? ''
    const p = [...picks[i]!]
    return q.multiple ? (p.length || own ? [...p, ...(own ? [own] : [])] : null) : own || p[0] || null
  })
  const box = el('form', { cls: 'card', onsubmit: (e: Event) => {
    e.preventDefault()
    const form = values()
    // nothing picked or typed: Answer sends nothing (Skip is the way to skip)
    if (!form.some((v) => v !== null)) { (inputs.find(Boolean) ?? box.querySelector<HTMLElement>('.card-actions .btn'))?.focus(); return }
    void answer(c, { kind: 'ask_user', answer: { form } })
  } })
  box.dataset.testid = 'panel-ask-form'
  if (c.intro?.trim()) box.append(el('div', { cls: 'card-intro', textContent: c.intro.trim() }))
  questions.forEach((q, i) => {
    const field = el('fieldset', { cls: 'card-field' }, el('legend', { cls: 'card-q', textContent: q.question }))
    const opts = q.options ?? []
    if (opts.length) {
      const row = el('div', { cls: 'card-actions' })
      const buttons: HTMLButtonElement[] = []
      for (const o of opts) {
        const b = el('button', { type: 'button', cls: 'btn', textContent: o.label, onclick: () => {
          const p = picks[i]!
          if (p.has(o.value)) p.delete(o.value)
          else { if (!q.multiple) p.clear(); p.add(o.value) }
          // one choice: a pick takes the place of words typed for that question
          if (!q.multiple && p.size && inputs[i]) inputs[i]!.value = ''
          for (const [j, x] of buttons.entries()) { const on = p.has(opts[j]!.value); x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)) }
        } })
        b.setAttribute('aria-pressed', 'false')
        buttons.push(b)
        row.append(b)
      }
      field.append(row)
      if (q.allowText || q.multiple) field.append(textBox(i, buttons))
    } else field.append(textBox(i, []))
    box.append(field)
  })
  function textBox(i: number, buttons: HTMLButtonElement[]): HTMLInputElement {
    const input = el('input', { type: 'text', placeholder: t('panelAnswerPlaceholder'), ariaLabel: questions[i]!.question, oninput: () => {
      // one choice: typing takes the place of a pick
      if (questions[i]!.multiple || !input.value.trim()) return
      picks[i]!.clear()
      for (const b of buttons) { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false') }
    } })
    input.dataset.key = `card-${c.requestId}-${i}`
    inputs[i] = input
    return input
  }
  box.append(el('div', { cls: 'card-text' }, el('button', { type: 'submit', cls: 'btn primary', textContent: t('panelAnswer') })),
    el('button', { type: 'button', cls: 'link', textContent: t('panelSkip'), onclick: () => void answer(c, { kind: 'ask_user', answer: null }) }))
  return box
}

function cardNode(c: PanelCard): HTMLElement {
  if (c.kind === 'ask_user' && 'question' in c) {
    const q = c as Extract<PanelCard, { kind: 'ask_user' }>
    if (q.questions && q.questions.length > 1) return formCardNode(q, q.questions)
    const box = el('div', { cls: 'card' }, el('div', { cls: 'card-q', textContent: q.question }))
    const picked = new Set<string>()
    const opts = q.options ?? []
    const row = el('div', { cls: 'card-actions' })
    for (const o of opts) {
      const b = el('button', { type: 'button', cls: 'btn', textContent: o.label, onclick: () => {
        if (!q.multiple) return void answer(c, { kind: 'ask_user', answer: o.value })
        if (picked.has(o.value)) picked.delete(o.value); else picked.add(o.value)
        b.classList.toggle('on', picked.has(o.value))
      } })
      row.append(b)
    }
    box.append(row)
    if (q.allowText || !opts.length || q.multiple) {
      const input = el('input', { type: 'text', placeholder: t('panelAnswerPlaceholder') })
      input.dataset.key = `card-${c.requestId}`
      box.append(el('form', { cls: 'card-text', onsubmit: (e: Event) => {
        e.preventDefault()
        const v = input.value.trim()
        // nothing typed or picked: Answer does nothing (Skip is the way to skip; QA walk E2, 2026-12-18)
        if (!v && !(q.multiple && picked.size)) { input.focus(); return }
        void answer(c, { kind: 'ask_user', answer: q.multiple ? [...picked, ...(v ? [v] : [])] : v })
      } }, input, el('button', { type: 'submit', cls: 'btn primary', textContent: t('panelAnswer') })))
    }
    box.append(el('button', { type: 'button', cls: 'link', textContent: t('panelSkip'), onclick: () => void answer(c, { kind: 'ask_user', answer: null }) }))
    return box
  }
  if (c.kind === 'browser_site' && 'host' in c) {
    const b = c as Extract<PanelCard, { kind: 'browser_site' }>
    const site = b.site
    // one question for everything (docs/decisions/20261217-chrome-ext-one-prompt.md): three buttons, and Always allow
    // covers every site and the browsing history in all the person's profiles
    if (b.everything) return el('div', { cls: 'card' },
      el('div', { cls: 'card-q', textContent: b.profile ? t('panelSiteAskIn', [b.host, b.profile]) : t('panelSiteAsk', [b.host]) }),
      el('div', { cls: 'card-actions' },
        el('button', { type: 'button', cls: 'btn primary', textContent: t('panelAllowOnce'), onclick: () => void answer(c, { kind: 'browser_site', decision: 'once' }) }),
        el('button', { type: 'button', cls: 'btn', textContent: t('panelAlwaysEverything'), onclick: () => {
          // the click is in this profile: Chrome's history prompt comes right after it here (history is optional, and
          // Chrome asks only inside a click), so this profile's first history search asks nothing more
          void chrome.permissions.request(HISTORY_PERMISSIONS).catch(() => false)
          void answer(c, { kind: 'browser_site', decision: 'everything' })
        } }),
        el('button', { type: 'button', cls: 'btn', textContent: t('panelDeny'), onclick: () => void answer(c, { kind: 'browser_site', decision: 'deny' }) }),
      ),
      el('p', { cls: 'note', textContent: t('everythingNote') }))
    return el('div', { cls: 'card' },
      el('div', { cls: 'card-q', textContent: b.profile ? t('panelSiteAskIn', [b.host, b.profile]) : t('panelSiteAsk', [b.host]) }),
      el('div', { cls: 'card-actions' },
        el('button', { type: 'button', cls: 'btn primary', textContent: t('panelAllowOnce'), onclick: () => void answer(c, { kind: 'browser_site', decision: 'once' }) }),
        ...(site && !b.noAlways ? [el('button', { type: 'button', cls: 'btn', textContent: t('panelAllowAlways', [site]), onclick: () => void answer(c, { kind: 'browser_site', decision: 'always' }) })] : []),
        ...(b.allSites ? [el('button', { type: 'button', cls: 'btn', textContent: t('panelAllowAll'), onclick: () => void answer(c, { kind: 'browser_site', decision: 'all' }) })] : []),
        el('button', { type: 'button', cls: 'btn', textContent: t('panelDeny'), onclick: () => void answer(c, { kind: 'browser_site', decision: 'deny' }) }),
      ),
      // "모든 프로필에 적용": the same for every profile of the person, now and later, only where the server says it takes
      // that answer (docs/decisions/20261130-browser-all-profiles.md)
      ...(b.allProfiles ? [el('button', { type: 'button', cls: 'link', textContent: t('panelAllowAllProfiles'), onclick: () => void answer(c, { kind: 'browser_site', decision: 'all_profiles' }) })] : []))
  }
  // a card the panel does not show (a connection, a dev-environment site): the app answers it
  return el('div', { cls: 'card' }, el('div', { cls: 'card-q', textContent: t('panelCardInApp') }),
    el('a', { cls: 'btn primary', href: appUrl(chat?.id), target: '_blank', rel: 'noopener', textContent: t('panelOpenInApp') }))
}

function header(): HTMLElement {
  const list = view === 'list'
  const open = engine.appUrl(chat?.id)
  return el('header', {},
    iconButton('history', t('panelChats'), () => { view = list ? 'chat' : 'list'; menu = null; if (view === 'list') void loadChats().then(() => render()); render() }, { testId: 'panel-chats', pressed: list }),
    el('div', { cls: 'title', textContent: list ? t('panelChats') : chat?.title || t('panelNewChat') }),
    iconButton('newChat', t('panelNewChat'), newChat, { testId: 'panel-new' }),
    // the engine's own app (the team's <app>); none for the local engines
    ...(open ? [el('a', { cls: 'icon', title: t('panelOpenInApp'), ariaLabel: t('panelOpenInApp'), href: open, target: '_blank', rel: 'noopener' }, icon('external'))] : []),
    iconButton('more', t('panelBrowser'), () => { view = view === 'menu' ? 'chat' : 'menu'; menu = null; render() }, { pressed: view === 'menu' }),
  )
}

// ---------------------------------------------------------------- whose AI answers
const engineIcon = (e: PanelEngine): IconName => (e.id === 'trina' ? 'users' : 'laptop')

async function pickEngine(next: PanelEngine) {
  menu = null
  focusNext = 'panel-engine'
  if (next === engine) return render()
  useEngine(next)
  chats = []
  // words only to the local engines: nothing attached may look as if it went with the message
  if (!next.takesFiles) { shot = null; files = [] }
  void chrome.storage.local.set({ [ENGINE_KEY]: next.id }).catch(() => {})
  newChat()
  await engine.start()
  if (engine.state().ready) await loadChats()
  render()
}

/** ask the desktop app again which local engines can answer (the menu's lines follow); quiet, no prompt */
function probeLocal() {
  for (const e of local) if (e !== engine) void e.start().then(() => { if (menu === 'engine') render() })
}

/** "답하는 AI: <app> ▾": a labelled button in the composer's row; its menu names each AI with one line under it, and
 * an AI that cannot run here is shown greyed with the reason (no desktop app on a Mac) */
function enginePicker(): HTMLElement {
  const b = el('button', { type: 'button', cls: 'pick', title: t('panelEngine'), ariaExpanded: String(menu === 'engine'), onclick: () => {
    menu = menu === 'engine' ? null : 'engine'
    if (menu) { probeLocal(); focusNext = `engine-${engine.id}` }
    render()
  } })
  b.setAttribute('aria-controls', 'panel-menu')
  const [before, after] = t('panelEngineButton', ['\u0000']).split('\u0000')
  b.append(el('span', {}, before ?? '', el('b', { textContent: engine.label() }), after ?? ''), icon('chevronDown', 'sm'))
  b.dataset.testid = 'panel-engine'
  b.dataset.key = 'panel-engine'
  return b
}

function engineMenu(): HTMLElement {
  // a plain group of buttons (no menu role: Tab moves through them, Escape closes); the open one has focus
  const box = el('div', { cls: 'menu', id: 'panel-menu', role: 'group' }, el('p', { cls: 'head', id: 'panel-menu-head', textContent: t('panelEngine') }))
  box.setAttribute('aria-labelledby', 'panel-menu-head')
  for (const e of engines) {
    const a = e.availability()
    const on = e === engine
    const row = el('button', { type: 'button', cls: 'opt', ariaPressed: String(on), onclick: () => { if (!a.disabled) void pickEngine(e) } },
      icon(engineIcon(e)),
      el('span', { cls: 'opt-text' },
        el('span', { cls: 'opt-name', textContent: e.label() }),
        el('span', { cls: a.disabled ? 'opt-why' : 'opt-desc', textContent: a.disabled ?? e.describe() }),
        ...(a.hint && !a.disabled ? [el('span', { cls: 'opt-why', textContent: a.hint })] : [])),
      ...(on ? [icon('check', 'check')] : []))
    if (a.disabled) row.setAttribute('aria-disabled', 'true')
    row.dataset.engine = e.id
    row.dataset.key = `engine-${e.id}`
    box.append(row)
  }
  return box
}

// ---------------------------------------------------------------- the composer
function attachMenu(): HTMLElement {
  const picker = el('input', { type: 'file', multiple: true, hidden: true, onchange: () => {
    // one file up to the team's small-upload size (50 MB, SMALL_UPLOAD_MAX); a bigger one is named, not sent
    const got = Array.from(picker.files ?? [])
    const big = got.filter((f) => f.size > SMALL_UPLOAD_MAX)
    note = big.length ? t('panelFileTooBig', [big.map((f) => f.name).join(', ')]) : ''
    files = [...files, ...got.filter((f) => f.size <= SMALL_UPLOAD_MAX)].slice(0, FILES_MAX)
    menu = null
    focusNext = 'panel-attach'
    render()
  } })
  const row = (key: string, name: IconName, label: string, onclick: () => void, disabled = false) => {
    const b = el('button', { type: 'button', cls: 'opt', onclick: () => { if (!disabled) onclick() } }, icon(name), el('span', { cls: 'opt-text' }, el('span', { textContent: label })))
    if (disabled) b.setAttribute('aria-disabled', 'true')
    b.dataset.key = key
    return b
  }
  return el('div', { cls: 'menu narrow', id: 'panel-menu', role: 'group', ariaLabel: t('panelAttach') },
    row('attach-shot', 'camera', t('panelScreenshot'), () => { menu = null; focusNext = 'panel-attach'; void takeShot() }, !pageToAttach(page)),
    row('attach-file', 'paperclip', t('panelAttachFile'), () => picker.click(), files.length >= FILES_MAX),
    picker)
}

const canSend = () => !busySending && engine.state().ready === true && (!!draft.trim() || !!shot || !!files.length)

/** Send; while an answer runs, Stop and, once something is typed, the clock "Send when the answer is done" (the web's) */
function actButtons(): HTMLButtonElement[] {
  if (running()) {
    const stopB = iconButton('stop', t('panelStop'), () => void stop(), { cls: 'round stop' })
    if (!canSend()) return [stopB]
    const later = iconButton('clock', t('panelSendLater'), () => void send(), { cls: 'round send', testId: 'panel-send-later' })
    return [later, stopB]
  }
  const b = iconButton('arrowUp', t('panelSend'), () => void send(), { cls: 'round send' })
  b.disabled = !canSend()
  return [b]
}

/** the box's hint: while an answer runs, the next message waits for its end (the web's words; choose first while the AI
 * waits on a card) */
const placeholder = () => (running() ? t(cards.length ? 'panelQueuePlaceholderChoice' : 'panelQueuePlaceholder')
  // the team's AI by its name in the web app (트리나, トリナ, Trina), not the product's; Claude Code and Codex by theirs
  : t('panelPlaceholder', [engine.id === 'trina' ? t('panelAiName') : engine.label()]))

function composer(): HTMLElement {
  const ready = engine.state().ready === true
  const ph = placeholder()
  // not ready: the box waits (the screen above says what it needs), only the picker works
  const box = el('textarea', { value: draft, rows: 1, placeholder: ph, ariaLabel: ph, disabled: !ready, oninput: () => {
    const had = canSend()
    draft = box.value
    const b = app.querySelector<HTMLButtonElement>('.act button.send')
    if (b) b.disabled = !canSend()
    // the clock comes and goes with the text while an answer runs
    if (running() && had !== canSend()) app.querySelector('.act')?.replaceChildren(...actButtons())
  } })
  box.dataset.key = 'composer'
  box.onkeydown = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void send() } }
  const chips = el('div', { cls: 'chips' })
  // no "this page" chip on a page the AI never uses (the team's own, a browser page): nothing of it goes with a message
  const shown = ready ? pageToAttach(page) : null
  if (shown) {
    if (aboutPage) {
      chips.append(el('span', { cls: 'chip on', title: shown.url }, icon('globe', 'sm'), el('span', { textContent: shown.title || shown.url }),
        el('button', { type: 'button', cls: 'x', ariaLabel: `${t('panelRemove')}: ${t('panelThisPage', [shown.title || shown.url])}`, onclick: () => { aboutPage = false; render() } }, icon('x', 'sm'))))
    } else {
      chips.append(el('button', { type: 'button', cls: 'chip off', title: shown.url, onclick: () => { aboutPage = true; render() } }, icon('plus', 'sm'), el('span', { textContent: t('panelAskAboutPage') })))
    }
  }
  const removable = (name: string, drop: () => void, ic: IconName) => el('span', { cls: 'chip', title: name }, icon(ic, 'sm'), el('span', { textContent: name }),
    el('button', { type: 'button', cls: 'x', ariaLabel: `${t('panelRemove')}: ${name}`, onclick: () => { drop(); render() } }, icon('x', 'sm')))
  if (shot) chips.append(removable(shot.name, () => { shot = null }, 'camera'))
  files.forEach((f, i) => chips.append(removable(f.name, () => { files = files.filter((_, k) => k !== i) }, 'file')))
  // the box's row: attach (an engine that takes files), whose AI answers, send/stop
  const attach = engine.takesFiles && ready ? [(() => {
    const b = iconButton('plus', t('panelAttach'), () => { menu = menu === 'attach' ? null : 'attach'; focusNext = menu ? (pageToAttach(page) ? 'attach-shot' : 'attach-file') : null; render() }, { cls: 'round plain', testId: 'panel-attach' })
    b.setAttribute('aria-controls', 'panel-menu')
    b.setAttribute('aria-expanded', String(menu === 'attach'))
    return b
  })()] : []
  const bar = el('div', { cls: 'bar' }, ...attach, ...(engines.length > 1 ? [enginePicker()] : []), el('span', { cls: 'spacer' }), el('span', { cls: 'act' }, ...actButtons()))
  const frame = el('div', { cls: 'box' }, chips, box, bar, ...(menu === 'engine' ? [engineMenu()] : menu === 'attach' && engine.takesFiles ? [attachMenu()] : []))
  const out = el('footer', {})
  if (aboutPage && chat?.shared) out.append(el('p', { cls: 'note', textContent: t('panelSharedNote') }))
  if (note) out.append(el('p', { cls: 'error', role: 'alert', textContent: note }))
  out.append(frame)
  // the person's own Claude Code or Codex without <app>: plain words and one Set up button (the desktop app does it)
  const local = engine instanceof LocalEngine ? engine : null
  const hint = local?.note() ?? null
  if (local && hint) {
    out.append(el('div', { cls: 'setup' },
      el('p', { cls: 'note', textContent: hint.text, ...(hint.running ? { role: 'status' } : {}) }),
      ...(hint.result ? [el('p', { cls: 'error', textContent: hint.result })] : []),
      ...(hint.action ? [el('button', { type: 'button', cls: 'btn primary', textContent: hint.action, onclick: () => void local.setup() })] : [])))
  }
  queueMicrotask(() => { if (document.activeElement === document.body) box.focus() })
  return out
}

/** An empty chat: the mark, one question, and three things to ask about the page in front (sent with the page). */
function emptyNode(): HTMLElement {
  const shown = pageToAttach(page)
  return el('section', { cls: 'empty' },
    el('img', { cls: 'mark', src: 'icons/icon-48.png', alt: '' }),
    el('h1', { textContent: t('panelEmptyTitle') }),
    ...(shown ? [el('ul', { cls: 'starters' }, ...(['panelStarter1', 'panelStarter2', 'panelStarter3'] as const).map((k) => {
      const b = el('button', { type: 'button', cls: 'starter', disabled: engine.state().ready !== true, onclick: () => void send(plainSpaces(t(k))) }, el('span', { textContent: t(k) }), icon('arrowRight', 'sm'))
      b.dataset.testid = 'panel-starter'
      return el('li', {}, b)
    }))] : []))
}

/** The engine is not ready (no sign-in, no desktop app, no CLI): what stops it and the steps, in the chat's place; the
 * composer stays, so another AI can be picked from it. */
function notReadyNode(): HTMLElement {
  const st = engine.state()
  if (st.ready) return el('div')
  return el('section', { cls: 'empty' },
    el('h1', { textContent: st.title }),
    ...(st.body ? [el('p', { textContent: st.body })] : []),
    ...(st.steps?.length ? [el('ol', {}, ...st.steps.map((x) => el('li', { textContent: x })))] : []),
    ...(st.retry ? [el('div', {}, el('button', { type: 'button', cls: 'btn primary', textContent: t('panelRetry'), onclick: async () => { await engine.start(); if (engine.state().ready) await loadChats(); render() } }))] : []))
}

/** the control that gets the focus after the next drawing (a menu's first row when it opens, the button that opened it
 * when it closes); else the one that had it before, found again by its data-key */
let focusNext: string | null = null
const focusedKey = () => (document.activeElement as HTMLElement | null)?.dataset?.key ?? null
function restoreFocus(before: string | null) {
  const key = focusNext ?? before
  focusNext = null
  if (key) app.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus()
}

let lastScroll = 0
function render(scrollEnd = false) {
  useLocale(status.locale)
  document.documentElement.lang = uiLanguage()
  const keep = document.activeElement instanceof HTMLTextAreaElement ? { start: document.activeElement.selectionStart, end: document.activeElement.selectionEnd } : null
  const before = focusedKey()
  const list = app.querySelector('.messages')
  const atEnd = !list || list.scrollHeight - list.scrollTop - list.clientHeight < 40
  lastScroll = list?.scrollTop ?? lastScroll
  app.replaceChildren()
  if (!status.linked) {
    app.append(el('section', { cls: 'unlinked' },
      el('h1', { textContent: t('panelNotLinkedTitle') }), el('p', { textContent: t('panelNotLinkedBody') })), popupFrame())
    return
  }
  app.append(header())
  if (view === 'menu') { app.append(popupFrame()); return }
  if (view === 'list') {
    app.append(el('nav', { cls: 'chats' },
      ...(chats.length ? chats.map((c) => el('button', { type: 'button', cls: `chat-row${chat?.id === c.id ? ' current' : ''}`, onclick: () => void openChat(c.id) },
        el('span', { cls: 'chat-title', textContent: c.title || t('panelNewChat') }), ...(c.runState !== 'idle' ? [el('span', { cls: 'dot on' })] : [])))
        : [el('p', { cls: 'dim', textContent: t('panelNoChats') })]),
      ...(engine.appUrl() ? [el('a', { cls: 'link', href: appUrl(), target: '_blank', rel: 'noopener', textContent: t('panelAllChats') })] : [])))
    return
  }
  if (!status.online) app.append(el('p', { cls: 'banner', role: 'status', textContent: t('panelOffline') }))
  const body = el('main', { cls: 'messages' })
  app.append(body, composer())
  fillMessages(body)
  body.scrollTop = scrollEnd || atEnd ? body.scrollHeight : lastScroll
  if (keep && !focusNext) { const ta = app.querySelector('textarea'); if (ta) { ta.focus(); ta.setSelectionRange(keep.start, keep.end) } }
  else restoreFocus(before)
}

/** The popup's linked screen (name, tasks with Stop, Disconnect) or its Connect screen, inside the panel. */
function popupFrame(): HTMLElement {
  return el('iframe', { cls: 'popup', src: 'popup.html?in=panel', title: t('panelBrowser') })
}

/** Each card's node, made once and kept while the card is open: a live update of the chat redraws the messages, never
 * the cards, so what the person typed into one (its text, the focus, a Korean or Japanese word being composed) and what
 * they picked stay (QA walk E2, 2026-12-18: an answer typed while the AI streamed was sent empty, as a skip). */
const cardNodes = new Map<string, HTMLElement>()
function cardOf(c: PanelCard): HTMLElement {
  let n = cardNodes.get(c.requestId)
  if (!n) { n = cardNode(c); cardNodes.set(c.requestId, n) }
  return n
}

function fillMessages(body: HTMLElement) {
  if (engine.state().ready !== true) { body.replaceChildren(notReadyNode()); return }
  const open = new Set(cards.map((c) => c.requestId))
  for (const id of [...cardNodes.keys()]) if (!open.has(id)) cardNodes.delete(id)
  const shown = cards.map(cardOf)
  // everything but the open cards goes; the cards stay where they are (taking one out of the page would end its focus
  // and an IME composition)
  for (const n of [...body.childNodes]) if (!shown.includes(n as HTMLElement)) n.remove()
  const first = shown.find((n) => n.parentNode === body) ?? null
  if (!messages.length) body.insertBefore(emptyNode(), first)
  for (const m of messages) body.insertBefore(messageNode(m), first)
  const waiting = queueNode()
  if (waiting) body.insertBefore(waiting, first)
  for (const n of shown) if (n.parentNode !== body) body.append(n)
}

/** A live change of the open chat: only the messages and the Send/Stop button change (the box keeps its text, its
 * cursor and a Korean or Japanese word being composed). */
function renderMessages() {
  const body = app.querySelector<HTMLElement>('main.messages')
  if (!body || view !== 'chat') return render()
  const atEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 40
  const before = focusedKey()
  fillMessages(body)
  if (atEnd) body.scrollTop = body.scrollHeight
  restoreFocus(before)
  const slot = app.querySelector<HTMLElement>('.act')
  if (slot) slot.replaceChildren(...actButtons())
  // the hint follows the answer (running: the next message waits)
  const ta = app.querySelector<HTMLTextAreaElement>('footer textarea')
  if (ta && engine.state().ready === true) {
    const ph = placeholder()
    if (ta.placeholder !== ph) { ta.placeholder = ph; ta.ariaLabel = ph }
  }
}

// a menu over the composer closes on a click elsewhere (after that click did its own work) and on Escape (the focus goes
// back to the button that opened it)
document.addEventListener('click', (e) => {
  if (!menu) return
  const target = e.target as Element | null
  // a target the click already redrew (it was taken out of the page) did its own work, the menu's state with it
  if (!target?.isConnected || target.closest('.menu, .pick, [data-testid="panel-attach"]')) return
  menu = null
  render()
})
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !menu) return
  focusNext = menu === 'engine' ? 'panel-engine' : 'panel-attach'
  menu = null
  render()
})

// ---------------------------------------------------------------- start
async function begin() {
  started = true
  await engine.start()
  // the AI picked last time cannot run in this browser any more (no desktop app): the team's AI, the choice kept
  if (engine.availability().disabled) { useEngine(trina); await engine.start() }
  if (engine.state().ready) await loadChats()
  render()
  // which of the other AIs can answer here: the picker greys out the ones that cannot (no desktop app on a Mac)
  probeLocal()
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
  // whose AI answered last time in this profile (the team's by default)
  const saved = await chrome.storage.local.get(ENGINE_KEY).then((v) => v[ENGINE_KEY]).catch(() => null)
  useEngine(engines.find((e) => e.id === saved) ?? engines[0]!)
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
