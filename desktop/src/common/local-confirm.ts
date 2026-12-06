// "Connect this program?" with a field for each value it needs (docs/decisions/20261206-paste-connect.md D5): the
// desktop app's own window over its app window, for a program on this computer whose settings or secret arguments
// have no value here yet (a program the person pasted into a chat and added on the card). The words come finished from
// here; the window (src/ui/local-confirm.html, main/local-confirm-window.ts) only draws them and gives back yes with
// the typed values, or no. The values are sealed on this computer (main/local-apps.ts, safeStorage) and never go to the
// team server or the team page. A program with nothing to fill in keeps the system's message box.
import { isOwnUiUrl, UI_ORIGIN } from './trust'
import { t, type UiLocale } from './i18n'

export const LOCAL_CONFIRM_URL = `${UI_ORIGIN}/local-confirm.html`

/** What the window shows: all words finished, the command lines exact (each secret as ••••). */
export interface LocalConfirmView {
  locale: UiLocale
  title: string
  message: string
  from: string
  lines: string[]
  program: string
  detail: string
  fieldsLabel: string
  fieldHint: string
  /** the names of the values it needs (API_KEY, TOKEN): one password field each, all required */
  fields: string[]
  connect: string
  cancel: string
}

export function localConfirmView(L: UiLocale, c: { name: string; team: string; lines: string[]; program: string; fields: string[] }): LocalConfirmView {
  return {
    locale: L,
    title: t(L, 'localApp.title'),
    message: t(L, 'localApp.message'),
    from: t(L, 'localApp.from', { name: c.name, team: c.team }),
    lines: c.lines,
    program: t(L, 'localApp.program', { program: c.program }),
    detail: t(L, 'localApp.detail'),
    fieldsLabel: t(L, 'localApp.fields'),
    fieldHint: t(L, 'localApp.fieldHint'),
    fields: c.fields,
    connect: t(L, 'localApp.connect'),
    cancel: t(L, 'localApp.cancel'),
  }
}

/** a value name as the server's contract takes it (shared/src/api/local-apps.ts LocalEnvName) */
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
/** the longest value one field takes (as the desktop's settings: main/local-apps.ts setSettings) */
export const FIELD_MAX = 8000

/** The window's answer as this process takes it: yes only with a non-empty value for every field it asked, each one
 * line, nothing else. Anything else is a no. */
export function readAnswer(fields: readonly string[], answer: unknown): Record<string, string> | null {
  if (!answer || typeof answer !== 'object') return null
  const a = answer as { yes?: unknown; values?: unknown }
  if (a.yes !== true || !a.values || typeof a.values !== 'object') return null
  const out: Record<string, string> = {}
  for (const name of fields) {
    if (!NAME.test(name)) return null
    const v = (a.values as Record<string, unknown>)[name]
    if (typeof v !== 'string') return null
    const s = v.trim()
    if (!s || s.length > FIELD_MAX || /[\0\r\n]/.test(s)) return null
    out[name] = s
  }
  return out
}

/** An IPC message comes from one of the open confirm windows, from its top frame at the window's own address. The team
 * page, its frames and any other window of the app are refused. */
export function localConfirmSender<W>(e: { sender: W; senderFrame: { url: string; parent: unknown } | null }, windows: { has(w: W): boolean }): boolean {
  return Boolean(windows.has(e.sender) && e.senderFrame && e.senderFrame.parent === null && isOwnUiUrl(e.senderFrame.url) && e.senderFrame.url.split(/[?#]/)[0] === LOCAL_CONFIRM_URL)
}
