// Settings › AI apps: the other direction from App connectors. Outside AI apps (Claude, Claude Code, other MCP apps) use
// team files with the person's own permissions through this server's MCP connector (server/src/connectors/remote-mcp):
// one row per app whose Connect opens numbered steps with the real address (components/integrations/AiAppConnect.tsx),
// then each connected app with when it connected and Disconnect. Off on this server: members get one line, owners and
// admins the setup to turn it on. It was part of Settings › App connectors, a page that is gone.
// A phone (the phone app, or a browser on an iPhone or Android phone; a narrow window on a computer keeps the steps):
// these apps are set up on a computer (a terminal command, a desktop app's
// settings), so it shows only the apps already connected, with Disconnect (which asks first there), and one line that
// says to set them up on a computer; with the connector off, one line for everyone (the server setup is a computer's).
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { REMOTE_MCP, type RemoteConnectionInfo } from '@mycel/shared/api'
import { api, errorText } from '../lib/api'
import { formatDateTime } from '../lib/format'
import { useLocale, useT } from '../i18n'
import { accessChanged, integrationsChanged, reloadAsked } from '../store/live'
import { Button, ErrorNote, IconButton, Skeleton, confirmDialog } from '../components/ui'
import { AiAppDialog, AiAppLogo, AiAppRows, appIdFor, ConnectorOff } from '../components/integrations/AiAppConnect'
import { ConnectionRow, connectionLogo } from '../components/integrations/ConnectionRow'
import { InitialTile } from '../components/integrations/ConnectorsView'
import { AI_APPS } from '../lib/connectors'
import { useMeStrict } from '../store/session'
import type { AiApp } from '../lib/connectors'
import { mobileApp } from '../lib/mobile'
import { platform } from '../lib/pwa'

