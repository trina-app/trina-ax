// The gate's own pages (landing with Turnstile + Start, busy, session ended, start refusals), in the six languages. Static HTML.
// Pages with Start carry Cloudflare Turnstile's widget and our Start script; pages with the language menu carry its script
// (both in start-script.ts, allowed by hash).
import { LOCALES, isLocale, type Locale } from './config.ts'
import { WORDMARK_DARK, WORDMARK_LIGHT } from './brand.ts'
import { LANGUAGE_MENU_SCRIPT, LANGUAGE_MENU_SCRIPT_HASH, START_SCRIPT, START_SCRIPT_HASH } from './start-script.ts'

export type PageKind = 'landing' | 'busy' | 'ended' | 'limit' | 'check' | 'error' | 'switch'

interface Words {
  title: string; landingH: string; sub: string; factQ: string; factHours: string; factPractice: string; practice: string; start: string
  busyH: string; busyP: string; guided: string; plans: string; retry: string
  endedH: string; endedP: string; again: string
  limitH: string; limitP: string; limitLaterP: string; checkH: string; checkP: string; checking: string; language: string; errorH: string; errorP: string
  /** the AI account resting at its limit (the landing's note): `{t}` is restMinutes or restHours */
  restP: string; restMinutes: string; restHours: string; restDays: string
  /** a returning visitor whose live copy is in another language than ?lang= asks: `{lang}` the copy's, `{other}` the asked */
  switchH: string; switchP: string; switchRestart: string; switchKeep: string
}

/** Why a start was refused for this address: `hour` = the starts per hour (clears in about an hour); `day` = the starts
 * per day; `ip_live` = the live copies per address (copies live 24 hours). Only `hour` may promise "about an hour". */
export type LimitReason = 'hour' | 'day' | 'ip_live'

/** Screen text (the only place with words other than English in this service). The landing is kept short on purpose (the
 * owner, 11-22: too much text): a heading, one line, three facts of a few words each. `factQ` is the demo limit in questions,
 * never tokens: change it with the limit (300k) or shared/src/api/demo.ts DEMO_QUESTION_TOKENS. `practice` is the full sentence behind the third fact's info toggle.
 * The count is a range (12-04 review: "about 8" read as a promise): the visitor's limit is 300k in the instance's weight
 * (cache reads and writes at 0.1); a typical question costs about 20k-25k there and a tool-heavy one (a Drive search,
 * a document) about 35k (docs/decisions/20261121-demo-meter-cache-writes.md), so 300k is about 8 to 12 questions. The
 * bar's own count (shared DEMO_QUESTION_TOKENS, 35k) starts at the low end. */
