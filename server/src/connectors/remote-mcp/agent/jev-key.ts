// The decision model's (Jev by TypeSafe) API key, a team secret. Stored like the voice input key
// (credentials/speech-key.ts): encrypted with the credentials vault (AES-256-GCM, AAD "mycel-cred-v1|company-agent.jev|
// typesafe-api-key", credentials/vault.ts) in the settings table under an internal dot key that the team settings never
// return. No response, log line or audit entry holds it: the audit says "set" or "removed" only.
import type { AppContext } from '../../../context'
import { getSetting, setSetting } from '../../../admin/settings'
import { audit } from '../../../admin/audit'
import { credentialsOf } from '../../../credentials/store'
import type { Database } from 'bun:sqlite'
import { VaultError, type Vault } from '../../../credentials/vault'

export const JEV_KEY_SETTING = 'companyAgent.jevKey'
export const JEV_KEY_ID = 'company-agent.jev'
export const JEV_KEY_KIND = 'typesafe-api-key'

interface Stored { enc: string; keyVersion: number; updatedAt: string }

const stored = (ctx: AppContext): Stored | null => {
  const v = getSetting<Stored>(ctx.db, JEV_KEY_SETTING)
  return v && typeof v.enc === 'string' && typeof v.keyVersion === 'number' ? v : null
}

export const jevKeySet = (ctx: AppContext): boolean => stored(ctx) !== null

export function setJevKey(ctx: AppContext, key: string, actor: string): void {
  const k = key.trim()
  if (!k) throw new Error('empty key')
  const { enc, keyVersion } = credentialsOf(ctx).vault.encrypt(JEV_KEY_ID, JEV_KEY_KIND, { key: k })
  setSetting(ctx.db, JEV_KEY_SETTING, { enc, keyVersion, updatedAt: new Date().toISOString() } satisfies Stored)
  audit(ctx.db, { actor, action: 'company_agent.jev_key', target: null, detail: { key: 'set' } })
}

export function deleteJevKey(ctx: AppContext, actor: string): void {
  const had = ctx.db.query('DELETE FROM settings WHERE key = ?').run(JEV_KEY_SETTING).changes > 0
  if (had) audit(ctx.db, { actor, action: 'company_agent.jev_key', target: null, detail: { key: 'removed' } })
}

/** The key in clear for one call, or null (none saved, or it no longer decrypts: layer 2 then has no decision). */
export function readJevKey(ctx: AppContext): string | null {
  const s = stored(ctx)
  if (!s) return null
  try {
    const v = credentialsOf(ctx).vault.decrypt(JEV_KEY_ID, JEV_KEY_KIND, s.enc, s.keyVersion) as { key?: unknown }
    return typeof v?.key === 'string' && v.key ? v.key : null
  } catch (e) {
    if (e instanceof VaultError) return null
    throw e
  }
}

/** credentials-rekey (credentials/rekey.ts): the key encrypted again under `next`, like rekeySpeechKey. */
export function rekeyJevKey(db: Database, from: Vault, next: Vault): { versions: number[]; write: () => void } {
  const s = getSetting<Stored>(db, JEV_KEY_SETTING)
  if (!s || typeof s.enc !== 'string' || typeof s.keyVersion !== 'number') return { versions: [], write: () => {} }
  let value: unknown
  try { value = from.decrypt(JEV_KEY_ID, JEV_KEY_KIND, s.enc, s.keyVersion) } catch { return { versions: [s.keyVersion], write: () => {} } }
  const { enc, keyVersion } = next.encrypt(JEV_KEY_ID, JEV_KEY_KIND, value)
  return { versions: [keyVersion], write: () => setSetting(db, JEV_KEY_SETTING, { ...s, enc, keyVersion }) }
}
