// AI apps in Settings › App connectors and Admin › App connectors: one row per app this server's MCP connector can take
// (lib/connectors.ts AI_APPS), each with Connect, which opens numbered steps with the real connector address
// (GET /api/connectors/remote `resource`) and Copy. While the dialog is open it asks the same list again every few seconds
// and says "Connected" when a new app appears there; it stops when the dialog closes.
//
// The steps only name what the server supports (docs/site/agents/mcp-connector.md, server/src/connectors/remote-mcp):
// Streamable HTTP at <origin>/mcp, OAuth with dynamic client registration and PKCE, and sign-in callbacks from claude.ai
// or a loopback http://localhost/…/callback. An app with its own web callback (ChatGPT, for example) cannot sign in yet,
// and the generic card says so. Outside apps' menus are worded generically: their screens change and are not checked here.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy, ExternalLink, Loader2, Plug } from 'lucide-react'
import { REMOTE_MCP, type RemoteConnectionInfo } from '@mycel/shared/api'
import { PRODUCT, SOURCE_CODE } from '@mycel/shared'
import { api } from '../../lib/api'
import { AI_APPS, aiAppLogo, type AiApp } from '../../lib/connectors'
import { useT, type MessageKey, type Params } from '../../i18n'
import { Button, IconButton, Modal } from '../ui'
import { LogoTile } from './ConnectorsView'
import { ConnectionRow, connectionLogo } from './ConnectionRow'
import { useMe } from '../../store/session'

export const CONNECTOR_GUIDE = `${SOURCE_CODE.repository}/blob/main/docs/site/agents/mcp-connector.md`
/** The name the app shows for this server (Claude Code: `claude mcp add … <name> <url>`). */
export const CONNECTOR_NAME = PRODUCT.artifactBase.toLowerCase()
/** The commands the steps show and the copied prompt holds, built once so the two never differ. */
export function connectorCommands(resource: string) {
  return {
    claudeCode: `claude mcp add --transport http --scope user ${CONNECTOR_NAME} ${resource}`,
    codex: `codex mcp add ${CONNECTOR_NAME} --url ${resource}`,
    codexLogin: `codex mcp login ${CONNECTOR_NAME}`,
  }
}

type Translate = (key: MessageKey, params?: Params) => string

/** The prompt to paste into an agent app (Claude Code, Codex, Other apps): it adds this server with the real command or
 * address, says how to finish sign-in, and ends with a check that lists the team folder. Claude (web, desktop, phone)
 * has none: a prompt cannot add a connector there, so its dialog has the steps and tryPrompt. */
export function connectPrompt(app: AiApp, resource: string, t: Translate): string | null {
  const c = connectorCommands(resource)
  if (app.id === 'claude-code') return withBrowserLine(t('aiApps.prompt.claude-code', { command: c.claudeCode, server: CONNECTOR_NAME }), t)
  if (app.id === 'codex') return withBrowserLine(t('aiApps.prompt.codex', { command: c.codex, login: c.codexLogin, server: CONNECTOR_NAME }), t)
  if (app.id === 'other') return t('aiApps.prompt.other', { url: resource, server: CONNECTOR_NAME })
  return null
}

/** the "Use my browser profiles" box on the sign-in page, one line before the prompt's last ("Don't change any other
 * settings.") */
function withBrowserLine(prompt: string, t: Translate) {
  const lines = prompt.split('\n')
  lines.splice(lines.length - 1, 0, t('aiApps.prompt.browser'))
  return lines.join('\n')
}

/** A first ask to try once an app is connected. */
export const tryPrompt = (t: Translate) => t('aiApps.tryPrompt')

/** A text button that copies `text` and says Copied for a moment (the prompt: too long to show as a line). */
function CopyButton({ text, label, testId }: { text: string; label: string; testId?: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(false), 1500) } catch { /* nothing to select: the steps below stay */ }
  }
  return (
    <Button variant="primary" size="sm" className="shrink-0 max-md:h-11" onClick={() => void copy()} data-testid={testId} data-copied={copied || undefined}>
      {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      {copied ? t('common.copied') : label}
    </Button>
  )
}

const POLL_MS = 4000
const POLL_FOR_MS = 10 * 60_000

export const appName = (a: AiApp, t: ReturnType<typeof useT>) => a.name ?? t('aiApps.other.name')

