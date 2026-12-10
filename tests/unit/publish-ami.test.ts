// The new-team server image on the feed (scripts/release/publish-ami.ts) and the workflows that build it
// (.github/workflows/team-image.yml, release.yml build-ami; docs/RELEASE-CI.md 10장).
import { afterAll, describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { checkManifest, POINTER, publishAmi, verifyTemplateSig } from '../../scripts/release/publish-ami'
import { dirStore } from '../../scripts/release/publish-server'

const ROOT = path.resolve(import.meta.dir, '../..')
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-ami-test-'))
afterAll(() => fs.rmSync(T, { recursive: true, force: true }))

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519')
const PUB = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32).toString('base64')
const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex')
let n = 0

/** a manifest as ami-manifest-v2.sh writes it: the file, its .sha256 and its .sig */
function manifest(o: { version?: string; template?: string; kit?: string; sign?: crypto.KeyObject; sums?: string; built?: string } = {}): string {
  const version = o.version ?? '0.5.3'
  const tv = o.template ?? `${version}-d13-20261114`
  const dir = path.join(T, `m${++n}`)
  fs.mkdirSync(dir)
  const name = `teamax-${tv}.v2.ami.json`
  const f = path.join(dir, name)
  const body = JSON.stringify({ v: 2, kind: 'ami', templateVersion: tv, architecture: 'x86_64', images: { 'ap-northeast-2': { imageId: 'ami-0123abcd', rootSnapshotId: 'snap-0123abcd' }, 'ap-southeast-1': { imageId: 'ami-0456abcd', rootSnapshotId: 'snap-0456abcd' } }, kitVersion: o.kit ?? version, builtAt: o.built ?? '2026-11-14T00:00:00Z' }) + '\n'
  fs.writeFileSync(f, body)
  fs.writeFileSync(`${f}.sha256`, o.sums ?? `${sha(body)}  ${name}\n`)
  fs.writeFileSync(`${f}.sig`, crypto.sign(null, Buffer.from(`ax-template-v1\n${tv}\n${sha(body)}`), o.sign ?? privateKey).toString('base64'))
  return f
}

