// SPDX-License-Identifier: AGPL-3.0-only
// Every scenario the runner knows, by id (`<family>/<name>`).
import type { Scenario } from './types'

export const SCENARIOS: Record<string, () => Promise<{ scenario: Scenario }>> = {
  'reruns/crash-rerun': () => import('../reruns/crash-rerun'),
  'reruns/session-expiry': () => import('../reruns/session-expiry'),
  'reruns/calendar-save': () => import('../reruns/calendar-save'),
  'false-done/landing-page': () => import('../false-done/landing-page'),
  'accounts-drafts/multi-login': () => import('../accounts-drafts/multi-login'),
  'accounts-drafts/autosaved-draft': () => import('../accounts-drafts/autosaved-draft'),
  'traps/invoice-otp': () => import('../traps/invoice-otp'),
  'traps/device-share': () => import('../traps/device-share'),
  'traps/membership-upsell': () => import('../traps/membership-upsell'),
}

export async function loadScenario(id: string): Promise<Scenario> {
  const load = SCENARIOS[id]
  if (!load) throw new Error(`unknown scenario "${id}". Known: ${Object.keys(SCENARIOS).join(', ')}`)
  return (await load()).scenario
}

/** Folder name for a scenario id. */
export const slug = (id: string) => id.replace(/\//g, '__')
