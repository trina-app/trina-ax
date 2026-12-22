// The tenant's plan and the resource limits derived from it (docs/INSTALL-LINUX.md "요금제 파일", docs/DECISIONS.md
// "클라우드 리눅스 서버"). Component G.
//
// <base>/root/plan.json is written by root only (`mycel-ctl apply-plan`, run by the control plane on the hosted cloud),
// mode 0644: the server account reads it and cannot raise its own limits. The launcher reads the same file for the
// per-turn cgroup limits. A self-hosted install has no plan file: no seat limit, the admin's concurrency up to 16.
// The file is read again when its mtime changes (checked at most every 60 s), so a plan change applies without a
// restart.
//
// Resource limits that change how the server behaves on a machine (thread caps, the in-process parse cap) apply on
// Linux, or wherever a plan file exists; a Mac without one keeps today's behaviour (limitsActive()).
import fs from 'node:fs'
import os from 'node:os'
import type { Database } from 'bun:sqlite'
import { PlanFile } from '@mycel/shared/cloud-protocol'
import { localSpeechBigEnough, type Locale } from '@mycel/shared/api'
import { contactPageUrl } from '@mycel/shared/contact-page'
import { getSetting } from '../admin/settings'
import { fail } from '../http/errors'

/** plan.json: the contract shared with the control plane and mycel-ctl (shared/src/cloud-protocol/files.ts PlanFile,
 * MIT) — one schema, no server-only copy. Unknown keys are ignored (the launcher's, a newer control plane's). */
export const Plan = PlanFile
export type Plan = PlanFile

const MIB = 1024 * 1024
/** the admin may pick 1–16 answers at the same time when no plan says otherwise (shared/src/api/admin.ts) */
export const CONCURRENCY_CEILING = 16
export const DEFAULT_CONCURRENCY = 3
/** read tool limit without a plan (files/store.ts READ_MAX) */
export const DEFAULT_READ_MAX_MIB = 200
export const DEFAULT_BACKUP_RETENTION_DAYS = 14
/** office documents read by the office worker (xlsx / xls / ods / hwp / hwpx, and the extra parts of docx / pptx)
 * above this are refused where limits apply, counted without their pictures and media (files/zip-slim.ts). The same as
 * the read limit and unzip_file: a big .xlsx is read a sheet piece at a time (files/sheet-stream.ts), and the worker's
 * own memory and time limits (files/extract.ts, the converter cgroup) bound the rest
 * (docs/decisions/20261118-limits-office-read.md; it was 32 MB while every workbook was held whole in memory) */
export const IN_PROCESS_PARSE_MAX = 200 * MIB

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** The numbers the launcher and the units use (3.8.5 of the Linux runtime spec): per-turn memory, converters. */
export function planLimits(p: Plan) {
  const turnBudgetMiB = p.memoryMiB - p.reserveMiB
  const turnMaxMiB = p.turnMemoryMaxMiB ?? clamp(Math.round((turnBudgetMiB / p.maxConcurrency) * 1.25), 512, 1536)
  const convMiB = p.convMemoryMaxMiB ?? clamp(Math.round(p.memoryMiB * 0.25), 512, 1536)
  return {
    turnBudgetMiB, turnMaxMiB, turnHighMiB: Math.floor(turnMaxMiB * 0.85), convMiB,
    launcherMemoryMaxMiB: turnBudgetMiB,
    serverMemoryMaxMiB: p.reserveMiB + convMiB,
    serverMemoryHighMiB: p.reserveMiB + Math.floor(convMiB * 0.75),
  }
}

// ---------------- loading ----------------
interface Loaded { file: string; mtimeMs: number; size: number; plan: Plan | null; checkedAt: number }
let configured: string | null = null
let loaded: Loaded | null = null
let override: { plan: Plan | null } | null = null
let platformOverride: NodeJS.Platform | null = null
let warn: (m: string, d?: object) => void = () => {}
/** the last time the file did not parse (diagnostics: "the plan file is not valid"), null once a good one is read */
let problem: { at: string; error: string } | null = null
const RECHECK_MS = 60_000

