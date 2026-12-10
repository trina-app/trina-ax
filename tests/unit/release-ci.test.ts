// The release workflow's rules (scripts/release/release-ci.ts, sign.ts; .github/workflows/release.yml,
// docs/RELEASE-CI.md): which tag releases what, the signing key must be this product's, SHA256SUMS and its signature,
// and the feed's Worker (scripts/release/worker.js) serving the Linux servers' server/ paths.
import { afterAll, describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RELEASE_CHANNEL } from '../../shared/src/release-channel'
import { VERSION_RE } from '../../server/src/office/release'
import { verifySignature } from '../../server/src/system/update'
import { main, packageVersion, parseReleaseTag, RELEASE_VERSION_RE, rolloutOf, sha256sums, verifySums, writeSums } from '../../scripts/release/release-ci'
import { checkSigningKey, keyIdOfRaw, publicKeyOfPem, readKeyFile, signDetached, verifyDetached } from '../../scripts/release/sign'
import { workerCode } from '../../scripts/release/worker-code'

const ROOT = path.resolve(import.meta.dir, '../..')
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'release-ci-'))
afterAll(() => fs.rmSync(T, { recursive: true, force: true }))

const newPem = () => crypto.generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()

describe('release tag', () => {
  test('v<version> of server/package.json; a "-" makes it beta', () => {
    expect(parseReleaseTag('v0.3.0', '0.3.0')).toEqual({ tag: 'v0.3.0', version: '0.3.0', channel: 'stable', prerelease: false })
    expect(parseReleaseTag('refs/tags/v0.3.0-beta.1', '0.3.0-beta.1')).toEqual({ tag: 'v0.3.0-beta.1', version: '0.3.0-beta.1', channel: 'beta', prerelease: true })
    expect(parseReleaseTag('v1.0.0-rc.2', '1.0.0-rc.2').channel).toBe('beta')
  })

  test('anything else is refused before anything is built', () => {
    expect(() => parseReleaseTag('v0.3.1', '0.3.0')).toThrow(/not the version in server\/package.json \(0\.3\.0\)/)
    expect(() => parseReleaseTag('v0.3.0-beta.1', '0.3.0')).toThrow(/not the version/)
    for (const bad of ['0.3.0', 'release-0.3.0', 'v0.3', 'v0.3.0.1', 'v1.2.3+build.5', 'v0.3.0-', 'v0.3.0-a..b', 'v0.3.0/../x', 'v 0.3.0', 'vv0.3.0', 'v0.3.0-beta.1.2.3.4']) {
      expect(() => parseReleaseTag(bad, bad.replace(/^v/, '')), bad).toThrow()
    }
  })

  test('a release version is exactly what the office feed accepts as a folder name', () => {
    expect(RELEASE_VERSION_RE.source).toBe(VERSION_RE.source)
  })

  test('the CLI prints the lines the workflow appends to $GITHUB_OUTPUT', async () => {
    const out: string[] = []
    const v = packageVersion()
    await main(['tag', `v${v}`], (s) => out.push(s))
    expect(out.join('')).toBe(`tag=v${v}\nversion=${v}\nchannel=${v.includes('-') ? 'beta' : 'stable'}\nprerelease=${v.includes('-')}\n`)
    await expect(main(['tag', 'v99.0.0'])).rejects.toThrow(/not the version/)
  })

  test('every Go build uses the pinned Go of versions.json (a newer patch would change the root programs: needsRoot)', () => {
    const go = (JSON.parse(fs.readFileSync(path.join(ROOT, 'versions.json'), 'utf8')) as { go: string }).go
    for (const f of ['release.yml', 'ci.yml']) {
      const wf = fs.readFileSync(path.join(ROOT, '.github/workflows', f), 'utf8')
      expect({ f, pin: /^ {2}GO_VERSION: (\S+)$/m.exec(wf)?.[1], toolchain: /^ {2}GOTOOLCHAIN: (\S+)$/m.exec(wf)?.[1] }).toEqual({ f, pin: go, toolchain: 'local' })
      const steps = wf.split('actions/setup-go@').slice(1).map((x) => x.split(/\n\s*- /)[0]!)
      expect(steps.length).toBeGreaterThan(0)
      for (const st of steps) expect({ f, pinned: /go-version: "?\$\{\{ env\.GO_VERSION \}\}"?/.test(st), file: st.includes('go-version-file') }).toEqual({ f, pinned: true, file: false })
    }
  })

  test('the workflow checks the same tag shape before it checks anything out', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/release.yml'), 'utf8')
    const re = /\[\[ "\$tag" =~ (\S+) \]\]/.exec(wf)?.[1]
    expect(re).toBeDefined()
    const bash = new RegExp(re!)
    for (const t of ['v0.3.0', 'v0.3.0-beta.1', 'v10.20.300-rc.1']) expect(bash.test(t), t).toBe(RELEASE_VERSION_RE.test(t.slice(1)))
    for (const t of ['v0.3', '0.3.0', 'v0.3.0;rm', 'v0.3.0-a..b']) expect(bash.test(t), t).toBe(false)
  })
})

