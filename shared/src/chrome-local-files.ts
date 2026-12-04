// The standalone installers' names and addresses (docs/decisions/20261202-chrome-local-installer.md), apart from
// chrome-local.ts so the release check (chrome-extension/setup-files.ts) runs without `bun install`. Pure, no imports
// but product.ts.
import { PRODUCT } from './product'

/** Where the setup command and its files live: a redirect to the immutable assets of the GitHub Release
 * `chrome-v<version>` (docs/RELEASE-CI.md section 16). Each extension version shows the command of its own version. */
export const CHROME_LOCAL_INSTALL_BASE = 'https://trina.app/chrome'
export const CHROME_LOCAL_UNINSTALL_URL = `${CHROME_LOCAL_INSTALL_BASE}/uninstall`
/** The one command the person pastes into Terminal (Mac) */
export const localSetupCommand = (version: string) => `curl -fsSL ${CHROME_LOCAL_INSTALL_BASE}/${version}/install.sh | sh`

/** The installer files of a release (docs/decisions/20261202-chrome-local-installer.md), by system */
export type SetupSystem = 'mac' | 'win' | 'deb' | 'rpm'
export function localSetupFile(version: string, sys: SetupSystem, arch: 'x64' | 'arm64' = 'x64'): string {
  switch (sys) {
    case 'mac': return `${PRODUCT.artifactBase}-Chrome-Setup-${version}.dmg`
    case 'win': return `${PRODUCT.artifactBase}-Chrome-Setup-${version}.exe`
    case 'deb': return `trina-chrome_${version}_${arch === 'arm64' ? 'arm64' : 'amd64'}.deb`
    case 'rpm': return `trina-chrome-${version}-1.${arch === 'arm64' ? 'aarch64' : 'x86_64'}.rpm`
  }
}
/** The GitHub repository whose Release `chrome-v<version>` holds the installers (the guide asks GitHub's API for the
 * file before it downloads it: a missing file says so at once) */
export const CHROME_RELEASE_REPO = 'trina-app/trina-ax'
export const localReleaseApi = (version: string) => `https://api.github.com/repos/${CHROME_RELEASE_REPO}/releases/tags/chrome-v${version}`
export const localReleaseFileUrl = (version: string, file: string) => `https://github.com/${CHROME_RELEASE_REPO}/releases/download/chrome-v${version}/${file}`
/** every installer file a release must hold (the popup offers one of them per system; the release check reads this) */
export const LOCAL_SETUP_FILES = (version: string): string[] => [
  localSetupFile(version, 'mac'), localSetupFile(version, 'win'),
  localSetupFile(version, 'deb', 'x64'), localSetupFile(version, 'deb', 'arm64'),
  localSetupFile(version, 'rpm', 'x64'), localSetupFile(version, 'rpm', 'arm64'),
  'install.sh',
]
export const localSetupUrl = (version: string, file: string) => `${CHROME_LOCAL_INSTALL_BASE}/${version}/${file}`