/** Where the plan file is: $MYCEL_PLAN_FILE (the Linux server unit sets it), else what the server configured from its
 * layout (<base>/root/plan.json of an installed server), else none. */
export function planFile(): string | null { return process.env.MYCEL_PLAN_FILE || configured }

/** Called once at start by the ops service (system/ops.ts) with the install layout's plan file. */
export function configurePlan(o: { file: string | null; log?: { warn(m: string, d?: object): void } }) {
  configured = o.file
  if (o.log) warn = (m, d) => o.log!.warn(m, d)
  loaded = null
  problem = null
}

/** Read the file again at the next currentPlan() (SIGHUP from mycel-ctl, system/managed.ts reloadManagedFiles). */
export function forgetPlanCheck() { if (loaded) loaded.checkedAt = -Infinity }

/** The plan file did not parse the last time it changed (the previous plan stays in force), else null. */
export function planFileProblem(): { at: string; error: string } | null { currentPlan(); return problem }

/** Tests: a fixed plan (null = none) instead of the file; undefined = back to the file. */
export function setPlanForTests(p: Plan | null | undefined) { override = p === undefined ? null : { plan: p } }
/** Tests: pretend to run on another platform (limitsActive). null = the real one. */
export function setLimitsPlatformForTests(p: NodeJS.Platform | null) { platformOverride = p }

/** The current plan, or null (no plan file: self-hosted without limits). A file that does not parse is reported and
 * the last good plan stays in force (a broken write must not lift the limits). */
export function currentPlan(now = Date.now()): Plan | null {
  if (override) return override.plan
  const file = planFile()
  if (!file) return null
  if (loaded && loaded.file === file && now - loaded.checkedAt < RECHECK_MS) return loaded.plan
  let st: fs.Stats
  try { st = fs.statSync(file) } catch {
    loaded = { file, mtimeMs: 0, size: 0, plan: null, checkedAt: now }
    problem = null
    return null
  }
  if (loaded && loaded.file === file && loaded.mtimeMs === st.mtimeMs && loaded.size === st.size) { loaded.checkedAt = now; return loaded.plan }
  let plan: Plan | null = loaded?.file === file ? loaded.plan : null
  try { plan = Plan.parse(JSON.parse(fs.readFileSync(file, 'utf8'))); problem = null } catch (e) {
    problem = { at: new Date(now).toISOString(), error: String(e).slice(0, 300) }
    warn('the plan file is not valid; the previous limits stay', { file, err: problem.error })
  }
  loaded = { file, mtimeMs: st.mtimeMs, size: st.size, plan, checkedAt: now }
  return plan
}

/** Linux, or any machine with a plan: the resource limits below apply. A Mac without a plan keeps its behaviour. */
export function limitsActive(): boolean {
  return (platformOverride ?? process.platform) === 'linux' || currentPlan() !== null
}

// ---------------- what the server uses ----------------
/** The admin's "answers at the same time" (settings.concurrency, 1–16, default 3). */
export function concurrencySetting(db: Database): number {
  const v = getSetting<unknown>(db, 'concurrency')
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= CONCURRENCY_CEILING ? v : DEFAULT_CONCURRENCY
}
/** The highest concurrency the admin may set: the plan's, else 16. */
export function concurrencyMax(): number { return currentPlan()?.maxConcurrency ?? CONCURRENCY_CEILING }
/** Answers that may run at the same time: min(admin setting, plan). The stored setting is kept as is, so a bigger
 * plan later gives back what the admin chose. One function for the queue (chat/runtime.ts) and diagnostics. */
export function effectiveConcurrency(db: Database): number { return Math.min(concurrencySetting(db), concurrencyMax()) }

// ---------------- memory: queued answers wait while the machine is short of it ----------------
/** what one answer is expected to take when no plan says so (Claude Code + its tools; an estimate, not measured yet) */
export const TURN_MEMORY_ESTIMATE_MIB = 768
/** kept free for the server, converters and the kernel before another answer starts */
export const MEMORY_HEADROOM_MIB = 256
let memoryOverride: { mib: number | null } | null = null
/** Tests: a fixed available memory in MiB (null = unknown); undefined = back to the machine's. */
export function setAvailableMemoryForTests(mib: number | null | undefined) { memoryOverride = mib === undefined ? null : { mib } }

