// The words the dev environment routes answer with, in the person's language (en is the source). The English
// strings of shared/src/dev-env-domains.ts stay the API's `fields` detail; here each reason has a sentence of its own.
import type { Locale } from '@mycel/shared/api'
import { PRODUCT } from '@mycel/shared'

type L = Record<Locale, string>

export const DEV_ENV_MESSAGES = {
  noNetwork: { ko: '지금은 개발 환경에서 쓸 수 있는 네트워크가 없어요.', en: 'The dev environment has no network for you now.', id: 'Saat ini lingkungan dev tidak punya jaringan untuk Anda.', ja: '現在、開発環境で使えるネットワークがありません。', es: 'El entorno de desarrollo no tiene red para usted ahora.', zh: '开发环境现在没有可供你使用的网络。' },
  fullUnavailable: { ko: '이 서버에서는 모든 사이트를 허용할 수 없어요.', en: 'This server cannot allow every site.', id: 'Server ini tidak dapat mengizinkan semua situs.', ja: 'このサーバーでは、すべてのサイトを許可できません。', es: 'Este servidor no puede permitir todos los sitios.', zh: '这台服务器无法允许所有网站。' },
  fullTeamOff: { ko: '팀에서 모든 사이트 허용을 막아 두었어요.', en: "Your team doesn't allow all sites.", id: 'Tim Anda tidak mengizinkan semua situs.', ja: 'チームですべてのサイトの許可が無効になっています。', es: 'Su equipo no permite todos los sitios.', zh: '你的团队不允许所有网站。' },
  fullWarning: { ko: '먼저 모든 사이트 허용의 주의 사항을 확인하고 동의해 주세요.', en: 'Accept the warning for allowing every site first.', id: 'Setujui dulu peringatan untuk mengizinkan semua situs.', ja: '先に「すべてのサイトを許可」の注意事項に同意してください。', es: 'Acepte primero la advertencia de permitir todos los sitios.', zh: '请先同意“允许所有网站”的注意事项。' },
  warning: { ko: '먼저 개발 환경 주의 사항을 확인하고 동의해 주세요.', en: 'Accept the dev environment warning first.', id: 'Setujui dulu peringatan lingkungan dev.', ja: '先に開発環境の注意事項に同意してください。', es: 'Acepte primero la advertencia del entorno de desarrollo.', zh: '请先同意开发环境的注意事项。' },
  unavailable: { ko: '이 서버는 개발 환경을 실행할 수 없어요.', en: 'This server cannot run the dev environment.', id: 'Server ini tidak dapat menjalankan lingkungan dev.', ja: 'このサーバーでは開発環境を実行できません。', es: 'Este servidor no puede ejecutar el entorno de desarrollo.', zh: '这台服务器无法运行开发环境。' },
  maxSites: { ko: '사이트는 최대 {n}개까지 추가할 수 있어요.', en: 'At most {n} sites.', id: 'Paling banyak {n} situs.', ja: 'サイトは最大{n}件まで追加できます。', es: 'Como máximo {n} sitios.', zh: '最多{n}个网站。' },
  unknownGroup: { ko: '없는 부서가 들어 있어요.', en: 'Unknown group.', id: 'Ada grup yang tidak dikenal.', ja: '存在しないグループがあります。', es: 'Hay un grupo desconocido.', zh: '有不存在的小组。' },
  unknownPerson: { ko: '없는 사람이 들어 있어요.', en: 'Unknown person.', id: 'Ada orang yang tidak dikenal.', ja: '存在しないメンバーがいます。', es: 'Hay una persona desconocida.', zh: '有不存在的人员。' },
  // "{site} cannot be added" and then the reason; {site} is quoted, so no word around it depends on the name
  siteProblem: { ko: "'{site}' 사이트를 추가할 수 없어요. {why}", en: "'{site}' cannot be added. {why}", id: "'{site}' tidak dapat ditambahkan. {why}", ja: "「{site}」は追加できません。{why}", es: "No se puede añadir '{site}'. {why}", zh: "无法添加“{site}”。{why}" },
} satisfies Record<string, L>

