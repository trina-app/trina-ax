// The popup: connect (when not linked), the pairing wait, and when linked who it works for, online or not, Stop
// while the AI works, Disconnect. All words come from messages.ts: in the person's language once the team told it
// (i18n.ts), else the browser's (chrome.i18n).
import type { PopupStatus } from './worker'
import { extLocale, t, uiLanguage, useLocale } from './i18n'
import type { Locale } from './messages'
import { connectFailureKey } from './pair-errors'
import { appLinksOn, PANEL_COMMAND, shortcutText } from './platform'
import { plainHost, probeTeam } from './pairing'
import { guideOs, guideState, helperCanSetUp, setupDownload } from './setup-guide'
import { profileText, type LocalStatus } from './local'
import { parsePick, WELCOME_TAB_KEY, type WelcomePick } from './welcome'
const app = document.getElementById('app')!
/** the page in front's origin, only once it answered as a team (probeTeam): never just any site (the owner's 0.9.3
 * report: Connect on a non-team tab opened <site>/connect-chrome, a 404) */
let activeOrigin: string | null = null
let note = ''
/** the team address being typed (kept across the popup's re-renders) */
let typed = ''
let otherOpen = false
/** the name the person types for this browser profile at Connect (kept across re-renders); empty: the profile's Google
 * account, else "Chrome on Mac" */
let label: string | null = null
/** Connect also asks Chrome (once, in the same prompt) to let the extension read the profile's Google account */
let askEmail = false
/** renaming a linked profile: the name being typed, or null */
let renaming: string | null = null
/** Chrome's prompt for the team address is open (this popup asked): nothing says "not allowed" until it is answered
 * (released-app QA of 0.22.0: the error showed while the prompt was still coming up) */
let asking = false
/** the language of the team page in front (read once it answered as a team): before any team told this profile the
 * person's language, the Connect screen speaks it (a Korean team page, an English Chrome: Korean), else Chrome's */
let pageLocale: Locale | null = null
/** the desktop app can link this profile from its Settings › AI browser here: on a Mac and on Linux, where it registers its
 * native helper; the Windows app registers none (desktop chrome-profiles.ts nativeHostDirs), so Windows gets no such
 * hint (QA TC-9639) */
let appLinks = false
/** the side panel's key as Chrome assigned it (null: none, the person can pick one), read once at open */
let panelKey: string | null = null
/** the page in front's address is allowed already (Chrome then asks nothing for it at Connect) */
let originGranted = false
/** the team Connect screen was opened from the first screen (standalone is the first choice when nothing is linked) */
let teamOpen = false
/** the standalone setup opened from a team-linked screen */
let localOpen = false
/** Stop using was pressed: only here, or remove from this computer too */
let stopAsking = false
/** the quiet look for the program on this computer is still going (the first screen says "Checking…", never the
 * installer it may not need) */
let probing = true
/** renaming this profile for the person's own AI apps: the name being typed, or null */
let localRenaming: string | null = null
/** how long after the program answers the popup waits for a running AI app to join before it says to restart one */
const JOIN_MS = 8000
/** opened as the first install's one tab (welcome.ts): the choice with one big button, until the person picks */
let welcome: WelcomePick | null = parsePick(location.search)

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { cls?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  const { cls, ...rest } = props
  Object.assign(e, rest)
  if (cls) e.className = cls
  e.append(...kids)
  return e
}

