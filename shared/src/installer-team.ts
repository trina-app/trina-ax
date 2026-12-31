// The team an installer was downloaded for, carried in its file name: `Trina-AX-1.2.3-mac-universal--acme.trina.app.dmg`
// (docs/decisions/20261231-app-sign-in.md). The team's pages add their host name to the download link (`?team=`), the website
// names the file, the desktop app reads the name. The file itself is the same for every team.
//
// Only a host name: never an invite, a code or a person. Anyone can rename a file or write a link, so it is only a
// suggestion: the app shows it before the sign-in and checks it like a typed address.
const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
/** between the installer's own name and the team; an installer's own name never has it */
export const INSTALLER_TEAM_MARK = '--'

/** A public host name as an installer's name can carry it (no port, no IP address, no single name), in lower case; else null. */
export function installerTeamHost(host: string): string | null {
  const h = host.toLowerCase()
  return HOST.test(h) ? h : null
}

/** The team's host out of an installer's file name or path, or null. `base`: the product's artifact name (Trina-AX). A
 * second download of the same file keeps it: Chrome and Edge add " (1)", Firefox "(1)", Safari "-2". */
export function installerTeam(file: string, base: string): string | null {
  const name = file.split(/[\\/]/).pop() ?? ''
  if (!name.toLowerCase().startsWith(`${base.toLowerCase()}-`)) return null
  const stem = name.replace(/\.(dmg|exe)$/i, '')
  const at = stem.indexOf(INSTALLER_TEAM_MARK)
  if (stem === name || at < 0) return null
  return installerTeamHost(stem.slice(at + INSTALLER_TEAM_MARK.length).replace(/\s*\(\d{1,4}\)$/, '').replace(/-\d{1,4}$/, ''))
}

/** The download page's address with this page's team, for a team at an ordinary https address; else as it is. */
export function downloadHrefForTeam(page: string, origin: string): string {
  try {
    const u = new URL(page), team = new URL(origin)
    const host = team.protocol === 'https:' && !team.port ? installerTeamHost(team.hostname) : null
    if (!host || u.protocol !== 'https:') return page
    u.searchParams.set('team', host)
    return u.href
  } catch {
    return page
  }
}
