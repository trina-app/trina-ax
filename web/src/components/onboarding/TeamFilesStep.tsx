// 팀 파일 (docs/DECISIONS.md "W6 — Onboarding v6: 팀 파일 recommendations"; FLOW v6 §3): the owner picks a folder, the
// page lists its documents without reading them (lib/teamFiles.ts), the AI picks from names, folders, types, sizes and
// dates only (POST /api/onboarding/files/rank), the person confirms one checked list, and only then do the files go up.
//   F1 start: [폴더 고르기] (Chrome, Edge and the desktop app: the folder window with a handle; Safari, Firefox and the Mac
//      App Store build: <input webkitdirectory>), the hint for the folders the browser will not open (not in the desktop
//      app, which opens them), "파일 직접 올리기", "나중에 하기".
//   F2 looking: the count, then the AI's pick, [그만 보기] (the list so far, unticked).
//   F3 the list: the AI's top picks ticked with their reason word; "이미 있어요"; the personal-looking files (never sent to
//      the AI, never ticked by default; a ticked one says who will see it); "다른 파일도 보기" (search over 30 rows, the
//      50 MB line); "폴더 더 고르기" merges; "넣을 곳" only with more than one place; at most 100 ticked.
//   F4 uploading, F5 done: a folder upload run of the file screen (components/FolderUploads.tsx) tagged with the step, so
//      it goes on across pages and guards a reload; the step reopens on its newest run, never on F1. Hand-picked and
//      dropped files run the same way, skipping what is already there (no "(1)" copies). The run's first landed file
//      records 팀 파일 done on the server (POST /api/onboarding/files/landed), whoever of the owners and admins started it.
//   F6 the folder plan (OrganizeFiles.tsx, docs/DECISIONS.md "Setup 팀 파일: the AI proposes folders"): a run into 전사
//      공유 that ended without a failure is read and sorted ("읽고 정리하는 중… n/N"), proposed as folders, applied on
//      [이대로 정리]; nothing to sort ends on F5 as before. The start says so: "AI가 파일 내용을 읽고 정리해요".
// A phone has no folder: [파일 직접 올리기] only. The list, the AI's answer and the ticks live in this tab while it stays
// open (← 이전 and back, another page and back: no second AI call). The Files screen offers the same steps in a dialog to
// owners and admins while the team folder holds no file (TeamFilesEntry).
import clsx from 'clsx'
import { Check, CircleAlert, FolderOpen, FolderSearch, Loader2, Upload } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { create } from 'zustand'
import { SHARED_HOME, TEAM_FILES_LIMITS, teamHome, type TeamFileReason, type TreeResponse, type WelcomeProgress } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { answersFileInputs, desktop, isDesktop } from '../../lib/desktop'
import { onFolderUploadsForgotten, taggedRun, useRuns, type Run } from '../../lib/folderRuns'
import type { FolderPlan } from '../../lib/folderUpload'
import { formatSize, intlTag } from '../../lib/format'
import { baseName } from '../../lib/paths'
import { canPickHandle, canPickInput } from '../../lib/skillScan'
import { allPersonal, dirFromEntry, dirFromFiles, dirFromHandle, findAlready, findDocs, forAi, groupDocs, mergeDocs, newPicks, rankEntries, tick, walkFolder, type DirEntryLike, type DirHandleLike, type LocalDoc, type WalkDir } from '../../lib/teamFiles'
import { useFolderWords } from '../../lib/folderLabels'
import { teamReach, wantsTeam } from '../../lib/welcome'
import { currentLocale, t as tNow, useLocale, useT, type MessageKey } from '../../i18n'
import { useMeStrict } from '../../store/session'
import { toast } from '../../store/ui'
import { useWelcome } from '../../store/welcome'
import { useAiAccess } from '../../store/aiAccess'
import { retryFolderUpload, startFolderUpload, stopFolderUpload, useFolderUploadsSettled } from '../FolderUploads'
import { useTeamPrepared } from './TeamPrepared'
import { failedReason, FindWorkFiles, lookAgainOf, rememberRunDocs, type Carry } from './FindWorkFiles'
import { OpenAppLine } from './OpenAppLine'
import { cloudName, workFilesBridge, type CarriedFile } from '../../lib/workFiles'
import { hasResume, takeResume } from '../../lib/workFilesResume'
import { TickFold, TickRow, TickSearch } from './TickList'
import { beginOrganize, OrganizeView, organizeWanted, RESUMED, rememberLanded, resumeOrganize, useOrganize } from './OrganizeFiles'
import { HelpTip } from '../HelpTip'
import { Button, buttonClass, ErrorNote, Modal, useMediaQuery } from '../ui'
import { PhonePickButton, useDevicePick } from '../DevicePick'
import { storagePlansAction } from '../StoragePlansLink'

const L = TEAM_FILES_LIMITS
const TAG = 'welcome-files' as const
/** a group longer than this gets "파일 이름으로 찾기" */
const SEARCH_FROM = 30
/** rows drawn per group at most (the rest: found by name) */
const ROWS_SHOWN = 200
const quietLink = 'font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink disabled:opacity-50'

/** A folder the files can go to: the team's home first (shared/ since docs/DECISIONS.md "Team folder basics", which
 * everyone in the team sees; on a team that started before, its group's folder), then the other groups' folders. `id`:
 * the group's id, or 'shared'. `groupId`: the group whose members see it (null: everyone in the team). `name`: the
 * folder in words ("전사 공유", a group's name); `who`: who sees it ("Acme", a group's name). */
export interface Place { id: string; groupId: string | null; name: string; who: string; folder: string }

/** The team's home as a place (the welcome row's team group: teamHome). `teamName`: the team, for shared/'s audience.
 * No team group recorded (the team's start failed when 회사 소개 was left, or has not run): shared/, which every team
 * has from its first start (admin/folders.ts) and which needs no group, so the step is never left without a place. */
export function homePlace(team: WelcomeProgress['teamGroup'] | undefined, teamName: string, shared: string): Place {
  return !team || team.home === SHARED_HOME ? { id: SHARED_HOME, groupId: null, name: shared, who: teamName, folder: SHARED_HOME }
    : { id: team.id, groupId: team.id, name: team.name, who: team.name, folder: team.folder }
}

// ---------------------------------------------------------------- the step's state in this tab

type Note = 'noAi' | 'zero' | 'allPersonal' | null
interface Draft {
  /** what the step shows when it opens: its start, the list, its upload run, or Find work files on this computer (the
   * desktop app's look, FindWorkFiles.tsx) */
  screen: 'start' | 'list' | 'run' | 'computer'
  /** F2 in progress (kept across pages: a walk or the AI's pick goes on while the person is elsewhere) */
  phase: 'idle' | 'reading' | 'looking' | 'ranking'
  count: number
  docs: LocalDoc[]
  /** the AI's picks, best first (null: no AI answer) */
  picks: Map<string, TeamFileReason> | null
  note: Note
  already: Set<string>
  ticks: Set<string>
  /** what came ticked: the primary says "추천 N개 올리기" while the ticks are these */
  baseline: Set<string>
  cut: boolean
  tooBig: number
  /** the last pick held no document */
  empty: boolean
  /** the last pick was a folder macOS keeps the app out of (its name): said instead of "empty" (QA TC-049) */
  blocked: string | null
  placeId: string | null
}
const EMPTY: Draft = { screen: 'start', phase: 'idle', count: 0, docs: [], picks: null, note: null, already: new Set(), ticks: new Set(), baseline: new Set(), cut: false, tooBig: 0, empty: false, blocked: null, placeId: null }
const useDraft = create<Draft>(() => ({ ...EMPTY }))
const patch = (p: Partial<Draft>) => useDraft.setState(p)
/** moves on whenever a pick starts or is let go: an answer for an older one is dropped (no late answer) */
let generation = 0
/** moves on when the folder input answers (files or a cancel): a focus that comes after it changes nothing */
let inputAsk = 0
/** [그만 보기] while the folder input was read: its files, when they come, are not looked at */
let ignoreInput = false
let stopLooking = false
let rankAbort: AbortController | null = null
/** sign-out: nothing of the last person's folder stays */
onFolderUploadsForgotten(() => { generation++; rankAbort?.abort(); useDraft.setState({ ...EMPTY, already: new Set(), ticks: new Set(), baseline: new Set() }) })