/** Memory that can still be used without swapping: MemAvailable of /proc/meminfo (counts reclaimable cache), null
 * where it is not known. A Mac returns null: os.freemem() leaves out the cache macOS reclaims, so it would hold
 * answers back on a machine that has room. */
export function availableMemoryMiB(): number | null {
  if (memoryOverride) return memoryOverride.mib
  if ((platformOverride ?? process.platform) !== 'linux') return null
  try {
    const m = /^MemAvailable:\s+(\d+) kB$/m.exec(fs.readFileSync('/proc/meminfo', 'utf8'))
    return m ? Math.floor(Number(m[1]) / 1024) : null
  } catch { return null }
}
/** one answer's expected memory: the plan's per-turn high mark, else TURN_MEMORY_ESTIMATE_MIB */
export function turnMemoryEstimateMiB(): number {
  const p = currentPlan()
  const high = p ? planLimits(p).turnHighMiB : TURN_MEMORY_ESTIMATE_MIB
  // a plan without its memory figures (an older or partial plan record) gives NaN: then the estimate, never an
  // admission of NaN, which would keep every answer queued on Linux
  return Number.isFinite(high) && high > 0 ? high : TURN_MEMORY_ESTIMATE_MIB
}
/** How many answers may run now, given `running` already do and the concurrency `limit`: fewer than the limit when
 * the memory left would not hold another answer. Never below the ones running (lowering never stops a turn), and one
 * always may run when none do, so a small machine still answers. Only where the resource limits apply (Linux or a
 * plan) and the available memory is known; elsewhere the limit as before. */
export function memoryAdmission(running: number, limit: number, live = running): number {
  if (!limitsActive()) return limit
  const avail = availableMemoryMiB()
  if (avail === null) return limit
  const more = Math.max(0, Math.floor((avail - MEMORY_HEADROOM_MIB) / turnMemoryEstimateMiB()))
  // one answer may always start when no engine is up at all; with idle engines up (turns waiting for a person, `live`)
  // only what memory has room for
  return Math.min(limit, Math.max(live === 0 ? 1 : running, running + more))
}

/** CPU the server's own helpers may use: the plan's cores, a container's CPU limit (containerLimits: inside Docker
 * os.availableParallelism shows the host's), else this machine's. */
export function cpuBudget(): number {
  const cores = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length
  const plan = currentPlan()?.cpuCores
  const box = containerLimits().cpus
  return Math.max(1, Math.min(cores, plan ?? Infinity, box ?? Infinity))
}
/** the memory the server may use: the plan's, a container's limit (os.totalmem shows the host's inside Docker), else
 * the machine's */
export function memoryBudget(): number {
  const plan = currentPlan()?.memoryMiB
  const box = containerLimits().memory
  return Math.min(os.totalmem(), plan ? plan * MIB : Infinity, box ?? Infinity)
}
/** a limit of cgroup v1 at or above this is "no limit" (the kernel writes 2^63 rounded to the page size) */
const V1_NO_LIMIT = 2 ** 60
/** a systemd unit's memory limit at this share of the machine or more is the kit's MemoryMax=75% (containerLimits) */
const UNIT_SHARE_SKIP = 0.7
/**
 * A container's limits (Docker's --cpus and --memory) from the cgroup this process is in (/proc/self/cgroup), cgroup v2
 * (memory.max, cpu.max) or v1 (memory.limit_in_bytes, cpu.cfs_quota_us / cpu.cfs_period_us): the smallest from its
 * own cgroup up to the root of the hierarchy it sees, or null where there is none ("max", -1, a missing file). A
 * systemd unit (a cgroup named *.service) counts with its CPU limit always and its memory limit only below 70% of the
 * machine: the server unit's MemoryMax=75% is a safety net, not the machine's size; Docker's own cgroups are
 * /docker/<id>, docker-<id>.scope or the namespace root. Read again at most
 * every 60 s (cpuBudget runs often). `o`: tests (another root and /proc/self/cgroup).
 */
