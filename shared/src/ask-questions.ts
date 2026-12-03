// ask_user with several questions on one card (docs/decisions/20261202-ask-several-questions.md), like Claude Code's
// AskUserQuestion: up to four questions, each with its own options, answered together with one send. The card's
// request keeps `question` as one text naming every question, so an app that knows only that field (an older app,
// the Chrome side panel) still shows them all and takes a typed answer. The answer goes back as one text that names
// each question with its answer, so the server, the saved answer and the AI read it like any typed answer.

/** one question of a card that asks several (AskUserRequest.questions) */
export interface AskQuestion {
  question: string
  options?: { label: string; value: string }[]
  multiple?: boolean
  allowText?: boolean
}

/** the most questions one card asks (Claude Code: 1-4) */
export const ASK_QUESTIONS_MAX = 4

/** one question's answer on the card: an option value, the person's own text, several of them, or none */
export type AskFormAnswer = string | readonly string[] | null

/** `question` of a card that asks several: its line above them (if any), then each question on a numbered line */
export function askQuestionsText(intro: string | undefined, questions: readonly AskQuestion[]): string {
  const lines = questions.map((q, i) => `${i + 1}. ${q.question.trim()}`).join('\n')
  return intro?.trim() ? `${intro.trim()}\n\n${lines}` : lines
}

/**
 * The answer of a card that asks several, as one text: each question with its answer under it (an option by its
 * label, the person's own words as typed, several joined by commas), a question left blank as `blank`, then `extra`
 * (words typed in the message box) as its own paragraph. Only `extra` and nothing picked: `extra` alone (typing a
 * free answer answers the whole card). Nothing at all: null (the same as Skip).
 */
export function askFormAnswer(questions: readonly AskQuestion[], answers: readonly AskFormAnswer[], blank: string, extra?: string): string | null {
  const own = extra?.trim() ?? ''
  const words = questions.map((q, i) => {
    const a = answers[i]
    const list = (Array.isArray(a) ? a : a === null || a === undefined ? [] : [a as string]).map((x) => x.trim()).filter(Boolean)
    return list.map((v) => q.options?.find((o) => o.value === v)?.label ?? v).join(', ')
  })
  if (!words.some(Boolean)) return own || null
  const body = questions.map((q, i) => `${i + 1}. ${q.question.trim()}\n${words[i] || blank}`).join('\n\n')
  return own ? `${body}\n\n${own}` : body
}

/**
 * The answer of a card that asks several, as the app sends it (re-audit 2026-12-03 P1-1): each question's answer (an
 * option value, the person's own words, several of them, or null) and the words typed in the message box. The server
 * builds the one text above from it (askFormAnswer), so the AI's questions and option labels never arrive as text the
 * person sent: only `extra` and the words in a question's own text box are theirs.
 */
export interface AskFormValue { form: AskFormAnswer[]; extra?: string }

export const isAskFormValue = (v: unknown): v is AskFormValue =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Array.isArray((v as { form?: unknown }).form)

/** A text an older app composed for a card that asks several (askFormAnswer with something picked): it starts with the
 * first question on its numbered line. Nothing of such a text can be told apart as the person's own words. */
export function isComposedAnswer(questions: readonly AskQuestion[], text: string): boolean {
  const first = questions[0]?.question.trim()
  return !!first && text.startsWith(`1. ${first}\n`)
}
