/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// The person's Chrome: which sites the AI may use (chrome-extension/src/sites.ts) and the guard's request verdicts
// (chrome-extension/src/guard.ts): what the call allowed, the hard blocks no server value lifts, banking sites that
// "all websites" never covers, office addresses that need the office card.
import { describe, expect, test } from 'bun:test'
import { accountPage, allowed, BLOCK, checkUrl, hardBlock, keyMatches, office, sensitive, splitHost, suffixKey } from '../../chrome-extension/src/sites'
import { shownUrl } from '../../chrome-extension/src/history-filter'
import { isChromeTeamHostException } from '../../shared/src/service-hosts'
import { documentSourceVerdict, requestVerdict, teamPatterns } from '../../chrome-extension/src/guard'

const TEAM = ['acme.trina.app', 'acme-office.local']

describe('site keys', () => {
  test('a key covers the host and its subdomains', () => {
    expect(keyMatches('naver.com', 'naver.com')).toBe(true)
    expect(keyMatches('naver.com', 'news.naver.com')).toBe(true)
    expect(keyMatches('naver.com', 'evilnaver.com')).toBe(false)
    expect(keyMatches('news.naver.com', 'naver.com')).toBe(false)
  })
  test('ports: a key without one covers every port, a key with one only that port', () => {
    expect(keyMatches('example.com', 'example.com:8443')).toBe(true)
    expect(keyMatches('example.com:8443', 'example.com:8443')).toBe(true)
    expect(keyMatches('example.com:8443', 'example.com')).toBe(false)
    expect(keyMatches('example.com:8443', 'example.com:9000')).toBe(false)
  })
  test('split host and port, IPv6 in brackets', () => {
    expect(splitHost('www.example.com:80')).toEqual({ name: 'example.com', port: '80' })
    expect(splitHost('[fe80::1]:8080')).toEqual({ name: 'fe80::1', port: '8080' })
    expect(splitHost('fe80::1')).toEqual({ name: 'fe80::1', port: '' })
  })
})

describe('allowed', () => {
  test('sites the call lists', () => {
    expect(allowed('shop.example.com', { sites: ['example.com'] })).toBe(true)
    expect(allowed('other.com', { sites: ['example.com'] })).toBe(false)
  })
  test('"all websites" covers public sites but not banking, payment or crypto ones', () => {
    expect(allowed('news.example.com', { anySite: true })).toBe(true)
    for (const h of ['paypal.com', 'www.wise.com', 'upbit.com', 'toss.im', 'kbstar.com', 'obank.kbstar.com', 'chase.com', 'mybank.com', 'online.kbbank.co.kr']) {
      expect(sensitive(h)).toBe(true)
      expect(allowed(h, { anySite: true })).toBe(false)
    }
    expect(allowed('paypal.com', { sites: ['paypal.com'] })).toBe(true)
  })
  test('a public suffix key covers only its own exact name, never the sites under it (E-1)', () => {
    for (const k of ['com.au', 'co.uk', 'github.io', 'co.kr']) expect(suffixKey(k)).toBe(true)
    for (const k of ['example.com', 'bbc.co.uk', 'alice.github.io', '10.0.0.5', 'nas.lan', 'localhost:3000']) expect(suffixKey(k)).toBe(false)
    expect(allowed('news.bbc.co.uk', { sites: ['co.uk'] })).toBe(false)
    expect(allowed('alice.github.io', { sites: ['github.io'] })).toBe(false)
    expect(allowed('github.io', { sites: ['github.io'] })).toBe(true)
    expect(allowed('news.bbc.co.uk', { sites: ['bbc.co.uk'] })).toBe(true)
  })
  test('banking, payment and crypto first: never a public suffix; standalone needs a key for that site itself (E-1)', () => {
    const own = { ownSensitive: true }
    expect(allowed('commbank.com.au', { sites: ['com.au'] })).toBe(false)
    expect(allowed('commbank.com.au', { ...own, sites: ['com.au'] })).toBe(false)
    expect(allowed('pay.naver.com', { ...own, sites: ['naver.com'] })).toBe(false)
    expect(allowed('pay.naver.com', { ...own, sites: ['pay.naver.com'] })).toBe(true)
    expect(allowed('obank.kbstar.com', { ...own, sites: ['kbstar.com'] })).toBe(true)
    expect(allowed('naver.com', { ...own, sites: ['naver.com'] })).toBe(true)
    expect(allowed('pay.naver.com', { ...own, exact: ['pay.naver.com'] })).toBe(true)
    // team calls: the server's site card asked for this host and keeps its site (server siteToKeep), as before
    for (const [h, k] of [['pay.naver.com', 'naver.com'], ['pay.google.com', 'google.com'], ['onlinebanking.mtb.com', 'mtb.com'], ['banking.hsbc.co.uk', 'hsbc.co.uk']])
      expect(allowed(h!, { sites: [k!] })).toBe(true)
  })
  test('ordinary sites are not sensitive', () => {
    for (const h of ['example.com', 'naver.com', 'github.com', '8.8.8.8']) expect(sensitive(h)).toBe(false)
  })
  test('office addresses need the office list, also under "all websites"', () => {
    for (const h of ['10.1.2.3', '172.16.0.9', '172.31.255.1', '192.168.0.10', '169.254.1.1', '100.64.3.4', '[fc00::1]', '[fe80::1]', 'nas.local', 'wiki.internal', 'printer.lan', 'nas.home.arpa', 'erp.corp', 'intranet', 'intranet:8080']) {
      expect(office(h)).toBe(true)
      expect(allowed(h, { anySite: true, sites: [h] })).toBe(false)
    }
    expect(allowed('192.168.0.10', { office: ['192.168.0.10'] })).toBe(true)
    expect(allowed('nas.local:5000', { office: ['nas.local'] })).toBe(true)
    for (const h of ['8.8.8.8', '172.32.0.1', 'example.com']) expect(office(h)).toBe(false)
  })
})

