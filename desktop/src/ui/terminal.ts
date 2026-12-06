// The terminal dock (docs/decisions/20261130-desktop-terminal.md): the drag edge, the tabs of the open chat, +, the
// folder button and ✕, and one xterm.js terminal per tab. The pty is in the main process (main/terminal.ts); this page
// only draws and sends the person's keys.
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
// xterm.js's own styles: this page's CSP allows inline styles (xterm.js writes <style> elements itself)
import xtermCss from '@xterm/xterm/css/xterm.css' with { type: 'text' }
import { fileListText, ruleStart, TERM_ASK_LOCK_MS, TERM_SCROLLBACK, type TermState } from '../common/terminal'
import { h, locale, onLocaleChange, tr, ui } from './dom'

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
// the folder sync's "both sides hold files" question: "Use the team's files" is its own choice (the bar's No is Not now)
const askAlt = h('button', { type: 'button', class: 'term-ask-btn', 'data-testid': 'term-ask-alt', hidden: true })
const askRule = h('div', { class: 'term-ask-rule', 'data-testid': 'term-ask-rule' })
const askPatterns = h('code', { class: 'term-ask-patterns', 'data-testid': 'term-ask-patterns' })
const askDetails = h('details', { class: 'term-ask-details', 'data-testid': 'term-ask-details' }, h('summary', {}), askPatterns)
const askNote = h('div', { class: 'term-ask-note' })
const askWhy = h('div', { class: 'term-ask-why', 'data-testid': 'term-ask-why' })
// a shared chat's question says which chat asked
const askShared = h('div', { class: 'term-ask-shared', 'data-testid': 'term-ask-shared' })
// the folder sync (docs/decisions/20261202-folder-sync.md): code from the team changed since the person's last run (on
// every Run question while it is so), and the sync's own notes (the editor line, what each choice does)
const askPulled = h('div', { class: 'term-ask-why term-ask-sync', 'data-testid': 'term-ask-pulled' })
const askSyncNote = h('div', { class: 'term-ask-note term-ask-sync', 'data-testid': 'term-ask-sync-note' })
// GitHub mode's repository list (renderGitHub)
const askRepos = h('select', { class: 'term-ask-repos', 'data-testid': 'term-ask-repos', hidden: true }) as HTMLSelectElement
const askBar = h('div', { class: 'term-ask', role: 'alertdialog', 'aria-live': 'assertive', 'data-testid': 'term-ask', hidden: true }, askText, askShared, askPulled, askLine, askWhere, askRepos, h('div', { class: 'term-ask-buttons' }, askDeny, askAlt, askAlways, askRun), askRule, askNote, askDetails, askWhy, askSyncNote)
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
  askRun.disabled = askDeny.disabled = askAlways.disabled = askAlt.disabled = true
  askBar.dataset.locked = 'true'
  askLock = setTimeout(() => {
    askRun.disabled = askDeny.disabled = askAlways.disabled = askAlt.disabled = false
    delete askBar.dataset.locked
  }, TERM_ASK_LOCK_MS)
}
const answerAsk = (yes: boolean, always?: string[]) => {
  if (askId && !askRun.disabled && settled()) ui.term.answer(askId, yes, askShown, always)
}
askRun.addEventListener('click', () => answerAsk(true))
askDeny.addEventListener('click', () => answerAsk(false))
askAlways.addEventListener('click', () => askOffer.length && answerAsk(true, askOffer))
askAlt.addEventListener('click', () => { if (askId && !askAlt.disabled && settled()) ui.term.answerAlt(askId, askShown) })
// the person's rules on this computer: the list opens under the bar, each with Remove
const rulesBtn = h('button', { type: 'button', class: 'term-btn term-rules-btn', 'data-testid': 'term-rules-btn', 'aria-expanded': 'false', onclick: () => { rulesOpen = !rulesOpen; render() } })
const rulesPanel = h('div', { class: 'term-rules', 'data-testid': 'term-rules', hidden: true })
let rulesOpen = false
// the folder sync's line for this chat's folder: when it last synced, what waits, what was not written; never git words
// line 1: the status and the single most urgent item; the rest behind Details. Get right after the media sentence;
// Choose folder when the folder is gone or refused
const syncText = h('span', { class: 'term-sync-text', 'data-testid': 'term-sync-text' })
// GitHub mode: the quiet line at the end for an editor (docs/decisions/20261205-folder-sync-github.md)
const syncGitHub = h('button', { type: 'button', class: 'term-sync-link', 'data-testid': 'term-sync-github', hidden: true, onclick: () => ui.term.useGitHub() })
const syncHead = h('div', { class: 'term-sync-head' }, syncText)
const syncMoreList = h('div', { class: 'term-sync-list', 'data-testid': 'term-sync-more-list' })
const syncMore = h('details', { class: 'term-sync-more', 'data-testid': 'term-sync-more', hidden: true }, h('summary', {}), syncMoreList)
const syncLine = h('div', { class: 'term-sync', 'data-testid': 'term-sync', hidden: true }, syncHead, syncMore)
// GitHub mode (docs/decisions/20261205-folder-sync-github.md): the bar's repository list, and the pane's line ("Uses
// GitHub: owner/repo" on the linker's pane; the clone line while the folder is empty, with Copy)
askRun.addEventListener('click', () => {
  if (askRepos.hidden || !askId || askRun.disabled || !settled() || !askRepos.value) return
  ui.term.pickRepo(askId, askShown, askRepos.value)
})
const ghText = h('span', { class: 'term-sync-text', 'data-testid': 'term-github-text' })
const ghClone = h('code', { class: 'term-github-clone', 'data-testid': 'term-github-clone', hidden: true })
const ghCopy = h('button', { type: 'button', class: 'term-ask-btn', 'data-testid': 'term-github-copy', hidden: true, onclick: () => { if (ghClone.textContent) ui.term.copy(ghClone.textContent); ghCopy.textContent = tr('github.copied') } })
// the owner and admins only: the way back from GitHub mode (asks on the bar first)
const ghReset = h('button', { type: 'button', class: 'term-sync-link', 'data-testid': 'term-github-reset', hidden: true, onclick: () => ui.term.resetGitHub() })
const ghLine = h('div', { class: 'term-sync term-github', 'data-testid': 'term-github', hidden: true }, h('div', { class: 'term-github-main' }, ghText, ghClone), ghCopy, ghReset)
const main = h('div', { class: 'term-main' }, h('div', { class: 'term-bar' }, tabsEl, add, h('span', { class: 'term-space' }), rulesBtn, folder, placeBtn, hide), askBar, syncLine, ghLine, rulesPanel, body)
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
    const sync = kind === 'sync-first' || kind === 'sync-both' || kind === 'sync-deletes' ? s.ask.sync : undefined
    askText.textContent = sync
      ? kind === 'sync-first' ? tr('sync.firstAsk', { count: String(sync.count ?? 0), size: sizeText(sync.bytes ?? 0), folder: teamPlace(sync.folder) }) : kind === 'sync-both' ? tr('sync.bothAsk', { folder: teamPlace(sync.folder) }) : tr('sync.deletesAsk', { count: String(sync.count ?? 0), place: teamPlace(sync.folder) })
      : tr(kind === 'in' ? 'term.filesIn' : kind === 'out' ? 'term.filesOut' : s.ask.otherChat ? 'term.askOtherChat' : 'term.ask')
    askPulled.hidden = !s.ask.pulled?.length
    askPulled.textContent = s.ask.pulled?.length ? (s.ask.pulled.includes('*') ? tr('sync.pulledAll') : tr('sync.pulled', { files: fileListText(s.ask.pulled, locale, (name) => tr('sync.fileName', { name }), (n) => tr('sync.pulledMore', { n: String(n) })) })) : ''
    // what each choice does (both sides hold files); the editor line only on the received-code Run card
    const pulledCard = kind === 'run' && !!s.ask.pulled?.length
    askSyncNote.hidden = !(kind === 'sync-both' && sync) && !pulledCard
    askSyncNote.textContent = kind === 'sync-both' && sync ? tr('sync.bothNote', { moved: tr('sync.beforeLinking', { name: sync.name ?? '' }) }) : pulledCard ? tr('sync.editorNote') : ''
    askAlt.hidden = kind !== 'sync-both'
    askAlt.textContent = tr('sync.useTeam')
    askShared.hidden = !s.ask.shared
    askShared.textContent = s.ask.shared ? tr('term.askShared', { chat: s.ask.shared }) : ''
    // the line exactly as it will be typed, or the files one per line (text, never markup); a sync question has none
    askLine.textContent = sync ? '' : s.ask.command
    askLine.hidden = !!sync
    askWhere.hidden = !!sync
    askWhere.textContent = sync ? '' : kind === 'in' ? tr('term.filesWhere', { folder: s.ask.folder }) : kind === 'out' ? `${tr('term.filesOutWhere', { folder: s.ask.folder })}${s.ask.shared ? ` ${tr('term.filesOutShared')}` : ''}` : tr('term.askWhere', { folder: s.ask.folder })
    askRun.textContent = tr(kind === 'in' ? 'term.copy' : kind === 'out' ? 'term.send' : kind === 'sync-first' ? 'sync.send' : kind === 'sync-both' ? 'sync.combine' : kind === 'sync-deletes' ? 'sync.delete' : 'term.askRun')
    askDeny.textContent = tr(kind === 'run' ? 'term.askDeny' : kind === 'sync-first' || kind === 'sync-both' ? 'sync.notNow' : kind === 'sync-deletes' ? 'sync.keepTeam' : 'term.dontCopy')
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
    // received code: "can't use Always allow this time" only where Always is offered for this command; asked anyway with
    // no Always: the received-code line alone says why
    const pulledWhy = pulledWhyKey(s.ask.pulledWas, 'term')
    askWhy.hidden = !why || (why === 'pulled' && !pulledWhy)
    askWhy.textContent = !why ? '' : why === 'pulled' ? (pulledWhy ? tr(pulledWhy) : '') : why === 'off' ? tr('term.whyOff') : why === 'person' ? tr('term.whyPerson') : why === 'platform' ? tr('term.whyPlatform') : why === 'outside' ? tr('term.whyOutside') : tr('term.whyEvery')
  } else {
    askId = ''
    askShown = ''
    askOffer = []
  }
  renderSync(s)
  renderGitHub(s)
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
  const label = s.project === null ? tr('term.noProject')
    // a chat with no project: a folder of its own
    : s.chatFolder ? (s.chosen ? tr('term.chatFolder', { folder: s.folder }) : tr('term.linkChatFolder'))
    : s.chosen ? tr('term.projectFolder', { project: s.project, folder: s.folder }) : tr('term.linkFolder', { project: s.project })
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

