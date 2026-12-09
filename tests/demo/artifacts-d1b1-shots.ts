// Screenshots of the report (D1) and dashboard (B1) templates for a visual review (artifacts PR 10): the HTML previews
// (a headless Chromium), every PDF page (both from typst, as the export compiles them) and the Word file through
// LibreOffice when it is installed (LO_DOCKER=<container> renders in a container instead, e.g. one with Noto CJK).
// Sample content and brand are made up (tests/lib/artifact-d1b1-fixtures.ts).
//   CHROME=<chrome binary> bun tests/demo/artifacts-d1b1-shots.ts [out folder, default /tmp/artifacts-d1b1]
// Needs typst and pdftoppm on the PATH. CHROME is optional (Playwright's own Chromium otherwise).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'
import { D1_PRINT, D1_WORD } from '../../server/src/artifacts/templates/d1'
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
/** typst source and files into a folder, compiled with the bundled Pretendard */
function typst(doc: { source: string; files: [string, Uint8Array][] }, dir: string, pdf: string) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'main.typ'), doc.source)
  for (const [n, b] of doc.files) fs.writeFileSync(path.join(dir, n), b)
  run('typst', ['compile', '--font-path', fonts, path.join(dir, 'main.typ'), pdf])
}
/** the Word file as a PDF: LibreOffice here, or in the container LO_DOCKER names */
function wordPdf(docx: string): string {
  const outDir = path.join(OUT, 'docx-pdf')
  fs.mkdirSync(outDir, { recursive: true })
  const box = process.env.LO_DOCKER
  if (box) {
    run('docker', ['exec', box, 'mkdir', '-p', '/w/out'])
    run('docker', ['cp', docx, `${box}:/w/`])
    run('docker', ['exec', box, 'soffice', '--headless', '--convert-to', 'pdf', '--outdir', '/w/out', `/w/${path.basename(docx)}`])
    run('docker', ['cp', `${box}:/w/out/${path.basename(docx, '.docx')}.pdf`, outDir])
  } else run('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', outDir, docx])
  return path.join(outDir, `${path.basename(docx, '.docx')}.pdf`)
}

const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--allow-file-access-from-files'] })
const looks = [
  { name: 'ko', lang: 'ko' as const, tokens: tokensOf() },
  { name: 'en', lang: 'en' as const, tokens: tokensOf({ footer: 'Hanbit Solutions · internal', confidential: false }) },
  { name: 'ko-serif-ink', lang: 'ko' as const, tokens: tokensOf({ font: 'noto-serif-kr', theme: 'ink', primary: '#7048e8', secondary: '#f59f00' }) },
]
for (const l of looks) {
  const o = { tokens: l.tokens, lang: l.lang, read, fontCss: `file://${fontCss}` }
  // D1: the preview (static), the typst PDF, the Word file
  const dTitle = l.lang === 'ko' ? '2026년 4분기 영업 보고' : 'Q4 2026 sales report'
  const prev = path.join(OUT, `d1-${l.name}-preview.html`)
  fs.writeFileSync(prev, D1_PRINT.html(d1Doc(l.lang), { ...o, title: dTitle }))
  const page = await browser.newPage({ viewport: { width: 900, height: 1200 } })
  await page.goto(`file://${prev}`)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: path.join(OUT, `d1-${l.name}-preview.png`), fullPage: true })
  await page.close()
  const pdf = path.join(OUT, `d1-${l.name}.pdf`)
  typst(D1_PRINT.typst!(d1Doc(l.lang), { ...o, title: dTitle }), path.join(OUT, `d1-${l.name}-typst`), pdf)
  pages(pdf, `d1-${l.name}-pdf`)
  const docx = path.join(OUT, `d1-${l.name}.docx`)
  fs.writeFileSync(docx, await D1_WORD.docx(d1Doc(l.lang), { ...o, title: dTitle, created: '2026-12-09T09:00:00Z' }))
  try {
    pages(wordPdf(docx), `d1-${l.name}-docx`)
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
  typst(B1_PRINT.typst!(b1Board(l.lang), { ...o, title: bTitle }), path.join(OUT, `b1-${l.name}-typst`), path.join(OUT, `b1-${l.name}.pdf`))
  pages(path.join(OUT, `b1-${l.name}.pdf`), `b1-${l.name}-pdf`, 60)
}
await browser.close()
console.log(fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).sort().join('\n'))