describe('the staged roll-out (tag message "Rollout: all", the manual run\'s input)', () => {
  const NOTES = '## Who benefits\n\nA fix.\n'
  test('no line: staged; "Rollout: all" (any case, spaces, CRLF): all, and the line leaves the notes', () => {
    expect(rolloutOf(NOTES)).toEqual({ rollout: 'staged', notes: NOTES })
    expect(rolloutOf('')).toEqual({ rollout: 'staged', notes: '' })
    expect(rolloutOf(`Rollout: all\n\n${NOTES}`)).toEqual({ rollout: 'all', notes: NOTES })
    expect(rolloutOf(`${NOTES}\nrollout:ALL  \n`)).toEqual({ rollout: 'all', notes: NOTES })
    expect(rolloutOf(`Rollout: all\r\n${NOTES}`).rollout).toBe('all')
    expect(rolloutOf(`Rollout: staged\n${NOTES}`)).toEqual({ rollout: 'staged', notes: NOTES })
    // words about roll-outs without the colon are notes
    const prose = `${NOTES}The roll-out takes three days.\nRollout of the fix comes later.\n`
    expect(rolloutOf(prose)).toEqual({ rollout: 'staged', notes: prose })
  })
  test('fenced code blocks are notes only: a marker in one does not count and stays', () => {
    for (const fence of ['```', '~~~', '````sh']) {
      const close = fence.replace('sh', '')
      const block = `${NOTES}\n${fence}\nRollout: all\n- Rollout: staged\n${close}\n`
      expect(rolloutOf(block)).toEqual({ rollout: 'staged', notes: block })
    }
    // a marker after the block counts, and the block stays as it is
    const both = `${NOTES}\n\`\`\`\nRollout: all\n\`\`\`\n\nRollout: all\n`
    expect(rolloutOf(both)).toEqual({ rollout: 'all', notes: `${NOTES}\n\`\`\`\nRollout: all\n\`\`\`\n` })
  })
  test('a typo stops the release instead of choosing for it', () => {
    for (const bad of ['Rollout: al', 'Rollout: everyone', 'Rollout:', 'ROLLOUT: none']) expect(() => rolloutOf(`${bad}\n${NOTES}`), bad).toThrow(/Rollout: all/)
    // markup or more words on the line: the intent is unclear, so it stops rather than staging without a word
    for (const bad of ['- Rollout: all', '* Rollout: all', '1. Rollout: all', '> Rollout: all', '## Rollout: all', '**Rollout: all**', '**Rollout:** all', '`Rollout: all`', '<b>Rollout: all</b>',
      'Rollout： all', 'Rollout: all servers at once', 'The rollout: all servers get it in three days.']) expect(() => rolloutOf(`${NOTES}${bad}\n`), bad).toThrow(/alone on its own line/)
    expect(() => rolloutOf(`Rollout: all\nRollout: staged\n`)).toThrow(/both/)
    expect(() => rolloutOf(NOTES, 'fast')).toThrow(/tag, staged or all/)
  })
  test('the release template pasted as it is keeps the staged roll-out (it only describes the line)', () => {
    const tpl = fs.readFileSync(path.join(ROOT, '.github/RELEASE_TEMPLATE.md'), 'utf8')
    expect(tpl).toContain('```\nRollout: all\n```')
    expect(rolloutOf(tpl)).toEqual({ rollout: 'staged', notes: tpl })
  })
  test('the manual run\'s input wins over the tag message; "tag" or nothing follows it', () => {
    expect(rolloutOf(`Rollout: all\n${NOTES}`, 'staged')).toEqual({ rollout: 'staged', notes: NOTES })
    expect(rolloutOf(NOTES, 'all').rollout).toBe('all')
    expect(rolloutOf(`Rollout: all\n${NOTES}`, 'tag').rollout).toBe('all')
    expect(rolloutOf(NOTES, '').rollout).toBe('staged')
  })
  test('the CLI only reads the tag message, writes the notes to --notes-out and prints rollout= for $GITHUB_OUTPUT', async () => {
    const msg = path.join(T, 'tag-message.md')
    const notes = path.join(T, 'notes.md')
    fs.writeFileSync(msg, `Rollout: all\n\n${NOTES}`)
    const out: string[] = []
    await main(['rollout', msg, '', '--notes-out', notes], (s) => out.push(s))
    expect(out.join('')).toBe('rollout=all\n')
    expect(fs.readFileSync(notes, 'utf8')).toBe(NOTES)
    expect(fs.readFileSync(msg, 'utf8')).toBe(`Rollout: all\n\n${NOTES}`)
    out.length = 0
    await main(['rollout', notes], (s) => out.push(s))
    expect(out.join('')).toBe('rollout=staged\n')
  })
  test('checking a drafted tag message never changes it (0.5.20 was tagged without its "Rollout: all" line)', async () => {
    const draft = path.join(T, 'tag-draft.txt')
    const text = `${NOTES}\nRollout: all\n`
    fs.writeFileSync(draft, text)
    const out: string[] = []
    await main(['rollout', draft], (s) => out.push(s))
    await main(['rollout', draft, 'tag'], (s) => out.push(s))
    expect(out.join('')).toBe('rollout=all\nrollout=all\n')
    expect(fs.readFileSync(draft, 'utf8')).toBe(text)
    await expect(main(['rollout', draft, '--notes-out', draft])).rejects.toThrow(/another file/)
    await expect(main(['rollout', draft, '--notes-out'])).rejects.toThrow(/usage/)
    expect(fs.readFileSync(draft, 'utf8')).toBe(text)
  })
  test('the workflow passes it from the tag message (or the input) to both feeds', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/release.yml'), 'utf8')
    expect(wf).toContain('bun scripts/release/release-ci.ts rollout notes/tag-message.md "$INPUT_ROLLOUT" --notes-out notes/notes.md | tee -a "$GITHUB_OUTPUT"')
    expect(wf).toContain('rollout: ${{ steps.notes.outputs.rollout }}')
    expect(wf).toContain('ROLLOUT: ${{ needs.prepare.outputs.rollout }}')
    const publishes = wf.split('\n').filter((l) => /bun scripts\/release\/publish(-server)?\.ts --channel/.test(l))
    expect(publishes.length).toBe(4)
    for (const l of publishes) expect(l.trim().endsWith('--rollout "$ROLLOUT"'), l).toBe(true)
  })
})

