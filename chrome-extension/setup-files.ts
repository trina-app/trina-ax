// The release check for the standalone installers (docs/decisions/20261204-chrome-profile-auto-on.md): the popup and
// the guide of extension version X download `<file>` from the GitHub Release `chrome-vX`, so the store must never get
// version X while one of those files is missing (the walk of 2026-12-04: the guide waited forever on a file that was not
// there). Run by the Chrome extension workflow before the store upload:
//
//   bun chrome-extension/setup-files.ts <version>      (GH_TOKEN, GITHUB_REPOSITORY)
//
// Fails (exit 1) when a file of LOCAL_SETUP_FILES is not an asset of the release. The trina.app redirect the Terminal
// command uses (`curl … trina.app/chrome/<version>/install.sh`) is checked too, as a warning only: it is the website's.
import { execFileSync } from 'node:child_process'
import { CHROME_LOCAL_INSTALL_BASE, CHROME_RELEASE_REPO, LOCAL_SETUP_FILES } from '../shared/src/chrome-local-files'

/** the files of LOCAL_SETUP_FILES the release lacks (pure: tests/unit/chrome-local-setup.test.ts) */
export function missingSetupFiles(version: string, assets: string[]): string[] {
  const have = new Set(assets)
  return LOCAL_SETUP_FILES(version).filter((f) => !have.has(f))
}

async function main() {
  const version = process.argv[2] ?? ''
  if (!/^\d+\.\d+\.\d+$/.test(version)) { console.error('usage: bun chrome-extension/setup-files.ts <version>'); process.exit(2) }
  const repo = process.env.GITHUB_REPOSITORY || CHROME_RELEASE_REPO
  const out = execFileSync('gh', ['release', 'view', `chrome-v${version}`, '--repo', repo, '--json', 'assets', '--jq', '.assets[].name'], { encoding: 'utf8' })
  const missing = missingSetupFiles(version, out.split('\n').map((s) => s.trim()).filter(Boolean))
  if (missing.length) {
    console.error(`::error::the release chrome-v${version} lacks ${missing.join(', ')}: the popup of this version would download nothing`)
    process.exit(1)
  }
  console.log(`✓ chrome-v${version} holds every installer file (${LOCAL_SETUP_FILES(version).length})`)
  // the Terminal command's short address (the website's redirect): a warning, the popup does not use it
  const url = `${CHROME_LOCAL_INSTALL_BASE}/${version}/install.sh`
  const r = await fetch(url, { method: 'HEAD', redirect: 'follow' }).catch(() => null)
  if (!r?.ok) console.log(`::warning::${url} answers ${r?.status ?? 'nothing'}: the Terminal command of this version does not work until the trina.app redirect is fixed`)
  else console.log(`✓ ${url} reaches the release`)
}

if (import.meta.main) void main()