export default function AiApps() {
  const t = useT(), locale = useLocale()
  const me = useMeStrict()
  const [items, setItems] = useState<RemoteConnectionInfo[] | null>(null), [configured, setConfigured] = useState(false), [resource, setResource] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null)
  const life = useRef(0), sequence = useRef(0), writing = useRef(false)
  useEffect(() => { life.current++; return () => { life.current++ } }, [])
  const load = useCallback(async () => {
    const generation = life.current, seq = ++sequence.current
    try {
      const response = await api.call(REMOTE_MCP.listRemoteConnectors)
      if (generation !== life.current || seq !== sequence.current) return
      setItems(response.items); setConfigured(response.configured); setResource(response.resource); setError(null)
    } catch (e) { if (generation === life.current && seq === sequence.current) setError(errorText(e, locale, t('error.network'))) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale])
  useEffect(() => {
    void load()
    const reload = reloadAsked.on(() => void load()), access = accessChanged.on(() => { setItems(null); void load() })
    // an app connected or a connection ended (here, in another window, or the app's own sign-in tab): read again
    const changed = integrationsChanged.on(() => void load())
    // ...and when the person comes back to this window (an older server sends no notice)
    let lastBack = 0
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - lastBack > 5000) { lastBack = Date.now(); void load() } }
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => { reload(); access(); changed(); window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back) }
  }, [load])
  const disconnect = async (id: string) => {
    if (writing.current) return
    writing.current = true; setBusy(id); sequence.current++
    const generation = life.current
    try { await api.call(REMOTE_MCP.revokeRemoteConnector, { params: { id } }); if (generation === life.current) await load() }
    catch (e) { if (generation === life.current) setError(errorText(e, locale, t('error.network'))) }
    finally { writing.current = false; if (generation === life.current) setBusy(null) }
  }
  // the person pressed Stop in their browser on one of this app's tasks: its browser calls wait until then, or Resume
  const resume = async (id: string) => {
    if (writing.current) return
    writing.current = true; setBusy(`resume:${id}`); sequence.current++
    const generation = life.current
    try { await api.call(REMOTE_MCP.resumeRemoteConnectorBrowser, { params: { id } }); if (generation === life.current) await load() }
    catch (e) { if (generation === life.current) setError(errorText(e, locale, t('error.network'))) }
    finally { writing.current = false; if (generation === life.current) setBusy(null) }
  }
  const label = (scope: string) => scope === 'mcp:write' ? t('connectors.write') : scope === 'offline_access' ? t('connectors.offline') : scope === 'mcp:admin' ? t('connectors.admin')
    : scope === 'mcp:rooms' ? t('connectors.roomsOptIn') : scope === 'mcp:rooms.write' ? t('connectors.roomsWriteOptIn') : scope === 'mcp:browser' ? t('aiApps.browserScope') : scope === 'mcp:agent' ? t('aiApps.agentScope') : t('connectors.read')
  const on = configured && !!resource
  const isAdmin = me.user.role === 'owner' || me.user.role === 'admin'
  const [openApp, setOpenApp] = useState<AiApp | null>(null)
  const phone = !!mobileApp() || platform() === 'ios' || platform() === 'android'
  // a phone: a tap is easily made by mistake, so Disconnect asks first
  const askDisconnect = async (item: RemoteConnectionInfo) => {
    if (await confirmDialog({ title: t('aiApps.disconnectTitle', { name: item.clientName }), confirm: t('connectors.disconnect'), danger: true })) void disconnect(item.id)
  }

  return (
    <section className="space-y-4" data-testid="ai-apps" data-on={items ? String(on) : undefined}>
      {/* a phone: Settings' bar says the name, so the title is for screen readers only there */}
      <div><h2 className="text-title font-semibold max-md:sr-only">{t('aiApps.title')}</h2><p className="mt-1 text-sm text-muted max-md:mt-0">{t('aiApps.lead')}</p></div>
      {error && <ErrorNote onRetry={() => void load()}>{error}</ErrorNote>}
      {!items && !error && <Skeleton lines={2} />}
      {items && !on && (phone ? <p className="text-sm text-muted" data-testid="ai-apps-off">{t(!isAdmin ? 'aiApps.off' : me.server.deployment === 'hosted' ? 'aiApps.offHosted' : 'aiApps.offOnComputer')}</p> : <ConnectorOff admin={isAdmin} />)}
      {items && on && resource && !phone && <ConnectorAddress resource={resource} />}
      {items && !phone && <ul className="-mx-2 divide-y divide-line" data-testid="ai-app-list"><AiAppRows on={on} onConnect={setOpenApp} connected={items} /></ul>}
      {items && on && phone && <p className="text-sm text-muted" data-testid="ai-apps-on-computer">{t('aiApps.onComputer')}</p>}
      {items && items.length > 0 && (
        <div data-testid="connected-apps">
          <p className="mb-1 text-xs font-medium text-muted">{t('aiApps.connectedApps')}</p>
          <ul className="divide-y divide-line rounded-xl border border-line">{items.map(item => {
            const app = AI_APPS.find((a) => a.id === (appIdFor(item.clientName) ?? 'other'))
            const paused = item.browserPausedUntil && Date.parse(item.browserPausedUntil) > Date.now() ? item.browserPausedUntil : null
            return <ConnectionRow key={item.id} testId="connector-item" className="px-3" wrap
              logo={app ? <AiAppLogo app={app} className={connectionLogo} /> : <InitialTile name={item.clientName} className={connectionLogo} />}
              name={item.clientName} line={`${t('aiApps.connectedOn', { date: formatDateTime(item.createdAt, locale) })} · ${item.scopes.map(label).join(' · ')}`}
              more={<>
                <span className="mt-0.5 block truncate text-xs text-faint">{t('connectors.expires', { date: formatDateTime(item.expiresAt, locale) })}</span>
                {/* an owner's or admin's connection made before group management came, or while they were a member: it
                    never gains it (a refresh only narrows), so a new connection gets it */}
                {/* a connection made before conversations came to AI apps (or with the box unticked) never gains them;
                    one line, also when it lacks group management too. Only while the connector is on: off, connecting
                    again cannot work, and the off line above says why (QA TC-2971) */}
                {on && !item.scopes.includes('mcp:rooms') && <span className="mt-0.5 block text-xs text-muted" data-testid="connector-reconnect-rooms">{t(isAdmin && !item.scopes.includes('mcp:admin') ? 'aiApps.reconnectForRoomsAndGroups' : 'aiApps.reconnectForRooms')}</span>}
                {on && isAdmin && !item.scopes.includes('mcp:admin') && item.scopes.includes('mcp:rooms') && <span className="mt-0.5 block text-xs text-muted" data-testid="connector-reconnect-groups">{t('aiApps.reconnectForGroups')}</span>}
                {paused && <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted" data-testid="connector-browser-paused">
                  <span>{t('aiApps.browserPaused', { time: formatDateTime(paused, locale) })}</span>
                  <Button size="sm" variant="secondary" className="max-md:h-11" disabled={busy !== null} busy={busy === `resume:${item.id}`} onClick={() => void resume(item.id)} data-testid="connector-browser-resume">{t('aiApps.browserResume')}</Button>
                </span>}
              </>}
              end={<Button variant="danger" size="sm" className="max-md:h-11" disabled={busy !== null} busy={busy === item.id} onClick={() => void (phone ? askDisconnect(item) : disconnect(item.id))} data-testid="connector-disconnect">{t('connectors.disconnect')}</Button>} />
          })}</ul>
        </div>
      )}
      {items && on && items.length === 0 && <p className="text-xs text-muted" data-testid="connectors-empty">{t('connectors.empty')}</p>}
      {items && on && <p className="text-xs text-faint">{t('connectors.sessionBound')}</p>}
      {openApp && resource && items && <AiAppDialog app={openApp} resource={resource} known={items.map((x) => x.id)} onClose={() => setOpenApp(null)} onConnected={() => void load()} />}
    </section>
  )
}

/** The address to add in the AI app, with Copy. */
export function ConnectorAddress({ resource }: { resource: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(resource); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* the address stays selectable */ }
  }
  return (
    <div className="flex items-center gap-2 rounded-xl border border-line px-3 py-2" data-testid="connector-address">
      <span className="min-w-0 flex-1">
        <span className="block text-xs text-muted">{t('connectors.address')}</span>
        <code className="block text-sm break-all">{resource}</code>
      </span>
      <IconButton label={copied ? t('common.copied') : t('common.copy')} className="shrink-0 max-md:size-11" onClick={() => void copy()} data-testid="connector-address-copy">
        {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
      </IconButton>
    </div>
  )
}
