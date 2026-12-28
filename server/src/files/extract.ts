// Text for read/grep. Office formats: pandoc (docx/pptx/odt; the office worker adds the docx headers, footers and
// comments, tracked deletions and the pptx speaker notes and chart data that pandoc drops, ooxml.ts), SheetJS (xlsx/xls/ods) and hwp.ts (hwp/hwpx) in the office
// worker (office-worker.ts, a bun child process), pdftotext (pdf). The same worker makes make_file's .hwpx
// (officeWorkerWrite, files/hwpx-write.ts).
// Plain text: UTF-8, else legacy Korean (CP949 / EUC-KR, the Korean Excel CSV default) when it decodes cleanly.
// Scanned PDFs: mycel-ocr (native/ocr, Apple Vision) on macOS only, for the search index (grep text cache)
// and the read fallback when a team turned image viewing off. Linux has no OCR. An AI read of an image or a scanned page
// gives the model the image instead (files/vision.ts).
// Input bytes always come from an fd opened with O_NOFOLLOW and checked (nlink==1), and are fed to the
// converters on stdin, so a converter never opens a path itself. Converters run isolated (tools/isolate.ts:
// sandbox-exec on macOS, bwrap on Linux): no network, no reading of the team folder or server data.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cp949Text } from '@mycel/shared/text-encoding'
import { ToolError } from '../policy/errors'
import { runIsolated, waitsBehindPeople } from '../tools/isolate'
import { cpuBudget, currentPlan, inProcessParseMax, planLimits } from '../system/limits'
import { OFFICE_TEXT_MAX, TOOL_ERROR_EXIT, WORKER_EXT } from './office-parse'
import { tooComplex } from './zip-guard'
import { assertNoCommonJsUpng, pdfLibBundlePlugins } from './bundle-pins'
import { quoteLines, SECTION_MARK } from './ooxml'
import { slimZip } from './zip-slim'
import type { SheetAsk } from './sheet-stream'

export const OFFICE_EXT = ['docx', 'pptx', 'odt', 'xlsx', 'xls', 'ods', 'pdf', 'hwp', 'hwpx'] as const
export const isOffice = (name: string) => OFFICE_EXT.includes(ext(name) as any)
export const ext = (name: string) => (/\.([^./]+)$/.exec(name)?.[1] ?? '').toLowerCase()

export interface Tools {
  pandoc: string | null; pdftotext: string | null; ocr?: string | null; quarantine?: { assertBytes(bytes: Uint8Array): void }
  /** a read for the AI (drive_read): never OCR. A PDF gives its text layer only (pdftotext, else PDFKit through
   * `mycel-ocr --layer` on a Mac without poppler); an image is no text at all (the caller shows it as an image). */
  textLayerOnly?: boolean
  /** the text cache (files/search.ts OfficeCache): a part that a converter was stopped on (ConverterStopped: the
   * headers, footers and comments of a .docx, the notes and charts of a .pptx) fails the whole text, so the file is
   * tried again later, instead of a labelled line that says the part was not read; so does a pandoc run with the
   * slide and heading marks (no second run without them, whose text would lack the labels) */
  stoppedPartFails?: boolean
  /** a spreadsheet: one sheet and range of it instead of the whole workbook (read's `sheet` / `range`) */
  sheet?: SheetAsk
}

/**
 * A converter that was stopped from outside: its wall clock ran out, or it was killed (SIGKILL: the converter cgroup's
 * memory.max, which all converters share, or the system short of memory). On a busy server that can pass, so the text
 * cache keeps no text for the file and tries it again later (files/search.ts OfficeCache). Its message is the one the
 * person or the AI sees, as before. What the file itself causes stays a plain ToolError: the memory and output limits
 * of one run, the CPU-time limit (SIGXCPU: the same CPU time at any priority), a crash (SIGSEGV, SIGABRT).
 */
export class ConverterStopped extends ToolError {}

/** Images the macOS OCR tool reads (only for a read when image viewing is off: grep's text cache keeps to documents, an
 * image folder would mean minutes). */
export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'heic', 'heif', 'tif', 'tiff', 'bmp', 'gif', 'webp'] as const
/** pages recognized per PDF (Apple Vision, about a second per page, within the 240 s below) */
const OCR_PAGES_MAX = 100

