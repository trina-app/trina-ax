// The answer of an AI card that asks several questions (docs/decisions/20261202-ask-several-questions.md), on every
// path that takes one (re-audit 2026-12-03 P1-1).
//
// Such a card's answer reaches the AI as one text that names each question and its answer (askFormAnswer). Before, the
// app wrote that text and the server stored all of it as the person's own typing, so the AI's questions and option
// labels (which injected content can steer) passed every "the person typed it" check. Now:
//   - the app sends the answers per question ({ form, extra }); the server matches each to that question's options and
//     writes the text itself;
//   - only words the person put in a question's own text box, and `extra` (the message box), are theirs (`own`);
//   - a plain text from another app (the Chrome side panel, an older app that knows only `question`) is the person's
//     words when it is not a composed text; a composed text from an older web app counts as nothing typed (fails
//     closed: its questions and labels cannot be told apart from what was typed).
import { askFormAnswer, isAskFormValue, isComposedAnswer, type AskFormAnswer, type AskFormValue, type AskQuestion } from '@mycel/shared'
import type { Locale, TurnRequest } from '@mycel/shared/api'
import { optionValue } from './card-answer'
import { tr } from './i18n'

/** The questions of a card that asks several (2-4), or null for any other card. */
export const formQuestions = (r: TurnRequest | undefined): readonly AskQuestion[] | null =>
  r?.kind === 'ask_user' && r.questions && r.questions.length > 1 ? r.questions : null

const strings = (a: AskFormAnswer | undefined): string[] =>
  (Array.isArray(a) ? a : a === null || a === undefined ? [] : [a]).filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)

/**
 * What an answer to such a card is kept as: `{ form, extra }` with each answer an option value where it names one of
 * that question's options (by value or by its label), else the words as typed; or a composed text of an older app,
 * kept as it is; null when nothing was answered (Skip).
 */
export function formValue(questions: readonly AskQuestion[], raw: unknown): AskFormValue | string | null {
  if (raw === null || raw === undefined) return null
  if (isAskFormValue(raw)) {
    const form = questions.map((q, i) => {
      const list = strings(raw.form[i]).map((s) => optionValue(q.options ?? [], s) ?? s)
      if (!list.length) return null
      return q.multiple ? list : list[0]!
    })
    const extra = typeof raw.extra === 'string' ? raw.extra.trim() : ''
    if (!form.some((a) => a !== null) && !extra) return null
    return extra ? { form, extra } : { form }
  }
  const text = typeof raw === 'string' ? raw.trim() : Array.isArray(raw) ? raw.filter((x) => typeof x === 'string').join(', ').trim() : ''
  if (!text) return null
  if (isComposedAnswer(questions, text)) return text
  // typed words alone answer the whole card (askFormAnswer: `extra` and nothing picked)
  return { form: questions.map(() => null), extra: text }
}

/** The person's own words in a kept answer: each answer that is none of its question's option values, and `extra`. */
export function formOwn(questions: readonly AskQuestion[], v: unknown): string[] {
  if (!isAskFormValue(v)) return []
  const out: string[] = []
  questions.forEach((q, i) => {
    for (const s of strings(v.form[i])) if (!(q.options ?? []).some((o) => o.value === s)) out.push(s)
  })
  if (typeof v.extra === 'string' && v.extra.trim()) out.push(v.extra.trim())
  return out
}

/** The words for a question left blank, in the person's language */
export const formBlank = (L: Locale): string => tr('questionLeftBlank', L)

/** The one text the AI and the message read (askFormAnswer, written here from the kept answer); a composed text of an
 * older app as it came. */
export function formText(questions: readonly AskQuestion[], v: unknown, blank: string): string {
  if (typeof v === 'string') return v
  if (!isAskFormValue(v)) return ''
  return askFormAnswer(questions, v.form, blank, v.extra) ?? ''
}

/** What the call's step shows of the answer: the picked options' labels, and a plain "answered" for any typed words
 * (never the words: chat/ask-record.ts) */
export function formShown(questions: readonly AskQuestion[], v: unknown, L: Locale): string {
  if (!isAskFormValue(v)) return tr('questionAnswered', L)
  const out: string[] = []
  let typed = false
  questions.forEach((q, i) => {
    for (const s of strings(v.form[i])) {
      const o = (q.options ?? []).find((x) => x.value === s)
      if (o) out.push(o.label)
      else typed = true
    }
  })
  if (typed || (typeof v.extra === 'string' && v.extra.trim())) out.push(tr('questionAnswered', L))
  return out.join(', ')
}