describe('hard blocks', () => {
  const blocked = (url: string) => hardBlock(new URL(url), TEAM)
  test('the team\'s own addresses and their subdomains', () => {
    expect(blocked('https://acme.trina.app/chat')).toBe(BLOCK.team('acme.trina.app'))
    expect(blocked('https://api.acme.trina.app/')).toContain("team's own address")
    expect(blocked('http://acme-office.local:8080/')).toContain("team's own address")
    expect(blocked('https://trina.app/')).toBeNull()
  })
  test('this computer', () => {
    for (const u of ['http://localhost:3000/', 'http://app.localhost/', 'http://127.0.0.1/', 'http://127.9.9.9/', 'http://[::1]/', 'http://0.0.0.0/']) expect(blocked(u)).toContain("user's computer")
  })
  test('non-web schemes', () => {
    for (const u of ['chrome://settings', 'chrome-extension://abc/popup.html', 'file:///etc/passwd', 'data:text/html,hi', 'javascript:alert(1)', 'view-source:https://example.com', 'ftp://example.com/']) expect(blocked(u)).toBe(BLOCK.scheme)
  })
  test('extension stores', () => {
    for (const u of ['https://chromewebstore.google.com/detail/x', 'https://chrome.google.com/webstore/category', 'https://microsoftedge.microsoft.com/addons/x']) expect(blocked(u)).toBe(BLOCK.store)
    expect(blocked('https://chrome.google.com/other')).toBeNull()
  })
  // like Claude (docs/decisions/20261130-browser-like-claude.md): sign-in, account, settings and consent pages are
  // ordinary sites under the site rules; only history search leaves them out (accountPage)
  test('account-security and password pages are ordinary sites (history search leaves them out)', () => {
    for (const u of [
      'https://accounts.google.com/signin', 'https://myaccount.google.com/', 'https://passwords.google.com/', 'https://login.microsoftonline.com/x',
      'https://login.live.com/', 'https://account.live.com/', 'https://account.microsoft.com/', 'https://mysignins.microsoft.com/', 'https://appleid.apple.com/',
      'https://account.apple.com/', 'https://iforgot.apple.com/', 'https://github.com/settings/tokens', 'https://github.com/settings', 'https://github.com/login/oauth/authorize',
      'https://github.com/sessions/two-factor', 'https://nid.naver.com/nidlogin.login', 'https://accounts.kakao.com/login', 'https://my.1password.com/', 'https://vault.bitwarden.com/',
      'https://lastpass.com/', 'https://www.dashlane.com/', 'https://keepersecurity.com/vault',
    ]) expect({ u, b: blocked(u), account: accountPage(new URL(u)) }).toEqual({ u, b: null, account: true })
    for (const u of ['https://github.com/trina-app/trina-ax', 'https://www.google.com/search?q=x', 'https://naver.com/']) expect({ u, b: blocked(u), account: accountPage(new URL(u)) }).toEqual({ u, b: null, account: false })
    expect(checkUrl('https://accounts.google.com/signin', { anySite: true }, TEAM)).toEqual({ kind: 'ok', host: 'accounts.google.com' })
    expect(checkUrl('https://github.com/settings/tokens', {}, TEAM)).toEqual({ kind: 'need', host: 'github.com' })
  })
  test('repository and organization settings, app installs, OAuth consent screens: ordinary sites too', () => {
    for (const u of [
      'https://github.com/trina-app/trina-ax/settings', 'https://github.com/trina-app/trina-ax/settings/keys', 'https://github.com/organizations/trina-app/settings/members',
      'https://github.com/apps/some-app/installations/new', 'https://github.com/settings/connections/applications/x', 'https://github.com/login/device',
      'https://id.atlassian.com/login', 'https://auth.atlassian.com/authorize?x=1', 'https://slack.com/oauth/v2/authorize', 'https://acme.slack.com/oauth/x',
      'https://login.salesforce.com/', 'https://acme.okta.com/oauth2/default/v1/authorize', 'https://acme.okta.com/oauth2/v1/authorize', 'https://acme.auth0.com/authorize?client_id=x',
      'https://appleid.apple.com/auth/authorize', 'https://discord.com/oauth2/authorize', 'https://www.facebook.com/dialog/oauth?x', 'https://www.facebook.com/v19.0/dialog/oauth',
      'https://twitter.com/i/oauth2/authorize', 'https://x.com/i/oauth2/authorize', 'https://kauth.kakao.com/oauth/authorize',
    ]) expect({ u, b: blocked(u), account: accountPage(new URL(u)) }).toEqual({ u, b: null, account: true })
    for (const u of ['https://github.com/trina-app/trina-ax/issues', 'https://acme.slack.com/messages', 'https://www.facebook.com/somepage', 'https://x.com/home', 'https://discord.com/channels/1']) expect(blocked(u)).toBeNull()
  })
})

