// Answer Markdown (GFM + math + Mermaid + highlighted code), ported from Saram's ui.tsx / markdownExtras.tsx and
// extended from chat-proto: code blocks with language colours, copy and download; tables that copy into
// Sheets/Excel; links to team files open the preview panel, their pictures the image viewer; external images never load
// by themselves.
import 'katex/dist/katex.min.css'
import clsx from 'clsx'
import type { Element, ElementContent, Root, RootContent } from 'hast'
import { fromHtml } from 'hast-util-from-html'
import { Check, ChevronRight, Copy, Download, FileText, ImageOff, ExternalLink, Lock } from 'lucide-react'
import { Component, createContext, memo, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import { Link, useParams } from 'react-router-dom'
import rehypeKatex from 'rehype-katex'
import remarkCjkFriendly from 'remark-cjk-friendly'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { fileUrl, saveBlob } from '../lib/api'
import { classifyImage, classifyLink, isDisplayableImagePath, prepareMarkdown, teamLinkTarget } from '../lib/markdown'
import { footnotesTooHeavy, lineEnds, personWords, tableTooBig, protectMentions, remarkCapDepth, remarkFootnotesAsText, remarkGfmNoFootnotes, tooHeavyForMarkdown, type MessageMention } from '../lib/messageMarkdown'
import { LinkedText, RoomLink } from './rooms/MessageText'
import { capBlankLines } from '../lib/blankLines'
import { koreanKeep } from '../lib/koreanWords'
import { useLinkHosts } from './rooms/MessageLinkChip'
import { AppLinkChip } from './AppLinkChip'
import { appLinkRef, labelIsAddress } from '../lib/appLinks'
import { previewKind } from '../lib/preview'
import type { SourceLoc } from '@mycel/shared/api'
import { openFilePreview, openTeamFile, RoomLinkMessage, type PreviewFile } from '../lib/sidePanel'
import { baseName } from '../lib/paths'
import { useT } from '../i18n'
import { StepShownImages } from '../lib/stepImages'
import { mobileApp } from '../lib/mobile'
import { externalImageHintKey } from '../lib/appWording'
import { toast } from '../store/ui'
import { useCopy, useEdgeFade } from './ui'
import { Tooltip } from './Tooltip'
import { useGuestFolderHref } from './GuestView'
import { guestAppHref } from '../lib/guests'
import { useViewerItem } from './ImageViewer'
import { teamImageItem } from '../lib/imageViewer'
import { useDarkTheme } from '../lib/theme'
import { useGrantedLink } from '../lib/grantedLink'
import { keepPunctuation } from '../lib/keepPunctuation'
import { PersonButton } from './PersonCard'

const mathRemark = [remarkMath, { singleDollarTextMath: true }] as const
const mathRehype = [rehypeKatex, { throwOnError: false, strict: false, trust: false, maxExpand: 500 }] as const

const textOf = (n: ElementContent): string => (n.type === 'text' ? n.value : n.type === 'element' ? n.children.map(textOf).join('') : '')

/** The language and source of a fenced code block, or null for any other <pre>. */
export function codeOf(pre: Element | undefined): { lang: string | null; code: string } | null {
  const code = pre?.children[0]
  if (code?.type !== 'element' || code.tagName !== 'code') return null
  const cls = code.properties?.className
  const lang = Array.isArray(cls) ? (cls.map(String).find((c) => c.startsWith('language-'))?.slice(9) ?? null) : null
  return { lang, code: code.children.map(textOf).join('').replace(/\n$/, '') }
}

// ---------------- Mermaid ----------------
let mermaidReady: Promise<typeof import('mermaid').default> | null = null
const loadMermaid = () =>
  (mermaidReady ??= import('mermaid').then(({ default: m }) => {
    m.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral' })
    return m
  }))
/** Mermaid's theme for the app's look: a dark diagram on a dark card in the dark theme (a white box there glared), the
 * light one otherwise. A copy keeps the diagram's source (lib/richCopy.tsx), so the look never travels with it. */
export const mermaidTheme = (dark: boolean) => (dark ? 'dark' : 'neutral')
/** drawn diagrams, by theme and source */
const drawn = new Map<string, string>()
/** One drawing at a time, each with its own theme: Mermaid's settings are global and its render reads them when it
 * runs, so a theme set for one drawing must not reach another still waiting. */
let drawing: Promise<unknown> = Promise.resolve()
const drawMermaid = (theme: ReturnType<typeof mermaidTheme>, code: string): Promise<string> => {
  const next = drawing.then(async () => {
    const m = await loadMermaid()
    m.initialize({ startOnLoad: false, securityLevel: 'strict', theme })
    return (await m.render(`mmd-${Math.random().toString(36).slice(2)}`, code)).svg
  })
  drawing = next.catch(() => {})
  return next
}

/** A Mermaid diagram in an answer. Shows the source while it is still being written or doesn't parse. */
export function MermaidBlock({ code }: { code: string }) {
  const t = useT()
  const theme = mermaidTheme(useDarkTheme())
  const key = `${theme}\n${code}`
  // the picture shown and the theme it was drawn with (the last one stays while the other look's is drawn)
  const [shown, setShown] = useState<{ svg: string; theme: string } | null>(() => (drawn.has(key) ? { svg: drawn.get(key)!, theme } : null))
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (drawn.has(key)) {
      setShown({ svg: drawn.get(key)!, theme })
      setFailed(false)
      return
    }
    let live = true
    void loadMermaid().catch(() => {})
    // wait for the fence to stop changing (streaming) before drawing
    const timer = setTimeout(async () => {
      const draw = async () => {
        if (document.visibilityState !== 'visible') await new Promise((r) => document.addEventListener('visibilitychange', r, { once: true }))
        await document.fonts.ready
        return drawMermaid(theme, code)
      }
      try {
        const out = await draw().catch(async () => {
          await new Promise((r) => setTimeout(r, 700))
          return draw()
        })
        drawn.set(key, out)
        if (live) {
          setShown({ svg: out, theme })
          setFailed(false)
        }
      } catch {
        if (live) setFailed(true)
      }
    }, 400)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [key, code, theme])
  if (shown && !failed)
    return (
      // securityLevel strict: mermaid sanitizes labels (DOMPurify) and turns off click handlers. The card is the colour
      // of the theme the picture was drawn with
      <div role="img" aria-label={t('md.diagram')} className={clsx('not-prose my-3 flex justify-center overflow-x-auto rounded-lg border border-line p-4 [&_svg]:h-auto [&_svg]:max-w-full', shown.theme === 'dark' ? 'bg-surface' : 'bg-white')} data-theme={shown.theme} data-testid="md-mermaid" dangerouslySetInnerHTML={{ __html: shown.svg }} />
    )
  return <CodeBlock lang="mermaid" code={code} />
}

