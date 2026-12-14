// CP949 detection (shared/src/text-encoding.ts): isUtf8, and the strict rule that says a file which is not valid
// UTF-8 is Korean text in the legacy CP949 encoding (the Korean Excel CSV default). The cases are byte arrays with the
// text they mean, so they do not depend on an encoder. A wrong "Korean" result is worse than replacement characters,
// so the Windows-1252 protection, the Hanja refusal and the two share thresholds are pinned here.
import { describe, expect, test } from 'bun:test'
import { cp949Text, isLegacyKorean, isUtf8 } from '@mycel/shared/text-encoding'

const bytes = (...values: number[]) => Uint8Array.from(values)

describe('isUtf8', () => {
  test('ASCII, UTF-8 Korean and a UTF-8 BOM are UTF-8', () => {
    expect(isUtf8(bytes(0x68, 0x69))).toBe(true) // "hi"
    expect(isUtf8(bytes(0xed, 0x95, 0x9c, 0xea, 0xb8, 0x80))).toBe(true) // "한글"
    expect(isUtf8(bytes(0xef, 0xbb, 0xbf, 0x68, 0x69))).toBe(true) // BOM + "hi"
  })

  test('CP949 Korean and broken UTF-8 are not', () => {
    expect(isUtf8(bytes(0xc7, 0xd1, 0xb1, 0xdb))).toBe(false) // "한글" in CP949
    expect(isUtf8(bytes(0x80))).toBe(false) // a lone continuation byte
    expect(isUtf8(bytes(0xed, 0x95))).toBe(false) // the first two bytes of "한"
  })
})

describe('cp949Text', () => {
  test('Korean in KS X 1001 pairs is Korean', () => {
    expect(cp949Text(bytes(0xc7, 0xd1, 0xb1, 0xdb))).toBe('한글')
    expect(cp949Text(bytes(0xb0, 0xa1, 0xb3, 0xaa, 0xb4, 0xd9, 0xb6, 0xf3))).toBe('가나다라')
  })

  test('at least 2 syllables: 2 pass, 1 fails', () => {
    expect(cp949Text(bytes(0xb0, 0xa1, 0xb3, 0xaa))).toBe('가나')
    expect(cp949Text(bytes(0xb0, 0xa1))).toBeNull() // "가"
  })

  test('Windows-1252 is refused: a smart quote before an ASCII letter is not a syllable', () => {
    // "don’t" in Windows-1252; 0x92 0x74 alone would decode to the extension syllable 뭪
    expect(cp949Text(bytes(0x64, 0x6f, 0x6e, 0x92, 0x74))).toBeNull()
    // nine "가" before it, so the syllable count and both shares pass and only the smart-quote rule refuses it
    const nine = Array.from({ length: 9 }, () => [0xb0, 0xa1]).flat()
    expect(cp949Text(bytes(...nine, 0x64, 0x6f, 0x6e, 0x92, 0x74))).toBeNull()
  })

  test('any Hanja is refused', () => {
    // "가나伽": two KS X 1001 syllables and one Hanja (0xca 0xa1)
    expect(cp949Text(bytes(0xb0, 0xa1, 0xb3, 0xaa, 0xca, 0xa1))).toBeNull()
  })

  test('Hangul share of the non-ASCII characters, at the 80% boundary', () => {
    // "가나다라" + one ideographic space (0xa1 0xa1): 4 of 5 non-ASCII characters are Hangul
    expect(cp949Text(bytes(0xb0, 0xa1, 0xb3, 0xaa, 0xb4, 0xd9, 0xb6, 0xf3, 0xa1, 0xa1))).toBe('가나다라\u3000')
    // the same 4 syllables and two spaces: 4 of 6
    expect(cp949Text(bytes(0xb0, 0xa1, 0xb3, 0xaa, 0xb4, 0xd9, 0xb6, 0xf3, 0xa1, 0xa1, 0xa1, 0xa1))).toBeNull()
    // just under: seven "가" and two spaces, 7 of 9 (0.78)
    const seven = Array.from({ length: 7 }, () => [0xb0, 0xa1]).flat()
    expect(cp949Text(bytes(...seven, 0xa1, 0xa1, 0xa1, 0xa1))).toBeNull()
  })

  test('KS X 1001 share of the syllables, at the 90% boundary', () => {
    // nine "가" (0xb0 0xa1) and one extension syllable (0x81 0x81 = 걖): 9 of 10
    const nine = Array.from({ length: 9 }, () => [0xb0, 0xa1]).flat()
    expect(cp949Text(bytes(...nine, 0x81, 0x81))).toBe('가'.repeat(9) + '걖')
    // one more extension syllable: 9 of 11
    expect(cp949Text(bytes(...nine, 0x81, 0x81, 0x81, 0x81))).toBeNull()
    // just under: eight "가" and one extension syllable, 8 of 9 (0.89)
    expect(cp949Text(bytes(...nine.slice(2), 0x81, 0x81))).toBeNull()
  })

  test('a trailing lead byte with no trail is refused', () => {
    expect(cp949Text(bytes(0xb0, 0xa1, 0xb3))).toBeNull()
  })

  test('bytes that are not CP949 at all are refused', () => {
    expect(cp949Text(bytes(0xff, 0xff))).toBeNull()
  })
})

describe('isLegacyKorean', () => {
  test('only for bytes that are not UTF-8', () => {
    expect(isLegacyKorean(bytes(0xc7, 0xd1, 0xb1, 0xdb))).toBe(true) // CP949 "한글"
    expect(isLegacyKorean(bytes(0x68, 0x69))).toBe(false) // ASCII is UTF-8
    expect(isLegacyKorean(bytes(0xed, 0x95, 0x9c, 0xea, 0xb8, 0x80))).toBe(false) // UTF-8 "한글"
    expect(isLegacyKorean(bytes(0xef, 0xbb, 0xbf, 0x68, 0x69))).toBe(false) // BOM + "hi"
  })
})