export function containerLimits(o: { root?: string; self?: string } = {}): { cpus: number | null; memory: number | null } {
  const now = Date.now()
  if (!o.root && !o.self && limitsCache && now - limitsCache.at < 60_000) return limitsCache.v
  const root = o.root ?? cgroupPaths.root, self = o.self ?? cgroupPaths.self
  let cpus: number | null = null, memory: number | null = null
  const lower = (cur: number | null, v: number) => (cur === null ? v : Math.min(cur, v))
  const read = (f: string): string | null => { try { return fs.readFileSync(f, 'utf8').trim() } catch { return null } }
  // the cgroup paths of this process: "0::/path" (v2), "<n>:memory:/path", "<n>:cpu,cpuacct:/path" (v1)
  let v2 = '/'
  const v1 = new Map<string, string>()
  for (const line of (read(self) ?? '').split('\n')) {
    const m = /^\d+:([^:]*):(.*)$/.exec(line)
    if (!m) continue
    if (m[1] === '') v2 = m[2] || '/'
    else for (const c of m[1]!.split(',')) v1.set(c, m[2] || '/')
  }
  /** `base` + each level of `p` from the deepest up to `base` itself; `unit`: a systemd *.service cgroup */
  const levels = (base: string, p: string): { dir: string; unit: boolean }[] => {
    const parts = p.split('/').filter(Boolean)
    const out: { dir: string; unit: boolean }[] = []
    for (let i = parts.length; i >= 0; i--) out.push({ dir: [base, ...parts.slice(0, i)].join('/'), unit: i > 0 && parts[i - 1]!.endsWith('.service') })
    return out
  }
  /** a unit's memory limit at UNIT_SHARE_SKIP of the machine or more is the kit's safety net (MemoryMax=75%), not the
   * machine's size, and is skipped; a smaller one (an admin's unit, Podman with --cgroupns=host) counts. CPU limits
   * count at every level. */
  const memoryAt = (unit: boolean, bytes: number) => { if (!unit || bytes < UNIT_SHARE_SKIP * os.totalmem()) memory = lower(memory, bytes) }
  const v1Memory = fs.existsSync(`${root}/memory`) ? `${root}/memory` : null
  const v1Cpu = ['cpu,cpuacct', 'cpu', 'cpuacct,cpu'].map((d) => `${root}/${d}`).find((d) => fs.existsSync(d)) ?? null
  if (v1Memory || v1Cpu) {
    if (v1Memory) for (const { dir: d, unit } of levels(v1Memory, v1.get('memory') ?? '/')) {
      const m = read(`${d}/memory.limit_in_bytes`)
      if (m && /^\d+$/.test(m) && Number(m) < V1_NO_LIMIT) memoryAt(unit, Number(m))
    }
    if (v1Cpu) for (const { dir: d } of levels(v1Cpu, v1.get('cpu') ?? '/')) {
      const q = read(`${d}/cpu.cfs_quota_us`), per = read(`${d}/cpu.cfs_period_us`)
      if (q && /^\d+$/.test(q) && per && Number(per) > 0) cpus = lower(cpus, Math.max(1, Math.floor(Number(q) / Number(per))))
    }
  } else {
    for (const { dir: d, unit } of levels(root, v2)) {
      const m = read(`${d}/memory.max`)
      if (m && /^\d+$/.test(m)) memoryAt(unit, Number(m))
      const [q, per] = (read(`${d}/cpu.max`) ?? '').split(/\s+/)
      if (q && /^\d+$/.test(q) && per && Number(per) > 0) cpus = lower(cpus, Math.max(1, Math.floor(Number(q) / Number(per))))
    }
  }
  const v = { cpus, memory }
  if (!o.root && !o.self) limitsCache = { at: now, v }
  return v
}
let limitsCache: { at: number; v: { cpus: number | null; memory: number | null } } | null = null
const cgroupPaths = { root: '/sys/fs/cgroup', self: '/proc/self/cgroup' }
/** tests: the cgroup files of a pretend container (null: this machine's again); read at once */
export function setCgroupForTests(p: { root: string; self: string } | null) {
  Object.assign(cgroupPaths, p ?? { root: '/sys/fs/cgroup', self: '/proc/self/cgroup' })
  limitsCache = null
}
/** at least 4 CPU cores and 8 GB here (shared localSpeechBigEnough; the owner, 2026-11-19), within a container's
 * limits (cpuBudget, memoryBudget): local speech-to-text is on by default */