/** "85 MB", "412 KB" */
function sizeText(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`
  return `${Math.max(1, Math.round(n / 1e3))} KB`
}

/** A team folder's path in the words people see, as the Files screen names it: "projects/Spring promo" ->
 * "Projects › Spring promo", "users/<id>/동기화/Promo" -> "내 파일 › 동기화 › Promo", "shared/Promo" ->
 * "Company-wide › Promo"; anything else with › between its names; never the raw path. The names after the first are
 * the folders' real names, as Files shows them (the server names a solo chat's "Synced" folder in its creator's
 * language when it makes it: server/src/sync/chat-folder.ts SYNCED_DIR_NAMES). */
function teamPlace(p: string): string {
  const segs = p.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean)
  if (!segs.length) return p
  if (segs[0] === 'projects') return [tr('sync.placeProjects'), ...segs.slice(1)].join(' › ')
  if (segs[0] === 'users' && segs.length >= 2) return [tr('sync.placeMine'), ...segs.slice(2)].join(' › ')
  if (segs[0] === 'shared') return [tr('sync.placeShared'), ...segs.slice(1)].join(' › ')
  return segs.join(' › ')
}

/** The folder sync's line (main/terminal.ts syncView): the status and the single most urgent item on line 1, the rest
 * behind Details. Get right after the media sentence; Choose folder when the folder is gone or refused. */
function renderSync(s: TermState) {
  const v = s.sync
  // while the first-link question is on the bar, the line's "not syncing yet" would contradict it: hidden then
  const linking = s.ask?.kind === 'sync-first' || s.ask?.kind === 'sync-both'
  syncLine.hidden = !v || v.off === 'old_server' || (linking && (v.state === 'waiting' || v.off === 'not_now' || v.off === 'not_linked'))
  if (!v || syncLine.hidden) return
  let status = ''
  if (v.state === 'offline') status = tr('sync.offline')
  else if (v.state === 'waiting') status = tr('sync.waiting')
  else if (v.state === 'off') {
    const off = v.off
    status = v.message && (off === 'no_access' || off === 'other') ? v.message : off === 'bad_path' ? tr('sync.offBadPath') : off === 'read_only' ? tr('sync.readOnly') : off === 'git_missing' ? tr('sync.offGit') : off === 'github_mode' ? tr('sync.offGitHub') : off === 'repo_gone' ? tr('github.gone') : off === 'left_out' ? tr('sync.offLeftOut') : off === 'no_project' ? tr('sync.offNoPlace') : off === 'no_access' || off === 'bad_subfolder' ? tr('sync.offAccess', { folder: teamPlace(v.folder || s.project || '') }) : off === 'guest' ? tr('sync.offGuest') : off === 'repo_full' ? tr('sync.offFull') : off === 'storage_full' ? tr('sync.offStorage') : off === 'too_many_roots' || off === 'nested_root' ? tr('sync.offRoots') : off === 'missing' ? tr('sync.offMissing') : off === 'too_many_files' ? tr('sync.offMany') : off === 'not_now' || off === 'not_linked' ? tr('sync.offNotNow') : off === 'refused' ? tr('sync.offRefused') : off === 'cloud' ? tr('sync.offCloud') : off === 'overlap' ? tr('sync.offOverlap') : off === 'busy' ? tr('sync.offBusy') : off === 'cloud_check' ? tr('sync.offCloudCheck') : off === 'too_large' ? tr('sync.offTooLarge') : tr('sync.offOther')
  } else if (v.at && !v.combine) {
    // (files still waiting for the AI to combine them: not "synced", the waiting line comes first instead)
    const min = Math.floor((Date.now() - v.at) / 60_000)
    status = min < 1 ? tr('sync.justNow') : min < 60 ? tr('sync.minAgo', { n: String(min) }) : tr('sync.hoursAgo', { n: String(Math.floor(min / 60)) })
  }
  // the items, most urgent first
  const items: { text: string; get?: true }[] = []
  // receives still work while the team cannot record changes; sends are refused meanwhile
  if (v.full && v.state !== 'off') items.push({ text: tr(v.full === 'repo_full' ? 'sync.offFull' : 'sync.offStorage') })
  if (v.combine) items.push({ text: tr('sync.combineWait', { n: String(v.combine) }) })
  if (v.problems.length) items.push({ text: tr('sync.notWritten', { paths: v.problems.join(', ') }) })
  if (v.badNames?.length) items.push({ text: tr('sync.badNames', { paths: v.badNames.join(', ') }) })
  if (v.caseClash?.length) items.push({ text: tr('sync.caseClash', { paths: v.caseClash.join(', ') }) })
  if (v.held) items.push({ text: tr('sync.held', { n: String(v.held) }) })
  if (v.notDeleted) items.push({ text: tr('sync.notDeleted', { n: String(v.notDeleted) }) })
  if (v.media) items.push({ text: tr('sync.media', { n: String(v.media) }), get: true })
  if (v.readOnly) items.push({ text: tr('sync.readOnly') })
  else if (v.unsent) items.push({ text: tr('sync.unsent', { n: String(v.unsent) }) })
  if (v.trashed) items.push({ text: tr('sync.trashed', { n: String(v.trashed) }) })
  if (v.localOnly) items.push({ text: tr('sync.localOnly', { n: String(v.localOnly) }) })
  if (v.onlineOnly.length) items.push({ text: tr('sync.onlineOnly', { paths: v.onlineOnly.join(', ') }) })
  // a subfolder limited after this computer had its files: one line naming them (the copies here stay)
  if (v.limitedHere.length) items.push({ text: tr('sync.limitedLater', { folders: v.limitedHere.join(', ') }) })
  const leftOut = v.leftOut.filter((f) => !v.limitedHere.includes(f))
  if (leftOut.length) items.push({ text: tr('sync.leftOut', { folders: leftOut.join(', ') }) })
  const getBtn = () => h('button', { type: 'button', class: 'term-ask-btn term-sync-btn', 'data-testid': 'term-sync-get', onclick: () => ui.term.syncMedia() }, tr('sync.getMedia'))
  // GitHub mode: a reader of a project nobody linked yet waits for an editor (nothing else to say)
  if (v.editorFirst) { status = tr('github.readerWaits'); items.length = 0 }
  const first = items.shift()
  syncText.textContent = [status, first?.text].filter(Boolean).join(' · ')
  const head: Node[] = [syncText]
  if (first?.get) head.push(getBtn())
  if (v.state === 'off' && (v.off === 'missing' || v.off === 'refused' || v.off === 'cloud' || v.off === 'overlap' || v.off === 'too_many_files')) head.push(h('button', { type: 'button', class: 'term-ask-btn term-sync-btn', 'data-testid': 'term-sync-choose', onclick: () => ui.term.chooseFolder() }, tr('sync.chooseFolder')))
  // GitHub mode: the quiet line at the end for an editor
  syncGitHub.hidden = !v.canGitHub || s.ask?.kind === 'sync-github'
  syncGitHub.textContent = tr('github.switchLink')
  head.push(syncGitHub)
  syncHead.replaceChildren(...head)
  syncMore.hidden = !items.length
  ;(syncMore.firstElementChild as HTMLElement).textContent = tr('sync.details')
  syncMoreList.replaceChildren(...items.map((x) => h('div', { class: 'term-sync-item' }, h('span', {}, x.text), ...(x.get ? [getBtn()] : []))))
}

/** The line under a received-code Run question, by what the run would have been without the received code: asked
 * once (it ran with no click), or asked with Always allow not offered this time (it had one); none when it was asked
 * with no Always anyway (the received-code line says why). */
function pulledWhyKey(was: 'allow' | 'offer' | 'ask' | undefined, area: 'term' | 'github'): 'term.whyPulled' | 'term.whyPulledOnce' | 'github.whyPulled' | null {
  if (was === 'allow') return 'term.whyPulledOnce'
  if (was === 'offer') return area === 'github' ? 'github.whyPulled' : 'term.whyPulled'
  return null
}

/** GitHub mode on the bar and the pane (main/terminal.ts howSynced, githubView). Runs after the bar's own render: for
 * the GitHub questions it sets the words, the list and the buttons; on a Run question it words the received-code line
 * for new commits. */
function renderGitHub(s: TermState) {
  const a = s.ask
  const kind = a?.kind
  const mine = kind === 'sync-github'
  const pick = mine && a?.github === 'pick'
  askRepos.hidden = !pick
  if (a && mine) {
    const project = a.sync?.folder ?? s.project ?? ''
    askText.textContent = a.github === 'pick' ? tr('github.pickAsk', { project }) : a.github === 'empty' ? tr('github.emptyAsk') : a.github === 'error' ? a.said || tr('github.failed') : a.github === 'reset' ? tr('github.resetAsk', { project }) : tr('github.connectAsk')
    askLine.hidden = askWhere.hidden = askAlways.hidden = true
    // switching a project Trina's sync keeps: one line says it stops for everyone
    askSyncNote.hidden = !(pick && a.replace)
    askSyncNote.textContent = pick && a.replace ? tr('github.replaceNote') : ''
    askRun.textContent = a.github === 'pick' ? tr('github.useRepo') : a.github === 'empty' ? tr('github.chooseOnGitHub') : a.github === 'error' ? tr('github.tryAgain') : a.github === 'reset' ? tr('github.resetConfirm') : tr('github.connect')
    askDeny.textContent = tr('sync.notNow')
    if (pick) {
      const list = a.repos ?? []
      const now = [...askRepos.options].map((o) => o.value)
      if (now.join('\n') !== list.join('\n')) askRepos.replaceChildren(...list.map((r) => h('option', { value: r }, r)))
      askRepos.setAttribute('aria-label', tr('github.pickAsk', { project }))
    }
  } else if (a && a.pulledGit) {
    askPulled.textContent = tr('github.pulled')
    const pulledWhy = pulledWhyKey(a.pulledWas, 'github')
    if (a.why === 'pulled' && pulledWhy) askWhy.textContent = tr(pulledWhy)
  }
  if (a && a.why === 'github') { askWhy.hidden = false; askWhy.textContent = tr('github.whyLine') }
  const g = s.github
  ghLine.hidden = !g
  if (!g) return
  // the repository's name only for the person who set it and admins; others are told whom to ask for it
  const ask = g.linker ? tr('github.askLinker', { name: g.linker }) : tr('github.askEditor')
  ghText.textContent = g.repo ? [tr('github.uses', { repo: g.repo }), g.clone ? tr('github.cloneHint') : ''].filter(Boolean).join(' · ') : `${tr('github.usesOther')} ${ask}`
  // the repository moved or is gone: one plain line, the way out is an admin's reset. Only the linker's GitHub sign-in
  // lapsed (the repository may be fine): they connect GitHub again
  if (g.gone) ghText.textContent = tr('github.gone')
  else if (g.signedOut) ghText.textContent = g.mine ? tr('github.signedOutMine') : g.linker ? tr('github.signedOut', { name: g.linker }) : tr('github.signedOutOther')
  ghReset.hidden = !g.canReset || s.ask?.kind === 'sync-github'
  ghReset.textContent = tr('github.resetLink')
  // a repository that moved or is gone has nothing to clone: no clone line, no Copy
  ghClone.hidden = ghCopy.hidden = !g.clone || !!g.gone
  if (ghClone.textContent !== (g.clone ?? '')) { ghClone.textContent = g.clone ?? ''; ghCopy.textContent = tr('github.copy') }
  if (!ghCopy.textContent) ghCopy.textContent = tr('github.copy')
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