describe('desktop downloads only (office_only) and the Mac runner', () => {
  const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/release.yml'), 'utf8')
  const yaml = Bun.YAML.parse(wf) as { on: { workflow_dispatch: { inputs: Record<string, { type: string; default: unknown }> } }; jobs: Record<string, { if?: string; 'runs-on'?: string; steps?: { name?: string; if?: string; run?: string }[] }> }
  const step = (job: string, name: string) => yaml.jobs[job]!.steps!.find((s) => s.name === name)!

  test('a manual run can ask for the desktop downloads only; a tag push never does', () => {
    expect(yaml.on.workflow_dispatch.inputs.office_only).toMatchObject({ type: 'boolean', default: false })
    expect(yaml.jobs.test!.if).toBe('${{ !inputs.office_only }}')
    expect(yaml.jobs['build-linux']!.if).toBe('${{ !inputs.office_only }}')
    expect(yaml.jobs.publish!.if).toContain("(inputs.office_only || (needs.test.result == 'success' && needs.build-linux.result == 'success'))")
  })
  test('office_only never signs, publishes or rebuilds the Linux server release', () => {
    for (const n of ['Unpack the Linux builds', 'Sign the Linux builds (manifest.sig; update archive and install kit)']) expect(step('publish', n).if, n).toBe('${{ !inputs.office_only }}')
    expect(step('publish', 'Server feed (Linux)').if).toBe("needs.prepare.outputs.feed == 'true' && !inputs.office_only")
    // the Linux files come from the published GitHub Release, for SHA256SUMS only
    const dl = step('publish', 'The published Linux files (office_only)')
    expect(dl.if).toBe('${{ inputs.office_only }}')
    expect(dl.run).toContain("gh release download \"$TAG\"")
    expect(dl.run).not.toMatch(/publish-server|release-ci\.ts sign-linux/)
    // checked against the release's own signed SHA256SUMS, both kits there, and all before anything is published
    expect(dl.run).toContain('bun scripts/release/release-ci.ts verify-sums published/SHA256SUMS')
    expect(dl.run).toContain('for a in amd64 arm64')
    const names = yaml.jobs.publish!.steps!.map((s) => s.name)
    expect(names.indexOf('The published Linux files (office_only)')).toBeLessThan(names.indexOf('Office feed (zip + Windows installer)'))
  })
  test('the Linux desktop app rides along: built without secrets (office_only too), published only when it passed, never holding back the release', () => {
    const job = yaml.jobs['build-linux-desktop']! as { if?: string; needs?: unknown; 'runs-on'?: string; environment?: unknown; steps?: { name?: string; run?: string; with?: Record<string, string> }[] }
    expect(job.if).toBeUndefined()
    expect(job.needs).toBe('prepare')
    expect(job['runs-on']).toBe('ubuntu-24.04')
    expect(job.environment).toBeUndefined()
    expect(JSON.stringify(job)).not.toContain('secrets.')
    const build = job.steps!.find((x) => x.run?.includes('dist:linux'))!
    expect(build.run).toContain('bun run --cwd desktop dist:linux -- "-c.extraMetadata.version=$VERSION"')
    expect(build.run).toContain('bun scripts/plugins/release-check.ts desktop/dist desktop/release')
    expect(build.run).toContain('for y in latest-linux.yml latest-linux-arm64.yml')
    const up = job.steps!.find((x) => x.with?.name === 'release-linux-desktop')!
    for (const f of ['*-linux-amd64.deb', '*-linux-arm64.deb', '*-linux-x86_64.AppImage', '*-linux-arm64.AppImage', 'latest-linux.yml', 'latest-linux-arm64.yml']) expect(up.with!.path).toContain(`desktop/release/${f}`)
    // publish waits for it but does not need it to pass; the office feed's condition never names it
    const pub = yaml.jobs.publish! as { needs?: string[]; if?: string }
    expect(pub.needs).toContain('build-linux-desktop')
    expect(pub.if).not.toContain('build-linux-desktop')
    expect(step('publish', 'Office feed (zip + Windows installer)').if).not.toContain('linux-desktop')
    const feed = step('publish', 'Office feed (zip + Windows installer)').run!
    // the Linux build is checked first (publish.ts --check-linux); one that fails is left out, never fails the feed step
    expect(feed).toContain('if [ "${{ steps.desktop.outputs.linux_desktop }}" = true ]; then linux=(--linux in/release-linux-desktop); fi')
    const which = step('publish', 'Which desktop builds are here').run!
    expect(which).toContain('! bun scripts/release/publish.ts --check-linux in/release-linux-desktop --version "$VERSION"')
    expect(which.indexOf('--check-linux')).toBeLessThan(which.indexOf('echo "linux_desktop=$LINUX_DESKTOP_OK" >> "$GITHUB_OUTPUT"'))
    expect(wf.split('\n').filter((l) => /bun scripts\/release\/publish\.ts --channel/.test(l)).every((l) => l.includes('"${linux[@]}"'))).toBe(true)
    expect(step('publish', 'Which desktop builds are here').run).toContain('build-linux-desktop did not pass: no Linux desktop app in this release')
    expect(step('publish', 'SHA256SUMS and its signature').run).toContain('cp in/release-linux-desktop/*.deb in/release-linux-desktop/*.AppImage assets/')
    const gh = step('github-release', 'Create the release (or add the files to it on a re-run)').run!
    expect(gh).toContain('missing+=("Linux (desktop app)")')
    expect(gh).toContain('[ "$LINUX_DESKTOP_OK" = true ]; then')
  })
  test('the office zip runner: the input, else the repository variable, else macos-15', () => {
    expect(yaml.jobs['build-office']!['runs-on']).toBe("${{ inputs.mac_runner || vars.RELEASE_MAC_RUNNER || 'macos-15' }}")
  })
})