/** http(s) origin a team could live at, or null (the popup only offers https and a developer's localhost). */
function origin(raw: string): string | null {
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`)
    // a typed "not an address" is no host name (Chrome would keep it as not%20an%20address)
    if (!plainHost(u.hostname)) return null
    if (u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'))) return u.origin
  } catch {
    // not an address
  }
  return null
}

async function ask(msg: Record<string, unknown>): Promise<PopupStatus> {
  return chrome.runtime.sendMessage<PopupStatus>(asking ? { ...msg, asking: true } : msg)
}

/** Ask Chrome for access to this one team address, inside the click (a user gesture), then start pairing. An empty name
 * also asks, in the same prompt and only once, to read the profile's Google account: the profile is named after it. */
function connectTo(o: string) {
  const name = label ?? ''
  const u = new URL(o)
  const pattern = `${u.protocol}//${u.hostname}/*`
  const withEmail = askEmail && !name.trim()
  // the worker starts pairing when Chrome grants access, also if this popup closes while Chrome asks
  void chrome.runtime.sendMessage({ type: 'want', origin: o, label: name, askEmail: withEmail }).catch(() => {})
  note = ''
  asking = true
  chrome.permissions.request({ origins: [pattern], ...(withEmail ? { permissions: ['identity.email'] } : {}) }).then(
    async (granted) => {
      asking = false
      if (!granted) {
        note = t('permissionDenied')
        return render(await ask({ type: 'status' }))
      }
      note = ''
      render(await ask({ type: 'pair', origin: o, label: name }))
    },
    () => {
      asking = false
      note = t('permissionDenied')
      void refresh()
    },
  )
}

function render(s: PopupStatus) {
  useLocale(s.locale ?? (s.linked ? undefined : pageLocale))
  document.documentElement.lang = uiLanguage()
  app.replaceChildren()
  if (!s.linked && s.pair.state === 'waiting') {
    app.append(
      el('h1', { textContent: t('pairingTitle') }),
      el('p', { textContent: t('pairingBody') }),
      el('button', { textContent: t('cancel'), onclick: async () => render(await ask({ type: 'cancelPair' })) }),
    )
    return
  }
  if (!s.linked && welcome) return renderWelcome(s, welcome)
  const localOn = s.local.state === 'ready' || s.local.state === 'connecting'
  if (!s.linked && localOn) return renderLocal(s)
  if (!s.linked && !teamOpen && s.pair.state === 'none') return renderChoice(s)
  if (!s.linked) {
    app.append(el('h1', { textContent: t('notLinkedTitle') }), el('p', { textContent: t('notLinkedBody') }))
    // a check that failed for another address says nothing on a page that answered as a team
    if (s.pair.state === 'failed' && !(s.pair.reason && activeOrigin && !otherOpen)) app.append(el('p', { cls: 'error', textContent: t(connectFailureKey(s.pair)) }))
    if (s.pair.state === 'cancelled') app.append(el('p', { textContent: t('pairCancelled') }))
    if (s.denied && !asking) note = t('permissionDenied')
    if (note && !asking) app.append(el('p', { cls: 'error', textContent: note }))
    // the ways to connect, one after another (a way that needs no team can go first here)
    app.append(...teamChoice(s))
    return
  }
  app.append(
    el('div', { cls: 'who', textContent: t('connectedTo', [s.team ?? '', s.user ?? '']) }),
    ...nameRow(s),
    el('div', { cls: 'status' }, el('span', { cls: `dot${s.online ? ' on' : ''}` }), el('span', { textContent: s.online ? t('online') : t('offline') })),
  )
  if (s.runs.length) {
    // each task the AI works on now, with its own Stop
    app.append(el('p', { textContent: t('workingTitle') }))
    for (const r of s.runs) {
      app.append(el('div', { cls: 'run' },
        el('div', { cls: 'run-text' }, el('div', { cls: 'run-title', textContent: r.title || '…' }), el('div', { cls: 'note', textContent: r.tabs <= 1 ? t('runTabsOne') : t('runTabsMany', [String(r.tabs)]) })),
        el('button', { cls: 'stop', textContent: t('stop'), onclick: async () => render(await ask({ type: 'stop', runId: r.id })) }),
      ))
    }
    app.append(el('p', { cls: 'note', textContent: t('stopHint') }))
  } else if (s.stopped) app.append(el('p', { textContent: t('stopped') }))
  app.append(...leftRows(s), ...secretRows(s))
  app.append(
    el('p', { cls: 'note', textContent: t('groupHint') }),
    // the real key, or where to pick one (QA TC-9634: Chrome had dropped the suggested key on Windows and Linux)
    el('p', { cls: 'note', textContent: panelKey ? t('shortcutKey', [panelKey]) : t('shortcutNone') }),
    el('hr'),
  )
  // the person's own AI apps on this computer as well (standalone beside the team link)
  if (localOn) app.append(...localBlock(s))
  else if (localOpen) app.append(...setupBlock(s))
  else if (guideOs(s.platform) !== 'other') app.append(el('button', { cls: 'link', textContent: t('localUseToo'), onclick: () => ((localOpen = true), render(s)) }))
  app.append(el('button', { cls: 'link', textContent: t('disconnect'), onclick: async () => render(await ask({ type: 'disconnect' })) }))
}

