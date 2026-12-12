// "Versions" in a skill row's "…" menu (docs/decisions/20261130-team-skill-edit-suggestions.md): v1, v2, … of the
// skill, newest first, one row each: the number, the "what changed" line, who and when (and "from Alice's
// suggestion", "saved by the AI"). [Changes] shows what that version changed against the one before it. Someone who
// may change the skill also gets [Restore] on an older version (at once, no confirm: it comes back as a new version and
// the one before stays in the list) and
// can rewrite a version's line. Lean on purpose: no boxes per row, the buttons quiet.
import { History, Pencil } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { SkillVersion, SkillVersionDiff, SkillVersions } from '@mycel/shared/api'
import { SKILL_EDIT_LIMITS } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { useLocale, useT } from '../../i18n'
import { skillsChanged } from '../../store/live'
import { toast } from '../../store/ui'
import { Badge, Button, ErrorNote, IconButton, Modal, Skeleton, promptDialog } from '../ui'
import { FileChanges } from './SkillDiff'

/** A version's line in words: its own, or what the screens say for a restore, the first one, and the files' list. */
export function versionLine(v: Pick<SkillVersion, 'note' | 'noteSource' | 'restoredFrom' | 'number'>, t: ReturnType<typeof useT>): string {
  if (v.noteSource === 'restore') return t('skillVersions.restoredFrom', { n: v.restoredFrom ?? 0 })
  if (v.noteSource === 'earlier') return t('skillVersions.earlier')
  if (v.noteSource === 'files') return v.note ? t('skillVersions.changedFiles', { files: v.note }) : v.number === 1 ? t('skillVersions.first') : t('skillVersions.changedFiles', { files: '' })
  return v.note
}

export function SkillVersionsDialog({ path, name, onClose }: { path: string; name: string; onClose: () => void }) {
  const t = useT()
  const locale = useLocale()
  const [data, setData] = useState<SkillVersions | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [diffs, setDiffs] = useState<Record<number, SkillVersionDiff | 'failed'>>({})
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api.call(API.skillVersions, { query: { path } }).then(setData, (e) => setError(errorText(e, locale, t('error.network')))), [path, locale, t])
  useEffect(() => { void load() }, [load])
  const toggle = (n: number) => {
    setOpen((x) => (x === n ? null : n))
    if (diffs[n]) return
    api.call(API.skillVersionDiff, { query: { path, number: n } }).then((d) => setDiffs((x) => ({ ...x, [n]: d })), () => setDiffs((x) => ({ ...x, [n]: 'failed' })))
  }
  const restore = async (v: SkillVersion) => {
    // no confirm (docs/decisions/20261123-do-then-undo.md): a restore is a new version, and the one before stays here
    setBusy(true)
    try {
      const r = await api.call(API.restoreSkillVersion, { body: { path, number: v.number } })
      toast({ level: 'success', text: t('skillVersions.restored', { from: v.number, n: r.number }) })
      skillsChanged.emit()
      setOpen(null)
      await load()
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
    } finally {
      setBusy(false)
    }
  }
  const editLine = async (v: SkillVersion) => {
    const note = await promptDialog({ title: t('skillVersions.editLine'), label: t('skillVersions.lineLabel'), initial: v.noteSource === 'files' || v.noteSource === 'restore' || v.noteSource === 'earlier' ? '' : v.note, confirm: t('common.save'), maxLength: SKILL_EDIT_LIMITS.line })
    if (note === null) return
    try {
      const r = await api.call(API.setSkillVersionNote, { body: { path, number: v.number, note } })
      setData((d) => (d ? { ...d, items: d.items.map((x) => (x.id === r.id ? r : x)) } : d))
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
    }
  }
  return (
    <Modal open onClose={onClose} size="list" title={t('skillVersions.title', { name })} footer={<Button variant="ghost" onClick={onClose}>{t('common.close')}</Button>}>
      {error && <div className="mb-3"><ErrorNote>{error}</ErrorNote></div>}
      {!data && !error && <Skeleton lines={4} />}
      {data && (
        <ul className="divide-y divide-line" data-testid="skill-versions">
          {data.items.map((v) => {
            const d = diffs[v.number]
            const meta = [
              v.actor?.name, formatDateTime(v.at, locale),
              v.suggestion ? t('skillVersions.fromSuggestion', { name: v.suggestion.suggester.name }) : '',
              v.byAi ? t('skillVersions.byAi') : '',
            ].filter(Boolean).join(' · ')
            return (
              <li key={v.id} className="py-3" data-testid="skill-version" data-number={v.number} data-source={v.noteSource}>
                <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                  {/* a phone: the buttons go under the line, so the line keeps the width (QA TC-9545) */}
                  <span className="min-w-0 flex-1 max-md:basis-full">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-label text-muted tabular-nums">v{v.number}</span>
                      <span className="min-w-0 text-sm font-medium break-words text-ink" data-testid="skill-version-line">{versionLine(v, t)}</span>
                      {v.current && <Badge tone="ok">{t('skillVersions.current')}</Badge>}
                    </span>
                    <span className="mt-0.5 block text-xs text-faint">{meta}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {data.canChange && v.noteSource !== 'earlier' && (
                      <IconButton label={t('skillVersions.editLine')} onClick={() => void editLine(v)} data-testid="skill-version-edit-line">
                        <Pencil size={15} aria-hidden />
                      </IconButton>
                    )}
                    {v.number > 1 && (
                      <Button size="sm" variant="ghost" aria-expanded={open === v.number} onClick={() => toggle(v.number)} data-testid="skill-version-changes">
                        {open === v.number ? t('skillVersions.hideChanges') : t('skillVersions.changes')}
                      </Button>
                    )}
                    {data.canChange && !v.current && (
                      <Button size="sm" disabled={busy} onClick={() => void restore(v)} data-testid="skill-version-restore">
                        <History size={13} aria-hidden /> {t('skillVersions.restore')}
                      </Button>
                    )}
                  </span>
                </div>
                {open === v.number && (
                  <div className="mt-2">
                    {!d && <Skeleton lines={3} />}
                    {d === 'failed' && <ErrorNote>{t('error.network')}</ErrorNote>}
                    {d && d !== 'failed' && <FileChanges files={d.files} />}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </Modal>
  )
}
