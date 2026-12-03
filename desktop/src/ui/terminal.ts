// The terminal dock (docs/decisions/20261130-desktop-terminal.md): the drag edge, the tabs of the open chat, +, the
// folder button and ✕, and one xterm.js terminal per tab. The pty is in the main process (main/terminal.ts); this page
// only draws and sends the person's keys.
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
// xterm.js's own styles: this page's CSP allows inline styles (xterm.js writes <style> elements itself)
import xtermCss from '@xterm/xterm/css/xterm.css' with { type: 'text' }
import { ruleStart, TERM_ASK_LOCK_MS, TERM_SCROLLBACK, type TermState } from '../common/terminal'
import { h, onLocaleChange, tr, ui } from './dom'

const style = document.createElement('style')
style.textContent = xtermCss
document.head.append(style)

const mac = navigator.platform.toLowerCase().startsWith('mac')
const root = document.getElementById('root')!
let state: TermState | null = null

interface Screen {
  term: Terminal
  fit: FitAddon
  el: HTMLDivElement
  /** output that came before the replay answered is in the replay */
  ready: boolean
}
const screens = new Map<string, Screen>()

const dark = window.matchMedia('(prefers-color-scheme: dark)')
const theme = () =>
  dark.matches
    ? { background: '#171412', foreground: '#f6f2ea', cursor: '#f6f2ea', selectionBackground: '#5a4a3e' }
    : { background: '#ffffff', foreground: '#14110f', cursor: '#14110f', selectionBackground: '#f3d9c9' }
dark.addEventListener('change', () => {
  for (const s of screens.values()) s.term.options.theme = theme()
})

const edge = h('div', { class: 'term-edge', role: 'separator', tabindex: '0', 'data-testid': 'term-edge' })
const tabsEl = h('div', { class: 'term-tabs', role: 'tablist', 'data-testid': 'term-tabs' })
const add = h('button', { type: 'button', class: 'term-btn', 'data-testid': 'term-new', onclick: () => ui.term.newTab() }, '+')
const folder = h('button', { type: 'button', class: 'term-btn term-folder', 'data-testid': 'term-folder', onclick: () => ui.term.chooseFolder() })
const placeBtn = h('button', { type: 'button', class: 'term-btn', 'data-testid': 'term-place', 'aria-haspopup': 'menu', onclick: () => ui.term.placeMenu() }, '⧉')
const hide = h('button', { type: 'button', class: 'term-btn', 'data-testid': 'term-hide', onclick: () => ui.term.toggle() }, '✕')
const body = h('div', { class: 'term-body', 'data-testid': 'term-body' })
// the AI asks to run one line in a new tab: the exact line, where it runs, Run / Don't run (one question at a time).
// Only this bar answers it; the team page cannot (main.ts ui:term-answer, fromTerm)
const askText = h('div', { class: 'term-ask-text' })
const askLine = h('code', { class: 'term-ask-line', 'data-testid': 'term-ask-line' })
const askWhere = h('div', { class: 'term-ask-where' })
const askRun = h('button', { type: 'button', class: 'term-ask-btn term-ask-run', 'data-testid': 'term-ask-run-confirm' })
const askDeny = h('button', { type: 'button', class: 'term-ask-btn', 'data-testid': 'term-ask-deny' })
// "Always allow" (docs/decisions/20261201-terminal-always-allow.md): the plain sentence says what it covers; the exact
// rules (Claude Code's patterns) and the full folder are behind Details. The press sends the rules shown, and the main
// process keeps them only when they are the ones it offered.
const askAlways = h('button', { type: 'button', class: 'term-ask-btn', 'data-testid': 'term-ask-always' })
const askRule = h('div', { class: 'term-ask-rule', 'data-testid': 'term-ask-rule' })
const askPatterns = h('code', { class: 'term-ask-patterns', 'data-testid': 'term-ask-patterns' })
const askDetails = h('details', { class: 'term-ask-details', 'data-testid': 'term-ask-details' }, h('summary', {}), askPatterns)
const askNote = h('div', { class: 'term-ask-note' })
const askWhy = h('div', { class: 'term-ask-why', 'data-testid': 'term-ask-why' })
// a shared chat's question says which chat asked
const askShared = h('div', { class: 'term-ask-shared', 'data-testid': 'term-ask-shared' })
const askBar = h('div', { class: 'term-ask', role: 'alertdialog', 'aria-live': 'assertive', 'data-testid': 'term-ask', hidden: true }, askText, askShared, askLine, askWhere, h('div', { class: 'term-ask-buttons' }, askDeny, askAlways, askRun), askRule, askNote, askDetails, askWhy)
let askId = ''
let askShown = ''
let askOffer: string[] = []
/** when the question on the bar last changed: a press within a second of it is not taken (one meant for the question
 * before); the main process checks the same */
