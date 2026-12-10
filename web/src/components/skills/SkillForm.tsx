// A skill's short form (docs/DECISIONS.md "C. Onboarding: marketing skill pack and skill forms"): instead of a blank
// chat, the few facts the skill asks for (its metadata `inputs`, shared/src/api/skill-inputs.ts), some already filled
// in from the company profile. Running it starts a new chat with the ordinary skill command ("/<name>" and the
// values, lib/skillForm.ts), as if the person had typed it. A skill without a form gets one free text box.
//
// Opened from the Team skills page (a skill's run button, and /skills?run=<path>), from the "/" menu in the message
// box (there it fills the box instead: `onCompose`), and later from the welcome steps. Standalone: `onDone` after the
// chat started (default: open it), `onSkip` adds a quiet "Skip" button. The command runs by name, so a form whose
// name runs another skill for this person (a personal skill or another team skill with the same name) refuses to run
// and says which one is in the way.
//
// Short on purpose (one primary action, visible without scrolling on a phone): choice fields are chips, and fields
// marked `advanced` fold under "더 자세히 정하기" (still sent when filled, from the profile too).
//
// The one form a person lands on (docs/DECISIONS.md "W5": a member who joins through the invite, the owner's "'{skill}'
// 먼저 써 보기" at the end of the setup): a skill without fields starts its box with the skill's own example
// (shared skillExample: its metadata `example`, else the first request its description quotes), never over what the
// person typed; and while no AI answers this person (GET /api/me/ai-access) the run button's place holds the one
// connect / ask line the message box shows (AiAccessBanner: 내 AI 연결하기, 팀장에게 알리기, or the owner's AI 연결하기),
// so the form never runs into a failed answer. Filling the message box ("/" menu, `onCompose`) is unchanged.
import { prefilled } from '../../lib/provenance'
import clsx from 'clsx'
import { ChevronDown, Play } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { SKILL_INPUT_TEXT_MAX, SKILL_INPUT_VALUE_MAX, isChoice, skillExample, skillSummary, type SkillInfo, type SkillInput } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { useTeamPlace } from '../../lib/teamPlace'
import { composeSkillMessage, initialValues, loadPrefill, missingRequired, skillRunBy, formBase, withPrefill, type Prefill } from '../../lib/skillForm'
import { rememberChat } from '../../lib/teamAttach'
import { useLocale, useT } from '../../i18n'
import { useAiAccess } from '../../store/aiAccess'
import { useChats } from '../../store/chats'
import AiAccessBanner from '../chat/AiAccessBanner'
import { canChooseEngine, useMeStrict } from '../../store/session'
import { Button, ErrorNote, Field, Modal, Skeleton, inputCls } from '../ui'

type Props = {
  /** the skill's entry point (GET /api/skills `path`) */
  path: string
  /** the skill, when the caller has it: shown at once (the form still checks it against the person's list) */
  skill?: SkillInfo
  /** the chat started (default: it opens) */
  onDone?: (chatId: string) => void
  onSkip?: () => void
  /** the skip button's words (default "건너뛰기"; the welcome steps say "나중에 하기") */
  skipLabel?: string
  /** hand the message back instead of starting a chat (the message box's "/" menu) */
  /** fills the message box instead of running: the message and the app's words of it (lib/provenance.ts) */
  onCompose?: (message: string, written: string) => void
  /** the skill as the person's list has it, once that list loaded (the dialog names it by its title) */
  onSkill?: (skill: SkillInfo) => void
  /** false: no skill description above the fields (the welcome steps say what it does in their own heading) */
  description?: boolean
  /** the run button's words (default "실행"; the welcome steps say "광고 문구 만들기") */
  runLabel?: string
}

