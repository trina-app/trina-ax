// The terminal dock (docs/decisions/20261130-desktop-terminal.md): the drag edge, the tabs of the open chat, +, the
// folder button and ✕, and one xterm.js terminal per tab. The pty is in the main process (main/terminal.ts); this page
// only draws and sends the person's keys.
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
// xterm.js's own styles: this page's CSP allows inline styles (xterm.js writes <style> elements itself)
import xtermCss from '@xterm/xterm/css/xterm.css' with { type: 'text' }
import { TERM_SCROLLBACK, type TermState } from '../common/terminal'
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

const edge = h('div', { class: 'term-edge', role: 'separator', 'aria-orientation': 'horizontal', tabindex: '0', 'data-testid': 'term-edge' })
const tabsEl = h('div', { class: 'term-tabs', role: 'tablist', 'data-testid': 'term-tabs' })
const add = h('button', { type: 'button', class: 'term-btn', 'data-testid': 'term-new', onclick: () => ui.term.newTab() }, '+')
const folder = h('button', { type: 'button', class: 'term-btn term-folder', 'data-testid': 'term-folder', onclick: () => ui.term.chooseFolder() })
const hide = h('button', { type: 'button', class: 'term-btn', 'data-testid': 'term-hide', onclick: () => ui.term.toggle() }, '✕')
const body = h('div', { class: 'term-body', 'data-testid': 'term-body' })
root.replaceChildren(edge, h('div', { class: 'term-bar' }, tabsEl, add, h('span', { class: 'term-space' }), folder, hide), body)

// the edge: drag to change the height (screen coordinates: the view moves under the pointer), double-click: default
let dragging = false
edge.addEventListener('pointerdown', (e) => {
  dragging = true
  edge.setPointerCapture(e.pointerId)
  ui.term.drag('start')
})
edge.addEventListener('pointermove', (e) => {
  if (dragging) ui.term.drag('move', e.screenY)
})
const endDrag = () => {
  if (!dragging) return
  dragging = false
  ui.term.drag('end')
}
edge.addEventListener('pointerup', endDrag)
edge.addEventListener('pointercancel', endDrag)
edge.addEventListener('dblclick', () => ui.term.drag('reset'))
edge.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault()
    ui.term.drag('key', e.key === 'ArrowUp' ? (e.shiftKey ? 80 : 20) : e.shiftKey ? -80 : -20)
  }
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
  if (!s) return
  folder.textContent = s.folder
  folder.title = tr('term.folder', { folder: s.folder })
  folder.setAttribute('aria-label', tr('term.folder', { folder: s.folder }))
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
  const empty = body.querySelector('.term-empty')
  if (!s.available) {
    if (!empty) body.append(h('div', { class: 'term-empty', 'data-testid': 'term-unavailable' }, tr('term.unavailable')))
  } else empty?.remove()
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