let askChanged = 0
const settled = () => Date.now() - askChanged >= 1000
// a new line on the bar (the next queued question took the last one's place): the buttons stay off for a moment, so a
// double-click or a second click meant for the line before cannot answer it (client review D1). The answer carries the
// line the bar showed; main takes it only for that line.
let askLock: ReturnType<typeof setTimeout> | undefined
function lockAsk() {
  clearTimeout(askLock)
  askRun.disabled = askDeny.disabled = askAlways.disabled = true
  askBar.dataset.locked = 'true'
  askLock = setTimeout(() => {
    askRun.disabled = askDeny.disabled = askAlways.disabled = false
    delete askBar.dataset.locked
  }, TERM_ASK_LOCK_MS)
}
const answerAsk = (yes: boolean, always?: string[]) => {
  if (askId && !askRun.disabled && settled()) ui.term.answer(askId, yes, askShown, always)
}
askRun.addEventListener('click', () => answerAsk(true))
askDeny.addEventListener('click', () => answerAsk(false))
askAlways.addEventListener('click', () => askOffer.length && answerAsk(true, askOffer))
// the person's rules on this computer: the list opens under the bar, each with Remove
const rulesBtn = h('button', { type: 'button', class: 'term-btn term-rules-btn', 'data-testid': 'term-rules-btn', 'aria-expanded': 'false', onclick: () => { rulesOpen = !rulesOpen; render() } })
const rulesPanel = h('div', { class: 'term-rules', 'data-testid': 'term-rules', hidden: true })
let rulesOpen = false
const main = h('div', { class: 'term-main' }, h('div', { class: 'term-bar' }, tabsEl, add, h('span', { class: 'term-space' }), rulesBtn, folder, placeBtn, hide), askBar, rulesPanel, body)
root.replaceChildren(edge, main)

// the edge: drag to change the height (screen coordinates: the view moves under the pointer), double-click: default
let dragging = false
edge.addEventListener('pointerdown', (e) => {
  dragging = true
  edge.setPointerCapture(e.pointerId)
  ui.term.drag('start')
})
edge.addEventListener('pointermove', (e) => {
  if (dragging) ui.term.drag('move', e.screenX, e.screenY)
})
const endDrag = () => {
  if (!dragging) return
  dragging = false
  ui.term.drag('end')
}
edge.addEventListener('pointerup', endDrag)
edge.addEventListener('pointercancel', endDrag)
edge.addEventListener('dblclick', () => ui.term.drag('reset'))
// arrow keys on the edge: Up (bottom) or Left (right) makes the pane larger
edge.addEventListener('keydown', (e) => {
  const right = state?.place === 'right'
  const larger = right ? 'ArrowLeft' : 'ArrowUp'
  const smaller = right ? 'ArrowRight' : 'ArrowDown'
  if (e.key !== larger && e.key !== smaller) return
  e.preventDefault()
  const step = e.shiftKey ? 80 : 20
  ui.term.drag('key', e.key === larger ? step : -step)
})

/** Keys the dock takes before the shell: Ctrl+` (the dock), copy and paste. False: xterm.js does not send it. */
function ownKeys(term: Terminal, e: KeyboardEvent): boolean {
  if (e.type !== 'keydown') return true
  if (e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'Backquote') {
    ui.term.toggle()
    return false
  }
  const key = e.key.toLowerCase()
  // copy: Cmd+C on a Mac; Ctrl+Shift+C, or Ctrl+C with text selected, elsewhere (Ctrl+C alone stays the interrupt)
  const copy = mac ? e.metaKey && !e.ctrlKey && key === 'c' : e.ctrlKey && !e.altKey && key === 'c' && (e.shiftKey || term.hasSelection())
  if (copy) {
    if (term.hasSelection()) ui.term.copy(term.getSelection())
    if (!mac) term.clearSelection()
    e.preventDefault()
    return false
  }
  // paste: the Edit menu's Paste on a Mac (Cmd+V reaches the terminal as a paste event); Ctrl+Shift+V or Ctrl+V elsewhere
  if (!mac && e.ctrlKey && !e.altKey && key === 'v') {
    e.preventDefault()
    void ui.term.clipboard().then((text) => text && term.paste(text))
    return false
  }
  return true
}