/** "이미 있어요" reads the target folder through the file API (one listing per folder that is there). */
const listFolder = async (path: string) => {
  try {
    const out: { name: string; type: 'file' | 'folder'; size: number }[] = []
    let cursor: string | null = null
    do {
      const r: TreeResponse = await api.call(API.tree, { query: { path, ...(cursor ? { cursor } : {}) } })
      for (const e of r.entries) out.push({ name: e.name, type: e.type === 'folder' ? 'folder' : 'file', size: e.size ?? 0 })
      cursor = r.nextCursor
    } while (cursor && out.length < 5000)
    return out
  } catch {
    return null
  }
}

/** The files of the step's runs into `base`, by their path in it, that went or are on their way (not a failed one, nor one a
 * stopped run never sent). */
function inRuns(base: string): Map<string, number> {
  const out = new Map<string, number>()
  const s = useRuns.getState()
  for (const r of new Set([...s.runs.filter((x) => x.tag === TAG), ...(s.tagged[TAG] ? [s.tagged[TAG]!] : [])])) {
    if (r.view.base !== base) continue
    // what went or is going: a file a stopped run never sent is not taken
    const going = r.view.status === 'running'
    for (const row of r.run.rows()) if (row.state === 'done' || row.state === 'active' || (row.state === 'queued' && going)) out.set(row.rel.normalize('NFC'), row.size)
  }
  return out
}

/** The list's "이미 있어요": taken in the folder, or in a run of the step, with the same size. */
async function alreadyFor(docs: readonly LocalDoc[], base: string): Promise<Set<string>> {
  const there = await findAlready(docs, base, listFolder)
  const running = inRuns(base)
  for (const d of docs) if (running.get(`${d.pick}/${d.rel}`) === d.size) there.add(d.key)
  return there
}

/** A picked or dropped folder: walked (F2), then the AI's pick, then the list (F3). `add`: "폴더 더 고르기" (merged).
 * `picked`: it came from the folder window (the desktop app can tell why such a folder showed nothing). */
async function lookAt(dir: WalkDir, base: string, add: boolean, picked = false) {
  const g = ++generation
  stopLooking = false
  rankAbort?.abort()
  const before = useDraft.getState()
  patch({ phase: 'looking', count: before.docs.length && add ? before.docs.length : 0, empty: false, blocked: null })
  const walked = await walkFolder(dir, { stopped: () => stopLooking, onProgress: (n) => { if (g === generation) patch({ count: (add ? before.docs.length : 0) + n }) } })
  if (g !== generation) return
  const docs = add ? mergeDocs(before.docs, walked.docs) : walked.docs
  const tooBig = (add ? before.tooBig : 0) + walked.tooBig
  if (!walked.docs.length && !walked.stopped) {
    // not one entry: in the desktop app on a Mac, macOS privacy may keep the app out of it (Documents, Desktop,
    // Downloads after Don't Allow), which reads as an empty folder here; the app tells (a word, never the error's text)
    const blocked = picked && walked.walked === 0 ? await macBlockedFolder(dir.name) : null
    if (g !== generation) return
    // nothing here: the start again (or the list as it was) with "이 폴더엔 문서가 없어요", or why macOS blocked it
    patch({ phase: 'idle', empty: !blocked, blocked, ...(add && before.docs.length ? {} : { screen: 'start', tooBig: blocked ? 0 : walked.tooBig }) })
    return
  }
  const already = await alreadyFor(docs, base)
  if (g !== generation) return
  const keep = (s: ReadonlySet<string>) => new Set([...s].filter((k) => docs.some((d) => d.key === k) && !already.has(k)))
  const common = { docs, already, cut: (add && before.cut) || walked.cut, tooBig, phase: 'idle' as const, screen: 'list' as const, placeId: before.placeId }
  // [그만 보기] while it walked: the list so far, unticked, no AI
  if (walked.stopped || stopLooking) {
    patch({ ...common, ...unranked(add, before), ticks: keep(add ? before.ticks : new Set()), baseline: add ? keep(before.baseline) : new Set() })
    return
  }
  // everything is in the folder already: nothing to ask the AI about
  if (docs.every((d) => already.has(d.key))) {
    patch({ ...common, picks: null, note: null, ticks: new Set(), baseline: new Set() })
    return
  }
  // every file looks personal (an HR or finance owner picked 인사): nothing goes to the AI, that group opens
  if (allPersonal(docs, already)) {
    patch({ ...common, picks: null, note: 'allPersonal', ticks: keep(add ? before.ticks : new Set()), baseline: new Set() })
    return
  }
  patch({ phase: 'ranking', count: docs.length })
  const sent = forAi(docs.filter((d) => !already.has(d.key)))
  const { entries, keyOf } = rankEntries(sent)
  const ctl = new AbortController()
  rankAbort = ctl
  const timer = setTimeout(() => ctl.abort(), L.rankMs)
  let picks: Map<string, TeamFileReason> | null = null
  try {
    const r = entries.length ? await api.call(API.rankTeamFiles, { body: { entries }, signal: ctl.signal }) : { ai: 'done' as const, picks: [] }
    if (r.ai === 'done') picks = new Map(r.picks.flatMap((p) => { const k = keyOf.get(p.id); return k ? [[k, p.reason] as const] : [] }))
  } catch { picks = null } finally { clearTimeout(timer) }
  // a late answer (그만 보기, another pick, sign-out) is dropped
  if (g !== generation || ctl.signal.aborted) {
    if (g === generation) patch({ ...common, ...unranked(add, before), ticks: keep(add ? before.ticks : new Set()), baseline: add ? keep(before.baseline) : new Set() })
    return
  }
  // no answer for an added folder: the first folder's picks stay
  if (!picks && add && before.picks) {
    patch({ ...common, ...unranked(add, before), ticks: keep(before.ticks), baseline: keep(before.baseline) })
    return
  }
  const grouped = groupDocs(docs, picks, already)
  // the first pick: the AI's top ones ticked; another one keeps the person's ticks, its new picks unticked
  const ticks = add ? keep(before.ticks) : new Set(grouped.recommended.map((d) => d.key))
  const baseline = add ? keep(before.baseline) : new Set(ticks)
  patch({ ...common, picks, note: !picks ? 'noAi' : grouped.recommended.length ? null : 'zero', ticks, baseline })
}

/** The folder's name when the desktop app says macOS privacy keeps it out of that folder; null otherwise (a browser, an
 * older desktop app, Windows, an empty folder, no answer). */
async function macBlockedFolder(name: string): Promise<string | null> {
  const ask = desktop()?.folderProblem
  if (!ask) return null
  try {
    return (await ask(name)) === 'mac-blocked' ? name : null
  } catch {
    return null
  }
}

