// What the answer's record keeps of an answer to the AI's question card (docs/AGENTS/plan/20261202-0337-ask-answer-
// secrets.md). QA on 0.32.1: a password the person typed on the card stayed in the clear in the step's detail and in the
// step record of the call's result. The rule is structural, not a guess about which text is a secret: the record never
// keeps text the person typed there. A picked option keeps its label (the AI's own words); typed text shows as a neutral
// "(answered)" marker. The AI still gets the real answer as the call's result in the live answer (and in its session),
// so it can type a password it was given; only what the app stores and shows on the step changes.
import { isAskFormValue, type AskQuestion } from '@mycel/shared'
import type { Locale, TurnRequest } from '@mycel/shared/api'
import { formQuestions, formShown as formLabels } from './ask-form'
import type { AskRequest } from './open-questions'
import { TEXT, tr } from './i18n'

/** The words the card writes for a question left blank (web i18n 'ask.formBlank', shared askFormAnswer's `blank`), in
 * every app language: such a question shows as skipped, not as answered. tests/unit/ask-record-form.test.ts keeps
 * these the same as the web's. */
export const FORM_BLANK_WORDS: readonly string[] = [...new Set(Object.values(TEXT.formBlank))]

/** One question's answer as the card wrote it (askFormAnswer: option labels joined by ", "): the labels, in order, or
 * null when any part is not one of the options (the person's own words). */
function labelsOf(text: string, options: readonly { label: string }[]): string[] | null {
  const labels = [...new Set(options.map((o) => o.label.trim()).filter(Boolean))].sort((a, b) => b.length - a.length)
  const out: string[] = []
  let rest = text.trim()
  while (rest) {
    const l = labels.find((x) => rest === x || rest.startsWith(`${x}, `))
    if (!l) return null
    out.push(l)
    rest = rest.slice(l.length).replace(/^, /, '')
  }
  return out.length ? out : null
}

/**
 * The answer of a card that asked several questions (shared ask-questions.ts askFormAnswer: "1. <question>\n<answer>"
 * per question, a blank paragraph between), as the step shows it: each question with the options picked, a question
 * left blank as skipped, and anything the person typed as the marker (re-QA 12-03 A-1: the step said only "(Answered
 * the AI's question)", so nobody could see later what was picked). Only the AI's own words (questions, option labels)
 * are kept, never typed text. null when the text is not in that form (typed into the message box instead).
 */
function formShown(answer: string, questions: readonly AskQuestion[], L: Locale): string | null {
  const heads = questions.map((q, i) => `${i + 1}. ${q.question.trim()}\n`)
  if (!answer.startsWith(heads[0]!)) return null
  const lines: string[] = []
  let at = 0
  for (let i = 0; i < questions.length; i++) {
    if (answer.indexOf(heads[i]!, at) !== at) return null
    const from = at + heads[i]!.length
    const next = i + 1 < questions.length ? answer.indexOf(`\n\n${heads[i + 1]}`, from) : answer.indexOf('\n\n', from)
    const end = next < 0 ? answer.length : next
    if (i + 1 < questions.length && next < 0) return null
    const part = answer.slice(from, end).trim()
    const shown = FORM_BLANK_WORDS.includes(part) ? tr('questionSkipped', L) : labelsOf(part, questions[i]!.options ?? [])?.join(', ') ?? tr('questionAnswered', L)
    lines.push(`${questions[i]!.question.trim()} → ${shown}`)
    at = end + 2
  }
  // words typed in the message box with the card: the person's own, the marker only
  if (at < answer.length && answer.slice(at).trim()) lines.push(tr('questionAnswered', L))
  return lines.join('\n')
}

/** The answer as the step shows and keeps it: each picked option by its label, typed text as the marker, in order (the
 * marker once); a card of several questions (`questions`) each question with its picks (formShown). '' for no answer. */
export function askShownAnswer(answer: unknown, options: readonly { label: string; value: string }[], L: Locale, questions?: readonly AskQuestion[]): string {
  if (questions && questions.length > 1 && typeof answer === 'string') {
    const form = formShown(answer, questions, L)
    if (form !== null) return form
  }
  const all = Array.isArray(answer) ? answer : [answer]
  const out: string[] = []
  let typed = false
  for (const v of all) {
    const o = typeof v === 'string' ? options.find((x) => x.value === v) : undefined
    if (o) out.push(o.label)
    else if (v !== null && v !== undefined && !typed) { typed = true; out.push(tr('questionAnswered', L)) }
  }
  return out.join(', ')
}