function screenFor(id: string): Screen {
  const had = screens.get(id)
  if (had) return had
  const el = h('div', { class: 'term-screen', 'data-testid': 'term-screen', 'data-tab': id }) as HTMLDivElement
  body.append(el)
  const term = new Terminal({
    scrollback: TERM_SCROLLBACK,
    fontFamily: 'Menlo, Monaco, Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace',
    fontSize: 13,
    cursorBlink: true,
    macOptionIsMeta: false,
    allowProposedApi: false,
    theme: theme(),
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.open(el)
  term.attachCustomKeyEventHandler((e) => ownKeys(term, e))
  term.onData((d) => ui.term.input(id, d))
  term.onBinary((d) => ui.term.input(id, d))
  term.onResize(({ cols, rows }) => ui.term.resize(id, cols, rows))
  const s: Screen = { term, fit, el, ready: false }
  screens.set(id, s)
  void ui.term.replay(id).then((text) => {
    if (text) term.write(text)
    s.ready = true
  })
  return s
}

function fitActive() {
  const id = state?.active
  const s = id ? screens.get(id) : undefined
  if (!s || s.el.hidden || !body.clientHeight) return
  try {
    s.fit.fit()
  } catch {}
  ui.term.resize(id!, s.term.cols, s.term.rows)
}
new ResizeObserver(() => fitActive()).observe(body)

function render() {
  const s = state
  edge.setAttribute('aria-label', tr('term.resize'))
  edge.title = tr('term.resize')
  add.setAttribute('aria-label', tr('term.newTab'))
  add.title = tr('term.newTab')
  hide.setAttribute('aria-label', tr('term.hide'))
  hide.title = tr('term.hide')
  askRun.textContent = tr('term.askRun')
  askDeny.textContent = tr('term.askDeny')
  placeBtn.setAttribute('aria-label', tr('term.place'))
  placeBtn.title = tr('term.place')
  if (!s) return
  document.body.dataset.place = s.place
  askBar.hidden = !s.ask
  if (s.ask) {
    const changed = askId !== s.ask.id || askShown !== s.ask.command || askOffer.join('\n') !== s.ask.offer.join('\n')
    if (changed) {
      askChanged = Date.now()
      lockAsk()
    }
    askId = s.ask.id
    askShown = s.ask.command
    askOffer = [...s.ask.offer]
    const kind = s.ask.kind ?? 'run'
    askText.textContent = tr(kind === 'in' ? 'term.filesIn' : kind === 'out' ? 'term.filesOut' : s.ask.otherChat ? 'term.askOtherChat' : 'term.ask')
    askShared.hidden = !s.ask.shared
    askShared.textContent = s.ask.shared ? tr('term.askShared', { chat: s.ask.shared }) : ''
    // the line exactly as it will be typed, or the files one per line (text, never markup)
    askLine.textContent = s.ask.command
    askWhere.textContent = kind === 'in' ? tr('term.filesWhere', { folder: s.ask.folder }) : kind === 'out' ? `${tr('term.filesOutWhere', { folder: s.ask.folder })}${s.ask.shared ? ` ${tr('term.filesOutShared')}` : ''}` : tr('term.askWhere', { folder: s.ask.folder })
    askRun.textContent = tr(kind === 'in' ? 'term.copy' : kind === 'out' ? 'term.send' : 'term.askRun')
    askDeny.textContent = tr(kind === 'run' ? 'term.askDeny' : 'term.dontCopy')
    const offer = s.ask.offer
    askAlways.hidden = !offer.length
    askAlways.textContent = tr('term.askAlways')
    askRule.hidden = askNote.hidden = askDetails.hidden = !offer.length
    if (offer.length) {
      const starts = offer.map(ruleStart)
      // the sentence: what the commands start with, in the folder's own name; an exact line says so
      const sentence = starts.every((x) => x.exact) && starts.length === 1
        ? tr('term.alwaysExact', { folder: s.ask.name })
        : tr('term.alwaysStart', { folder: s.ask.name, start: starts.map((x) => x.start).join(tr('term.alwaysOr')) })
      askRule.textContent = sentence
      askNote.textContent = tr('term.alwaysNote')
      ;(askDetails.firstChild as HTMLElement).textContent = tr('term.alwaysDetails')
      askPatterns.textContent = `${offer.join('\n')}\n${s.ask.folder}`
    }
    const why = s.ask.why
    askWhy.hidden = !why
    askWhy.textContent = !why ? '' : why === 'off' ? tr('term.whyOff') : why === 'person' ? tr('term.whyPerson') : why === 'platform' ? tr('term.whyPlatform') : why === 'outside' ? tr('term.whyOutside') : tr('term.whyEvery')
  } else {
    askId = ''
    askShown = ''
    askOffer = []
  }
  // the person's rules on this computer
  rulesBtn.textContent = tr('term.rules')
  rulesBtn.hidden = !s.rules.length && !rulesOpen
  rulesBtn.setAttribute('aria-expanded', String(rulesOpen))
  rulesPanel.hidden = !rulesOpen
  if (rulesOpen) {
    rulesPanel.replaceChildren(
      h('div', { class: 'term-rules-note' }, tr('term.rulesHere')),
      ...(s.rules.length
        ? s.rules.map((r) => h('div', { class: 'term-rule', 'data-testid': 'term-rule', 'data-rule': r.id }, h('code', { class: 'term-rule-pattern' }, r.pattern), h('span', { class: 'term-rule-folder', title: r.folder }, r.folder), h('button', { type: 'button', class: 'term-ask-btn', 'data-testid': 'term-rule-remove', onclick: () => ui.term.removeRule(r.id) }, tr('term.ruleRemove'))))
        : [h('div', { class: 'term-rules-note' }, tr('term.rulesNone'))]),
    )
  }
  edge.setAttribute('aria-orientation', s.place === 'right' ? 'vertical' : 'horizontal')
  edge.hidden = s.place === 'window'
  // a project's chat: the folder linked to the project (the button changes it); a chat without one: the home folder
  const label = s.project !== null ? (s.chosen ? tr('term.projectFolder', { project: s.project, folder: s.folder }) : tr('term.linkFolder', { project: s.project })) : tr('term.noProject')
  folder.textContent = s.folder
  folder.title = label
  folder.setAttribute('aria-label', label)
  folder.disabled = s.project === null
  tabsEl.replaceChildren(
    ...s.tabs.map((t) =>
      h(
        'div',
        {
          class: 'term-tab',
          role: 'tab',
          'aria-selected': String(t.id === s.active),
          'data-testid': 'term-tab',
          'data-tab': t.id,
          'data-by': t.by,
          'data-exited': String(t.exited !== null),
          title: t.by === 'ai' ? tr('term.aiTab') : t.title,
          onclick: () => ui.term.select(t.id),
        },
        h('span', { class: 'term-tab-name' }, t.title),
        ...(t.rule ? [h('span', { class: 'term-tab-rule', 'data-testid': 'term-tab-rule', title: t.rule === 'read-only' ? tr('term.byReadOnly') : tr('term.byRuleTitle', { rule: t.rule }) }, tr('term.byRule'))] : []),
        h('button', { type: 'button', class: 'term-x', 'aria-label': tr('term.closeTab'), title: tr('term.closeTab'), 'data-testid': 'term-close-tab', onclick: (e: Event) => { e.stopPropagation(); ui.term.close(t.id) } }, '×'),
      ),
    ),
  )
  // tabs of every chat stay alive (their output goes on); only the open chat's are listed, one is shown
  const all = new Set(s.tabs.map((t) => t.id))
  for (const t of s.tabs) screenFor(t.id)
  for (const [id, sc] of screens) {
    sc.el.hidden = id !== s.active
    if (!all.has(id) && !s.known.includes(id)) {
      sc.term.dispose()
      sc.el.remove()
      screens.delete(id)
    }
  }
  // no terminal here (a store build), or no tab in this chat yet: one line in the body
  const say = !s.available ? { id: 'term-unavailable', text: tr('term.unavailable') } : !s.tabs.length ? { id: 'term-empty', text: tr('term.empty') } : null
  const empty = body.querySelector<HTMLElement>('.term-empty')
  if (!say) empty?.remove()
  else if (empty?.dataset.testid !== say.id || empty.textContent !== say.text) {
    empty?.remove()
    body.append(h('div', { class: 'term-empty', 'data-testid': say.id }, say.text))
  }
  requestAnimationFrame(() => {
    fitActive()
    if (s.open && s.active && document.hasFocus()) screens.get(s.active)?.term.focus()
  })
}

ui.term.onState((s) => {
  const opened = s.open && (!state?.open || s.active !== state.active)
  state = s
  render()
  if (opened && s.active) requestAnimationFrame(() => screens.get(s.active!)?.term.focus())
})
ui.term.onData(({ id, data }) => {
  const s = screens.get(id)
  if (s?.ready) s.term.write(data)
})
// the view got the keyboard (Ctrl+`, a click on the bar): it goes to the shown terminal
window.addEventListener('focus', () => {
  const id = state?.active
  if (id) screens.get(id)?.term.focus()
})
onLocaleChange(render)
void ui.term.state().then((s) => {
  if (!s) return
  state = s
  render()
})
render()