export const WORDS: Record<Locale, Words> = {
  en: {
    title: 'Try it yourself',
    landingH: 'Try Trina AX',
    sub: "You're Mina at a made-up company. Ask, open, look around.",
    factQ: "About 8–12 questions",
    factHours: '24 hours',
    factPractice: 'Practice Gmail · Drive',
    practice: 'Gmail, Google Drive and Higgsfield here are practice copies: mail is never really sent, and new pictures come from a prepared set.',
    start: 'Start',
    busyH: 'The live demo is busy right now',
    busyP: 'Every demo copy is in use. Watch the guided demo, or see the plans.',
    guided: 'Watch the guided demo',
    plans: 'See plans',
    retry: 'Try again',
    endedH: 'Your demo session ended',
    endedP: 'Demo copies are kept for 24 hours. You can start a new one any time.',
    again: 'Start again',
    limitH: "You've started the demo a few times already",
    limitP: 'You can start again in about an hour. Meanwhile, you can watch the guided demo.',
    limitLaterP: 'You can start again tomorrow. Meanwhile, you can watch the guided demo.',
    checkH: "We couldn't finish the browser check",
    checkP: 'Wait for the check to finish, then press Start.',
    checking: 'Checking…',
    language: 'Language',
    errorH: "The demo couldn't start",
    errorP: 'Try again in a bit.',
    restP: "The AI is resting and answers again in about {t}. You can still start and look around the team.",
    restMinutes: "{n} minutes",
    restHours: "{n} hours",
    restDays: "{n} days",
    switchH: "Your demo is open in {lang}",
    switchP: "The demo team is written in one language. Starting again ends your current demo and its chats.",
    switchRestart: "Start again in {other}",
    switchKeep: "Keep going in {lang}",
  },
  ko: {
    title: '직접 써 보기',
    landingH: '트리나 AX 써 보기',
    sub: '가상 회사의 신입 미나가 되어 묻고, 열고, 둘러보세요.',
    factQ: "질문 약 8~12번",
    factHours: '24시간',
    factPractice: '연습용 Gmail·Drive',
    practice: '여기 Gmail·Google Drive·Higgsfield는 연습용이에요. 메일은 실제로 보내지 않고, 새 사진은 준비된 사진 중에서 골라요.',
    start: '시작하기',
    busyH: '지금은 체험 데모가 꽉 찼어요',
    busyP: '모든 데모 사본을 누군가 쓰고 있어요. 안내 데모를 보거나 요금제를 살펴보세요.',
    guided: '안내 데모 보기',
    plans: '요금제 보기',
    retry: '다시 해 보기',
    endedH: '데모 시간이 끝났어요',
    endedP: '데모 사본은 24시간 동안만 남아요. 언제든 새로 시작할 수 있어요.',
    again: '다시 시작하기',
    limitH: '데모를 이미 여러 번 시작했어요',
    limitP: '한 시간쯤 뒤에 다시 시작할 수 있어요. 그동안 안내 데모를 볼 수 있어요.',
    limitLaterP: '내일 다시 시작할 수 있어요. 그동안 안내 데모를 볼 수 있어요.',
    checkH: '브라우저 확인을 마치지 못했어요',
    checkP: '확인이 끝날 때까지 기다린 뒤 시작하기를 눌러 주세요.',
    checking: '확인하는 중…',
    language: '언어',
    errorH: '데모를 시작하지 못했어요',
    errorP: '잠시 뒤 다시 해 주세요.',
    restP: "AI가 쉬는 중이에요. 약 {t} 뒤에 다시 답해요. 그동안에도 시작해서 팀을 둘러볼 수 있어요.",
    restMinutes: "{n}분",
    restHours: "{n}시간",
    restDays: "{n}일",
    switchH: "{lang} 데모가 이미 열려 있어요",
    switchP: "데모 팀의 내용은 한 언어로만 되어 있어요. 새로 시작하면 지금 쓰던 데모와 대화가 사라져요.",
    switchRestart: "{other} 데모로 새로 시작하기",
    switchKeep: "{lang} 데모 계속 쓰기",
  },
  ja: {
    title: '実際に使ってみる',
    landingH: 'トリナ AXを使ってみる',
    sub: '架空の会社の新人ミナとして、聞いて、開いて、見て回りましょう。',
    factQ: "質問は8〜12回ほど",
    factHours: '24時間',
    factPractice: '練習用Gmail・ドライブ',
    practice: 'ここのGmail・Googleドライブ・Higgsfieldは練習用です。メールは実際には送信されず、新しい画像は用意された画像の中から選ばれます。',
    start: 'はじめる',
    busyH: 'ただいまライブデモが混み合っています',
    busyP: 'デモのコピーはすべて使用中です。ガイド付きデモを見るか、料金プランをご覧ください。',
    guided: 'ガイド付きデモを見る',
    plans: '料金プランを見る',
    retry: 'もう一度試す',
    endedH: 'デモの時間が終わりました',
    endedP: 'デモのコピーは24時間だけ残ります。いつでも新しく始められます。',
    again: 'もう一度はじめる',
    limitH: 'デモをすでに何度か始めています',
    limitP: '1時間ほどで、もう一度始められます。それまでガイド付きデモをご覧いただけます。',
    limitLaterP: '明日また始められます。それまでガイド付きデモをご覧いただけます。',
    checkH: 'ブラウザの確認が完了しませんでした',
    checkP: '確認が終わるまで待ってから、「はじめる」を押してください。',
    checking: '確認しています…',
    language: '言語',
    errorH: 'デモを開始できませんでした',
    errorP: '少し時間をおいてから、もう一度お試しください。',
    restP: "AIは休憩中です。あと{t}ほどで、また答えられるようになります。その間も、始めてチームを見て回れます。",
    restMinutes: "{n}分",
    restHours: "{n}時間",
    restDays: "{n}日",
    switchH: "{lang}のデモがすでに開いています",
    switchP: "デモのチームは1つの言語だけで書かれています。新しく始めると、今のデモと会話は消えます。",
    switchRestart: "{other}のデモで始め直す",
    switchKeep: "{lang}のデモを続ける",
  },
  zh: {
    title: '亲自试试',
    landingH: '试用 Trina AX',
    sub: '你是一家虚构公司的新人 Mina：随便问、随便打开、随便看看。',
    factQ: "约 8–12 个问题",
    factHours: '24 小时',
    factPractice: '练习用 Gmail · 云端硬盘',
    practice: '这里的 Gmail、Google 云端硬盘和 Higgsfield 是练习用的：邮件不会真的发出，新图片从准备好的一组图片中挑选。',
    start: '开始',
    busyH: '在线演示现在人有点多',
    busyP: '所有演示副本都在使用中。你可以先看引导演示，或者看看价格方案。',
    guided: '看引导演示',
    plans: '查看价格方案',
    retry: '再试一次',
    endedH: '你的演示已结束',
    endedP: '演示副本只保留 24 小时。你随时可以重新开始。',
    again: '重新开始',
    limitH: '你已经开始过好几次演示了',
    limitP: '大约一小时后可以重新开始。在此期间，你可以先看引导演示。',
    limitLaterP: '明天可以重新开始。在此期间，你可以先看引导演示。',
    checkH: '浏览器验证没有完成',
    checkP: '请等验证完成后，再点击“开始”。',
    checking: '正在验证…',
    language: '语言',
    errorH: '演示没能启动',
    errorP: '请稍后再试。',
    restP: "AI 正在休息，大约 {t}后恢复回答。现在也可以开始，先看看团队。",
    restMinutes: "{n} 分钟",
    restHours: "{n} 小时",
    restDays: "{n} 天",
    switchH: "你已经打开了{lang}演示",
    switchP: "演示团队的内容只有一种语言。重新开始后，当前的演示和其中的对话都会消失。",
    switchRestart: "用{other}重新开始",
    switchKeep: "继续使用{lang}演示",
  },
  es: {
    title: 'Pruébelo usted mismo',
    landingH: 'Pruebe Trina AX',
    sub: 'Usted es Mina, de una empresa ficticia. Pregunte, abra y explore.',
    factQ: "Unas 8 a 12 preguntas",
    factHours: '24 horas',
    factPractice: 'Gmail y Drive de práctica',
    practice: 'Gmail, Google Drive y Higgsfield aquí son de práctica: el correo nunca se envía de verdad y las imágenes nuevas salen de un conjunto preparado.',
    start: 'Empezar',
    busyH: 'La demostración en vivo está ocupada ahora mismo',
    busyP: 'Todas las copias de la demostración están en uso. Vea la demostración guiada o consulte los planes.',
    guided: 'Ver la demostración guiada',
    plans: 'Ver planes',
    retry: 'Volver a intentarlo',
    endedH: 'Su sesión de demostración ha terminado',
    endedP: 'Las copias de la demostración se guardan durante 24 horas. Puede empezar una nueva cuando quiera.',
    again: 'Empezar de nuevo',
    limitH: 'Ya ha empezado la demostración varias veces',
    limitP: 'Podrá empezar de nuevo en aproximadamente una hora. Mientras tanto, puede ver la demostración guiada.',
    limitLaterP: 'Podrá empezar de nuevo mañana. Mientras tanto, puede ver la demostración guiada.',
    checkH: 'No pudimos completar la verificación del navegador',
    checkP: 'Espere a que termine la verificación y pulse Empezar.',
    checking: 'Verificando…',
    language: 'Idioma',
    errorH: 'No se pudo iniciar la demostración',
    errorP: 'Vuelva a intentarlo dentro de un rato.',
    restP: "La IA está descansando y volverá a responder en unos {t}. Puede empezar igualmente y explorar el equipo.",
    restMinutes: "{n} minutos",
    restHours: "{n} horas",
    restDays: "{n} días",
    switchH: "Ya tiene abierta la demostración en {lang}",
    switchP: "El equipo de la demostración está escrito en un solo idioma. Si empieza de nuevo, su demostración actual y sus chats se borran.",
    switchRestart: "Empezar de nuevo en {other}",
    switchKeep: "Seguir en {lang}",
  },
  id: {
    title: 'Coba sendiri',
    landingH: 'Coba Trina AX',
    sub: 'Anda Mina di perusahaan fiktif. Bertanya, buka, dan lihat-lihat.',
    factQ: "Sekitar 8–12 pertanyaan",
    factHours: '24 jam',
    factPractice: 'Gmail · Drive latihan',
    practice: 'Gmail, Google Drive, dan Higgsfield di sini hanya untuk latihan: email tidak pernah benar-benar terkirim, dan gambar baru diambil dari kumpulan yang sudah disiapkan.',
    start: 'Mulai',
    busyH: 'Demo langsung sedang penuh',
    busyP: 'Semua salinan demo sedang dipakai. Tonton demo terpandu, atau lihat paket harga.',
    guided: 'Tonton demo terpandu',
    plans: 'Lihat paket',
    retry: 'Coba lagi',
    endedH: 'Sesi demo Anda sudah berakhir',
    endedP: 'Salinan demo disimpan selama 24 jam. Anda bisa memulai yang baru kapan saja.',
    again: 'Mulai lagi',
    limitH: 'Anda sudah beberapa kali memulai demo',
    limitP: 'Anda bisa memulai lagi sekitar satu jam lagi. Sementara itu, Anda bisa menonton demo terpandu.',
    limitLaterP: 'Anda bisa memulai lagi besok. Sementara itu, Anda bisa menonton demo terpandu.',
    checkH: 'Pemeriksaan browser belum selesai',
    checkP: 'Tunggu sampai pemeriksaan selesai, lalu tekan Mulai.',
    checking: 'Memeriksa…',
    language: 'Bahasa',
    errorH: 'Demo tidak bisa dimulai',
    errorP: 'Coba lagi sebentar lagi.',
    restP: "AI sedang istirahat dan akan menjawab lagi dalam sekitar {t}. Anda tetap bisa mulai dan melihat-lihat tim.",
    restMinutes: "{n} menit",
    restHours: "{n} jam",
    restDays: "{n} hari",
    switchH: "Demo dalam {lang} sudah terbuka",
    switchP: "Tim demo hanya ditulis dalam satu bahasa. Jika mulai lagi, demo dan obrolan Anda sekarang akan hilang.",
    switchRestart: "Mulai lagi dalam {other}",
    switchKeep: "Lanjutkan dalam {lang}",
  },
}

