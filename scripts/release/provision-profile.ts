// The Developer ID provisioning profile embedded in the Mac app for Touch ID passkeys (desktop/src/common/passkeys.ts,
// docs/RELEASE-CI.md "Mac app"). scripts/release/mac-app.ts decodes Contents/embedded.provisionprofile with
// `security cms -D -i` and hands the XML plist here. Pure, so the rules are unit-tested with a sample plist
// (tests/unit/release-provision-profile.test.ts).
import crypto from 'node:crypto'

export type Plist = string | number | boolean | Date | Plist[] | { [k: string]: Plist }

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

/** A small XML plist reader: dict, array, string, date, integer, real, true, false, data (kept as its base64 text). */
export function parsePlist(xml: string): Plist {
  const tokens = xml.replace(/<\?xml[^>]*\?>|<!DOCTYPE[^>]*>|<!--[\s\S]*?-->/g, '').match(/<[^>]+>|[^<]+/g) ?? []
  let i = 0
  const skipSpace = () => { while (i < tokens.length && !tokens[i]!.startsWith('<') && !tokens[i]!.trim()) i++ }
  const text = (close: string): string => {
    let out = ''
    while (i < tokens.length && tokens[i] !== close) out += tokens[i++]
    if (tokens[i++] !== close) throw new Error(`plist: no ${close}`)
    return decode(out)
  }
  const value = (): Plist => {
    skipSpace()
    const t = tokens[i++]
    if (!t) throw new Error('plist: ends early')
    if (t === '<dict/>') return {}
    if (t === '<array/>') return []
    if (t === '<string/>') return ''
    if (t === '<true/>') return true
    if (t === '<false/>') return false
    if (t === '<string>') return text('</string>')
    if (t === '<data>') return text('</data>').replace(/\s+/g, '')
    if (t === '<date>') return new Date(text('</date>').trim())
    if (t === '<integer>' || t === '<real>') return Number(text(t === '<integer>' ? '</integer>' : '</real>').trim())
    if (t === '<array>') {
      const out: Plist[] = []
      for (;;) { skipSpace(); if (tokens[i] === '</array>') { i++; return out } out.push(value()) }
    }
    if (t === '<dict>') {
      const out: Record<string, Plist> = {}
      for (;;) {
        skipSpace()
        if (tokens[i] === '</dict>') { i++; return out }
        if (tokens[i++] !== '<key>') throw new Error('plist: a dict entry without <key>')
        const k = text('</key>')
        out[k] = value()
      }
    }
    throw new Error(`plist: unexpected ${t.slice(0, 40)}`)
  }
  skipSpace()
  if (/^<plist\b/.test(tokens[i] ?? '')) i++
  return value()
}

/** "YWW96288YY.*" allows "YWW96288YY.com.x.webauthn"; an exact entry allows itself */
const allows = (pattern: string, value: string) =>
  pattern === value || (pattern.endsWith('*') && value.startsWith(pattern.slice(0, -1)))

/**
 * What is wrong with the profile for this app (empty: fine): expired (or no ExpirationDate), another team, an
 * application-identifier other than `<team>.<appId>`, keychain-access-groups that do not allow `group`, or not made for
 * the certificate that signs the app (`certSha1`: one of these must be in its DeveloperCertificates; macOS refuses to
 * start the app otherwise).
 */
export function profileProblems(xml: string, o: { teamId: string; appId: string; group: string; certSha1: string[]; now: Date }): string[] {
  // `security cms -D` may write a warning line next to the plist (mac-app.ts reads stdout and stderr together)
  const start = xml.indexOf('<plist'), end = xml.lastIndexOf('</plist>')
  if (start < 0 || end < start) return ['the profile is not a readable plist (no <plist>)']
  let p: Plist
  try { p = parsePlist(xml.slice(start, end + '</plist>'.length)) } catch (e) { return [`the profile is not a readable plist (${(e as Error).message})`] }
  if (!p || typeof p !== 'object' || Array.isArray(p) || p instanceof Date) return ['the profile is not a dict']
  const out: string[] = []
  const exp = p.ExpirationDate
  if (!(exp instanceof Date) || Number.isNaN(exp.getTime())) out.push('the profile has no ExpirationDate')
  else if (exp.getTime() <= o.now.getTime()) out.push(`the profile expired on ${exp.toISOString()}`)
  const teams = Array.isArray(p.TeamIdentifier) ? p.TeamIdentifier : []
  if (!teams.includes(o.teamId)) out.push(`the profile is not for team ${o.teamId}`)
  const ent = p.Entitlements && typeof p.Entitlements === 'object' && !Array.isArray(p.Entitlements) && !(p.Entitlements instanceof Date) ? p.Entitlements : {}
  const appIdent = ent['com.apple.application-identifier'] ?? ent['application-identifier']
  if (appIdent !== `${o.teamId}.${o.appId}`) out.push(`the profile's application-identifier is ${String(appIdent)}, not ${o.teamId}.${o.appId}`)
  const groups = Array.isArray(ent['keychain-access-groups']) ? ent['keychain-access-groups'].filter((g): g is string => typeof g === 'string') : []
  if (!groups.some((g) => allows(g, o.group))) out.push(`the profile's keychain-access-groups (${groups.join(', ') || 'none'}) do not allow ${o.group}`)
  const certs = (Array.isArray(p.DeveloperCertificates) ? p.DeveloperCertificates : []).filter((c): c is string => typeof c === 'string')
    .map((c) => crypto.createHash('sha1').update(Buffer.from(c, 'base64')).digest('hex'))
  if (!certs.some((c) => o.certSha1.includes(c))) out.push(`the profile is for another signing certificate (it lists ${certs.join(', ') || 'none'}; the app's is ${o.certSha1.join(', ') || 'not found'})`)
  return out
}
