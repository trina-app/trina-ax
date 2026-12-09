// Tiny DOM helpers and the preload API types for the desktop's own screens (no framework: two small screens).
import { PRODUCT } from '@mycel/shared/product'
import type { DesktopPaneState } from '@mycel/shared/desktop-bridge'
import { koResolveMarks } from '@mycel/shared/ko-particle'
import { fillPlurals } from '@mycel/shared/plural'
import { SERVICE_HOSTS } from '@mycel/shared/service-hosts'
import type { UiKey, UiLocale } from '../common/i18n'
import type { PaneActivity } from '../common/pane-activity'
import type { FindResult } from '../common/find-bar'
import type { CreateOffer, CreateView } from '../common/create-team'
import type { TermState } from '../common/terminal'

export interface WelcomeState {
  mode: 'welcome' | 'team' | 'offline'
  teams: { id: string; label: string; origin: string; current: boolean }[]
  canGoBack: boolean
  /** `auto`: the app looks again by itself and opens the team when it answers */
  offline: { address: string; auto?: boolean } | null
  /** a kit build's team address to fill in on the first run */
  suggested?: string | null
  /** the console offers "Create a team for free"; `checking`: not known yet */
  offer?: CreateOffer | 'checking'
  /** the Mac App Store build: no create row, no plans */
  store?: boolean
  /** the create screens */
  create?: CreateView
  /** screen ④: a link from outside waits for a yes */
  link?: { id: number; host: string; hosted: boolean } | null
  /** a link from outside that cannot open a team */
  linkError?: string | null
  /** the team being added is starting after a pause (about a minute); the add goes on by itself */
  waking?: boolean
}
export type AddTeamResult = { ok: true; teamId: string } | { ok: false; error: string; message: string; host?: string; next?: string }
export interface PanePrompt {
  id: string
  scope: 'site' | 'private'
  host: string
  url: string
  tool: string
  /** the third site question in a row: say where "Allow all websites" is (once) */
  hint?: boolean
  /** the site an Always keeps for the person (the main process works it out), named on the Always button */
  keepSite?: string
}
export type { PaneActivity } from '../common/pane-activity'
export interface SiteSettings {
  always: string[]
  privateAlways: string[]
  siteAccess: 'ask' | 'all'
  /** the team lets people choose "all" (Admin > Team settings) */
  teamAllowsAll: boolean
}

