// Where the admin step-up is on (docs/decisions/20261213-admin-mfa-passkey-sms.md, which replaces
// docs/decisions/20261207-step-up-off-for-launch.md for hosted servers and self-installs that use a Trina broker):
// - a server we host: ALWAYS on. MYCEL_ADMIN_STEP_UP is ignored there (logged at start-up), so no hosted server can
//   drift to off and the hosting service sets nothing;
// - a self-install that uses a Trina broker (MYCEL_GOOGLE_DRIVE_BROKER_URL or MYCEL_SLACK_BROKER_URL, or the edition's
//   implicit Google broker default, integrations/google-drive/broker.ts selfInstalledDefault): on by default, because it
//   reaches Google data through our verified client; its operator may still set MYCEL_ADMIN_STEP_UP=off;
// - any other self-install: off by default; MYCEL_ADMIN_STEP_UP=on turns it on.
// Demo and developer servers stay off (auth/mfa.ts mfaOff).
//
// UNTIL THE NEW CARD AND PASSKEYS SHIP (plan docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md, PRs 2 to 4 go out
// in one release) these defaults are behind ADMIN_STEP_UP_DEFAULTS_LIVE: while it is false the 12-07 rule holds (on
// only where MYCEL_ADMIN_STEP_UP=on), so hosted admins never meet the old authenticator-first card. The PR that ships
// the card flips it.
//
// MYCEL_ADMIN_STEP_UP=off honoured on a server without any Trina broker also stops the edition's implicit self-install
// broker default (google-drive/broker.ts, stepUpOffHonoured): such a server never asks our console for anything.
// A leaf module (the environment and server.json only), so auth/mfa.ts and the broker code both read it.
import type { AppConfig } from '../app-config'
import { isHosted } from '../system/deployment'

type Env = Record<string, string | undefined>

const value = (env: Env): string => (env.MYCEL_ADMIN_STEP_UP ?? '').trim().toLowerCase()

/** The operator asked for it: MYCEL_ADMIN_STEP_UP=on (spaces and case ignored). */
export const stepUpOnAsked = (env: Env = process.env): boolean => value(env) === 'on'

/** The operator asked for it: MYCEL_ADMIN_STEP_UP=off (spaces and case ignored). */
export const stepUpOffAsked = (env: Env = process.env): boolean => value(env) === 'off'

const brokerSet = (raw: string | undefined): boolean => { const v = raw?.trim(); return !!v && v !== 'off' }

/** Why this server counts as using a Trina broker by its environment (hosted, or a broker variable), or null. */
export function trinaBrokerReason(cfg: AppConfig | Record<string, unknown>, env: Env = process.env): 'hosted' | 'google_broker' | 'slack_broker' | null {
  if (isHosted(cfg)) return 'hosted'
  if (brokerSet(env.MYCEL_GOOGLE_DRIVE_BROKER_URL)) return 'google_broker'
  if (brokerSet(env.MYCEL_SLACK_BROKER_URL)) return 'slack_broker'
  return null
}

/** MYCEL_ADMIN_STEP_UP=off on a server without any Trina broker: it also stops the implicit self-install Google broker
 * default (google-drive/broker.ts). Whether the step-up itself is on is stepUpServerState. */
export function stepUpOffHonoured(cfg: AppConfig | Record<string, unknown>, env: Env = process.env): boolean {
  return stepUpOffAsked(env) && trinaBrokerReason(cfg, env) === null
}

/** The defaults of docs/decisions/20261213-admin-mfa-passkey-sms.md are live (hosted always on, broker self-installs on
 * by default). false until the PR that ships the new first card and passkeys flips it (plan, "PR split"). */
export const ADMIN_STEP_UP_DEFAULTS_LIVE: boolean = false
let liveForTests: boolean | null = null
/** Tests only: run with the new defaults live (true), the 12-07 rule (false), or as built (null). */
export function setStepUpDefaultsLiveForTests(v: boolean | null): void { liveForTests = v }
export const stepUpDefaultsLive = (): boolean => liveForTests ?? ADMIN_STEP_UP_DEFAULTS_LIVE

