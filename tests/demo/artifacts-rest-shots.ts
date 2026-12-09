// Screenshots of the rest of the starter templates for a visual review (artifacts PR 12): S2 KPI·데이터 (every slide
// as the preview draws it, the typst PDF, the PowerPoint file through LibreOffice), D2 제안서, D3 회의록 and D4 SOP (the
// HTML preview, every typst PDF page, the Word file through LibreOffice) and B2 프로젝트 트래커 (the preview at desktop
// and phone width, the typst PDF). LibreOffice is optional (LO_DOCKER=<container> renders in a container instead).
// Sample content and brand are made up (tests/lib/artifact-rest-fixtures.ts).
//   CHROME=<chrome binary> bun tests/demo/artifacts-rest-shots.ts [out folder, default /tmp/artifacts-rest]
// Needs typst and pdftoppm on the PATH. CHROME is optional (Playwright's own Chromium otherwise).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'
import { slidePage } from '../../server/src/artifacts/engine/html'
import { buildPptx } from '../../server/src/artifacts/engine/pptx'
import { buildTypst } from '../../server/src/artifacts/engine/typst'
import { S2_ENGINE } from '../../server/src/artifacts/templates/s2'
import { D2_PRINT, D2_WORD, D3_PRINT, D3_WORD, D4_PRINT, D4_WORD } from '../../server/src/artifacts/templates/docs'
import { B2_PRINT } from '../../server/src/artifacts/templates/b2'
import type { DocumentContent, DashboardContent } from '../../server/src/artifacts/model'
import { b2Board, b2BoardTasks, d2Doc, d3Doc, d4Doc, s2Deck } from '../lib/artifact-rest-fixtures'
import { LOGO_PATH, logoPng, tokensOf } from '../lib/artifact-s1s3-fixtures'

const OUT = process.argv[2] ?? '/tmp/artifacts-rest'
fs.mkdirSync(OUT, { recursive: true })
const fonts = path.resolve(import.meta.dir, '..', '..', 'resources', 'fonts', 'pretendard')
const fontCss = path.join(OUT, 'fonts.css')
fs.writeFileSync(fontCss, [['Regular', 400], ['Bold', 700], ['ExtraBold', 800]].map(([n, w]) => `@font-face{font-family:"Pretendard";font-weight:${w};src:url("file://${fonts}/Pretendard-${n}.ttf")}`).join('\n'))
const logo = logoPng()
const read = (s: string) => (s === LOGO_PATH ? logo : null)
const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
const pages = (pdf: string, prefix: string, dpi = 80) => run('pdftoppm', ['-png', '-r', String(dpi), pdf, path.join(OUT, prefix)])
function typst(doc: { source: string; files: [string, Uint8Array][] }, dir: string, pdf: string) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'main.typ'), doc.source)
  for (const [n, b] of doc.files) fs.writeFileSync(path.join(dir, n), b)
  run('typst', ['compile', '--font-path', fonts, path.join(dir, 'main.typ'), pdf])
}
/** an Office file as a PDF: LibreOffice here, or in the container LO_DOCKER names */
function officePdf(file: string): string {
  const outDir = path.join(OUT, 'office-pdf')
  fs.mkdirSync(outDir, { recursive: true })
  const box = process.env.LO_DOCKER
  const base = path.basename(file).replace(/\.\w+$/, '')
  if (box) {
    run('docker', ['exec', box, 'mkdir', '-p', '/w/out'])
    run('docker', ['cp', file, `${box}:/w/`])
    run('docker', ['exec', box, 'soffice', '--headless', '--convert-to', 'pdf', '--outdir', '/w/out', `/w/${path.basename(file)}`])
    run('docker', ['cp', `${box}:/w/out/${base}.pdf`, outDir])
  } else {
    // a LibreOffice profile of its own with the bundled Pretendard in it, so Hangul is not drawn as empty boxes
    const profile = path.join(OUT, 'lo-profile')
    fs.mkdirSync(path.join(profile, 'user', 'fonts'), { recursive: true })
    for (const f of fs.readdirSync(fonts)) if (f.endsWith('.ttf')) fs.copyFileSync(path.join(fonts, f), path.join(profile, 'user', 'fonts', f))
    run('soffice', [`-env:UserInstallation=file://${profile}`, '--headless', '--convert-to', 'pdf', '--outdir', outDir, file])
  }
  return path.join(outDir, `${base}.pdf`)
}
const tryOffice = (file: string, prefix: string) => {
  try { pages(officePdf(file), prefix, 70) } catch (e) { console.log(`no LibreOffice render of ${path.basename(file)}: ${(e as Error).message.slice(0, 120)}`) }
}

const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--allow-file-access-from-files'] })
const looks = [
  { name: 'ko', lang: 'ko' as const, tokens: tokensOf() },
  { name: 'en', lang: 'en' as const, tokens: tokensOf({ footer: 'Hanbit Solutions · internal', confidential: false }) },
  { name: 'ko-ink', lang: 'ko' as const, tokens: tokensOf({ theme: 'ink', primary: '#7048e8', secondary: '#f59f00' }) },
]
const DOCS = [
  ['d2', D2_PRINT, D2_WORD, d2Doc, { ko: '다온물류 홈페이지 개편 제안서', en: 'Website renewal proposal' }],
  ['d3', D3_PRINT, D3_WORD, d3Doc, { ko: '홈페이지 개편 착수 회의록', en: 'Kickoff meeting notes' }],
  ['d4', D4_PRINT, D4_WORD, d4Doc, { ko: '고객 환불 요청 처리 절차', en: 'Refund request procedure' }],
] as const

