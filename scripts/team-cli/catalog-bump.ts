// Pin a team CLI tool of the catalog to a version (docs/AGENTS/plan/20261210-1714-team-cli-tools.md section 2).
//
//   bun scripts/team-cli/catalog-bump.ts <vercel|wrangler|gh|supabase> <version>
//
// npm tools: resolves the lockfile once (trust on first use: what this PR's reviewer sees is what servers install),
// checks the root package's integrity against the registry, installs the tree with --ignore-scripts and runs
// `npm audit signatures` on it (registry signatures and provenance attestations); writes
// server/src/devenv/team-cli/locks/<id>/package.json and package-lock.json.
// Binary tools: downloads the vendor's checksums file and the linux-x64 and linux-arm64 archives, checks each archive
// against the vendor's checksum and, where the vendor publishes one, GitHub's artifact attestation (`gh attestation
// verify`, needs gh signed in).
// Either way it writes the pin into server/src/devenv/team-cli/pins.json and prints what it checked. A bump is a
// reviewed PR; nothing here runs on a server.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CATALOG, type CatalogId, type Pin, type Pins } from '../../server/src/devenv/team-cli/catalog'

/** the source files this script writes (the server imports them, so its bundle carries them) */
const TEAM_CLI_DIR = path.join(import.meta.dir, '../../server/src/devenv/team-cli')
const PINS_FILE = path.join(TEAM_CLI_DIR, 'pins.json')
const LOCKS_DIR = path.join(TEAM_CLI_DIR, 'locks')

const [id, version] = process.argv.slice(2) as [CatalogId, string]
const entry = CATALOG.find((e) => e.id === id)
if (!entry || !version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`usage: bun scripts/team-cli/catalog-bump.ts <${CATALOG.map((e) => e.id).join('|')}> <x.y.z>`)
  process.exit(2)
}

const sh = (cmd: string, args: string[], cwd?: string) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 })
const sha256 = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `team-cli-${id}-`))
const checked: string[] = []

async function fetchBuf(url: string): Promise<Buffer> {
  const r = await fetch(url, { redirect: 'follow' })
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

let pin: Pin
if (entry.source.type === 'npm') {
  const pkg = entry.source.package
  const want = sh('npm', ['view', `${pkg}@${version}`, 'dist.integrity']).trim()
  if (!want.startsWith('sha512-')) throw new Error(`no sha512 integrity for ${pkg}@${version}: ${want}`)
  const manifest = { name: `team-cli-${id}`, private: true, version: '0.0.0', dependencies: { [pkg]: version } }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
  sh('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], tmp)
  const lock = JSON.parse(fs.readFileSync(path.join(tmp, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version?: string; integrity?: string; resolved?: string; link?: boolean }> }
  const root = lock.packages[`node_modules/${pkg}`]
  if (root?.version !== version || root.integrity !== want) throw new Error(`the lockfile's ${pkg} is ${root?.version} ${root?.integrity}, the registry's ${version} ${want}`)
  // every package: a sha512 integrity (no sha1) and a tarball on the registry the install profile reaches
  const entries = Object.entries(lock.packages as Record<string, { integrity?: string; resolved?: string; link?: boolean }>).filter(([k, v]) => k && !v.link)
  const weak = entries.filter(([, v]) => !/^sha512-/.test(v.integrity ?? '')).map(([k]) => k)
  if (weak.length) throw new Error(`packages without a sha512 integrity in the lockfile: ${weak.join(', ')}`)
  const elsewhere = entries.filter(([, v]) => !(v.resolved ?? '').startsWith('https://registry.npmjs.org/')).map(([k, v]) => `${k} (${v.resolved})`)
  if (elsewhere.length) throw new Error(`packages not from https://registry.npmjs.org/: ${elsewhere.join(', ')}`)
  checked.push(`${pkg}@${version} integrity ${want} (registry = lockfile)`, `${Object.keys(lock.packages).length - 1} packages, each with an integrity`)
  sh('npm', ['ci', '--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund'], tmp)
  const sig = sh('npm', ['audit', 'signatures'], tmp)
  checked.push(`npm audit signatures: ${sig.trim().split('\n').filter(Boolean).join(' / ')}`)
  const dir = path.join(LOCKS_DIR, id)
  fs.mkdirSync(dir, { recursive: true })
  fs.copyFileSync(path.join(tmp, 'package.json'), path.join(dir, 'package.json'))
  fs.copyFileSync(path.join(tmp, 'package-lock.json'), path.join(dir, 'package-lock.json'))
  pin = { version, integrity: want, lockSha256: sha256(fs.readFileSync(path.join(dir, 'package-lock.json'))) }
} else {
  const src = entry.source
  const sums = (await fetchBuf(src.checksumsUrl(version))).toString('utf8')
  const vendor = new Map<string, string>()
  for (const l of sums.split('\n')) { const m = /^([0-9a-f]{64})\s+\*?(\S+)$/.exec(l.trim()); if (m) vendor.set(m[2]!, m[1]!) }
  const assets: Pin['assets'] = {}
  for (const platform of ['linux-x64', 'linux-arm64'] as const) {
    const url = src.assetUrl(version, platform)
    const name = url.split('/').pop()!
    const buf = await fetchBuf(url)
    const got = sha256(buf)
    if (vendor.get(name) !== got) throw new Error(`${name}: sha256 ${got}, the vendor's checksums file says ${vendor.get(name) ?? 'nothing'}`)
    checked.push(`${name} sha256 ${got} = the vendor's checksums file`)
    if (src.attestationRepo) {
      const file = path.join(tmp, name)
      fs.writeFileSync(file, buf)
      try {
        sh('gh', ['attestation', 'verify', file, '--repo', src.attestationRepo])
        checked.push(`${name}: GitHub artifact attestation verified (${src.attestationRepo})`)
      } catch (e) {
        throw new Error(`${name}: gh attestation verify failed: ${(e as { stderr?: string }).stderr ?? String(e)}`)
      }
    } else checked.push(`${name}: the vendor publishes no artifact attestation; checksums file only`)
    assets[platform] = { url, sha256: got }
  }
  pin = { version, assets }
}

const pins: Pins = fs.existsSync(PINS_FILE) ? JSON.parse(fs.readFileSync(PINS_FILE, 'utf8')) as Pins : {}
pins[id] = pin
fs.writeFileSync(PINS_FILE, JSON.stringify(Object.fromEntries(Object.entries(pins).sort(([a], [b]) => a.localeCompare(b))), null, 2) + '\n')
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`${id} ${version} pinned in ${path.relative(process.cwd(), PINS_FILE)}`)
for (const c of checked) console.log(`  checked: ${c}`)
