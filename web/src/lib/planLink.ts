// The plan link a refusal or the plan card shows (docs/AGENTS/plan/20261222-0012-contact-led-upgrade.md). A team that
// pays gets the console's plan page with its own words ("Manage plan", "Choose a plan", "See plans"). A Free team's
// server names the website's contact page instead (server/src/system/limits.ts planLink): paid plans start with a
// conversation, so the link says "Talk to us" and opens the page in the person's language, whatever language the
// server wrote it in.
import { contactPageUrl, isContactPageUrl } from '@mycel/shared/contact-page'
import type { MessageKey } from '../i18n'

export function planLinkOf(url: string, locale: string, label: MessageKey): { href: string; label: MessageKey; contact: boolean } {
  return isContactPageUrl(url) ? { href: contactPageUrl(locale), label: 'plan.talkToUs', contact: true } : { href: url, label, contact: false }
}