for (const l of looks) {
  const o = { tokens: l.tokens, lang: l.lang, read, fontCss: `file://${fontCss}` }
  // S2: each slide as the preview draws it, the typst PDF, the PowerPoint file
  const title = l.lang === 'ko' ? '11월 KPI 보고' : 'November KPIs'
  const deck = S2_ENGINE.layout(s2Deck(l.lang), { tokens: l.tokens })
  if (deck.issues.length) console.log('S2 problems', l.name, deck.issues)
  const sp = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 0.5 })
  for (const [i, s] of deck.slides.entries()) {
    const f = path.join(OUT, `s2-${l.name}-${i + 1}.html`)
    fs.writeFileSync(f, slidePage(s, `file://${fontCss}`, '', deck.font).replace(/src="\/shared\/[^"]*"/g, `src="data:image/png;base64,${Buffer.from(logo).toString('base64')}"`).replace(/url\(&quot;\/shared\/[^&]*&quot;\)/g, `url(&quot;data:image/png;base64,${Buffer.from(logo).toString('base64')}&quot;)`))
    await sp.goto(`file://${f}`)
    await sp.evaluate(() => document.fonts.ready)
    await sp.screenshot({ path: path.join(OUT, `s2-${l.name}-preview-${i + 1}.png`) })
    fs.rmSync(f)
  }
  await sp.close()
  typst(buildTypst(deck, { title, lang: l.lang, read }), path.join(OUT, `s2-${l.name}-typst`), path.join(OUT, `s2-${l.name}.pdf`))
  pages(path.join(OUT, `s2-${l.name}.pdf`), `s2-${l.name}-pdf`, 40)
  const pptx = path.join(OUT, `s2-${l.name}.pptx`)
  fs.writeFileSync(pptx, buildPptx(deck, { title, lang: l.lang, read, fonts: null, created: '2026-12-10T09:00:00Z' }))
  tryOffice(pptx, `s2-${l.name}-pptx`)

  // D2–D4: the preview, the typst PDF, the Word file
  for (const [id, print, word, content, titles] of DOCS) {
    const t = titles[l.lang]
    const doc = (content as (lang: 'ko' | 'en') => DocumentContent)(l.lang)
    const issues = print.problems!(doc, { tokens: l.tokens })
    if (issues.length) console.log(id, 'problems', l.name, issues)
    const prev = path.join(OUT, `${id}-${l.name}-preview.html`)
    fs.writeFileSync(prev, print.html(doc, { ...o, title: t }))
    const page = await browser.newPage({ viewport: { width: 900, height: 1200 } })
    await page.goto(`file://${prev}`)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: path.join(OUT, `${id}-${l.name}-preview.png`), fullPage: true })
    await page.close()
    const pdf = path.join(OUT, `${id}-${l.name}.pdf`)
    typst(print.typst!(doc, { ...o, title: t }), path.join(OUT, `${id}-${l.name}-typst`), pdf)
    pages(pdf, `${id}-${l.name}-pdf`)
    const docx = path.join(OUT, `${id}-${l.name}.docx`)
    fs.writeFileSync(docx, await word.docx(doc, { ...o, title: t, created: '2026-12-10T09:00:00Z' }))
    tryOffice(docx, `${id}-${l.name}-docx`)
  }

  // B2: the overview and the task view, at desktop and phone width, and typst's PDF
  for (const [view, board] of [['overview', b2Board(l.lang)], ['tasks', b2BoardTasks(l.lang)]] as [string, DashboardContent][]) {
    const bTitle = l.lang === 'ko' ? '홈페이지 개편 프로젝트' : 'Website renewal project'
    const issues = B2_PRINT.problems!(board, { tokens: l.tokens, title: bTitle })
    if (issues.length) console.log('B2 problems', l.name, view, issues)
    const bprev = path.join(OUT, `b2-${view}-${l.name}-preview.html`)
    fs.writeFileSync(bprev, B2_PRINT.html(board, { ...o, title: bTitle }))
    const bp = await browser.newPage({ viewport: { width: 1624, height: 940 } })
    await bp.goto(`file://${bprev}`)
    await bp.evaluate(() => document.fonts.ready)
    await bp.screenshot({ path: path.join(OUT, `b2-${view}-${l.name}-preview.png`) })
    const phone = await browser.newPage({ viewport: { width: 390, height: 260 } })
    await phone.goto(`file://${bprev}`)
    await phone.evaluate(() => document.fonts.ready)
    await phone.screenshot({ path: path.join(OUT, `b2-${view}-${l.name}-phone.png`) })
    await bp.close(); await phone.close()
    typst(B2_PRINT.typst!(board, { ...o, title: bTitle }), path.join(OUT, `b2-${view}-${l.name}-typst`), path.join(OUT, `b2-${view}-${l.name}.pdf`))
    pages(path.join(OUT, `b2-${view}-${l.name}.pdf`), `b2-${view}-${l.name}-pdf`, 50)
  }
}
await browser.close()
console.log(fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).sort().join('\n'))