/** [그만 보기] while Safari or Firefox read the folder: the page stops waiting (files that still arrive are let go). */
function stopReading() {
  inputAsk++
  ignoreInput = true
  patch({ phase: 'idle' })
}

/** No AI answer for this pick: "AI 없이 살펴봤어요"; an added folder keeps the picks the list had (its new files under "다른
 * 파일도 보기", unticked). */
const unranked = (add: boolean, before: Draft): Pick<Draft, 'picks' | 'note'> => ({ picks: add ? before.picks : null, note: 'noAi' })

/** [그만 보기]: the walk stops (its list so far shows), or the AI's answer is let go. */
function stopNow() {
  stopLooking = true
  rankAbort?.abort()
}

/** The step's upload run into `base` (F4/F5). The first file that lands records 팀 파일 done, once per run. */
function startStepRun(plan: FolderPlan, base: string): Run {
  let reported = false
  // every landed path: the folder plan sorts them once the run is done (OrganizeFiles.tsx)
  const landed: string[] = []
  const run = startFolderUpload(plan, base, (view) => toast({ level: 'error', text: `${errorText(view.refusal, currentLocale(), tNow('error.network'))} ${tNow('files.folderUpload.stopped', { n: view.waiting })}`, ...storagePlansAction(view.refusal) }), {
    tag: TAG,
    onLanded: (path) => {
      landed.push(path)
      if (reported) return
      reported = true
      api.call(API.teamFilesLanded, { body: { path } }).then(
        (r) => { if (r.recorded && useWelcome.getState().loaded) void useWelcome.getState().load(true).catch(() => {}) },
        () => { reported = false },
      )
    },
  })
  rememberLanded(run.view.id, landed)
  patch({ screen: 'run' })
  return run
}

/** Hand-picked or dropped files: straight up (the person chose each), minus what is already there. */
async function sendPicked(files: readonly File[], base: string): Promise<{ skipped: number; cut: number; started: boolean }> {
  const taken = new Map<string, number>()
  for (const e of (await listFolder(base)) ?? []) if (e.type === 'file') taken.set(e.name.normalize('NFC'), e.size)
  for (const [rel, size] of inRuns(base)) if (!rel.includes('/')) taken.set(rel, size)
  const r = newPicks(files, taken)
  if (r.files.length) startStepRun({ files: r.files.map((f) => ({ rel: f.name.normalize('NFC'), file: f })), folders: [], unreadable: [], skipped: 0 }, base)
  return { skipped: r.skipped, cut: r.cut, started: r.files.length > 0 }
}

// ---------------------------------------------------------------- how this browser picks a folder

type FolderWindow = 'handle' | 'input' | null
/** Chrome, Edge and the desktop app (its folder window takes File System Access, docs/DECISIONS.md "W6 — Desktop"): the
 * folder window with a handle (read lazily). Safari, Firefox: the folder input. The Mac App Store build answers the
 * page's folder input with its own window and never opens the folder window. */
function folderWindow(): FolderWindow {
  if (answersFileInputs()) return canPickInput() ? 'input' : null
  if (canPickHandle()) return 'handle'
  return canPickInput() ? 'input' : null
}
type PickerWindow = { showDirectoryPicker?: (o: { id?: string; mode?: 'read' | 'readwrite'; startIn?: string }) => Promise<DirHandleLike> }
const windows = () => typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)

// ---------------------------------------------------------------- the step

export interface TeamFilesStepProps {
  progress: WelcomeProgress
  busy: boolean
  /** the primary once files went in ("다음: 도구 연결"): the caller's step plan names the next step */
  nextLabel: string
  onDone: (n: number) => void
  onSkip: () => void
  /** in the Files screen's dialog: no "나중에 하기" there, the primary closes */
  dialog?: boolean
}

