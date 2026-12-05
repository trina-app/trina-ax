// The self-hosted off switch of the admin step-up (docs/decisions/20261205-admin-step-up-mfa.md): MYCEL_ADMIN_STEP_UP=off
// in the server's environment turns the second factor before the administrative interface off, but only on a server
// that uses no Trina broker of any kind: not hosted, no Google Drive / Google apps / Google sign-in broker
// (MYCEL_GOOGLE_DRIVE_BROKER_URL) and no Slack broker (MYCEL_SLACK_BROKER_URL). A server we host, or one that gets Google
// data or Slack through our hosting service, is in our CASA scope and keeps it on whatever the variable says (logged at
// start-up and shown in Admin › Sign-in methods). Honoured, it also stops the edition's implicit self-install broker
// default (google-drive/broker.ts selfInstalledDefault): such a server never asks our console for anything.
// A leaf module (the environment and server.json only), so auth/mfa.ts and the broker code both read it.
import type { AppConfig } from '../app-config'
import { isHosted } from '../system/deployment'

type Env = Record<string, string | undefined>

const value = (env: Env): string => (env.MYCEL_ADMIN_STEP_UP ?? '').trim().toLowerCase()

/** The operator asked for it: MYCEL_ADMIN_STEP_UP=off (spaces and case ignored). */
export const stepUpOffAsked = (env: Env = process.env): boolean => value(env) === 'off'

const brokerSet = (raw: string | undefined): boolean => { const v = raw?.trim(); return !!v && v !== 'off' }

/** Why this server counts as using a Trina broker (and so may not turn the step-up off), or null. */
export function trinaBrokerReason(cfg: AppConfig | Record<string, unknown>, env: Env = process.env): 'hosted' | 'google_broker' | 'slack_broker' | null {
  if (isHosted(cfg)) return 'hosted'
  if (brokerSet(env.MYCEL_GOOGLE_DRIVE_BROKER_URL)) return 'google_broker'
  if (brokerSet(env.MYCEL_SLACK_BROKER_URL)) return 'slack_broker'
  return null
}

/** The step-up is off on this server: asked for, on a server without any Trina broker. */
export function stepUpOffHonoured(cfg: AppConfig | Record<string, unknown>, env: Env = process.env): boolean {
  return stepUpOffAsked(env) && trinaBrokerReason(cfg, env) === null
}

/** The start-up line about the variable: honoured (and what that stops), ignored (and why), or not understood; null
 * when it is not set. The server starts either way. */
export function stepUpOffNotice(cfg: AppConfig | Record<string, unknown>, env: Env = process.env): string | null {
  const v = value(env)
  if (!v || v === 'on') return null
  if (v !== 'off') return `MYCEL_ADMIN_STEP_UP="${env.MYCEL_ADMIN_STEP_UP}" is not "off" or "on" and is ignored: owners and admins confirm with a second factor before the admin pages`
  const why = trinaBrokerReason(cfg, env)
  if (why) return `MYCEL_ADMIN_STEP_UP=off is ignored: this server ${why === 'hosted' ? 'is hosted by the service' : why === 'google_broker' ? 'uses the hosting service for Google (MYCEL_GOOGLE_DRIVE_BROKER_URL)' : 'uses the hosting service for Slack (MYCEL_SLACK_BROKER_URL)'}, so owners and admins keep the second factor before the admin pages`
  return 'MYCEL_ADMIN_STEP_UP=off: owners and admins open the admin pages without a second factor on this server; it also stops asking the hosting service for Google sign-in (the implicit self-install default)'
}
