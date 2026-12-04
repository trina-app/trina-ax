// The setup guide (setup.html; docs/decisions/20261202-chrome-local-installer.md): a tab of the extension, because the
// popup closes as soon as the download starts. Opened by the popup's Download the installer (`#download`: it starts the
// download once), it shows the steps for this system with the buttons to press, and notices by itself (every 2 s) when
// the installer is done: then the AI apps are set up (a Linux package cannot reach the person's home: the connector does
// it here), "almost done: restart your AI app", and "Claude Code is using this Chrome" once an AI app's session joins.
// The Terminal command is only in the footer, for developers.
import { localReleaseApi, localReleaseFileUrl, localSetupCommand } from '../../shared/src/chrome-local'
import { t, uiLanguage, useLocale } from './i18n'
import type { LocalStatus } from './local'
import { appList, CLAUDE_DOWNLOAD_URL, GUIDE_STEPS, guideOs, guideState, IT_HELP_URL, releaseAsset, setupDownload, shouldSetUpApps, type GuideOs } from './setup-guide'
import { loadLink, rememberedLocale } from './state'

const app = document.getElementById('app')!
const POLL_MS = 2000
let os: GuideOs = 'other'
let arch = ''
let rpm = false
let showCommand = false
let copied = false
let waitedMs = 0
/** the download: not asked here, looking for the file, started, or the file could not be had (offline: no answer) */
let dl: 'idle' | 'checking' | 'started' | 'failed' = 'idle'
let dlOffline = false
let last: LocalStatus | null = null

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { cls?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const { cls, ...rest } = props
  const e = Object.assign(document.createElement(tag), rest)
  if (cls) e.className = cls
  e.append(...kids)
  return e
}
const send = <T>(m: Record<string, unknown>) => chrome.runtime.sendMessage<T>(m).catch(() => null)

/** Where to download the installer from: GitHub's answer about this version's release first, so a missing file or no
 * internet shows at once (the walk of 2026-12-04: the guide kept "waiting" on a file that was not there). GitHub busy
 * (its limit for this address): the file's own address. */