// ------------------------------------------------------------------ standalone (docs/decisions/20261201-chrome-standalone-local-mcp.md)

const OS_NAMES: Record<string, string> = { win: 'Windows', linux: 'Linux', cros: 'ChromeOS' }

/** The first screen when nothing is linked: "Claude Code · Codex" open, the team's Connect folded under it. */
function renderChoice(s: PopupStatus) {
  app.append(el('h1', { textContent: t('localChoice') }), ...setupBlock(s), el('hr'),
    el('button', { cls: 'link', textContent: t('teamChoice'), onclick: () => ((teamOpen = true), render(s)) }))
}

/** The first install's tab: one big button for what this computer has (the desktop app: the team; the Claude Code /
 * Codex connector: that; neither: "Do you have a team?" with the Claude Code path big), the other way as a small link,
 * and Not now, which closes the tab (it never opens again). Picking a way goes on in this tab as in the popup. */
function renderWelcome(s: PopupStatus, pick: WelcomePick) {
  const go = (team: boolean) => { welcome = null; teamOpen = team; render(s) }
  const team = pick === 'team'
  const big = el('button', { cls: 'primary big', textContent: t(team ? 'teamChoice' : 'localChoice'), onclick: () => go(team) })
  big.dataset.testid = 'welcome-big'
  const other = el('button', { cls: 'link', textContent: t(team ? 'localChoice' : pick === 'ask' ? 'welcomeHaveTeam' : 'teamChoice'), onclick: () => go(!team) })
  other.dataset.testid = 'welcome-other'
  const later = el('button', { cls: 'link', textContent: t('welcomeNotNow'), onclick: () => void closeTab() })
  later.dataset.testid = 'welcome-not-now'
  document.title = t('extName')
  app.append(
    el('h1', { textContent: t(pick === 'ask' ? 'welcomeAskTitle' : 'welcomeTitle') }),
    el('p', { textContent: t(team ? 'welcomeTeamBody' : pick === 'local' ? 'welcomeLocalBody' : 'welcomeAskBody') }),
    big, other, el('hr'), later, el('p', { cls: 'note', textContent: t('welcomeLater') }),
  )
}

async function closeTab() {
  const tab = await chrome.tabs.getCurrent().catch(() => undefined)
  if (tab?.id !== undefined) await chrome.tabs.remove(tab.id).catch(() => {})
  else window.close()
}

/** The program is on this computer already (another profile set it up): one button turns it on here; never the
 * installer again (docs/decisions/20261204-chrome-profile-auto-on.md) */
function enableBlock(s: PopupStatus): Node[] {
  const on = el('button', { cls: 'primary', textContent: t('localEnable'), onclick: async () => { on.disabled = true; render(await ask({ type: 'localEnable' })) } })
  on.dataset.testid = 'local-enable'
  return [on, el('p', { cls: 'note', textContent: s.local.skipped ? t('localSkippedNote') : t('localInstalledNote') })]
}

