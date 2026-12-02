// Which copy of the Mac app registers itself again with LaunchServices at start (main.ts `lsregister -f`), so the
// <scheme>:// links go to it. Only the installed app: a development or test copy (its own user data folder,
// MYCEL_DESKTOP_USER_DATA), a mounted installer or a build folder never does, or the Mac would start that copy for the
// links meant for the real app (audit 2026-12-02: a scratch copy of a signed release registered itself and took the
// links of the whole Mac). Windows and Linux register the installed program's fixed path (the installer's exe, the
// .deb's menu entry: ./linux.ts registersLinkHandler), so a copy elsewhere is not a question there.
import { resolve, sep } from 'node:path'

export interface HandlerStart {
  packaged: boolean
  env: Record<string, string | undefined>
}

/** a copy started with a user data folder of its own: a development run, a test, a scratch copy of a release */
export const ownDataFolder = (s: HandlerStart): boolean => !!s.env.MYCEL_DESKTOP_USER_DATA

/** The macOS app folders a person installs apps into (Finder's Applications, system-wide and their own). */
export function inApplications(bundle: string, home: string): boolean {
  const b = resolve(bundle)
  if (!b.endsWith('.app')) return false
  return [resolve('/Applications'), resolve(home, 'Applications')].some((dir) => b.startsWith(dir + sep))
}

/** macOS: register this bundle with LaunchServices again at start (`lsregister -f`), so links go to it: only a packaged
 * app installed in /Applications or ~/Applications, and never one with its own data folder. */
export function macRegistersBundle(s: HandlerStart & { bundle: string; home: string }): boolean {
  return s.packaged && !ownDataFolder(s) && inApplications(s.bundle, s.home)
}