async function fileUrl(version: string, file: string): Promise<string | null> {
  dlOffline = false
  try {
    const r = await fetch(localReleaseApi(version), { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' })
    if (r.status === 404) return null
    if (!r.ok) return localReleaseFileUrl(version, file)
    // an answer that is not the release's JSON: the file cannot be had (not "no internet")
    return releaseAsset(await r.json().catch(() => null), version, file)
  } catch {
    dlOffline = true
    return null
  }
}

async function download() {
  const version = chrome.runtime.getManifest().version
  const d = setupDownload(version, os, arch, rpm)
  if (!d) return
  void send({ type: 'localSetupStarted' })
  dl = 'checking'
  render(last)
  const url = await fileUrl(version, d.file)
  if (!url) { dl = 'failed'; return render(last) }
  // the release file in a hidden frame: Chrome turns it into a download, and this page stays
  document.getElementById('dl')?.remove()
  const f = el('iframe', { src: url, hidden: true })
  f.id = 'dl'
  document.body.append(f)
  dl = 'started'
  render(last)
}

function stateBox(kind: 'wait' | 'ok' | 'error', text: string, ...more: Node[]) {
  return el('div', { cls: `state ${kind}` }, el('span', { cls: `dot${kind === 'ok' ? ' on' : ''}` }), el('div', {}, el('p', { cls: 'state-text', textContent: text }), ...more))
}

function render(l: LocalStatus | null) {
  last = l
  const version = chrome.runtime.getManifest().version
  const d = setupDownload(version, os, arch, rpm)
  const parts: Node[] = [el('h1', { textContent: t('setupTitle') })]
  if (!d) {
    parts.push(el('p', { textContent: t('localSoon', ['ChromeOS']) }))
    return app.replaceChildren(...parts)
  }
  const s = l ? guideState(l) : 'waiting'
  const names = appList(l?.apps ?? null, { claudeApp: t('setupClaudeApp'), and: t('setupAnd') }) || 'Claude Code · Codex'
  // the steps while the installer is not done; after that only where the person is
  // (not while the file could not be had: its steps name a file that is not there)
  if ((s === 'waiting' && dl !== 'failed') || s === 'update') {
    const steps = os === 'other' ? [] : GUIDE_STEPS[os]
    parts.push(el('ol', { cls: 'steps' }, ...steps.map((k, i) => el('li', { textContent: i === 0 ? t(k, [d.file]) : t(k) }))))
    if (os === 'linux' && !rpm) parts.push(el('button', { cls: 'link', textContent: t('setupRpm'), onclick: () => { rpm = true; void download() } }))
  }
  switch (s) {
    case 'waiting':
      if (dl === 'failed') {
        // at once, with the way out right there
        const again = el('button', { cls: 'primary', textContent: t('setupDownloadAgain'), onclick: () => void download() })
        again.dataset.testid = 'setup-download-again'
        parts.push(stateBox('error', t(dlOffline ? 'setupDlOffline' : os === 'win' ? 'setupDlFailedWin' : 'setupDlFailed'), again))
        break
      }
      parts.push(stateBox('wait', dl === 'checking' ? t('setupDlChecking') : t('setupWaiting')))
      // a long wait on Linux: the one case the installer cannot fix (a browser from the Snap store)
      if (os === 'linux' && waitedMs > 90_000) parts.push(el('p', { cls: 'note', textContent: t('setupSnap') }))
      if (l?.state === 'missing' && (l.tries ?? 0) >= 30) parts.push(el('p', { cls: 'note', textContent: t('localRestartChrome') }))
      break
    case 'update':
      parts.push(stateBox('error', t('localHelperOld')))
      break
    case 'extOld':
      parts.push(stateBox('error', t('localExtensionOld')))
      break
    case 'blocked':
      parts.push(stateBox('error', t('setupBlocked'), el('a', { href: IT_HELP_URL, target: '_blank', rel: 'noopener', textContent: t('setupIt') })))
      break
    case 'apps':
      parts.push(stateBox('wait', t('setupApps')))
      break
    case 'noApp':
      parts.push(stateBox('error', t('setupNoApp')),
        el('a', { href: CLAUDE_DOWNLOAD_URL, target: '_blank', rel: 'noopener', textContent: t('setupGetClaude') }),
        el('button', { cls: 'primary', textContent: t('setupAgain'), onclick: () => void send({ type: 'localSetupApps', force: true }).then(() => tick(true)) }))
      break
    case 'almost': {
      const how = os === 'mac' ? t('setupRestartMac') : os === 'win' ? t('setupRestartWin') : ''
      parts.push(stateBox('ok', t('setupAlmost', [names]), ...[how, t('setupRestartCli'), t('localTry')].filter(Boolean).map((x) => el('p', { cls: 'note', textContent: x }))))
      break
    }
    case 'inUse': {
      const who = [...new Set(l!.clients.map((c) => c.name))].join(t('setupAnd'))
      parts.push(stateBox('ok', t('setupInUse', [who]), el('p', { cls: 'note', textContent: t('setupFirst') })),
        el('button', { cls: 'primary', textContent: t('setupClose'), onclick: () => window.close() }))
      break
    }
  }
  // the footer while it is not set up yet: download again, check again, and the command for developers (Mac, Linux)
  if (s === 'almost' || s === 'inUse') return app.replaceChildren(...parts)
  const foot = el('div', { cls: 'foot' }, ...(dl === 'failed' ? [] : [el('button', { cls: 'link', textContent: t('setupDownloadAgain'), onclick: () => void download() })]),
    ...(dl === 'failed' && s === 'waiting' ? [] : [el('button', { cls: 'link', textContent: t('localCheck'), onclick: () => void tick(true) })]))
  if (os !== 'win') foot.append(el('button', { cls: 'link', textContent: t('setupTerminal'), onclick: () => { showCommand = !showCommand; render(l) } }))
  parts.push(el('hr'), foot)
  if (showCommand) {
    const command = localSetupCommand(version)
    const copy = el('button', { textContent: copied ? t('localCopied') : t('localCopy'), onclick: async () => { await navigator.clipboard.writeText(command).catch(() => {}); copied = true; copy.textContent = t('localCopied') } })
    parts.push(el('p', { cls: 'note', textContent: t('localPaste') }), el('div', { cls: 'cmd-row' }, el('code', { cls: 'cmd', textContent: command }), copy))
  }
  app.replaceChildren(...parts)
}

let timer: ReturnType<typeof setTimeout> | undefined
/** ask the worker where things are; while the installer is not done, ask it to look for the helper again */
async function tick(now = false) {
  clearTimeout(timer)
  let l = await send<LocalStatus>({ type: 'localStatus' })
  // look for the helper only while a setup is going on here (Download pressed, not stopped since), or when asked
  if (l && (((l.state === 'missing' || l.state === 'off') && l.setupAt > 0) || now)) {
    const s = await send<{ local: LocalStatus }>({ type: 'localCheck' })
    if (s?.local) l = s.local
  }
  if (l && shouldSetUpApps(l)) { await send({ type: 'localSetupApps', force: false }); l = { ...l, appsBusy: true } }
  render(l)
  waitedMs += POLL_MS
  timer = setTimeout(() => void tick(), POLL_MS)
}

async function start() {
  useLocale((await loadLink().catch(() => null))?.locale ?? (await rememberedLocale()))
  document.documentElement.lang = uiLanguage()
  document.title = t('setupTitle')
  const info = await chrome.runtime.getPlatformInfo().catch(() => null)
  os = guideOs(info?.os)
  arch = String(info?.arch ?? '')
  // the popup's Download starts the setup (`#download`); opened any other way the guide only shows where things are
  // (a page anything can open never turns a profile on that its person turned off)
  if (location.hash === '#download') {
    history.replaceState(null, '', location.pathname)
    void download()
  }
  await tick()
}

void start()
