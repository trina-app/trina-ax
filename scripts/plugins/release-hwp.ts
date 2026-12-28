// Release step for the HWP Preview plugin (docs/PLUGINS.md "릴리스에서 고정 digest를 더하는 방법"): build the four
// official packages from the pinned rhwp archives, pin them with their download addresses on the release feed in
// resources/plugins/catalog.json, and print how to upload them. It uploads nothing unless asked.
//
//   bun scripts/plugins/release-hwp.ts            download and check the pinned rhwp archives (resources/hwp/manifest.json),
//                                                 build dist/plugins/app.trina.hwp-preview/<version>/*.trinaplugin
//                                                 (unsigned, every target must be in resources/hwp/clearance.json), write
//                                                 the pins into the list, print the files, R2 keys and upload commands
//   bun scripts/plugins/release-hwp.ts --check    the same build; exit 1 unless the list already pins exactly these files
//   bun scripts/plugins/release-hwp.ts --upload   owner/operator: put the built files into the feed's R2 bucket (token as
//                                                 for scripts/release/publish.ts), then read each back through the feed
//                                                 and compare its SHA-256. Refused unless the list pins exactly these
//                                                 files and the feed's Worker already serves plugins/. A file already on
//                                                 the feed with the same bytes is skipped; one with other bytes is never
//                                                 replaced (publish a new version).
//
// The package bytes never go into resources/plugins or a default release bundle. Builds are deterministic (sorted tar,
// fixed headers including the gzip OS byte, a fixed product floor), so the same commit gives the same files and pins on
// a Mac or on Linux; the archive SHA-256 also depends on the zlib in the pinned Bun, so upload the files this run built
// (`--upload` refuses anything else).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import hwpPins from '../../resources/hwp/manifest.json'
import versions from '../../versions.json'
import { RELEASE_CHANNEL } from '../../shared/src/release-channel'
import { compareRemote, feedReader, remoteBytes, type RetryOptions } from '../release/sign'
import { stageHwp, type HwpTarget } from '../hwp-bundle'
import { buildHwpPlugin, clearedTargets, HWP_PLUGIN_VERSION } from './build-hwp'
import { downloadKey, pinCatalog, type PinResult } from './pin-catalog'

const REPO = path.resolve(import.meta.dir, '../..')
const HWP_PLUGIN_ID = 'app.trina.hwp-preview'
export const HWP_TARGETS = Object.keys(hwpPins.targets).sort() as HwpTarget[]
/** Where servers download official packages: <feed>/plugins/<id>/<version>/<file> (scripts/release/worker.js). */
export const PLUGIN_FEED_BASE = `${RELEASE_CHANNEL.feed}/plugins`
const OUT = path.join(REPO, 'dist/plugins', HWP_PLUGIN_ID, HWP_PLUGIN_VERSION)
const CATALOG = path.join(REPO, 'resources/plugins/catalog.json')
const sha256 = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex')

/** Why this Bun must not build the packages that are pinned and uploaded, or null. The archive's gzip bytes depend on
 * Bun's zlib: a package built with another Bun than versions.json's (the one CI rebuilds them with, plugins-pins.test.ts)
 * gets other SHA-256 values, and published files can never be replaced (1.0.1 was built with Bun 1.4.4 and skipped). */
export function releaseBunMismatch(running = Bun.version, pinned = versions.bun): string | null {
  return running === pinned ? null : `run release-hwp.ts with Bun ${pinned} (versions.json), not ${running}: the package bytes depend on Bun's zlib and CI rebuilds them with ${pinned}`
}

/** Build the four packages (unsigned) into `out`; every target must be cleared. */
export async function buildHwpRelease(o: { repo?: string; out?: string; provision?: boolean } = {}): Promise<{ file: string; bytes: Buffer }[]> {
  const repo = o.repo ?? REPO, out = o.out ?? OUT
  const missing = HWP_TARGETS.filter((t) => !clearedTargets(repo).includes(t))
  if (missing.length) throw new Error(`HWP redistribution is not cleared for ${missing.join(', ')} (resources/hwp/clearance.json)`)
  if (o.provision !== false) await stageHwp(repo, repo, HWP_TARGETS)
  fs.rmSync(out, { recursive: true, force: true })
  fs.mkdirSync(out, { recursive: true })
  const files: { file: string; bytes: Buffer }[] = []
  for (const target of HWP_TARGETS) {
    const { bytes, fileName } = await buildHwpPlugin({ target, keyPem: null, repo, provision: false })
    const file = path.join(out, fileName)
    fs.writeFileSync(file, bytes)
    files.push({ file, bytes })
  }
  return files
}

/** The list with these files pinned and their feed addresses recorded. */
export function pinHwpRelease(catalogText: string, files: { file: string; bytes: Uint8Array }[], repo = REPO): PinResult {
  return pinCatalog(catalogText, files, { cleared: clearedTargets(repo), testKeyId: null, downloadBase: PLUGIN_FEED_BASE })
}

