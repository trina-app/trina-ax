// When the chat shows its one line about setting up <app> in Chrome under an answer (components/chrome/ChromeTip.tsx;
// docs/decisions/20261130-chrome-extension-guide.md). Pure: no store, no DOM.
//
// Only for the newest answer of the person's own chat of one (not shared, not a project chat, not a room's side chat,
// never a confidential chat), on a computer, while they linked no browser profile, when that answer worked on a website
// it could not see signed in: it used a browser (with no profile linked, that is the desktop app's own browser, which
// has none of the person's sign-ins) or the question named a website. At most once in CHROME_TIP_DAYS days per person
// (prefs.chromeTip: when, and under which answer, where it stays until closed), and only for an answer that just came
// (an old chat opened again never stamps it).
import { BrowserToolName, type Step, type UserPrefs } from '@mycel/shared/api'

/** the line shows again at most this often */
export const CHROME_TIP_DAYS = 14
/** an answer this new counts as "just came" (the person is reading it now) */
export const CHROME_TIP_FRESH_MS = 10 * 60_000

const BROWSER_TOOLS: ReadonlySet<string> = new Set(BrowserToolName.options)
/** a step of the AI's own browser ("navigate"): the bare names the turn gives them, never another app's tool that only
 * ends the same ("my_notion__find") */
export const isBrowserStep = (tool: string | undefined) => !!tool && BROWSER_TOOLS.has(tool)

/** what a file name ends with, never a website ("report.pdf", "index.html") */
const FILE_ENDINGS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'md', 'txt', 'csv', 'tsv', 'json', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic', 'mp4', 'mov', 'mp3', 'wav', 'zip', 'hwp', 'hwpx', 'html', 'htm', 'js', 'ts', 'tsx', 'py', 'key', 'pages', 'numbers', 'yaml', 'yml', 'xml', 'log', 'go', 'rs', 'java', 'rb', 'exe', 'dmg', 'sql', 'env', 'sh', 'ini', 'toml'])
/** Does the question name a website: an address ("https://…", "www.…") or a site name ("naver.com", "mail.google.com")? */
export function namesWebsite(text: string | undefined): boolean {
  if (!text) return false
  if (/\bhttps?:\/\/|\bwww\.[a-z0-9-]/i.test(text)) return true
  for (const m of text.matchAll(/(?<![@\w.-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,24})(?![\w-])/gi)) {
    if (!FILE_ENDINGS.has(m[1]!.toLowerCase())) return true
  }
  return false
}

export interface ChromeTipInput {
  answer: { id: string; status: string; createdAt: string; steps: readonly Pick<Step, 'tool'>[] }
  /** the question it answered */
  question: string | undefined
  /** the newest message of the chat */
  newest: boolean
  /** the person's own chat of one: not shared, not a project chat, not a side chat, asked by them */
  ownChat: boolean
  /** this chat is confidential, or every chat is (the server says so) */
  confidential: boolean
  /** "Your browsers" exists here: a computer, not a phone, not a free-roam demo (settingsTabs.ts chromeLinkHere), not a guest */
  computer: boolean
  /** linked profiles; null: not known (an older server, a failed read): no line */
  links: number | null
  tip: UserPrefs['chromeTip']
  now: number
}

/** 'shown': the line is under this answer already (kept); 'new': it shows now for the first time in CHROME_TIP_DAYS
 * (the caller keeps when and where); false: no line. */
export function chromeTipState(i: ChromeTipInput): 'shown' | 'new' | false {
  if (!i.ownChat || i.confidential || !i.computer || i.links !== 0) return false
  if (i.tip?.msg && i.tip.msg === i.answer.id) return 'shown'
  if (!i.newest || i.answer.status !== 'done') return false
  const last = i.tip ? Date.parse(i.tip.at) : NaN
  if (last > i.now - CHROME_TIP_DAYS * 86_400_000) return false
  if (!(Date.parse(i.answer.createdAt) > i.now - CHROME_TIP_FRESH_MS)) return false
  return i.answer.steps.some((s) => isBrowserStep(s.tool)) || namesWebsite(i.question) ? 'new' : false
}
