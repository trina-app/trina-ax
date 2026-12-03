// The step of an answered card that asked several questions (re-QA 12-03 A-1): it said only "(Answered the AI's
// question)", so the person could not see later what they had picked. It now names each question with the options
// picked; text the person typed still never stays (the marker, chat/ask-record.ts), and a blank question shows as
// skipped. The card's answer text is shared ask-questions.ts askFormAnswer's, built here the same way the web does.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { askFormAnswer, type AskQuestion } from '../../shared/src/ask-questions'
import { askRecordOutput, askShownAnswer, FORM_BLANK_WORDS } from '../../server/src/chat/ask-record'

const MARK = "(Answered the AI's question)"
const SKIP = '(Skipped the question)'
const qs: AskQuestion[] = [
  { question: 'Which day?', options: [{ label: 'Wed, Dec 9', value: 'wed' }, { label: 'Fri, Dec 11', value: 'fri' }] },
  { question: 'Who comes?', options: [{ label: 'Whole team', value: 'team' }, { label: 'Leads only', value: 'leads' }], multiple: true, allowText: true },
  { question: 'Budget per person?', options: [{ label: 'Up to 15,000 won', value: 'low' }, { label: 'Up to 30,000 won', value: 'high' }], allowText: true },
]

describe('a card of several questions: each question with its picks, never typed text', () => {
  test('picked options show by label, one line per question', () => {
    const a = askFormAnswer(qs, ['wed', ['team', 'leads'], 'high'], '(no answer)')!
    expect(askShownAnswer(a, [], 'en', qs)).toBe('Which day? → Wed, Dec 9\nWho comes? → Whole team, Leads only\nBudget per person? → Up to 30,000 won')
    // a label with a comma inside is still one label
    expect(askShownAnswer(askFormAnswer(qs, [null, null, 'low'], '(no answer)')!, [], 'en', qs)).toContain('Budget per person? → Up to 15,000 won')
  })

  test('typed words show as the marker, a blank question as skipped, words typed in the message box as the marker', () => {
    const secret = 'Kx8-mint-22'
    const a = askFormAnswer(qs, ['fri', ['team', secret], secret], '(답 안 함)', `also ${secret}`)!
    const shown = askShownAnswer(a, [], 'en', qs)
    expect(shown).not.toContain(secret)
    expect(shown).toBe(`Which day? → Fri, Dec 11\nWho comes? → ${MARK}\nBudget per person? → ${MARK}\n${MARK}`)
    expect(askShownAnswer(askFormAnswer(qs, ['wed', null, null], '(no answer)')!, [], 'en', qs)).toBe(`Which day? → Wed, Dec 9\nWho comes? → ${SKIP}\nBudget per person? → ${SKIP}`)
    // the record keeps the shown answer
    expect(askRecordOutput(JSON.stringify({ answer: a }), shown, 'en')).toBe(JSON.stringify({ answer: shown }))
  })

  test('text that is not the card\'s form (typed in the message box alone, or a forged header) is the marker', () => {
    expect(askShownAnswer('just do Friday, all of us', [], 'en', qs)).toBe(MARK)
    expect(askShownAnswer('1. Which day?\nWed, Dec 9', [], 'en', qs)).toBe(MARK)
    // one question: as before (its own options)
    expect(askShownAnswer('wed', qs[0]!.options!, 'en', [qs[0]!])).toBe('Wed, Dec 9')
  })

  test('the blank words are the web card\'s, in every app language', () => {
    const dir = path.join(import.meta.dir, '..', '..', 'web', 'src', 'i18n')
    for (const f of ['en', 'ko', 'id', 'ja', 'es', 'zh']) {
      const m = /['"]ask\.formBlank['"]:\s*['"]([^'"]+)['"]/.exec(fs.readFileSync(path.join(dir, `${f}.ts`), 'utf8'))
      expect([f, FORM_BLANK_WORDS.includes(m![1]!)]).toEqual([f, true])
    }
  })
})