/** pdftotext's text of a scanned PDF: some page (pages end with a form feed) has next to no text. */
export function looksScanned(text: string): boolean {
  const pages = text.split('\f')
  if (pages.length > 1 && pages[pages.length - 1]!.trim() === '') pages.pop()
  return pages.some((p) => p.replace(/\s/g, '').length < 20)
}

/** Recognized text (PDF pages without a text layer, or an image); about a second per page. */
function ocr(bin: string, bytes: Uint8Array, pdf: boolean, signal?: AbortSignal): Promise<string> {
  return pipeThrough([bin, '--max-pages', String(OCR_PAGES_MAX)], bytes, pdf ? 240_000 : 30_000, signal)
}

async function pipeThrough(cmd: string[], input: Uint8Array, timeoutMs = 20000, signal?: AbortSignal, readPaths?: string[]): Promise<string> {
  const r = await runIsolated({ cmd: cmd[0]!, args: cmd.slice(1), stdin: input, timeoutMs, signal, maxStdout: 32 * 1024 * 1024, env: { LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' }, ...(readPaths ? { readPaths } : {}) })
  const name = cmd[0]!.split('/').pop()
  if (r.killed === 'timeout') throw new ConverterStopped(`could not convert the file to text (${name}: took too long)`)
  // SIGKILL (runIsolated gives 128 + the signal): the converter cgroup's memory.max, the system short of memory
  if (r.code === 128 + 9) throw new ConverterStopped(`could not convert the file to text (${name}: ${r.stderr.trim().slice(0, 200) || 'exit ' + r.code})`)
  if (r.code !== 0) throw new ToolError(`could not convert the file to text (${name}: ${r.stderr.trim().slice(0, 200) || 'exit ' + r.code})`)
  return r.stdout.toString('utf8')
}

/** formats parsed by the office worker (pure TypeScript parsers, never in the server process); capped where the
 * limits apply (the name stays from when they ran in-process) */
export const IN_PROCESS_EXT = WORKER_EXT
export const TOO_BIG_IN_PROCESS = 'too large to read as text (over 200 MB of text parts, not counting pictures and media); download it to look at it'

/** the office worker's limits: wall clock, resident memory (where no converter cgroup applies; the cgroup's memory.max
 * applies on production Linux as well), workers at the same time (the rest wait), and how many of them background work
 * may take (officeWorkerSlot). The time grows with the file (officeWorkerTimeoutMs); memory does not: the caps bound
 * what a big file may take, the clock only stops a stuck one (QA TC-4923: 60 s stopped big workbooks on a busy server). */
export const OFFICE_WORKER_TIMEOUT_MS = 60_000
export const OFFICE_WORKER_TIMEOUT_MAX_MS = 600_000
/** more time per MB of input past the base */
const OFFICE_WORKER_MS_PER_MB = 4_000
export const OFFICE_WORKER_RSS_MIB = 2048
export const OFFICE_WORKERS_BACKGROUND_MAX = 1

/** The office worker's wall clock for an input of `bytes`: 60 s, 4 s more per MB (a 32 MB workbook: 188 s), at most 10
 * minutes. A small file keeps the old 60 s, so a stuck one still ends soon. */
export function officeWorkerTimeoutMs(bytes: number): number {
  return Math.min(OFFICE_WORKER_TIMEOUT_MAX_MS, OFFICE_WORKER_TIMEOUT_MS + Math.ceil(Math.max(0, bytes) / (1024 * 1024)) * OFFICE_WORKER_MS_PER_MB)
}

/** pandoc's and pdftotext's wall clock for a read of `bytes`: 60 s, 2 s more per MB, at most 5 minutes (it was 20 s) */
export function converterReadTimeoutMs(bytes: number): number {
  return Math.min(300_000, 60_000 + Math.ceil(Math.max(0, bytes) / (1024 * 1024)) * 2_000)
}

/** The memory this process may use: a container's limit where the runtime knows it (process.constrainedMemory, Docker's
 * cgroup), else the machine's. */
function machineMemoryBytes(): number {
  const total = os.totalmem()
  const limit = typeof process.constrainedMemory === 'function' ? process.constrainedMemory() : 0
  return limit && limit > 0 && limit < total ? limit : total
}
let workersMaxOverride: number | null = null
/** Tests: a fixed number of office workers at the same time (null: back to officeWorkersMax's own). */
export function setOfficeWorkersMaxForTests(n: number | null) { workersMaxOverride = n }

/** Office workers at the same time: half the CPU budget (system/limits.ts cpuBudget), at least 2, at most 6, and no
 * more than the memory holds: with a plan its converter memory (convMiB) at 512 MB each, without one a quarter of the
 * machine's memory at OFFICE_WORKER_RSS_MIB each. Never below 2 (the old number): the converter cgroup's memory.max
 * bounds them all together where it applies. */
export function officeWorkersMax(): number {
  if (workersMaxOverride !== null) return workersMaxOverride
  const plan = currentPlan()
  const byCpu = Math.floor(cpuBudget() / 2)
  const byMemory = plan ? Math.floor(planLimits(plan).convMiB / 512) : Math.floor(machineMemoryBytes() / (1024 * 1024) * 0.25 / OFFICE_WORKER_RSS_MIB)
  return Math.max(2, Math.min(6, byCpu, byMemory))
}

/** The worker script: built next to main.js in the bundles; in a repository checkout built once per process from the
 * TypeScript source into a private temp folder. The isolation lets the worker read that folder (bun reads the
 * script's folder, not only the file): the bundle's server/src holds only the built server files. */
let workerScript: Promise<string> | null = null
export function officeWorkerScript(): Promise<string> {
  return (workerScript ??= (async () => {
    const built = path.join(import.meta.dir, 'office-worker.js')
    if (fs.existsSync(built)) return fs.realpathSync(built)
    const src = path.join(import.meta.dir, 'office-worker.ts')
    if (!fs.existsSync(src)) throw new Error('office-worker.js is missing next to the server files')
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-worker-')))
    process.once('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch {} })
    const out = path.join(dir, 'office-worker.js')
    // the PNG decoder is pinned to its ES module and a CommonJS bundle of it fails here (bundle-pins.ts)
    const res = await Bun.build({ entrypoints: [src], target: 'bun', outdir: dir, naming: 'office-worker.js', minify: false, plugins: pdfLibBundlePlugins() })
    if (!res.success) throw new Error('office worker build failed: ' + res.logs.map(String).join('\n'))
    assertNoCommonJsUpng(out)
    return out
  })().catch((e) => { workerScript = null; throw e }))
}

/**
 * Background work waits behind people's work (officeWorkerSlot, OfficeCache.slot), but not for ever: while it waits it
 * holds a text cache slot, the file's bytes and its search lease, and no time limit runs. The next free place goes to it
 * once BACKGROUND_PASSED_MAX of people's jobs have started past it, or BACKGROUND_WAIT_MS after it began to wait
 * (docs/DECISIONS.md "Background work gets its turn").
 */
export const BACKGROUND_PASSED_MAX = 8
export const BACKGROUND_WAIT_MS = 30_000
export class BackgroundTurn {
  private passed = 0
  private since: number | null = null
  constructor(private now: () => number = () => Date.now()) {}
  /** background work waits; its clock and its count run from the first time */
  wait() { if (this.since === null) { this.since = this.now(); this.passed = 0 } }
  /** a person's job started */
  pass() { this.passed++ }
  /** start counting again, for the background work that waits now (if any) */
  restart(waiting: boolean) { this.passed = 0; this.since = waiting ? this.now() : null }
  /** it has waited long enough: the next free place is its own */
  due() { return this.since !== null && (this.passed >= BACKGROUND_PASSED_MAX || this.now() - this.since >= BACKGROUND_WAIT_MS) }
}

let running = 0
let runningLow = 0
/** background jobs that wait, also those just woken that have not looked at their place yet (waitingLow holds neither) */
let lowWaiting = 0
const waitingHigh: (() => void)[] = []
const waitingLow: (() => void)[] = []
const turn = new BackgroundTurn()
/**
 * At most officeWorkersMax() workers, and at most OFFICE_WORKERS_BACKGROUND_MAX of them for background work
 * (tools/isolate.ts waitsBehindPeople: the text cache's re-extraction), so background work alone never makes a person's
 * read wait for a converter that itself may wait long for the CPU (up to BACKGROUND_WALL_FACTOR times its time limit).
 * People's work goes first among those that wait, until background work's turn (BackgroundTurn); the count starts over
 * when a background worker ends, so the next background job waits its own turn. The limit of one run starts when it has
 * its slot, so waiting costs it none.
 */
export async function officeWorkerSlot<T>(f: () => Promise<T>): Promise<T> {
  let low = waitsBehindPeople()
  while (running >= officeWorkersMax() || (low && (runningLow >= OFFICE_WORKERS_BACKGROUND_MAX || (waitingHigh.length && !turn.due())))) {
    if (low) {
      turn.wait()
      // woken for a worker it may not take after all (two ended at once): it goes to the first person in line
      if (running < officeWorkersMax()) waitingHigh.shift()?.()
    }
    const waited = low
    if (waited) lowWaiting++
    await new Promise<void>((r) => (low ? waitingLow : waitingHigh).push(r))
    if (waited) lowWaiting--
    low = waitsBehindPeople()
    // a person joined it and no other background job waits: the turn was this job's alone
    if (waited && !low && !lowWaiting) turn.restart(false)
  }
  running++
  if (low) runningLow++
  else turn.pass()
  try { return await f() } finally {
    running--
    if (low) { runningLow--; turn.restart(lowWaiting > 0) }
    const lowMay = runningLow < OFFICE_WORKERS_BACKGROUND_MAX
    const next = (lowMay && turn.due() ? waitingLow.shift() : undefined) ?? waitingHigh.shift() ?? (lowMay ? waitingLow.shift() : undefined)
    next?.()
  }
}
/** A person joined background work (files/search.ts): whatever waits as background work looks at its place again. */
export function officeWorkersRecheck() { for (const wake of waitingLow.splice(0)) wake() }

/** A spreadsheet or Hangul file's text (or the extra parts of a .docx / .pptx: mode `docx-extra` / `pptx-extra`) from
 * the office worker, isolated like the other converters. */
export async function officeWorkerText(e: string, bytes: Uint8Array, signal?: AbortSignal, ask?: SheetAsk): Promise<string> {
  const script = await officeWorkerScript()
  const timeoutMs = officeWorkerTimeoutMs(bytes.byteLength)
  const askArg = ask && (ask.sheet !== undefined || ask.range !== undefined) ? [JSON.stringify({ sheet: ask.sheet, range: ask.range })] : []
  return officeWorkerSlot(async () => {
    signal?.throwIfAborted()
    const r = await runIsolated({
      cmd: process.execPath, args: ['--smol', '--no-env-file', script, e, ...askArg], stdin: bytes, readPaths: [path.dirname(script)],
      timeoutMs, maxStdout: OFFICE_TEXT_MAX + 1024 * 1024, maxRssMiB: OFFICE_WORKER_RSS_MIB, signal,
      // OFFICE_DEADLINE_MS: the worker's end, so the charts of a workbook give way to its sheets (office-parse.ts withCharts)
      env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0', NO_COLOR: '1', INPUT_BYTES: String(bytes.byteLength), OFFICE_DEADLINE_MS: String(Date.now() + timeoutMs) },
    })
    if (r.killed === 'aborted') signal?.throwIfAborted()
    if (r.killed === 'timeout') throw new ConverterStopped(tooComplex(`reading it took longer than ${timeoutMs / 1000} s`).message)
    if (r.killed === 'memory') throw tooComplex(`reading it needed more than ${OFFICE_WORKER_RSS_MIB} MB of memory`)
    if (r.killed === 'output') throw tooComplex(`more than ${OFFICE_TEXT_MAX / 1024 / 1024} MB of text`)
    if (r.code === TOOL_ERROR_EXIT) throw new ToolError(r.stderr.trim().slice(0, 500))
    // stopped by runIsolated for another reason (its work folder replaced)
    if (r.code === null) throw tooComplex('the reader ran out of memory or time')
    // killed by the converter cgroup (memory.max) or a CPU rlimit: a signal (128 + the signal); only a SIGKILL may pass
    // on a less busy server (pipeThrough)
    if (r.code >= 128) { const why = tooComplex('the reader ran out of memory or time'); throw r.code === 128 + 9 ? new ConverterStopped(why.message) : why }
    if (r.code !== 0) throw new ToolError(`could not convert the file to text (office reader: ${r.stderr.trim().split('\n')[0]?.slice(0, 200) || 'exit ' + r.code})`)
    return r.stdout.toString('utf8')
  })
}

/** what a file the office worker makes may weigh (make_file's .hwpx) */
export const OFFICE_WRITE_MAX = 64 * 1024 * 1024

/** The bytes of a file the office worker makes (mode `hwpx-write`: make_file's Hangul document, files/hwpx-write.ts),
 * isolated and limited like its reads. A refusal of the request is a ToolError with the worker's own message.
 * maxOut: the largest answer (the PDF tools take larger files: pdf-pages.ts PDF_OUTPUT_MAX); a larger request gets more
 * time, as a read does (officeWorkerTimeoutMs). */
export async function officeWorkerWrite(mode: string, request0: Uint8Array | (() => Promise<Uint8Array>), signal?: AbortSignal, maxOut = OFFICE_WRITE_MAX): Promise<Buffer> {
  const script = await officeWorkerScript()
  return officeWorkerSlot(async () => {
    signal?.throwIfAborted()
    // a request made inside the slot (a dashboard's sheet: artifacts/sheet-bind.ts): its bytes are read only once a
    // worker is free, so waiting requests hold no file's bytes
    const request = typeof request0 === 'function' ? await request0() : request0
    signal?.throwIfAborted()
    const timeoutMs = officeWorkerTimeoutMs(request.byteLength)
    const r = await runIsolated({
      cmd: process.execPath, args: ['--smol', '--no-env-file', script, mode], stdin: request, readPaths: [path.dirname(script)],
      timeoutMs, maxStdout: maxOut, maxRssMiB: OFFICE_WORKER_RSS_MIB, signal,
      env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0', NO_COLOR: '1' },
    })
    if (r.killed === 'aborted') signal?.throwIfAborted()
    const failed = (why: string) => new ToolError(`the document could not be made (${why}); nothing was saved`)
    if (r.killed === 'timeout') throw failed(`it took longer than ${timeoutMs / 1000} s`)
    if (r.killed === 'memory') throw failed(`it needed more than ${OFFICE_WORKER_RSS_MIB} MB of memory`)
    if (r.killed === 'output') throw failed(`the file would be larger than ${maxOut / 1024 / 1024} MB`)
    if (r.code === TOOL_ERROR_EXIT) throw new ToolError(r.stderr.trim().slice(0, 1500))
    if (r.code !== 0) throw failed(r.code === null || r.code >= 128 ? 'the writer ran out of memory or time' : `office writer: ${r.stderr.trim().split('\n')[0]?.slice(0, 200) || 'exit ' + r.code}`)
    return r.stdout
  })
}

/** zip formats whose pictures, media, fonts and embedded files are emptied before a reader gets them (zip-slim.ts) */
const SLIM_EXT = new Set(['docx', 'pptx', 'odt', 'xlsx', 'hwpx'])
/** below this the original goes as it is: copying the parts would cost more than it saves */
const SLIM_FROM = 1024 * 1024

export async function extractText(name: string, original: Uint8Array, tools: Tools, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  tools.quarantine?.assertBytes(original)
  const e = ext(name)
  // what makes a big Office file big is its pictures and media, which no reader turns into text: they are emptied
  // first, so a 150 MB deck reads like the few MB of its slides (docs/decisions/20261118-limits-office-read.md)
  // only when it saves a real part of the file (over a quarter): a copy of an .xlsx with one small picture is not worth
  // its memory, and slimZip decides that before it makes the copy
  const slim = SLIM_EXT.has(e) && original.byteLength >= SLIM_FROM ? slimZip(original, undefined, { minDropped: original.byteLength / 4 }) : null
  const bytes = slim?.bytes ?? original
  // a spreadsheet or Hangul file expands many times in memory: refused above the cap where limits apply (Linux, a
  // plan; system/limits.ts) before a worker starts, counted without the emptied media; smaller ones still meet the
  // worker's own limits (memory, time)
  if (IN_PROCESS_EXT.has(e) && bytes.byteLength > inProcessParseMax()) throw new ToolError(TOO_BIG_IN_PROCESS)
  switch (e) {
    case 'docx': case 'pptx': case 'odt': {
      if (!tools.pandoc) throw new ToolError('pandoc is not installed on the server')
      // a body line that starts like a section label (`=== `) gets a space in front, so only the real labels of the
      // extra text below are at the start of a line; then the slide and heading marks (pandocMarks) become labels
      const body = pandocBody(tools.pandoc, e, bytes, signal, tools.stoppedPartFails)
      if (e === 'odt') return body
      // both are waited for, so no converter of this file still runs when the text (or its failure) is given
      const [text, extra] = await Promise.allSettled([body, extraText(e, bytes, signal, tools.stoppedPartFails)])
      if (text.status === 'rejected') throw text.reason
      if (extra.status === 'rejected') throw extra.reason
      return extra.value ? `${text.value.trimEnd()}\n\n${extra.value}\n` : text.value
    }
    case 'xlsx': case 'xls': case 'ods':
      return officeWorkerText(e, bytes, signal, tools.sheet)
    case 'hwp': case 'hwpx':
      return officeWorkerText(e, bytes, signal)
    case 'pdf': {
      if (!tools.pdftotext && !tools.ocr) throw new ToolError('pdftotext is not installed on the server')
      if (tools.textLayerOnly) {
        if (tools.pdftotext) return pipeThrough([tools.pdftotext, '-layout', '-enc', 'UTF-8', '-', '-'], bytes, converterReadTimeoutMs(bytes.byteLength), signal)
        return pipeThrough([tools.ocr!, '--layer'], bytes, converterReadTimeoutMs(bytes.byteLength), signal)
      }
      if (tools.pdftotext) {
        const text = await pipeThrough([tools.pdftotext, '-layout', '-enc', 'UTF-8', '-', '-'], bytes, converterReadTimeoutMs(bytes.byteLength), signal)
        // a scanned page (no text layer): OCR, which keeps the text layer of the other pages
        if (!tools.ocr || !looksScanned(text)) return text
      }
      return ocr(tools.ocr!, bytes, true, signal)
    }
    default: {
      if (tools.ocr && !tools.textLayerOnly && (IMAGE_EXT as readonly string[]).includes(e)) return ocr(tools.ocr, bytes, false, signal)
      // UTF-16 text (Windows tools write it): its zero bytes are not binary (QA TC-4950)
      const wide = utf16Text(bytes)
      if (wide !== null) return wide
      const head = bytes.subarray(0, 8000)
      if (head.includes(0)) throw new ToolError('this is a binary file; it cannot be shown as text')
      return decodeText(bytes)
    }
  }
}

/**
 * A pandoc Lua filter that marks where each slide starts (PowerPoint: pandoc's slide headers have the id slide-N, N its
 * place in the show order, hidden slides included, like PowerPoint's own numbers) and which paragraphs are headings
 * (Word, OpenDocument). The marks are lines that start with U+0001, which no Office XML text can hold; markLines turns
 * them into `=== Slide N ===` and Markdown headings, so files/locations.ts can tell the slide or section of any line.
 */
const MARKS_LUA = `function Pandoc(doc)
  local kind = pandoc.utils.stringify(doc.meta['mycel-marks'] or '')
  local out = pandoc.List()
  for _, b in ipairs(doc.blocks) do
    if b.t == 'Header' and kind == 'slides' then
      local n = b.identifier:match('^slide%-(%d+)$')
      if n then out:insert(pandoc.RawBlock('plain', '\\1S' .. n)) end
      out:insert(b)
    elseif b.t == 'Header' and kind == 'headings' then
      local inl = pandoc.List({ pandoc.Str('\\1H' .. tostring(math.min(b.level, 6)) .. '\\1') })
      inl:extend(b.content)
      out:insert(pandoc.Plain(inl))
    else
      out:insert(b)
    end
  end
  -- a Word title, subtitle, author, date and abstract are paragraphs of the document that the reader keeps only in
  -- the metadata, which plain text without a template leaves out: they come first, as they stand in the file
  if kind == 'headings' then
    local front = pandoc.List()
    for _, key in ipairs({ 'title', 'subtitle', 'author', 'date' }) do
      local v = doc.meta[key]
      if v then
        local items = (pandoc.utils.type(v) == 'List') and v or { v }
        for _, it in ipairs(items) do
          local s = pandoc.utils.stringify(it)
          if s ~= '' then front:insert(pandoc.Para({ pandoc.Str(s) })) end
        end
      end
    end
    local abstract = doc.meta['abstract']
    if abstract then
      if pandoc.utils.type(abstract) == 'Blocks' then front:extend(abstract)
      else
        local s = pandoc.utils.stringify(abstract)
        if s ~= '' then front:insert(pandoc.Para({ pandoc.Str(s) })) end
      end
    end
    front:extend(out)
    out = front
  end
  doc.blocks = out
  return doc
end
`
let marksDir: string | null = null
/** The filter file, written once per process into a private folder the converter may read (tools/isolate.ts). */
function marksFilter(): string {
  if (marksDir && fs.existsSync(path.join(marksDir, 'marks.lua'))) return path.join(marksDir, 'marks.lua')
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pandoc-marks-')))
  fs.writeFileSync(path.join(dir, 'marks.lua'), MARKS_LUA, { mode: 0o400 })
  if (!marksDir) process.once('exit', () => { try { if (marksDir) fs.rmSync(marksDir, { recursive: true, force: true }) } catch {} })
  marksDir = dir
  return path.join(dir, 'marks.lua')
}

/** The marks of MARKS_LUA as labels: `=== Slide N ===` before a slide's text, `## heading` for a heading. A body line
 * that already starts like a Markdown heading gets a space in front (like quoteLines for `=== `), so only real
 * headings start a line with `#`. */
export function markLines(text: string, kind: 'slides' | 'headings'): string {
  return text.split('\n').map((line) => {
    if (line.charCodeAt(0) === 1) {
      const slide = /^\u0001S(\d{1,6})$/.exec(line)
      if (slide && kind === 'slides') return `${SECTION_MARK}Slide ${Number(slide[1])} ===`
      const h = /^\u0001H([1-6])\u0001(.*)$/.exec(line)
      if (h && kind === 'headings') return `${'#'.repeat(Number(h[1]))} ${h[2]!.trim()}`
      return line.replace(/\u0001/g, '')
    }
    return kind === 'headings' && /^#{1,6}(?:\s|$)/.test(line) ? ' ' + line : line
  }).join('\n')
}

/** pandoc's plain text of a .docx / .pptx / .odt with slide and heading labels; without them when the filter fails
 * (an old pandoc), as before. `stoppedFails` (Tools.stoppedPartFails): a filtered run that was stopped fails. */
async function pandocBody(pandoc: string, e: 'docx' | 'pptx' | 'odt', bytes: Uint8Array, signal?: AbortSignal, stoppedFails = false): Promise<string> {
  const kind = e === 'pptx' ? 'slides' : 'headings'
  const plain = [pandoc, '--sandbox', '-f', e, '-t', 'plain', '--wrap=none']
  let filter: string | null = null
  try { filter = marksFilter() } catch { filter = null }
  if (filter) {
    try {
      return markLines(quoteLines(await pipeThrough([...plain, '-L', filter, '-M', `mycel-marks=${kind}`], bytes, converterReadTimeoutMs(bytes.byteLength), signal, [path.dirname(filter)])), kind)
    } catch (err) {
      signal?.throwIfAborted()
      if (!(err instanceof ToolError) || (stoppedFails && err instanceof ConverterStopped)) throw err
      // the same pandoc without the filter: a damaged file fails again with its own message
    }
  }
  // without the filter, pandoc's own template still gives a Word title, author and date (not the subtitle)
  return quoteLines(await pipeThrough([...plain, ...(kind === 'headings' ? ['-s'] : [])], bytes, converterReadTimeoutMs(bytes.byteLength), signal))
}

const EXTRA_WHAT = { docx: 'headers, footers, comments, tracked changes and chart data', pptx: 'speaker notes and chart data' } as const

/**
 * The parts of a .docx / .pptx that pandoc drops, from the office worker. When they cannot be read, a labelled line
 * says so (the AI must not guess them); pandoc's body text is still given. Under the same size limit as the other
 * worker formats. `stoppedFails` (Tools.stoppedPartFails): a worker that a limit stopped fails the whole text instead.
 */
async function extraText(e: 'docx' | 'pptx', bytes: Uint8Array, signal?: AbortSignal, stoppedFails = false): Promise<string> {
  const notRead = (why: string) => `${SECTION_MARK}The ${EXTRA_WHAT[e]} of this file were not read (${why}) ===`
  if (bytes.byteLength > inProcessParseMax()) return notRead('its text parts are over 200 MB')
  try { return (await officeWorkerText(`${e}-extra`, bytes, signal)).trim() } catch (err) {
    signal?.throwIfAborted()
    if (stoppedFails && err instanceof ConverterStopped) throw err
    return notRead(err instanceof ToolError ? err.message.slice(0, 300) : 'the reader failed')
  }
}

/** C0 control characters that text never has (tab, line breaks and form feed are text) */
const CONTROL = /[\u0000-\u0008\u000E-\u001F]/

/**
 * Is this the head of a UTF-16 text file? 'bom' with a byte-order mark (ripgrep reads such a file as text, and so does
 * read). 'le' / 'be' without one, when it is plainly UTF-16: zero bytes on one side of the pairs only (the ASCII
 * characters), in at least one pair in 16, and no control characters; ripgrep takes such a file for binary and skips it. Null otherwise.
 */
export function utf16Kind(head: Uint8Array): 'bom-le' | 'bom-be' | 'le' | 'be' | null {
  if (head.length >= 2 && head[0] === 0xff && head[1] === 0xfe) return 'bom-le'
  if (head.length >= 2 && head[0] === 0xfe && head[1] === 0xff) return 'bom-be'
  const n = head.length & ~1
  if (n < 4) return null
  let even = 0, odd = 0
  for (let i = 0; i < n; i += 2) { if (head[i] === 0) even++; if (head[i + 1] === 0) odd++ }
  // a binary file has zero bytes on both sides; a UTF-16 one only on the high byte of its ASCII characters, and many:
  // at least one pair in 16 (one stray zero byte in ASCII text is not UTF-16; security review of TC-4950)
  const enough = Math.max(2, Math.ceil(n / 2 / 16))
  const le = odd >= enough && even === 0, be = even >= enough && odd === 0
  if (!le && !be) return null
  const t = decodeUtf16(head.subarray(0, n), le ? 'utf-16le' : 'utf-16be', true)
  return t !== null && !CONTROL.test(t) ? (le ? 'le' : 'be') : null
}

function decodeUtf16(bytes: Uint8Array, enc: 'utf-16le' | 'utf-16be', head = false): string | null {
  // a head may end inside a surrogate pair
  try { return new TextDecoder(enc, { fatal: !head }).decode(bytes) } catch { return null }
}

/**
 * Text of a UTF-16 file (utf16Kind), the byte-order mark dropped as ripgrep drops it, so read and grep agree on lines
 * and character positions; null when it is not UTF-16 text (or not valid UTF-16, or has control characters).
 */
export function utf16Text(bytes: Uint8Array): string | null {
  const kind = utf16Kind(bytes.subarray(0, 8000))
  if (!kind) return null
  const le = kind === 'bom-le' || kind === 'le'
  const t = decodeUtf16(kind.startsWith('bom') ? bytes.subarray(2) : bytes, le ? 'utf-16le' : 'utf-16be')
  return t !== null && !CONTROL.test(t) ? t : null
}

/**
 * Text of a plain text file: UTF-8 (a BOM is dropped) when the bytes are valid UTF-8. Otherwise legacy Korean
 * (CP949, a superset of EUC-KR) when the bytes are clearly Korean (shared `cp949Text`: no decode error, no Windows-1252
 * punctuation pair, at least 2 Hangul syllables, at least 80% of the non-ASCII characters are Hangul syllables, at
 * least 90% of the syllables are KS X 1001 pairs, no Hanja). Otherwise UTF-8 with
 * replacement characters, as before, so a Windows-1252 file does not become false Korean text.
 */
export function decodeText(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch {}
  return cp949Text(bytes) ?? new TextDecoder('utf-8').decode(bytes)
}