/** "question → choice" for a card the person answered, on the step of the call that showed it (Step.answer; QA 12-04
 * NEW-A-1: the answered card left nothing in view of what was chosen). Every kind of card a call waits on: the AI's
 * question and a server's check (ask_user, by option label, typed text as the marker), a site card (its decision in
 * words). null: nothing to show (no answer, a kind with its own words on the step). A card of several questions is
 * written by the ask_user tool itself (formShown). */
export function cardAnswerLine(request: TurnRequest, value: unknown, L: Locale): string | null {
  if (value === null || value === undefined) return null
  const head = (q: string) => { const one = q.replace(/\s+/g, ' ').trim(); return one.length > 200 ? `${one.slice(0, 199)}…` : one }
  if (request.kind === 'ask_user') {
    const shown = askShownAnswer(value, request.options ?? [], L)
    return shown ? `${head(request.question)} → ${shown}` : null
  }
  if (request.kind === 'browser_site' || request.kind === 'dev_env_site') {
    const d = typeof value === 'string' ? value : typeof value === 'object' && value && 'decision' in value ? String((value as { decision: unknown }).decision) : ''
    const key = d === 'once' ? 'cardSiteOnce' : d === 'always' ? 'cardSiteAlways' : d === 'all' || d === 'all_profiles' || d === 'everything' ? 'cardSiteAll' : d === 'deny' ? 'cardSiteDeny' : null
    const host = request.kind === 'dev_env_site' && request.hosts?.length ? request.hosts.join(', ') : request.host
    return key ? `${host} → ${tr(key, L)}` : null
  }
  return null
}

/** One question's line on the step: the question (one line, cut at 200 characters) and what was chosen. */
const qLine = (q: string, shown: string) => { const one = q.replace(/\s+/g, ' ').trim(); return `${one.length > 200 ? `${one.slice(0, 199)}…` : one} → ${shown}` }

/**
 * What an answered ask_user card leaves on the step of its call, the same however the answer came (inside the call:
 * chat/tools.ts; after the call's wait, from the next message: settleAskStep): `detail` the picked labels (typed text as
 * the marker), `answer` the question with what was chosen, one "question → choice" line per question (a card of several
 * questions: each of its questions, a blank one as skipped). The web draws `answer` as the settled card where the
 * question was asked (web lib/answerFlow.ts). Never the person's typed words (see the header).
 */
export function askStepAnswer(request: AskRequest, value: unknown, L: Locale): { detail: string; answer: string | null } {
  const form = formQuestions(request)
  if (form) {
    const detail = formLabels(form, value, L).slice(0, 4000)
    if (!isAskFormValue(value)) return { detail, answer: qLine(request.intro ?? request.question, tr('questionAnswered', L)).slice(0, 4000) }
    const lines = form.map((q, i) => {
      const got = value.form[i]
      const all = (Array.isArray(got) ? got : got === null || got === undefined ? [] : [got]).filter((x): x is string => typeof x === 'string' && !!x.trim())
      const labels: string[] = []
      let typed = false
      for (const v of all) { const o = (q.options ?? []).find((x) => x.value === v); if (o) labels.push(o.label); else typed = true }
      if (typed) labels.push(tr('questionAnswered', L))
      return qLine(q.question, labels.length ? labels.join(', ') : tr('questionSkipped', L))
    })
    if (typeof value.extra === 'string' && value.extra.trim()) lines.push(tr('questionAnswered', L))
    return { detail, answer: lines.join('\n').slice(0, 4000) }
  }
  return { detail: askShownAnswer(value, request.options ?? [], L).slice(0, 4000), answer: cardAnswerLine(request, value, L)?.slice(0, 4000) ?? null }
}

/** The call's result as the step record keeps it: {"answer": …} becomes the shown answer (`shown`: the step's detail),
 * never the person's typed text; any other result ({"skipped": true}, {"asked": true, …}) stays as it is. */
export function askRecordOutput(output: string, shown: string | undefined, L: Locale): string {
  let parsed: unknown
  // a result cut short (an answer of thousands of characters) is an answer too; text that is not one (a refused call's
  // reason) never holds the person's words and stays
  try { parsed = JSON.parse(output) } catch { return output.trimStart().startsWith('{') ? JSON.stringify({ answer: tr('questionAnswered', L) }) : output }
  if (!parsed || typeof parsed !== 'object' || !('answer' in parsed)) return output
  return JSON.stringify({ answer: shown || tr('questionAnswered', L) })
}
