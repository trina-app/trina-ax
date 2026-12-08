// The local helper the app carries (docs/decisions/20261208-app-sets-up-chrome-local.md): the already-built program of a
// published chrome-v<version> GitHub Release (chrome-extension/local, built and, for Windows, signed by
// .github/workflows/chrome-extension.yml), pinned by version, size and sha256 in native/chrome-local/helper.json. The
// dist:* scripts run this before electron-builder, which copies the files next to the app's program
// (electron-builder.config.ts extraFiles). No new build: the release files are never replaced once published, and a file
// whose size or sha256 differs stops the build.
//   bun scripts/chrome-local-fetch.ts mac|win|linux
//     → native-build/chrome-local/<platform>/trina-chrome[.exe]   (mac: darwin-arm64, darwin-x64; win: windows-x64;
//                                                                  linux: linux-x64, linux-arm64)
// MYCEL_CHROME_LOCAL_FROM=<folder>: the same files from that folder (by their release names) instead of the download;
// they are checked the same way.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const HERE = import.meta.dir
const DESKTOP = path.join(HERE, '..')
export const PIN_FILE = path.join(DESKTOP, 'native', 'chrome-local', 'helper.json')
const OUT = path.join(DESKTOP, 'native-build', 'chrome-local')

export const HELPER_PLATFORMS = ['darwin-arm64', 'darwin-x64', 'windows-x64', 'linux-x64', 'linux-arm64'] as const
export type HelperPlatform = typeof HELPER_PLATFORMS[number]
export interface HelperPin { version: string; release: string; files: Record<HelperPlatform, { asset: string; sha256: string; size: number }> }
export const SYSTEM_PLATFORMS: Record<'mac' | 'win' | 'linux', HelperPlatform[]> = { mac: ['darwin-arm64', 'darwin-x64'], win: ['windows-x64'], linux: ['linux-x64', 'linux-arm64'] }

/** the pin, checked: a chrome-v release of this repository, an exact version, every platform with a sha256 and a size */
export function readPin(text: string = fs.readFileSync(PIN_FILE, 'utf8')): HelperPin {
  const p = JSON.parse(text) as HelperPin
  if (!/^\d+\.\d+\.\d+$/.test(p.version)) throw new Error(`helper.json: bad version ${p.version}`)
  if (p.release !== `https://github.com/trina-app/trina-ax/releases/download/chrome-v${p.version}/`) throw new Error('helper.json: release must be the chrome-v<version> release of trina-app/trina-ax')
  for (const pl of HELPER_PLATFORMS) {
    const f = p.files?.[pl]
    if (!f || !/^[0-9a-f]{64}$/.test(f.sha256) || !(f.size > 0) || !/^[A-Za-z0-9._-]+$/.test(f.asset)) throw new Error(`helper.json: ${pl} needs an asset, a sha256 and a size`)
  }
  return p
}

/** where electron-builder takes a platform's file from */
export const outFile = (pl: HelperPlatform) => path.join(OUT, pl, pl.startsWith('windows') ? 'trina-chrome.exe' : 'trina-chrome')

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

async function fetchOne(pin: HelperPin, pl: HelperPlatform) {
  const f = pin.files[pl]
  const out = outFile(pl)
  if (fs.existsSync(out) && sha256(fs.readFileSync(out)) === f.sha256) return console.log(`chrome-local: ${pl} ${pin.version} already here`)
  const from = process.env.MYCEL_CHROME_LOCAL_FROM
  let bytes: Uint8Array
  if (from) bytes = fs.readFileSync(path.join(from, f.asset))
  else {
    let last: unknown
    for (let i = 1; ; i++) {
      try {
        const r = await fetch(`${pin.release}${f.asset}`, { redirect: 'follow' })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        bytes = new Uint8Array(await r.arrayBuffer())
        break
      } catch (e) {
        last = e
        if (i >= 3) throw new Error(`chrome-local: ${f.asset} could not be downloaded: ${String((last as Error)?.message ?? last)}`)
        await new Promise((r) => setTimeout(r, 5000 * i))
      }
    }
  }
  if (bytes.length !== f.size) throw new Error(`chrome-local: ${f.asset} is ${bytes.length} bytes, helper.json says ${f.size}`)
  const got = sha256(bytes)
  if (got !== f.sha256) throw new Error(`chrome-local: ${f.asset} sha256 ${got}, helper.json says ${f.sha256}`)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  const tmp = `${out}.${process.pid}.tmp`
  fs.writeFileSync(tmp, bytes, { mode: 0o755 })
  fs.renameSync(tmp, out)
  console.log(`chrome-local: ${pl} ${pin.version} (sha256 ${got})`)
}

if (import.meta.main) {
  const sys = process.argv[2] as keyof typeof SYSTEM_PLATFORMS
  if (!SYSTEM_PLATFORMS[sys]) { console.error('usage: bun scripts/chrome-local-fetch.ts mac|win|linux'); process.exit(2) }
  const pin = readPin()
  for (const pl of SYSTEM_PLATFORMS[sys]) await fetchOne(pin, pl)
}