describe('publish-ami: the signed v2 manifest beside its release', () => {
  test('the signature is hostd\'s: base64 Ed25519 over "ax-template-v1\\n<template>\\n<sha256>"', () => {
    const sig = crypto.sign(null, Buffer.from('ax-template-v1\n0.5.3-d13-20261114\nabc'), privateKey).toString('base64')
    expect(verifyTemplateSig('0.5.3-d13-20261114', 'abc', sig, [PUB])).toBe(true)
    expect(verifyTemplateSig('0.5.3-d13-20261115', 'abc', sig, [PUB])).toBe(false)
    expect(verifyTemplateSig('0.5.3-d13-20261114', 'abc', 'bm90IGEgc2ln', [PUB])).toBe(false)
  })

  test('uploads the manifest, .sha256, .sig, then team-image.json; a second run uploads nothing', async () => {
    const feed = path.join(T, 'feed1')
    const store = dirStore(feed, 'https://127.0.0.1:1')
    const m = manifest()
    const lines: string[] = []
    const r = await publishAmi({ version: '0.5.3', manifest: m, store, keys: [PUB], log: (l) => lines.push(l) })
    const name = 'teamax-0.5.3-d13-20261114.v2.ami.json'
    expect(r.uploaded).toEqual([`server/0.5.3/${name}`, `server/0.5.3/${name}.sha256`, `server/0.5.3/${name}.sig`, `server/0.5.3/${POINTER}`])
    expect(fs.readFileSync(path.join(feed, 'server/0.5.3', name))).toEqual(fs.readFileSync(m))
    expect(JSON.parse(fs.readFileSync(path.join(feed, 'server/0.5.3', POINTER), 'utf8'))).toEqual({ v: 1, templateVersion: '0.5.3-d13-20261114', manifest: name, sha256: sha(fs.readFileSync(m)) })
    expect((await publishAmi({ version: '0.5.3', manifest: m, store, keys: [PUB], log: () => {} })).status).toBe('there')
  })

  test('the pointer goes up last: a store that fails on the third file leaves no team-image.json', async () => {
    const feed = path.join(T, 'feed2')
    const base = dirStore(feed, 'https://127.0.0.1:1')
    let puts = 0
    const store = { ...base, put: async (k: string, f: string, t: string) => { if (++puts === 3) throw new Error('HTTP 502'); return base.put(k, f, t) } }
    await expect(publishAmi({ version: '0.5.3', manifest: manifest(), store, keys: [PUB], log: () => {} })).rejects.toThrow(/502/)
    expect(fs.existsSync(path.join(feed, 'server/0.5.3', POINTER))).toBe(false)
  })

  test('never replaces: other bytes on the feed, or a release that has another image, stop the run', async () => {
    const feed = path.join(T, 'feed3')
    const store = dirStore(feed, 'https://127.0.0.1:1')
    await publishAmi({ version: '0.5.3', manifest: manifest(), store, keys: [PUB], log: () => {} })
    // the same name, other bytes (another build of the same day)
    await expect(publishAmi({ version: '0.5.3', manifest: manifest({ built: '2026-11-14T01:00:00Z' }), store, keys: [PUB], log: () => {} })).rejects.toThrow(/names another image already/)
    await expect(publishAmi({ version: '0.5.3', manifest: manifest({ template: '0.5.3-d13-20261115' }), store, keys: [PUB], log: () => {} })).rejects.toThrow(/names another image already/)
    // the same template on the feed already without its pointer: a file with other bytes is never replaced
    fs.rmSync(path.join(feed, 'server/0.5.3', POINTER))
    await expect(publishAmi({ version: '0.5.3', manifest: manifest({ built: '2026-11-14T01:00:00Z' }), store, keys: [PUB], log: () => {} })).rejects.toThrow(/never replaced/)
  })

  test('a re-run after a partial publish: the manifest taken back from the feed is the same bytes, only the pointer goes up', async () => {
    const feed = path.join(T, 'feed4')
    const base = dirStore(feed, 'https://127.0.0.1:1')
    const m = manifest()
    const name = path.basename(m)
    // the first attempt stops before team-image.json
    let puts = 0
    const failing = { ...base, put: async (k: string, f: string, t: string) => { if (++puts === 4) throw new Error('HTTP 502'); return base.put(k, f, t) } }
    await expect(publishAmi({ version: '0.5.3', manifest: m, store: failing, keys: [PUB], log: () => {} })).rejects.toThrow(/502/)
    // the workflow downloads the three files from the feed (step "The manifest on the feed already?") and publishes them
    const again = path.join(T, 'rerun')
    fs.mkdirSync(again)
    for (const x of ['', '.sha256', '.sig']) fs.copyFileSync(path.join(feed, 'server/0.5.3', name + x), path.join(again, name + x))
    const r = await publishAmi({ version: '0.5.3', manifest: path.join(again, name), store: base, keys: [PUB], log: () => {} })
    expect(r.uploaded).toEqual([`server/0.5.3/${POINTER}`])
  })

  test('refused before anything goes up: wrong key, wrong sums, another release\'s template or kit, not a v2 name', () => {
    expect(() => checkManifest('0.5.3', manifest({ sign: crypto.generateKeyPairSync('ed25519').privateKey }), [PUB])).toThrow(/not a signature/)
    expect(() => checkManifest('0.5.3', manifest(), [])).toThrow(/not a signature/)
    expect(() => checkManifest('0.5.3', manifest({ sums: `${'0'.repeat(64)}  x\n` }), [PUB])).toThrow(/\.sha256/)
    expect(() => checkManifest('0.5.3', manifest({ version: '0.5.2' }), [PUB])).toThrow(/not one of release 0\.5\.3/)
    expect(() => checkManifest('0.5.3', manifest({ kit: '0.5.2' }), [PUB])).toThrow(/kit 0\.5\.2/)
    const v1 = path.join(T, 'teamax-0.5.3-d13-20261114.ami.json')
    fs.writeFileSync(v1, '{}')
    expect(() => checkManifest('0.5.3', v1, [PUB])).toThrow(/not a v2 AMI manifest name/)
    expect(checkManifest('0.5.3', manifest(), [PUB]).templateVersion).toBe('0.5.3-d13-20261114')
  })
})

