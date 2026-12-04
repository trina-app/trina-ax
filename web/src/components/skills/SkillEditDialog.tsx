// "Edit" / "Suggest edit" in a skill row's "…" menu (docs/decisions/20261130-team-skill-edit-suggestions.md): the
// skill's text files (SKILL.md first; pictures stay as they are), one text box for the file picked, its header (name,
// description, settings) kept as it is and out of sight. Someone who may
// change the skill saves at once: a new version, with their own "what changed" line or, left empty, one Trina writes
// from the changes. Anyone else (never a guest) sends it as a suggestion with one line why: it waits until someone who
// manages the skill applies or declines it, and they hear back either way. The server says which (GET /api/skills/edit).
import { useEffect, useState } from 'react'
import type { SkillEditDraft } from '@mycel/shared/api'
import { SKILL_EDIT_LIMITS } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { useLocale, useT } from '../../i18n'
import { skillsChanged } from '../../store/live'
import { toast } from '../../store/ui'
import { Button, ErrorNote, Field, Modal, Skeleton, inputCls } from '../ui'

/** A skill file's header (name, description, settings: what the AI and the app read, never edited here) and the
 * instructions after it, which people edit. */
export function splitHeader(text: string): { head: string; body: string } {
  // the blank lines right after the header go with it, so the box starts at the first line of instructions (QA 12-03
  // #32); saved back as they were
  const m = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n(?:[ \t]*\r?\n)*|$)/.exec(text)
  return m ? { head: m[0], body: text.slice(m[0].length) } : { head: '', body: text }
}

export function SkillEditDialog({ path, name, onClose }: { path: string; name: string; onClose: () => void }) {
  const t = useT()
  const locale = useLocale()
  const [draft, setDraft] = useState<SkillEditDraft | null>(null)
  // each text file's instructions as edited (a file's header stays as it is: `heads`)
  const [texts, setTexts] = useState<Record<string, string>>({})
  const [heads, setHeads] = useState<Record<string, string>>({})
  const [file, setFile] = useState('')
  const [line, setLine] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    api.call(API.skillEditDraft, { query: { path } }).then(
      (d) => {
        if (!live) return
        setDraft(d)
        const parts = d.files.flatMap((f) => (f.text === null ? [] : [[f.path, splitHeader(f.text)] as const]))
        setTexts(Object.fromEntries(parts.map(([p, x]) => [p, x.body])))
        setHeads(Object.fromEntries(parts.map(([p, x]) => [p, x.head])))
        setFile(d.files.find((f) => f.text !== null)?.path ?? '')
      },
      (e) => live && setError(errorText(e, locale, t('error.network'))),
    )
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])
  const textFiles = draft?.files.filter((f) => f.text !== null) ?? []
  const others = (draft?.files.length ?? 0) - textFiles.length
  const full = (p: string) => (heads[p] ?? '') + (texts[p] ?? '')
  const changed = textFiles.filter((f) => full(f.path) !== f.text)
  const save = !!draft?.canChange
  const suggest = !save && !!draft?.canSuggest
  const ready = !!changed.length && (save || !!line.trim())
  const send = async () => {
    if (!draft) return
    setBusy(true)
    setError(null)
    const body = { path: draft.path, baseVersion: draft.version, files: changed.map((f) => ({ path: f.path, text: full(f.path), ...(f.sha256 ? { baseSha256: f.sha256 } : {}) })), note: line.trim() }
    try {
      if (save) {
        const v = await api.call(API.saveSkillEdit, { body })
        toast({ level: 'success', text: t('skillEdit.saved', { n: v.number }) })
      } else {
        await api.call(API.suggestSkillEdit, { body })
        toast({ level: 'success', text: t('skillEdit.sent') })
      }
      skillsChanged.emit()
      onClose()
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
      setBusy(false)
    }
  }
  const title = draft && !save ? t('skillEdit.titleSuggest', { name }) : t('skillEdit.titleEdit', { name })
  // who reviews it, by name (QA 12-03 #32); an older server, or nobody named: the sentence without names
  const rv = draft?.reviewers
  const who = rv?.names.length
    ? rv.names.length === 1 && !rv.more ? rv.names[0]!
      : rv.names.length === 1 ? t('fileShare.peopleMore', { a: rv.names[0]!, n: rv.more })
        : rv.more ? t('skillEdit.reviewersMore', { a: rv.names[0]!, b: rv.names[1]!, n: rv.more })
          : t('fileShare.peopleTwo', { a: rv.names[0]!, b: rv.names[1]! })
    : null
  // a file by its own name; its folder inside the skill only when two files share a name
  const fileLabel = (p: string) => {
    const base = p.slice(p.lastIndexOf('/') + 1)
    return textFiles.filter((f) => f.path.slice(f.path.lastIndexOf('/') + 1) === base).length > 1 ? p : base
  }
  return (
    <Modal
      open
      onClose={onClose}
      width={720}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
          {(save || suggest) && (
            <Button variant="primary" busy={busy} disabled={!ready || busy} onClick={() => void send()} data-testid="skill-edit-send">
              {save ? t('skillEdit.save') : t('skillEdit.send')}
            </Button>
          )}
        </>
      }
    >
      {!draft && !error && <Skeleton lines={6} />}
      {draft && !save && !suggest && <p className="text-sm text-muted" data-testid="skill-edit-cannot">{t('skillEdit.cannot')}</p>}
      {draft && (save || suggest) && (
        <div className="space-y-3" data-testid="skill-edit" data-mode={save ? 'save' : 'suggest'}>
          {suggest && <p className="text-sm text-muted" data-testid="skill-edit-reviewers">{who ? t('skillEdit.suggestDescWho', { who }) : t('skillEdit.suggestDesc')}</p>}
          {textFiles.length > 1 && (
            <Field label={t('skillEdit.file')}>
              <select className={inputCls} value={file} onChange={(e) => setFile(e.target.value)} data-testid="skill-edit-file">
                {textFiles.map((f) => (
                  <option key={f.path} value={f.path}>
                    {full(f.path) !== f.text ? `${fileLabel(f.path)} •` : fileLabel(f.path)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label={t('skillEdit.text')}>
            <textarea
              className={`${inputCls} h-auto min-h-64 resize-y py-2 font-mono text-label max-md:min-h-52`}
              value={texts[file] ?? ''}
              onChange={(e) => { const v = e.target.value; setTexts((x) => ({ ...x, [file]: v })) }}
              maxLength={SKILL_EDIT_LIMITS.fileChars}
              spellCheck={false}
              aria-label={fileLabel(file)}
              data-testid="skill-edit-text"
            />
          </Field>
          {others > 0 && <p className="text-xs text-faint">{t('skillEdit.otherFiles', { n: others })}</p>}
          <Field label={save ? t('skillEdit.what') : t('skillEdit.why')} hint={save ? t('skillEdit.whatHint') : undefined}>
            <input className={inputCls} value={line} onChange={(e) => setLine(e.target.value)} maxLength={SKILL_EDIT_LIMITS.line} placeholder={save ? undefined : t('skillEdit.whyPlaceholder')} data-testid="skill-edit-line" />
          </Field>
        </div>
      )}
      {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
    </Modal>
  )
}
