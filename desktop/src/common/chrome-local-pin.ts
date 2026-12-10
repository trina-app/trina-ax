// The local helper the app sets up (docs/decisions/20261208-app-sets-up-chrome-local.md): the app carries no program,
// only this pin of a published chrome-v<version> GitHub Release (chrome-extension/local, built and, for Windows, signed
// by .github/workflows/chrome-extension.yml): per system and processor the release file's name, size and sha256
// (native/chrome-local/helper.json, bundled into the app's code, so the signed app holds it). main/chrome-local.ts
// downloads only the one file this computer needs and runs nothing that does not match. Release files are never
// replaced once published. Pure: no Electron.
import { SOURCE_CODE } from '@mycel/shared/source'
import PIN_JSON from '../../native/chrome-local/helper.json'

export const HELPER_PLATFORMS = ['darwin-arm64', 'darwin-x64', 'windows-x64', 'linux-x64', 'linux-arm64'] as const
export type HelperPlatform = typeof HELPER_PLATFORMS[number]
export interface HelperFile { asset: string; sha256: string; size: number }
export interface HelperPin { version: string; release: string; files: Record<HelperPlatform, HelperFile> }

/** the pin, checked: a chrome-v release of this repository, an exact version, every platform with a sha256 and a size */
export function readPin(raw: unknown = PIN_JSON): HelperPin {
  const p = raw as HelperPin
  if (!p || typeof p.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(p.version)) throw new Error('helper.json: bad version')
  // this repository's (SOURCE_CODE: an edition names its own), never another's
  if (p.release !== `${SOURCE_CODE.repository}/releases/download/chrome-v${p.version}/`) throw new Error('helper.json: release must be the chrome-v<version> release of this repository')
  for (const pl of HELPER_PLATFORMS) {
    const f = p.files?.[pl]
    if (!f || !/^[0-9a-f]{64}$/.test(f.sha256) || !(Number.isInteger(f.size) && f.size > 0) || !/^[A-Za-z0-9._-]+$/.test(f.asset)) throw new Error(`helper.json: ${pl} needs an asset, a sha256 and a size`)
  }
  return p
}

/** this computer's file (Windows: x64 only; Windows on Arm runs the x64 program), or null on another system */
export function helperPlatform(platform: string = process.platform, arch: string = process.arch): HelperPlatform | null {
  const a = arch === 'arm64' ? 'arm64' : 'x64'
  if (platform === 'darwin') return `darwin-${a}`
  if (platform === 'win32') return 'windows-x64'
  if (platform === 'linux') return `linux-${a}`
  return null
}