export function SkillForm({ path, skill: given, onDone, onSkip, skipLabel, onCompose, onSkill, description = true, runLabel }: Props) {
  const t = useT()
  const locale = useLocale()
  const place = useTeamPlace()
  const me = useMeStrict()
  const navigate = useNavigate()
  const send = useChats((s) => s.send)
  const [list, setList] = useState<SkillInfo[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [free, setFreeState] = useState('')
  const typed = useRef(new Set<string>())
  /** the company profile's values as loaded (what the form filled in: the app's words, lib/skillForm.ts formBase) */
  const prefillRef = useRef<Prefill>({})
  /** the free box as the person changed it (the skill's example never replaces that) */
  const freeTyped = useRef(false)
  const setFree = (v: string) => { freeTyped.current = true; setFreeState(v) }
  // no AI answers this person: the connect / ask line instead of 실행 (not for the "/" menu, which only fills the box)
  const ai = useAiAccess()
  useEffect(() => { if (!onCompose) void ai.load() }, [ai.load, onCompose])
  const noAi = !onCompose && ai.loaded && !ai.usable
  const [missing, setMissing] = useState<string[]>([])
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const formId = useId()

  // the skills this person can use: the form's own (by path; any other path is "not found") and the one "/<name>"
  // runs for them
  useEffect(() => {
    let live = true
    setList(null)
    setLoadError(null)
    api.call(API.listSkills).then((r) => live && setList(r.items), (e) => live && setLoadError(errorText(e, locale, t('error.network'))))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])
  const skill = list ? (list.find((s) => s.path === path) ?? null) : given
  useEffect(() => {
    if (list && skill) onSkill?.(skill)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list])
  const runs = list && skill ? skillRunBy(list, skill.name) : null
  const clash = runs && skill && runs.path !== skill.path ? runs : null
  // only once the list says which skill "/<name>" runs for this person (a skill passed in is shown before that)
  const ready = !!list && !clash

  // the company profile fills the fields that ask for it, unless the person already typed there
  const inputs = skill?.inputs ?? []
  // a skill without fields: its box starts with the skill's own example (what people can send as it is); the "/" menu
  // keeps an empty box (it fills the message box, where the person goes on writing)
  const example = skill && !skill.inputs?.length && !onCompose ? skillExample(skill) : null
  useEffect(() => {
    if (example && !freeTyped.current) setFreeState(example)
  }, [example])
  // choice fields start on their default (a pick the person already made stays)
  useEffect(() => {
    if (inputs.length) setValues((v) => ({ ...initialValues(inputs), ...v }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skill?.path, !!skill?.inputs])
  useEffect(() => {
    if (!inputs.some((i) => i.prefill)) return
    let live = true
    void loadPrefill(me.team.name).then((prefill) => { if (live) prefillRef.current = prefill; if (live && Object.keys(prefill).length) setValues((v) => withPrefill(inputs, prefill, v, typed.current)) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skill?.path, !!skill?.inputs])

  if (loadError && !skill) return <ErrorNote>{loadError}</ErrorNote>
  if (skill === undefined) return <Skeleton lines={4} />
  if (skill === null) {
    // a personal skill of the same name takes the team skill's place for this person (server/src/chat/skills.ts)
    const folder = /([^/]+)\/SKILL\.md$/.exec(path)?.[1]
    const mine = folder ? list?.find((s) => s.personal && s.name.normalize('NFC').toLowerCase() === folder.normalize('NFC').toLowerCase()) : undefined
    return <p className="text-sm text-muted" data-testid="skill-form-missing">{mine ? t('skillForm.shadowed', { name: mine.name }) : t('skillForm.notFound')}</p>
  }

  const set = (name: string, v: string) => {
    typed.current.add(name)
    setValues((cur) => ({ ...cur, [name]: v }))
    if (missing.includes(name) && v.trim()) setMissing((m) => m.filter((x) => x !== name))
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!ready) return
    const left = missingRequired(inputs, values)
    setMissing(left)
    if (left.length) {
      // a required field folded away opens the fold first
      if (inputs.some((i) => i.advanced && left.includes(i.name))) setMore(true)
      // the frame can come after the page (or a test's page) is gone: then there is nothing to focus
      const doc = document
      requestAnimationFrame(() => { if (globalThis.document === doc) doc.getElementById(`${formId}-${left[0]}`)?.focus() })
      return
    }
    const message = composeSkillMessage(skill.name, inputs, values, free)
    // the app's words of it: what the form started with (lib/provenance.ts); only the person's changes count as typed
    const written = formBase(skill.name, inputs, withPrefill(inputs, prefillRef.current, initialValues(inputs), new Set()), example ?? '')
    if (onCompose) { onCompose(message, written); return }
    setBusy(true)
    setError(null)
    try {
      const choose = canChooseEngine(me)
      const r = await send({ chatId: null, content: message, provenance: prefilled(written), attachments: [], author: { id: me.user.id, name: me.user.name }, projectId: null, engine: choose ? me.user.prefs.engine : undefined, model: choose ? me.user.prefs.model ?? null : undefined })
      rememberChat(me.user.id, r.chatId)
      if (onDone) onDone(r.chatId)
      else navigate(`/c/${r.chatId}`)
    } catch (err) {
      setError(errorText(err, locale, t('error.network')))
      setBusy(false)
    }
  }

  const field = (i: SkillInput) => {
    const error = missing.includes(i.name) ? t('skillForm.required') : null
    // a choice with a default is never empty: no "(선택)" on it
    const label = i.required || (isChoice(i) && i.default) ? i.label : t('skillForm.optional', { label: i.label })
    if (isChoice(i)) return <ChoiceField key={i.name} id={`${formId}-${i.name}`} input={i} label={label} value={values[i.name] ?? ''} error={error} onChange={(v) => set(i.name, v)} />
    const common = {
      id: `${formId}-${i.name}`,
      value: values[i.name] ?? '',
      placeholder: i.placeholder,
      required: i.required,
      onChange: (e: { target: { value: string } }) => set(i.name, e.target.value),
      'data-testid': `skill-input-${i.name}`,
    }
    return (
      <Field key={i.name} label={label} error={error}>
        {i.multiline
          ? <textarea {...common} rows={4} maxLength={SKILL_INPUT_TEXT_MAX} className={`${inputCls} h-auto min-h-16 resize-y py-2`} />
          : <input {...common} maxLength={SKILL_INPUT_VALUE_MAX} className={inputCls} />}
      </Field>
    )
  }
  const advanced = inputs.filter((i) => i.advanced)
  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-3" data-testid="skill-form" data-path={skill.path}>
      {description && skill.description && <p className="text-sm text-muted">{skillSummary(skill)}</p>}
      {loadError && <ErrorNote>{loadError}</ErrorNote>}
      {clash && <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn" data-testid="skill-form-clash">{t('skillForm.sameName', { name: skill.name, path: place(clash.path) })}</p>}
      {inputs.filter((i) => !i.advanced).map(field)}
      {advanced.length > 0 && (
        <div>
          <Button size="sm" variant="ghost" className="-ml-2.5" aria-expanded={more} aria-controls={`${formId}-more`} onClick={() => setMore((v) => !v)} data-testid="skill-form-more">
            {t('skillForm.more')} <ChevronDown size={14} className={clsx('transition', more && 'rotate-180')} aria-hidden />
          </Button>
          {more && (
            <div id={`${formId}-more`} className="mt-2 space-y-3" data-testid="skill-form-advanced">
              {advanced.map(field)}
            </div>
          )}
        </div>
      )}
      {!inputs.length && (
        <Field label={t('skillForm.request')}>
          <textarea value={free} onChange={(e) => setFree(e.target.value)} rows={3} maxLength={SKILL_INPUT_TEXT_MAX} placeholder={t('skillForm.requestHint')} className={`${inputCls} h-auto min-h-16 resize-y py-2`} data-testid="skill-input-free" />
        </Field>
      )}
      {!onCompose && <p className="text-xs text-faint">{t('skillForm.newChat')}</p>}
      {error && <ErrorNote>{error}</ErrorNote>}
      {noAi ? (
        // the one line the message box shows, in the run button's place (its own button connects or asks the owner)
        <div className="space-y-2 pt-1" data-testid="skill-form-no-ai">
          <AiAccessBanner />
          {onSkip && <Button variant="ghost" onClick={onSkip} data-testid="skill-form-skip">{skipLabel ?? t('skillForm.skip')}</Button>}
        </div>
      ) : (
        <div className="flex items-center justify-end gap-2 pt-1">
          {onSkip && <Button variant="ghost" className="mr-auto" onClick={onSkip} data-testid="skill-form-skip">{skipLabel ?? t('skillForm.skip')}</Button>}
          <Button type="submit" variant="primary" busy={busy} disabled={!ready} data-testid="skill-form-run">
            <Play size={14} aria-hidden /> {onCompose ? t('skillForm.fill') : (runLabel ?? t('skillForm.run'))}
          </Button>
        </div>
      )}
    </form>
  )
}

/** A choice field: its options as chips, one pick (radio buttons under the chips, so arrows and screen readers work as
 * for any radio group). An optional field without a default can be cleared by picking its chip again. */
function ChoiceField({ id, input, label, value, error, onChange }: { id: string; input: SkillInput & { options: NonNullable<SkillInput['options']> }; label: string; value: string; error: string | null; onChange: (v: string) => void }) {
  const errId = useId()
  const clearable = !input.required && !input.default
  return (
    <fieldset aria-describedby={error ? errId : undefined} data-testid={`skill-input-${input.name}`}>
      <legend className="mb-1.5 block text-label font-medium text-ink">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {input.options.map((o, n) => {
          const on = value === o.value
          return (
            <label
              key={o.value}
              className={clsx(
                'relative inline-flex min-h-9 cursor-pointer items-center rounded-full border px-3.5 text-sm transition has-focus-visible:ring-2 has-focus-visible:ring-accent',
                on ? 'border-accent bg-accent-soft font-medium text-accent-text' : 'border-line text-ink hover:bg-hover',
              )}
              data-testid={`skill-choice-${input.name}-${o.value}`}
              data-on={on || undefined}
            >
              <input
                type="radio"
                id={n === 0 ? id : undefined}
                name={id}
                value={o.value}
                checked={on}
                aria-invalid={error ? true : undefined}
                onChange={() => onChange(o.value)}
                onClick={() => { if (on && clearable) onChange('') }}
                className="sr-only"
              />
              {o.label}
            </label>
          )
        })}
      </div>
      {error && <span id={errId} role="alert" className="mt-1 block text-xs text-danger">{error}</span>}
    </fieldset>
  )
}

/** The form in a dialog (Team skills page, /skills?run=, "/" menu). The title names the skill as people read it (its
 * title, else the command people type: "/quote-maker 실행", as the Team skills row and the "/" menu name it, never
 * the folder name as words): from `skill` or the person's list once it loaded; until then nothing more than "스킬 실행" for a
 * bare path (a link after joining), so the folder name ("ad-copy") never flashes first. */
export function SkillFormDialog({ path, skill, onClose, onCompose }: { path: string; skill?: SkillInfo; onClose: () => void; onCompose?: (message: string, written: string) => void }) {
  const t = useT()
  const [loaded, setLoaded] = useState<SkillInfo | null>(null)
  // only the skill of this path (a dialog kept open while its path changes never shows the one before)
  const shown = (loaded?.path === path ? loaded : null) ?? skill
  return (
    <Modal open onClose={onClose} width={560} title={shown ? t('skillForm.title', { name: shown.title?.trim() && shown.title.trim() !== shown.name ? shown.title.trim() : `/${shown.name}` }) : t('skillForm.titlePlain')}>
      <SkillForm path={path} skill={skill} onSkill={setLoaded} onCompose={onCompose ? (m, w) => { onCompose(m, w); onClose() } : undefined} />
    </Modal>
  )
}
