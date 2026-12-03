// One rule for what an answer to a card with options means, on every path that takes one: POST /api/turns/:id/answer
// while the card waits in its call (TurnExec.answer) or after its answer ended (routes/chats.ts answerLater), and the
// schedule review and edit cards (chat/schedule-review.ts, chat/schedule-edit.ts). The app sends an option's value;
// another client (an MCP app, a script, an older extension) may send what the button says. Both mean the option.
//
// - an option's value: that option.
// - an option's label (spaces at the ends and letter case ignored): that option's value, when exactly one option has
//   that label. Two options with the same label: no guess.
// - anything else: kept as typed on the AI's own question (typed text is an answer there), refused on a card decided by
//   its buttons only (a server check, `origin: 'server'`; the schedule cards). Refused means a 400 that names the
//   options, never a silent wait (gap QA 2026-12-02: a label sent to a schedule card left the turn waiting).
import { isAskFormValue } from '@mycel/shared'
import type { Locale, TurnRequest } from '@mycel/shared/api'
import { formQuestions, formValue } from './ask-form'
import { tr } from './i18n'

export interface CardOption { label: string; value: string }

const key = (s: string) => s.normalize('NFC').trim().toLocaleLowerCase()

/** One answer string as an option's value; null when it names no option (or two by their label). */
export function optionValue(options: readonly CardOption[], answer: string): string | null {
  if (options.some((o) => o.value === answer)) return answer
  const k = key(answer)
  if (!k) return null
  const byLabel = options.filter((o) => key(o.label) === k)
  if (byLabel.length === 1) return byLabel[0]!.value
  // a value written with other case or spaces ("Create " for "create"): the same option, when only one fits
  const byValue = options.filter((o) => key(o.value) === k)
  return byValue.length === 1 ? byValue[0]!.value : null
}

/**
 * The answer as the card's call should get it. `ok: false`: a buttons-only card got an answer that is none of its
 * options (the caller answers 400 and the card stays open, with the options named in the error).
 */
export function cardAnswer(r: TurnRequest, value: unknown): { ok: true; value: unknown } | { ok: false; options: string[] } {
  if (value === null || r.kind !== 'ask_user') return { ok: true, value }
  // a card that asks several: its answers per question, its text written by the server (chat/ask-form.ts)
  const questions = formQuestions(r)
  if (questions && r.origin !== 'server') return { ok: true, value: formValue(questions, value) }
  // answers per question fit only such a card
  if (isAskFormValue(value)) return { ok: false, options: (r.options ?? []).map((o) => o.label) }
  const buttonsOnly = r.origin === 'server'
  // a server check with no buttons takes no answer but Skip (fails closed, as before)
  if (!r.options?.length) return buttonsOnly ? { ok: false, options: [] } : { ok: true, value }
  const options = r.options
  const map = (v: unknown): unknown => (typeof v === 'string' ? optionValue(options, v) ?? (buttonsOnly ? undefined : v) : buttonsOnly ? undefined : v)
  if (Array.isArray(value)) {
    // a buttons-only card takes one option
    if (buttonsOnly && value.length !== 1) return { ok: false, options: options.map((o) => o.label) }
    const out = value.map(map)
    return out.some((v) => v === undefined) ? { ok: false, options: options.map((o) => o.label) } : { ok: true, value: out }
  }
  const one = map(value)
  return one === undefined ? { ok: false, options: options.map((o) => o.label) } : { ok: true, value: one }
}

/** The 400's words for an answer that is none of a buttons-only card's options: the buttons it takes, by their words. */
export const notOption = (labels: readonly string[], L: Locale): string => tr('answerNotOption', L, { options: labels.map((l) => `"${l}"`).join(', ') }).replace(/[:：]\s*$/, '.')