const openGuide = (download: boolean) => void chrome.tabs.create({ url: chrome.runtime.getURL(`setup.html${download ? '#download' : ''}`) })
/** after Download, the guide keeps going for half an hour: the popup offers to go back to it */
const SETUP_RECENT_MS = 30 * 60_000

/** One button: the installer for this computer (docs/decisions/20261202-chrome-local-installer.md). It opens the guide
 * page, which starts the download and notices the end by itself. ChromeOS: one line that it comes later. */
function setupBlock(s: PopupStatus): Node[] {
  const d = setupDownload(s.version, guideOs(s.platform), undefined)
  if (!d) return [el('p', { textContent: t('localSoon', [OS_NAMES[s.platform] ?? s.platform]) })]
  // looking whether the program is here already: nothing to press yet
  if (probing && s.local.found === null) return [el('p', { cls: 'note', textContent: t('localChecking') })]
  if (s.local.found === 'present' && s.local.state !== 'mismatch' && !s.local.removed) return enableBlock(s)
  const out: Node[] = []
  const why = checkFailure(s.local)
  if (why) out.push(el('p', { cls: 'error', textContent: why }))
  // removed on purpose: said plainly, not as an error
  else if (s.local.removed) out.push(el('p', { cls: 'note', textContent: t('localRemoved') }))
  const recent = s.local.setupAt > 0 && Date.now() - s.local.setupAt < SETUP_RECENT_MS && s.local.state !== 'mismatch'
  const button = el('button', { cls: 'primary', textContent: recent ? t('localContinue') : t('localDownload', [`${d.mb} MB`]), onclick: () => openGuide(!recent) })
  button.dataset.testid = 'local-download'
  out.push(button, el('p', { cls: 'note', textContent: t('localDownloadNote') }))
  if (recent) out.push(el('button', { cls: 'link', textContent: t('setupDownloadAgain'), onclick: () => openGuide(true) }))
  return out
}

/** what stops the setup, in plain words (null: nothing; waiting for the installer is not an error) */
function checkFailure(l: LocalStatus): string | null {
  switch (l.state) {
    case 'blocked': return t('localBlocked')
    case 'mismatch': return l.older === 'helper' ? t('localHelperOld') : t('localExtensionOld')
    default: return null
  }
}

/** Standalone on and nothing linked to a team: the whole popup */
function renderLocal(s: PopupStatus) {
  app.append(el('h1', { textContent: t('localReadyTitle') }), ...localBlock(s), el('hr'),
    el('button', { cls: 'link', textContent: t('teamChoice'), onclick: async () => { teamOpen = true; render({ ...s, local: { ...s.local, state: 'off' } }) } }))
}

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString(uiLanguage(), { hour: '2-digit', minute: '2-digit' })

