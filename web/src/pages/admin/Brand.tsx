// Admin › Brand (docs/decisions/20261209-artifacts-brand-kit.md; the artifacts design §5 and §10.6): the team's brand
// kit, one per team: the logo, the main and second colour, the font, the theme and the footer. Every slide, document
// and dashboard the AI makes, and the files people download, are drawn with it. Before the first save the server fills
// it from the company profile and the team logo, and the page says so; the admin checks it and presses Save.
// The second tab, Templates, lists the team's own templates saved from artifacts (BrandTemplates.tsx).
//
// Grouped setting cards (the calmer chrome's rhythm: 14px rows, 13px muted lines, the control on the right) beside a
// live preview of a cover slide, a numbers slide and a document's first page, drawn from the same tokens the outputs use
// (shared/src/brand-tokens.ts brandTokens), recomputed as the admin edits. On a phone the preview follows the cards.
import { lazy, Suspense, useId } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, API } from '../../lib/api'
import { useT } from '../../i18n'
import { Spinner, TabPanel, Tabs } from '../../components/ui'
import { AdminPageHeader, Loadable, useLoad } from './common'
import { BrandForm } from '../../components/brand/BrandForm'

const BrandTemplates = lazy(() => import('./BrandTemplates'))

/** Two tabs (`?tab=templates`): the brand kit, and the team's own templates (BrandTemplates.tsx, artifacts phase 2) */
export default function Brand() {
  const t = useT()
  const [params, setParams] = useSearchParams()
  const panels = useId()
  const tab = params.get('tab') === 'templates' ? 'templates' : 'kit'
  return (
    <div data-testid="admin-brand">
      <AdminPageHeader
        title={t('admin.brand')}
        desc={tab === 'templates' ? t('teamTemplates.admin.desc') : t('brand.intro')}
        testId="brand-header"
        controls={
          <Tabs
            segmented
            value={tab}
            onChange={(v) => setParams(v === 'templates' ? { tab: 'templates' } : {}, { replace: true })}
            panels={panels}
            items={[{ id: 'kit', label: t('brand.tab.kit') }, { id: 'templates', label: t('brand.tab.templates') }]}
            label={t('admin.brand')}
          />
        }
      />
      <TabPanel base={panels} value={tab}>
        {tab === 'templates' ? <Suspense fallback={<Spinner />}><BrandTemplates /></Suspense> : <BrandKitTab />}
      </TabPanel>
    </div>
  )
}

function BrandKitTab() {
  const state = useLoad(() => api.call(API.adminBrand), [])
  return (
    <Loadable state={state} lines={8}>
      {(d) => <BrandForm data={d} onSaved={(next) => state.setData(next)} reload={state.reload} />}
    </Loadable>
  )
}
