// The words of the installer's own windows (setup mode: the Mac app, the Windows exe), in the extension's six languages
// (docs/decisions/20261202-chrome-local-installer.md). Plain words for people who are not developers: what was set up and
// the one next step; paths only in the log behind "Details".
export const SETUP_LOCALES = ['en', 'ko', 'ja', 'zh_CN', 'es', 'id'] as const
export type SetupLocale = (typeof SETUP_LOCALES)[number]

const en = {
  title: 'Trina AX for Claude Code and Codex',
  working: 'Setting up… This takes about 30 seconds.',
  running: 'The setup is already open.',
  done: 'Done. Trina AX now works with: $1.',
  restart: 'Quit and reopen $1. Then ask, for example: "Open example.com in my Chrome and sum it up."',
  noApp: 'Trina AX is installed, but no Claude app, Claude Code or Codex was found on this computer. Install one, then press "Set up again" in the Trina AX page in Chrome.',
  noBrowser: 'Chrome (or Edge or Brave) was not found. Install Chrome and the Trina AX extension, then open this file again.',
  failed: 'The setup did not finish. "Details" shows what happened.',
  already: 'Trina AX for Claude Code and Codex is already set up on this computer.',
  removed: 'Removed. Trina AX is no longer in your AI apps; you can delete the downloaded file.',
  details: 'Details',
  ok: 'OK',
  again: 'Set up again',
  remove: 'Remove',
  cancel: 'Cancel',
  claudeApp: 'the Claude app',
  and: ' and ',
  skill: 'Also set up for $1: a short guide on when to use your Chrome (a skill named "trina-chrome"). Removing Trina AX from this computer removes it too.',
}
type SetupKey = keyof typeof en

const ko: Record<SetupKey, string> = {
  title: 'Claude Code · Codex용 Trina AX',
  working: '설정하고 있어요… 30초쯤 걸려요.',
  running: '설치가 이미 열려 있어요.',
  done: '다 됐어요. 이제 Trina AX를 $1에서 쓸 수 있어요.',
  restart: '이제 $1 앱을 완전히 껐다가 다시 열어요. 그다음 Chrome을 써 달라고 말해 보세요.',
  noApp: 'Trina AX는 설치했지만 이 컴퓨터에서 Claude 앱, Claude Code, Codex를 찾지 못했어요. 하나를 설치한 뒤 Chrome의 Trina AX 페이지에서 "다시 설정"을 눌러요.',
  noBrowser: 'Chrome(또는 Edge, Brave)을 찾지 못했어요. Chrome과 Trina AX 확장 프로그램을 설치한 뒤 이 파일을 다시 열어요.',
  failed: '설정을 끝내지 못했어요. "자세히"에서 무슨 일이 있었는지 볼 수 있어요.',
  already: 'Claude Code · Codex용 Trina AX가 이 컴퓨터에 이미 설정돼 있어요.',
  removed: '지웠어요. 이제 AI 앱에 Trina AX가 없어요. 받은 파일도 지워도 돼요.',
  details: '자세히',
  ok: '확인',
  again: '다시 설정',
  remove: '지우기',
  cancel: '취소',
  claudeApp: 'Claude 데스크톱',
  and: ', ',
  skill: '$1에는 언제 Chrome을 쓰면 되는지 알려 주는 짧은 안내(스킬 "trina-chrome")도 넣었어요. 이 컴퓨터에서 Trina AX를 지우면 같이 지워져요.',
}

const ja: Record<SetupKey, string> = {
  title: 'Claude Code・Codex 用 Trina AX',
  working: '設定しています… 30 秒ほどかかります。',
  running: 'セットアップはすでに開いています。',
  done: '完了しました。Trina AX を $1 で使えます。',
  restart: '$1 を完全に終了してから開き直し、Chrome を使うように頼んでください。',
  noApp: 'Trina AX はインストールしましたが、このコンピュータに Claude アプリ、Claude Code、Codex が見つかりません。いずれかをインストールしてから、Chrome の Trina AX ページで「もう一度設定」を押してください。',
  noBrowser: 'Chrome(または Edge、Brave)が見つかりません。Chrome と Trina AX 拡張機能をインストールしてから、このファイルをもう一度開いてください。',
  failed: '設定を完了できませんでした。「詳細」で内容を確認できます。',
  already: 'Claude Code・Codex 用 Trina AX はこのコンピュータですでに設定されています。',
  removed: '削除しました。AI アプリから Trina AX を外しました。ダウンロードしたファイルも削除できます。',
  details: '詳細',
  ok: 'OK',
  again: 'もう一度設定',
  remove: '削除',
  cancel: 'キャンセル',
  claudeApp: 'Claude アプリ',
  and: '、',
  skill: '$1 には、いつ Chrome を使うかを伝える短いガイド(スキル「trina-chrome」)も追加しました。このコンピュータから Trina AX を削除すると一緒に削除されます。',
}

