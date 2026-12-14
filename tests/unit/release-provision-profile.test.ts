// The Mac app's embedded provisioning profile check (scripts/release/provision-profile.ts, used by
// scripts/release/mac-app.ts checkPasskeys after `security cms -D`): a sample Developer ID profile plist passes; expired,
// another app id or team, or keychain groups that do not allow the Touch ID group fail.
import { describe, expect, test } from 'bun:test'
import { parsePlist, profileProblems } from '../../scripts/release/provision-profile'

const TEAM = 'YWW96288YY'
const APP = 'com.treesoop.mycel'
const GROUP = `${TEAM}.${APP}.webauthn`
const NOW = new Date('2026-12-14T00:00:00Z')

const sample = (o: { exp?: string; appId?: string; team?: string; groups?: string[] } = {}) => `security: SecPolicySetValue: One or more parameters passed to a function were not valid.
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>AppIDName</key>
	<string>Trina AX &amp; friends</string>
	<key>CreationDate</key>
	<date>2026-12-14T00:00:00Z</date>
	<key>DeveloperCertificates</key>
	<array>
		<data>
		MIIFxzCCBK+gAwIBAgIQ
		</data>
	</array>
	<key>Entitlements</key>
	<dict>
		<key>com.apple.application-identifier</key>
		<string>${o.appId ?? `${TEAM}.${APP}`}</string>
		<key>keychain-access-groups</key>
		<array>
${(o.groups ?? [`${TEAM}.*`]).map((g) => `			<string>${g}</string>`).join('\n')}
		</array>
		<key>com.apple.developer.team-identifier</key>
		<string>${o.team ?? TEAM}</string>
	</dict>
	<key>ExpirationDate</key>
	<date>${o.exp ?? '2044-12-09T00:00:00Z'}</date>
	<key>IsXcodeManaged</key>
	<false/>
	<key>Platform</key>
	<array>
		<string>OSX</string>
	</array>
	<key>TeamIdentifier</key>
	<array>
		<string>${o.team ?? TEAM}</string>
	</array>
	<key>TimeToLive</key>
	<integer>6570</integer>
	<key>Version</key>
	<integer>1</integer>
</dict>
</plist>
`
const check = (xml: string) => profileProblems(xml, { teamId: TEAM, appId: APP, group: GROUP, now: NOW })

describe('the embedded provisioning profile', () => {
  test('reads a plist: dict, array, string with entities, date, integer, false, data', () => {
    const p = parsePlist(sample().slice(sample().indexOf('<plist'))) as Record<string, any>
    expect(p.AppIDName).toBe('Trina AX & friends')
    expect(p.ExpirationDate).toEqual(new Date('2044-12-09T00:00:00Z'))
    expect(p.TimeToLive).toBe(6570)
    expect(p.IsXcodeManaged).toBe(false)
    expect(p.DeveloperCertificates).toEqual(['MIIFxzCCBK+gAwIBAgIQ'])
    expect(p.Entitlements['keychain-access-groups']).toEqual([`${TEAM}.*`])
  })

  test('a Developer ID profile of this app with the team wildcard group passes (a warning line before it too)', () => {
    expect(check(sample())).toEqual([])
    expect(check(sample({ groups: [GROUP] }))).toEqual([])
  })

  test('expired, another app id, another team, or groups that do not allow the Touch ID group fail', () => {
    expect(check(sample({ exp: '2026-12-13T23:59:59Z' }))[0]).toContain('expired')
    expect(check(sample({ appId: `${TEAM}.app.trina.ax` }))[0]).toContain('application-identifier')
    expect(check(sample({ appId: `${TEAM}.*` }))[0]).toContain('application-identifier')
    expect(check(sample({ team: 'ABCDE12345' })).join(' ')).toContain('not for team')
    expect(check(sample({ groups: [`${TEAM}.com.other.*`] }))[0]).toContain('keychain-access-groups')
    expect(check(sample({ groups: [] }))[0]).toContain('keychain-access-groups')
    expect(check(sample({ groups: ['ABCDE12345.*'] }))[0]).toContain('keychain-access-groups')
  })

  test('not a plist', () => {
    expect(check('garbage')[0]).toContain('not a readable plist')
    expect(check('<plist version="1.0"><dict><key>x</key></dict></plist>')[0]).toContain('not a readable plist')
  })
})
