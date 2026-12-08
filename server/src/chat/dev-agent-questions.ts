// Local Claude Code's questions and effort (docs/decisions/20261208-engine-picker-t3-style.md). Kept apart from
// dev-agent.ts (the run and its asks), which only calls these.
//
// The CLI's AskUserQuestion reaches the app's permission prompt tool like any other tool. Claude Code 2.1.x reads the
// person's answers from the prompt's "allow" answer: `{"behavior":"allow","updatedInput":{"questions":[…],"answers":
// {"<question>":"<label>"}}}`, several labels joined with ", " (checked with CLI 2.1.339 against a fake API: the model
// then gets `Your questions have been answered: "<question>"="<label>", …`). An app below TERMINAL_BRIDGE_VERSION_DEV_ASK
// would send the input back without the answers, so the server answers it "deny" with the answers in the message (the
// model reads the same words, as an error result).
import { TERMINAL_BRIDGE_VERSION_DEV_ASK, claudeModelEfforts } from '@mycel/shared'
import { ASK_USER_QUESTION_TOOL, CLI_EFFORT, devAgentEffortForApp, nearestEffort, type DevAgentQuestion, type DevAgentAnswers, type DevAgentAskResult, type DevAgentEffort, type Effort } from '@mycel/shared/api'

/** One question as the CLI asked it: its words kept whole (Claude Code reads the answers by the question's exact text). */
export interface AskedQuestion { question: string; header?: string; multiSelect?: boolean; options: { label: string; description?: string }[] }

/** the largest question the card takes as asked (the CLI's own are far shorter); longer is refused, never cut */
const ASKED_MAX = 20_000

/** The questions of an AskUserQuestion call as asked (1-4, each with its text and its options), or null: another tool, or
 * input the card cannot show. Nothing is cut here: the text is the answers' key. */
export function questionsOf(tool: string, input: unknown): AskedQuestion[] | null {
  if (tool !== ASK_USER_QUESTION_TOOL) return null
  const raw = (input as { questions?: unknown } | null)?.questions
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 4) return null
  const str = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= ASKED_MAX
  const out: AskedQuestion[] = []
  for (const q of raw) {
    const o = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>
    if (!str(o.question) || !Array.isArray(o.options) || o.options.length > 8) return null
    const options: AskedQuestion['options'] = []
    for (const x of o.options) {
      const p = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
      if (!str(p.label)) return null
      options.push({ label: p.label as string, ...(typeof p.description === 'string' ? { description: p.description.slice(0, ASKED_MAX) } : {}) })
    }
    out.push({ question: o.question as string, ...(typeof o.header === 'string' ? { header: o.header.slice(0, ASKED_MAX) } : {}), ...(typeof o.multiSelect === 'boolean' ? { multiSelect: o.multiSelect } : {}), options })
  }
  return out
}

/** Why an AskUserQuestion call gets no card, as the CLI's "no" (null: it gets one; another tool: null). Never allowed by a
 * mode or an "Always allow": without the card the CLI would go on with no answers. */
export function questionProblem(tool: string, input: unknown): string | null {
  if (tool !== ASK_USER_QUESTION_TOOL) return null
  const qs = questionsOf(tool, input)
  if (!qs) return 'The questions could not be shown to the user (1 to 4 questions, each with its text and at most 8 options with a label). Ask in plain text instead.'
  if (new Set(qs.map((q) => q.question)).size !== qs.length) return 'Two of the questions have the same text, so their answers could not be told apart. Ask each question once.'
  return null
}

/** The card's questions: every word passed through `redact` (secrets hidden) and cut to what the step keeps; two
 * questions that read the same after that get their number after them, so each answer stays apart. */