/** the in-app browser's width beside the team page (main/app-window.ts paneWidth) */
export interface PaneWidth {
  now: number
  min: number
  max: number
  grab: number
}
export interface MycelUi {
  strings(): { locale: UiLocale; strings: Record<UiKey, string> } | null
  /** the language changed (the team page reported another one, or it was picked on the team list) */
  onLocale(cb: (p: { locale: UiLocale; strings: Record<UiKey, string> }) => void): () => void
  /** pick the language on the team list screen (welcome view only) */
  setLocale(locale: UiLocale): void
  welcome: {
    state(): Promise<WelcomeState | null>
    onState(cb: (s: WelcomeState) => void): () => void
    /** `confirmed`: the person said yes to an address the hosted service does not run (error 'confirmOutside') */
    add(address: string, confirmed?: boolean): Promise<AddTeamResult | null>
    /** the first-run and create screens' links; the main process picks the address */
    openLink(kind: 'demo' | 'pricing' | 'console' | 'terms' | 'privacy' | 'consoleTerms' | 'consolePrivacy'): void
    /** screen ④'s answer for the host it showed: the connect result, or null (nothing done) */
    answerLink(yes: boolean, host: string): Promise<AddTeamResult | null>
    /** ④ is on screen for this offer */
    linkShown(id: number): void
    /** Cancel while a sleeping trial team starts: the add stops (its result is error 'cancelled') */
    cancelWake(): void
    open(id: string): void
    remove(id: string): Promise<void>
    back(): void
    retry(): void
    /** "Other teams" on the cannot-reach card: the app stops trying that team again by itself */
    leftOffline(): void
  }
  /** "Create a team for free" (main/create-team.ts) */
  create: {
    start(): void
    signIn(): void
    google(): void
    sendCode(email: string): void
    verify(code: string): void
    verifyMfa(code: string): void
    otherEmail(): void
    cancel(): void
    submit(name: string, slug: string, agreedAt: number): void
    act(kind: string): void
  }
  /** the find bar (Cmd/Ctrl+F) over the view it searches */
  find: {
    state(): Promise<{ text: string; seq: number; result: FindResult | null } | null>
    /** Cmd+F again: this text, selected, with the keyboard in the field */
    onOpen(cb: (o: { text: string; seq: number }) => void): () => void
    onResult(cb: (r: FindResult | null) => void): () => void
    query(text: string): void
    step(forward: boolean): void
    close(): void
  }
  /** the team address above the team's sign-in pages */
  hostbar: {
    state(): Promise<{ host: string; reading?: number } | null>
    onState(cb: (s: { host: string; reading?: number } | null) => void): () => void
    teams(): void
  }
  pane: {
    state(): Promise<DesktopPaneState | null>
    onState(cb: (s: DesktopPaneState) => void): () => void
    onPrompts(cb: (p: PanePrompt[]) => void): () => void
    onActivity(cb: (a: PaneActivity) => void): () => void
    /** another team's pane took over the toolbar: start an empty log */
    onActivityReset(cb: () => void): () => void
    /** the site settings changed (an answer saved a site, the setting changed, another team's pane) */
    onSites(cb: (s: SiteSettings) => void): () => void
    navigate(url: string): void
    history(dir: 'back' | 'forward' | 'reload'): void
    newTab(): void
    select(id: string): void
    closeTab(id: string): void
    close(): void
    /** the page on screen in the person's own browser */
    openExternal(): void
    stop(): void
    answer(id: string, decision: 'once' | 'always' | 'deny'): void
    toolbarHeight(h: number): void
    /** the browser's width (0: closed), its limits, and the edge's grab strip over the team page (px) */
    width(): Promise<PaneWidth | null>
    onWidth(cb: (w: PaneWidth) => void): () => void
    /** the edge handle: a drag starts, the edge is at `edgeX` (screen coordinates), it ends; reset: double-click */
    drag(phase: 'start' | 'move' | 'end' | 'reset', edgeX?: number): void
    /** an arrow key, Home or End on the focused edge handle */
    resizeKey(key: string, shift: boolean): void
    sites(): Promise<SiteSettings | null>
    removeSite(host: string): void
    clearSites(): void
    setSiteAccess(v: 'ask' | 'all'): void
  }
  term: {
    state(): Promise<TermState | null>
    onState(cb: (s: TermState) => void): () => void
    /** the card was placed or moved with this question: a press counts only a moment later */
    onMoment(cb: (id: string) => void): () => void
    /** the folder panel's page: the tallest its card can be where it is now (main/app-window.ts placeSide) */
    onPanelRoom(cb: (room: number) => void): () => void
    /** the app's folder dialog: the folder linked to this chat's project on this computer */
    chooseFolder(): void
    copy(text: string): void
    /** the person's answer to the AI's question (Run / Don't run); `shown`: the exact line the card showed; `always`:
     * the rules the card showed for Always allow, exactly */
    answer(id: string, yes: boolean, shown: string, always?: string[]): void
    /** Escape on the card: Don't run, taken once the question has been on the screen a moment (moves of the card do
     * not hold it back as they hold the buttons) */
    escape(id: string, shown: string): void
    /** the folder question: one of its folders, the system's picker, or a new folder under ~/Trina */
    folderChoice(id: string, shown: string, choice: string): void
    folderPick(id: string, shown: string): void
    folderNew(id: string, shown: string): void
    /** the run card's "자동 모드로 바꾸기": the mode sheet in front of the card */
    autoMode(id: string, shown: string): void
    /** the card's content height (its place over the page follows it) */
    size(height: number): void
    panelClose(): void
    /** the floating folder panel's content height (its view follows it) */
    panelSize(height: number): void
    openChat(chatId: string): void
    /** the folder panel: Stop a program the AI left running; answer the first link's question; unlink the folder */
    stop(id: string): void
    linkAnswer(choice: string): void
    unlink(): void
    /** Open in Finder / Explorer / Files: the linked folder (docs/decisions/20261208-folder-side-panel.md) */
    reveal(): void
    /** the folder panel's Claude Code session: the team page opens its review */
    claudeOpen(id: string): void
    /** the folder panel's sub-agent: the team page scrolls to its step and opens it */
    agentOpen(id: string): void
    /** the folder sync's Get: fetch the videos, pictures and large files that are only on the team */
    syncMedia(): void
    /** GitHub mode's repository list: Use this repository ("owner/name", one the card showed) */
    pickRepo(id: string, shown: string, full: string): void
    /** GitHub mode: the synced line's quiet "use a GitHub repository instead" */
    useGitHub(): void
    /** GitHub mode: an admin's "Switch back to normal sync" (asks on the card first) */
    resetGitHub(): void
  }
}

export const ui = (window as unknown as { mycelUi: MycelUi }).mycelUi

const loaded = ui.strings()
export let locale: UiLocale = loaded?.locale ?? 'en'
let strings = loaded?.strings
document.documentElement.lang = locale

/** Redraw with new strings when the language changes (screens call this with their render function). */
export function onLocaleChange(render: () => void) {
  ui.onLocale((p) => {
    locale = p.locale
    strings = p.strings
    document.documentElement.lang = locale
    render()
  })
}

export function tr(key: UiKey, params: Record<string, string> = {}): string {
  // a count first ("{n, plural, one {# more question} other {# more questions}}", shared/src/plural.ts), then the rest
  const s = fillPlurals(strings?.[key] ?? key, params, locale)
  return koResolveMarks(s.replace(/\{(\w+)\}/g, (m, k: string) => (k === 'app' ? (strings?.['app.name'] ?? PRODUCT.displayName) : k === 'domain' ? SERVICE_HOSTS.teamDomain : (params[k] ?? m))))
}

type Attrs = Record<string, string | number | boolean | ((e: Event) => void) | undefined>
type Child = Node | string | null | undefined | false

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, '').toLowerCase(), v)
    else if (k === 'class') el.className = String(v)
    else if (v === true) el.setAttribute(k, '')
    else el.setAttribute(k, String(v))
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c)
  return el
}
