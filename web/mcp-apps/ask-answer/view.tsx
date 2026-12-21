// The answer card's view: one AskOut (server/src/connectors/remote-mcp/agent/ask.ts) as the AI app shows it. The one
// thing it can answer is a one-choice question of the team's AI, by its buttons (server agent/card-answer.ts); every
// other decision stays in the Trina app, behind "Open in Trina". Every link
// goes to `open`, which asks the host to open it (the iframe never navigates).
import { CheckCircle2, ExternalLink, File, FileAudio, FileImage, FileSpreadsheet, FileText, FileVideo, Hand, Loader2, Presentation, ShieldQuestion, XCircle } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import { FileViewer, type FileApi } from './viewer'
import remarkGfm from 'remark-gfm'

export interface AskOut {
  status?: 'done' | 'running' | 'needs_you' | 'waiting_approval' | 'refused' | 'failed'
  ask_id?: string
  answer?: string
  reason?: string
  url?: string
  sources?: string[]
  files?: MadeFile[]
}
export interface Choice {
  request_id: string
  /** ask_user, dev_env_site, browser_site, escalation (the person is an admin), connect (done in the Trina app: no token) */
  kind?: string
  question: string
  options: { label: string; value: string }[]
  /** typed text is taken too */
  text?: boolean
  token?: string
}

/** the answer's files the card may show or save, each with its token (server agent/file-view.ts) */
export function tokensOf(result: unknown): Record<string, string> {
  const m = (result && typeof result === 'object' ? (result as { _meta?: Record<string, unknown> })._meta : undefined)?.['trina/file-tokens']
  const out: Record<string, string> = {}
  if (m && typeof m === 'object') for (const [k, v] of Object.entries(m)) if (typeof v === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(v)) out[k] = v
  return out
}

/** the buttons of the question the team's AI waits on, with their one-time token (server agent/card-answer.ts) */
export function choicesOf(result: unknown): Choice[] {
  const m = (result && typeof result === 'object' ? (result as { _meta?: Record<string, unknown> })._meta : undefined)?.['trina/choices']
  if (!Array.isArray(m)) return []
  return m.filter((c): c is Choice => !!c && typeof c === 'object' && typeof (c as Choice).request_id === 'string'
    && (typeof (c as Choice).token === 'string' || (c as Choice).kind === 'connect') && typeof (c as Choice).question === 'string' && Array.isArray((c as Choice).options)
    && (c as Choice).options.every((o) => o && typeof o.label === 'string' && typeof o.value === 'string')).slice(0, 3)
}

export interface MadeFile { path: string; name: string; kind: string; size: number }

/** the data URLs of the pictures the answer made (the tool result's _meta, server agent/outputs.ts) */
export function previewsOf(result: unknown): Record<string, string> {
  const m = (result && typeof result === 'object' ? (result as { _meta?: Record<string, unknown> })._meta : undefined)?.['trina/previews']
  const out: Record<string, string> = {}
  if (m && typeof m === 'object') for (const [k, v] of Object.entries(m)) if (typeof v === 'string' && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) out[k] = v
  return out
}

/** an AskOut from a tool result: structuredContent, else the JSON of its first text part */
export function askOutOf(result: unknown): AskOut | null {
  const r = (result && typeof result === 'object' ? result : {}) as { structuredContent?: unknown; content?: unknown }
  if (r.structuredContent && typeof r.structuredContent === 'object') return r.structuredContent as AskOut
  if (Array.isArray(r.content)) {
    const t = r.content.find((c: { type?: string }) => c && c.type === 'text') as { text?: string } | undefined
    if (t?.text) try { const v = JSON.parse(t.text) as unknown; return v && typeof v === 'object' ? v as AskOut : null } catch { return null }
  }
  return null
}

