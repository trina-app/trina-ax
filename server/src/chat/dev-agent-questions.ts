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
import { ASK_USER_QUESTION_TOOL, CLI_EFFORT, devAgentEffortForApp, DevAgentQuestion, nearestEffort, type DevAgentAnswers, type DevAgentAskResult, type DevAgentEffort, type Effort } from '@mycel/shared/api'
import { z } from 'zod'

const Questions = z.array(DevAgentQuestion).min(1).max(4)

/** The questions of an AskUserQuestion call, or null (another tool, or input the card cannot show: then it is an
 * ordinary ask with Allow / Deny). Long words are cut, never refused. */
export function questionsOf(tool: string, input: unknown): DevAgentQuestion[] | null {
  if (tool !== ASK_USER_QUESTION_TOOL) return null
  const raw = (input as { questions?: unknown } | null)?.questions
  if (!Array.isArray(raw)) return null
  const cut = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : v)
  const shaped = raw.slice(0, 4).map((q) => {
    const o = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>
    return {
      question: cut(o.question, 1000),
      ...(typeof o.header === 'string' ? { header: o.header.slice(0, 100) } : {}),
      ...(typeof o.multiSelect === 'boolean' ? { multiSelect: o.multiSelect } : {}),
      options: (Array.isArray(o.options) ? o.options : []).slice(0, 8).map((x) => {
        const p = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
        return { label: cut(p.label, 300), ...(typeof p.description === 'string' ? { description: p.description.slice(0, 1000) } : {}) }
      }),
    }
  })
  const r = Questions.safeParse(shaped)
  return r.success ? r.data : null
}

/** The person's answers kept to the questions asked: each key one of the questions' text, a value of at most 2000
 * characters (trimmed; an empty one left out). null: no question answered. */
export function cleanAnswers(questions: readonly DevAgentQuestion[], answers: DevAgentAnswers | undefined): DevAgentAnswers | null {
  if (!answers) return null
  const asked = new Set(questions.map((q) => q.question))
  const out: DevAgentAnswers = {}
  for (const [k, v] of Object.entries(answers)) {
    const t = typeof v === 'string' ? v.trim().slice(0, 2000) : ''
    if (asked.has(k) && t) out[k] = t
  }
  return Object.keys(out).length ? out : null
}

/** What goes back to the app for answered questions: the answers (an app of TERMINAL_BRIDGE_VERSION_DEV_ASK adds them to
 * the call's input), or for an older app a "deny" whose message carries them in Claude Code's own words. */
export function questionResult(answers: DevAgentAnswers, appVersion: number): DevAgentAskResult {
  if (appVersion >= TERMINAL_BRIDGE_VERSION_DEV_ASK) return { behavior: 'allow', answers }
  const said = Object.entries(answers).map(([q, a]) => `"${q}"="${a}"`).join(', ')
  return { behavior: 'deny', message: `The user answered in the chat: ${said}. Continue with these answers in mind.`.slice(0, 2000) }
}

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