/** ?lang= (or the Start form's lang) wins; then the `mycel_locale` cookie (the language the visitor used in the app: the
 * web app writes it, and a start sets it); then the browser's first language that is one of ours; else en. Only `allowed`
 * (the live pool.locales): a language the gate has no snapshot for falls back to en (or the first allowed one). The
 * cookie passes the same check as the query, so nothing else ever reaches `<html lang>` or a Set-Cookie. */
export function localeOf(query: string | null, acceptLanguage: string | undefined, allowed: readonly Locale[] = LOCALES, cookieLocale?: string | null): Locale {
  const ok = (l: string | null | undefined): l is Locale => isLocale(l) && allowed.includes(l)
  if (ok(query)) return query
  if (ok(cookieLocale)) return cookieLocale
  for (const part of (acceptLanguage ?? '').split(',')) {
    const tag = part.trim().split(';')[0]!.toLowerCase().split('-')[0]
    // a browser tag the gate does not serve is skipped: the next one may be
    if (ok(tag)) return tag
  }
  return allowed.includes('en') || !allowed.length ? 'en' : allowed[0]!
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js'
export const PAGE_CSP = `default-src 'none'; script-src '${START_SCRIPT_HASH}' '${LANGUAGE_MENU_SCRIPT_HASH}' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`

export interface PageLinks { scriptedDemo: string; pricing: string }

// Drawn icons for the landing's facts row: one 24-unit grid, 1.75 stroke, round caps (no emoji, no icon font).
const icon = (d: string) => `<svg class="ic" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`
const ICON_ASK = icon('<path d="M5 18.5V6.5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9.5L5 18.5Z"/><path d="M9 9.5h6M9 12h3.5"/>')
const ICON_CLOCK = icon('<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>')
const ICON_MAIL = icon('<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="m4.5 7 7.5 5.5L19.5 7"/>')
const ICON_GLOBE = icon('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.1 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.1-3.6-8.5s1.2-6.2 3.6-8.5Z"/>').replace('class="ic"', 'class="lang-ic"').replace('width="18" height="18"', 'width="15" height="15"')
const ICON_INFO = `<svg class="ic info-ic" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><path d="M12 8h.01" stroke-width="2.4"/></svg>`

/** The wordmark in both colours; CSS shows the one that matches the theme. Each copy gets its own mask id (one page,
 * two SVGs with the same id would share the first one's mask). */
const wordmark = (label: string) => `<div class="brand" role="img" aria-label="${esc(label)}">${WORDMARK_LIGHT.replace(/id="m"/, 'id="wm-l"').replace(/url\(#m\)/, 'url(#wm-l)').replace('<svg ', '<svg class="wm wm-light" aria-hidden="true" ')}${WORDMARK_DARK.replace(/id="m"/, 'id="wm-d"').replace(/url\(#m\)/, 'url(#wm-d)').replace('<svg ', '<svg class="wm wm-dark" aria-hidden="true" ')}</div>`

/** Each language in its own name, for the landing's picker. No flags: a flag is a country, not a language. */
export const LANGUAGE_NAMES: Record<Locale, string> = { en: 'English', ko: '한국어', ja: '日本語', zh: '中文', es: 'Español', id: 'Bahasa Indonesia' }

/** "about 40 minutes" / "about 3 hours" / "about 4 days" in the page's language: minutes up to 90 (at least 2: a few
 * seconds reads as a couple of minutes), then whole hours rounded up to 48, then whole days rounded up (a 7-day window) */
export function restDuration(ms: number, locale: Locale): string {
  const w = WORDS[locale]
  const min = Math.max(2, Math.ceil(ms / 60_000))
  if (min <= 90) return w.restMinutes.replace('{n}', String(min))
  const hours = Math.ceil(min / 60)
  return hours <= 48 ? w.restHours.replace('{n}', String(hours)) : w.restDays.replace('{n}', String(Math.ceil(hours / 24)))
}

/** the restart form's path: ends the visitor's live copy, then the landing in the chosen language (public.ts restart) */
export const RESTART_PATH = '/__demo/restart'

export interface PageOptions {
  siteKey: string; links: PageLinks; limit?: LimitReason; locales?: readonly Locale[]
  /** landing: the AI account rests this long (ms); the page says so above the facts, and Start stays */
  restMs?: number
  /** switch: the live copy's language; the page itself is in the asked one (`locale`) */
  liveLocale?: Locale
}

export function renderPage(kind: PageKind, locale: Locale, o: PageOptions): string {
  const w = WORDS[locale]
  // only languages this gate runs: any other would silently open in English. Links are built from the fixed list, never from the request
  const pickable = LOCALES.filter((l) => (o.locales ?? LOCALES).includes(l))
  const picker = (kind !== 'landing' && kind !== 'busy') || pickable.length < 2 ? '' : `
  <details class="lang">
    <summary><span class="sr">${esc(w.language)}: </span>${ICON_GLOBE}<span lang="${locale}">${esc(LANGUAGE_NAMES[locale])}</span></summary>
    <ul>${pickable.map((l) => `<li><a data-lang-link href="/?lang=${l}" lang="${l}" hreflang="${l}"${l === locale ? ' aria-current="true"' : ''}>${esc(LANGUAGE_NAMES[l])}</a></li>`).join('')}</ul>
  </details>`
  const startForm = (label: string, turnstile: boolean) => `
    <form method="post" action="/__demo/start" data-start data-label="${esc(label)}" data-checking="${esc(w.checking)}" data-retry="${esc(w.retry)}" data-failed="${esc(w.checkH)}" data-stalled="${esc(w.errorH)}" data-home="/?lang=${locale}" data-page="${kind}" data-lang="${locale}">
      <input type="hidden" name="lang" value="${locale}">
      ${turnstile ? `<div class="cf-turnstile" data-sitekey="${esc(o.siteKey)}" data-language="${locale}" data-callback="demoCheckDone" data-error-callback="demoCheckFailed" data-expired-callback="demoCheckExpired" data-timeout-callback="demoCheckStopped" data-unsupported-callback="demoCheckStopped" data-before-interactive-callback="demoCheckInteractive" data-refresh-expired="manual" data-refresh-timeout="manual"></div>` : ''}
      <button type="submit" class="primary">${esc(label)}</button>
      <p class="check-error" role="alert"></p>
      <span class="check-wait" role="status"></span>
    </form>`
  const away = `
    <div class="row">
      <a class="primary" href="${esc(o.links.scriptedDemo)}">${esc(w.guided)}</a>
      <a class="secondary" href="${esc(o.links.pricing)}">${esc(w.plans)}</a>
    </div>`
  // busy and error: one more way, back to the landing page in this language (a new Start there passes Turnstile again)
  const awayOrRetry = `
    <div class="row">
      <a class="primary" href="${esc(o.links.scriptedDemo)}">${esc(w.guided)}</a>
      <a class="secondary" href="${esc(o.links.pricing)}">${esc(w.plans)}</a>
      <a class="secondary" href="/?lang=${locale}">${esc(w.retry)}</a>
    </div>`
  // The three facts, a few words each. The full practice sentence opens from the third one on tap or click
  // (details/summary: no script) and is its hover title too.
  const facts = `
    <ul class="facts">
      <li class="fact">${ICON_ASK}<span>${esc(w.factQ)}</span></li>
      <li class="fact">${ICON_CLOCK}<span>${esc(w.factHours)}</span></li>
      <li class="fact"><details class="practice"><summary title="${esc(w.practice)}">${ICON_MAIL}<span>${esc(w.factPractice)}</span>${ICON_INFO}</summary><p>${esc(w.practice)}</p></details></li>
    </ul>`
  // the AI account at its limit: one honest line before the visitor starts (the team can still be looked around)
  const restNote = kind === 'landing' && o.restMs && o.restMs > 0
    ? `\n    <p class="rest" role="status" data-testid="rest">${esc(w.restP.replace('{t}', restDuration(o.restMs, locale)))}</p>` : ''
  // switch: the copy's language and the asked one, each in its own name (fixed list, never from the request)
  const live = o.liveLocale ?? locale
  const named = (t: string) => t.replace('{lang}', LANGUAGE_NAMES[live]).replace('{other}', LANGUAGE_NAMES[locale])
  const switchBody = `
    <form method="post" action="${RESTART_PATH}" class="row">
      <input type="hidden" name="lang" value="${locale}">
      <button type="submit" class="primary">${esc(named(w.switchRestart))}</button>
      <a class="secondary" href="/">${esc(named(w.switchKeep))}</a>
    </form>`
  let h = '', p = '', body = '', turnstile = false
  switch (kind) {
    case 'landing': h = w.landingH; p = w.sub; body = restNote + facts + startForm(w.start, true); turnstile = true; break
    case 'switch': h = named(w.switchH); p = w.switchP; body = switchBody; break
    case 'check': h = w.checkH; p = w.checkP; body = startForm(w.start, true); turnstile = true; break
    case 'ended': h = w.endedH; p = w.endedP; body = startForm(w.again, true); turnstile = true; break
    case 'busy': h = w.busyH; p = w.busyP; body = awayOrRetry; break
    // no retry link: it would be refused again. "About an hour" only when that is the reason
    case 'limit': h = w.limitH; p = o.limit === 'hour' ? w.limitP : w.limitLaterP; body = away; break
    case 'error': h = w.errorH; p = w.errorP; body = awayOrRetry; break
  }
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(kind === 'landing' ? w.landingH : w.title)}</title>
${picker ? `<script data-lang-menu>${LANGUAGE_MENU_SCRIPT}</script>\n` : ''}${turnstile ? `<script data-start>${START_SCRIPT}</script>
<script src="${TURNSTILE_SCRIPT}" async defer></script>` : ''}
<style>${turnstile ? `
  /* the widget's height (65 px, 71 with Cloudflare's test-key banner), held before its script loads, so Start does not move */
  .cf-turnstile { min-height:71px; }` : ''}
  /* Trina AX brand (editions/trina/branding/logo/README.md): ink, paper, Signal Orange (#E8521A in UI on paper) */
  :root { --bg:#f6f2ea; --raised:#fffdf9; --text:#14110f; --dim:#5c544c; --line:rgba(20,17,15,.12); --accent:#14110f; --on-accent:#f6f2ea;
    --orange:#e8521a; --shadow:0 10px 30px rgba(20,17,15,.12), 0 2px 6px rgba(20,17,15,.06); color-scheme: light dark; }
  @media (prefers-color-scheme: dark) { :root { --bg:#14110f; --raised:#221e1b; --text:#f6f2ea; --dim:#ada59b; --line:rgba(246,242,234,.14);
    --accent:#f6f2ea; --on-accent:#14110f; --orange:#ff6a33; --shadow:0 10px 30px rgba(0,0,0,.45), 0 2px 6px rgba(0,0,0,.3); } }
  * { box-sizing: border-box; }
  ::selection { background: color-mix(in srgb, var(--orange) 28%, transparent); }
  body { margin:0; min-height:100vh; min-height:100dvh; display:flex; align-items:center; justify-content:center; background:var(--bg); color:var(--text);
    font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; padding: 40px 16px; }
  main { width:100%; max-width:480px; text-align:center; }
  .brand { display:inline-flex; margin:0 0 36px; }
  .wm { height:30px; width:auto; display:block; }
  .wm-dark { display:none; }
  @media (prefers-color-scheme: dark) { .wm-light { display:none; } .wm-dark { display:block; } }
  h1 { font-size:28px; line-height:1.2; font-weight:700; letter-spacing:-.02em; margin:0 0 10px; text-wrap:balance; }
  .landing h1 { font-size:clamp(34px, 9vw, 44px); line-height:1.08; letter-spacing:-.03em; }
  main > p { margin:0 0 28px; color:var(--dim); text-wrap:balance; }
  .landing main > p { font-size:17px; }
  main > p.rest { color:var(--text); margin:0 0 20px; padding:12px 14px; border-radius:12px; background:var(--raised); box-shadow:var(--shadow); font-size:14px; text-wrap:pretty; }
  html[lang="ko"] .rest { word-break:keep-all; }
  /* keep-all only for Korean: Japanese and Chinese have no spaces and would break only at punctuation */
  html[lang="ko"] h1, html[lang="ko"] main > p, html[lang="ko"] .practice p { word-break:keep-all; }
  .facts { list-style:none; margin:0 0 32px; padding:16px 0; display:flex; flex-wrap:wrap; justify-content:center; gap:10px 22px;
    border-block:1px solid var(--line); font-size:14px; font-weight:500; }
  .fact { display:inline-flex; align-items:center; gap:7px; white-space:nowrap; }
  /* the opened note flows in the facts row and pushes Turnstile and Start down (at 390 px an overlay covered the
     Turnstile box until it was closed): its fact takes a line of its own */
  .fact:has(.practice[open]) { flex-basis:100%; justify-content:center; }
  .practice { display:block; max-width:100%; }
  .practice summary { display:flex; align-items:center; justify-content:center; gap:7px; white-space:nowrap; }
  .ic { flex:none; color:var(--orange); }
  .practice summary { list-style:none; cursor:pointer; border-radius:6px; text-decoration:underline dotted color-mix(in srgb, var(--text) 40%, transparent);
    text-underline-offset:4px; }
  .practice summary::-webkit-details-marker { display:none; }
  .practice .info-ic { color:var(--dim); }
  .practice[open] .info-ic, .practice summary:hover .info-ic { color:var(--text); }
  .practice p { margin:10px 0 0; padding:12px 14px; text-align:left; white-space:normal;
    background:var(--raised); color:var(--text); border-radius:12px; box-shadow:var(--shadow); font-weight:400; line-height:1.5; }
  form { display:flex; flex-direction:column; gap:16px; align-items:center; }
  form .primary { width:100%; }
  /* Start while Turnstile runs: same box, so nothing moves. aria-disabled, not disabled: the button keeps keyboard focus */
  .primary[aria-busy="true"] { cursor:progress; opacity:.78; }
  .primary[aria-busy="true"]:active { transform:none; }
  .primary[aria-busy="true"]::before { content:""; width:14px; height:14px; margin-inline-end:9px; flex:none; border-radius:50%;
    border:2px solid color-mix(in srgb, var(--on-accent) 35%, transparent); border-top-color:var(--on-accent); animation:check-spin .9s linear infinite; }
  @keyframes check-spin { to { transform:rotate(360deg); } }
  /* the line is always there, empty until a check fails, so the error moves nothing */
  .check-error { margin:-4px 0 0; min-height:1.45em; font-size:14px; line-height:1.45; color:var(--orange); font-weight:500; }
  /* a long error (Spanish) takes two lines on a narrow phone: the room is there from the start */
  @media (max-width:420px) { .check-error { min-height:2.9em; } }
  .check-wait, .sr { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
  /* the language picker: out of the page's flow in the top corner, so opening it moves nothing */
  .lang { position:absolute; top:4px; inset-inline-end:12px; z-index:2; font-size:13px; }
  .lang summary { display:flex; align-items:center; gap:6px; min-height:34px; padding:0 9px; border-radius:8px; color:var(--dim); cursor:pointer; list-style:none; }
  .lang summary::-webkit-details-marker { display:none; }
  .lang summary:hover, .lang[open] summary { color:var(--text); background:color-mix(in srgb, var(--text) 7%, transparent); }
  .lang-ic { flex:none; }
  .lang ul { position:absolute; top:calc(100% + 4px); inset-inline-end:0; min-width:172px; margin:0; padding:5px; list-style:none; text-align:start;
    background:var(--raised); border:1px solid var(--line); border-radius:11px; box-shadow:var(--shadow); }
  .lang a { display:flex; align-items:center; min-height:38px; padding:0 10px; border-radius:7px; color:var(--text); text-decoration:none; white-space:nowrap; }
  .lang a:hover { background:color-mix(in srgb, var(--text) 7%, transparent); }
  .lang a[aria-current] { font-weight:700; }
  /* phones: 44 px targets, and the page starts below the picker */
  @media (max-width:480px), (pointer:coarse) { .lang { top:0; } .lang summary, .lang a { min-height:44px; } body:has(.lang) { padding-top:52px; } }
  .lang a[aria-current]::after { content:""; width:6px; height:6px; margin-inline-start:auto; border-radius:50%; background:var(--orange); }
  /* busy, limit, ended, check and error: one narrower column for the text and the buttons, the buttons stacked at its
     full width like the landing page's Start (at 1440 px the balanced text sat in a narrow column above a wider row of
     buttons, so the page looked lopsided) */
  body:not(.landing) main { max-width:400px; }
  body:not(.landing) main > p { text-wrap:pretty; }
  .row { display:flex; flex-direction:column; gap:12px; width:100%; }
  form.row { align-items:stretch; }
  .primary, .secondary { display:inline-flex; justify-content:center; align-items:center; min-height:48px; padding:0 20px; border-radius:12px;
    font:inherit; font-weight:600; text-decoration:none; cursor:pointer; transition:transform .15s cubic-bezier(.2,.8,.2,1), opacity .15s; }
  .primary { background:var(--accent); color:var(--on-accent); border:0; }
  .primary:hover { opacity:.88; }
  .primary:active, .secondary:active { transform:scale(.985); }
  .secondary { background:transparent; color:var(--text); border:1px solid var(--line); }
  .secondary:hover { border-color:color-mix(in srgb, var(--text) 35%, transparent); }
  :focus-visible { outline:2px solid var(--orange); outline-offset:3px; }
  @media (prefers-reduced-motion: reduce) { .primary, .secondary { transition:none; } .primary[aria-busy="true"]::before { animation:none; } }
</style>
</head>
<body class="${kind}">
${picker}
<main>
  ${wordmark('Trina AX')}
  <h1>${esc(h)}</h1>
  <p>${esc(p)}</p>
  ${body}
</main>
</body>
</html>`
}