describe('checkUrl', () => {
  test('blank tab, blocked, allowed, needs a site', () => {
    expect(checkUrl('about:blank', {}, TEAM)).toEqual({ kind: 'blank' })
    expect(checkUrl('https://acme.trina.app/', { sites: ['trina.app'], anySite: true }, TEAM).kind).toBe('blocked')
    expect(checkUrl('https://www.example.com/a', { sites: ['example.com'] }, TEAM)).toEqual({ kind: 'ok', host: 'example.com' })
    expect(checkUrl('https://shop.example.com:8443/', {}, TEAM)).toEqual({ kind: 'need', host: 'shop.example.com:8443' })
    expect(checkUrl('http://192.168.0.5/', { sites: ['192.168.0.5'] }, TEAM)).toEqual({ kind: 'need', host: '192.168.0.5', office: true })
    expect(checkUrl('not a url', {}, TEAM).kind).toBe('blocked')
  })
  test('no value from the server lifts a hard block', () => {
    const rules = { sites: ['google.com', 'localhost', 'acme.trina.app'], office: ['localhost', 'acme.trina.app'], anySite: true }
    for (const u of ['http://localhost/', 'https://acme.trina.app/', 'https://chromewebstore.google.com/detail/x']) expect(checkUrl(u, rules, TEAM).kind).toBe('blocked')
  })
})

describe('guard', () => {
  const page = { scripted: false, rules: { sites: ['example.com'] }, host: 'example.com' }
  test('requests to the team and this computer always fail', () => {
    expect(requestVerdict('https://acme.trina.app/api/me', page, TEAM)).toBe('fail')
    expect(requestVerdict('wss://acme.trina.app/api/ws', page, TEAM)).toBe('fail')
    expect(requestVerdict('http://127.0.0.1:8080/', page, TEAM)).toBe('fail')
    expect(requestVerdict('https://cdn.other.com/a.js', page, TEAM)).toBe('go')
    expect(requestVerdict('data:text/plain,x', page, TEAM)).toBe('go')
  })
  test('a scripted document reaches only its own site and the allowed ones', () => {
    const s = { ...page, scripted: true }
    expect(requestVerdict('https://static.example.com/x', s, TEAM)).toBe('go')
    expect(requestVerdict('https://attacker.test/?d=secret', s, TEAM)).toBe('fail')
    expect(requestVerdict('https://shop.example.com/', s, TEAM)).toBe('go')
  })
  test('team patterns cover subdomains and ports', () => {
    expect(teamPatterns(['acme.trina.app']).map((p) => p.urlPattern)).toEqual(['*://acme.trina.app/*', '*://acme.trina.app:*', '*://*.acme.trina.app/*', '*://*.acme.trina.app:*'])
    expect(teamPatterns(['bad*host'])).toEqual([])
  })
  test('a public name served from this computer or the office network is stopped', () => {
    expect(documentSourceVerdict('example.com', '127.0.0.1', {})).toBe('loopback')
    expect(documentSourceVerdict('example.com', '192.168.1.2', {})).toBe('office')
    expect(documentSourceVerdict('example.com', '192.168.1.2', { office: ['example.com'] })).toBeNull()
    expect(documentSourceVerdict('nas.local', '192.168.1.2', {})).toBeNull()
    expect(documentSourceVerdict('example.com', '93.184.216.34', {})).toBeNull()
  })
})


