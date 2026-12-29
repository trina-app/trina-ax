// "스킬로 제안" (docs/DECISIONS.md "팀 스킬 관리"): from an answer in my chat or a file in my own folder. The suggestion
// waits on the server (not in skills/) until someone who manages the chosen skills folder registers it or turns it
// down; they are told, and so am I when it is reviewed. A name a team or group skill already has: the dialog says so
// and offers to send it as an edit to that skill instead (its text replaces the skill's instructions, the header stays;
// docs/decisions/20261130-team-skill-edit-suggestions.md).
import { useEffect, useState } from 'react'
import { SKILL_EDIT_LIMITS, type SkillSuggestionSource, type SkillsOverview } from '@mycel/shared/api'
import { api, API, errorText } from '../lib/api'
import { useLocale, useT } from '../i18n'
import { useFolderWords } from '../lib/folderLabels'
import { skillPlaceWords } from '../lib/skillPlaces'
import { skillsChanged } from '../store/live'
import { toast } from '../store/ui'
import { Button, Field, Modal, inputCls } from './ui'

/** A Markdown text with a skill header ("---\nname: …\ndescription: …\n---") split into its parts. */
export function splitSkillText(text: string): { name: string; description: string; body: string } {
  const m = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!m) return { name: '', description: '', body: text }
  const field = (k: string) => new RegExp(`^${k}\\s*:\\s*(.*)$`, 'mi').exec(m[1]!)?.[1]?.trim().replace(/^(["'])(.*)\1$/, '$2') ?? ''
  return { name: field('name'), description: field('description'), body: text.slice(m[0].length) }
}

/** `text` with its skill header kept and what follows it replaced by `body` (server skills/suggestions.ts withBody). */
export function withBody(text: string, body: string): string {
  const m = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  const head = m ? m[0] : ''
  const tail = body.replace(/^\s*\n/, '')
  return `${head}${head && !head.endsWith('\n') ? '\n' : ''}${tail}${tail.endsWith('\n') ? '' : '\n'}`
}
const nameKey = (n: string) => n.normalize('NFC').trim().toLowerCase().replace(/[\s_]+/g, '-')

/** A folder the dialog offers, said as the Team skills page says it: "Team skills" (› its folders), "<group> skills" by
 * the group's name now (`groups`: the overview's suggestGroups; its folder's name without it). */
export function suggestFolderWords(folder: string, groups: NonNullable<SkillsOverview['suggestGroups']>, t: ReturnType<typeof useT>, path: (p: string, sep?: string) => string): string {
  const group = groups[folder]
  return skillPlaceWords({ targetFolder: folder, ...(group ? { targetGroup: group } : {}) }, t, path)
}

/** `onSent`: after the suggestion (or the edit it became) was sent, before the dialog closes (a skill step's team offer
 * records it: chat/StepTeamOffer.tsx) */
export default function SuggestSkillDialog({ source, initialName = '', initialContent, onSent, onClose }: { source: SkillSuggestionSource; initialName?: string; initialContent?: string; onSent?: () => void; onClose: () => void }) {
  const t = useT()
  const locale = useLocale()
  const words = useFolderWords()
  const [folders, setFolders] = useState<string[] | null>(null)
  const [groups, setGroups] = useState<NonNullable<SkillsOverview['suggestGroups']>>({})
  const [folder, setFolder] = useState('skills')
  const [name, setName] = useState(initialName)
  const [description, setDescription] = useState('')
  const [content, setContent] = useState(initialContent ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // the team's and groups' skills, to tell a name that is taken
  const [skills, setSkills] = useState<{ path: string; name: string; title: string }[]>([])

  useEffect(() => {
    api.call(API.listSkills).then((r) => setSkills(r.items.filter((x) => !x.personal && !x.project).map((x) => ({ path: x.path, name: x.name, title: x.title?.trim() || x.name }))), () => {})
    api.call(API.skillsOverview).then(
      (o) => {
        setFolders(o.suggestFolders.length ? o.suggestFolders : ['skills'])
        setGroups(o.suggestGroups ?? {})
      },
      () => setFolders(['skills']),
    )
    // a file: its text (and its header, when it already is a skill file)
    if (source.kind === 'file' && initialContent === undefined) {
      api.call(API.content, { query: { path: source.path } }).then(
        (c) => {
          const s = splitSkillText(c.content ?? '')
          setContent(s.body)
          if (s.name) setName(s.name)
          if (s.description) setDescription(s.description)
        },
        (e) => setError(errorText(e, locale, t('error.network'))),
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const taken = name.trim() ? skills.find((x) => nameKey(x.name) === nameKey(name)) ?? null : null
  const asEdit = async () => {
    if (!taken) return
    setBusy(true)
    setError(null)
    try {
      const d = await api.call(API.skillEditDraft, { query: { path: taken.path } })
      const main = d.files.find((f) => f.path === 'SKILL.md') ?? d.files.find((f) => f.text !== null)
      if (!main || main.text === null) throw new Error(t('error.network'))
      await api.call(API.suggestSkillEdit, { body: { path: d.path, baseVersion: d.version, files: [{ path: main.path, text: withBody(main.text, content) }], note: (description.trim() || t('suggest.asEditNote')).slice(0, SKILL_EDIT_LIMITS.line) } })
      toast({ level: 'success', text: t('skillEdit.sent') })
      skillsChanged.emit()
      onSent?.()
      onClose()
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
      setBusy(false)
    }
  }
  const slash = name.includes('/')
  const ready = !!name.trim() && !slash && !!content.trim() && name.trim().length <= 60
  const send = async () => {
    setBusy(true)
    setError(null)
    try {
      await api.call(API.createSkillSuggestion, { body: { source, targetFolder: folder, name: name.trim(), description: description.trim(), content } })
      toast({ level: 'success', text: t('suggest.sent') })
      skillsChanged.emit()
      onSent?.()
      onClose()
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      width={620}
      title={t('suggest.title')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={busy} disabled={!ready} onClick={send} data-testid="suggest-send">
            {t('suggest.send')}
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="suggest-dialog">
        <p className="text-sm text-muted">{t('suggest.desc')}</p>
        <Field label={t('suggest.folder')}>
          <select className={inputCls} value={folder} onChange={(e) => setFolder(e.target.value)} data-testid="suggest-folder" disabled={!folders}>
            {(folders ?? ['skills']).map((f) => (
              // the place in words, as the Team skills page says it ("Team skills", "Design skills"); the path is sent
              <option key={f} value={f}>
                {suggestFolderWords(f, groups, t, words.path)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('suggest.name')} hint={t('suggest.nameHint')} error={slash ? t('suggest.nameSlash') : null}>
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} data-autofocus data-testid="suggest-name" />
        </Field>
        {taken && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warn-soft px-3 py-2" role="note" data-testid="suggest-same-name">
            <p className="min-w-0 flex-1 text-xs text-warn">{t('suggest.sameName', { name: taken.title })}</p>
            <Button size="sm" disabled={busy || !content.trim()} onClick={() => void asEdit()} data-testid="suggest-as-edit">{t('suggest.asEdit')}</Button>
          </div>
        )}
        <Field label={t('suggest.description')}>
          <input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} data-testid="suggest-description" />
        </Field>
        <Field label={t('suggest.content')}>
          <textarea className={`${inputCls} h-auto min-h-48 resize-y py-2 font-mono text-label`} value={content} onChange={(e) => setContent(e.target.value)} maxLength={16000} data-testid="suggest-content" />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger" data-testid="suggest-error">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