export const safeUrl = (u: unknown): string | null =>
  typeof u === 'string' && u.length <= 2048 && /^https?:\/\/[^\s<>"'`\\]+$/i.test(u) ? u : null

type Tone = 'ok' | 'wait' | 'you' | 'bad'
const HEADS: Record<string, { tone: Tone; title: string; note?: string }> = {
  done: { tone: 'ok', title: 'Answer from the team\'s AI' },
  running: { tone: 'wait', title: 'The team\'s AI is working on it', note: 'The answer is not ready yet. Your AI app gets it with ask_result.' },
  needs_you: { tone: 'you', title: 'Your OK is needed in Trina', note: 'The team\'s AI waits for your answer or OK. Decide in the Trina app, then ask for the result again.' },
  waiting_approval: { tone: 'wait', title: 'Waiting for an admin', note: 'An admin of your team decides on this question first, in the Trina app.' },
  refused: { tone: 'bad', title: 'Not allowed' },
  failed: { tone: 'bad', title: 'No answer' },
}
const TONE_TEXT: Record<Tone, string> = { ok: 'text-ok', wait: 'text-warn', you: 'text-info', bad: 'text-bad' }

function StatusIcon({ status }: { status?: string }) {
  const c = 'size-4 shrink-0'
  if (status === 'done') return <CheckCircle2 className={c} aria-hidden />
  if (status === 'needs_you') return <Hand className={c} aria-hidden />
  if (status === 'waiting_approval') return <ShieldQuestion className={c} aria-hidden />
  if (status === 'refused' || status === 'failed') return <XCircle className={c} aria-hidden />
  return <Loader2 className={`${c} animate-spin motion-reduce:animate-none`} aria-hidden />
}

const baseName = (p: string) => p.replace(/\/+$/, '').split('/').pop() || p
const size = (n: number) => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`
function KindIcon({ kind }: { kind: string }) {
  const c = 'size-3.5 shrink-0 text-muted'
  if (kind === 'image') return <FileImage className={c} aria-hidden />
  if (kind === 'video') return <FileVideo className={c} aria-hidden />
  if (kind === 'audio') return <FileAudio className={c} aria-hidden />
  if (kind === 'sheet') return <FileSpreadsheet className={c} aria-hidden />
  if (kind === 'slides') return <Presentation className={c} aria-hidden />
  if (kind === 'pdf' || kind === 'doc') return <FileText className={c} aria-hidden />
  return <File className={c} aria-hidden />
}

function ChoiceCard({ c, choose, connect }: { c: Choice; choose: (c: Choice, value: string) => Promise<string | null>; connect?: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const press = async (value: string) => {
    setBusy(value); setError(null)
    const why = await choose(c, value).catch(() => 'The answer could not be sent. Answer in the Trina app.')
    if (why) { setError(why); setBusy(null) }
  }
  return (
    <div className="mt-1 rounded-lg border border-line bg-soft p-3">
      <div className="answer prose prose-sm max-w-none text-[13.5px] leading-relaxed"><Markdown remarkPlugins={[remarkGfm]} skipHtml>{c.question}</Markdown></div>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {c.kind === 'connect' && connect && (
          <button type="button" onClick={connect} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-[13px] font-medium text-card hover:opacity-90">
            Connect in Trina<ExternalLink className="size-3.5" aria-hidden />
          </button>
        )}
        {c.options.map((o, i) => (
          <button key={o.value} type="button" disabled={busy !== null} onClick={() => void press(o.value)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium disabled:cursor-default disabled:opacity-60 ${i === 0 ? 'bg-ink text-card hover:opacity-90' : 'border border-line bg-card text-ink hover:border-info'}`}>
            {busy === o.value && <Loader2 className="size-3.5 animate-spin" aria-hidden />}{o.label}
          </button>
        ))}
      </div>
      {c.text && (
        <form className="mt-2.5 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) void press(typed.trim()) }}>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={2000} placeholder="Or type your answer" aria-label="Your answer" disabled={busy !== null}
            className="min-w-0 flex-1 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[13px] text-ink outline-none focus:border-info" />
          <button type="submit" disabled={busy !== null || !typed.trim()} className="cursor-pointer rounded-lg border border-line bg-card px-3 py-1.5 text-[13px] font-medium text-ink hover:border-info disabled:cursor-default disabled:opacity-50">Send</button>
        </form>
      )}
      {error && <p className="mt-2 text-[12.5px] text-bad" role="alert">{error}</p>}
    </div>
  )
}

