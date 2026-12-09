// Screenshots of the report (D1) and dashboard (B1) templates for a visual review (artifacts PR 10): the HTML previews,
// every PDF page (D1: the print page with Paged.js, printed by a headless Chromium as the server's print will; B1:
// typst) and the Word file through LibreOffice when it is installed. Sample content and brand are made up
// (tests/lib/artifact-d1b1-fixtures.ts).
//   CHROME=<chrome binary> bun tests/demo/artifacts-d1b1-shots.ts [out folder, default /tmp/artifacts-d1b1]
// Needs typst and pdftoppm on the PATH; soffice is optional. CHROME is optional (Playwright's own Chromium otherwise).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'
import { D1_PRINT } from '../../server/src/artifacts/templates/d1'
import { B1_PRINT } from '../../server/src/artifacts/templates/b1'
import { b1Board, d1Doc } from '../lib/artifact-d1b1-fixtures'
import { LOGO_PATH, logoPng, tokensOf } from '../lib/artifact-s1s3-fixtures'

const OUT = process.argv[2] ?? '/tmp/artifacts-d1b1'
fs.mkdirSync(OUT, { recursive: true })
const fonts = path.resolve(import.meta.dir, '..', '..', 'resources', 'fonts', 'pretendard')
const fontCss = path.join(OUT, 'fonts.css')
fs.writeFileSync(fontCss, [['Regular', 400], ['Bold', 700], ['ExtraBold', 800]].map(([n, w]) => `@font-face{font-family:"Pretendard";font-weight:${w};src:url("file://${fonts}/Pretendard-${n}.ttf")}`).join('\n'))
const logo = logoPng()
const read = (s: string) => (s === LOGO_PATH ? logo : null)
const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
const pages = (pdf: string, prefix: string, dpi = 90) => run('pdftoppm', ['-png', '-r', String(dpi), pdf, path.join(OUT, prefix)])

const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--allow-file-access-from-files'] })
const looks = [
  { name: 'ko', lang: 'ko' as const, tokens: tokensOf() },
  { name: 'en', lang: 'en' as const, tokens: tokensOf({ footer: 'Hanbit Solutions · internal', confidential: false }) },
  { name: 'ko-serif-ink', lang: 'ko' as const, tokens: tokensOf({ font: 'noto-serif-kr', theme: 'ink', primary: '#7048e8', secondary: '#f59f00' }) },
]
for (const l of looks) {
  const o = { tokens: l.tokens, lang: l.lang, read, fontCss: `file://${fontCss}` }
  // D1: the preview (static), the print page (Paged.js) as a PDF, the Word file
  const dTitle = l.lang === 'ko' ? '2026년 4분기 영업 보고' : 'Q4 2026 sales report'
  const prev = path.join(OUT, `d1-${l.name}-preview.html`)
  fs.writeFileSync(prev, D1_PRINT.html(d1Doc(l.lang), { ...o, title: dTitle }))
  const page = await browser.newPage({ viewport: { width: 900, height: 1200 } })
  await page.goto(`file://${prev}`)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: path.join(OUT, `d1-${l.name}-preview.png`), fullPage: true })
  const print = path.join(OUT, `d1-${l.name}-print.html`)
  fs.writeFileSync(print, D1_PRINT.printHtml!(d1Doc(l.lang), { ...o, title: dTitle }))
  await page.goto(`file://${print}`)
  await page.waitForSelector('html[data-paged="done"]', { timeout: 30_000 })
  const pdf = path.join(OUT, `d1-${l.name}.pdf`)
  await page.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true })
  await page.close()
  pages(pdf, `d1-${l.name}-pdf`)
  const docx = path.join(OUT, `d1-${l.name}.docx`)
  fs.writeFileSync(docx, await D1_PRINT.docx!(d1Doc(l.lang), { ...o, title: dTitle }))
  try {
    run('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', path.join(OUT, 'docx-pdf'), docx])
    pages(path.join(OUT, 'docx-pdf', `d1-${l.name}.pdf`), `d1-${l.name}-docx`)
  } catch (e) { console.log(`no LibreOffice render: ${(e as Error).message.slice(0, 120)}`) }
  // B1: the preview (static) and typst's PDF
  const bTitle = l.lang === 'ko' ? '11월 영업 KPI' : 'Sales KPIs · November'
  const bprev = path.join(OUT, `b1-${l.name}-preview.html`)
  fs.writeFileSync(bprev, B1_PRINT.html(b1Board(l.lang), { ...o, title: bTitle }))
  const bp = await browser.newPage({ viewport: { width: 1624, height: 940 } })
  await bp.goto(`file://${bprev}`)
  await bp.evaluate(() => document.fonts.ready)
  await bp.screenshot({ path: path.join(OUT, `b1-${l.name}-preview.png`) })
  const phone = await browser.newPage({ viewport: { width: 390, height: 260 } })
  await phone.goto(`file://${bprev}`)
  await phone.evaluate(() => document.fonts.ready)
  await phone.screenshot({ path: path.join(OUT, `b1-${l.name}-phone.png`) })
  await bp.close(); await phone.close()
  const ty = B1_PRINT.typst!(b1Board(l.lang), { ...o, title: bTitle })
  const dir = path.join(OUT, `b1-${l.name}-typst`)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'main.typ'), ty.source)
  for (const [n, b] of ty.files) fs.writeFileSync(path.join(dir, n), b)
  run('typst', ['compile', '--font-path', fonts, path.join(dir, 'main.typ'), path.join(OUT, `b1-${l.name}.pdf`)])
  pages(path.join(OUT, `b1-${l.name}.pdf`), `b1-${l.name}-pdf`, 60)
}
await browser.close()
console.log(fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).sort().join('\n'))