// ---------------- code ----------------
let hljsReady: Promise<typeof import('highlight.js').default> | null = null
const loadHljs = () => (hljsReady ??= import('highlight.js/lib/common').then((m) => m.default))
const LANG_EXT: Record<string, string> = { javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts', python: 'py', py: 'py', bash: 'sh', sh: 'sh', shell: 'sh', json: 'json', yaml: 'yml', yml: 'yml', html: 'html', css: 'css', sql: 'sql', go: 'go', rust: 'rs', java: 'java', tsx: 'tsx', jsx: 'jsx', markdown: 'md', md: 'md', xml: 'xml', csv: 'csv', mermaid: 'mmd' }

export function CodeBlock({ lang, code }: { lang: string | null; code: string }) {
  const t = useT()
  const [html, setHtml] = useState<string | null>(null)
  const { copied, copy } = useCopy()
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      void loadHljs().then((h) => {
        if (!live) return
        try {
          // highlight.js escapes the source; its output only contains <span class="hljs-…">
          const out = lang && h.getLanguage(lang) ? h.highlight(code, { language: lang, ignoreIllegals: true }) : code.length < 20_000 ? h.highlightAuto(code) : null
          setHtml(out?.value ?? null)
        } catch {
          setHtml(null)
        }
      })
    }, 150)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [lang, code])
  return (
    <div className="not-prose group my-3 overflow-hidden rounded-lg bg-code-bg text-code-ink dark:ring-1 dark:ring-line">
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-1 text-xs text-[#b9b3a8] select-none">
        <span>{lang ?? t('md.code')}</span>
        <span className="flex items-center gap-1 max-md:gap-3">
          <button type="button" className="touch-hit flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-white/10 hover:text-white" onClick={() => void copy(code)} aria-label={copied ? t('common.copied') : t('md.copyCode')}>
            {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
            <span>{copied ? t('common.copied') : t('common.copy')}</span>
          </button>
          <Tooltip label={t('md.downloadCode')}>
            <button type="button" className="touch-hit rounded p-1 hover:bg-white/10 hover:text-white" aria-label={t('md.downloadCode')} onClick={() => saveBlob(new Blob([code], { type: 'text/plain;charset=utf-8' }), `code.${LANG_EXT[lang ?? ''] ?? 'txt'}`)}>
              <Download size={13} aria-hidden />
            </button>
          </Tooltip>
        </span>
      </div>
      <pre className="m-0 overflow-x-auto p-3 text-code leading-5">
        {html !== null ? <code className="hljs font-mono" dangerouslySetInnerHTML={{ __html: html }} /> : <code className="font-mono">{code}</code>}
      </pre>
    </div>
  )
}

// ---------------- tables ----------------
/** A table with a copy button: tab-separated text (cells land in their own Sheets/Excel cells) + a plain HTML table. */
function CopyableTable({ children }: { children: ReactNode }) {
  const t = useT()
  const ref = useRef<HTMLTableElement>(null)
  // a table wider than the answer scrolls sideways: the edge with more columns behind it fades, so the cut reads as "scroll"
  const scroller = useRef<HTMLDivElement>(null)
  useEdgeFade(scroller)
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    const rows = [...ref.current!.rows].map((r) => [...r.cells].map((c) => ({ head: c.tagName === 'TH', text: c.innerText.replace(/\s*\n\s*/g, ' ').trim() })))
    const tsv = rows.map((r) => r.map((c) => c.text.replace(/\t/g, ' ')).join('\t')).join('\n')
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const html = `<table>${rows.map((r) => `<tr>${r.map((c) => (c.head ? `<th>${esc(c.text)}</th>` : `<td>${esc(c.text)}</td>`)).join('')}</tr>`).join('')}</table>`
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([tsv], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })])
    } catch {
      await navigator.clipboard.writeText(tsv).catch(() => {})
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    // the button sits under the table on the right, over nothing (on its top border it covered the last header cell);
    // phones: always shown, screens with a pointer: on hover or focus, like a quote's copy button
    <div className="group relative my-3 flex flex-col">
      <div className="relative">
        {/* a wider fade than the tab rows, and a round arrow at the cut edge: the mask alone is faint on the dark page */}
        <div ref={scroller} className="edge-fade peer overflow-x-auto rounded-lg border border-line [--fade:3rem]!" data-testid="md-table-scroll">
          <table ref={ref} className="m-0 min-w-full text-sm">
            {children}
          </table>
        </div>
        <span className="pointer-events-none absolute top-1/2 right-1.5 hidden size-6 -translate-y-1/2 items-center justify-center rounded-full border border-line-strong bg-surface text-muted shadow-sm peer-data-[fade-end]:flex" aria-hidden data-testid="md-table-more">
          <ChevronRight size={14} />
        </span>
      </div>
      <button
        type="button"
        onClick={copy}
        title={t('md.copyTableHint')}
        className="mt-1 flex items-center gap-1 self-end rounded-md px-1.5 py-0.5 text-xs font-medium text-muted transition select-none hover:bg-hover hover:text-ink sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
      >
        {copied ? <Check size={12} className="text-ok" aria-hidden /> : <Copy size={12} aria-hidden />}
        {copied ? t('common.copied') : t('md.copyTable')}
      </button>
    </div>
  )
}