export function speechBigEnough(): boolean { return localSpeechBigEnough(cpuBudget(), memoryBudget()) }
/** ripgrep --threads (null = ripgrep's own choice, all cores: a Mac without a plan) */
export function rgThreads(): number | null { return limitsActive() ? Math.min(2, cpuBudget()) : null }
/** whisper.cpp -t. Where limits apply: one core less than the budget, but 2 on a 2-core box (QA 2026-11-01: a 2-minute
 * piece took 179 s with 2 threads, 226 s with 1; only one whisper.cpp runs at a time, jobs/whisper-turns.ts), at most 4 */
export function whisperThreads(): number {
  if (!limitsActive()) return Math.max(1, Math.min(8, Math.min(os.availableParallelism(), containerLimits().cpus ?? Infinity) - 1))
  const cores = cpuBudget()
  return cores >= 2 ? Math.max(2, Math.min(4, cores - 1)) : 1
}
/** typst compile --jobs: only the Linux bundle's typst (0.15.1) is known to take it */
export function typstJobs(): number | null { return (platformOverride ?? process.platform) === 'linux' ? 2 : null }
/** the read tool's size limit in bytes (plan readMaxMiB, else 200 MiB as before) */
export function readMaxBytes(): number { return (currentPlan()?.readMaxMiB ?? DEFAULT_READ_MAX_MIB) * MIB }
/** documents parsed inside the server process: refused above this (Infinity = no cap, a Mac without a plan) */
export function inProcessParseMax(): number { return limitsActive() ? IN_PROCESS_PARSE_MAX : Infinity }
/** local backups kept this many days (the hosted cloud keeps 3: the off-site copy is the real one) */
export function backupRetentionDays(): number { return currentPlan()?.localBackupRetentionDays ?? DEFAULT_BACKUP_RETENTION_DAYS }
/** the plan's disk in bytes (the disk the VM gets: the disk.plan check), or null */
export function planDiskBytes(): number | null { const g = currentPlan()?.diskGiB; return g ? g * 1024 * MIB : null }
/** the storage the plan states and the storage guard enforces, in bytes: plan.json storageMiB when the plan allows
 * less than its disk (the hosted Free plan: 5 GB on a 10 GB disk, owner 2026-12-13), else the disk; null = no plan */
export function planStorageBytes(): number | null {
  const p = currentPlan()
  if (!p) return null
  const disk = planDiskBytes()
  return p.storageMiB ? (disk === null ? p.storageMiB * MIB : Math.min(disk, p.storageMiB * MIB)) : disk
}

// ---------------- seats ----------------
export const SEAT_MSG = {
  ko: (n: number) => `요금제의 인원 한도(${n}명)에 도달했어요. 사용하지 않는 계정을 비활성화하거나 요금제를 바꿔 주세요.`,
  en: (n: number) => `The plan's member limit (${n}) is reached. Disable an account that is no longer used, or change the plan.`,
  id: (n: number) => `Batas anggota paket (${n}) sudah tercapai. Nonaktifkan akun yang tidak dipakai lagi, atau ubah paket.`, ja: (n: number) => `プランのメンバー上限（${n}）に達しました。使用していないアカウントを無効にするか、プランを変更してください。`, es: (n: number) => `Se alcanzó el límite de miembros del plan (${n}). Deshabilite una cuenta que ya no se use o cambie de plan.`, zh: (n: number) => `已达到套餐的成员上限（${n}）。请停用不再使用的账号，或更改套餐。`,
}
const MANAGE = { ko: ' 요금제 변경: ', en: ' Change the plan: ', id: ' Ubah paket: ', ja: " プランを変更： ", es: " Cambiar de plan: ", zh: " 更改套餐： " }
/** the Free plan's line before the contact page (planLink kind 'contact') */
const CONTACT = { ko: ' 도입 문의: ', en: ' Talk to us: ', id: ' Hubungi kami: ', ja: ' お問い合わせ： ', es: ' Contáctenos: ', zh: ' 联系我们： ' }

