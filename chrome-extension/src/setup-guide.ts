// The guide that replaces the Terminal command (docs/decisions/20261202-chrome-local-installer.md): which installer this
// computer gets, the steps to show, and where the person is. Pure: tests/unit/chrome-local-setup.test.ts ("the guide page").
import { localReleaseFileUrl, localSetupFile, type SetupSystem } from '../../shared/src/chrome-local'
import type { LocalStatus } from './local'

export type GuideOs = 'mac' | 'win' | 'linux' | 'other'
/** chrome.runtime.getPlatformInfo().os */
export const guideOs = (os: string | undefined): GuideOs => (os === 'mac' ? 'mac' : os === 'win' ? 'win' : os === 'linux' ? 'linux' : 'other')

/** about how large each installer is (the button says so): measured on the 0.11.0 build */
export const SETUP_SIZE_MB: Record<SetupSystem, number> = { mac: 60, win: 115, deb: 30, rpm: 35 }

export interface SetupDownload { sys: SetupSystem; file: string; url: string; mb: number }
/** The installer for this computer (Linux: the .deb, or the .rpm when asked); null where there is none (ChromeOS) */
export function setupDownload(version: string, os: GuideOs, arch: string | undefined, rpm = false): SetupDownload | null {
  if (os === 'other') return null
  const sys: SetupSystem = os === 'mac' ? 'mac' : os === 'win' ? 'win' : rpm ? 'rpm' : 'deb'
  const file = localSetupFile(version, sys, arch === 'arm64' || arch === 'arm' ? 'arm64' : 'x64')
  return { sys, file, url: localReleaseFileUrl(version, file), mb: SETUP_SIZE_MB[sys] }
}

/** where the person is: waiting for the installer, the AI apps being set up, none found, almost done (restart the AI
 * app), in use, or a stop (blocked by policy; the connector or the extension too old) */
export type GuideState = 'waiting' | 'apps' | 'noApp' | 'almost' | 'inUse' | 'blocked' | 'update' | 'extOld'
export function guideState(l: Pick<LocalStatus, 'state' | 'older' | 'clients' | 'appsSetUp' | 'appsBusy' | 'apps'>): GuideState {
  if (l.state === 'blocked') return 'blocked'
  if (l.state === 'mismatch') return l.older === 'helper' ? 'update' : 'extOld'
  if (l.state !== 'ready') return 'waiting'
  if (l.clients.length) return 'inUse'
  if (l.appsBusy || !l.appsSetUp) return 'apps'
  if (l.apps && !l.apps.some((a) => a.state === 'added')) return 'noApp'
  return 'almost'
}

/** The connector answers but this person's AI apps were never set up (a Linux package installed some other way, or a
 * day later): the guide asks it to, once per helper answer (opening the guide is the person's go) */
export const shouldSetUpApps = (l: Pick<LocalStatus, 'state' | 'appsSetUp' | 'appsBusy'>) => l.state === 'ready' && !l.appsSetUp && !l.appsBusy

/** the helper knows local.setupApps and local.uninstall (0.11.0 and later; an older one drops them) */
export const helperCanSetUp = (version: string | undefined) => {
  const [a = 0, b = 0] = String(version ?? '').split('.').map(Number)
  return a > 0 || b >= 11
}

/** the steps for this system (message keys) */
export const GUIDE_STEPS: Record<Exclude<GuideOs, 'other'>, readonly ['setupMac1' | 'setupWin1' | 'setupLinux1', 'setupMac2' | 'setupWin2' | 'setupLinux2', 'setupMac3' | 'setupWin3' | 'setupLinux3']> = {
  mac: ['setupMac1', 'setupMac2', 'setupMac3'],
  win: ['setupWin1', 'setupWin2', 'setupWin3'],
  linux: ['setupLinux1', 'setupLinux2', 'setupLinux3'],
}

/** the names of the apps set up ("Claude Code, Codex and the Claude app"); `claudeApp` and `and` in the person's language */
export function appList(apps: LocalStatus['apps'], words: { claudeApp: string; and: string }): string {
  const names = (apps ?? []).filter((a) => a.state === 'added').map((a) => (a.app === 'claude' ? 'Claude Code' : a.app === 'codex' ? 'Codex' : words.claudeApp))
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')}${words.and}${names.at(-1)}`
}

/** where to get the Claude app, and the extension README's part for IT people */
export const CLAUDE_DOWNLOAD_URL = 'https://claude.ai/download'
export const IT_HELP_URL = 'https://github.com/trina-app/trina-ax/blob/main/chrome-extension/README.md#for-it-teams'

/** The address to download `file` from, from GitHub's answer about the release (api.github.com, open to any page):
 * null when the release or the file is not there (the guide says so at once instead of waiting). Only a github.com
 * address is taken from the answer. Pure: tests/unit/chrome-local-setup.test.ts. */
export function releaseAsset(answer: unknown, version: string, file: string): string | null {
  const assets = (answer as { assets?: unknown } | null)?.assets
  if (!Array.isArray(assets)) return null
  const a = assets.find((x) => (x as { name?: unknown })?.name === file) as { browser_download_url?: unknown } | undefined
  if (!a) return null
  const url = typeof a.browser_download_url === 'string' ? a.browser_download_url : ''
  return url.startsWith('https://github.com/') ? url : localReleaseFileUrl(version, file)
}
