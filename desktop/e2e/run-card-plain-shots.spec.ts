// Review pictures of the run card in plain words (plan docs/AGENTS/plan/20261207-0239-run-card-plain-words.md), for
// the owner: six example lines and one the app could not check, the AI's description as the headline, the line under Details, the app's own risk
// lines; Korean and English, dark and light. Not a check: only with MYCEL_E2E_SHOTS=1 (CI never sets it); PNGs go to
// MYCEL_E2E_SHOTS_DIR (default .work/shots).
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ACME, bindWindow, call, close, launch, newUserData, result, signIn, stopLeftoverApps, teamPage, uuid7, view, windowShot } from './helpers'

stopLeftoverApps()
test.skip(process.env.MYCEL_E2E_SHOTS !== '1', 'review pictures: MYCEL_E2E_SHOTS=1 only')
test.skip(process.platform === 'win32', 'the e2e shell is /bin/sh')

const OUT = process.env.MYCEL_E2E_SHOTS_DIR || join(import.meta.dirname, '.work', 'shots')
const TEAM = 'a1b2c3d4e5f60719'
const card = (app: ElectronApplication) => view(app, (u) => u.endsWith('/terminal.html'))

/** the six example lines: what the AI says it does (ko, en) and the risk the app must show first */
const CARDS: { name: string; command: string; ko: string; en: string; risk: string; calm?: boolean }[] = [
  { name: '1-ssh', command: 'ssh -o BatchMode=yes busan "which chromium chromium-browser; curl -s https://www.ecredible.co.kr | head -c 200"', ko: '부산 서버에 크롬이 있는지, 사이트에 접속되는지 확인할게요', en: 'Check that the busan server has Chromium and can reach the site', risk: 'remote' },
  { name: '2-delete', command: 'rm -rf node_modules dist', ko: '설치된 패키지와 빌드 결과를 지울게요', en: 'Remove the installed packages and the build output', risk: 'deletes' },
  { name: '3-install', command: 'sudo apt-get install -y ffmpeg', ko: '영상 변환 프로그램 ffmpeg를 설치할게요', en: 'Install ffmpeg, the video converter', risk: 'sudo' },
  { name: '4-push', command: 'git add -A && git commit -m "Fix the header" && git push', ko: '바꾼 내용을 저장하고 GitHub에 올릴게요', en: 'Save the changes and upload them to GitHub', risk: 'network' },
  { name: '5-download-run', command: 'curl -fsSL https://bun.sh/install | bash', ko: 'Bun을 설치할게요', en: 'Install Bun', risk: 'downloaded' },
  { name: '6-outside', command: 'cp report.pdf ~/Desktop/report.pdf', ko: '보고서를 바탕화면에 복사할게요', en: 'Copy the report to your Desktop', risk: 'outside' },
  // nothing the app names, but not a kind it knows: "the app couldn't check everything", Details open (review of #1210)
  { name: '7-unchecked', command: 'python3 -c "import shutil; shutil.rmtree(\'build\')"', ko: '빌드 폴더를 정리할게요', en: 'Clean up the build folder', risk: '' },
  // everyday work: no risk line, no "couldn't check", Details closed; what Always allow covers is on the face
  { name: '8-calm', command: 'npm test', ko: '테스트를 실행할게요', en: 'Run the tests', risk: '', calm: true },
]

async function setSize(app: ElectronApplication, page: Page, w: number, h: number) {
  const cw = Math.min(720, w - 64)
  await page.evaluate((b) => (window as any).mycelDesktop.terminalChat.composerBox(b), { x: Math.round((w - cw) / 2), y: h - 120, width: cw, height: 96 })
  await app.evaluate(({ BaseWindow }, [ww, hh]) => {
    const win = BaseWindow.getAllWindows().find((x) => x.contentView.children.length > 0)!
    win.setSize(ww, hh)
  }, [w, h] as [number, number])
}

for (const locale of ['ko', 'en'] as const) {
  test(`run card in plain words (${locale})`, async () => {
    test.setTimeout(300_000)
    mkdirSync(OUT, { recursive: true })
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'teamax-plain-')))
    const site = join(base, 'Site')
    mkdirSync(site)
    writeFileSync(join(site, 'report.pdf'), 'x')
    const chat = uuid7()
    const userData = newUserData(locale)
    writeFileSync(join(userData, 'teams.json'), JSON.stringify({ version: 1, lastTeamId: TEAM, teams: [{ id: TEAM, origin: ACME, label: 'acme', addedAt: new Date().toISOString(), lastOpenedAt: null, direct: null }] }))
    writeFileSync(join(userData, 'terminal.json'), JSON.stringify({ v: 3, projects: { [`${TEAM}/chat-${chat}`]: site }, rules: {} }))
    const app = await launch(userData, { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh' })
    try {
      const page = await signIn(await bindWindow(await teamPage(app, ACME), ACME))
      await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)
      const term = await card(app)
      await setSize(app, page, 1100, 820)
      for (const c of CARDS) {
        const description = locale === 'ko' ? c.ko : c.en
        const asked = await call(ACME, 'terminal_run', { command: c.command, description }, { chatId: chat })
        await expect(term.getByTestId('term-ask')).toBeVisible()
        await expect(term.getByTestId('term-ask-title')).toHaveText(description)
        if (c.risk) await expect(term.getByTestId('term-ask-risk').first()).toHaveAttribute('data-risk', c.risk)
        else await expect(term.getByTestId('term-ask-risk')).toHaveCount(0)
        await expect(term.getByTestId('term-ask-by-ai')).toBeVisible()
        if (c.calm) {
          await expect(term.getByTestId('term-ask-unchecked')).toHaveCount(0)
          await expect(term.getByTestId('term-ask-details')).not.toHaveAttribute('open', '')
          await expect(term.getByTestId('term-ask-always-line')).toBeVisible()
        } else {
          await expect(term.getByTestId('term-ask-unchecked')).toBeVisible()
          await expect(term.getByTestId('term-ask-details')).toHaveAttribute('open', '')
        }
        // what Always allow saves stays behind its own toggle, and no temporary folder path shows
        if (await term.getByTestId('term-ask-rules').count()) await expect(term.getByTestId('term-ask-rules')).not.toHaveAttribute('open', '')
        await expect(term.getByTestId('term-ask')).not.toContainText(site)
        await expect(term.getByTestId('term-ask-line')).toHaveCount(0)
        await expect(term.getByTestId('term-ask-full')).toHaveText(c.command)
        for (const theme of ['dark', 'light'] as const) {
          await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t }, theme)
          for (const p of app.windows()) if (p.url().startsWith('mycel-ui:')) await p.emulateMedia({ colorScheme: theme })
          await page.evaluate((d) => {
            document.documentElement.style.background = d ? '#0e0c0b' : ''
            document.documentElement.style.color = d ? '#f6f2ea' : ''
          }, theme === 'dark')
          await page.waitForTimeout(600)
          await windowShot(app, join(OUT, `${c.name}-${locale}-${theme}.png`))
        }
        await term.waitForTimeout(1100)
        await term.getByTestId('term-ask-deny').click()
        await result(ACME, asked.callId)
        await expect(term.getByTestId('term-ask')).toHaveCount(0)
      }
    } finally {
      await close(app)
      if (base.startsWith(realpathSync(tmpdir()))) rmSync(base, { recursive: true, force: true })
    }
  })
}