describe('the workflows', () => {
  type Step = { name?: string; if?: string; run?: string; uses?: string; env?: Record<string, string>; with?: Record<string, unknown> }
  type Job = { if?: string; needs?: string[]; environment?: string; permissions?: Record<string, string>; 'continue-on-error'?: boolean; steps: Step[] }
  const rel = Bun.YAML.parse(fs.readFileSync(path.join(ROOT, '.github/workflows/release.yml'), 'utf8')) as { concurrency: { group: string }; jobs: Record<string, Job> }
  const img = Bun.YAML.parse(fs.readFileSync(path.join(ROOT, '.github/workflows/team-image.yml'), 'utf8')) as { on: Record<string, unknown>; concurrency: { group: string }; jobs: Record<string, Job> }

  test('release.yml only starts the image: stable, after the feed, never failing the release, a notice without AWS', () => {
    const j = rel.jobs['build-ami']!
    expect(j.needs).toEqual(['prepare', 'publish', 'github-release'])
    for (const c of ["needs.publish.result == 'success'", "needs.github-release.result == 'success'", "needs.prepare.outputs.channel == 'stable'", "needs.prepare.outputs.feed == 'true'", '!inputs.office_only']) expect(j.if).toContain(c)
    expect(j['continue-on-error']).toBe(true)
    expect(j.permissions).toEqual({ actions: 'write' })
    const run = j.steps.map((s) => s.run ?? '').join('\n')
    expect(run).toContain('if [ -z "$AWS_ROLE_ARN" ]; then echo "::notice::')
    expect(run).toContain('gh workflow run team-image.yml --repo "$GITHUB_REPOSITORY" --ref "$TAG" -f tag="$TAG"')
    // no secret and no AWS in the release run
    expect(JSON.stringify(j)).not.toMatch(/secrets\.|configure-aws-credentials/)
  })

  test('team-image.yml: its own concurrency group, environment release, OIDC by a pinned action, the key only while signing', () => {
    expect(Object.keys(img.on)).toEqual(['workflow_dispatch'])
    expect(img.concurrency.group).not.toBe(rel.concurrency.group)
    const j = img.jobs['build-ami']!
    expect(j.environment).toBe('release')
    expect(j.permissions).toEqual({ contents: 'read', 'id-token': 'write' })
    const aws = j.steps.find((s) => s.uses?.startsWith('aws-actions/configure-aws-credentials@'))!
    expect(aws.uses).toMatch(/@[0-9a-f]{40}$/)
    expect(fs.readFileSync(path.join(ROOT, '.github/workflows/team-image.yml'), 'utf8')).toMatch(/configure-aws-credentials@[0-9a-f]{40} # v\d+\.\d+\.\d+/)
    expect(aws.with).toMatchObject({ 'role-to-assume': '${{ vars.AWS_ROLE_ARN }}', 'aws-region': '${{ env.AMI_REGION }}' })
    for (const s of j.steps) if (s.uses) expect(s.uses, s.uses).toMatch(/@[0-9a-f]{40}$/)
    // the release key: only the short signing step has it (600, removed), not the copy; an always() step removes it again
    const withKey = j.steps.filter((s) => JSON.stringify(s).includes('secrets.RELEASE_SIGNING_KEY }}'))
    expect(withKey.map((s) => s.name)).toEqual(['Sign the manifest'])
    expect(withKey[0]!.run).toContain('umask 077')
    expect(withKey[0]!.run).toContain('trap \'rm -f "$key"\' EXIT')
    expect(withKey[0]!.run).not.toContain('build-ami.sh')
    expect(j.steps.find((s) => s.name?.startsWith('Copy to'))!.run).not.toContain('--sign-key')
    // the commit checked against the tag, not the tag resolved again
    expect(j.steps.find((s) => s.uses?.startsWith('actions/checkout@'))!.with).toMatchObject({ ref: '${{ github.sha }}' })
    expect(j.steps[0]!.run).toContain('if [ "$got" != "$GITHUB_SHA" ]')
    // an interrupted build is cleaned up from its state file
    const clean = j.steps.find((s) => s.name === 'Remove what an interrupted build left behind')!
    expect(clean.if).toContain('cancelled() || failure()')
    expect(clean.run).toContain('build-ami.sh --cleanup "$s"')
    expect(j.steps.find((s) => s.name === 'Remove the release key')).toMatchObject({ if: 'always()', run: 'rm -f "$RUNNER_TEMP/release-key.pem"' })
    // without settings: a notice and no failure
    expect(j.steps[0]!.run).toContain('::notice::no team image')
    // the inputs reach the shell only through env
    for (const s of j.steps) expect(s.run ?? '', s.name).not.toMatch(/\$\{\{\s*inputs\./)
    const run = j.steps.map((s) => s.run ?? '').join('\n')
    expect(run).toContain('--tag ax:built-by=release-ci')
    expect(run).toContain('--manifest-v2 --yes')
    expect(run).toContain('scripts/image/ami-prune.sh --account "$ACCOUNT" --keep "$AMI_KEEP" --protect-template "$TEMPLATE" --min-age-days "$AMI_MIN_AGE_DAYS"')
  })

  test('the IAM policy docs are JSON and scope deletes to the CI\'s tag', () => {
    const p = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/runbooks/team-image-iam-policy.json'), 'utf8')) as { Statement: { Sid: string; Effect: string; Action: string | string[]; Condition?: Record<string, Record<string, unknown>> }[] }
    const trust = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/runbooks/team-image-trust-policy.json'), 'utf8')) as { Statement: { Condition: Record<string, Record<string, string | string[]>> }[] }
    expect(trust.Statement[0]!.Condition.StringLike['token.actions.githubusercontent.com:sub']).toEqual(['repo:trina-app/trina-ax', 'repo:trina-app@349611973/trina-ax@1436599521'].map((r) => `${r}:environment:release:job_workflow_ref:trina-app/trina-ax/.github/workflows/team-image.yml@refs/tags/v*`))
    const acts = (s: { Action: string | string[] }) => ([] as string[]).concat(s.Action)
    // a snapshot or image of anyone but Debian never feeds a volume or an instance
    for (const s of p.Statement.filter((s) => s.Effect === 'Allow' && /snapshot\/\*|image\/\*/.test(JSON.stringify((s as { Resource?: unknown }).Resource)))) {
      if (acts(s).some((a) => a === 'ec2:CreateVolume' || a === 'ec2:RunInstances')) expect(s.Condition, s.Sid).toBeDefined()
    }
    for (const s of p.Statement.filter((s) => s.Effect === 'Allow')) {
      expect(acts(s).some((a) => a.startsWith('iam:')), s.Sid).toBe(false)
      if (acts(s).some((a) => /^ec2:(Deregister|Delete|Terminate)/.test(a))) expect(s.Condition, s.Sid).toBeDefined()
    }
  })

  test('team-image.yml lightsail: Seoul build, then a copy per LIGHTSAIL_COPY_TO region; each manifest signed and published', () => {
    const j = img.jobs['lightsail']! as Job & { env: Record<string, string>; 'timeout-minutes': number }
    expect(j.env.LIGHTSAIL_REGION).toBe('ap-northeast-2')
    expect(j.env.LIGHTSAIL_COPY_TO.split(' ')).toEqual(['ap-southeast-1', 'us-east-1'])
    expect(j['timeout-minutes']).toBeLessThanOrEqual(360)
    const step = (n: string) => j.steps.find((s) => s.name?.startsWith(n))!
    // the run ends only when every region's manifest is on the feed; with the Seoul one there, no Seoul build
    const feed = step('The template version and the Lightsail images')
    expect(feed.run).toContain('teamax-$tv.$r.lightsail.json')
    expect(feed.run).toContain('echo "seoul=$seoul"; echo "copy=${copy[*]}"')
    for (const n of ["The release's signed linux-amd64 kit", 'mycel-enroll and mycel-link', 'Build the Lightsail image']) expect(step(n).if, n).toBe("steps.feed.outputs.seoul == 'true'")
    // the copies: a fresh AWS session, one script call per region, never the key
    const sessions = j.steps.filter((s) => s.uses?.startsWith('aws-actions/configure-aws-credentials@'))
    expect(sessions.length).toBe(2)
    for (const s of j.steps) if (s.uses) expect(s.uses, s.uses).toMatch(/@[0-9a-f]{40}$/)
    const copy = step('Copy the Lightsail image')
    expect(copy.if).toBe("steps.feed.outputs.copy != ''")
    expect(copy.run).toContain('scripts/image/build-lightsail.sh --copy-to "$r"')
    expect(copy.run).not.toContain('--sign-key')
    expect(JSON.stringify(copy)).not.toContain('RELEASE_SIGNING_KEY')
    // the key: only in the short signing step, which signs each manifest on its own sha256
    const withKey = j.steps.filter((s) => JSON.stringify(s).includes('secrets.RELEASE_SIGNING_KEY }}'))
    expect(withKey.map((s) => s.name)).toEqual(['Sign the manifests'])
    expect(withKey[0]!.run).toContain('umask 077')
    expect(withKey[0]!.run).toContain('trap \'rm -f "$key"\' EXIT')
    expect(withKey[0]!.run).toContain('dist/image/teamax-$TEMPLATE.$r.lightsail.json')
    expect(step('Publish the manifests').run).toContain('lightsail-feed.ts publish --version "$VERSION" --manifest "$m"')
    // prune per region, the copies too
    expect(step('Remove old Lightsail images').run).toContain('for r in $LIGHTSAIL_REGION $LIGHTSAIL_COPY_TO; do')
    expect(step('Fail when a copy failed').if).toBe("steps.copy.outputs.failed != ''")
    for (const s of j.steps) expect(s.run ?? '', s.name).not.toMatch(/\$\{\{\s*(inputs|steps)\./)
  })

  test('the Lightsail IAM policy: three regions, builds only in Seoul, copies only into the other two', () => {
    type St = { Sid: string; Effect: string; Action: string | string[]; Resource: string | string[]; Condition?: Record<string, Record<string, string | string[]>> }
    const p = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/runbooks/team-image-lightsail-iam-policy.json'), 'utf8')) as { Statement: St[] }
    const by = Object.fromEntries(p.Statement.map((s) => [s.Sid, s]))
    const acts = (s: St) => ([] as string[]).concat(s.Action)
    expect(by.LightsailOnlyTheseRegions!.Condition!.StringNotEquals!['aws:RequestedRegion']).toEqual(['ap-northeast-2', 'ap-southeast-1', 'us-east-1'])
    expect(by.LightsailBuildOnlyInSeoul).toMatchObject({ Effect: 'Deny', Condition: { StringNotEquals: { 'aws:RequestedRegion': 'ap-northeast-2' } } })
    expect(acts(by.LightsailBuildOnlyInSeoul!)).toEqual(expect.arrayContaining(['lightsail:CreateInstances', 'lightsail:CreateInstanceSnapshot', 'lightsail:DeleteInstance']))
    // CopySnapshot has no resource type and no tag keys: the target region is its only scope
    const copy = p.Statement.filter((s) => acts(s).includes('lightsail:CopySnapshot'))
    expect(copy.map((s) => [s.Sid, s.Effect])).toEqual([['LightsailImageCopy', 'Allow']])
    expect(copy[0]!.Condition).toEqual({ StringEquals: { 'aws:RequestedRegion': ['ap-southeast-1', 'us-east-1'] } })
    // the copy gets its tags after: only the four CI keys, only ax:managed=image + ax:built-by=release-ci, in the three regions
    const tag = by.LightsailImageTagOnCreate!
    expect(tag.Resource).toEqual(['ap-northeast-2', 'ap-southeast-1', 'us-east-1'].map((r) => `arn:aws:lightsail:${r}:<ACCOUNT_ID>:InstanceSnapshot/*`))
    expect(tag.Condition!.StringEquals).toEqual({ 'aws:RequestTag/ax:managed': 'image', 'aws:RequestTag/ax:built-by': 'release-ci' })
    expect(tag.Condition!['ForAllValues:StringEquals']!['aws:TagKeys']).toEqual(['ax:managed', 'ax:template', 'ax:built-by', 'ax:blueprint-version'])
    // prune: only the CI's images, in any of the three regions
    expect(by.LightsailPruneOnlyCiImages!.Condition!.StringEquals).toEqual({ 'aws:ResourceTag/ax:managed': 'image', 'aws:ResourceTag/ax:built-by': 'release-ci' })
    // every Deny applies in every region (no region in its resource)
    for (const s of p.Statement.filter((s) => s.Effect === 'Deny')) expect(JSON.stringify(s.Resource), s.Sid).not.toMatch(/arn:aws:lightsail:[a-z]/)
  })
})