export function AiAppLogo({ app, className }: { app: AiApp; className?: string }) {
  const src = aiAppLogo(app)
  if (src) return <LogoTile src={src} className={className} />
  return <span className={`flex shrink-0 items-center justify-center rounded-lg border border-line bg-subtle text-muted ${className ?? ''}`}><Plug size={16} aria-hidden /></span>
}

/** The app row that a client name belongs to: the app name, or the app name and " (…)" (Claude Code registers as
 * "Claude Code (<server name>)"), in any case. Undefined: the generic row. */
export function appIdFor(clientName: string): AiApp['id'] | undefined {
  const n = clientName.trim().toLowerCase()
  return AI_APPS.find((a) => a.name && (n === a.name.toLowerCase() || n.startsWith(`${a.name.toLowerCase()} (`)))?.id
}

/** The names of my connected apps that belong to one row (appIdFor); the generic row takes every other one (Cursor, ...).
 * Several connections of one app count once. */
export function connectedTo(app: AiApp, items: readonly Pick<RemoteConnectionInfo, 'clientName'>[]): string[] {
  const names = items.map((i) => i.clientName.trim()).filter(Boolean)
  const mine = names.filter((n) => (appIdFor(n) ?? 'other') === app.id)
  const seen = new Set<string>()
  return mine.filter((n) => (seen.has(n.toLowerCase()) ? false : (seen.add(n.toLowerCase()), true)))
}

/** One row per AI app: logo, name, where it runs, "✓ Connected" when I have a connection of it (QA TC-094: Admin › AI apps
 * showed only Connect, also for apps already connected), and Connect (or, with the connector off, nothing: the section
 * says why). Connect stays: another device or account can connect the same app. */
export function AiAppRows({ on, onConnect, connected = [] }: { on: boolean; onConnect: (app: AiApp) => void; connected?: readonly Pick<RemoteConnectionInfo, 'clientName'>[] }) {
  const t = useT()
  return (
    <>
      {AI_APPS.map((app) => {
        const mine = connectedTo(app, connected)
        return (
        <ConnectionRow key={app.id} testId={`ai-app-${app.id}`} className="px-2" logo={<AiAppLogo app={app} className={connectionLogo} />} name={appName(app, t)} line={t(`aiApps.${app.id}.desc`)}
          end={(mine.length > 0 || on) && <>
            {mine.length > 0 && (
              <span className="inline-flex max-w-40 items-center gap-1 truncate text-xs text-ok" data-testid={`ai-app-connected-${app.id}`}>
                <Check size={14} className="shrink-0" aria-hidden />
                <span className="truncate">{app.name ? t('aiApps.connectedBadge') : t('aiApps.connected', { name: mine.join(', ') })}</span>
              </span>
            )}
            {on && <Button size="sm" variant={mine.length > 0 ? 'ghost' : undefined} className="shrink-0 max-md:h-11" onClick={() => onConnect(app)} aria-label={t('aiApps.connectTitle', { name: appName(app, t) })} data-testid={`ai-app-connect-${app.id}`}>{t('aiApps.connect')}</Button>}
          </>} />
        )
      })}
    </>
  )
}

/** A line to copy: the connector address, a command or a setting (code), or a sentence to ask (prose). */
export function CopyLine({ text, label, testId, prose }: { text: string; label?: string; testId?: string; prose?: boolean }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(false), 1500) } catch { /* the text stays selectable */ }
  }
  return (
    <div className="flex items-center gap-2 rounded-xl border border-line bg-subtle px-3 py-2" data-testid={testId}>
      <span className="min-w-0 flex-1">
        {label && <span className="block text-xs text-muted">{label}</span>}
        {prose ? <span className="block text-sm">{text}</span> : <code className="block text-sm [overflow-wrap:anywhere]">{text}</code>}
      </span>
      <IconButton label={copied ? t('common.copied') : t('common.copy')} className="shrink-0" onClick={() => void copy()} data-testid={testId ? `${testId}-copy` : undefined}>
        {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
      </IconButton>
    </div>
  )
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line text-xs text-muted" aria-hidden>{n}</span>
      <div className="min-w-0 flex-1 space-y-2 pt-0.5 text-sm">{children}</div>
    </li>
  )
}

/** The sign-in page's "Use my browser profiles" box, under the step that signs in. */
function BrowserHint() {
  const t = useT()
  return <p className="text-xs text-muted" data-testid="ai-app-browser-hint">{t('aiApps.browserHint')}</p>
}