// ---------------- quotes ----------------
/** A quote with its own quiet copy button (an ad option, a message draft: each block copies on its own). Phones: the
 * button is always there, under the quote on the right; screens with a pointer: on hover or focus. No frame added.
 * Only top-level quotes of an assistant answer (labelQuotes, `copyQuotes`); `label` names what it copies. */
function CopyableQuote({ label, children }: { label: string; children: ReactNode }) {
  const t = useT()
  const ref = useRef<HTMLQuoteElement>(null)
  const { copied, copy } = useCopy()
  return (
    <div className="group/quote relative my-3 flex flex-col [&>blockquote]:my-0!" data-testid="copyable-quote">
      {/* upright and without the typography's added quote marks: an option to copy, not a citation (Korean has no italics) */}
      <blockquote ref={ref} className="not-italic [&>p:first-of-type]:before:content-none [&>p:last-of-type]:after:content-none">
        {children}
      </blockquote>
      <button
        type="button"
        onClick={() => void copy((ref.current?.innerText ?? ref.current?.textContent ?? '').trim())}
        aria-label={copied ? t('common.copied') : t('md.copyQuote', { what: label })}
        className="not-prose mt-1 flex items-center gap-1 self-end rounded-md px-1.5 py-0.5 text-xs font-medium text-muted transition select-none hover:bg-hover hover:text-ink [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within/quote:opacity-100 [@media(hover:hover)]:group-hover/quote:opacity-100"
        data-testid="copy-quote"
      >
        {copied ? <Check size={12} className="text-ok" aria-hidden /> : <Copy size={12} aria-hidden />}
        {copied ? t('common.copied') : t('common.copy')}
      </button>
    </div>
  )
}

/** The plain text of a table cell (its Markdown node). */
const cellText = (n: Element | ElementContent | undefined): string =>
  !n ? '' : n.type === 'text' ? n.value : 'children' in n ? n.children.map((c) => cellText(c as ElementContent)).join('') : ''
/** A number, amount, percent or date ("1,234.5", "-12%", "$3.2M", "2026-11-04"): it must not break over two lines. */
/** A cell that is one number, amount or count ("1,234,567", "₩987,654", "12,345건", "3.5만 원", "42%"): kept on one line,
 * its digits the same width. A unit after it may be up to 3 Latin letters, or one or two short words (1–2 letters each)
 * of Korean, Japanese or Chinese ("원", "만 원", "件"), so a Korean amount no longer wraps on a phone. */