/** This profile, the AI apps connected now, the tasks with Stop, Connect all profiles, the allowed sites, Stop using. */
function localBlock(s: PopupStatus): Node[] {
  const l = s.local
  const out: Node[] = []
  out.push(...localNameRow(l))
  // Stop using: only its question (no restart line, no lists above it)
  if (stopAsking) return [...out, ...stopBlock(s)]
  if (l.state !== 'ready') out.push(el('div', { cls: 'status' }, el('span', { cls: 'dot' }), el('span', { textContent: t('localOffline') })))
  for (const c of l.clients) {
    out.push(el('div', { cls: 'run' },
      el('div', { cls: 'run-text' }, el('div', { cls: 'run-title', textContent: t('localConnectedApp', [c.name]) }), el('div', { cls: 'note', textContent: t('localSince', [hhmm(c.since)]) })),
      el('button', { textContent: t('localDisconnectApp'), onclick: async () => render(await ask({ type: 'localDisconnect', client: c.id })) }),
    ))
  }
  if (!l.clients.length && l.state === 'ready') {
    // the AI apps not set up yet, or none found: the guide page finishes it
    const g = guideState(l)
    if (g === 'apps' || g === 'noApp') out.push(el('p', { textContent: t(g === 'apps' ? 'setupApps' : 'setupNoApp') }), el('button', { cls: 'primary', textContent: t('localContinue'), onclick: () => openGuide(false) }))
    // an AI app that runs now joins this profile within seconds (it looks every 5 s): only after that, and only then,
    // the line about opening it again
    else if (l.readyAt && Date.now() - l.readyAt > JOIN_MS) out.push(el('p', { textContent: t('localRestartApp') }), el('p', { cls: 'note', textContent: t('localTry') }))
    else out.push(el('p', { cls: 'note', textContent: t('localJoining') }))
  }
  if (!s.linked) out.push(...runRows(s), ...leftRows(s), ...secretRows(s))
  // Connect all only while a profile of this computer is not connected (it adds the extension there; the others turn
  // themselves on): never a page with nothing to do
  if (l.profiles && l.profiles.total > l.profiles.live) {
    const all = el('button', { cls: 'link', textContent: t('localConnectAll'), onclick: () => void chrome.tabs.create({ url: chrome.runtime.getURL('profiles.html#start') }) })
    all.dataset.testid = 'local-connect-all'
    out.push(all)
  }
  // the sites: one choice (ask for each new site, all sites here, all sites in all my profiles), then the ones allowed
  out.push(el('p', { cls: 'label', textContent: t('localSitesTitle') }))
  const mode = l.allSites ? (l.allProfiles ? 'every' : 'all') : 'ask'
  const pick = async (m: 'ask' | 'all' | 'every') => {
    if (m === mode) return
    if (m === 'every') return render(await ask({ type: 'localAllProfiles', on: true }))
    if (mode === 'every') await ask({ type: 'localAllProfiles', on: false })
    render(await ask({ type: 'localAllSites', on: m === 'all' }))
  }
  for (const [m, key] of [['ask', 'localModeAsk'], ['all', 'localAllSites'], ['every', 'localAllProfiles']] as const) {
    const r = el('input', { type: 'radio', name: 'site-mode', checked: mode === m, onchange: () => void pick(m) })
    r.id = `site-mode-${m}`
    out.push(el('label', { cls: 'check', htmlFor: r.id }, r, el('span', { textContent: t(key) })))
  }
  out.push(el('p', { cls: 'note', textContent: t('localBankNote') }))
  // another profile chose "all my profiles": said here, so this profile's "ask" is not a surprise
  if (l.othersAllSites && mode !== 'every') out.push(el('p', { cls: 'note', textContent: t('localOthersAll') }))
  if (mode !== 'all' && mode !== 'every') {
    if (!l.sites.length) out.push(el('p', { cls: 'note', textContent: t('localNoSites') }))
    for (const site of l.sites) {
      out.push(el('div', { cls: 'site' }, el('span', { textContent: site }),
        el('button', { cls: 'x', textContent: '×', ariaLabel: t('localRemoveSite', [site]), title: t('localRemoveSite', [site]), onclick: async () => render(await ask({ type: 'localRemoveSite', host: site })) })))
    }
  }
  out.push(el('button', { cls: 'link', textContent: t('localOff'), onclick: () => { stopAsking = true; render(s) } }))
  if (l.helperVersion) out.push(el('p', { cls: 'note small', textContent: t('localHelperVersion', [l.helperVersion]) }))
  return out
}

/** Stop using: only this question while it is open (only here, or this computer too: the uninstall, through the
 * connector, which turns it off in every profile) */
function stopBlock(s: PopupStatus): Node[] {
  const l = s.local
  const remove = helperCanSetUp(l.helperVersion)
  const name = l.profile ? profileText(l.profile) : 'Chrome'
  const stop = el('button', { cls: 'primary', textContent: t('localStopHere'), onclick: async () => { stopAsking = false; render(await ask({ type: 'localOff' })) } })
  stop.dataset.testid = 'local-stop-here'
  return [el('p', { textContent: t('localStopAsk', [name]) }), stop,
    el('button', { cls: 'link', textContent: t('cancel'), onclick: () => { stopAsking = false; render(s) } }),
    // the bigger step, quieter: a red link with what it does
    ...(remove ? [el('hr'), el('button', { cls: 'link danger', textContent: t('localRemoveAll'), onclick: async () => { stopAsking = false; render(await ask({ type: 'localUninstall' })) } }), el('p', { cls: 'note', textContent: t('localRemoveNote') })] : [])]
}