export function TeamFilesStep({ progress, busy: stepBusy, nextLabel, onDone, onSkip, dialog }: TeamFilesStepProps) {
  const t = useT()
  const narrow = useMediaQuery('(max-width: 767.98px)')
  const how = folderWindow()
  const phone = narrow || how === null
  // the desktop app (Windows, the Mac app from the website) looks through Documents, Desktop and Downloads itself; the
  // owner's files still go to the team home (review Q3: no My files first for the owner)
  const computer = phone ? null : workFilesBridge(desktop())
  const team = progress.teamGroup
  const me = useMeStrict()
  const words = useFolderWords()
  const home = homePlace(team, me.team.name, words.name(SHARED_HOME, SHARED_HOME))
  // the team's start did not go through when 회사 소개 was left (that failure never holds the owner there): tried again
  // here, once, quietly; the files go to 전사 공유 either way (QA: step 4 had no picker, only "나중에 하기")
  useEffect(() => {
    if (!dialog && me.user.role === 'owner' && wantsTeam(useWelcome.getState().progress ?? progress)) void useWelcome.getState().setupTeam().catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const draft = useDraft()
  const run = useRuns((s) => s.tagged[TAG] ?? null)
  /** Look again from the run (F5): the files found on this computer that failed changed or gone, ticked again in a new
   * look; leaving that look goes back to the run */
  const [carry, setCarry] = useState<Carry | undefined>(undefined)
  const org = useOrganize()
  const runStatus = run?.view.status
  // a finished run that landed files in 전사 공유: the folder plan starts (once per run)
  useEffect(() => {
    if (organizeWanted(run)) void beginOrganize(run!, me.user.id)
  }, [run, runStatus, org.runId])
  // a plan the browser kept (a reload, another day): shown again, with no run of this tab behind it
  useEffect(() => { if (!taggedRun(TAG)) void resumeOrganize(me.user.id) }, [me.user.id])
  const resumed = !run && org.runId === RESUMED && (org.org.s === 'proposal' || org.org.s === 'result')
  const organizing = !!run && org.runId === run.view.id && (org.org.s === 'reading' || org.org.s === 'proposal' || org.org.s === 'result')
  // the team's home, and other groups' folders (Admin's folder list knows which folder is whose); with shared/ as the
  // home the team group's own folder is not offered (shared/ is the team's place: the same people and more)
  const [places, setPlaces] = useState<Place[]>(() => [home])
  useEffect(() => {
    let live = true
    void Promise.all([api.call(API.listGroups), api.call(API.listFolders)]).then(([groups, folders]) => {
      if (!live) return
      const other = groups.items.filter((g) => g.id !== team?.id).flatMap((g): Place[] => {
        const f = folders.items.find((x) => x.groupId === g.id && x.exists)
        return f ? [{ id: g.id, groupId: g.id, name: g.name, who: g.name, folder: f.path }] : []
      })
      setPlaces([home, ...other])
    }, () => {})
    return () => { live = false }
  }, [team?.id, home.id])
  const place = places.find((p) => p.id === draft.placeId) ?? places[0] ?? home
  const sharedName = words.name(SHARED_HOME, SHARED_HOME)
  const sorted = useSortedHere(place.id === SHARED_HOME)
  // no AI answers the person yet: the start says they pick the files themselves now (launch QA w13), not that AI picks
  const noAi = useNoAiHere()
  // back from "Restart <product>" on Find work files' Full Disk Access screen (lib/workFiles.ts saveResume): that screen
  // again, which goes on by itself once the app has the access
  const location = useLocation()
  useEffect(() => {
    if (computer && takeResume(me.user.id, 'team', location.pathname + location.search)) patch({ screen: 'computer', empty: false, blocked: null })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!computer, me.user.id, location.pathname, location.search])
  // the run is shown when the step opens with one and nothing else is under way here (F4/F5, never F1)
  useEffect(() => {
    const d = useDraft.getState()
    if (d.screen === 'start' && d.phase === 'idle' && taggedRun(TAG)) patch({ screen: 'run' })
  }, [])

  const input = useRef<HTMLInputElement>(null)
  const filesInput = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [skipped, setSkipped] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const adding = useRef(false)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  const pickFolder = async (add: boolean) => {
    if (!place) return
    setError(null)
    adding.current = add
    if (how === 'handle') {
      let h: DirHandleLike
      try {
        h = await (window as unknown as PickerWindow).showDirectoryPicker!({ id: 'team-files', mode: 'read', startIn: 'documents' })
      } catch (e) {
        // a cancel, a folder the browser refused and "view files? 허용 안 함" all read as AbortError: nothing happens
        if ((e as { name?: string } | null)?.name === 'AbortError') return
        // a browser that has the call but no window for it: the folder input
        input.current?.click()
        return
      }
      void lookAt(dirFromHandle(h), place.folder, add, true)
      return
    }
    // Safari, Firefox, the desktop app: the browser reads the whole folder before the page hears of it; "폴더를 살펴보는
    // 중…" once the window is gone (focus back) until the files or a cancel arrive (a cancel can come first)
    const asked = ++inputAsk
    ignoreInput = false
    const back = () => setTimeout(() => { if (asked === inputAsk && useDraft.getState().phase === 'idle') patch({ phase: 'reading' }) }, 150)
    window.addEventListener('focus', back, { once: true })
    input.current?.click()
  }
  // the folder window closed without a folder: back to where it was
  useEffect(() => {
    const el = input.current
    if (!el) return
    const cancel = () => { inputAsk++; if (useDraft.getState().phase === 'reading') patch({ phase: 'idle' }) }
    el.addEventListener('cancel', cancel)
    return () => el.removeEventListener('cancel', cancel)
  }, [])
  const onFolderInput = (list: File[]) => {
    inputAsk++
    if (ignoreInput) { ignoreInput = false; return }
    const dir = dirFromFiles(list)
    if (!dir || !place) { if (useDraft.getState().phase === 'reading') patch({ phase: 'idle', empty: !!place && list.length > 0, blocked: null }); return }
    void lookAt(dir, place.folder, adding.current)
  }
  const pickFiles = async (list: File[]) => {
    if (!list.length || !place) return
    setError(null)
    try {
      const r = await sendPicked(list, place.folder)
      if (mounted.current) setSkipped(r.skipped)
    } catch (e) {
      if (mounted.current) setError(errorText(e, currentLocale(), t('error.network')))
    }
  }
  const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files')
  const drop = (e: DragEvent) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    setOver(false)
    if (!place || stepBusy || draft.phase !== 'idle') return
    // read now (the browser empties the lists when the event ends): a folder goes to the list, files go straight up
    const items = [...(e.dataTransfer.items ?? [])]
    const entries = items.map((i) => (i.kind === 'file' ? i.webkitGetAsEntry?.() : null))
    const folder = entries.find((x) => x?.isDirectory)
    if (folder && !phone) return void lookAt(dirFromEntry(folder as unknown as DirEntryLike), place.folder, draft.screen === 'list')
    void pickFiles([...e.dataTransfer.files].filter((_, i) => !entries[i]?.isDirectory))
  }
  const dropZone = {
    onDragOver: (e: DragEvent) => { if (hasFiles(e) && place && draft.phase === 'idle') { e.preventDefault(); setOver(true) } },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) },
    onDrop: drop,
  }

  // a phone: "파일 직접 올리기" opens our sheet's device rows (components/DevicePick.tsx), never iOS's raw menu
  const device = useDevicePick({ onFiles: (list) => void pickFiles(list), testIds: 'welcome-team-files', filesTestId: 'welcome-team-files-files-input', off: stepBusy })
  const inputs = (
    <>
      {narrow && device.inputs}
      <input
        ref={input}
        type="file"
        multiple
        className="hidden"
        {...{ webkitdirectory: '' }}
        onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; onFolderInput(list) }}
        data-testid="welcome-team-files-folder-input"
      />
      <input ref={filesInput} type="file" multiple className="hidden" onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; void pickFiles(list) }} data-testid="welcome-team-files-input" />
    </>
  )
  const later = dialog ? null : (
    <Button variant="ghost" onClick={onSkip} disabled={stepBusy} data-testid="welcome-later">{t('welcome.later')}</Button>
  )
  const notes = (
    <>
      {skipped > 0 && <p className="text-label text-muted" data-testid="welcome-team-files-skipped">{t('welcome.teamFiles.skippedSame', { n: skipped })}</p>}
      {error && <ErrorNote>{error}</ErrorNote>}
    </>
  )

  let body: ReactNode
  if (draft.phase !== 'idle') body = <Looking phase={draft.phase} count={draft.count} />
  else if (resumed) body = <OrganizeView uploaded={org.org.s === 'proposal' ? org.org.plan.rows.length : org.org.s === 'result' ? org.org.applied.moved.length : 0} teamGroupId={team?.id ?? null} nextLabel={nextLabel} busy={stepBusy} phone={phone} onDone={onDone} />
  else if (draft.screen === 'run' && run && organizing) body = <OrganizeView uploaded={run.view.done} teamGroupId={team?.id ?? null} nextLabel={nextLabel} busy={stepBusy} phone={phone} onDone={onDone} />
  else if (draft.screen === 'run' && run) {
    body = <RunView run={run} places={places} nextLabel={nextLabel} busy={stepBusy} phone={phone} onDone={onDone} onMore={phone ? null : () => void pickFolder(false)}
      onLookAgain={computer && place ? (files) => { setCarry({ files, why: 'again' }); patch({ screen: 'computer' }) } : null} />
  }
  else if (draft.screen === 'computer' && computer && place) {
    body = (
      <FindWorkFiles bridge={computer} rank="team" audience={place.who} placeName={t('welcome.files.homeFolder', { team: place.name })} phone={phone}
        alreadyIn={(docs) => alreadyFor(docs, place.folder)}
        carry={carry}
        onAdd={(docs, _reasons, chosen) => { setCarry(undefined); const r = startStepRun({ files: docs.map((d) => ({ rel: `${d.pick}/${d.rel}`, size: d.size, open: d.open })), folders: [], unreadable: [], skipped: 0 }, place.folder); rememberRunDocs(r.run, docs, (d) => `${d.pick}/${d.rel}`, chosen) }}
        onClose={() => { const back = !!carry && !!run; setCarry(undefined); patch({ screen: back ? 'run' : 'start' }) }} />
    )
  }
  else if (draft.screen === 'list' && draft.docs.length) body = <ListView draft={draft} places={places} place={place} phone={phone} busy={stepBusy} later={later} onAddFolder={() => void pickFolder(true)} onOtherFolder={() => void pickFolder(false)} />
  else if (phone) {
    body = (
      <div className="space-y-5">
        <StepHead title={t('welcome.teamFiles.phoneTitle')} desc={sorted ? t('welcome.teamFiles.phoneDescShared', { shared: sharedName }) : t('welcome.teamFiles.phoneDesc')} />
        <TeamReach team={place.who} groupId={place.groupId} />
        {notes}
        {/* a narrow Mac or Windows browser: the app finds the files (never on a real phone: components/onboarding/OpenAppLine.tsx) */}
        <OpenAppLine />
        <div className="space-y-2">
          {narrow ? (
            <PhonePickButton pick={device} label={t('welcome.teamFiles.pickFiles')} className={buttonClass({ variant: 'primary', className: 'w-full' })} inputs={false} wrapClassName="w-full" disabled={stepBusy} testId="welcome-team-files-pick-files">
              <Upload size={14} aria-hidden /> {t('welcome.teamFiles.pickFiles')}
            </PhonePickButton>
          ) : (
            <Button variant="primary" className="w-full" disabled={stepBusy} onClick={() => filesInput.current?.click()} data-testid="welcome-team-files-pick-files">
              <Upload size={14} aria-hidden /> {t('welcome.teamFiles.pickFiles')}
            </Button>
          )}
          {progress.steps.files === 'done' && !dialog ? (
            <Button variant="ghost" className="w-full" disabled={stepBusy} onClick={() => onDone(0)} data-testid="welcome-team-files-next">{nextLabel}</Button>
          ) : later && <div className="flex justify-center">{later}</div>}
        </div>
      </div>
    )
  } else {
    const done = progress.steps.files === 'done' && !dialog
    body = (
      <div className="space-y-5">
        <StepHead title={t('welcome.teamFiles.title')} desc={sorted ? t('welcome.teamFiles.descShared', { shared: sharedName }) : t(noAi ? 'welcome.teamFiles.descNoAi' : 'welcome.teamFiles.desc')} />
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            {done && <Button variant="primary" className="max-sm:w-full" disabled={stepBusy} onClick={() => onDone(0)} data-testid="welcome-team-files-next">{nextLabel}</Button>}
            {computer && (
              <Button variant={done ? 'secondary' : 'primary'} className="max-sm:w-full" disabled={stepBusy} onClick={() => patch({ screen: 'computer', empty: false, blocked: null })} data-testid="welcome-team-files-computer">
                <FolderSearch size={14} aria-hidden /> {t('files.findWork.entry')}
              </Button>
            )}
            {/* how to pick (a browser does not open Documents itself; a big folder is slow): behind a (?) beside the
                button, not a paragraph under it (owner 12-13) */}
            <span className="inline-flex items-center gap-1 max-sm:w-full">
              <Button variant={done || computer ? 'secondary' : 'primary'} className="max-sm:flex-1" disabled={stepBusy} onClick={() => void pickFolder(false)} data-testid="welcome-team-files-pick">
                <FolderOpen size={14} aria-hidden /> {t(draft.blocked ? 'welcome.teamFiles.otherFolder' : 'welcome.teamFiles.pickFolder')}
              </Button>
              <HelpTip label={t('welcome.teamFiles.hintLabel')} text={t(how === 'handle' && !isDesktop() ? (windows() ? 'welcome.teamFiles.hintChromeWindows' : 'welcome.teamFiles.hintChrome') : 'welcome.teamFiles.hintInput')} testId="welcome-team-files-hint" />
            </span>
          </div>
          {draft.empty && <p className="text-sm text-ink" role="status" data-testid="welcome-team-files-empty">{t('welcome.teamFiles.empty')}</p>}
          {draft.blocked && <MacBlocked folder={draft.blocked} />}
          {draft.empty && draft.tooBig > 0 && <p className="text-label text-muted" data-testid="team-files-too-big">{t('welcome.teamFiles.tooBig', { n: draft.tooBig })}</p>}
          {/* in a computer's browser, where the app's "Find work files on this computer" would be (lib/open-app.ts) */}
          {!computer && <OpenAppLine />}
          <TeamReach team={place.who} groupId={place.groupId} />
          {notes}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" className={clsx(quietLink, 'text-sm')} disabled={stepBusy} onClick={() => filesInput.current?.click()} data-testid="welcome-team-files-pick-files">
            {t('welcome.teamFiles.pickFiles')}
          </button>
          {!done && later}
        </div>
      </div>
    )
  }
  // the start shows these in its own place; the list and the run under everything
  const below = draft.phase === 'idle' && ((draft.screen === 'run' && run) || (draft.screen === 'list' && draft.docs.length))
  return (
    <div className={clsx('rounded-xl', over && 'ring-2 ring-accent/30 ring-offset-4 ring-offset-bg')} {...dropZone} data-testid="welcome-team-files" data-screen={draft.phase !== 'idle' ? 'looking' : resumed || (draft.screen === 'run' && organizing) ? 'organize' : draft.screen}>
      {inputs}
      {body}
      {below && (skipped > 0 || error) && <div className="mt-3 space-y-2">{notes}</div>}
    </div>
  )
}