export const isNumberCell = (text: string) => /^[-+−(]?[$€£¥₩]?\s?\d[\d.,:/\s-]*(%|[A-Za-z]{1,3}|[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{1,2}(\s?[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{1,2})?)?\)?$/u.test(text.trim())

// ---------------- links and images ----------------
/** Team files this viewer may open, where the text is shown to people with different access (an AI answer in a team
 * chat room: RoomMessage.openable). Inside it, a link or picture of any other team file is its name with a lock
 * (LockedFile): no chip to open, no picture loaded. Absent (null), as in the person's own chats, every team link is a
 * chip. */
const OpenableFiles = createContext<ReadonlySet<string> | null>(null)
/** The copies that went with the text (an answer shared with its files attached: RoomMessage.attachedLinks), by the link
 * as the text writes it: a link the viewer may not open as a team file opens its copy instead of showing a lock. */
const AttachedCopies = createContext<ReadonlyMap<string, PreviewFile> | null>(null)
/** Text from outside the team folder (a room file, a file picked on this computer): a team picture it names is a link to
 * open, never loaded by itself, so another person's file cannot put the viewer's own pictures into its page. */
const TeamImagesAsLinks = createContext(false)
/** A chat's own copies of files (docs/decisions/20261121-share-chat-files.md: files the chat made in its creator's own
 * folder, added to a chat shared with people), by the team path they were copied from, and the chat for an ask. Inside
 * that chat a link to such a path opens the chat's copy for everyone, the creator included (one file, not two). `ask`
 * (any shared chat): a link that does not open for me asks the side panel what I can do (components/ChatFileAsk.tsx:
 * ask the creator to add it, or ask to view a teammate's file linked here). */
export const ChatLinks = createContext<{ chatId: string; copies: ReadonlyMap<string, PreviewFile>; ask: boolean } | null>(null)
function useLinkTarget(path: string) {
  const chat = useContext(ChatLinks)
  const roomTarget = teamLinkTarget(path, useContext(OpenableFiles), useContext(AttachedCopies))
  const copy = chat?.copies.get(path.replace(/^\/+|\/+$/g, ''))
  return copy ? { kind: 'copy' as const, copy } : roomTarget
}
/** The chat a team link opens from, when the panel may offer an ask there. */
const useAskChat = () => { const c = useContext(ChatLinks); return c?.ask ? c.chatId : null }

/** A file the AI made or mentioned: a link in the sentence, with a small file icon at the text's height, that opens the
 *  preview panel (which has the download; a file without a viewer shows the "can't be previewed" notice and a
 *  download button there). No frame, divider or button of its own: it reads like a word and wraps like one. In a room,
 *  one the viewer may not open but whose copy went with the message opens the copy (the same link, its tip says so). */
function TeamFileLink({ path, at, children }: { path: string; at?: SourceLoc; children: ReactNode }) {
  const t = useT()
  const target = useLinkTarget(path)
  const askChat = useAskChat()
  const room = useContext(RoomLinkMessage)
  if (target.kind === 'locked') return <LockedFile path={path}>{children}</LockedFile>
  const copy = target.kind === 'copy' ? target.copy : null
  const canPreview = previewKind(copy?.name ?? path) !== null
  return (
    <button
      type="button"
      onClick={() => (copy ? openFilePreview(copy) : openTeamFile(path, at, askChat, room))}
      className="not-prose inline rounded-sm text-left font-medium text-accent-text underline decoration-accent-text/40 underline-offset-2 [overflow-wrap:anywhere] hover:decoration-accent-text"
      title={copy ? t('rooms.fileAttachedCopy') : canPreview ? t('common.preview') : t('preview.unsupportedShort')}
      data-testid="team-file-chip"
      data-copy={copy ? '' : undefined}
    >
      <FileText className="mr-0.5 inline-block size-[0.95em] shrink-0 align-[-0.125em]" aria-hidden />
      {children}
    </button>
  )
}

/** A file of a chat (an answer's attached file, docs/AGENTS/plan/20261121-0652-places-outputs.md): the same chip as a
 * team file's, opening the chat file's viewer (its bytes behind the chat's own file route and its checks). A link by the
 * AI's own name (chat:files/<id>/<name>) is of the chat on screen; with no chat on screen it is its words only. */
function ChatFileLink({ chatId, fileId, name, children }: { chatId: string | null; fileId: string; name: string | null; children: ReactNode }) {
  const t = useT()
  const here = useParams().chatId ?? null
  const chat = chatId ?? here
  if (!chat) return <span>{children}</span>
  const shown = (name ?? '').trim() || 'file'
  return (
    <button
      type="button"
      onClick={() => openFilePreview({ source: 'chat', chatId: chat, fileId, name: shown })}
      className="not-prose inline rounded-sm text-left font-medium text-accent-text underline decoration-accent-text/40 underline-offset-2 [overflow-wrap:anywhere] hover:decoration-accent-text"
      title={previewKind(shown) !== null ? t('common.preview') : t('preview.unsupportedShort')}
      data-testid="chat-file-chip"
    >
      <FileText className="mr-0.5 inline-block size-[0.95em] shrink-0 align-[-0.125em]" aria-hidden />
      {children}
    </button>
  )
}

/** A team file this viewer may not open (a room message's link or picture): its name after a lock, where a link would be.
 * Hover or keyboard focus says why ("열 수 없어요: 옮겨졌거나 지워졌거나 권한이 없어요"); a tap or click says it too (a toast:
 * touch has no tooltip). Nothing of the file is loaded and nothing says whether it exists, so the words name every
 * reason: a file moved after the message was sent is locked too (QA TC-063). */
/** An address inside the app in an answer. A guest has no 파일 screen (App.tsx NotForGuests: /files goes Home): a folder
 * link opens their project's files screen, or is plain text where no screen of theirs lists it. */
function AppLink({ href, children }: { href: string; children: ReactNode }) {
  const guestFolder = useGuestFolderHref()
  const to = guestFolder ? guestAppHref(href, guestFolder) : href
  return to ? <Link to={to}>{children}</Link> : <span>{children}</span>
}

function LockedFile({ children, path }: { children: ReactNode; path?: string }) {
  const t = useT()
  const why = t('rooms.fileNoAccess')
  // shared with me since (the sender's "Let them view", docs/decisions/20261116-ai-share-who-can-open.md): the folder
  // still does not let me in, the file's own link does
  const link = useGrantedLink(path)
  // in a room message: the panel offers to ask to view it (components/RoomFileAsk.tsx, QA S-120)
  const room = useContext(RoomLinkMessage)
  if (link) {
    return (
      <Link to={`/f/${link}`} className="not-prose inline rounded-sm text-left font-medium text-accent-text underline decoration-accent-text/40 underline-offset-2 [overflow-wrap:anywhere] hover:decoration-accent-text" title={t('common.preview')} data-testid="team-file-shared-link">
        <FileText className="mr-0.5 inline-block size-[0.95em] shrink-0 align-[-0.125em]" aria-hidden />
        {children}
      </Link>
    )
  }
  return (
    <Tooltip label={why} description>
      <button
        type="button"
        onClick={() => (room && path ? openTeamFile(path, null, null, room) : toast({ level: 'info', text: why }))}
        className={clsx('not-prose inline rounded-sm text-left text-muted [overflow-wrap:anywhere]', room && path ? 'cursor-pointer hover:underline' : 'cursor-default')}
        data-testid="team-file-text"
      >
        <Lock className="mr-0.5 inline-block size-[0.9em] shrink-0 align-[-0.1em]" aria-hidden data-testid="team-file-lock" />
        {children}
        <span className="sr-only"> ({why})</span>
      </button>
    </Tooltip>
  )
}

/** An image on the team server (answers, shared browser screenshots). A click opens the image viewer (with the other
 * pictures of its chat or room by ← →; elsewhere alone). In a room, one the viewer may not open is its name after a
 * lock, or a link to its copy when that went with the message (the copy's thumbnail is under the message already). */
export function TeamImage({ path, alt, className }: { path: string; alt?: string; className?: string }) {
  const t = useT()
  const [failed, setFailed] = useState(false)
  const target = useLinkTarget(path)
  const askChat = useAskChat()
  const room = useContext(RoomLinkMessage)
  const asLink = useContext(TeamImagesAsLinks)
  // a picture one of the answer's steps shows already (lib/stepImages.ts): not drawn a second time in its text
  const shownAbove = useContext(StepShownImages).has(path)
  const drawn = target.kind === 'team' && !asLink && !shownAbove && isDisplayableImagePath(path) && !failed
  const viewer = useViewerItem(drawn ? (meta) => teamImageItem(path, alt || baseName(path) || t('md.image'), meta) : null)
  if (shownAbove) return null
  if (target.kind === 'locked') return <LockedFile>{alt || baseName(path) || t('md.image')}</LockedFile>
  if (target.kind === 'copy') return <TeamFileLink path={path}>{alt || target.copy.name}</TeamFileLink>
  if (asLink) return <TeamFileLink path={path}>{alt || baseName(path) || t('md.image')}</TeamFileLink>
  if (!isDisplayableImagePath(path) || failed)
    return (
      <button type="button" className="not-prose inline-flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-xs text-muted" onClick={() => openTeamFile(path, null, askChat, room)}>
        <ImageOff size={14} aria-hidden /> {alt || baseName(path) || t('md.image')}
      </button>
    )
  return (
    <Tooltip label={t('md.openImage', { name: alt || baseName(path) })}>
      <button type="button" ref={viewer.ref} className="not-prose my-2 inline-block" onClick={viewer.open} aria-label={t('md.openImage', { name: alt || baseName(path) })} data-testid="md-image">
        <img src={fileUrl(path, 'inline')} alt={alt ?? ''} loading="lazy" onError={() => setFailed(true)} className={className ?? 'max-h-80 rounded-lg border border-line'} />
      </button>
    </Tooltip>
  )
}

/** A chat upload's thumbnail named in an answer. In text from outside the team folder (TeamImagesAsLinks) it is not
 * loaded by itself either: only its words. */
function AttachmentThumb({ url, alt }: { url: string; alt?: string }) {
  const t = useT()
  if (useContext(TeamImagesAsLinks)) return <span className="text-faint">[{alt || t('md.image')}]</span>
  return <img src={url} alt={alt ?? ''} className="max-h-60 rounded-lg" />
}

/** An external image: not loaded (its URL could carry data out); the person opens it in a new tab if they want (in the
 * phone app it opens in the phone's browser, lib/appWording.ts). */
function ExternalImage({ href, host, alt }: { href: string; host: string; alt?: string }) {
  const t = useT()
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" className="not-prose my-1 inline-flex max-w-full items-center gap-2 rounded-lg border border-dashed border-line-strong px-3 py-2 text-xs text-muted no-underline hover:bg-hover" title={href}>
      <ExternalLink size={14} className="shrink-0" aria-hidden />
      <span className="min-w-0">
        <span className="block font-medium text-ink">{t('md.externalImage', { host })}</span>
        {alt && <span className="block truncate">{alt}</span>}
        <span className="block">{t(externalImageHintKey(!!mobileApp()))}</span>
      </span>
    </a>
  )
}

const origin = () => (typeof location === 'undefined' ? 'http://localhost' : location.origin)

// defined once: inline component functions are new types on every render, which remounts (and resets) diagrams
const COMPONENTS: Components = {
  table: ({ children }) => <CopyableTable>{children}</CopyableTable>,
  td: ({ node, className, ...props }) => <td {...props} className={clsx(className, isNumberCell(cellText(node)) && 'whitespace-nowrap tabular-nums') || undefined} />,
  a: ({ href, children }) => <AnswerLink href={href}>{children}</AnswerLink>,
  pre: ({ node, children }) => {
    const c = codeOf(node)
    if (!c) return <pre className="overflow-x-auto">{children}</pre>
    return c.lang === 'mermaid' ? <MermaidBlock code={c.code} /> : <CodeBlock lang={c.lang} code={c.code} />
  },
  img: ({ src, alt }) => {
    const k = classifyImage(typeof src === 'string' ? src : undefined, origin())
    if (k.kind === 'team-file') return <TeamImage path={k.path} alt={alt} />
    if (k.kind === 'attachment-thumb') return <AttachmentThumb url={k.url} alt={alt} />
    if (k.kind === 'inline-data') return <img src={k.src} alt={alt ?? ''} className="max-h-80 rounded-lg" />
    if (k.kind === 'external') return <ExternalImage href={k.href} host={k.host} alt={alt} />
    return <span className="text-faint">[{alt}]</span>
  },
}

/** The text of a link's label when it is only text (an autolinked address is one string, or an array of one). */
const labelText = (children: ReactNode): string | null => (typeof children === 'string' ? children : Array.isArray(children) && children.length === 1 && typeof children[0] === 'string' ? children[0] : null)

/** A link in an answer. A bare address of something in this app (a chat, a project, a conversation, a file link, a
 * folder or a file) is a chip with its name for this viewer (AppLinkChip.tsx); a link with its own words keeps them. In
 * a room (OpenableFiles set) a team file keeps its lock-or-copy rule (TeamFileLink). */
function AnswerLink({ href, children }: { href: string | undefined; children: ReactNode }) {
  const hosts = useLinkHosts()
  const openable = useContext(OpenableFiles)
  const label = labelText(children)
  const app = href && label !== null && labelIsAddress(label, href) ? appLinkRef(href, hosts, origin()) : null
  if (app && !(app.kind === 'file' && openable !== null)) return <AppLinkChip link={app} />
  return <AnswerLinkPlain href={href}>{children}</AnswerLinkPlain>
}

function AnswerLinkPlain({ href, children }: { href: string | undefined; children: ReactNode }) {
  const l = classifyLink(href, origin())
  if (l.kind === 'team-file') return <TeamFileLink path={l.path} at={l.at}>{children}</TeamFileLink>
  if (l.kind === 'chat-file') return <ChatFileLink chatId={l.chatId} fileId={l.fileId} name={l.name ?? labelText(children)}>{children}</ChatFileLink>
  if (l.kind === 'app') return <AppLink href={l.href}>{children}</AppLink>
  if (l.kind === 'external')
    return (
      <a href={l.href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">
        {children}
      </a>
    )
  return <span>{children}</span>
}
/** An assistant answer's Markdown: the top-level quotes labelQuotes named get a copy button each; other quotes stay
 * plain quotes, as in files, docs, artifacts and the rest of the app. */
const COMPONENTS_ANSWER: Components = {
  ...COMPONENTS,
  blockquote: ({ node, children }) => {
    const label = node?.properties?.dataQuoteLabel
    return typeof label === 'string' ? <CopyableQuote label={label}>{children}</CopyableQuote> : <blockquote>{children}</blockquote>
  },
}

// cjk-friendly: "**마일스톤(◆)**으로" is bold (CommonMark ends emphasis only before punctuation or a space, and Korean
// particles follow the closing ** directly); remarkCapDepth: nothing nested deeper than lib/messageMarkdown.ts MAX_NEST;
// strike only between double tildes ("~~old~~"): a single "~" is a range in Korean, Japanese and Chinese answers
// ("3~12초 … 1~2개" was struck through, QA TC-r2a-02), so it stays a word, as in people's messages (REMARK_PERSON)
export const REMARK = [[remarkGfm, { singleTilde: false }] as never, remarkCjkFriendly, mathRemark as never, remarkCapDepth as never]
/** REMARK for a text whose footnotes would take seconds to read (lib/messageMarkdown.ts footnotesTooHeavy): GFM
 * without footnotes, their marks as words. */
const REMARK_NO_FOOTNOTES = [[remarkGfmNoFootnotes, { singleTilde: false }] as never, remarkCjkFriendly, mathRemark as never, remarkCapDepth as never, remarkFootnotesAsText as never]
/** The remark steps for an AI's answer (or a file) of this text. */
export const remarkFor = (text: string) => (footnotesTooHeavy(text) ? REMARK_NO_FOOTNOTES : REMARK)

/** Markdown that fails to draw (whatever the reason) is its plain words, and costs that one text, not the page around
 * it (a message in a room is drawn for everyone who opens the room). `resetKey`: the text; a new one is tried again. */
export class MarkdownBoundary extends Component<{ fallback: ReactNode; resetKey: string; children?: ReactNode }, { failed: boolean; key: string }> {
  state = { failed: false, key: this.props.resetKey }
  static getDerivedStateFromProps(props: { resetKey: string }, state: { key: string }) {
    return props.resetKey === state.key ? null : { failed: false, key: props.resetKey }
  }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: unknown) {
    console.warn('Markdown could not be drawn; showing its words', error)
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/** Remove only parsed comments from raw HTML; keep all other HTML escaped by ReactMarkdown as before. */
export function hideHtmlComments() {
  return (tree: Root) => {
    function visit(node: Root | RootContent) {
      if (node.type === 'raw' && node.value.includes('<!--')) {
        const source = node.value
        const comments: { start: number; end: number }[] = []
        function collect(node: Root | RootContent) {
          if (node.type === 'comment') {
            const start = node.position?.start.offset
            const end = node.position?.end.offset
            if (start !== undefined && end !== undefined && source.startsWith('<!--', start)) comments.push({ start, end })
          }
          if ('children' in node) node.children.forEach(collect)
          if (node.type === 'element' && node.content) collect(node.content)
        }
        // Parse for source ranges only: never insert the parsed HTML into the rendered tree. A parser also
        // distinguishes comments from literal <!-- inside attributes, script text, and other raw-text tags.
        collect(fromHtml(source, { fragment: true }))
        for (const { start, end } of comments.sort((a, b) => b.start - a.start)) {
          node.value = node.value.slice(0, start) + node.value.slice(end)
        }
      }
      if ('children' in node) node.children.forEach(visit)
    }
    visit(tree)
  }
}

/** The visible text of a hast node (no markup). */
function hastText(n: Root | RootContent | ElementContent): string {
  if (n.type === 'text') return n.value
  return 'children' in n ? (n.children as RootContent[]).map(hastText).join('') : ''
}
/** Longest name a copy button gets from a heading or a quote's first line. */
const QUOTE_LABEL_MAX = 40

/**
 * Assistant answers only: every top-level quote (a child of the answer itself, never a quote inside a quote or a list)
 * gets the name of its copy button in `data-quote-label`: the heading right before it ("1안 · 혜택 중심"), else its own
 * first line, else its number; a name already used in the answer gets " (2)", " (3)". A quote without the name keeps
 * the plain quote styling (COMPONENTS_ANSWER).
 */
export function labelQuotes() {
  return (tree: Root) => {
    const used = new Map<string, number>()
    let heading: string | null = null
    let n = 0
    for (const c of tree.children) {
      if (c.type === 'text' && !c.value.trim()) continue
      if (c.type === 'element' && /^h[1-6]$/.test(c.tagName)) { heading = hastText(c).trim(); continue }
      if (c.type === 'element' && c.tagName === 'blockquote') {
        n++
        const first = hastText(c).trim().split('\n')[0]!.trim()
        let label = (heading || first || `#${n}`).replace(/\s+/g, ' ')
        if (label.length > QUOTE_LABEL_MAX) label = label.slice(0, QUOTE_LABEL_MAX - 1).trimEnd() + '…'
        const seen = (used.get(label) ?? 0) + 1
        used.set(label, seen)
        c.properties = { ...c.properties, dataQuoteLabel: seen > 1 ? `${label} (${seen})` : label }
      }
      heading = null
    }
  }
}

const REHYPE = [hideHtmlComments, keepPunctuation, mathRehype as never]
const REHYPE_ANSWER = [hideHtmlComments, labelQuotes, keepPunctuation, mathRehype as never]

/** Keep the react-markdown default URL check (javascript: etc. become empty), but let our own download links through. */
export function urlTransform(url: string): string {
  if (/^(https?:|mailto:|tel:|\/|#|\.|data:image\/(png|jpeg|gif|webp);)/i.test(url)) return url
  // a chat file by the AI's own name (chat:files/<id>/<name>): a chip (AnswerLinkPlain), never a link with that scheme
  if (/^chat:files\//i.test(url)) return url
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) return url // relative
  return ''
}

// A size is chosen here, not overridden through className: Tailwind orders the built stylesheet by its own rules, not by
// the order in the class attribute, so of two sizes on one element either may win (leading-7 and prose-h3:text-reading
// the same way). text-reading is 16px, 17px on phones (index.css). An answer (docs/decisions/20261209-ui-polish-t3-chrome.md):
// 16/26 on a computer (phones keep their 28px line) in the ink at 92 % (index.css .answer-reading), paragraphs 12px apart,
// headings h1 20 · h2 18 · h3 16 at 600 with 20px above and 8px below. The spacing is here, not in the shared classes
// below, for the same reason.
const SIZES = {
  answer: 'answer-reading text-reading leading-7 md:leading-reading prose-headings:mt-5 prose-headings:mb-2 prose-headings:leading-snug prose-p:my-3 prose-h1:text-title prose-h2:text-lg prose-h3:text-reading',
  // (inline code is 0.85em; in small text (13px on every width) that would read under 12px, so there it is the text's size;
  // a variant on both sides of 768px, so it wins over the base 0.85em whatever order the classes come out in)
  small: 'text-xs leading-5 prose-headings:mt-4 prose-headings:mb-1.5 prose-p:my-2 prose-h1:text-sm prose-h2:text-sm prose-h3:text-xs max-md:prose-code:text-[1em] md:prose-code:text-[1em]',
}

/** `copyQuotes`: an assistant answer in the chat, where each top-level quote copies on its own (ad options, drafts).
 * `openable` / `attached`: in a room, the team files this viewer may open and the copies that went with the message.
 * `teamImagesAsLinks`: text from outside the team folder, whose team pictures are links, not loaded. */
export const Markdown = memo(function Markdown({ text, streaming, className, size = 'answer', copyQuotes, openable, attached, teamImagesAsLinks }: { text: string; streaming?: boolean; className?: string; size?: keyof typeof SIZES; copyQuotes?: boolean; openable?: ReadonlySet<string>; attached?: ReadonlyMap<string, PreviewFile>; teamImagesAsLinks?: boolean }) {
  if (openable || attached || teamImagesAsLinks)
    return (
      <OpenableFiles.Provider value={openable ?? null}>
        <AttachedCopies.Provider value={attached ?? null}>
          <TeamImagesAsLinks.Provider value={!!teamImagesAsLinks}>
            <Markdown text={text} streaming={streaming} className={className} size={size} copyQuotes={copyQuotes} />
          </TeamImagesAsLinks.Provider>
        </AttachedCopies.Provider>
      </OpenableFiles.Provider>
    )
  return <AnswerMarkdown text={text} streaming={streaming} className={className} size={size} copyQuotes={copyQuotes} />
})

function AnswerMarkdown({ text, streaming, className, size, copyQuotes }: { text: string; streaming?: boolean; className?: string; size: keyof typeof SIZES; copyQuotes?: boolean }) {
  // (one element while the text is the same: a new render of the page around it does not read the Markdown again)
  const body = useMemo(() => {
    // ("\r" ends a line too: the same text for the checks and the parser)
    const source = prepareMarkdown(lineEnds(text), streaming)
    if (tableTooBig(source)) return null
    return (
      <ReactMarkdown remarkPlugins={remarkFor(source)} rehypePlugins={copyQuotes ? REHYPE_ANSWER : REHYPE} components={copyQuotes ? COMPONENTS_ANSWER : COMPONENTS} urlTransform={urlTransform}>
        {source}
      </ReactMarkdown>
    )
  }, [text, streaming, copyQuotes])
  const plain = <div className={clsx('whitespace-pre-wrap break-words', SIZES[size], className)}>{text}</div>
  // (tables of millions of cells would take the page with them: the words, as when it cannot be drawn)
  if (body === null) return plain
  return (
    <MarkdownBoundary resetKey={text} fallback={plain}>
      <div
        className={clsx(
          'answer prose max-w-none break-words prose-headings:font-semibold prose-blockquote:font-normal prose-code:rounded prose-code:bg-subtle prose-code:px-1 prose-code:py-0.5 prose-code:text-[0.85em] prose-code:font-normal prose-code:box-decoration-clone prose-code:before:content-none prose-code:after:content-none prose-ol:my-2 prose-ul:my-2 prose-li:my-0.5 prose-hr:my-4 prose-table:my-0 prose-th:bg-subtle prose-th:px-3 prose-th:py-1.5 prose-td:px-3 prose-td:py-1.5 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0',
          SIZES[size],
          koreanKeep(text),
          className,
        )}
      >
        {body}
      </div>
    </MarkdownBoundary>
  )
}

// ---------------- a person's words ----------------
/** A person's message in a room, DM or thread (QA TC-072; docs/DECISIONS.md "Markdown in people's messages"): the
 * answers' renderer and its safety, for words nobody checked. Raw HTML stays text (react-markdown turns it into text;
 * no rehype-raw, and HTML comments are not hidden either: nothing in a message is invisible). Links go through
 * RoomLink (classifyLink and urlTransform as in answers: javascript:, data: and the like are text; another site in a
 * new tab with rel="noopener noreferrer nofollow" and no referrer). No picture loads by itself: another site's is the
 * answers' card that opens it in a new tab, a team file a link (TeamImagesAsLinks), anything else its words. No math
 * ("3~5$" and prices are a chat's words) and no single-tilde strike ("3~5분"); a Mermaid fence is code. */
const COMPONENTS_PERSON: Components = {
  // an @mention of a person (lib/messageMarkdown.ts `data-person`): the name opens their card (PersonCard.tsx); "@all",
  // and a name the directory does not list, stay words
  span: ({ node, className, children, ...rest }) => {
    const id = node?.properties?.dataPerson
    if (typeof id !== 'string') return <span className={className} {...rest}>{children}</span>
    return <PersonButton user={{ id, name: '' }} look="mention" className={className} testId="room-mention-person">{children}</PersonButton>
  },
  table: COMPONENTS.table,
  td: COMPONENTS.td,
  // a plain address (lib/messageMarkdown.ts) breaks after its slashes as before; a Markdown link shows its label
  a: ({ node, href, children }) =>
    node?.properties?.dataPlain !== undefined && typeof children === 'string' ? <RoomLink href={href ?? ''} text={children} menu /> : <RoomLink href={href ?? ''} menu>{children}</RoomLink>,
  pre: ({ node, children }) => {
    const c = codeOf(node)
    return c ? <CodeBlock lang={c.lang} code={c.code} /> : <pre className="overflow-x-auto">{children}</pre>
  },
  img: ({ src, alt }) => {
    const k = classifyImage(typeof src === 'string' ? src : undefined, origin())
    if (k.kind === 'external') return <ExternalImage href={k.href} host={k.host} alt={alt} />
    if (k.kind === 'team-file') return <TeamImage path={k.path} alt={alt} />
    return <span className="text-faint">[{alt}]</span>
  },
}
// (no footnotes: lib/messageMarkdown.ts remarkGfmNoFootnotes)
const REMARK_PERSON = [[remarkGfmNoFootnotes, { singleTilde: false }] as never, remarkCjkFriendly]

/** `mentions`: the names the message mentions (lib/messageMarkdown.ts); `after`: a mark after the words ("edited"),
 * on the last line when that is a paragraph. Blank lines show as typed (lib/messageMarkdown.ts keepBlankLines): a
 * paragraph has no margin of its own, since two paragraphs always have a blank line, now its empty line, between them. */
export const PersonMarkdown = memo(function PersonMarkdown({ text, mentions, className, after }: { text: string; mentions: MessageMention[]; className?: string; after?: ReactNode }) {
  // (one element while the words and the names are the same, whatever else changes: a new "edited" mark or a new list
  // of the same names does not read the Markdown again)
  const names = JSON.stringify(mentions)
  // ("\r" ends a line too: the same text for the checks and the parser)
  const lines = useMemo(() => lineEnds(text), [text])
  const heavy = useMemo(() => tooHeavyForMarkdown(lines), [lines])
  const body = useMemo(() => {
    if (heavy) return null
    const p = protectMentions(lines, JSON.parse(names) as MessageMention[])
    return (
      <ReactMarkdown remarkPlugins={[...REMARK_PERSON, [personWords, { found: p.found, origin: origin() }] as never]} components={COMPONENTS_PERSON} urlTransform={urlTransform}>
        {p.source}
      </ReactMarkdown>
    )
  }, [lines, names, heavy])
  // (if it cannot be drawn: its words, as a message being sent shows them)
  const plain = (
    <div className={clsx('whitespace-pre-wrap break-words text-reading leading-reading text-ink', koreanKeep(text), className)} data-testid="message-markdown" data-plain="">
      <LinkedText text={capBlankLines(text)} />
      {after}
    </div>
  )
  // (text Markdown would read for seconds: its words straight away)
  if (heavy) return plain
  return (
    <MarkdownBoundary resetKey={text} fallback={plain}>
      <TeamImagesAsLinks.Provider value>
        <div
          className={clsx(
            'answer prose max-w-none break-words text-reading leading-reading text-ink prose-headings:mt-3 prose-headings:mb-1 prose-headings:font-semibold prose-h1:text-lg prose-h2:text-base prose-h3:text-reading prose-p:my-0 prose-blockquote:font-normal prose-code:rounded prose-code:bg-subtle prose-code:px-1 prose-code:py-0.5 prose-code:text-[0.85em] prose-code:font-normal prose-code:box-decoration-clone prose-code:before:content-none prose-code:after:content-none prose-ol:my-1 prose-ul:my-1 prose-li:my-0 prose-hr:my-3 prose-table:my-0 prose-th:bg-subtle prose-th:px-3 prose-th:py-1.5 prose-td:px-3 prose-td:py-1.5 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 max-md:[&_li_:is(ul,ol)]:pl-4 max-md:[&_li_li]:pl-0.5 [&_a]:[unicode-bidi:isolate]',
            // (around empty lines the blocks have no margin of their own: the gap is the lines typed; QA TC-4967)
            '[&_[data-blank-lines]+*]:mt-0 [&_*:has(+[data-blank-lines])]:mb-0',
            after != null && '[&>p:nth-last-child(2)]:inline',
            koreanKeep(text),
            className,
          )}
          data-testid="message-markdown"
        >
          {body}
          {after}
        </div>
      </TeamImagesAsLinks.Provider>
    </MarkdownBoundary>
  )
})