export function AskView({ out, question, previews = {}, choices = [], choose, files: fileApi, open }: {
  out: AskOut | null; question?: string; previews?: Record<string, string>; choices?: Choice[]
  choose?: (c: Choice, value: string) => Promise<string | null>
  /** seeing and saving the answer's files in the card: absent (or without this file) = the Trina app */
  files?: FileApi & { has: (path: string) => boolean }
  open: (url: string) => void
}) {
  const [viewing, setViewing] = useState<string | null>(null)
  const status = out?.status
  const head = (status && HEADS[status]) || { tone: 'wait' as Tone, title: 'Asking the team\'s AI…' }
  const url = safeUrl(out?.url)
  /** a file chip: shown in the card where it can be, else the chat in Trina */
  const show = (p: string) => { if (fileApi?.has(p) || previews[p]) setViewing((v) => (v === p ? null : p)); else if (url) open(url) }
  const viewer = (p: string) => viewing === p && fileApi ? <FileViewer path={p} api={fileApi} preview={previews[p]} close={() => setViewing(null)} /> : null
  const pending = !status || status === 'running'
  const link = ({ href, children }: { href?: string; children?: ReactNode }) => {
    const u = safeUrl(href)
    return u ? <a href={u} onClick={(e) => { e.preventDefault(); open(u) }} className="cursor-pointer">{children}</a> : <span>{children}</span>
  }
  const files = (out?.files ?? []).filter((f) => f && typeof f.path === 'string').slice(0, 6)
  const asking = (status === 'needs_you' || status === 'waiting_approval') && choices.length > 0 && !!choose
  const pictures = files.filter((f) => previews[f.path])
  const others = files.filter((f) => !previews[f.path])
  const sources = (out?.sources ?? []).filter((s): s is string => typeof s === 'string' && s.length > 0).slice(0, 10)
  return (
    <div className="overflow-hidden bg-card text-ink" role="status" aria-live="polite">
      {pending && <div className="h-0.5 overflow-hidden bg-soft"><div className="progress-bar h-full w-2/5 bg-info" /></div>}
      <div className="flex items-center gap-2 px-4 pt-3">
        <span className={`flex items-center gap-2 text-[13px] font-semibold ${TONE_TEXT[head.tone]}`}><StatusIcon status={status} />{asking ? (choices[0]?.kind === 'escalation' ? 'Your OK as admin' : 'The team\'s AI asks you') : head.title}</span>
        <span className="ml-auto text-[11px] font-medium tracking-wide text-muted uppercase">Trina</span>
      </div>
      {question && <p className="mx-4 mt-2 line-clamp-2 border-l-2 border-line pl-2 text-[13px] text-muted">{question}</p>}
      <div className="px-4 pt-2 pb-3">
        {status === 'done' && out?.answer && (
          <div className="answer prose prose-sm max-w-none text-[14px] leading-relaxed">
            <Markdown remarkPlugins={[remarkGfm]} components={{ a: link }} skipHtml>{out.answer}</Markdown>
          </div>
        )}
        {asking ? choices.map((c) => <ChoiceCard key={c.request_id} c={c} choose={choose!} connect={url ? () => open(url) : undefined} />) : <>
          {head.note && <p className="text-[13px] text-muted">{head.note}</p>}
          {status !== 'done' && out?.reason && <p className="mt-1 text-[13px] text-ink">{out.reason}</p>}
        </>}
        {files.length > 0 && (
          <div className="mt-3">
            <div className="mb-1.5 text-[11px] font-medium tracking-wide text-muted uppercase">Files made</div>
            {pictures.length > 0 && (
              <div className={`mb-2 grid gap-2 ${pictures.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
                {pictures.map((f) => (
                  <button key={f.path} type="button" title={f.path} onClick={() => show(f.path)} className="group relative cursor-pointer overflow-hidden rounded-lg border border-line bg-soft">
                    <img src={previews[f.path]} alt={f.name} className={`block w-full ${pictures.length === 1 ? 'max-h-96 object-contain' : 'aspect-[4/3] object-cover'}`} />
                    <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/60 to-transparent px-2 pt-4 pb-1 text-left text-[11px] text-white">{f.name}</span>
                  </button>
                ))}
              </div>
            )}
            {pictures.map((f) => <div key={f.path}>{viewer(f.path)}</div>)}
            {others.length > 0 && (
              <div className="flex flex-col gap-1">
                {others.map((f) => (
                  <div key={f.path}>
                    <button type="button" title={f.path} aria-expanded={viewing === f.path} onClick={() => show(f.path)} className={`flex w-full cursor-pointer items-center gap-2 rounded-lg border bg-soft px-2.5 py-1.5 text-left text-[13px] text-ink hover:border-info ${viewing === f.path ? 'border-info' : 'border-line'}`}>
                      <KindIcon kind={f.kind} /><span className="min-w-0 flex-1 truncate">{f.name}</span><span className="shrink-0 text-[11px] text-muted">{size(f.size)}</span>
                    </button>
                    {viewer(f.path)}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {sources.length > 0 && (
          <div className="mt-3">
            <div className="mb-1.5 text-[11px] font-medium tracking-wide text-muted uppercase">Sources</div>
            <div className="flex flex-wrap gap-1.5">
              {sources.map((s) => (
                <button key={s} type="button" title={s} aria-expanded={viewing === s} onClick={() => show(s)} className={`inline-flex max-w-[16rem] cursor-pointer items-center gap-1 rounded-full border bg-soft px-2 py-0.5 text-[12px] text-ink hover:border-info ${viewing === s ? 'border-info' : 'border-line'}`}>
                  <FileText className="size-3 shrink-0 text-muted" aria-hidden /><span className="truncate">{baseName(s)}</span>
                </button>
              ))}
            </div>
            {sources.map((s) => <div key={s}>{viewer(s)}</div>)}
          </div>
        )}
      </div>
      {(url || out?.ask_id) && (
        <div className="flex items-center gap-3 border-t border-line bg-soft px-4 py-2">
          {url && (
            <button type="button" onClick={() => open(url)} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-info ${asking ? 'border border-line bg-card text-ink hover:border-info' : 'bg-ink text-card hover:opacity-90'}`}>
              Open in Trina<ExternalLink className="size-3.5" aria-hidden />
            </button>
          )}
          {out?.ask_id && <span className="ml-auto truncate font-mono text-[11px] text-muted">{out.ask_id}</span>}
        </div>
      )}
    </div>
  )
}