/** "This profile: Work (ann@acme.com)" with Rename: the name the person's AI apps know this profile by */
function localNameRow(l: LocalStatus): Node[] {
  if (localRenaming !== null) {
    const input = el('input', {
      type: 'text', value: localRenaming, maxLength: 60, spellcheck: false, placeholder: l.profile?.chromeName ?? l.profile?.name ?? '', oninput: () => (localRenaming = input.value),
      onkeydown: (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); localRenaming = null; void refresh() } },
    })
    input.setAttribute('aria-label', t('localNameLabel'))
    const form = el('form', {
      cls: 'rename',
      onsubmit: async (e: Event) => { e.preventDefault(); const v = input.value; localRenaming = null; render(await ask({ type: 'localRename', label: v })) },
    }, input, el('button', { type: 'submit', textContent: t('save') }), el('button', { type: 'button', cls: 'link', textContent: t('cancel'), onclick: () => { localRenaming = null; void refresh() } }))
    // the name as it is, selected: typing replaces it
    queueMicrotask(() => { input.focus(); input.select() })
    return [form]
  }
  if (!l.profile) return []
  const row = el('p', { cls: 'note' }, t('localProfile', [profileText(l.profile)]) + ' ')
  const b = el('button', { cls: 'link', textContent: t('rename'), onclick: () => { localRenaming = l.label || l.profile?.name || ''; void refresh() } })
  b.dataset.testid = 'local-rename'
  row.append(b)
  return [row]
}

/** the tasks working now, each with Stop (the team screen shows the same rows) */
/** What the secret guard stopped lately (taint.ts): one line each, with "Allow these two sites" for a real copy of a key
 * from one site into another. No question ever comes up while the AI works; this is after the fact. */
function secretRows(s: PopupStatus): Node[] {
  return (s.secrets ?? []).map((n) => el('div', { cls: 'secret-note' },
    el('p', { textContent: n.allowed ? t('secretAllowed', [n.from, n.to]) : t('secretBlocked', [n.masked, n.from, n.to]) }),
    ...(n.allowed ? [] : [el('button', { textContent: t('secretAllow'), onclick: async () => render(await ask({ type: 'secretAllow', id: n.id })) })]),
  ))
}

/** Tabs a task ended with and left open, unsent input in them (a form the AI filled for the person to finish): Show. */
function leftRows(s: PopupStatus): Node[] {
  if (!s.left?.length) return []
  return [el('p', { textContent: t('leftTitle') }), ...s.left.map((x) => el('div', { cls: 'run' },
    el('div', { cls: 'run-text' }, el('div', { cls: 'run-title', textContent: x.title || '…' })),
    el('button', { textContent: t('leftShow'), onclick: async () => render(await ask({ type: 'showLeft', tabId: x.tabId })) }),
  ))]
}

function runRows(s: PopupStatus): Node[] {
  if (!s.runs.length) return s.stopped ? [el('p', { textContent: t('stopped') })] : []
  const out: Node[] = [el('p', { textContent: t('workingTitle') })]
  for (const r of s.runs) {
    out.push(el('div', { cls: 'run' },
      el('div', { cls: 'run-text' }, el('div', { cls: 'run-title', textContent: r.title || '…' }), el('div', { cls: 'note', textContent: r.tabs <= 1 ? t('runTabsOne') : t('runTabsMany', [String(r.tabs)]) })),
      el('button', { cls: 'stop', textContent: t('stop'), onclick: async () => render(await ask({ type: 'stop', runId: r.id })) }),
    ))
  }
  out.push(el('p', { cls: 'note', textContent: t('stopHint') }))
  return out
}