/** macOS privacy keeps the desktop app out of the picked folder: where to turn it on (QA TC-049). The way on is the
 * step's own folder button, which reads [다른 폴더 고르기] then (on the list: "폴더 더 고르기"), no second button. */
function MacBlocked({ folder }: { folder: string }) {
  const t = useT()
  return <p className="text-sm text-ink" role="status" data-testid="welcome-team-files-blocked">{t('welcome.teamFiles.macBlocked', { folder })}</p>
}

/** The start's promise (docs/DECISIONS.md "Setup 팀 파일: the AI proposes folders"): where the files go and that the AI
 * reads them to sort them (the W6 "names only" rule ends at the upload), said in the step's description (one grey line
 * less under the buttons); only while an AI answers the person (with none, the name rules sort without reading). */
function useSortedHere(shared: boolean): boolean {
  const ai = useAiAccess()
  useEffect(() => { if (shared) void useAiAccess.getState().load() }, [shared])
  return shared && ai.loaded && ai.usable
}

/** No AI answers the person (an answered read only: a failed one says nothing). */
function useNoAiHere(): boolean {
  const ai = useAiAccess()
  useEffect(() => { void useAiAccess.getState().load() }, [])
  return ai.loaded && ai.answered && !ai.usable
}

function StepHead({ title, desc }: { title: string; desc?: string }) {
  return (
    <div className="space-y-1">
      <h2 className="text-display font-semibold text-ink">{title}</h2>
      {desc && <p className="text-sm text-balance text-muted" data-testid="welcome-team-files-desc">{desc}</p>}
    </div>
  )
}

/** F2: the count while the walk runs, then the AI's pick; [그만 보기]. "폴더를 살펴보는 중…" while Safari or Firefox
 * read the folder before the page hears of it (no count yet, nothing to stop from here). */
function Looking({ phase, count }: { phase: Draft['phase']; count: number }) {
  const t = useT()
  return (
    <div className="space-y-4" data-testid="welcome-team-files-looking">
      {phase === 'ranking' && (
        <p className="flex items-center gap-1.5 text-sm text-muted"><Check size={14} className="text-ok" aria-hidden /> {t('welcome.teamFiles.looking', { n: count })}</p>
      )}
      <h2 className="flex items-center gap-2 text-display font-semibold text-ink" role="status" data-testid="welcome-team-files-looking-title">
        <Loader2 size={16} className="shrink-0 animate-spin text-accent-text" aria-hidden />
        {phase === 'reading' ? t('welcome.teamFiles.reading') : phase === 'looking' ? t('welcome.teamFiles.looking', { n: count }) : t('welcome.teamFiles.ranking', { n: count })}
      </h2>
      <p className="text-sm text-muted">{t('welcome.teamFiles.lookingHint')}</p>
      <Button onClick={phase === 'reading' ? stopReading : stopNow} data-testid="welcome-team-files-stop">{t('welcome.teamFiles.stopLooking')}</Button>
    </div>
  )
}