export type DevEnvMessageKey = keyof typeof DEV_ENV_MESSAGES
export const devEnvMsg = (key: DevEnvMessageKey, locale: Locale, vars: Record<string, string | number> = {}): string =>
  (DEV_ENV_MESSAGES[key][locale] ?? DEV_ENV_MESSAGES[key].en).replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))

/** Reasons of extraDomainProblem(), keyed by its English text. */
const SITE_REASONS: Record<string, L> = {
  'use lowercase letters': { ko: '소문자로 적어 주세요.', en: 'Use lowercase letters.', id: 'Gunakan huruf kecil.', ja: '小文字で入力してください。', es: 'Use letras minúsculas.', zh: '请使用小写字母。' },
  'too long': { ko: '주소가 너무 길어요.', en: 'The address is too long.', id: 'Alamat terlalu panjang.', ja: 'アドレスが長すぎます。', es: 'La dirección es demasiado larga.', zh: '地址太长。' },
  'a "*" is allowed only as "*." at the start': { ko: '별표(*)는 맨 앞에 "*."로만 쓸 수 있어요.', en: 'A "*" can only be used at the start, as "*.".', id: 'Tanda "*" hanya boleh di awal, sebagai "*.".', ja: '「*」は先頭に「*.」の形でのみ使えます。', es: 'El "*" solo se puede usar al principio, como "*.".', zh: '“*”只能用在开头，写成“*.”。' },
  'a public suffix is too wide': { ko: '.com 같은 끝부분 전체는 범위가 너무 넓어서 허용할 수 없어요.', en: 'An ending like .com covers far too many sites to allow.', id: 'Akhiran seperti .com mencakup terlalu banyak situs untuk diizinkan.', ja: '.com のような末尾だけでは範囲が広すぎるため許可できません。', es: 'Un final como .com abarca demasiados sitios para permitirlo.', zh: '像 .com 这样的结尾涵盖的网站太多，无法允许。' },
  'a domain needs at least two parts, for example example.com': { ko: '주소는 example.com처럼 점으로 나뉜 두 부분 이상이어야 해요.', en: 'An address needs at least two parts, for example example.com.', id: 'Alamat harus punya minimal dua bagian, misalnya example.com.', ja: 'アドレスは example.com のように2つ以上の部分が必要です。', es: 'Una dirección necesita al menos dos partes, por ejemplo example.com.', zh: '地址至少需要两部分，例如 example.com。' },
  'not a host name': { ko: '올바른 사이트 주소가 아니에요.', en: 'This is not a valid site address.', id: 'Ini bukan alamat situs yang valid.', ja: '正しいサイトのアドレスではありません。', es: 'No es una dirección de sitio válida.', zh: '这不是有效的网站地址。' },
  'an IP address is not allowed': { ko: '숫자로 된 IP 주소는 쓸 수 없어요. 사이트 이름을 적어 주세요.', en: 'A numeric IP address cannot be used. Enter the site name instead.', id: 'Alamat IP berupa angka tidak dapat dipakai. Tulis nama situsnya.', ja: '数字のIPアドレスは使えません。サイト名を入力してください。', es: 'No se puede usar una dirección IP numérica. Escriba el nombre del sitio.', zh: '不能使用数字 IP 地址。请改为输入网站名称。' },
  'this is the host name of this Trina server': { ko: `이 ${PRODUCT.displayName} 서버 자신의 주소라서 허용할 수 없어요.`, en: `This is the address of this ${PRODUCT.displayName} server itself, so it cannot be allowed.`, id: `Ini alamat server ${PRODUCT.displayName} ini sendiri, jadi tidak dapat diizinkan.`, ja: `この${PRODUCT.displayName}サーバー自身のアドレスのため、許可できません。`, es: `Es la dirección de este servidor de ${PRODUCT.displayName}, así que no se puede permitir.`, zh: `这是这台${PRODUCT.displayName}服务器自己的地址，所以不能允许。` },
}

/** "'site' cannot be added. <why>" for one reason of extraDomainProblem(); an unknown reason keeps its English words. */
export function siteProblemMessage(site: string, reason: string, locale: Locale): string {
  const why = SITE_REASONS[reason]
  return devEnvMsg('siteProblem', locale, { site, why: why ? (why[locale] ?? why.en) : reason })
}
export const SITE_REASON_KEYS = Object.keys(SITE_REASONS)