describe('release key', () => {
  const pem = newPem()
  const pub = publicKeyOfPem(pem)

  test("a key of this product passes and prints only its key id", () => {
    const id = checkSigningKey(pem, [pub])
    expect(id).toBe(keyIdOfRaw(Buffer.from(pub, 'base64')))
    expect(id).toMatch(/^[0-9a-f]{16}$/)
  })

  test("another product's key (or a fresh one) is refused: the message names key ids, never the key", () => {
    let msg = ''
    try { checkSigningKey(pem) } catch (e) { msg = (e as Error).message }
    expect(msg).toContain("is not one of this product's release keys")
    expect(msg).toContain(keyIdOfRaw(Buffer.from(pub, 'base64')))
    for (const k of RELEASE_CHANNEL.keys) expect(msg).toContain(keyIdOfRaw(Buffer.from(k, 'base64')))
    expect(msg).not.toContain('PRIVATE KEY')
    expect(msg).not.toContain(pem.split('\n')[1]!)
    expect(() => checkSigningKey(pem, [publicKeyOfPem(newPem())])).toThrow(/not one of this product's release keys/)
  })

  test('not an Ed25519 private key, or not a key at all: refused without echoing it', () => {
    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
    expect(() => checkSigningKey(rsa, [pub])).toThrow(/rsa, not Ed25519/)
    const junk = 'super-secret-token-value'
    let msg = ''
    try { checkSigningKey(junk, [pub]) } catch (e) { msg = (e as Error).message }
    expect(msg).toBe('the release key is not a private key in PEM form')
    // the public half pasted instead of the private key
    const pubPem = crypto.createPublicKey(pem).export({ format: 'pem', type: 'spki' }).toString()
    expect(() => checkSigningKey(pubPem, [pub])).toThrow()
  })

  test('the key file must be readable only by its owner (the workflow writes it with umask 077)', () => {
    const f = path.join(T, 'k.pem')
    fs.writeFileSync(f, pem, { mode: 0o644 })
    fs.chmodSync(f, 0o644)
    expect(() => readKeyFile(f)).toThrow(/readable only by you/)
    fs.chmodSync(f, 0o600)
    expect(readKeyFile(f)).toBe(pem)
  })

  test('check-key from the command line: exit 1 for a key that is not this product\'s, nothing secret in the output', () => {
    const f = path.join(T, 'other.pem')
    fs.writeFileSync(f, pem, { mode: 0o600 })
    const p = Bun.spawnSync(['bun', path.join(ROOT, 'scripts/release/release-ci.ts'), 'check-key', f], { stdout: 'pipe', stderr: 'pipe' })
    expect(p.exitCode).toBe(1)
    const all = p.stdout.toString() + p.stderr.toString()
    expect(all).toContain("not one of this product's release keys")
    expect(all).not.toContain('PRIVATE KEY')
    expect(all).not.toContain(pem.split('\n')[1]!)
  })

  test('a detached signature is the one installed servers check (update.ts verifySignature)', () => {
    const data = Buffer.from('{"version":"0.3.0"}\n')
    const sig = signDetached(data, pem)
    expect(sig).toBe(signDetached(data, pem)) // deterministic: a second run writes the same file
    expect(verifySignature(data, sig, [pub])).toBe(true)
    expect(verifyDetached(data, sig, [pub])).toBe(true)
    expect(verifyDetached(Buffer.from('{"version":"0.3.1"}\n'), sig, [pub])).toBe(false)
    expect(verifyDetached(data, sig, [publicKeyOfPem(newPem())])).toBe(false)
    expect(verifyDetached(data, 'not json', [pub])).toBe(false)
  })
})

describe('SHA256SUMS', () => {
  test('sorted by name like sha256sum, signed; a changed file or another key is caught', () => {
    const pem = newPem(), pub = publicKeyOfPem(pem)
    const d = path.join(T, 'sums')
    fs.mkdirSync(d, { recursive: true })
    fs.writeFileSync(path.join(d, 'b.tar.gz'), 'bbb')
    fs.writeFileSync(path.join(d, 'a-mac.zip'), 'aaa')
    const files = ['b.tar.gz', 'a-mac.zip'].map((f) => path.join(d, f))
    const text = sha256sums(files)
    expect(text).toBe(`${crypto.createHash('sha256').update('aaa').digest('hex')}  a-mac.zip\n${crypto.createHash('sha256').update('bbb').digest('hex')}  b.tar.gz\n`)
    expect(() => writeSums(d, pem, files)).toThrow(/not one of this product's release keys/) // the real channel keys
    writeSums(d, pem, files, [pub])
    expect(verifySums(path.join(d, 'SHA256SUMS'), [pub])).toEqual(['a-mac.zip', 'b.tar.gz'])
    expect(() => verifySums(path.join(d, 'SHA256SUMS'), [publicKeyOfPem(newPem())])).toThrow(/does not verify/)
    fs.writeFileSync(path.join(d, 'b.tar.gz'), 'bbX')
    expect(() => verifySums(path.join(d, 'SHA256SUMS'), [pub])).toThrow(/b\.tar\.gz does not match/)
    fs.mkdirSync(path.join(d, 'x'))
    fs.writeFileSync(path.join(d, 'x', 'a-mac.zip'), 'zzz')
    expect(() => sha256sums([...files, path.join(d, 'x', 'a-mac.zip')])).toThrow(/same name/)
  })
})

// ---------------- the feed's Worker ----------------

/** an R2 bucket binding with the parts worker.js uses */
function fakeBucket(objects: Record<string, string>) {
  return {
    async get(key: string, o: { range: Headers }) {
      if (!(key in objects)) return null
      const body = Buffer.from(objects[key]!)
      const m = /^bytes=(\d+)-(\d*)$/.exec(o.range.get('range') ?? '')
      const range = m ? { offset: Number(m[1]), length: (m[2] ? Number(m[2]) + 1 : body.length) - Number(m[1]) } : undefined
      return {
        size: body.length, httpEtag: '"e"', range,
        body: range ? body.subarray(range.offset, range.offset + range.length) : body,
        writeHttpMetadata(h: Headers) { h.set('content-type', key.endsWith('.json') || key.endsWith('.sig') ? 'application/json' : 'application/octet-stream') },
      }
    },
  }
}

async function loadWorker(dir?: string): Promise<{ fetch(req: Request, env: unknown): Promise<Response> }> {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/release/worker.js'), 'utf8')
  const f = path.join(T, `worker-${dir ?? 'office'}-${Date.now()}.mjs`)
  fs.writeFileSync(f, dir ? workerCode(src, dir) : src)
  return (await import(f)).default
}

describe('the feed Worker (scripts/release/worker.js)', () => {
  const v = '0.3.0'
  const objects: Record<string, string> = {
    'office/stable.json': '{}', [`office/${v}/TeamAX-office-${v}-mac.zip`]: 'zip', [`office/${v}/latest.yml`]: 'yml',
    'server/stable.json': '{"version":"0.3.0"}', 'server/stable.json.sig': '{}', 'server/beta.json': '{}', 'server/beta.json.sig': '{}',
    [`server/${v}/release.json`]: '{}', [`server/${v}/release.json.sig`]: '{}',
    [`server/${v}/manifest-linux-amd64.json`]: '{}', [`server/${v}/manifest-linux-amd64.json.sig`]: '{}',
    [`server/${v}/${v}-linux-amd64.tar.zst`]: '0123456789', [`server/${v}/TeamAX-server-${v}-linux-arm64.tar.gz`]: 'kit',
    'server/x.json': 'stray', 'secret/key.pem': 'nope', 'server/0.3.0/sub/file': 'deep',
    'plugins/app.trina.hwp-preview/1.0.0/app.trina.hwp-preview-1.0.0-linux-x64.trinaplugin': 'package', 'plugins/stray.bin': 'stray',
    'apps/android/1.0.2/Trina-AX-1.0.2-android.apk': 'apk', 'apps/android/1.0.2/notes.txt': 'not an apk', 'apps/ios/1.0.2/a.apk': 'other',
    // present in the bucket, so only the Worker's own rule can refuse them
    'apps/android/latest/a.apk': 'alias', 'apps/android/1.0.2/sub/a.apk': 'deep', 'apps/android/1.0.2/A.APK': 'case', 'apps/a.apk': 'shallow',
    'models/whisper/ggml-small-q8_0-49c8fb02.bin': 'model', 'models/whisper/ggml-small-q8_0.bin': 'no hash', 'models/whisper/sub/ggml-x-49c8fb02.bin': 'deep',
    'models/other/ggml-x-49c8fb02.bin': 'other', 'models/whisper/ggml-small-q8_0-49C8FB02.bin': 'case', 'models/whisper/key-49c8fb02.bin': 'not ggml',
  }
  const env = { BUCKET: fakeBucket(objects) }
  const get = async (w: Awaited<ReturnType<typeof loadWorker>>, p: string, init: RequestInit = {}) => w.fetch(new Request(`https://feed.example${p}`, init), env)

  test('the root says it serves server/ (publish-server.ts checks this before uploading) and plugins/', async () => {
    const w = await loadWorker()
    const r = await get(w, '/')
    expect(r.status).toBe(200)
    expect(await r.text()).toBe('Updates: office/, server/, plugins/\n')
  })

  test('plugins/: official packages by id and version, immutable; nothing else under plugins/', async () => {
    const w = await loadWorker()
    const p = 'plugins/app.trina.hwp-preview/1.0.0/app.trina.hwp-preview-1.0.0-linux-x64.trinaplugin'
    const r = await get(w, '/' + p)
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(await r.text()).toBe('package')
    for (const bad of ['/plugins/stray.bin', '/plugins/', '/plugins/app.trina.hwp-preview/1.0.0/', '/plugins/App.Trina.x/1.0.0/a', '/plugins/hwp/1.0.0/a',
      '/plugins/app.trina.hwp-preview/latest/a', '/plugins/app.trina.hwp-preview/1.0.0/sub/a', '/plugins/app.trina.hwp-preview/1.0.0/.hidden']) {
      expect((await get(w, bad)).status, bad).toBe(404)
    }
    expect((await get(w, '/' + p, { method: 'PUT' })).status).toBe(405)
  })

  test('apps/android/: the APK by version, immutable, with Range; nothing else under apps/', async () => {
    const w = await loadWorker()
    const p = '/apps/android/1.0.2/Trina-AX-1.0.2-android.apk'
    const r = await get(w, p)
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(await r.text()).toBe('apk')
    expect((await get(w, p, { headers: { range: 'bytes=1-2' } })).status).toBe(206)
    for (const bad of ['/apps/android/1.0.2/notes.txt', '/apps/ios/1.0.2/a.apk', '/apps/android/latest/a.apk', '/apps/android/1.0.2/', '/apps/android/1.0.2/sub/a.apk', '/apps/android/1.0.2/A.APK', '/apps/a.apk', '/apps/']) {
      expect((await get(w, bad)).status, bad).toBe(404)
    }
    expect((await get(w, p, { method: 'PUT' })).status).toBe(405)
  })

  test('models/whisper/: the Windows app\'s speech model by name and sha prefix, immutable, with Range; nothing else', async () => {
    const w = await loadWorker()
    const p = '/models/whisper/ggml-small-q8_0-49c8fb02.bin'
    const r = await get(w, p)
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(await r.text()).toBe('model')
    expect((await get(w, p, { headers: { range: 'bytes=1-2' } })).status).toBe(206)
    for (const bad of ['/models/whisper/ggml-small-q8_0.bin', '/models/whisper/sub/ggml-x-49c8fb02.bin', '/models/other/ggml-x-49c8fb02.bin', '/models/whisper/ggml-small-q8_0-49C8FB02.bin', '/models/whisper/key-49c8fb02.bin', '/models/whisper/', '/models/']) {
      expect((await get(w, bad)).status, bad).toBe(404)
    }
    expect((await get(w, p, { method: 'PUT' })).status).toBe(405)
  })

  test('server/: the head and every .json / .sig are never cached, update archives and kits are immutable', async () => {
    const w = await loadWorker()
    for (const p of ['server/stable.json', 'server/stable.json.sig', 'server/beta.json', 'server/beta.json.sig', `server/${v}/release.json`, `server/${v}/release.json.sig`, `server/${v}/manifest-linux-amd64.json`, `server/${v}/manifest-linux-amd64.json.sig`]) {
      const r = await get(w, '/' + p)
      expect(r.status, p).toBe(200)
      expect(r.headers.get('cache-control'), p).toBe('no-cache, no-store')
      expect(await r.text()).toBe(objects[p]!)
    }
    for (const p of [`server/${v}/${v}-linux-amd64.tar.zst`, `server/${v}/TeamAX-server-${v}-linux-arm64.tar.gz`]) {
      const r = await get(w, '/' + p)
      expect(r.status, p).toBe(200)
      expect(r.headers.get('cache-control'), p).toBe('public, max-age=31536000, immutable')
      expect(r.headers.get('content-length')).toBe(String(objects[p]!.length))
    }
    const part = await get(w, `/server/${v}/${v}-linux-amd64.tar.zst`, { headers: { range: 'bytes=2-5' } })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 2-5/10')
    expect(await part.text()).toBe('2345')
    const head = await get(w, '/server/stable.json', { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')
  })

  test('the office folder works as before', async () => {
    const w = await loadWorker()
    expect((await get(w, '/office/stable.json')).headers.get('cache-control')).toBe('no-cache, no-store')
    expect((await get(w, `/office/${v}/latest.yml`)).headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect((await get(w, `/office/${v}/TeamAX-office-${v}-mac.zip`)).status).toBe(200)
  })

  test('every other path is 404, writes are 405', async () => {
    const w = await loadWorker()
    for (const p of ['/server', '/server/', '/server/x.json', '/server/candidate.json', '/server/stable.json.bak', `/server/${v}`, `/server/${v}/`, '/server/0.3.0/sub/file',
      `/server/${v}/..%2Fstable.json`, `/server/${v}/%2e%2e/%2e%2e/secret/key.pem`, `/server/${v}/.hidden`, '/server/latest/release.json', '/server/0.3/release.json',
      '/secret/key.pem', `/other/${v}/x`, '/office/server.json', '/%E0%A4%A', '/server/stable.json/']) {
      expect((await get(w, p)).status, p).toBe(404)
    }
    for (const m of ['PUT', 'POST', 'DELETE']) expect((await get(w, '/server/stable.json', { method: m })).status, m).toBe(405)
    // dot segments are resolved by the URL itself before the Worker sees the path: they only reach paths it serves anyway
    expect(new URL(`https://feed.example/server/${v}/%2e%2e/stable.json`).pathname).toBe('/server/stable.json')
  })

  test("an edition's office folder: its own folder and server/, not office/", async () => {
    const w = await loadWorker('medical-office')
    expect(await (await get(w, '/')).text()).toBe('Updates: medical-office/, server/, plugins/\n')
    expect((await get(w, '/office/stable.json')).status).toBe(404)
    expect((await get(w, '/server/stable.json')).status).toBe(200)
  })
})
