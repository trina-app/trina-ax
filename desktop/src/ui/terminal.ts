// The run card and the folder panel (docs/decisions/20261206-terminal-pane-removed.md; plan
// docs/AGENTS/plan/20261206-0939-terminal-pane-run-ui.md). There is no terminal: the person sees the AI's runs as steps
// in the chat. This page is the app's own view over the team page (main/app-window.ts placeCard):
//   - the run card, just above the composer, while the AI asks: what it does in the app's own words (never the AI's),
//     where (the folder's name; "your home folder"), the exact line in one mono row, one seal-coloured line for a risky
//     line, the AI's note muted, Details with the whole line and the rule Always allow adds, and the buttons in Claude
//     Code's order: Don't run · Always allow (when offered) · Run. Or the folder question first, or a copy / sync /
//     GitHub question in the same form.
//   - the folder panel, under the chat's folder chip or from the app menu: the chat's folder (change, unlink), the
//     folder sync's line and its few buttons, the first link's question, GitHub mode's line, and the programs the AI
//     left running, each with Stop.
// Only this page answers a run (main.ts fromTerm); the team page cannot.
import { fileListText, RISK_LINES_MAX, RISK_WHAT_MAX, ruleStart, TERM_ASK_LOCK_MS, type FolderPanelView, type RiskLine, type RunQuestion, type RunRisk, type TermState } from '../common/terminal'
import type { UiKey } from '../common/i18n'
import { elapsedParts, type SubAgentView } from '../common/sub-agents'
import { h, locale, onLocaleChange, tr, ui } from './dom'

const root = document.getElementById('root')!
/** this page is the folder panel's own view (folder-panel.html: docked on the right or a sheet), else the run card's
 * (docs/decisions/20261208-folder-side-panel.md) */
const SIDE = document.body.classList.contains('side')
let state: TermState | null = null

// ------------------------------------------------------------------ icons (one stroke, drawn here; no glyphs)

const ICONS: Record<string, string> = {
  run: 'M5 4l7 8-7 8M13 20h6',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  warn: 'M12 3l9.5 16.5h-19zM12 10v4M12 17.5v.01',
  close: 'M6 6l12 12M18 6L6 18',
  chevron: 'M9 6l6 6-6 6',
  stop: 'M7 7h10v10H7z',
  plus: 'M12 5v14M5 12h14',
  pick: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 11v5M9.5 13.5h5',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  computer: 'M4 5h16v11H4zM9 20h6M12 16v4',
  branch: 'M6 4v12M6 16a2 2 0 1 0 0 4a2 2 0 0 0 0-4M18 4a2 2 0 1 0 0 4a2 2 0 0 0 0-4M18 8c0 5-6 4-12 8',
  diff: 'M12 4v8M8 8h8M8 18h8',
  open: 'M14 4h6v6M20 4l-9 9M18 14v5H5V6h5',
  unlink: 'M9 15l6-6M10 6l1-1a4 4 0 0 1 6 6l-1 1M14 18l-1 1a4 4 0 0 1-6-6l1-1',
  file: 'M7 3h7l4 4v14H7zM14 3v4h4',
  chevronDown: 'M6 9l6 6 6-6',
  chevronUp: 'M6 15l6-6 6 6',
  openFolder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v2M3 7v10a2 2 0 0 0 2 2h6M15 15h6v6M21 15l-7 7',
  session: 'M4 5h16v11H9l-5 4z',
  bot: 'M12 8V4H8M4 8h16v12H4zM2 14h2M20 14h2M15 13v2M9 13v2',
}
function icon(name: keyof typeof ICONS, cls = 'rc-icon'): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', cls)
  svg.setAttribute('aria-hidden', 'true')
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  p.setAttribute('d', ICONS[name]!)
  svg.append(p)
  return svg
}

/** Text the team server sent (a chat's title, a shared chat's name, a refusal): one line, at most `max` characters, so
 * it never takes over the card (L4) */