export function shownQuestions(qs: readonly AskedQuestion[], redact: (s: string) => string): DevAgentQuestion[] {
  const cut = (s: string, n: number) => { const r = redact(s); return r.length > n ? `${r.slice(0, n - 1)}…` : r }
  const shown = qs.map((q) => ({
    question: cut(q.question, 1000),
    ...(q.header !== undefined ? { header: cut(q.header, 100) } : {}),
    ...(q.multiSelect !== undefined ? { multiSelect: q.multiSelect } : {}),
    options: q.options.map((o) => ({ label: cut(o.label, 300), ...(o.description !== undefined ? { description: cut(o.description, 1000) } : {}) })),
  }))
  const seen = new Map<string, number>()
  for (const q of shown) seen.set(q.question, (seen.get(q.question) ?? 0) + 1)
  shown.forEach((q, i) => { if (seen.get(q.question)! > 1) q.question = `${q.question.slice(0, 990)} (${i + 1})` })
  // (labels the same within one question likewise: a choice names one option)
  for (const q of shown) {
    const n = new Map<string, number>()
    for (const o of q.options) n.set(o.label, (n.get(o.label) ?? 0) + 1)
    q.options.forEach((o, j) => { if (n.get(o.label)! > 1) o.label = `${o.label.slice(0, 290)} (${j + 1})` })
  }
  return shown
}

/**
 * The person's answers (keyed by the card's question text, the chosen labels joined with ", ") as Claude Code reads
 * them: keyed by the question's text as asked, each chosen label back to the option as asked (typed "Other" words stay
 * as typed). `shown`: the same answers keyed by the card's text, for the answered card. null: no question answered.
 */
export function cleanAnswers(qs: readonly AskedQuestion[], shown: readonly DevAgentQuestion[], answers: DevAgentAnswers | undefined): { answers: DevAgentAnswers; shown: DevAgentAnswers } | null {
  if (!answers) return null
  const out: DevAgentAnswers = {}
  const card: DevAgentAnswers = {}
  qs.forEach((q, i) => {
    const s = shown[i]!
    const v = answers[s.question]
    const t = typeof v === 'string' ? v.trim().slice(0, 2000) : ''
    if (!t) return
    const back = new Map(s.options.map((o, j) => [o.label, q.options[j]!.label]))
    out[q.question] = t.split(', ').map((part) => back.get(part) ?? part).join(', ').slice(0, 2000)
    card[s.question] = t
  })
  return Object.keys(out).length ? { answers: out, shown: card } : null
}

/** What goes back to the app for answered questions: the answers (an app of TERMINAL_BRIDGE_VERSION_DEV_ASK adds them to
 * the call's input), or for an older app a "deny" whose message carries them in Claude Code's own words, at most 500
 * characters (such an app reads a longer message as no answer at all). */
export function questionResult(answers: DevAgentAnswers, appVersion: number): DevAgentAskResult {
  if (appVersion >= TERMINAL_BRIDGE_VERSION_DEV_ASK) return { behavior: 'allow', answers }
  const said = Object.entries(answers).map(([q, a]) => `"${q}"="${a}"`).join(', ')
  const msg = `The user answered in the chat: ${said}. Continue with these answers in mind.`
  return { behavior: 'deny', message: msg.length > OLD_APP_MESSAGE_MAX ? `${msg.slice(0, OLD_APP_MESSAGE_MAX - 1)}…` : msg }
}
/** the longest ask message an app below TERMINAL_BRIDGE_VERSION_DEV_ASK takes (its DevAgentAskResult) */
export const OLD_APP_MESSAGE_MAX = 500

export const QUESTIONS_SKIPPED = 'The user closed the questions without answering. Ask in your reply if you still need to know.'

/**
 * `--effort` for a Local Claude Code turn: the chosen level, the nearest the model takes (claudeModelEfforts; a model
 * that takes none gets none), in the words the app of `appVersion` knows (an older app: low / high / none). Not chosen:
 * none (the CLI's own default).
 */
export function localClaudeEffort(effort: Effort | null, model: string | null, appVersion: number): DevAgentEffort | null {
  if (!effort) return null
  const near = nearestEffort(effort, model ? claudeModelEfforts(model) : ['quick', 'normal', 'thorough', 'xhigh', 'max'])
  return near ? devAgentEffortForApp(CLI_EFFORT[near], appVersion) : null
}
