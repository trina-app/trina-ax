// In the desktop app a download goes straight into the computer's Downloads folder, with no save window (the desktop
// app's main/downloads.ts, docs/decisions/20261117-desktop-direct-downloads.md). This page says so with its usual
// notice: "Saved to Downloads" + the name, and "Show in folder" (the app opens the folder; the page gives the
// download's number, never a path). A download that failed says so. The app saves this way only once the page
// listens here; in a browser, the Mac App Store build or an older desktop app nothing changes.
// Progress (docs/decisions/20261212-download-progress.md), with a desktop app that tells it (downloads.onStart):
// startDownload (lib/api.ts) asks here first (expectDesktopDownload), so the running notice (lib/downloadNotice.ts)
// can show on the click, before the app has the download; the app's start is matched to it by the address the page
// asked for (absolute, the first asked first), and a start nobody asked for (이미지 저장 in the right-click menu) gets its
// own notice with the app's name and size. 취소 only once the app has the download. A download the app never starts
// within GIVE_UP_MS (an error page, no answer) loses its notice quietly; one that takes the save window too (the window
// is the sign). Done: 열기 (when the app offers it: a safe type, marked) and Show in folder.
import { t } from '../i18n'
import type { DesktopBridge, DesktopDownloadDone, DesktopDownloadProgress, DesktopDownloadStart } from '@mycel/shared'
import { toast, type Toast } from '../store/ui'
import { desktop } from './desktop'
import { DownloadNotice, nameFromUrl } from './downloadNotice'

/** a download the app has not started by then loses its notice */
export const GIVE_UP_MS = 30_000
let giveUpAfter = GIVE_UP_MS
/** tests: a shorter give-up */
export function setGiveUpForTest(ms: number = GIVE_UP_MS) { giveUpAfter = ms }

type Downloads = NonNullable<DesktopBridge['downloads']>
interface Asked { url: string; notice: DownloadNotice; giveUp: ReturnType<typeof setTimeout> }

/** the app that tells progress, while this page listens */
let progress: Downloads | null = null
/** clicks waiting for the app's start, oldest first */
let asked: Asked[] = []
/** running downloads by the app's number */
const running = new Map<number, DownloadNotice>()

const absolute = (url: string): string => {
  try {
    return new URL(url, location.href).href
  } catch {
    return url
  }
}

/**
 * startDownload is about to hand this address to the desktop app: its notice starts now (it shows after
 * SHOW_AFTER_MS). Nothing in a browser, an older app, or for a blob or data address (saved at once). `size`: the size
 * the page knows, shown only.
 */
export function expectDesktopDownload(url: string, name: string | undefined, size?: number): void {
  if (!progress || /^(blob|data):/i.test(url)) return
  const entry: Asked = {
    url: absolute(url),
    notice: new DownloadNotice(name || nameFromUrl(url), size),
    giveUp: setTimeout(() => {
      asked = asked.filter((a) => a !== entry)
      entry.notice.end(null)
    }, giveUpAfter),
  }
  asked.push(entry)
}

function started(downloads: Downloads, d: DesktopDownloadStart) {
  if (!d || typeof d.id !== 'number') return
  const url = absolute(String(d.url ?? ''))
  const at = asked.findIndex((a) => a.url === url)
  const mine = at >= 0 ? asked.splice(at, 1)[0] : null
  if (mine) clearTimeout(mine.giveUp)
  // the save window: the system's window is the sign, nothing more comes for it
  if (!d.direct) return mine?.notice.end(null)
  const name = String(d.name ?? '').slice(0, 300)
  const notice = mine?.notice ?? new DownloadNotice(name || nameFromUrl(url))
  notice.setName(name)
  notice.setCancel(downloads.cancel ? () => downloads.cancel!(d.id) : null)
  notice.update(0, Number(d.total) || 0)
  running.set(d.id, notice)
}

function moved(d: DesktopDownloadProgress) {
  const notice = running.get(d?.id)
  if (!notice) return
  if (d.cancelled) {
    running.delete(d.id)
    return notice.end(null)
  }
  notice.update(Number(d.received) || 0, Number(d.total) || 0)
}

function ended(downloads: Downloads, d: DesktopDownloadDone) {
  const name = String(d?.name ?? '').slice(0, 300)
  const final: Omit<Toast, 'id'> = d?.ok
    ? {
        level: 'info',
        text: t('desktopDownload.saved'),
        detail: name,
        ms: 8000,
        action: { label: t('desktopDownload.show'), run: () => downloads.show(d.id) },
        ...(d.open && downloads.open ? { action2: { label: t('download.open'), run: () => void downloads.open!(d.id) } } : {}),
      }
    : { level: 'error', text: t('desktopDownload.failed', { name }) }
  const notice = running.get(d?.id)
  running.delete(d?.id)
  if (notice) notice.end(final)
  else toast(final)
}

export function initDesktopDownloads(bridge: DesktopBridge | null = desktop()): () => void {
  const downloads = bridge?.downloads
  if (!downloads) return () => {}
  const offs = [downloads.onDone((d) => ended(downloads, d))]
  if (downloads.onStart && downloads.onProgress) {
    offs.push(downloads.onStart((d) => started(downloads, d)), downloads.onProgress(moved))
    progress = downloads
  }
  return () => {
    for (const off of offs) off()
    if (progress === downloads) progress = null
    for (const a of asked) {
      clearTimeout(a.giveUp)
      a.notice.end(null)
    }
    asked = []
    for (const n of running.values()) n.end(null)
    running.clear()
  }
}