/** What `--upload` would put on the feed. A file already published there with the same bytes is skipped; one published
 * with other bytes stops everything: servers on an earlier release pin that address's size and SHA-256 (and the feed
 * caches it as immutable), so new bytes need a new version (HWP_PLUGIN_VERSION and the list entry's version). `holds` is
 * the bucket's own answer: a 404 from the feed only counts when it agrees (release/sign.ts feedReader). */
export async function uploadPlan(files: { file: string; bytes: Uint8Array }[], f: typeof fetch, o: RetryOptions & { holds: (key: string) => Promise<boolean> }): Promise<{ file: string; key: string; skip: boolean }[]> {
  const read = feedReader(RELEASE_CHANNEL.feed, { ...o, fetch: f })
  const out: { file: string; key: string; skip: boolean }[] = []
  for (const x of files) {
    const key = downloadKey(HWP_PLUGIN_ID, HWP_PLUGIN_VERSION, x.file)
    const seen = await compareRemote(key, () => read.hash(key), { sha256: sha256(x.bytes), size: x.bytes.length }, o)
    if (seen === 'different') {
      throw new Error(`${RELEASE_CHANNEL.feed}/${key} is already published with other bytes: never replace it, publish a new version instead (HWP_PLUGIN_VERSION in scripts/plugins/build-hwp.ts and the entry's version in resources/plugins/catalog.json)`)
    }
    out.push({ file: x.file, key, skip: seen === 'same' })
  }
  return out
}

async function upload(files: { file: string; bytes: Buffer }[]) {
  const root = Buffer.from((await remoteBytes(`${RELEASE_CHANNEL.feed}/`)) ?? new Uint8Array()).toString('utf8')
  if (!root.includes('plugins/')) throw new Error(`${RELEASE_CHANNEL.feed}/ does not serve plugins/ yet (it says ${JSON.stringify(root.trim().slice(0, 60))}): deploy scripts/release/worker.js first with \`bun scripts/release/hosting.ts setup\``)
  const { openBucket } = await import('../release/cloudflare')
  const bucket = await openBucket()
  // checked for every file before anything is uploaded
  const plan = await uploadPlan(files, fetch, { holds: bucket.holds })
  const read = feedReader(RELEASE_CHANNEL.feed)
  for (const f of files) {
    const key = downloadKey(HWP_PLUGIN_ID, HWP_PLUGIN_VERSION, f.file)
    if (plan.find((p) => p.key === key)?.skip) { console.log(`already published with these bytes: ${RELEASE_CHANNEL.feed}/${key}`); continue }
    await bucket.put(key, f.file, 'application/octet-stream')
    const back = await read.back(key)
    if (sha256(back) !== sha256(f.bytes)) throw new Error(`${key}: the feed serves other bytes than were uploaded`)
    console.log(`uploaded and read back ${RELEASE_CHANNEL.feed}/${key}`)
  }
}

if (import.meta.main) {
  const check = process.argv.includes('--check'), up = process.argv.includes('--upload')
  const wrongBun = releaseBunMismatch()
  if (wrongBun) { console.error(wrongBun); process.exit(2) }
  const files = up
    ? HWP_TARGETS.map((t) => path.join(OUT, `${HWP_PLUGIN_ID}-${HWP_PLUGIN_VERSION}-${t}.trinaplugin`)).map((file) => ({ file, bytes: fs.readFileSync(file) }))
    : await buildHwpRelease()
  const r = pinHwpRelease(fs.readFileSync(CATALOG, 'utf8'), files)
  for (const p of r.pins) console.log(`${path.basename(p.file)}  ${p.pin.download!.size} bytes  sha256 ${p.pin.download!.sha256}  manifest ${p.pin.manifestSha256}`)
  if (check || up) {
    if (r.changed) { console.error('resources/plugins/catalog.json does not pin exactly these files (run without --check and commit the list)'); process.exit(1) }
    if (check) console.log('the official list pins exactly these files')
    if (up) await upload(files)
  } else {
    if (r.changed) { fs.writeFileSync(CATALOG, r.text); console.log(`wrote ${path.relative(REPO, CATALOG)}: review the pins like a key change and commit them`) }
    else console.log('the official list already pins these files')
    console.log(`\nPublish (owner/operator), after the release that ships this list is ready:
  1. the feed's Worker must serve plugins/ (once): bun scripts/release/hosting.ts setup
  2. upload and read back:                        bun scripts/plugins/release-hwp.ts --upload
     or by hand (bucket ${RELEASE_CHANNEL.hosting.bucket}, content type application/octet-stream, never overwrite with other bytes):`)
    for (const f of files) console.log(`       bunx wrangler r2 object put ${RELEASE_CHANNEL.hosting.bucket}/${downloadKey(HWP_PLUGIN_ID, HWP_PLUGIN_VERSION, f.file)} --file ${path.relative(REPO, f.file)} --content-type application/octet-stream --remote`)
    console.log(`  3. check: curl -sI ${PLUGIN_FEED_BASE}/${HWP_PLUGIN_ID}/${HWP_PLUGIN_VERSION}/${path.basename(files[0]!.file)}`)
  }
}