const NOTE: Record<NonNullable<Note>, MessageKey> = { noAi: 'welcome.teamFiles.noAi', zero: 'welcome.teamFiles.zero', allPersonal: 'welcome.teamFiles.allPersonal' }
const REASON: Record<TeamFileReason, MessageKey> = {
  form: 'welcome.teamFiles.reason.form', intro: 'welcome.teamFiles.reason.intro', report: 'welcome.teamFiles.reason.report', minutes: 'welcome.teamFiles.reason.minutes',
  brand: 'welcome.teamFiles.reason.brand', policy: 'welcome.teamFiles.reason.policy', training: 'welcome.teamFiles.reason.training', proposal: 'welcome.teamFiles.reason.proposal',
}

/** F3: one checked list, one confirm. */
function ListView({ draft, places, place, phone, busy, later, onAddFolder, onOtherFolder }: { draft: Draft; places: Place[]; place: Place | null; phone: boolean; busy: boolean; later: ReactNode; onAddFolder: () => void; onOtherFolder: () => void }) {
  const t = useT()
  const locale = useLocale()
  const ids = useId()
  const g = useMemo(() => groupDocs(draft.docs, draft.picks, draft.already), [draft.docs, draft.picks, draft.already])
  const [open, setOpen] = useState<Record<'already' | 'personal' | 'more', boolean>>(() => ({ already: false, personal: draft.note === 'allPersonal', more: draft.note === 'zero' || draft.note === 'noAi' }))
  // a list without picks opens where the files are (another folder added without the AI's answer)
  useEffect(() => {
    if (draft.note === 'zero' || draft.note === 'noAi') setOpen((o) => ({ ...o, more: true }))
    if (draft.note === 'allPersonal') setOpen((o) => ({ ...o, personal: true }))
  }, [draft.note])
  const [capped, setCapped] = useState(false)
  const [q, setQ] = useState('')
  const ticks = draft.ticks
  const folderName = place ? t('welcome.files.homeFolder', { team: place.name }) : ''
  const toggle = (key: string, on: boolean) => {
    const r = tick(ticks, key, on)
    setCapped(r.refused)
    patch({ ticks: r.ticks })
  }
  // 넣을 곳 changed: what is already there is read again for that folder
  const choosePlace = (id: string) => {
    const p = places.find((x) => x.id === id)
    if (!p) return
    patch({ placeId: id })
    const docs = useDraft.getState().docs
    void alreadyFor(docs, p.folder).then((already) => {
      if (useDraft.getState().docs !== docs || useDraft.getState().placeId !== id) return
      patch({ already, ticks: new Set([...useDraft.getState().ticks].filter((k) => !already.has(k))) })
    })
  }
  const upload = () => {
    if (!place || !ticks.size) return
    const chosen = draft.docs.filter((d) => ticks.has(d.key) && !draft.already.has(d.key))
    startStepRun({ files: chosen.map((d) => ({ rel: `${d.pick}/${d.rel}`, size: d.size, open: d.open })), folders: [], unreadable: [], skipped: 0 }, place.folder)
  }
  const same = ticks.size > 0 && ticks.size === draft.baseline.size && [...ticks].every((k) => draft.baseline.has(k))
  const primary = ticks.size === 0 ? t('welcome.teamFiles.otherFolder') : same ? t('welcome.teamFiles.uploadPicked', { n: ticks.size }) : t('welcome.teamFiles.upload', { n: ticks.size })
  const pad = phone ? 'px-0' : 'px-4'
  const frame = phone ? 'border-y border-line' : 'rounded-xl border border-line bg-surface'

  const meta = (d: LocalDoc) => {
    const reason = draft.picks?.get(d.key)
    const where = [d.pick, ...(d.folder ? d.folder.split('/') : [])].join(' › ')
    const date = new Intl.DateTimeFormat(intlTag(locale), { month: 'short', day: 'numeric' }).format(new Date(d.modified))
    return [reason ? t(REASON[reason]) : null, where, formatSize(d.size, locale), date].filter(Boolean).join(' · ')
  }
  const row = (d: LocalDoc, i: number, o: { check?: boolean; personal?: boolean } = {}) => {
    const on = ticks.has(d.key)
    return (
      <TickRow key={d.key} id={`${ids}-${d.key}`} rowKey={d.key} name={d.name} meta={meta(d)} first={i === 0} pad={pad} disabled={busy}
        checked={o.check === false ? undefined : on} onChange={(v) => toggle(d.key, v)}
        note={o.personal && on && place ? <span className="mt-0.5 block text-label text-warn" data-testid="team-file-personal-ticked">{t('welcome.teamFiles.personalTicked', { team: place.who })}</span> : null} />
    )
  }
  const fold = (key: 'already' | 'personal' | 'more', label: string) => (
    <TickFold label={label} open={open[key]} onToggle={() => setOpen({ ...open, [key]: !open[key] })} controls={`${ids}-${key}`} pad={pad} phone={phone} testId={`team-files-${key}-toggle`} />
  )
  const moreRows = findDocs(g.more, q)
  const [qPersonal, setQPersonal] = useState('')
  const personalRows = findDocs(g.personal, qPersonal)
  const search = (value: string, set: (v: string) => void, testId: string) => <TickSearch value={value} onChange={set} placeholder={t('welcome.teamFiles.search')} pad={pad} testId={testId} />
  const capRows = (list: LocalDoc[], render: (d: LocalDoc, i: number) => ReactNode) => (
    <>
      {list.slice(0, ROWS_SHOWN).map(render)}
      {list.length > ROWS_SHOWN && <li className={clsx('border-t border-line py-2.5 text-label text-faint', pad)}>{t('welcome.teamFiles.moreRows', { n: list.length - ROWS_SHOWN })}</li>}
    </>
  )
  const title = draft.picks && g.recommended.length ? t('welcome.teamFiles.listTitle', { n: g.recommended.length }) : t('welcome.teamFiles.listTitleNone', { n: draft.docs.length })
  return (
    <div className="space-y-4" data-testid="welcome-team-files-list">
      <StepHead title={title} desc={folderName ? t('welcome.teamFiles.listDesc', { folder: folderName }) : undefined} />
      {draft.note && <p className="text-sm text-ink" role="status" data-testid="welcome-team-files-note" data-note={draft.note}>{t(NOTE[draft.note])}</p>}
      {draft.empty && <p className="text-sm text-ink" role="status" data-testid="welcome-team-files-empty">{t('welcome.teamFiles.empty')}</p>}
      {draft.blocked && <MacBlocked folder={draft.blocked} />}
      {draft.cut && <p className="text-label text-muted" data-testid="welcome-team-files-cut">{t('welcome.teamFiles.cut', { n: draft.docs.length })}</p>}
      <div className={frame}>
        {g.recommended.length > 0 && <ul aria-label={title} data-testid="team-files-recommended">{g.recommended.map((d, i) => row(d, i))}</ul>}
        {g.already.length > 0 && (
          <>
            {fold('already', t('welcome.teamFiles.already', { n: g.already.length }))}
            {open.already && <ul id={`${ids}-already`} className="border-t border-line" data-testid="team-files-already">{capRows(g.already, (d, i) => row(d, i, { check: false }))}</ul>}
          </>
        )}
        {g.personal.length > 0 && (
          <>
            {fold('personal', t('welcome.teamFiles.personal', { n: g.personal.length }))}
            {open.personal && (
              <div id={`${ids}-personal`} className="border-t border-line" data-testid="team-files-personal">
                {g.personal.length > SEARCH_FROM && search(qPersonal, setQPersonal, 'team-files-personal-search')}
                <ul className={clsx(g.personal.length > SEARCH_FROM && 'border-t border-line')}>{capRows(personalRows, (d, i) => row(d, i, { personal: true }))}</ul>
                {qPersonal && !personalRows.length && <p className={clsx('py-2.5 text-label text-faint', pad)}>{t('welcome.teamFiles.searchNone')}</p>}
              </div>
            )}
          </>
        )}
        {(g.more.length > 0 || draft.tooBig > 0) && (
          <>
            {fold('more', t('welcome.teamFiles.more', { n: g.more.length }))}
            {open.more && (
              <div id={`${ids}-more`} className="border-t border-line" data-testid="team-files-more">
                {g.more.length > SEARCH_FROM && search(q, setQ, 'team-files-search')}
                <ul className={clsx(g.more.length > SEARCH_FROM && 'border-t border-line')}>{capRows(moreRows, (d, i) => row(d, i))}</ul>
                {q && !moreRows.length && <p className={clsx('py-2.5 text-label text-faint', pad)}>{t('welcome.teamFiles.searchNone')}</p>}
                {draft.tooBig > 0 && <p className={clsx('border-t border-line py-2.5 text-label text-muted', pad)} data-testid="team-files-too-big">{t('welcome.teamFiles.tooBig', { n: draft.tooBig })}</p>}
              </div>
            )}
          </>
        )}
      </div>
      <p className="text-sm">
        <button type="button" className={quietLink} disabled={busy} onClick={onAddFolder} data-testid="welcome-team-files-add-folder">{t('welcome.teamFiles.addFolder')}</button>
      </p>
      {places.length > 1 && place && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <label htmlFor={`${ids}-place`}>{t('welcome.teamFiles.where')}</label>
          <select id={`${ids}-place`} className="h-8 rounded-lg border border-field-border bg-surface px-2 text-sm text-ink" value={place.id} disabled={busy} onChange={(e) => choosePlace(e.target.value)} data-testid="welcome-team-files-place">
            {places.map((p) => <option key={p.id} value={p.id}>{t('welcome.files.homeFolder', { team: p.name })}</option>)}
          </select>
        </p>
      )}
      {place && <TeamReach team={place.who} groupId={place.groupId} />}
      {capped && <p className="text-label text-warn" role="status" data-testid="welcome-team-files-cap">{t('welcome.teamFiles.cap', { n: L.perUpload })}</p>}
      <div className={phone ? 'space-y-2' : 'flex flex-wrap items-center justify-between gap-3'}>
        <Button variant="primary" className={phone ? 'w-full' : undefined} disabled={busy || !place} onClick={ticks.size ? upload : onOtherFolder} data-testid="welcome-team-files-upload">{primary}</Button>
        {later && <div className={phone ? 'flex justify-center' : undefined}>{later}</div>}
      </div>
    </div>
  )
}

