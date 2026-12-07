// Turning subscription sharing on (one Claude or ChatGPT plan answering for the whole team): one ask, the provider-terms
// warning, wherever it is turned on: Admin › Team settings' switch and the welcome step's subscription ways
// (docs/decisions/20261206-api-key-first-default.md: off for new teams, the owner's opt-in). The yes is the
// acknowledgement the server needs (acknowledgedSharedSubscriptionRisk). Plain words and a plain button (launch walk s16):
// a terms reminder, not a destructive action.
import { translate, useLocaleStore } from '../i18n'
import { confirmDialog } from '../components/ui'

export function confirmSharedSubscriptions(): Promise<boolean> {
  const t = (k: Parameters<typeof translate>[1]) => translate(useLocaleStore.getState().locale, k)
  return confirmDialog({ title: t('credentials.sharedRiskTitle'), body: t('credentials.sharedRiskWarning'), confirm: t('credentials.sharedRiskConfirm') })
}