/** Connect to a team: the page in front when it answered as a team (one button, another address under a link), else
 * the "Team address" field with an example, checked before anything opens, and the desktop app's way. */
function teamChoice(s: PopupStatus): Node[] {
  const out: Node[] = []
  // each browser profile is its own link, shown in the team's list: named after its Google account when the extension
  // may read it (else left empty: Connect asks once), else "Chrome on Mac"; the person can type any name ("Work mail")
  askEmail = s.askEmail
  if (label === null) label = s.email ?? ''
  const name = el('input', { type: 'text', value: label, maxLength: 60, spellcheck: false, placeholder: s.askEmail ? t('nameAuto') : s.suggestedLabel, oninput: () => (label = name.value) })
  name.id = 'name'
  out.push(el('label', { cls: 'field', htmlFor: 'name' }, el('span', { textContent: t('nameLabel') }), name))
  if (s.askEmail) out.push(el('p', { cls: 'note', textContent: t('nameAutoHint') }))
  // Chrome's own prompt comes next, in the browser's language (we cannot change it): one line before it, in ours
  const heads = chromeAsksLine(s.askEmail && !(label ?? '').trim(), !!activeOrigin && originGranted)
  if (activeOrigin) {
    out.push(el('button', { cls: 'primary', textContent: t('connectTo', [new URL(activeOrigin).host]), onclick: () => connectTo(activeOrigin!) }))
    if (heads) out.push(el('p', { cls: 'note', textContent: heads }))
  }
  if (otherOpen || !activeOrigin) {
    // a text field, not type=url: "yourteam.trina.app" without https:// is fine (origin() adds it), and Chrome's own
    // "Please enter a URL" bubble would stop it before our plain sentence (QA run 2)
    const input = el('input', { type: 'text', inputMode: 'url', autocomplete: 'off', placeholder: t('addressPlaceholder'), spellcheck: false, value: typed, oninput: () => (typed = input.value) })
    input.id = 'team-address'
    input.setAttribute('autocapitalize', 'off')
    const form = el('form', {
      noValidate: true,
      onsubmit: (e: Event) => {
        e.preventDefault()
        const o = origin(input.value)
        if (!o) {
          note = t('badAddress')
          return void refresh()
        }
        connectTo(o)
      },
    }, input, el('button', { type: 'submit', textContent: t('connect') }))
    out.push(el('label', { cls: 'field', htmlFor: 'team-address' }, el('span', { textContent: t('teamAddress') })), form)
    if (!activeOrigin) {
      out.push(el('p', { cls: 'note', textContent: t('openTeamFirst') }))
      if (heads) out.push(el('p', { cls: 'note', textContent: heads }))
    }
    if (otherOpen) queueMicrotask(() => input.focus())
  } else out.push(el('button', { cls: 'link', textContent: t('otherAddress'), onclick: () => ((otherOpen = true), void refresh()) }))
  if (appLinks) out.push(el('p', { cls: 'note', textContent: t('appConnectHint') }))
  return out
}

/** The line before Connect on what Chrome's own prompt asks next and why; null when it asks nothing (the address is
 * allowed already and the profile's email is not asked for). */
function chromeAsksLine(withEmail: boolean, granted: boolean): string | null {
  if (withEmail) return t('chromeAsksNextEmail')
  return granted ? null : t('chromeAsksNext')
}

