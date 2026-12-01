# A Korean text never shows a particle mark; the particle follows how the value is read

- Date: 2026-11-30
- Status: accepted
- Supersedes: none (extends the particle rule of [20261129-connector-honest-status](20261129-connector-honest-status.md)
  and the earlier "unknown name keeps the mark" choice in shared/src/ko-particle.ts)
- Branch: fix/ko-josa (QA run 3c: "Trina AX이(가)", "에서에서" on the Home welcome card)

- **Ask:** Korean screens showed "이(가)", "을(를)", "(으)로" and "이 컴퓨터에서에서".
- **Rule, marks:** a Korean text writes a mark right after a placeholder and the filler turns it into the form the value
  is read with. Value ends in Hangul: its final consonant. A number: as read (1 일, 3 삼). A listed name: its Korean
  reading. An abbreviation without a vowel letter, or a known one (AI, AX, API): letter by letter (AX 에이엑스, a
  vowel). Any other Latin word: by its last letters, as a Korean loan reading: -l is ㄹ; -m, -n, -ng, -ck, and a
  stop after one short vowel letter (app, shop, web, net, Git, Mac) a final consonant; every other ending a vowel. A value that ends in a sign (a URL ending in "/", "…") keeps the written-out
  mark, because nothing can be read. Only the last word counts ("Trina AX" reads AX).
- **Rule, fillers:** every place that fills Korean text goes through `format` (web) or `koResolveMarks`
  (shared/src/ko-particle.ts) on the filled text: server texts, desktop `t`, extension `fill`. The phone app has no
  shared code and keeps no mark in its strings.
- **Rule, doubled words:** `format` drops a "에서" or "에" that follows a value already ending in "에서" (the
  folder is really named "내 파일 › 이 컴퓨터에서").
- **Guard:** tests/unit/ko-particle-marks.test.ts.
- **Version impact:** patch, wording only.
