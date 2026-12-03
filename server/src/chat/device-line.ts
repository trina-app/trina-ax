// "Device" in every turn (docs/decisions/20261201-device-facts-phase0.md): which device the person writes on, their
// other devices online, and when the previous message of theirs in this chat came from another device. Claude Code puts
// the platform and OS in every session's prompt; without this the AI took the Mac's paths for this Windows computer's,
// drove the Mac's Chrome from Windows without saying so, and guessed "not installed" for a program the app's own browser
// can never reach (2026-12-01). Facts only, from realtime/hub.ts (display facts: shared/src/device.ts).
import type { Database } from 'bun:sqlite'
import { APP_DOWNLOADS, PRODUCT } from '@mycel/shared'
import { deviceKey, deviceName, describeDevice, lacks, onPhone, sameDevice, DESKTOP_ABILITIES, type DeviceFacts } from '@mycel/shared/device'

export interface DevicePrompt {
  /** the device this message came from */
  current: DeviceFacts
  /** the person's other devices with a window open now (left out in a shared chat) */
  others: DeviceFacts[]
  /** the device of the person's previous message in this chat, when it was another one */
  changedFrom: DeviceFacts | null
  /** this answer has the desktop app's own browser (next to the chat, or as the profile "app") */
  appBrowser: boolean
}

/** What a turn keeps of its device (turns.device, migration 475): the facts as JSON. */
export const deviceColumn = (f: DeviceFacts) => JSON.stringify(f)

/** The device facts of a turns.device value, or null (none kept, or not readable). */
export function deviceOfColumn(v: string | null | undefined): DeviceFacts | null {
  if (!v) return null
  try {
    const f = JSON.parse(v) as DeviceFacts
    return f && typeof f === 'object' && typeof f.kind === 'string' ? f : null
  } catch { return null }
}

/** The device of the person's previous message in this chat (before `turnId`), when one was kept. */
export function previousDevice(db: Database, chatId: string, userId: string, turnId: string): DeviceFacts | null {
  try {
    const r = db.query('SELECT device FROM turns WHERE chat_id = ? AND user_id = ? AND id != ? AND device IS NOT NULL ORDER BY started_at DESC, rowid DESC LIMIT 1').get(chatId, userId, turnId) as { device: string | null } | null
    return deviceOfColumn(r?.device)
  } catch { return null }
}

/** Keep the turn's device (turns.device), for the next message's "device changed" note. */
export function keepTurnDevice(db: Database, turnId: string, f: DeviceFacts): void {
  try { db.query('UPDATE turns SET device = ? WHERE id = ?').run(deviceColumn(f), turnId) } catch { /* the note is only missing next time */ }
}

/** The changed-device note's device: another device than this one (shared/src/device.ts sameDevice), else null. */
export const changedFrom = (prev: DeviceFacts | null, now: DeviceFacts): DeviceFacts | null => (prev && !sameDevice(prev, now) ? prev : null)

/** The others, without this device and each once. */
export function otherDevices(all: readonly DeviceFacts[], now: DeviceFacts): DeviceFacts[] {
  const seen = new Set<string>([deviceKey(now)])
  const out: DeviceFacts[] = []
  for (const d of all) {
    const k = deviceKey(d)
    if (seen.has(k) || sameDevice(d, now)) continue
    seen.add(k)
    out.push(d)
  }
  return out.slice(0, 6)
}

const P = PRODUCT.displayName

/** The section ('' with no device). */
export function deviceSection(d: DevicePrompt | null | undefined): string {
  if (!d) return ''
  const f = d.current
  const lines = ['## Device']
  lines.push(`- This message came from ${describeDevice(f, P)}. When the user says "this computer", "here", "이 컴퓨터" or "여기", they mean ${onPhone(f) ? 'this phone' : 'this one'}.`)
  if (d.others.length) lines.push(`- Their other devices online now: ${d.others.map((o) => describeDevice(o, P)).join('; ')}. Use a device's name ("${deviceName(d.others[0]!)}") when you mean another one; never just "the other device".`)
  if (d.changedFrom) {
    lines.push(`- The device changed: their previous message in this chat came from ${describeDevice(d.changedFrom, P)}, not from this one. What earlier messages and tool results say about files on the computer, folder paths (such as /Users/… or C:\\Users\\…), installed programs and open browsers is about that device. Do not take it for this device's or run it here as if it were; when it matters, say which device it was on.`)
  }
  // abilities that differ by app version or system: said before anyone asks, never guessed afterwards
  if (f.kind === 'desktop' && d.appBrowser) {
    lines.push(`- The browser built into this desktop app (next to the chat) can never reach programs on this computer itself (addresses like localhost or 127.0.0.1). Pages that need such a program (Korean certificate and e-signature programs such as 공동인증서 managers, security keyboards, bank or tax plugins) cannot work there, even when the program is installed. When a page asks to install one, or says it is not installed or not running, do not tell the user it is not installed and do not ask them to install it again: say the app's browser cannot reach programs on the computer, and do that step in Chrome or Edge with the ${P} extension on this computer (one of their profiles here, if one is linked; else they can link one in Settings › AI browser).`)
    // (QA 0.32.1: tell the person plainly that updating the app is what lets it type passwords, in everyday words)
    if (lacks(f, 'passwords')) lines.push(`- This desktop app (${f.appVersion}) is older than ${DESKTOP_ABILITIES.passwords}: its own browser refuses to type into password fields. If a step needs a password or code, tell the user plainly, in everyday words and without version numbers or technical terms, that this desktop app needs an update before you can type passwords for them, and that it updates itself when it restarts once a newer version is out for this computer (never promise that one is out now). Meanwhile you can do the step in Chrome or Edge with the extension on this computer, or they can type it themselves in that browser.`)
  }
  // the web app or a phone: nothing here reaches a computer itself (re-QA 12-03 #58: "check my disk space" from the web
  // got steps for Windows, Mac and Linux and no way to the app that can do it)
  if (f.kind === 'web' || f.kind === 'phone') {
    // their desktop app open on a computer now: that one by name, else the download page
    const desk = d.others.find((o) => o.kind === 'desktop')
    const where = desk ? ` (open now on "${deviceName(desk)}")` : APP_DOWNLOADS.page ? ` with a link to ${APP_DOWNLOADS.page}` : ''
    lines.push(`- Nothing here reaches ${onPhone(f) ? 'a computer' : 'this computer'} itself (its disk, settings, programs or files). The ${P} desktop app on a computer can do that there with the user's OK: when they ask for it, say so in one line${where}. If they want to do it themselves, give the steps for ${onPhone(f) || !f.os ? 'their computer\'s system (ask which if it matters)' : 'this computer\'s system only'}.`)
  }
  if (f.kind === 'desktop' && lacks(f, 'chromeLink')) lines.push(`- Linking a Chrome, Edge or Brave profile from this desktop app needs a newer app (${DESKTOP_ABILITIES.chromeLink} or later). In this one, the user links a profile from the browser itself: install the ${P} extension there and press Connect in it.`)
  lines.push('- Never guess why something on a device failed (not installed, another computer, an old version): say what the result said, or what this section says.')
  // held-out run 2026-12-01: the AI promised "restart the app and it updates" for a Windows app whose system had no newer
  // release, and repeated version notes the question did not ask for
  lines.push('- Whether a newer app is released for a given system is not known here: never promise that restarting or updating brings a newer version; say the app updates itself when a newer version is out for that system. Mention other devices, versions or app limits only when they matter to what the user asked.')
  return lines.join('\n')
}
