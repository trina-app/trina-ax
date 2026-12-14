// The template picker shows a word for every built-in layout, never its key (QA 12-14: "big-number" on the cards of
// KPI·데이터 and of team templates made from it): web/src/lib/templateLayouts.ts LAYOUT_WORDS covers each layout of
// S1, S2, S3, B1 and B2, and every language has `templatePicker.layout.<name>` for each.
import { expect, test } from 'bun:test'
import { S1_LAYOUTS } from '../../server/src/artifacts/templates/s1'
import { S2_LAYOUTS } from '../../server/src/artifacts/templates/s2'
import { S3_LAYOUTS } from '../../server/src/artifacts/templates/s3'
import { B1_LAYOUTS } from '../../server/src/artifacts/templates/b1'
import { B2_LAYOUTS } from '../../server/src/artifacts/templates/b2'
import { LAYOUT_WORDS } from '../../web/src/lib/templateLayouts'
import { en } from '../../web/src/i18n/en'
import { ko } from '../../web/src/i18n/ko'
import { ja } from '../../web/src/i18n/ja'
import { zh } from '../../web/src/i18n/zh'
import { es } from '../../web/src/i18n/es'
import { id } from '../../web/src/i18n/id'

const builtIn = [...new Set([S1_LAYOUTS, S2_LAYOUTS, S3_LAYOUTS, B1_LAYOUTS, B2_LAYOUTS].flatMap((l) => Object.keys(l)))]

test('every built-in layout has a word in the picker', () => {
  expect(builtIn.filter((l) => !LAYOUT_WORDS.has(l))).toEqual([])
})

test('every layout word is in all six languages, and none is the key itself', () => {
  for (const [lang, table] of Object.entries({ en, ko, ja, zh, es, id }) as [string, Record<string, string>][]) {
    for (const l of LAYOUT_WORDS) {
      const w = table[`templatePicker.layout.${l}`]
      expect({ lang, l, ok: !!w && w !== l }).toEqual({ lang, l, ok: true })
    }
  }
})
