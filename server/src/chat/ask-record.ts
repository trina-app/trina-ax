// What the answer's record keeps of an answer to the AI's question card (docs/AGENTS/plan/20261202-0337-ask-answer-
// secrets.md). QA on 0.32.1: a password the person typed on the card stayed in the clear in the step's detail and in the
// step record of the call's result. The rule is structural, not a guess about which text is a secret: the record never
// keeps text the person typed there. A picked option keeps its label (the AI's own words); typed text shows as a neutral
// "(answered)" marker. The AI still gets the real answer as the call's result in the live answer (and in its session),
// so it can type a password it was given; only what the app stores and shows on the step changes.
import type { Locale } from '@mycel/shared/api'
import { tr } from './i18n'

/** The answer as the step shows and keeps it: each picked option by its label, typed text as the marker, in order (the
 * marker once). '' for no answer. */
export function askShownAnswer(answer: unknown, options: readonly { label: string; value: string }[], L: Locale): string {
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