/** Why the step-up is on or off on this server (before the demo, developer and test switches of auth/mfa.ts). */
export type StepUpWhy = 'hosted' | 'asked_on' | 'asked_off' | 'broker' | 'default_off'

/** Whether this server enforces the step-up, and why. `brokerDefault`: the server uses the edition's implicit Google
 * broker (google-drive/broker.ts selfInstalledDefault; asked lazily, it is not a leaf). */
export function stepUpServerState(cfg: AppConfig | Record<string, unknown>, env: Env = process.env, o: { brokerDefault?: () => boolean; live?: boolean } = {}): { on: boolean; why: StepUpWhy } {
  const v = value(env)
  if (!(o.live ?? stepUpDefaultsLive())) return v === 'on' ? { on: true, why: 'asked_on' } : { on: false, why: v === 'off' ? 'asked_off' : 'default_off' }
  if (isHosted(cfg)) return { on: true, why: 'hosted' }
  if (v === 'off') return { on: false, why: 'asked_off' }
  if (v === 'on') return { on: true, why: 'asked_on' }
  if (trinaBrokerReason(cfg, env) || o.brokerDefault?.()) return { on: true, why: 'broker' }
  return { on: false, why: 'default_off' }
}

/** The start-up line about the step-up and the variable: what they do here. null when nothing needs saying (on because
 * it was asked for, or off by default on a plain self-install with the variable unset). The server starts either way. */
export function stepUpOffNotice(cfg: AppConfig | Record<string, unknown>, env: Env = process.env, o: { brokerDefault?: () => boolean; live?: boolean } = {}): string | null {
  const v = value(env)
  const st = stepUpServerState(cfg, env, o)
  const odd = v && v !== 'on' && v !== 'off' ? `MYCEL_ADMIN_STEP_UP="${env.MYCEL_ADMIN_STEP_UP}" is not "off" or "on" and is ignored: ` : ''
  if (!(o.live ?? stepUpDefaultsLive())) {
    if (v === 'on') return null
    if (!v) return 'MYCEL_ADMIN_STEP_UP is not set: owners and admins reach the team\'s Google data without a second factor (the default for now); MYCEL_ADMIN_STEP_UP=on turns the step-up on'
    if (odd) return `${odd}the step-up stays off (the default for now); MYCEL_ADMIN_STEP_UP=on turns it on`
    const why = trinaBrokerReason(cfg, env)
    if (why) return `MYCEL_ADMIN_STEP_UP=off: the step-up is off (also the default for now); it does not stop the hosting service's brokers here: this server ${why === 'hosted' ? 'is hosted by the service' : why === 'google_broker' ? 'uses the hosting service for Google (MYCEL_GOOGLE_DRIVE_BROKER_URL)' : 'uses the hosting service for Slack (MYCEL_SLACK_BROKER_URL)'}`
    return 'MYCEL_ADMIN_STEP_UP=off: owners and admins open the admin pages without a second factor on this server; it also stops asking the hosting service for Google sign-in (the implicit self-install default)'
  }
  if (st.why === 'hosted') return v ? `MYCEL_ADMIN_STEP_UP="${env.MYCEL_ADMIN_STEP_UP}" is ignored: this server is hosted by the service, so owners and admins always confirm with a second factor before admin work` : null
  if (st.why === 'asked_off') {
    const why = trinaBrokerReason(cfg, env)
    return why
      ? `MYCEL_ADMIN_STEP_UP=off: owners and admins open the admin pages without a second factor on this server, although it uses the hosting service for ${why === 'google_broker' ? 'Google (MYCEL_GOOGLE_DRIVE_BROKER_URL)' : 'Slack (MYCEL_SLACK_BROKER_URL)'}; remove it to turn the step-up back on`
      : 'MYCEL_ADMIN_STEP_UP=off: owners and admins open the admin pages without a second factor on this server; it also stops asking the hosting service for Google sign-in (the implicit self-install default)'
  }
  if (st.why === 'broker') return `${odd}owners and admins confirm with a second factor before admin work: this server uses the hosting service's brokers (MYCEL_ADMIN_STEP_UP=off turns it off)`
  if (st.why === 'default_off') return odd ? `${odd}the step-up stays off on this server; MYCEL_ADMIN_STEP_UP=on turns it on` : null
  return null
}
