// The access_changed toast's words (QA audit 12-02 B4; docs/decisions/20261202-files-sharing-p1.md): the server sends,
// with the notice, each folder whose access changed by its name (a team project's folder by the project's name, the
// team root as '') and whether the person can open it now, can't any more, or opens it differently, and `self` when
// they made the change themselves. One sentence per kind of change, "You can now open the project “Quotes”."; nothing
// for `self` (the person who just made a project knows: their lists read again without a toast). An older server sends
// only the paths: the old sentence with them.
import type { ServerEventData } from '@mycel/shared/api'
import type { MessageKey, Params } from '../i18n'

type T = (key: MessageKey, params?: Params) => string
type Access = NonNullable<ServerEventData<'notice'>['access']>

/** At most this many places are named in one sentence; the rest are counted. */
const NAMED = 3

export function accessChangedText(t: T, access: Access | undefined, paths: string): string | null {
  if (!access) return paths ? t('notice.accessChanged', { paths }) : null
  if (access.self || !access.places.length) return null
  const place = (p: Access['places'][number]) => (p.name === '' ? t('notice.placeRoot') : t(p.project ? 'notice.placeProject' : 'notice.placeFolder', { name: p.name }))
  const sentence = (change: 'gained' | 'lost' | 'changed', key: MessageKey) => {
    const of = access.places.filter((p) => p.change === change)
    if (!of.length) return null
    const shown = of.slice(0, NAMED).map(place).join(t('rooms.nameSep'))
    const names = of.length > NAMED ? t('notice.placesMore', { names: shown, n: of.length - NAMED }) : shown
    return t(key, { names })
  }
  return [sentence('gained', 'notice.accessGained'), sentence('lost', 'notice.accessLost'), sentence('changed', 'notice.accessOther')].filter(Boolean).join(' ') || null
}
