import type { Spec } from './cases'
/** The AI's browser in the person's own Chrome (server/src/routes/chrome.ts; docs/decisions/20261128-trina-in-chrome.md).
 * Pairing, a link of another person, the extension's socket and the tickets are in tests/unit/chrome-link.test.ts. */
const challenge = 'C'.repeat(43)
export const CHROME_SPECS: Record<string, Spec> = {
  chromeLinks: { build: (c) => c.get('/api/chrome/links'), scope: 'self' },
  // "Don't ask for sites in any profile" (docs/decisions/20261130-browser-all-profiles.md): only the caller's own row
  chromeSetAllProfiles: { build: (c) => c.put('/api/chrome/all-profiles', { on: false }), scope: 'self' },
  // a link that is not the caller's (or none): the same 404 for everyone
  chromeUnlink: { build: (c) => c.del('/api/chrome/links/no-such-link'), scope: 'nobody' },
  chromeUpdateLink: { build: (c) => c.patch('/api/chrome/links/no-such-link', { label: 'x' }), scope: 'nobody' },
  chromePair: { build: (c) => c.post('/api/chrome/pair', { challenge }), scope: 'byLevel' },
  // a made-up code links nothing, for anyone
  chromeRedeem: { skipPositive: true, build: (c) => c.post('/api/chrome/redeem', { code: 'A'.repeat(43), verifier: 'B'.repeat(43), label: 'x', version: '1' }), scope: 'byLevel',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a made-up Chrome code made a link: ${r.text}`) } },
  // the side panel's sign-in (docs/decisions/20261129-chrome-side-panel.md): no link token, a session or a cookie makes
  // nothing for anyone (401); a real link and the panel session's scope are in tests/unit/chrome-panel.test.ts
  chromePanelSession: { skipPositive: true, build: (c) => c.post('/api/chrome/panel-session', {}), scope: 'byLevel',
    check: (r, _w, who) => { if (r.status < 400) throw new Error(`${who}: a panel session without a link token: ${r.text}`) } },
  // a frame over HTTPS (docs/decisions/20261223-large-frames-over-http.md): no link token, a session or a cookie reaches
  // nothing for anyone (401); a real link, an open socket and the relay are in tests/unit/i-relay.test.ts
  chromeFrame: { skipPositive: true, build: (c) => c.post('/api/chrome/frames', { type: 'ping', t: 1 }), scope: 'byLevel',
    check: (r, _w, who) => { if (r.status < 400) throw new Error(`${who}: a Chrome frame without a link token: ${r.text}`) } },
  // a made-up ticket without a link token: 404 for anyone
  chromeUpload: { build: (c) => c.get(`/api/chrome/uploads/${'A'.repeat(43)}`), scope: 'nobody' },
  // an MCP app's question (docs/decisions/20261128-mcp-browser-tools.md): one that is not the caller's (or none) is the
  // same 404 for everyone; an own ask and a bearer token are in tests/security/remote-mcp-browser.test.ts
  browserAsk: { build: (c) => c.get(`/api/chrome/asks/${'0'.repeat(32)}`), scope: 'nobody' },
  browserAskDecide: { build: (c) => c.post(`/api/chrome/asks/${'0'.repeat(32)}`, { decision: 'always' }), scope: 'nobody' },
}
/** the extension's socket: tests/unit/chrome-link.test.ts (an unknown token, a page's origin, no auth frame) */
export const CHROME_RAW_COVERED = ['RAW GET CHROME_WS_PATH']
