// Banking, payment and crypto sites: in the person's own Chrome no "allow all" covers them, only the person's own Allow
// for that site (docs/decisions/20261128-trina-in-chrome.md, 20261129-chrome-profile-allow-all.md). One list for the
// extension (chrome-extension/src/sites.ts) and the team server (an older extension's site_needed under "Allow all
// sites in this profile", server/src/chat/tools.ts), so both draw the line in the same place. No imports: the
// extension bundles it.

/** Registrable names; subdomains count. */
export const SENSITIVE_SITES = [
  'paypal.com', 'wise.com', 'stripe.com', 'venmo.com', 'revolut.com', 'payoneer.com', 'americanexpress.com',
  'coinbase.com', 'binance.com', 'kraken.com', 'crypto.com', 'upbit.com', 'bithumb.com', 'korbit.co.kr', 'coinone.co.kr',
  'toss.im', 'tossbank.com', 'kbstar.com', 'shinhan.com', 'wooribank.com', 'kebhana.com', 'hanabank.com', 'ibk.co.kr', 'nonghyup.com',
  'kakaobank.com', 'kakaopay.com', 'naverpay.com', 'citibank.com', 'citi.com', 'chase.com', 'bankofamerica.com', 'wellsfargo.com',
  'capitalone.com', 'usbank.com', 'schwab.com', 'fidelity.com', 'hsbc.com', 'barclays.co.uk', 'mufg.jp', 'smbc.co.jp', 'mizuhobank.co.jp',
  // payment pages under the big portals (the host and its subdomains), and more wallets and exchanges
  'pay.naver.com', 'pay.kakao.com', 'payco.com', 'pay.google.com', 'paypal.me', 'binance.us', 'bitflyer.jp', 'paypay.ne.jp',
] as const

/** A bare host name (lower case, no port, no brackets): banking, payment or crypto? An IP address never is. */
export function sensitiveName(name: string): boolean {
  const n = name.toLowerCase().replace(/^www\./, '').replace(/\.$/, '')
  if (SENSITIVE_SITES.some((s) => n === s || n.endsWith(`.${s}`))) return true
  if (n.includes(':') || /^\d+(\.\d+){3}$/.test(n)) return false
  // every label but the last (the top-level domain): mybank.com, online.kbbank.co.kr
  return n.split('.').slice(0, -1).some((l) => l.includes('bank'))
}
