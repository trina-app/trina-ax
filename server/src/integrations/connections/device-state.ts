// An app on the computer, per device (docs/decisions/20261201-device-facts-phase0.md, migration 475): what each of its
// owner's computers last found when it checked or ran it. The connection's own row says one state for the person; a
// failure on one computer used to overwrite another's "Connected" (2026-12-01: Aside failed on Windows, the Mac then
// showed "not installed"). Here each computer writes only its own row, and the connection's row stays connected while
// any computer is. Device keys and names come from the window's display facts (realtime/hub.ts): never an access check.
import type { Database } from 'bun:sqlite'
import { deviceKey, deviceName, type DeviceFacts, type DeviceOs } from '@mycel/shared/device'
import type { IntegrationDeviceState } from '@mycel/shared/api'

export interface DeviceStateRow { integration_id: string; device_key: string; device_name: string; os: string | null; status: 'connected' | 'error' | 'needs_auth'; reason: string | null; checked_at: string }

/** at most this many devices per connection (the oldest go): a person's computers, not a log */
const MAX_DEVICES = 10

export function deviceStates(db: Database, integrationId: string): DeviceStateRow[] {
  try { return db.query('SELECT * FROM integration_device_state WHERE integration_id = ? ORDER BY checked_at DESC').all(integrationId) as DeviceStateRow[] } catch { return [] }
}

/** The device's own row among `rows`: by its key; a desktop app that says its computer's id also matches the row its
 * system wrote before it did ("os:windows" from an older app on the same computer). */
export function stateOf(rows: readonly DeviceStateRow[], f: DeviceFacts | null | undefined): DeviceStateRow | undefined {
  if (!f) return undefined
  const key = deviceKey(f)
  return rows.find((r) => r.device_key === key) ?? (f.computer ? rows.find((r) => r.device_key === `os:${f.os ?? 'unknown'}`) : undefined)
}

/** Write this device's state. The row its system wrote before it said its id is replaced (one computer, one row). */
/** `onlineKeys`: the person's devices online now (realtime/hub.ts devicesOf): a row of the same system and name under
 * another computer id that is not online is this computer's from before its id was made again (a reinstall), and goes. */
export function writeDeviceState(db: Database, integrationId: string, f: DeviceFacts, status: DeviceStateRow['status'], reason: string | null, at: string, onlineKeys: ReadonlySet<string> = new Set()): void {
  const key = deviceKey(f)
  try {
    db.transaction(() => {
      if (f.computer) db.query('DELETE FROM integration_device_state WHERE integration_id = ? AND device_key = ?').run(integrationId, `os:${f.os ?? 'unknown'}`)
      if (f.computer) {
        const same = db.query("SELECT device_key FROM integration_device_state WHERE integration_id = ? AND device_key != ? AND substr(device_key, 1, 2) = 'c:' AND os IS ? AND device_name = ?").all(integrationId, key, f.os, deviceName(f)) as { device_key: string }[]
        for (const r of same) if (!onlineKeys.has(r.device_key)) db.query('DELETE FROM integration_device_state WHERE integration_id = ? AND device_key = ?').run(integrationId, r.device_key)
      }
      db.query(`INSERT INTO integration_device_state (integration_id, device_key, device_name, os, status, reason, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(integration_id, device_key) DO UPDATE SET device_name = excluded.device_name, os = excluded.os, status = excluded.status, reason = excluded.reason, checked_at = excluded.checked_at`)
        .run(integrationId, key, deviceName(f), f.os, status, reason, at)
      db.query(`DELETE FROM integration_device_state WHERE integration_id = ? AND device_key NOT IN (SELECT device_key FROM integration_device_state WHERE integration_id = ? ORDER BY checked_at DESC LIMIT ${MAX_DEVICES})`).run(integrationId, integrationId)
    })()
  } catch { /* the table is ours alone: a failed write leaves the connection's own row as before */ }
}

/** Another device than `f` found it working: the connection's own row stays connected. */
export const connectedElsewhere = (rows: readonly DeviceStateRow[], f: DeviceFacts): boolean => {
  const mine = stateOf(rows, f)
  return rows.some((r) => r !== mine && r.device_key !== deviceKey(f) && r.status === 'connected')
}

/** What the API shows: each computer's state, the reason's code only (its words are the page's, text.ts). */
export const deviceStatesView = (rows: readonly DeviceStateRow[], words: (reason: string | null) => string | null): IntegrationDeviceState[] =>
  rows.map((r) => ({ key: r.device_key, name: r.device_name, os: (r.os ?? null) as DeviceOs | null, status: r.status, reason: r.reason ? r.reason.split(':')[0] || null : null, error: r.reason ? words(r.reason) : null, checkedAt: r.checked_at }))
