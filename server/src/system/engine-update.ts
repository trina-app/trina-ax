// The AI engines follow the kit (docs/decisions/20261203-engines-follow-kit.md): `mycel-ctl update` (root) installs the
// engine versions root/engines.lock.json pins and records each engine in root/engines.json (native/cmd/mycel-ctl
// engines.go). Admin › System › Diagnostics shows the row "AI engine update" from those two files, read only (root's
// files, 0644). It is `warn` at most, never `fail`: the hosting service rolls updates back on a `fail`, and the app
// works with the engines it has.
import fs from 'node:fs'
import path from 'node:path'
import type { Locale } from '@mycel/shared/api'
import { compareVersions } from './update'
import type { SyncBy } from './system-packages'

type T = Record<Locale, string>

interface Entry { version?: string; sha12?: string; lockSha256?: string; source?: string }
interface Failure { at?: string; version?: string; lockSha256?: string; step?: string; reason?: string; until?: string }
interface Switch { app?: string; at?: string; done?: boolean; result?: string; engines?: Record<string, { from?: string; fromVersion?: string; to?: string; toVersion?: string }> }
interface Rec { format?: number; engines?: Record<string, Entry>; switch?: Switch; failed?: Record<string, Failure> }

const SHA12 = /^[0-9a-f]{12}$/
const NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex' }
const WEEK = 7 * 86_400_000

/** root's file: a regular file (never a link), small, JSON; null otherwise */
function readJson<X>(p: string): X | null {
  try {
    const st = fs.lstatSync(p)
    if (!st.isFile() || st.size > 64 << 10) return null
    return JSON.parse(fs.readFileSync(p, 'utf8')) as X
  } catch { return null }
}

/** Node's arch as the lock names it (x64 → amd64) */
export const linuxArch = (a: string) => (a === 'x64' ? 'amd64' : a)

const pinOf = (lock: Record<string, unknown> | null, n: string) => {
  const e = lock?.[n] as { version?: unknown } | undefined
  return typeof e?.version === 'string' ? e.version : ''
}

const NEXT: Record<SyncBy, T> = {
  timer: {
    ko: '업데이트 시간에 업데이트 타이머가 다시 해요. 지금 하려면: sudo mycel-ctl update',
    en: 'The update timer tries again in the update window; now: sudo mycel-ctl update',
    id: 'Timer pembaruan mencoba lagi di jendela pembaruan; sekarang: sudo mycel-ctl update',
    ja: '更新時間に更新タイマーがもう一度試します。今すぐ: sudo mycel-ctl update',
    es: 'El temporizador lo intenta de nuevo en la ventana de actualización; ahora: sudo mycel-ctl update',
    zh: '更新计时器会在更新时段内重试；立即处理：sudo mycel-ctl update',
  },
  admin: {
    ko: '자동 업데이트가 꺼져 있어 저절로는 하지 않아요: sudo mycel-ctl update',
    en: 'Automatic updates are off, so nothing does it by itself: sudo mycel-ctl update',
    id: 'Pembaruan otomatis mati, jadi tidak ada yang melakukannya sendiri: sudo mycel-ctl update',
    ja: '自動更新がオフのため自動では行いません: sudo mycel-ctl update',
    es: 'Las actualizaciones automáticas están apagadas, así que nada lo hace solo: sudo mycel-ctl update',
    zh: '自动更新已关闭，所以不会自动处理：sudo mycel-ctl update',
  },
  hosted: {
    ko: '호스팅 서비스의 다음 업데이트가 다시 해요.',
    en: 'The hosting service\'s next update tries again.',
    id: 'Pembaruan berikutnya dari layanan hosting mencoba lagi.',
    ja: 'ホスティングサービスの次の更新でもう一度試します。',
    es: 'La próxima actualización del servicio de alojamiento lo intenta de nuevo.',
    zh: '托管服务的下一次更新会重试。',
  },
}
const join = (a: T, b: T): T => ({ ko: `${a.ko} ${b.ko}`, en: `${a.en} ${b.en}`, id: `${a.id} ${b.id}`, ja: `${a.ja}${b.ja}`, es: `${a.es} ${b.es}`, zh: `${a.zh}${b.zh}` })