/** F4 while the run goes, F5 after: what went up, what did not, and the way on. */
function RunView({ run, places, nextLabel, busy, phone, onDone, onMore, onLookAgain }: { run: Run; places: Place[]; nextLabel: string; busy: boolean; phone: boolean; onDone: (n: number) => void; onMore: (() => void) | null; onLookAgain: ((files: CarriedFile[]) => void) | null }) {
  const t = useT()
  const locale = useLocale()
  const v = run.view
  const rows = run.run.rows()
  const running = v.status === 'running'
  const place = places.find((p) => p.folder === v.base)
  const folder = t('welcome.files.homeFolder', { team: place?.name ?? baseName(v.base) })
  const left = rows.filter((r) => r.state !== 'done')
  const failed = rows.filter((r) => r.state === 'failed')
  const notSent = rows.filter((r) => r.state === 'queued')
  // files found on this computer that changed or went away since the look: a new look, them ticked again
  const lookAgain = running || !onLookAgain ? [] : lookAgainOf(run.run)
  const reason = (r: (typeof rows)[number]) => {
    if (r.state === 'queued') return t('welcome.teamFiles.notSent')
    if (r.local === 'tooLarge') return t('files.folderUpload.tooLarge', { size: formatSize(L.fileBytes, locale) })
    if (r.local === 'unreadable') return failedReason(r, t, locale)
    if (r.local) return t(`files.name.${r.local}`)
    return errorText(r.error, locale, t('error.network'))
  }
  /** 다시: the list again with what did not go ticked (넣을 곳 there), or — hand-picked files — the same files again */
  const again = () => {
    const d = useDraft.getState()
    const keys = new Set(left.map((r) => r.rel.normalize('NFC')))
    const fromList = d.docs.filter((x) => keys.has(`${x.pick}/${x.rel}`))
    if (fromList.length) {
      // what went up is "이미 있어요" now (never a second copy), what did not is ticked
      const went = new Set(rows.filter((r) => r.state === 'done').map((r) => r.rel.normalize('NFC')))
      const already = new Set([...d.already].filter((k) => !keys.has(k)))
      for (const x of d.docs) if (went.has(`${x.pick}/${x.rel}`)) already.add(x.key)
      patch({ screen: 'list', ticks: new Set(fromList.map((x) => x.key)), baseline: new Set(), already })
      return
    }
    if (!notSent.length && v.canRetry) return retryFolderUpload(run)
    const files = left.filter((r) => r.file && !r.local).map((r) => ({ rel: r.rel, file: r.file! }))
    if (files.length) return void startStepRun({ files, folders: [], unreadable: [], skipped: 0 }, v.base)
    // files read only when they go (Find work files on this computer): the same run sends what is left
    if (v.canRetry) retryFolderUpload(run)
  }
  const pct = (r: (typeof rows)[number]) => (r.state === 'done' ? 100 : r.size ? Math.min(99, Math.round((r.loaded / r.size) * 100)) : 0)
  return (
    <div className="space-y-4" data-testid="welcome-team-files-run" data-status={v.status}>
      <h2 className="text-display font-semibold text-ink" role="status" data-testid="welcome-team-files-run-title">
        {running ? t('welcome.teamFiles.uploading', { k: v.done, n: v.total }) : t('welcome.teamFiles.done', { folder, n: v.done })}
      </h2>
      {(running || left.length > 0) && (
        <ul className="space-y-1.5 text-sm" data-testid="welcome-team-files-run-rows">
          {(running ? rows : left).slice(0, ROWS_SHOWN).map((r) => (
            <li key={r.rel} className="flex min-w-0 items-center gap-2" data-testid="team-file-run-row" data-state={r.state}>
              {r.state === 'done' ? <Check size={14} className="shrink-0 text-ok" aria-hidden /> : r.state === 'failed' ? <CircleAlert size={14} className="shrink-0 text-danger" aria-hidden />
                : r.state === 'active' ? <Loader2 size={14} className="shrink-0 animate-spin text-faint" aria-hidden /> : <span className="size-3.5 shrink-0" aria-hidden />}
              <span className="min-w-0 flex-1 truncate text-ink">{baseName(r.rel)}</span>
              {running && r.state === 'active' && r.cloud ? (
                <span className="max-w-[50%] shrink-0 truncate text-xs text-muted" data-testid="team-file-from-cloud">{t('files.findWork.fromCloudShort', { provider: cloudName(r.cloud, t) })}</span>
              ) : running && r.state !== 'failed' ? (
                <span className="h-1 w-20 shrink-0 overflow-hidden rounded bg-subtle" aria-hidden><span className="block h-full bg-accent transition-[width]" style={{ width: `${pct(r)}%` }} /></span>
              ) : r.state !== 'done' && <span className="max-w-[50%] shrink-0 truncate text-xs text-danger" title={reason(r)}>{reason(r)}</span>}
            </li>
          ))}
        </ul>
      )}
      {!running && (failed.length > 0 || notSent.length > 0) && (
        // only files a new look helps: no 다시 (it would read them again and fail the same way), Look again instead
        <ErrorNote onRetry={lookAgain.length > 0 && lookAgain.length === failed.length && !notSent.length ? undefined : again}>
          {t('welcome.teamFiles.failed')}
          {lookAgain.length > 0 && (
            <p className="mt-2 text-sm">
              <button type="button" className={quietLink} onClick={() => onLookAgain?.(lookAgain)} data-testid="welcome-team-files-look-again">{t('files.findWork.again')}</button>
              {' · '}{t('files.findWork.lookAgainHint')}
            </p>
          )}
        </ErrorNote>
      )}
      <div className={phone ? 'space-y-2' : 'flex flex-wrap items-center justify-between gap-3'}>
        {running ? (
          <button type="button" className={clsx(quietLink, 'text-sm')} onClick={() => void stopFolderUpload(run)} data-testid="welcome-team-files-stop-upload">{t('welcome.teamFiles.stopUpload')}</button>
        ) : (
          <>
            <Button variant="primary" className={phone ? 'w-full' : undefined} disabled={busy} onClick={() => onDone(v.done)} data-testid="welcome-team-files-next">{nextLabel}</Button>
            {onMore && <button type="button" className={clsx(quietLink, 'text-sm')} disabled={busy} onClick={onMore} data-testid="welcome-team-files-more-folder">{t('welcome.teamFiles.addFolder')}</button>}
          </>
        )}
      </div>
    </div>
  )
}