/** The connections not in `before`:the first that belongs to `app` (appIdFor; the generic row takes every unnamed
 * app), and the names of the other apps' new ones. */
export function newConnections<T extends Pick<RemoteConnectionInfo, 'id' | 'clientName'>>(app: AiApp, before: ReadonlySet<string>, items: readonly T[]): { added: T | undefined; names: string[] } {
  const fresh = items.filter((x) => !before.has(x.id))
  const mine = (x: T) => (appIdFor(x.clientName) ?? 'other') === app.id
  return { added: fresh.find(mine), names: [...new Set(fresh.filter((x) => !mine(x)).map((x) => x.clientName))] }
}

/** The steps for one app, the waiting line, and Done. `known` is the connected apps when it opened: a new id in the
 * list that belongs to this app (appIdFor) is the app that just connected. A new connection of another app (Claude
 * while this is Claude Code's dialog) gets its own line and the wait goes on (QA TC-3032: it said "Connected: Claude"). */
export function AiAppDialog({ app, resource, known, onClose, onConnected }: {
  app: AiApp
  resource: string
  known: string[]
  onClose: () => void
  onConnected?: () => void
}) {
  const t = useT()
  const name = appName(app, t)
  const [connected, setConnected] = useState<RemoteConnectionInfo | null>(null)
  const [others, setOthers] = useState<string[]>([])
  // the list was asked for POLL_FOR_MS and the app never appeared: the line says so, with Check again (QA TC-1417: it
  // span on for ever); each Check again asks for another while
  const [round, setRound] = useState(0)
  const [stopped, setStopped] = useState(false)
  const done = useRef(onConnected)
  done.current = onConnected
  useEffect(() => {
    if (connected) return
    setStopped(false)
    let live = true
    const started = Date.now()
    const before = new Set(known)
    const tick = async () => {
      try {
        const r = await api.call(REMOTE_MCP.listRemoteConnectors)
        const { added, names } = newConnections(app, before, r.items)
        if (!live) return
        if (added) { setConnected(added); done.current?.(); return }
        // another app connected meanwhile: the page's list shows it too
        if (names.length) setOthers((was) => { if (names.every((n) => was.includes(n))) return was; done.current?.(); return [...new Set([...was, ...names])] })
      } catch { /* try again on the next tick */ }
    }
    const id = setInterval(() => { if (Date.now() - started > POLL_FOR_MS) { clearInterval(id); if (live) setStopped(true) } else void tick() }, POLL_MS)
    // a check at once on Check again (not only after the first interval)
    if (round > 0) void tick()
    return () => { live = false; clearInterval(id) }
    // the known list is read once, when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, round])
  const { claudeCode: command, codex: codexCommand, codexLogin } = connectorCommands(resource)
  const prompt = connectPrompt(app, resource, t)
  return (
    <Modal open title={t('aiApps.connectTitle', { name })} onClose={onClose} width={520}
      footer={<div className="flex justify-end"><Button variant={connected ? 'primary' : 'secondary'} onClick={onClose} data-testid="ai-app-done">{t('common.done')}</Button></div>}>
      <div className="space-y-4" data-testid="ai-app-dialog" data-app={app.id}>
        <div className="flex items-start gap-3">
          <AiAppLogo app={app} className="size-10" />
          <p className="text-sm text-muted">{t('aiApps.intro', { name })}</p>
        </div>
        {prompt && (
          <div className="flex items-center gap-3 rounded-xl border border-line bg-subtle px-3 py-2" data-testid="ai-app-prompt">
            <p className="min-w-0 flex-1 text-sm">{t('aiApps.promptHint', { name })}</p>
            <CopyButton text={prompt} label={t('aiApps.copyPrompt')} testId="ai-app-prompt-copy" />
          </div>
        )}
        <ol className="space-y-4" data-testid="ai-app-steps">
          {app.id === 'claude' && (
            <>
              <Step n={1}><p>{t('aiApps.claude.step1')}</p><CopyLine text={resource} testId="ai-app-address" /></Step>
              <Step n={2}><p>{t('aiApps.claude.step2')}</p><p className="text-xs text-muted">{t('aiApps.claude.step2Hint')}</p></Step>
              <Step n={3}><p>{t('aiApps.claude.step3')}</p><BrowserHint /></Step>
            </>
          )}
          {app.id === 'claude-code' && (
            <>
              <Step n={1}><p>{t('aiApps.claude-code.step1')}</p><CopyLine text={command} testId="ai-app-command" /></Step>
              <Step n={2}><p>{t('aiApps.claude-code.step2', { server: CONNECTOR_NAME })}</p><CopyLine text="/mcp" testId="ai-app-mcp" /></Step>
              <Step n={3}><p>{t('aiApps.claude-code.step3')}</p><BrowserHint /></Step>
            </>
          )}
          {app.id === 'codex' && (
            <>
              <Step n={1}><p>{t('aiApps.codex.step1')}</p><CopyLine text={codexCommand} testId="ai-app-command" /></Step>
              <Step n={2}><p>{t('aiApps.codex.step2')}</p><CopyLine text={codexLogin} testId="ai-app-login" /></Step>
              <Step n={3}><p>{t('aiApps.codex.step3')}</p><p className="text-xs text-muted">{t('aiApps.codex.step3Hint')}</p><BrowserHint /></Step>
            </>
          )}
          {app.id === 'other' && (
            <>
              <Step n={1}><p>{t('aiApps.other.step1')}</p><CopyLine text={resource} testId="ai-app-address" /></Step>
              <Step n={2}><p>{t('aiApps.other.step2')}</p><p className="text-xs text-muted" data-testid="ai-app-limit">{t('aiApps.other.limit')}</p></Step>
            </>
          )}
        </ol>
        {app.id === 'claude' && <CopyLine prose label={t('aiApps.tryLabel')} text={tryPrompt(t)} testId="ai-app-try" />}
        <p role="status" aria-live="polite" className="flex items-center gap-2 rounded-xl border border-line px-3 py-2 text-sm" data-testid="ai-app-status" data-state={connected ? 'connected' : stopped ? 'stopped' : 'waiting'}>
          {connected
            ? <><Check size={15} className="shrink-0 text-ok" aria-hidden />{t('aiApps.connected', { name: connected.clientName })}</>
            : stopped
              ? <><span className="min-w-0 flex-1 text-muted">{t('aiApps.notYet')}</span><Button size="sm" variant="secondary" className="shrink-0 max-md:h-11" onClick={() => setRound((n) => n + 1)} data-testid="ai-app-check-again">{t('aiApps.checkAgain')}</Button></>
              : <><Loader2 size={15} className="shrink-0 animate-spin text-muted motion-reduce:animate-none" aria-hidden /><span className="text-muted">{t('aiApps.waiting')}</span></>}
        </p>
        {!connected && others.length > 0 && <p className="text-sm text-muted" data-testid="ai-app-other-connected">{t('aiApps.otherConnected', { name: others.join(', '), app: name })}</p>}
      </div>
    </Modal>
  )
}

/** The connector is off. Members: one line. Owners and admins of a hosted team: one line too (the hosting service runs
 * the server; nobody there can use the setup lines). Owners and admins of a self-hosted server: the three ways to turn
 * it on, each with Copy, and the guide. */
export function ConnectorOff({ admin }: { admin: boolean }) {
  const t = useT()
  const hosted = useMe()?.server.deployment === 'hosted'
  if (!admin) return <p className="text-xs text-muted" data-testid="ai-apps-off">{t('aiApps.off')}</p>
  if (hosted) return <p className="text-xs text-muted" data-testid="ai-apps-off-hosted">{t('aiApps.offHosted')}</p>
  return (
    <div className="space-y-2" data-testid="ai-apps-setup">
      <p className="text-xs text-muted">{t('aiApps.offAdmin')}</p>
      <CopyLine label={t('aiApps.setup.installer')} text="--public-host HOST --app-connectors" testId="ai-apps-setup-installer" />
      <CopyLine label={t('aiApps.setup.serverJson')} text={'"appConnectors": true'} testId="ai-apps-setup-json" />
      <CopyLine label={t('aiApps.setup.env')} text={`${PRODUCT.envPrefix}REMOTE_MCP_ORIGIN=https://team.example.com`} testId="ai-apps-setup-env" />
      <a href={CONNECTOR_GUIDE} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-accent-text hover:underline max-md:min-h-11" data-testid="ai-apps-guide">
        {t('appConnectors.guide')}
        <ExternalLink size={12} aria-hidden />
      </a>
    </div>
  )
}