/** Active accounts: what counts against the plan's seats (disabled and deleted ones do not, nor guests: they have a
 * cap of their own, auth/guests.ts guestLimit). */
export function seatsUsed(db: Database): number {
  return (db.query("SELECT COUNT(*) AS n FROM users WHERE status = 'active' AND deleted_at IS NULL AND guest = 0").get() as { n: number }).n
}
export function seatLimit(): number | null { return currentPlan()?.maxActiveMembers ?? null }
/** the hosting service's Free plan (a team made from the desktop app, docs/decisions/20261126-desktop-create-team.md):
 * the one plan that does not pay (web/src/pages/admin/System.tsx FREE_PLAN_ID) */
export const FREE_PLAN_ID = 'free'

/** Where an over-the-limit message sends the owner, or null without a plan page (a self-hosted install). A team that
 * pays: the control plane's account page, where it changes its plan (`kind: 'manage'`). The Free plan: the website's
 * contact page in `locale` (`kind: 'contact'`): paid plans start with a conversation, not a checkout (owner decision
 * 2026-12-22, docs/AGENTS/plan/20261222-0012-contact-led-upgrade.md). The one decision every refusal's `manageUrl`
 * goes through; the web labels a contact page "Talk to us" (shared/src/contact-page.ts isContactPageUrl). */
export function planLink(locale?: Locale): { url: string; kind: 'manage' | 'contact' } | null {
  const p = currentPlan()
  const account = p?.links?.account
  if (!p || !account) return null
  return p.plan === FREE_PLAN_ID ? { url: contactPageUrl(locale), kind: 'contact' } : { url: account, kind: 'manage' }
}
/** planLink's address alone: what every over-the-limit refusal sends as `manageUrl` */
export function planManageUrl(locale?: Locale): string | null { return planLink(locale)?.url ?? null }

/** Refuse (409 plan_limit) when `adding` more active accounts would go over the plan's seats. Call it inside the write
 * transaction that adds the account, so two requests at once cannot both take the last seat. `changePlan`: the message
 * tells an admin to change the plan, so a store app shows its own wording instead (web/src/lib/api.ts storeSafeError). */
export function assertSeatFree(db: Database, locale: Locale, adding = 1): void {
  const max = seatLimit()
  if (max === null || seatsUsed(db) + adding <= max) return
  const link = planLink(locale)
  const lead = link?.kind === 'contact' ? CONTACT : MANAGE
  fail('plan_limit', (SEAT_MSG[locale] ?? SEAT_MSG.en)(max) + (link ? (lead[locale] ?? lead.en) + link.url : ''), { params: { reason: 'seat_limit', limit: max, changePlan: true, ...(link ? { manageUrl: link.url } : {}) } })
}

// ---------------- concurrency over the plan ----------------
export const CONCURRENCY_MSG = {
  ko: (n: number) => `요금제의 동시 실행 수(${n})보다 크게 정할 수 없어요.`,
  en: (n: number) => `It cannot be set higher than the plan's answers at the same time (${n}).`,
  id: (n: number) => `Tidak bisa diatur lebih tinggi dari jawaban bersamaan paket (${n}).`, ja: (n: number) => `プランの同時回答数（${n}）より大きい値には設定できません。`, es: (n: number) => `No se puede configurar por encima de las respuestas simultáneas del plan (${n}).`, zh: (n: number) => `不能高于套餐的同时回答数（${n}）。`,
}
/** PATCH /api/admin/engines and /api/admin/settings: a concurrency above the plan is refused (409 plan_limit), not cut. */
export function assertConcurrencyAllowed(n: number | undefined, locale: Locale): void {
  if (n === undefined) return
  const max = concurrencyMax()
  if (n <= max) return
  const url = planManageUrl(locale)
  fail('plan_limit', (CONCURRENCY_MSG[locale] ?? CONCURRENCY_MSG.en)(max), { fields: { 'body.concurrency': 'concurrency_over_plan' }, params: { reason: 'concurrency_over_plan', max, ...(url ? { manageUrl: url } : {}) } })
}