/** "여기 올린 파일은 {팀} n명만 봐요 · 채팅은 각자만 봐요", with the real count (the group's members and the owners and
 * admins), and, when members of the team are not in its group yet, one quiet "지금 있는 팀원 n명도 넣기" that adds them
 * (the owner's choice: nobody is added by itself). Until the count is known, or when it cannot be read, the line
 * without a number. The owner alone reads "지금은 나만 봐요 · 팀원을 초대하면 {팀} 모두가 봐요" ("{팀} 1명만 봐요" read
 * oddly: docs/DECISIONS.md "W3"). `groupId` null: shared/, which everyone in the team sees (docs/DECISIONS.md "Team folder
 * basics"): the count is every active account, and nobody is left to add. */
function TeamReach({ team, groupId }: { team: string; groupId: string | null }) {
  const t = useT()
  const locale = useLocale()
  const [reach, setReach] = useState<{ viewers: number; outside: string[]; memberIds: string[] } | null>(null)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // an answer that comes after the line is gone, or after another place was chosen, changes nothing
  const live = useRef(true)
  const asked = useRef(0)
  useEffect(() => () => { live.current = false }, [])
  const load = async (id: string | null) => {
    const n = ++asked.current
    const [users, groups] = await Promise.all([api.call(API.listUsers), id ? api.call(API.listGroups) : null])
    if (!live.current || n !== asked.current) return
    if (!id) return setReach({ viewers: users.items.filter((u) => u.status === 'active').length, outside: [], memberIds: [] })
    const group = groups?.items.find((g) => g.id === id)
    if (!group) return setReach(null)
    setReach({ ...teamReach(users.items, group.memberIds), memberIds: group.memberIds })
  }
  useEffect(() => {
    void load(groupId).catch(() => { if (live.current) setReach(null) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId])
  const add = async () => {
    if (!groupId || !reach) return
    setAdding(true)
    setError(null)
    try {
      await api.call(API.updateGroup, { params: { id: groupId }, body: { memberIds: [...new Set([...reach.memberIds, ...reach.outside])] } })
      await load(groupId)
    } catch (e) {
      if (live.current) setError(errorText(e, locale, t('error.network')))
    } finally {
      if (live.current) setAdding(false)
    }
  }
  return (
    <div className="space-y-1">
      <p className="text-label leading-5 text-muted" data-testid="welcome-files-who">
        {!reach ? t('welcome.files.who', { team }) : reach.viewers <= 1 ? t('welcome.files.whoAlone', { team }) : t('welcome.files.whoCount', { team, n: reach.viewers })}
      </p>
      {reach && reach.outside.length > 0 && (
        <p className="text-label">
          <button type="button" className={quietLink} disabled={adding} onClick={() => void add()} data-testid="welcome-files-add-members">
            {t('welcome.files.addMembers', { n: reach.outside.length })}
          </button>
        </p>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  )
}

// ---------------------------------------------------------------- the Files screen's way in

/**
 * After the setup, on a computer's Files screen: one quiet line for owners and admins while the team folder holds no
 * document, all levels down (its own folders and the brand folder's intro and pictures, made by the steps, do not count:
 * the count members see on Home, docs/DECISIONS.md "W6.3"), "폴더에서 회사 문서 추천받기", which opens the same steps in a
 * dialog. The line shows at the top of the files and in the team folder.
 */
export function TeamFilesEntry({ here }: { here: string }) {
  const t = useT()
  const me = useMeStrict()
  const narrow = useMediaQuery('(max-width: 767.98px)')
  const admin = me.user.role === 'owner' || me.user.role === 'admin'
  const progress = useWelcome((s) => s.progress)
  const settled = useFolderUploadsSettled()
  const location = useLocation()
  // open again after "Restart <product>" on the step's Find work files (the step takes the note and shows that screen)
  const [open, setOpen] = useState(() => hasResume(me.user.id, 'team', location.pathname + location.search))
  // the team's home: shared/ since docs/DECISIONS.md "Team folder basics", else the team group's folder
  const folder = progress?.teamGroup ? teamHome(progress.teamGroup) : null
  useEffect(() => {
    if (admin && !narrow) void useWelcome.getState().load().catch(() => {})
  }, [admin, narrow])
  // the team folder's documents as members count them (GET /api/skills/examples: all levels down, the steps' own brand
  // folder left out), read again after uploads settle and when the dialog closes
  const where = admin && !narrow && !!folder && (here === '' || here === folder)
  const { data } = useTeamPrepared(where, `${settled}-${open}`)
  // a count that stopped (`more`) before it found a document is no empty folder
  const empty = !!data?.teamFolder && data.teamFolder.files === 0 && !data.teamFolder.more
  if (!where || !progress || folderWindow() === null || (!empty && !open)) return null
  return (
    <>
      <p className="mx-4 mb-2 text-sm sm:mx-6">
        <button type="button" className={clsx(quietLink, 'inline-flex items-center gap-1.5')} onClick={() => setOpen(true)} data-testid="files-team-files-entry">
          <FolderOpen size={14} className="shrink-0 text-faint" aria-hidden /> {t('welcome.teamFiles.filesEntry')}
        </button>
      </p>
      <Modal open={open} onClose={() => setOpen(false)} title={t('welcome.teamFiles.dialogTitle')} width={640}>
        <TeamFilesStep progress={progress} busy={false} nextLabel={t('common.close')} dialog onDone={() => setOpen(false)} onSkip={() => setOpen(false)} />
      </Modal>
    </>
  )
}