/** "This browser: Work" with Rename (only while online: the team keeps the name), or the field being typed. */
function nameRow(s: PopupStatus): Node[] {
  if (renaming !== null) {
    const input = el('input', {
      type: 'text', value: renaming, maxLength: 60, spellcheck: false, oninput: () => (renaming = input.value),
      onkeydown: (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); renaming = null; void refresh() } },
    })
    input.setAttribute('aria-label', t('nameLabel'))
    const form = el('form', {
      cls: 'rename',
      onsubmit: async (e: Event) => {
        e.preventDefault()
        const v = input.value
        renaming = null
        render(await ask({ type: 'rename', label: v }))
      },
    }, input, el('button', { type: 'submit', textContent: t('save') }))
    queueMicrotask(() => input.focus())
    return [form]
  }
  const out: Node[] = []
  if (s.label) {
    const row = el('p', { cls: 'note' }, t('thisBrowser', [s.label]) + ' ')
    if (s.online) row.append(el('button', { cls: 'link', textContent: t('rename'), onclick: () => ((renaming = s.label ?? ''), render(s)) }))
    out.push(row)
  }
  if (s.renameFailed) out.push(el('p', { cls: 'error', textContent: t('renameOffline') }))
  return out
}

async function refresh() {
  render(await ask({ type: 'status' }))
}

async function start() {
  document.documentElement.lang = uiLanguage()
  // shown inside the side panel (its ⋯, or its Connect screen): as wide as the panel
  if (new URLSearchParams(location.search).get('in') === 'panel') document.body.classList.add('in-panel')
  // the first install's tab (welcome.ts): a page, not a popup
  if (new URLSearchParams(location.search).get('in') === 'tab') {
    document.body.classList.add('in-tab')
    // left for another page (typed an address, closed): a later "Connected" opens its own tab, never over that page
    addEventListener('pagehide', () => { void chrome.storage.session.remove(WELCOME_TAB_KEY).catch(() => {}) })
  }
  // activeTab: the address of the page in front, given for this click only
  appLinks = appLinksOn((await chrome.runtime.getPlatformInfo().catch(() => null))?.os)
  panelKey = shortcutText((await chrome.commands.getAll().catch(() => [])).find((c) => c.name === PANEL_COMMAND)?.shortcut)
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => [])
  const front = tab?.url && /^https?:\/\//.test(tab.url) ? origin(tab.url) : null
  // the page in front is offered only when it answers as a team (the team answers its health check to this extension
  // even before Chrome allows the address); any other site: the address field
  const isTeam = front ? probeTeam(front).then((r) => r === 'ok', () => false) : Promise.resolve(false)
  if (front) {
    const u = new URL(front)
    originGranted = await chrome.permissions.contains({ origins: [`${u.protocol}//${u.hostname}/*`] }).catch(() => false)
  }
  // the team's page speaks the person's language: before this browser is linked the popup speaks it too (the worker's
  // status carries the language the last team told first, else the browser's), never the language of another site in
  // front (QA TC-9640)
  const teamPageLocale = async () => (tab?.id !== undefined ? extLocale((await chrome.tabs.detectLanguage(tab.id).catch(() => '')).split('-')[0]) : null)
  // a team answers at once; a slow one is offered as soon as it answered (the field shows until then)
  // (its language with it: the Connect screen is drawn once, in that language, not first in Chrome's)
  const teamReady = isTeam.then(async (ok) => {
    if (!ok) return
    const l = await teamPageLocale()
    // (not under the person's hands: once they typed an address, the field stays)
    if (typed.trim()) return
    if (l) pageLocale = l
    activeOrigin = front
    void refresh()
  })
  // is the program on this computer (a profile never set turns itself on): the first screen waits for it a moment
  const probe = ask({ type: 'localProbe' }).catch(() => null).finally(() => { probing = false })
  // how many profiles are left to connect (Connect all shows only then)
  void probe.then(() => ask({ type: 'localProfiles' }).catch(() => null))
  await Promise.race([Promise.all([teamReady, probe]), new Promise((r) => setTimeout(r, 1800))])
  await refresh()
  // the state changes while the popup is open (online, working, pairing finished)
  setInterval(() => {
    if (!document.activeElement || document.activeElement.tagName !== 'INPUT') void refresh()
  }, 1000)
}

void start()