function serverText(s: string, max = 40): string {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

/** A long line cut in the middle (its start and its end are what a person checks); the whole line is under Details. */
function middle(s: string, max = 96): string {
  const one = s.replace(/\s+/g, ' ')
  if (one.length <= max) return one
  const keep = max - 1
  return `${one.slice(0, Math.ceil(keep * 0.6))}…${one.slice(one.length - Math.floor(keep * 0.4))}`
}

// ------------------------------------------------------------------ the card

let askId = ''
let askShown = ''
let askOffer: string[] = []
/** when the question last changed: a press within a second of it is not taken (the main process checks the same) */
let askChanged = 0
const settled = () => Date.now() - askChanged >= 1000
let lock: ReturnType<typeof setTimeout> | undefined
/** the buttons are off now (a new question, or the card was placed or moved) */
let locked = false
let detailsOpen = false
const buttons: HTMLButtonElement[] = []

/** A new question: every button off for a moment, so a double-click or a key meant for the one before cannot answer
 * it (also the keyboard: the buttons are disabled). The first focus is Don't run. */
function lockAsk(card: HTMLElement) {
  clearTimeout(lock)
  askChanged = Date.now()
  locked = true
  for (const b of buttons) b.disabled = true
  card.dataset.locked = 'true'
  lock = setTimeout(() => {
    locked = false
    for (const b of buttons) b.disabled = false
    const now = root.querySelector<HTMLElement>('[data-testid="term-ask"]')
    if (now) delete now.dataset.locked
    // a mode row takes the focus with no ring (a ring next to the check read as a second choice): the ring comes with
    // the first key, as on the app's other rows
    const first = root.querySelector<HTMLButtonElement>('[data-first]')
    first?.focus(first.classList.contains('rc-mode') ? ({ focusVisible: false } as FocusOptions) : undefined)
    // until a press counts (settled, and the main process's own second): a button that looks ready takes the press
  }, Math.max(TERM_ASK_LOCK_MS, 1050))
}
const can = (b: HTMLButtonElement) => !!askId && !b.disabled && settled()

function btn(label: string, testid: string, onclick: (b: HTMLButtonElement) => void, o: { primary?: boolean; first?: boolean; title?: string; iconName?: keyof typeof ICONS } = {}): HTMLButtonElement {
  const b = h('button', { type: 'button', class: `rc-btn${o.primary ? ' rc-primary' : ''}`, 'data-testid': testid, ...(o.first ? { 'data-first': true } : {}), ...(o.title ? { title: o.title } : {}) }, ...(o.iconName ? [icon(o.iconName, 'rc-btn-icon')] : []), label) as HTMLButtonElement
  b.addEventListener('click', () => onclick(b))
  buttons.push(b)
  return b
}

const RISK_KEY: Record<Exclude<RunRisk, null>, UiKey> = {
  home: 'run.risk.home', downloaded: 'run.risk.downloaded', sudo: 'run.risk.sudo', deletes: 'run.risk.deletes', network: 'run.risk.network', remote: 'run.risk.remote', installs: 'run.risk.installs', outside: 'run.risk.outside', changes: 'run.risk.changes',
}
const risksOf = (q: RunQuestion): RiskLine[] => q.risks ?? (q.risk ? [{ kind: q.risk }] : [])
const WORDS_KEY: Record<NonNullable<RunQuestion['words']>, UiKey> = {
  install: 'run.words.install', make: 'run.words.make', download: 'run.words.download', change: 'run.words.change', check: 'run.words.check', wait: 'run.words.wait', run: 'run.words.run', homeWalk: 'run.words.homeWalk',
}

/** "In the Site folder" / "In your home folder", the shared chat or the other chat that asked */
function whereLine(q: RunQuestion): HTMLElement {
  const parts: (Node | string)[] = [q.home ? tr('run.whereHome') : tr('run.where', { folder: q.name })]
  if (q.shared) parts.push(' · ', tr('run.sharedChat', { chat: serverText(q.shared) }))
  else if (q.otherChat) {
    parts.push(' · ', q.otherChatTitle ? tr('run.otherChat', { chat: serverText(q.otherChatTitle) }) : tr('run.otherChatAny'))
    const id = q.otherChatId
    if (id) parts.push(' ', h('button', { type: 'button', class: 'rc-link', 'data-testid': 'term-ask-open-chat', onclick: () => ui.term.openChat(id) }, tr('run.openChat')))
  }
  return h('div', { class: 'rc-where', 'data-testid': 'term-ask-where' }, ...parts)
}

/** the app's own risk lines, one per category, most serious first: the sentence, then what the app read (the files,
 * the host) each in its own mono span */
function riskLines(q: RunQuestion): HTMLElement | null {
  const risks = risksOf(q).slice(0, RISK_LINES_MAX)
  if (!risks.length) return null
  return h('div', { class: 'rc-risks', 'data-testid': 'term-ask-risks' }, ...risks.map((r) => {
    const what = (r.what ?? []).slice(0, RISK_WHAT_MAX)
    const more = (r.what?.length ?? 0) - what.length
    return h('div', { class: 'rc-risk', 'data-testid': 'term-ask-risk', 'data-risk': r.kind }, icon('warn', 'rc-risk-icon'),
      h('div', { class: 'rc-risk-body' }, h('span', {}, tr(RISK_KEY[r.kind], { folder: q.name })),
        what.length ? h('div', { class: 'rc-values' }, ...what.map((w) => h('code', { class: 'rc-value', 'data-testid': 'term-ask-risk-value' }, r.kind === 'outside' ? folderPath(w) : w)),
          more > 0 ? h('span', { class: 'rc-more' }, tr('run.riskMore', { n: String(more) })) : null) : null))
  }))
}

/** the line under the buttons only where it tells the person something they can act on */
function whyLine(q: RunQuestion): HTMLElement | null {
  const key: UiKey | null = q.pulled?.length ? null : q.why === 'off' ? 'term.whyOff' : q.why === 'github' ? 'github.whyLine' : q.why === 'outside' && q.kind === 'run' && !q.home ? 'run.whyOutside' : null
  if (q.pulled?.length) {
    const text = q.pulledGit ? tr('github.pulled') : q.pulled.includes('*') ? tr('sync.pulledAll') : tr('sync.pulled', { files: fileListText(q.pulled, locale, (name) => tr('sync.fileName', { name }), (n) => tr('sync.pulledMore', { n: String(n) })) })
    const once = q.pulledWas === 'allow' ? tr('term.whyPulledOnce') : q.pulledWas === 'offer' ? tr(q.pulledGit ? 'github.whyPulled' : 'term.whyPulled') : ''
    return h('div', { class: 'rc-why', 'data-testid': 'term-ask-pulled' }, [text, once, tr('sync.editorNote')].filter(Boolean).join(' '))
  }
  return key ? h('div', { class: 'rc-why', 'data-testid': 'term-ask-why' }, tr(key)) : null
}

/** the run's folder for people: "홈 폴더", "홈 폴더/work/Site", or else the folder's own name; never `~`, a temporary
 * or another absolute path (the owner, 2026-12-07) */
const folderLabel = (q: RunQuestion) => q.home ? tr('run.homeFolder') : q.folder.startsWith('~/') || q.folder.startsWith('~\\') ? folderPath(q.folder) : tr('run.folderNamed', { folder: q.name })

/** the folder as a path for people: the home folder by its name, never `~` */
const folderPath = (folder: string) => folder === '~' ? tr('run.homeFolder') : folder.startsWith('~/') || folder.startsWith('~\\') ? `${tr('run.homeFolder')}${folder.slice(1)}` : folder

/** Details: the exact line (folded for every kind: the card is for people who do not read commands; the owner,
 * 2026-12-07) and what Always allow keeps. It opens by itself when the line has two or more risk categories or the app
 * could not read all of it: then the line itself is worth a look. */
function details(q: RunQuestion): HTMLElement {
  const risks = risksOf(q)
  const autoOpen = risks.length >= 2 || q.checked === false
  const body: Node[] = [h('code', { class: 'rc-code rc-code-full', 'data-testid': 'term-ask-full' }, q.command)]
  // what Always allow would keep: behind its own small toggle, closed even when Details opens by itself (the owner,
  // 2026-12-07: an opened card is the command, not a wall of rules)
  if (q.offer.length) {
    const rules = h('details', { class: 'rc-details rc-rules', 'data-testid': 'term-ask-rules' }, h('summary', {}, icon('chevron', 'rc-chev'), tr('run.rulePreview')),
      h('div', { class: 'rc-sub' }, tr('run.alwaysCovers')), h('code', { class: 'rc-code', 'data-testid': 'term-ask-patterns' }, `${q.offer.join('\n')}\n${folderLabel(q)}`), h('div', { class: 'rc-sub' }, tr('term.alwaysNote')))
    rules.addEventListener('toggle', () => reportSize())
    body.push(rules)
  }
  const d = h('details', { class: 'rc-details', 'data-testid': 'term-ask-details', ...(detailsOpen || autoOpen ? { open: true } : {}), ...(autoOpen ? { 'data-auto-open': true } : {}) }, h('summary', {}, icon('chevron', 'rc-chev'), tr('run.details')), ...body)
  d.addEventListener('toggle', () => { detailsOpen = (d as HTMLDetailsElement).open; reportSize() })
  return d
}

/** the Always button's tooltip: what its rule covers, in words */
function alwaysTitle(q: RunQuestion): string {
  const starts = q.offer.map(ruleStart)
  return starts.length === 1 && starts[0]!.exact ? tr('term.alwaysExact', { folder: q.name }) : tr('term.alwaysStart', { folder: q.name, start: starts.map((x) => x.start).join(tr('term.alwaysOr')) })
}

/** Auto mode's plain reason for a run the review refused, by its category (the server's words are never shown) */
function blockedWhy(reason: string | undefined): UiKey {
  const r = reason ?? ''
  if (/destructive|unwanted/i.test(r)) return 'blocked.destructive'
  if (/oversight|untrusted|download/i.test(r)) return 'blocked.download'
  if (/leak|sensitive|exfil|credential/i.test(r)) return 'blocked.leak'
  return 'blocked.risky'
}

/** Auto mode's sheet (the composer's pill on the desktop, or the one-time question): 매번 묻기 / 자동, the app's own card.
 * The two modes are the choices themselves, rows like the folder question's: a press on a row chooses it, and the mode
 * now has a check. (Launch day 12-07: they were two lines of muted text that looked like choices but took no press, so
 * a click selected their text and the selection's colour drew odd highlights.) The first focus is the mode now, so an
 * Enter meant for something else changes nothing. A connection that cannot use Auto: the reason and 닫기 only. */
function autoCard(q: RunQuestion): HTMLElement {
  buttons.length = 0
  const title = q.autoFirst === 'default' ? tr('auto.firstDefault') : q.autoFirst ? tr('auto.firstAllowed') : tr('auto.title')
  const now = q.autoNow === 'auto' ? 'auto' : 'ask'
  const head = h('div', { class: 'rc-head' }, icon('run', 'rc-head-icon'), h('div', { class: 'rc-titles' }, h('div', { class: 'rc-title', id: 'rc-title', 'data-testid': 'term-ask-title' }, title), h('div', { class: 'rc-where' }, tr('auto.scope'))))
  const choice = (mode: 'ask' | 'auto', key: UiKey, note: UiKey) => {
    const on = mode === now
    const b = h('button', { type: 'button', class: 'rc-choice rc-mode', 'data-testid': `auto-${mode}`, ...(on ? { 'data-now': true, 'aria-current': 'true', 'data-first': true } : {}) },
      h('span', { class: 'rc-mode-text' }, h('span', { class: 'rc-choice-name' }, tr(key)), h('span', { class: 'rc-mode-note' }, tr(note))),
      on ? icon('check', 'rc-mode-check') : h('span', { class: 'rc-mode-check', 'aria-hidden': 'true' })) as HTMLButtonElement
    b.addEventListener('click', () => can(b) && ui.term.answer(askId, mode === 'auto', askShown))
    buttons.push(b)
    return b
  }
  const body = q.autoOff
    ? h('div', { class: 'rc-foot' }, h('div', { class: 'rc-why', 'data-testid': 'auto-off' }, tr(q.autoOff === 'team' ? 'auto.offTeam' : q.autoOff === 'engine' ? 'auto.offEngine' : 'auto.offConnection')),
      h('div', { class: 'rc-actions' }, btn(tr('auto.close'), 'auto-close', (b) => can(b) && ui.term.answer(askId, false, askShown), { first: true, primary: true })))
    : h('div', { class: 'rc-choices', role: 'group', 'aria-label': title }, choice('ask', 'auto.ask', 'auto.askNote'), choice('auto', 'auto.auto', 'auto.autoNote'))
  return h('section', { class: 'rc-card', role: 'alertdialog', 'aria-labelledby': 'rc-title', 'data-testid': 'term-ask', 'data-kind': 'auto-mode', ...(q.autoFirst ? { 'data-one-time': true } : {}) }, head, body)
}

function runCard(q: RunQuestion): HTMLElement {
  // the headline (plan 20261207-0239, as Claude Code and Codex): the AI's own description of the line; none, the app's
  // kind words. What the line really does is the line itself, shown below, and the app's own risk lines
  const title = q.kind === 'run' ? (q.note || tr(WORDS_KEY[q.words ?? 'run'])) : q.kind === 'blocked' ? tr('blocked.title') : q.kind === 'write' ? tr('write.title') : q.kind === 'in' ? tr('term.filesIn') : q.kind === 'out' ? tr('term.filesOut') : tr('sync.deletesAsk', { count: String(q.sync?.count ?? 0), place: q.sync?.folder ?? '' })
  // a run's line is under Details (folded; plan 20261207-0239); the file names of a copy question stay on the face
  const folded = q.kind === 'run' || q.kind === 'blocked'
  const line = q.kind === 'sync-deletes' || folded ? null : h('code', { class: 'rc-code rc-line', 'data-testid': 'term-ask-line', title: q.command }, q.command)
  const yes = q.kind === 'in' ? tr('term.copy') : q.kind === 'out' ? tr('term.send') : q.kind === 'sync-deletes' ? tr('sync.delete') : q.kind === 'write' ? tr('write.save') : tr('term.askRun')
  const no = q.kind === 'run' ? tr('term.askDeny') : q.kind === 'blocked' ? tr('auto.close') : q.kind === 'write' ? tr('write.dont') : q.kind === 'sync-deletes' ? tr('sync.keepTeam') : tr('term.dontCopy')
  buttons.length = 0
  const row = h('div', { class: 'rc-actions' },
    btn(no, 'term-ask-deny', (b) => can(b) && ui.term.answer(askId, false, askShown), { first: true }),
    ...(askOffer.length ? [btn(tr('term.askAlways'), 'term-ask-always', (b) => can(b) && ui.term.answer(askId, true, askShown, askOffer), { title: alwaysTitle(q) })] : []),
    btn(yes, 'term-ask-run-confirm', (b) => can(b) && ui.term.answer(askId, true, askShown), { primary: true }),
  )
  const auto = q.kind === 'run' ? autoLine(q) : null
  return h('section', { class: 'rc-card', role: 'alertdialog', 'aria-labelledby': 'rc-title', 'aria-describedby': 'rc-desc', 'data-testid': 'term-ask', 'data-kind': q.kind },
    h('div', { class: 'rc-head' },
      icon('run', 'rc-head-icon'),
      h('div', { class: 'rc-titles' },
        h('div', { class: 'rc-title', id: 'rc-title', 'data-testid': 'term-ask-title' }, title),
        // the headline is the AI's words: said so, in the app's own muted text outside the headline (review of #1210)
        q.kind === 'run' && q.note ? h('div', { class: 'rc-by', 'data-testid': 'term-ask-by-ai' }, tr('run.byAi')) : null,
        h('div', { id: 'rc-desc' }, whereLine(q), q.kind !== 'run' && q.note ? h('div', { class: 'rc-note', 'data-testid': 'term-ask-note' }, tr('run.note', { note: q.note })) : null)),
      queuedLabel()),
    line,
    q.kind === 'out' && q.shared ? h('div', { class: 'rc-sub' }, tr('term.filesOutShared')) : null,
    q.kind === 'in' ? h('div', { class: 'rc-sub' }, tr('run.inNote')) : null,
    q.kind === 'blocked' ? h('div', { class: 'rc-why', 'data-testid': 'term-blocked-why' }, tr(blockedWhy(q.blockReason))) : null,
    q.kind === 'blocked' ? h('div', { class: 'rc-sub' }, tr('blocked.runNote')) : null,
    q.kind === 'write' && q.protectedPath ? h('div', { class: 'rc-why', 'data-testid': 'term-write-protected' }, tr('write.protected')) : null,
    q.kind === 'write' && q.preview !== undefined ? previewDetails(q.preview) : null,
    riskLines(q),
    // fail closed: a line the app could not check part by part says so (Details opens by itself)
    folded && q.checked === false ? h('div', { class: 'rc-sub rc-unchecked', 'data-testid': 'term-ask-unchecked' }, tr('run.unchecked')) : null,
    q.longRunning ? h('div', { class: 'rc-sub', 'data-testid': 'term-ask-long' }, tr('run.long')) : null,
    folded ? details(q) : null,
    // what Always allow covers, on the card's face, as Claude Code says "don't ask again for: …" (re-review of #1210)
    askOffer.length && q.kind === 'run' ? h('div', { class: 'rc-sub', 'data-testid': 'term-ask-always-line' }, tr('run.alwaysLine', { rule: alwaysTitle(q) })) : null,
    h('div', { class: 'rc-foot' }, whyLine(q), auto, row),
  )
}

/** 매번 묻기 (plan 20261207-0238-auto-outside-to-classifier): the quiet "자동 모드로 바꾸기" that opens the mode sheet in
 * front of the card (it is one of the card's buttons, so it is locked with them), or, after switching from here or the
 * one-time question, that this run still asks and the next ones go in 자동 */
function autoLine(q: RunQuestion): HTMLElement | null {
  if (q.autoSwitched) return h('div', { class: 'rc-why', 'data-testid': 'term-ask-auto-switched' }, tr('auto.switchedNote'))
  if (!q.autoLink) return null
  const b = h('button', { type: 'button', class: 'rc-link', 'data-testid': 'term-ask-auto-link' }, tr('auto.link')) as HTMLButtonElement
  b.addEventListener('click', () => can(b) && ui.term.autoMode(askId, askShown))
  buttons.push(b)
  return h('div', { class: 'rc-sub', 'data-testid': 'term-ask-auto' }, b)
}

/** a write's new text, under Details (the start of it) */
function previewDetails(text: string): HTMLElement {
  const d = h('details', { class: 'rc-details', 'data-testid': 'term-write-preview' }, h('summary', {}, icon('chevron', 'rc-chev'), tr('run.details')), h('code', { class: 'rc-code rc-code-full' }, text))
  d.addEventListener('toggle', () => reportSize())
  return d
}

function queuedLabel(): HTMLElement | null {
  const n = state?.queued ?? 0
  return n ? h('span', { class: 'rc-queued', 'data-testid': 'term-ask-queued' }, tr('run.more', { n: String(n) })) : null
}

/** the folder question: which folder first (recent and matching folders, the picker, a new folder) */
function folderCard(q: RunQuestion): HTMLElement {
  buttons.length = 0
  const rows = (q.choices ?? []).map((c) => {
    const b = h('button', { type: 'button', class: 'rc-choice', 'data-testid': 'term-folder-choice', 'data-choice': c.id }, icon('folder', 'rc-choice-icon'), h('span', { class: 'rc-choice-name' }, c.name), h('span', { class: 'rc-choice-path', title: c.path }, middle(c.path, 44))) as HTMLButtonElement
    b.addEventListener('click', () => can(b) && ui.term.folderChoice(askId, askShown, c.id))
    buttons.push(b)
    return b
  })
  const pick = btn(tr('folder.pick'), 'term-folder-pick', (b) => can(b) && ui.term.folderPick(askId, askShown), { iconName: 'pick' })
  const make = btn(tr('folder.new'), 'term-folder-new', (b) => can(b) && ui.term.folderNew(askId, askShown), { iconName: 'plus', title: tr('folder.newNote', { name: q.newName || q.name || 'Trina' }) })
  // the first focus is Cancel (review M2): an Enter meant for something else never picks a folder
  const cancel = btn(tr('folder.cancel'), 'term-ask-deny', (b) => can(b) && ui.term.answer(askId, false, askShown), { first: true })
  return h('section', { class: 'rc-card', role: 'alertdialog', 'aria-labelledby': 'rc-title', 'data-testid': 'term-ask', 'data-kind': 'folder' },
    h('div', { class: 'rc-head' },
      icon('folder', 'rc-head-icon'),
      h('div', { class: 'rc-titles' },
        h('div', { class: 'rc-title', id: 'rc-title', 'data-testid': 'term-ask-title' }, tr('folder.ask')),
        h('div', { class: 'rc-where', ...(q.overlap ? { 'data-testid': 'term-folder-overlap' } : {}) }, q.overlap ? tr('sync.offOverlap') : q.missing ? tr('folder.missing', { name: q.missing }) : q.once ? tr('folder.onceNote') : tr('folder.note'),
          q.otherChat ? ` · ${q.otherChatTitle ? tr('run.otherChat', { chat: serverText(q.otherChatTitle) }) : tr('run.otherChatAny')}` : '')),
      queuedLabel()),
    rows.length ? h('div', { class: 'rc-choices', role: 'group', 'aria-label': tr('folder.ask') }, ...rows) : null,
    h('div', { class: 'rc-foot rc-foot-split' }, h('div', { class: 'rc-actions rc-actions-start' }, pick, make), h('div', { class: 'rc-actions' }, cancel)),
  )
}

/** GitHub mode's questions (main/terminal.ts useGitHub, resetGitHub), on the same card */
function githubCard(q: RunQuestion): HTMLElement {
  buttons.length = 0
  const project = q.sync?.folder ?? ''
  // the headline is the app's own words; a refusal's sentence from the team server is a quieter line under it (L4)
  const title = q.github === 'pick' ? tr('github.pickAsk', { project: serverText(project) }) : q.github === 'empty' ? tr('github.emptyAsk') : q.github === 'error' ? tr('github.failed') : q.github === 'reset' ? tr('github.resetAsk', { project: serverText(project) }) : tr('github.connectAsk')
  const yes = q.github === 'pick' ? tr('github.useRepo') : q.github === 'empty' ? tr('github.chooseOnGitHub') : q.github === 'error' ? tr('github.tryAgain') : q.github === 'reset' ? tr('github.resetConfirm') : tr('github.connect')
  let select: HTMLSelectElement | null = null
  if (q.github === 'pick') {
    select = h('select', { class: 'rc-select', 'data-testid': 'term-ask-repos', 'aria-label': title }, ...(q.repos ?? []).map((r) => h('option', { value: r }, r))) as HTMLSelectElement
  }
  const run = btn(yes, 'term-ask-run-confirm', (b) => {
    if (!can(b)) return
    if (select) { if (select.value) ui.term.pickRepo(askId, askShown, select.value) } else ui.term.answer(askId, true, askShown)
  }, { primary: true })
  return h('section', { class: 'rc-card', role: 'alertdialog', 'aria-labelledby': 'rc-title', 'data-testid': 'term-ask', 'data-kind': 'sync-github' },
    h('div', { class: 'rc-head' }, icon('folder', 'rc-head-icon'), h('div', { class: 'rc-titles' }, h('div', { class: 'rc-title', id: 'rc-title', 'data-testid': 'term-ask-title' }, title)), queuedLabel()),
    q.github === 'error' && q.said ? h('div', { class: 'rc-sub rc-server', 'data-testid': 'term-ask-said' }, serverText(q.said, 200)) : null,
    select,
    q.github === 'pick' && q.replace ? h('div', { class: 'rc-sub' }, tr('github.replaceNote')) : null,
    h('div', { class: 'rc-foot' }, h('div', { class: 'rc-actions' }, btn(tr('sync.notNow'), 'term-ask-deny', (b) => can(b) && ui.term.answer(askId, false, askShown), { first: true }), run)),
  )
}

// ------------------------------------------------------------------ the folder panel

/** A row in the panel (T3 Code's thread details anatomy, threadDetailsPanelStyles.ts): a 16 px icon, a 13 px label cut
 * with an ellipsis, muted meta on the right, 32 px tall. A button when it does something. */
function row(o: { icon: keyof typeof ICONS; label: string | Node; meta?: (Node | string | null)[]; testid?: string; title?: string; onclick?: () => void; cls?: string; attrs?: Record<string, string> }): HTMLElement {
  const kids = [icon(o.icon, 'fp-row-icon'), h('span', { class: 'fp-row-label' }, o.label), ...(o.meta?.length ? [h('span', { class: 'fp-row-meta' }, ...o.meta)] : [])]
  const attrs = { class: `fp-row${o.cls ? ` ${o.cls}` : ''}`, ...(o.testid ? { 'data-testid': o.testid } : {}), ...(o.title ? { title: o.title } : {}), ...o.attrs }
  return o.onclick ? h('button', { type: 'button', ...attrs, onclick: o.onclick }, ...kids) : h('div', attrs, ...kids)
}

/** T3's 24 px icon action on the right of a row */
function iconAction(name: keyof typeof ICONS, label: string, testid: string, onclick: () => void): HTMLElement {
  return h('button', { type: 'button', class: 'fp-icon-action', 'data-testid': testid, 'aria-label': label, title: label, onclick }, icon(name, 'fp-row-icon'))
}

/** A section (T3's ThreadDetailsSection): its rows, and a small muted heading only when it has something to say (a
 * count, a status). A section with no rows is not drawn at all (the card never shows an empty section or a sentence that
 * says it is empty); a hairline goes only between sections that are drawn (ui.css). */
function section(testid: string, label: string, heading: string | null, rows: (Node | null)[]): HTMLElement | null {
  const kids = rows.filter((x): x is Node => !!x)
  if (!kids.length) return null
  return h('section', { class: 'fp-section', 'data-testid': testid, 'aria-label': label },
    heading ? h('h3', { class: 'fp-heading' }, heading) : null, ...kids)
}

/** "Running · 2" (T3's "Lineage · 2 running") */
const counted = (title: string, n: number) => tr('panel.counted', { title, n: String(n) })

/** "Open in Finder", "Open in File Explorer", "Open in Files" */
const openKey = (): UiKey => /Mac/i.test(navigator.platform) ? 'panel.openFinder' : /Win/i.test(navigator.platform) ? 'panel.openExplorer' : 'panel.openFiles'

/** What the person opened in the card (the folder's menu, a list's "Show N more"): kept while the panel is open, so a
 * new state drawn under it keeps it; forgotten when it closes. */
const opened = new Set<'menu' | 'files' | 'claude' | 'running' | 'agents'>()
/** T3's density: `compact` when the whole card is taller than the room it has (main/app-window.ts placeSide sends the
 * room): the session and running lists show their first rows and "Show N more". */
type Density = 'full' | 'compact'
const COMPACT_ROWS = 2
let panelRoom = 0

/** T3's "Show N more" / "Show less" (ThreadDetailsMoreButton): a muted row with a chevron */
function moreToggle(key: 'files' | 'claude' | 'running', hidden: number, testid: string): HTMLElement {
  const open = opened.has(key)
  return h('button', { type: 'button', class: 'fp-row fp-more', 'data-testid': testid, 'aria-expanded': String(open), onclick: () => { if (open) opened.delete(key); else opened.add(key); renderSide() } },
    icon(open ? 'chevronUp' : 'chevronDown', 'fp-row-icon'), h('span', { class: 'fp-row-label' }, open ? tr('panel.showLess') : tr('panel.showMore', { n: String(hidden) })))
}

/** a list that shows its first rows in compact density, the rest behind "Show N more" */
function capped(key: 'claude' | 'running', rows: HTMLElement[], density: Density, testid: string): HTMLElement[] {
  if (density === 'full' || rows.length <= COMPACT_ROWS + 1) return rows
  if (opened.has(key)) return [...rows, moreToggle(key, 0, testid)]
  return [...rows.slice(0, COMPACT_ROWS), moreToggle(key, rows.length - COMPACT_ROWS, testid)]
}

/** The blocks of the card, in their order (T3's ThreadDetailsPanel / threadDetailsItems): each returns its section, or
 * null when it has nothing to show. The card only puts them in order. */
const BLOCKS: ((p: FolderPanelView, d: Density) => HTMLElement | null)[] = [workspaceBlock, (p) => (p.git && !p.all ? gitBlock(p.git) : null), agentsBlock, claudeBlock, runningBlock]

/** The folder panel (docs/decisions/20261209-folder-panel-t3-content.md): a card floating at the top right of the chat,
 * as tall as its content, laid out as T3 Code's thread details card: no title row, its blocks with no headings but a
 * count, empty ones left out. Escape and the chip close it; its close button shows only to the keyboard. */
function panel(p: FolderPanelView, density: Density): HTMLElement {
  buttons.length = 0
  const out: Node[] = []
  for (const block of BLOCKS) {
    const s = block(p, density)
    if (s) out.push(s)
  }
  const close = h('button', { type: 'button', class: 'fp-close', 'data-testid': 'term-panel-close', 'aria-label': tr('panel.close'), title: tr('panel.close'), onclick: () => ui.term.panelClose() }, icon('close', 'fp-row-icon'))
  const label = p.all ? tr('panel.title') : p.name ?? tr('panel.noFolder')
  return h('aside', { class: 'fp-card', role: 'complementary', 'aria-label': label, 'data-testid': 'term-panel', 'data-density': density }, ...out, close)
}

/** The first block, no heading (T3's workspace rows): this computer (its plain name, never its hostname) with Open in
 * Finder / Explorer / Files as an icon action; the folder as a split row (its name, the path as its tooltip; a chevron
 * for Change and Unlink); the first link's question; the folder sync's and GitHub mode's lines, muted. */
function workspaceBlock(p: FolderPanelView): HTMLElement | null {
  if (p.all && p.project === null) return null
  const rows: (Node | null)[] = []
  const canOpen = p.chosen && !!p.folder && !p.missing
  if (p.computer) rows.push(row({ icon: 'computer', label: p.computer, testid: 'term-computer', meta: canOpen ? [iconAction('openFolder', tr(openKey()), 'term-folder-reveal', () => ui.term.reveal())] : [], cls: 'fp-has-action' }))
  if (p.missing) rows.push(h('div', { class: 'rc-risk fp-note', 'data-testid': 'term-folder-missing' }, icon('warn', 'rc-risk-icon'), h('span', {}, tr('panel.missing'))))
  if (p.chosen && p.folder) {
    const name = row({ icon: 'folder', label: p.name ?? p.folder, testid: 'term-folder', title: p.folder, cls: 'fp-split-main', ...(canOpen ? { onclick: () => ui.term.reveal() } : {}) })
    if (p.project !== null) {
      const open = opened.has('menu')
      const chev = h('button', { type: 'button', class: 'fp-split-chev', 'data-testid': 'term-folder-menu', 'aria-label': tr('panel.folderActions'), title: tr('panel.folderActions'), 'aria-haspopup': 'menu', 'aria-expanded': String(open), onclick: () => { if (open) opened.delete('menu'); else opened.add('menu'); renderSide() } }, icon('chevronDown', 'fp-row-icon'))
      rows.push(h('div', { class: `fp-split${open ? ' fp-split-open' : ''}` }, name, h('span', { class: 'fp-split-sep', 'aria-hidden': 'true' }), chev))
      if (open) rows.push(h('div', { class: 'fp-menu', role: 'menu', 'aria-label': tr('panel.folderActions') },
        row({ icon: 'pick', label: tr('panel.change'), testid: 'term-folder-change', attrs: { role: 'menuitem' }, onclick: () => ui.term.chooseFolder() }),
        row({ icon: 'unlink', label: tr('panel.unlink'), testid: 'term-folder-unlink', title: tr('panel.unlinkNote'), attrs: { role: 'menuitem' }, onclick: () => ui.term.unlink() })))
    } else rows.push(name)
  } else if (p.project !== null) {
    // no folder yet: one plain line on what linking does (the owner, 12-09: the panel said only "No folder yet"); a
    // project chat's folder syncs with the project's team folder, a chat of its own with the chat's own folder
    if (!p.missing) rows.push(h('div', { class: 'fp-what', 'data-testid': 'term-folder-what' }, tr(p.chatFolder ? 'panel.whatChat' : 'panel.whatProject')))
    rows.push(row({ icon: 'pick', label: tr('panel.choose'), testid: 'term-folder-change', onclick: () => ui.term.chooseFolder() }))
  }
  if (p.linkAsk) rows.push(linkQuestion(p.linkAsk))
  if (p.sync) rows.push(syncBlock(p))
  if (p.github) rows.push(githubBlock(p))
  return section('term-computer-section', tr('panel.thisComputer'), null, rows)
}

/** the Git block, no heading: the branch (ahead / behind its upstream), Changes (+N −N against HEAD), the changed
 * files behind T3's "Show N more" */
function gitBlock(g: NonNullable<FolderPanelView['git']>): HTMLElement | null {
  const ab: Node[] = []
  if (g.upstream && g.ahead) ab.push(h('span', { title: tr('panel.ahead', { n: String(g.ahead) }) }, `↑${g.ahead}`))
  if (g.upstream && g.behind) ab.push(h('span', { title: tr('panel.behind', { n: String(g.behind) }) }, `↓${g.behind}`))
  const branch = row({ icon: 'branch', label: g.branch ?? tr('panel.detached'), meta: ab, testid: 'term-git-branch', title: g.branch ?? '' })
  const stat: (Node | string)[] = []
  if (g.changed && g.insertions !== undefined) {
    stat.push(h('span', { class: g.insertions ? 'fp-add' : '' }, `+${g.insertions}`), h('span', { class: g.deletions ? 'fp-del' : '' }, `−${g.deletions ?? 0}`))
  }
  const changes = row({ icon: 'diff', label: g.changed ? tr('panel.changes') : tr('panel.noChanges'), meta: stat, testid: 'term-git-changes', title: g.changed ? tr('panel.changedFiles', { n: String(g.changed) }) : '' })
  const rows: (Node | null)[] = [branch, changes]
  if (g.files.length) {
    rows.push(moreToggle('files', g.files.length, 'term-git-more'))
    if (opened.has('files')) {
      const files = g.files.map((f) => h('div', { class: 'fp-file', 'data-testid': 'term-git-file', 'data-kind': f.kind },
        h('span', { class: 'fp-file-path', title: f.path }, middle(f.path, 34)), h('span', { class: `fp-kind fp-kind-${f.kind === '??' ? 'new' : f.kind}` }, f.kind)))
      const more = g.changed > g.files.length ? h('div', { class: 'fp-file fp-file-rest' }, tr('panel.moreFiles', { n: String(g.changed - g.files.length) })) : null
      rows.push(h('div', { class: 'fp-files', 'data-testid': 'term-git-files' }, ...files, more))
    }
  }
  return section('term-git', tr('panel.git'), null, rows)
}

/** T3's compact elapsed time ("42s", "5m", "1.5h") in the panel's words */
function elapsed(ms: number): string {
  const e = elapsedParts(ms)
  return tr(e.unit === 's' ? 'panel.elapsedS' : e.unit === 'm' ? 'panel.elapsedM' : 'panel.elapsedH', { n: e.n })
}

/** A sub-agent's row (T3's lineage row, ThreadRelationshipsControl.tsx / ThreadRelationshipIcon.tsx): its icon with a
 * status dot, its description cut with an ellipsis, the time on the right (elapsed while it runs, its duration once
 * done, "Failed" when it failed); a sub-agent's own sub-agent indented. A press: the team page opens its step. No Stop:
 * the CLI runs its sub-agents inside one process (docs/decisions/20261209-folder-panel-agents.md). */
function agentRow(a: SubAgentView, nested: boolean): HTMLElement {
  const status = a.status === 'running' ? tr('panel.agentRunning') : a.status === 'failed' ? tr('panel.agentFailed') : tr('panel.agentDone')
  const title = a.title || tr('panel.agentUntitled')
  const time = a.status === 'failed'
    ? h('span', { class: 'fp-agent-time fp-agent-failed' }, tr('panel.agentFailed'))
    : h('span', { class: 'fp-agent-time', ...(a.status === 'running' ? { 'data-start': String(a.startedAt) } : {}) }, elapsed((a.endedAt ?? Date.now()) - a.startedAt))
  return h('button', { type: 'button', class: `fp-row fp-agent${nested ? ' fp-agent-nested' : ''}`, 'data-testid': 'term-agent', 'data-agent': a.id, 'data-status': a.status, title: `${title} · ${status}`, onclick: () => ui.term.agentOpen(a.id) },
    h('span', { class: 'fp-agent-icon' }, icon('bot', 'fp-row-icon'), h('span', { class: `fp-agent-dot fp-agent-dot-${a.status}`, 'aria-hidden': 'true' })),
    h('span', { class: 'fp-row-label' }, title),
    a.status === 'failed' ? time : h('span', { class: 'fp-row-meta' }, time))
}

/** rows in the CLI's order, each sub-agent's own sub-agents under it (indented when its parent is in the same list) */
function agentRows(list: SubAgentView[]): HTMLElement[] {
  const ids = new Set(list.map((a) => a.id))
  const out: HTMLElement[] = []
  const add = (parent: string | undefined, depth: number) => {
    for (const a of list) if ((a.parentId && ids.has(a.parentId) ? a.parentId : undefined) === parent) { out.push(agentRow(a, depth > 0)); if (depth < 3) add(a.id, depth + 1) }
  }
  add(undefined, 0)
  return out
}

/** The turn's sub-agents (T3's Lineage section): the running ones, then the finished ones under "Earlier agents N",
 * collapsed (T3's "Previous agents"). The heading counts the running ones and is left out with none running (a lone
 * "Earlier agents" row names itself, as T3's). None: no section. */
function agentsBlock(p: FolderPanelView): HTMLElement | null {
  const list = p.all ? [] : p.agents ?? []
  if (!list.length) return null
  const running = list.filter((a) => a.status === 'running')
  const earlier = list.filter((a) => a.status !== 'running')
  const rows: HTMLElement[] = agentRows(running)
  if (earlier.length) {
    const open = opened.has('agents')
    rows.push(h('button', { type: 'button', class: 'fp-row fp-earlier', 'data-testid': 'term-agents-earlier', 'aria-expanded': String(open), onclick: () => { if (open) opened.delete('agents'); else opened.add('agents'); renderSide() } },
      icon('bot', 'fp-row-icon'), h('span', { class: 'fp-row-label' }, tr('panel.agentsEarlier')),
      open ? null : h('span', { class: 'fp-row-meta' }, String(earlier.length)),
      icon('chevronDown', `fp-row-icon fp-chev${open ? '' : ' fp-chev-closed'}`)))
    if (open) rows.push(...agentRows(earlier))
  }
  return section('term-agents', tr('panel.agents'), running.length ? tr('panel.agentsRunning', { n: String(running.length) }) : null, rows)
}

/** the running sub-agents' times move once a second (only their text: the card is not drawn again) */
setInterval(() => {
  if (!SIDE) return
  for (const el of root.querySelectorAll<HTMLElement>('.fp-agent-time[data-start]')) {
    const t = elapsed(Date.now() - Number(el.dataset.start))
    if (el.textContent !== t) el.textContent = t
  }
}, 1000)

/** the linked folder's Claude Code sessions (docs/decisions/20261208-claude-session-home.md): a click asks the team page
 * to open that session's review. None: no section. */
function claudeBlock(p: FolderPanelView, density: Density): HTMLElement | null {
  const list = p.claude
  if (!list?.length) return null
  const rows = list.map((x) => row({ icon: 'session', label: serverText(x.title ?? tr('panel.claudeUntitled'), 60), meta: [ago(x.updatedAt)], testid: 'term-claude-session', title: x.title ?? '', attrs: { 'data-session': x.id }, onclick: () => ui.term.claudeOpen(x.id) }))
  return section('term-claude-sessions', tr('panel.claude'), counted(tr('panel.claude'), list.length), capped('claude', rows, density, 'term-claude-more'))
}

/** the programs the AI left running, each with Stop (a 24 px icon action, always shown: a person looks for it). None:
 * no section. */
function runningBlock(p: FolderPanelView, density: Density): HTMLElement | null {
  // empty: no section; but the app menu's panel ("Folder and running programs") is there to say what runs, so it says
  // that nothing does (and the card is never empty)
  if (!p.running.length) return p.all ? section('term-running-section', tr('panel.running'), null, [h('div', { class: 'fp-empty', 'data-testid': 'term-running-none' }, tr('panel.noneRunning'))]) : null
  const rows = p.running.map((r) => h('div', { class: 'fp-run-row', 'data-testid': 'term-running', 'data-run': r.id },
    h('div', { class: 'fp-row fp-has-action', title: r.command },
      h('span', { class: 'fp-dot-box', 'aria-hidden': 'true' }, h('span', { class: `rc-dot${r.waiting ? ' rc-dot-wait' : ''}` })),
      h('span', { class: 'fp-row-label' }, tr(WORDS_KEY[r.words]), ' ', h('code', { class: 'fp-run-cmd' }, middle(r.command, 40))),
      h('span', { class: 'fp-row-meta' }, r.otherChat ? h('span', { class: 'fp-tag' }, tr('panel.otherChat')) : null,
        h('button', { type: 'button', class: 'fp-icon-action', 'data-testid': 'term-running-stop', 'aria-label': `${tr('panel.stop')}: ${r.command}`, title: tr('panel.stop'), onclick: () => ui.term.stop(r.id) }, icon('stop', 'fp-row-icon fp-stop-icon')))),
    r.waiting ? h('div', { class: 'fp-sub rc-wait' }, tr('panel.waiting')) : null))
  return section('term-running-section', tr('panel.running'), counted(tr('panel.running'), p.running.length), capped('running', rows, density, 'term-running-more'))
}

/** "5 min ago", "3 h ago", "2 d ago" */
function ago(iso: string): string {
  const min = Math.floor((Date.now() - Date.parse(iso)) / 60_000)
  if (!Number.isFinite(min) || min < 1) return tr('panel.agoNow')
  if (min < 60) return tr('panel.agoMin', { n: String(min) })
  if (min < 48 * 60) return tr('panel.agoHours', { n: String(Math.floor(min / 60)) })
  return tr('panel.agoDays', { n: String(Math.floor(min / 1440)) })
}

/** the first link's question (send the folder's files; both sides hold files), in plain words, GitHub mode first for a
 * git folder */
function linkQuestion(q: NonNullable<FolderPanelView['linkAsk']>): HTMLElement {
  const title = q.kind === 'sync-first' ? tr('sync.firstAsk', { count: String(q.count ?? 0), size: sizeText(q.bytes ?? 0), folder: teamPlace(q.folder) }) : tr('sync.bothAsk', { folder: teamPlace(q.folder) })
  const b = (label: string, testid: string, choice: string, primary = false) => h('button', { type: 'button', class: `rc-btn rc-small${primary ? ' rc-primary' : ''}`, 'data-testid': testid, onclick: () => ui.term.linkAnswer(choice) }, label)
  const choices = q.kind === 'sync-first'
    ? [b(tr('sync.notNow'), 'term-link-no', 'no'), b(tr(q.git ? 'link.useTrina' : 'sync.send'), 'term-link-yes', 'yes', !q.git)]
    : [b(tr('sync.notNow'), 'term-link-no', 'no'), b(tr('sync.useTeam'), 'term-link-team', 'team'), b(tr('sync.combine'), 'term-link-yes', 'yes', !q.git)]
  if (q.git) choices.push(b(tr('link.useGitHub'), 'term-link-github', 'github', true))
  // a compact notice in "This computer" (the owner, 12-08: it was a big card at the top of the panel); the notes are
  // under the notice's own Details, the three choices stay as they were
  const notes = [q.git ? tr('link.git') : null, q.kind === 'sync-both' ? tr('link.combineNote') : null, q.kind === 'sync-both' ? tr('link.teamNote', { moved: tr('sync.beforeLinking', { name: q.name ?? '' }) }) : null].filter((x): x is string => !!x)
  return h('div', { class: 'fp-notice', 'data-testid': 'term-link-ask', 'data-kind': q.kind, role: 'group', 'aria-label': title },
    h('div', { class: 'fp-notice-text' }, h('span', { class: 'fp-notice-dot', 'aria-hidden': 'true' }), h('span', { class: 'fp-notice-title', title }, title)),
    // who sees the files once they are sent, in one plain line (the owner, 12-09: shared project chats)
    h('div', { class: 'rc-sub fp-notice-who', 'data-testid': 'term-link-who' }, tr('sync.whoSees')),
    notes.length ? h('details', { class: 'rc-details fp-notice-more' }, h('summary', {}, icon('chevron', 'rc-chev'), tr('run.details')), ...notes.map((n) => h('div', { class: 'rc-sub' }, n))) : null,
    h('div', { class: 'fp-notice-actions' }, ...choices))
}

/** "85 MB", "412 KB" */
function sizeText(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`
  return `${Math.max(1, Math.round(n / 1e3))} KB`
}

/** A team folder's path in the words people see, as the Files screen names it ("Projects › Spring promo"); never the
 * raw path. */
function teamPlace(p: string): string {
  const segs = p.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean)
  if (!segs.length) return p
  if (segs[0] === 'projects') return [tr('sync.placeProjects'), ...segs.slice(1)].join(' › ')
  if (segs[0] === 'users' && segs.length >= 2) return [tr('sync.placeMine'), ...segs.slice(2)].join(' › ')
  if (segs[0] === 'shared') return [tr('sync.placeShared'), ...segs.slice(1)].join(' › ')
  return segs.join(' › ')
}

/** The folder sync's line (main/terminal.ts syncView): the status and the most urgent item, the rest behind Details. */
function syncBlock(p: FolderPanelView): HTMLElement {
  const v = p.sync!
  let status = ''
  if (v.state === 'offline') status = tr('sync.offline')
  else if (v.state === 'waiting') status = tr('sync.waiting')
  else if (v.state === 'off') {
    const off = v.off
    status = v.message && (off === 'no_access' || off === 'other') ? v.message : off === 'bad_path' ? tr('sync.offBadPath') : off === 'read_only' ? tr('sync.readOnly') : off === 'git_missing' ? tr('sync.offGit') : off === 'github_mode' ? tr('sync.offGitHub') : off === 'repo_gone' ? tr('github.gone') : off === 'left_out' ? tr('sync.offLeftOut') : off === 'no_project' ? tr('sync.offNoPlace') : off === 'no_access' || off === 'bad_subfolder' ? tr('sync.offAccess', { folder: teamPlace(v.folder || p.project || '') }) : off === 'guest' ? tr('sync.offGuest') : off === 'repo_full' ? tr('sync.offFull') : off === 'storage_full' ? tr('sync.offStorage') : off === 'too_many_roots' || off === 'nested_root' ? tr('sync.offRoots') : off === 'missing' ? tr('sync.offMissing') : off === 'too_many_files' ? tr('sync.offMany') : off === 'not_now' || off === 'not_linked' ? tr('sync.offNotNow') : off === 'refused' ? tr('sync.offRefused') : off === 'cloud' ? tr('sync.offCloud') : off === 'overlap' ? tr('sync.offOverlap') : off === 'busy' ? tr('sync.offBusy') : off === 'cloud_check' ? tr('sync.offCloudCheck') : off === 'too_large' ? tr('sync.offTooLarge') : tr('sync.offOther')
  } else if (v.at && !v.combine) {
    const min = Math.floor((Date.now() - v.at) / 60_000)
    status = min < 1 ? tr('sync.justNow') : min < 60 ? tr('sync.minAgo', { n: String(min) }) : tr('sync.hoursAgo', { n: String(Math.floor(min / 60)) })
  }
  const items: { text: string; get?: true }[] = []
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
  if (v.limitedHere.length) items.push({ text: tr('sync.limitedLater', { folders: v.limitedHere.join(', ') }) })
  const leftOut = v.leftOut.filter((f) => !v.limitedHere.includes(f))
  if (leftOut.length) items.push({ text: tr('sync.leftOut', { folders: leftOut.join(', ') }) })
  if (v.editorFirst) { status = tr('github.readerWaits'); items.length = 0 }
  const get = () => h('button', { type: 'button', class: 'rc-btn rc-small', 'data-testid': 'term-sync-get', onclick: () => ui.term.syncMedia() }, tr('sync.getMedia'))
  const first = items.shift()
  const head: Node[] = [h('span', { class: 'rc-sync-text', 'data-testid': 'term-sync-text' }, [status, first?.text].filter(Boolean).join(' · '))]
  if (first?.get) head.push(get())
  if (v.state === 'off' && (v.off === 'missing' || v.off === 'refused' || v.off === 'cloud' || v.off === 'overlap' || v.off === 'too_many_files')) head.push(h('button', { type: 'button', class: 'rc-btn rc-small', 'data-testid': 'term-sync-choose', onclick: () => ui.term.chooseFolder() }, tr('sync.chooseFolder')))
  const more = items.length ? h('details', { class: 'rc-details', 'data-testid': 'term-sync-more' }, h('summary', {}, icon('chevron', 'rc-chev'), tr('sync.details')), ...items.map((x) => h('div', { class: 'rc-sync-item' }, h('span', {}, x.text), ...(x.get ? [get()] : [])))) : null
  if (more) more.addEventListener('toggle', reportSize)
  const github = v.canGitHub && state?.ask?.kind !== 'sync-github' ? h('button', { type: 'button', class: 'rc-link', 'data-testid': 'term-sync-github', onclick: () => ui.term.useGitHub() }, tr('github.switchLink')) : null
  return h('div', { class: 'fp-line', 'data-testid': 'term-sync' }, h('div', { class: 'rc-sync-head' }, ...head), more, github)
}

/** GitHub mode's line (main/terminal.ts githubView) */
function githubBlock(p: FolderPanelView): HTMLElement {
  const g = p.github!
  const ask = g.linker ? tr('github.askLinker', { name: g.linker }) : tr('github.askEditor')
  let text = g.repo ? [tr('github.uses', { repo: g.repo }), g.clone ? tr('github.cloneHint') : ''].filter(Boolean).join(' · ') : `${tr('github.usesOther')} ${ask}`
  if (g.gone) text = tr('github.gone')
  else if (g.signedOut) text = g.mine ? tr('github.signedOutMine') : g.linker ? tr('github.signedOut', { name: g.linker }) : tr('github.signedOutOther')
  const clone = g.clone && !g.gone ? g.clone : null
  return h('div', { class: 'fp-line', 'data-testid': 'term-github' },
    h('span', { class: 'rc-sync-text', 'data-testid': 'term-github-text' }, text),
    clone ? h('code', { class: 'rc-code', 'data-testid': 'term-github-clone' }, clone) : null,
    clone ? h('button', { type: 'button', class: 'rc-btn rc-small', 'data-testid': 'term-github-copy', onclick: (e: Event) => { ui.term.copy(clone); (e.currentTarget as HTMLElement).textContent = tr('github.copied') } }, tr('github.copy')) : null,
    g.canReset && state?.ask?.kind !== 'sync-github' ? h('button', { type: 'button', class: 'rc-link', 'data-testid': 'term-github-reset', onclick: () => ui.term.resetGitHub() }, tr('github.resetLink')) : null)
}

// ------------------------------------------------------------------ render

/** the card's height to the main process (its place over the page follows its content) */
function reportSize() {
  // the floating panel's view is as tall as its card (its whole content: a card capped by the window still asks for all)
  if (SIDE) {
    requestAnimationFrame(() => {
      const card = root.querySelector<HTMLElement>('[data-testid="term-panel"]')
      if (!card) return
      ui.term.panelSize(Math.ceil(card.scrollHeight + card.offsetHeight - card.clientHeight))
      watchSize(card)
    })
    return
  }
  requestAnimationFrame(() => {
    // the card's whole height (its scroll height: a panel capped by the window still asks for all of it) and the room
    // around it for its shadow
    const card = root.firstElementChild as HTMLElement | null
    // (nothing on the card: the last height stays, so the next question is placed once, at about its size)
    if (card) ui.term.size(Math.ceil(card.scrollHeight + 18))
    if (card) watchSize(card)
  })
}

/** Content that grows or shrinks after a render with no new state (a font that loads late, text that wraps again when
 * the view takes the panel's width) asks for its height again: the folder panel was cut off under its lower edge,
 * hiding a running program's Stop (Mac QA 12-06). The card's rows are watched, since a capped card's own box stays,
 * by their whole box: a row that grows by its padding or border keeps its content box (CI 12-07: missed then). */
const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(() => reportSize()) : null
let watched: HTMLElement | null = null
function watchSize(card: HTMLElement) {
  if (!sizes || watched === card) return
  sizes.disconnect()
  watched = card
  sizes.observe(card, { box: 'border-box' })
  for (const c of card.children) sizes.observe(c, { box: 'border-box' })
}
window.addEventListener('resize', () => reportSize())

function render() {
  if (SIDE) return renderSide()
  const s = state
  if (!s || !s.ask) {
    askId = ''
    askShown = ''
    askOffer = []
    root.replaceChildren()
    reportSize()
    return
  }
  if (s.ask) {
    const q = s.ask
    const changed = askId !== q.id || askShown !== q.command || askOffer.join('\n') !== q.offer.join('\n')
    if (changed) detailsOpen = false
    askId = q.id
    askShown = q.command
    askOffer = [...q.offer]
    const card = q.kind === 'folder' ? folderCard(q) : q.kind === 'sync-github' ? githubCard(q) : q.kind === 'auto-mode' ? autoCard(q) : runCard(q)
    root.replaceChildren(card)
    if (changed) lockAsk(card)
    else if (locked) { card.dataset.locked = 'true'; for (const b of buttons) b.disabled = true }
  }
  reportSize()
}

/** the folder panel's view: the floating card, or nothing. Its view is as tall as the card (reportSize). */
function renderSide() {
  const p = state?.panel
  if (!p) { opened.clear(); root.replaceChildren(); return }
  // a panel drawn again for a change keeps where it was scrolled to (a short window: Stop is further down) and the
  // control that had the keyboard (a "Show N more" or the folder's chevron draws it again)
  const before = root.querySelector<HTMLElement>('[data-testid="term-panel"]')
  const was = before?.scrollTop ?? 0
  const focus = focusKey(document.activeElement)
  let next = panel(p, 'full')
  root.replaceChildren(next)
  // T3's density: the whole card taller than its room shows fewer rows (measured in full each time, so it never flips)
  if (panelRoom > 0 && next.scrollHeight + next.offsetHeight - next.clientHeight > panelRoom) {
    next = panel(p, 'compact')
    root.replaceChildren(next)
  }
  // opened now (not drawn again for a change): T3 Code's popup comes in from 98 % and transparent
  if (!before) next.classList.add('fp-enter')
  if (was) next.scrollTop = was
  if (panelLocked) panelButtons(false)
  if (focus) for (const el of root.querySelectorAll<HTMLElement>('button')) if (focusKey(el) === focus) { el.focus(); break }
  reportSize()
}
/** which control this is, across a new drawing of the card */
function focusKey(el: Element | null): string {
  if (!(el instanceof HTMLElement) || !root.contains(el)) return ''
  const own = el.closest<HTMLElement>('[data-session], [data-run]')
  return [el.dataset.testid ?? '', own?.dataset.session ?? own?.dataset.run ?? ''].join('|')
}
ui.term.onPanelRoom((room) => {
  if (!SIDE || typeof room !== 'number' || room === panelRoom) return
  panelRoom = room
  renderSide()
})

// Escape: Don't run on the card (the main process takes it as a no once the question has been on the screen a moment;
// a move of the card, which turns the buttons off again, does not hold it back), or close the panel; Cmd/Ctrl+Shift+Enter
// is the app-wide way to the card (main/app-window.ts gives it the keyboard; here it focuses Don't run)
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  e.preventDefault()
  // the folder's open menu closes first, as T3's menus do; then the panel
  if (SIDE) { if (opened.has('menu')) { opened.delete('menu'); renderSide(); root.querySelector<HTMLElement>('[data-testid="term-folder-menu"]')?.focus() } else if (state?.panel) ui.term.panelClose(); return }
  if (state?.ask) { if (askId && root.querySelector('[data-testid="term-ask-deny"]')) ui.term.escape(askId, askShown) }
  else if (state?.panel) ui.term.panelClose()
})
window.addEventListener('focus', () => {
  const first = root.querySelector<HTMLButtonElement>('[data-first]:not(:disabled)')
  if (first && !root.contains(document.activeElement)) first.focus()
})

ui.term.onMoment((id) => {
  if (id === 'panel') return SIDE ? lockPanel() : undefined
  if (SIDE) return
  const card = root.querySelector<HTMLElement>('[data-testid="term-ask"]')
  if (card && id === askId) lockAsk(card)
})

/** the folder panel's buttons are off for its first moment (review M1; the main process takes no press then either) */
let panelLocked = false
let panelLock: ReturnType<typeof setTimeout> | undefined
function panelButtons(on: boolean) {
  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-testid="term-panel"] button:not([data-testid="term-panel-close"])')) b.disabled = !on
}
function lockPanel() {
  clearTimeout(panelLock)
  panelLocked = true
  panelButtons(false)
  panelLock = setTimeout(() => { panelLocked = false; panelButtons(true) }, 1050)
}
/** The main process sends the state after many operations, changed or not. A state the page already draws is not
 * drawn again: a rebuilt card or panel drops a press that lands in it, the keyboard focus and the panel's scroll place
 * (CI 12-07: the panel was rebuilt under a press on Stop). The minute is in the key while the sync line says how long
 * ago it last sent, so that line still moves. */
let drawn = ''
function take(s: TermState) {
  const key = JSON.stringify(s) + (s.panel?.sync?.at ? `@${Math.floor(Date.now() / 60_000)}` : '')
  state = s
  if (key === drawn) return
  drawn = key
  render()
}
ui.term.onState(take)
onLocaleChange(render)
void ui.term.state().then((s) => {
  if (!s) return
  take(s)
})
render()
