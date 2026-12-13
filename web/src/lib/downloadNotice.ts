// One download's notice while it runs (docs/decisions/20261212-download-progress.md): "{name} 다운로드 중", the size
// received of the total and the %, a thin bar under it (a moving stripe while the size is not known), and 취소 once
// there is something to cancel. It replaces itself in place (one toast per download, Toast.group) and stays until the
// download ends (sticky). It shows only after SHOW_AFTER_MS, so a quick download shows only its done notice. Closed by
// the person (✕), it never comes back for later progress; the done or failed notice still shows.
// Used by the desktop app's downloads (lib/desktopDownloads.ts), the phone app's (lib/mobile.ts downloadToApp) and the
// document export fetched by the page (pages/ArtifactView.tsx).
import { currentLocale, t } from '../i18n'
import { toast, useUi, type Toast } from '../store/ui'
import { formatSize } from './format'

/** a download that ends sooner shows no running notice */
export const SHOW_AFTER_MS = 700
let showAfter = SHOW_AFTER_MS
/** tests: a shorter wait before the running notice shows */
export function setShowAfterForTest(ms: number = SHOW_AFTER_MS) { showAfter = ms }

let seq = 0

export class DownloadNotice {
  private id: number | null = null
  private closed = false
  private ended = false
  private timer: ReturnType<typeof setTimeout> | null
  private received = 0
  /** the size the answer says (Content-Length; 0 = not said) */
  private total = 0
  private cancel: (() => void) | null = null
  private readonly group = `download:${++seq}`

  /** `hint`: the size the page knows (a Drive entry's, a room file's): shown only, never trusted (see view) */
  constructor(private name: string, private hint?: number) {
    this.timer = setTimeout(() => {
      this.timer = null
      this.render()
    }, showAfter)
  }

  /** the saved name, once the app knows it ("report (1).pdf") */
  setName(name: string) {
    if (name) this.name = name
    this.render()
  }

  /** 취소: there is a running download to stop now; null takes it away */
  setCancel(run: (() => void) | null) {
    this.cancel = run
    this.render()
  }

  /** bytes received so far, and the total when the answer says it (0 or nothing = not said) */
  update(received: number, total?: number) {
    this.received = Number.isFinite(received) && received > 0 ? received : 0
    if (total !== undefined) this.total = Number.isFinite(total) && total > 0 ? total : 0
    this.render()
  }

  /** The bytes are all here and go on somewhere the page cannot follow (to the phone app): the stripe, no %. */
  handoff() {
    this.total = 0
    this.hint = undefined
    this.render()
  }

  /** The download ended: the running notice turns into `final` in place (the done or failed notice), or goes when
   * `final` is null (cancelled, handed to the browser or the share sheet). After the person closed the running notice
   * `final` still shows, as a new one. */
  end(final: Omit<Toast, 'id'> | null) {
    if (this.ended) return
    this.ended = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const live = this.live()
    if (!final) {
      if (live) useUi.getState().dismiss(this.id!)
      return
    }
    toast(live ? { ...final, group: this.group } : final)
  }

  /** the running notice is on screen (shown, and not closed by the person since) */
  private live(): boolean {
    if (this.id === null || this.closed) return false
    if (useUi.getState().toasts.some((x) => x.id === this.id)) return true
    this.closed = true
    return false
  }

  private render() {
    if (this.ended || this.timer || this.closed) return
    if (this.id !== null && !this.live()) return
    this.id = toast(this.view())
  }

  /** What the running notice says. The size: the answer's total, else the page's hint; once more bytes arrived than
   * that size says, the size is not known after all (bytes received, the stripe). The % stops at 99 until the end. */
  view(): Omit<Toast, 'id'> {
    const size = this.total > 0 ? this.total : this.hint && this.hint > 0 ? this.hint : 0
    const known = size > 0 && this.received <= size
    const locale = currentLocale()
    const percent = known ? Math.min(99, Math.floor((this.received / size) * 100)) : 0
    const detail = known && this.received > 0
      ? t('download.ofTotal', { done: formatSize(this.received, locale), total: formatSize(size, locale), percent })
      : this.received > 0 ? t('download.received', { done: formatSize(this.received, locale) }) : undefined
    return {
      level: 'info',
      text: t('download.running', { name: this.name }),
      ...(detail ? { detail } : {}),
      sticky: true,
      group: this.group,
      progress: known && this.received > 0 ? { done: Math.min(this.received, Math.floor(size * 0.99)), total: size } : { done: this.received },
      ...(this.cancel ? { action: { label: t('common.cancel'), run: this.cancel } } : {}),
    }
  }
}

/** A name for a download the page gave none: the last part of its address. */
export function nameFromUrl(url: string): string {
  try {
    const last = new URL(url, typeof location === 'undefined' ? 'http://x/' : location.href).pathname.split('/').filter(Boolean).at(-1) ?? ''
    return decodeURIComponent(last) || 'download'
  } catch {
    return 'download'
  }
}

/** A fetched answer's body, read whole, with the bytes so far told on the way (`onProgress`). */
export async function readWithProgress(r: Response, onProgress: (received: number) => void): Promise<Blob> {
  const type = r.headers.get('content-type') ?? ''
  const reader = r.body?.getReader()
  if (!reader) return r.blob()
  const chunks: Uint8Array[] = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    received += value.byteLength
    onProgress(received)
  }
  return new Blob(chunks as BlobPart[], { type })
}