const zh_CN: Record<SetupKey, string> = {
  title: '用于 Claude Code 和 Codex 的 Trina AX',
  working: '正在设置… 大约需要 30 秒。',
  running: '安装程序已经打开。',
  done: '完成。现在可以在 $1 中使用 Trina AX。',
  restart: '请完全退出 $1 再重新打开，然后让它使用你的 Chrome。',
  noApp: 'Trina AX 已安装，但这台电脑上没有找到 Claude 应用、Claude Code 或 Codex。请安装其中一个，然后在 Chrome 的 Trina AX 页面中点击“重新设置”。',
  noBrowser: '没有找到 Chrome(或 Edge、Brave)。请安装 Chrome 和 Trina AX 扩展程序，然后再次打开此文件。',
  failed: '设置没有完成。点击“详细信息”查看发生了什么。',
  already: '这台电脑上已经设置好用于 Claude Code 和 Codex 的 Trina AX。',
  removed: '已移除。AI 应用中不再有 Trina AX，下载的文件也可以删除。',
  details: '详细信息',
  ok: '确定',
  again: '重新设置',
  remove: '移除',
  cancel: '取消',
  claudeApp: 'Claude 应用',
  and: '、',
  skill: '还为 $1 添加了一份简短说明，告诉它何时使用你的 Chrome(技能“trina-chrome”)。从这台电脑移除 Trina AX 时会一并删除。',
}

const es: Record<SetupKey, string> = {
  title: 'Trina AX para Claude Code y Codex',
  working: 'Configurando… Tarda unos 30 segundos.',
  running: 'El instalador ya está abierto.',
  done: 'Listo. Trina AX ya funciona con: $1.',
  restart: 'Cierra $1 por completo y vuelve a abrirlo; luego pídele que use tu Chrome.',
  noApp: 'Trina AX está instalado, pero no se encontró la app de Claude, Claude Code ni Codex en este ordenador. Instala una y pulsa «Configurar de nuevo» en la página de Trina AX en Chrome.',
  noBrowser: 'No se encontró Chrome (ni Edge ni Brave). Instala Chrome y la extensión Trina AX, y vuelve a abrir este archivo.',
  failed: 'La configuración no terminó. «Detalles» muestra qué pasó.',
  already: 'Trina AX para Claude Code y Codex ya está configurado en este ordenador.',
  removed: 'Eliminado. Trina AX ya no está en tus apps de IA; puedes borrar el archivo descargado.',
  details: 'Detalles',
  ok: 'Aceptar',
  again: 'Configurar de nuevo',
  remove: 'Eliminar',
  cancel: 'Cancelar',
  claudeApp: 'la app de Claude',
  and: ' y ',
  skill: 'También se configuró para $1 una guía breve sobre cuándo usar tu Chrome (una skill llamada «trina-chrome»). Al eliminar Trina AX de este ordenador, se elimina también.',
}

const id: Record<SetupKey, string> = {
  title: 'Trina AX untuk Claude Code dan Codex',
  working: 'Sedang menyiapkan… Butuh sekitar 30 detik.',
  running: 'Penyiapan sudah terbuka.',
  done: 'Selesai. Trina AX sekarang bisa dipakai di: $1.',
  restart: 'Tutup $1 sepenuhnya lalu buka lagi, kemudian minta ia memakai Chrome Anda.',
  noApp: 'Trina AX sudah terpasang, tetapi aplikasi Claude, Claude Code, atau Codex tidak ditemukan di komputer ini. Pasang salah satunya, lalu tekan "Siapkan lagi" di halaman Trina AX di Chrome.',
  noBrowser: 'Chrome (atau Edge atau Brave) tidak ditemukan. Pasang Chrome dan ekstensi Trina AX, lalu buka file ini lagi.',
  failed: 'Penyiapan tidak selesai. "Detail" menunjukkan apa yang terjadi.',
  already: 'Trina AX untuk Claude Code dan Codex sudah disiapkan di komputer ini.',
  removed: 'Dihapus. Trina AX tidak ada lagi di aplikasi AI Anda; file unduhan juga boleh dihapus.',
  details: 'Detail',
  ok: 'OK',
  again: 'Siapkan lagi',
  remove: 'Hapus',
  cancel: 'Batal',
  claudeApp: 'aplikasi Claude',
  and: ' dan ',
  skill: 'Juga disiapkan untuk $1: panduan singkat kapan memakai Chrome Anda (skill bernama "trina-chrome"). Menghapus Trina AX dari komputer ini ikut menghapusnya.',
}

export const SETUP_TEXT: Record<SetupLocale, Record<SetupKey, string>> = { en, ko, ja, zh_CN, es, id }

/** the language of a system locale name ("ko-KR", "zh_Hans_CN", "es-419"); English when it is none of ours */
export function setupLocale(name: string | null | undefined): SetupLocale {
  const n = String(name ?? '').trim().toLowerCase().replace('_', '-')
  if (n.startsWith('zh')) return 'zh_CN'
  const l = n.split('-')[0] as SetupLocale
  return (SETUP_LOCALES as readonly string[]).includes(l) ? l : 'en'
}

export function setupText(l: SetupLocale, key: SetupKey, ...args: string[]): string {
  return args.reduce((s, a, i) => s.replace(`$${i + 1}`, a), SETUP_TEXT[l][key] ?? en[key])
}