describe('public shop exception to the service domain', () => {
  const hosts = ['trina.app']
  const page = { scripted: true, rules: { sites: ['shop.trina.app'] }, host: 'shop.trina.app' }
  const open = ['https://shop.trina.app/', 'https://shop.trina.app/products/item', 'https://SHOP.TRINA.APP/', 'https://shop.trina.app./']
  const blocked = ['trina.app', 'www.trina.app', 'acme.trina.app', 'account.trina.app', 'cp.trina.app', 'relay.trina.app', 'status.trina.app', 'www.shop.trina.app', 'a.shop.trina.app', 'xshop.trina.app', 'shop.acme.trina.app']

  test('the exact shop still needs permission, then opens and appears in history', () => {
    for (const raw of open) {
      expect(hardBlock(new URL(raw), hosts)).toBeNull()
      expect(checkUrl(raw, {}, hosts)).toEqual({ kind: 'need', host: 'shop.trina.app' })
      expect(checkUrl(raw, page.rules, hosts)).toEqual({ kind: 'ok', host: 'shop.trina.app' })
      expect(requestVerdict(raw, page, hosts)).toBe('go')
      expect(shownUrl(raw, hosts)).toBe(new URL(raw).toString())
    }
  })

  test('every other service host stays blocked, including www and shop subdomains', () => {
    for (const host of blocked) {
      const raw = `https://${host}/`
      expect(hardBlock(new URL(raw), hosts)).toBe(BLOCK.team(host))
      expect(checkUrl(raw, { anySite: true, sites: [host] }, hosts).kind).toBe('blocked')
      expect(requestVerdict(raw, page, hosts)).toBe('fail')
      expect(shownUrl(raw, hosts)).toBeNull()
      expect(isChromeTeamHostException(host, 'trina.app')).toBe(false)
    }
  })

  test('the exact shop exception covers HTTP and ports, while other service hosts stay blocked', () => {
    for (const raw of ['http://shop.trina.app/', 'https://shop.trina.app:8443/', 'http://shop.trina.app:8080/']) {
      const host = new URL(raw).host
      expect(hardBlock(new URL(raw), hosts)).toBeNull()
      expect(checkUrl(raw, {}, hosts)).toEqual({ kind: 'need', host })
      expect(checkUrl(raw, page.rules, hosts)).toEqual({ kind: 'ok', host })
      expect(requestVerdict(raw, page, hosts)).toBe('go')
    }
    for (const raw of ['http://trina.app/', 'http://acme.trina.app:8080/', 'https://www.shop.trina.app:8443/', 'https://a.shop.trina.app:8443/']) {
      expect(hardBlock(new URL(raw), hosts)).not.toBeNull()
      expect(checkUrl(raw, { anySite: true, sites: ['trina.app'] }, hosts).kind).toBe('blocked')
      expect(requestVerdict(raw, page, hosts)).toBe('fail')
    }
  })

  test('lookalike external hosts are ordinary sites requiring permission', () => {
    for (const host of ['shop.trina.app.evil.example', 'xshop.trina.app.evil.example']) {
      const raw = `https://${host}/`
      expect(isChromeTeamHostException(host, 'trina.app')).toBe(false)
      expect(hardBlock(new URL(raw), hosts)).toBeNull()
      expect(checkUrl(raw, {}, hosts)).toEqual({ kind: 'need', host })
      expect(requestVerdict(raw, page, hosts)).toBe('fail')
    }
  })

  test('the exception belongs only to the service-domain entry', () => {
    expect(isChromeTeamHostException('SHOP.TRINA.APP.', 'trina.app')).toBe(true)
    for (const entry of ['shop.trina.app', 'www.trina.app', 'www.shop.trina.app', 'example.com']) {
      expect(isChromeTeamHostException('shop.trina.app', entry)).toBe(false)
    }
    const explicit = [...hosts, 'shop.trina.app']
    for (const raw of open) {
      expect(hardBlock(new URL(raw), explicit)).not.toBeNull()
      expect(checkUrl(raw, page.rules, explicit).kind).toBe('blocked')
      expect(requestVerdict(raw, page, explicit)).toBe('fail')
      expect(shownUrl(raw, explicit)).toBeNull()
    }
  })

  test('service-domain interception patterns stay intact', () => {
    expect(teamPatterns(hosts).map((p) => p.urlPattern)).toEqual([
      '*://trina.app/*', '*://trina.app:*', '*://*.trina.app/*', '*://*.trina.app:*',
    ])
  })
})
