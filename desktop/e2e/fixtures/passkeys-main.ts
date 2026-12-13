// Passkeys in the desktop app (desktop/src/common/passkeys.ts; docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md
// section 5, PR 5): the team page's own navigator.credentials, in a session with the team page's real rules
// (hardenAppSession: permissions, devices, select-webauthn-account; guardAppView: navigation and frames), makes a
// platform passkey for its host and uses it, with Chromium's virtual authenticator standing in for Touch ID / Windows
// Hello (a real sheet needs a finger: walked by hand, see the plan's Result). An artifact frame on the page cannot use
// the team's passkey, and another site's frame never loads. Also reports what this computer says without the stand-in (the unsigned app: no
// platform authenticator, so the card opens on its next way). The https host is answered here (protocol.handle):
// nothing leaves the machine. Run WITHOUT Playwright/CDP, like rtc-main.ts.
import { app, BrowserWindow, session } from 'electron'
import { guardAppView, hardenAppSession, APP_WEB_PREFERENCES } from '../../src/main/security'
import { DESKTOP_APP_ID } from '../../src/common/app-id'
import { macWebAuthnGroup } from '../../src/common/passkeys'
import { MAC_TEAM_ID } from '../../src/common/share-in'

app.setPath('userData', process.env.PASSKEYS_TEST_PROFILE!)
const TEAM = 'https://acme.trina.test'
const html = (body: string) => new Response(`<!doctype html><body>${body}</body>`, { headers: { 'content-type': 'text/html' } })

/** in the page: make a platform passkey for its host, then use it (both with user verification), and what failed */
const CEREMONY = `(async () => {
  const out = {};
  const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
  const rpId = location.hostname;
  try {
    const made = await navigator.credentials.create({ publicKey: {
      rp: { id: rpId, name: 'Acme' }, user: { id: rnd(32), name: 'olga@acme.test', displayName: 'Olga' }, challenge: rnd(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
      attestation: 'none', timeout: 10000 } });
    out.create = made.type + ':' + made.authenticatorAttachment;
    out.origin = JSON.parse(new TextDecoder().decode(made.response.clientDataJSON)).origin;
    const used = await navigator.credentials.get({ publicKey: { rpId, challenge: rnd(32), userVerification: 'required',
      allowCredentials: [{ type: 'public-key', id: made.rawId }], timeout: 10000 } });
    out.get = used.id === made.id ? 'same' : 'other';
    // the authenticator data's flags: UP (0x01) and UV (0x04)
    const flags = new Uint8Array(used.response.authenticatorData)[32];
    out.uv = !!(flags & 0x04) && !!(flags & 0x01);
  } catch (e) { out.error = e.name + ': ' + e.message }
  return out;
})()`

void (async () => {
  await app.whenReady()
  // as main.ts does first thing in whenReady (the unsigned app: Chromium still finds no platform authenticator)
  if (process.platform === 'darwin') app.configureWebAuthn({ touchID: { keychainAccessGroup: macWebAuthnGroup(MAC_TEAM_ID, DESKTOP_APP_ID) } })
  const ses = session.fromPartition('persist:team-passkeys-test')
  hardenAppSession(ses, () => [TEAM])
  ses.protocol.handle('https', (req) => {
    const u = new URL(req.url)
    // an artifact frame (sandboxed, scripts on: its own opaque origin) and another site's frame (the guard keeps it out)
    if (u.origin === TEAM) return html(`<iframe sandbox="allow-scripts" srcdoc="artifact" allow="publickey-credentials-get *"></iframe><iframe src="https://elsewhere.test/frame"></iframe>`)
    return html('elsewhere')
  })
  const win = new BrowserWindow({ show: false, webPreferences: { ...APP_WEB_PREFERENCES, partition: 'persist:team-passkeys-test' } })
  await win.loadURL('about:blank')
  await guardAppView(win.webContents, () => [TEAM])
  await win.loadURL(`${TEAM}/admin`)
  const wc = win.webContents
  const uvpaa = () => wc.executeJavaScript('PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()', true)
  const result: Record<string, unknown> = { platform: process.platform }
  result.uvpaaBefore = await uvpaa()
  // the stand-in for Touch ID / Windows Hello, on the debugger guardAppView attached
  const dbg = wc.debugger
  await dbg.sendCommand('WebAuthn.enable', { enableUI: false })
  const { authenticatorId } = await dbg.sendCommand('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
  result.uvpaa = await uvpaa()
  result.team = await wc.executeJavaScript(CEREMONY, true)
  const creds = await dbg.sendCommand('WebAuthn.getCredentials', { authenticatorId })
  result.kept = creds.credentials.map((c: { rpId: string }) => c.rpId)
  // an artifact frame on the team page cannot use the team's passkey; another site's frame never loads
  const artifact = wc.mainFrame.frames.find((f) => f.url === 'about:srcdoc')
  result.artifact = artifact ? await artifact.executeJavaScript(`(async () => { try {
      await navigator.credentials.get({ publicKey: { rpId: 'acme.trina.test', challenge: new Uint8Array(32), userVerification: 'required', timeout: 3000 } });
      return 'used' } catch (e) { return e.name } })()`, true) : 'no frame'
  result.elsewhere = wc.mainFrame.framesInSubtree.some((f) => f.url.startsWith('https://elsewhere.test'))
  console.log('PASSKEYS_RESULT ' + JSON.stringify(result))
  win.destroy()
  app.exit(0)
})().catch((error) => { console.error(error); app.exit(1) })
