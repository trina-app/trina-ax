// The Mac app's embedded provisioning profile check (scripts/release/provision-profile.ts, used by
// scripts/release/mac-app.ts checkPasskeys after `security cms -D`): a sample Developer ID profile plist passes; expired,
// another app id, team or signing certificate, or keychain groups that do not allow the Touch ID group fail. And the
// workflow step that hands the profile to the build: an official release stops without one, a fork or a test build does not.
import { describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { identitySha1s } from '../../scripts/release/mac-app'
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
const CERT = crypto.createHash('sha1').update(Buffer.from('MIIFxzCCBK+gAwIBAgIQ', 'base64')).digest('hex')
const check = (xml: string, certSha1 = [CERT]) => profileProblems(xml, { teamId: TEAM, appId: APP, group: GROUP, certSha1, now: NOW })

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

  test('made for another signing certificate, or none known: fails', () => {
    expect(check(sample(), ['0'.repeat(40), CERT])).toEqual([])
    expect(check(sample(), ['0'.repeat(40)])).toEqual([expect.stringContaining('another signing certificate')])
    expect(check(sample(), [])).toEqual([expect.stringContaining('another signing certificate')])
  })

  test('the signing identities: the Developer ID Application ones of this team only', () => {
    const out = `  1) ${'A1'.repeat(20)} "Developer ID Application: Trina Inc. (${TEAM})"
  2) ${'B2'.repeat(20)} "Apple Development: Someone (${TEAM})"
  3) ${'C3'.repeat(20)} "Developer ID Application: Other (ABCDE12345)"
     3 valid identities found
`
    expect(identitySha1s(out)).toEqual(['a1'.repeat(20)])
    expect(identitySha1s('     0 valid identities found\n')).toEqual([])
  })

  test('not a plist', () => {
    expect(check('garbage')[0]).toContain('not a readable plist')
    expect(check('<plist version="1.0"><dict><key>x</key></dict></plist>')[0]).toContain('not a readable plist')
  })
})

describe('the profile in the release workflow', () => {
  const NAME = 'MAC_DEVELOPER_ID_PROFILE_BASE64'
  const wf = (f: string) => Bun.YAML.parse(fs.readFileSync(path.join(import.meta.dir, '../../.github/workflows', f), 'utf8')) as any
  const step = wf('mac-app.yml').jobs.build.steps.find((s: any) => s.env?.PROFILE)

  /** the step's own script, with `bun` a stub that answers as --check-profile would */
  const runStep = (env: { PROFILE: string; OFFICIAL: string }, checkExit = 0) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'profile-step-'))
    try {
      fs.writeFileSync(path.join(tmp, 'bun'), `#!/bin/sh\necho "$@" > "${tmp}/bun-args"\nexit ${checkExit}\n`, { mode: 0o755 })
      fs.writeFileSync(path.join(tmp, 'env'), '')
      const p = Bun.spawnSync(['bash', '-eo', 'pipefail', '-c', step.run], { env: { PATH: `${tmp}:/usr/bin:/bin`, RUNNER_TEMP: tmp, GITHUB_ENV: path.join(tmp, 'env'), ...env }, stdout: 'pipe', stderr: 'pipe' })
      const file = path.join(tmp, 'devid.provisionprofile')
      return {
        code: p.exitCode, out: p.stdout.toString(), env: fs.readFileSync(path.join(tmp, 'env'), 'utf8').replaceAll(tmp, '$T'),
        profile: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null, checked: fs.existsSync(path.join(tmp, 'bun-args')),
      }
    } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
  }

  test('a called workflow sees only what it declares and is given: both are there', () => {
    expect(wf('mac-app.yml').on.workflow_call.secrets[NAME]).toEqual({ required: false })
    expect(wf('release.yml').jobs['build-mac-app'].secrets[NAME]).toBe(`\${{ secrets.${NAME} }}`)
    expect(step.env.PROFILE).toBe(`\${{ secrets.${NAME} }}`)
    expect(step.env.OFFICIAL).toBe("${{ startsWith(github.workflow_ref, 'trina-app/trina-ax/.github/workflows/release.yml@refs/tags/v') }}")
  })

  test('no profile: an official release stops, any other build goes on without passkeys', () => {
    const release = runStep({ PROFILE: '', OFFICIAL: 'true' })
    expect(release.code).toBe(1)
    expect(release.out).toContain(`::error::secret ${NAME} is not set`)
    const other = runStep({ PROFILE: '', OFFICIAL: 'false' })
    expect(other).toMatchObject({ code: 0, env: '', checked: false })
    expect(other.out).toContain('::warning::')
  })

  test('a profile is checked before the build gets it; a bad one stops every build', () => {
    const PROFILE = Buffer.from('the profile').toString('base64')
    expect(runStep({ PROFILE, OFFICIAL: 'true' })).toMatchObject({ code: 0, profile: 'the profile', checked: true, env: 'MAC_DEVID_PROVISIONING_PROFILE=$T/devid.provisionprofile\n' })
    for (const OFFICIAL of ['true', 'false']) expect(runStep({ PROFILE, OFFICIAL }, 1)).toMatchObject({ code: 1, checked: true, env: '' })
  })
})
