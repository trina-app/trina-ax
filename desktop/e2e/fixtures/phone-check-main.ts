// The admin step-up's phone check in the desktop app (docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 6):
// with the team page's real guard (guardAppView), the hosting service's phone-check page loads as the team page's
// child frame and Google's reCAPTCHA frame loads inside it; the same addresses framed anywhere else, another site's
// frame, and reCAPTCHA framed straight by the team page do not. The https hosts are answered by this fixture
// (protocol.handle), so nothing leaves the machine. Run WITHOUT Playwright/CDP, like rtc-main.ts.
import { app, BrowserWindow } from 'electron'
import { createServer } from 'node:http'
import { guardAppView, APP_WEB_PREFERENCES } from '../../src/main/security'

app.setPath('userData', process.env.PHONE_CHECK_TEST_PROFILE!)
const reports: Record<string, string> = {}
let port = 0
const report = (key: string) => `fetch('http://127.0.0.1:${port}/report?key=${key}&origin='+encodeURIComponent(location.origin))`
const frame = (src: string) => `{const f=document.createElement('iframe');f.src=${JSON.stringify(src)};document.body.append(f)}`
const html = (js: string) => `<!doctype html><body><script>${js}</script></body>`

const server = createServer((req, res) => {
  const url = new URL(req.url!, 'http://localhost')
  res.setHeader('Access-Control-Allow-Origin', '*')
  if (url.pathname === '/report') {
    reports[url.searchParams.get('key')!] = url.searchParams.get('origin')!
    res.end('ok'); return
  }
  // the team page: the phone check as its own child frame, plus three frames that must stay out
  res.setHeader('Content-Type', 'text/html')
  res.end(html(`${report('team')};
    ${frame('https://account.trina.app/phone-check?for=acme.trina.app')}
    ${frame('https://evil.example/phone-check')}
    ${frame('https://www.google.com/recaptcha/api2/anchor?k=direct')}
    ${frame('https://account.trina.app/other-page')}`))
})

void (async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as { port: number }).port
  await app.whenReady()
  const win = new BrowserWindow({ show: false, webPreferences: APP_WEB_PREFERENCES })
  // the guard attaches once the view has a renderer
  await win.loadURL('about:blank')
  // the hosting service's page, reCAPTCHA and any other https site, answered here
  win.webContents.session.protocol.handle('https', (req) => {
    const u = new URL(req.url)
    const page = (js: string) => new Response(html(js), { headers: { 'content-type': 'text/html' } })
    if (u.host === 'account.trina.app' && u.pathname === '/phone-check') return page(`${report('phone-check')}; ${frame('https://www.google.com/recaptcha/api2/anchor?k=nested')}`)
    if (u.host === 'account.trina.app') return page(report('account-other'))
    if (u.host === 'www.google.com' && u.pathname.startsWith('/recaptcha/')) return page(report(`recaptcha-${u.searchParams.get('k')}`))
    return page(report(`other-${u.host}`))
  })
  await guardAppView(win.webContents, () => [`http://127.0.0.1:${port}`])
  await win.loadURL(`http://127.0.0.1:${port}/`)
  const expected = ['team', 'phone-check', 'recaptcha-nested']
  const deadline = Date.now() + 15_000
  while (!expected.every(key => reports[key]) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50))
  // a little longer for any frame that should not have loaded
  await new Promise(resolve => setTimeout(resolve, 1500))
  const frames = win.webContents.mainFrame.framesInSubtree.map(f => f.url)
  console.log('PHONE_CHECK_RESULT ' + JSON.stringify({ reports, frames }))
  win.destroy()
  server.close()
  app.exit(0)
})().catch(error => { console.error(error); app.exit(1) })