export const ENGINE_UPDATE_TEXT = {
  label: { ko: 'AI 엔진 업데이트', en: 'AI engine update', id: 'Pembaruan mesin AI', ja: 'AI エンジンの更新', es: 'Actualización del motor de IA', zh: 'AI 引擎更新' } as T,
  ok: (list: string, app: string): T => ({
    ko: `${list}: ${app} 버전이 고정한 그대로예요.`,
    en: `${list}: as version ${app} pins them.`,
    id: `${list}: sesuai yang dipatok versi ${app}.`,
    ja: `${list}: バージョン ${app} が固定したとおりです。`,
    es: `${list}: como las fija la versión ${app}.`,
    zh: `${list}：与版本 ${app} 固定的一致。`,
  }),
  ownFile: (name: string, version: string): T => ({
    ko: `${name} ${version}은(는) 직접 넣은 파일이라 고정 버전을 따르지 않아요(install-linux.sh update --engine으로 바꿀 수 있어요).`,
    en: `${name} ${version} was installed from your own file and does not follow the pin (install-linux.sh update --engine changes that).`,
    id: `${name} ${version} dipasang dari berkas Anda sendiri dan tidak mengikuti versi yang dipatok (install-linux.sh update --engine mengubahnya).`,
    ja: `${name} ${version} はご自身のファイルから入れたため、固定バージョンに従いません(install-linux.sh update --engine で変更できます)。`,
    es: `${name} ${version} se instaló desde un archivo propio y no sigue la versión fijada (install-linux.sh update --engine lo cambia).`,
    zh: `${name} ${version} 是用你自己的文件安装的，不跟随固定版本（install-linux.sh update --engine 可以更改）。`,
  }),
  needsRoot: (by: SyncBy): T => join({
    ko: '이 버전은 AI 엔진 버전을 고정하지만, 루트 파일이 오래돼 엔진을 아직 설치하지 않아요(needs_root).',
    en: 'This version pins the AI engine versions, but the root files are older and do not install engines yet (needs_root).',
    id: 'Versi ini mematok versi mesin AI, tetapi berkas root lebih lama dan belum memasang mesin (needs_root).',
    ja: 'このバージョンは AI エンジンのバージョンを固定していますが、ルートファイルが古くまだエンジンを入れません(needs_root)。',
    es: 'Esta versión fija las versiones del motor de IA, pero los archivos de root son más antiguos y aún no instalan motores (needs_root).',
    zh: '这个版本固定了 AI 引擎版本，但 root 文件较旧，尚不会安装引擎（needs_root）。',
  }, NEXT[by]),
  failed: (name: string, version: string, step: string, reason: string, by: SyncBy): T => join({
    ko: `${name} ${version}을(를) 설치하지 못했어요(${step}: ${reason}). 지금 엔진은 그대로 써요.`,
    en: `${name} ${version} was not installed (${step}: ${reason}). The engine you have keeps working.`,
    id: `${name} ${version} tidak terpasang (${step}: ${reason}). Mesin yang ada tetap bekerja.`,
    ja: `${name} ${version} を入れられませんでした(${step}: ${reason})。今のエンジンはそのまま使えます。`,
    es: `${name} ${version} no se instaló (${step}: ${reason}). El motor que tiene sigue funcionando.`,
    zh: `${name} ${version} 未安装（${step}：${reason}）。现有引擎继续可用。`,
  }, NEXT[by]),
  keptNewer: (name: string, version: string, app: string): T => ({
    ko: `${app}(으)로 되돌렸지만 그 버전의 ${name}이(가) 지워져 ${name} ${version}을(를) 계속 써요.`,
    en: `Went back to ${app}, but the ${name} it ran with was removed, so ${name} ${version} stays.`,
    id: `Kembali ke ${app}, tetapi ${name} yang dipakainya sudah dihapus, jadi ${name} ${version} tetap dipakai.`,
    ja: `${app} に戻しましたが、そのときの ${name} は削除済みのため ${name} ${version} のままです。`,
    es: `Volvió a ${app}, pero el ${name} con el que funcionaba se borró, así que ${name} ${version} se queda.`,
    zh: `已回到 ${app}，但它当时使用的 ${name} 已被删除，所以继续使用 ${name} ${version}。`,
  }),
}

/** The diagnostics row, or null where there is nothing to say (not a Linux install, a kit without pins, no engine
 *  record yet). rootDir: <base>/root; appDir: <base>/app; running: the version this server runs. */
export function engineUpdateDiagnostic(o: { rootDir: string | null; appDir: string | null; running: string; now: Date; by: SyncBy; arch?: string }): { status: 'ok' | 'warn'; text: T } | null {
  if (!o.rootDir || !o.appDir) return null
  const appLock = readJson<Record<string, unknown>>(path.join(o.appDir, 'current', 'engines.lock.json'))
  const rootLock = readJson<Record<string, unknown>>(path.join(o.rootDir, 'engines.lock.json'))
  if (!appLock) return null
  if (!rootLock) return { status: 'warn', text: ENGINE_UPDATE_TEXT.needsRoot(o.by) }
  const rec = readJson<Rec>(path.join(o.rootDir, 'engines.json'))
  if (!rec || rec.format !== 1 || !rec.engines) return null
  const names = Object.keys(rec.engines).filter((n) => n in NAMES).sort()
  if (!names.length) return null
  const recent = (iso?: string) => !!iso && o.now.getTime() - Date.parse(iso) < WEEK
  for (const n of names) {
    const f = rec.failed?.[n]
    const lock = rootLock[n] as Record<string, { sha256?: unknown }> | undefined
    // this machine's entry (the lock's keys are Go's names: linux-amd64, linux-arm64)
    const pinSha = lock?.[`linux-${linuxArch(o.arch ?? process.arch)}`]?.sha256
    if (f && recent(f.at) && (!pinSha || f.lockSha256 === pinSha)) {
      return { status: 'warn', text: ENGINE_UPDATE_TEXT.failed(NAMES[n]!, f.version ?? pinOf(rootLock, n), f.step ?? 'update', (f.reason ?? '').slice(0, 200), o.by) }
    }
  }
  // a Go back to a version older than the last engine switch whose engine folder was removed meanwhile: the newer engine
  // stays (mycel-bootstrap alignEngines)
  const sw = rec.switch
  if (sw?.app && sw.done && sw.result === 'ok' && compareVersions(o.running, sw.app) < 0) {
    for (const [n, s] of Object.entries(sw.engines ?? {})) {
      if (!(n in NAMES) || !s.to || !SHA12.test(s.to)) continue
      let cur = ''
      try { cur = fs.readlinkSync(path.join(o.appDir, 'engines', n, 'current')) } catch {}
      if (cur === s.to) return { status: 'warn', text: ENGINE_UPDATE_TEXT.keptNewer(NAMES[n]!, s.toVersion ?? '', o.running) }
    }
  }
  const own = names.find((n) => rec.engines![n]!.source === 'file')
  if (own) return { status: 'ok', text: ENGINE_UPDATE_TEXT.ownFile(NAMES[own]!, rec.engines[own]!.version || '') }
  const list = names.map((n) => `${NAMES[n]} ${rec.engines![n]!.version || pinOf(rootLock, n)}`).join(', ')
  return { status: 'ok', text: ENGINE_UPDATE_TEXT.ok(list, o.running) }
}
