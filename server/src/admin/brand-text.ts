// The words of the brand kit's refusals (admin/brand.ts), in a file of their own so the web's mock server
// (web/test/mock/server.ts) says the same without importing the server's image and browser code.
import type { Locale } from '@mycel/shared/api'

/** An SVG logo up to this size: onboarding/svg-raster.ts SVG_RASTER_LIMITS.maxSvgBytes (tests/unit/a-brand-kit.test.ts pins
 * them together; kept a number here so the web's mock server can import these words without the server's browser). */
export const SVG_MAX_KB = 512
type T = Record<Locale, string>
const t = (ko: string, en: string, id: string, ja: string, es: string, zh: string): T => ({ ko, en, id, ja, es, zh })
/** Words of the refusals that are not the team logo's. */
export const BRAND_TEXT = {
  stale: t('다른 관리자가 브랜드를 먼저 저장했어요. 새로 불러온 뒤 다시 저장해 주세요.', 'Another admin saved the brand first. Reload it and save again.', 'Admin lain sudah menyimpan merek lebih dulu. Muat ulang lalu simpan lagi.', '別の管理者が先にブランドを保存しました。読み込み直してからもう一度保存してください。', 'Otro administrador guardó la marca antes. Vuelva a cargarla y guarde otra vez.', '另一位管理员先保存了品牌。请重新加载后再保存。'),
  noUpload: t('올린 로고가 없어요. 로고를 먼저 올려 주세요.', 'No logo has been uploaded. Upload a logo first.', 'Belum ada logo yang diunggah. Unggah logo dulu.', 'アップロードされたロゴがありません。先にロゴをアップロードしてください。', 'No se ha subido ningún logo. Suba primero un logo.', '还没有上传标志。请先上传标志。'),
  svgUnavailable: t('이 서버에서는 SVG 로고를 그릴 수 없어요. PNG로 올려 주세요.', 'This server cannot draw an SVG logo. Upload it as a PNG.', 'Server ini tidak bisa menggambar logo SVG. Unggah sebagai PNG.', 'このサーバーではSVGロゴを描画できません。PNGでアップロードしてください。', 'Este servidor no puede dibujar un logo SVG. Súbalo como PNG.', '此服务器无法绘制SVG标志。请以PNG格式上传。'),
  svgBad: t('SVG 로고를 그리지 못했어요. 다른 파일이나 PNG로 올려 주세요.', "The SVG logo couldn't be drawn. Upload another file or a PNG.", 'Logo SVG tidak bisa digambar. Unggah berkas lain atau PNG.', 'SVGロゴを描画できませんでした。別のファイルかPNGをアップロードしてください。', 'No se pudo dibujar el logo SVG. Suba otro archivo o un PNG.', '无法绘制SVG标志。请上传其他文件或PNG。'),
  svgTooBig: t(`SVG 로고는 ${SVG_MAX_KB}KB까지 올릴 수 있어요. 더 작은 SVG나 PNG로 올려 주세요.`, `An SVG logo can be at most ${SVG_MAX_KB} KB. Upload a smaller SVG or a PNG.`, `Logo SVG paling besar ${SVG_MAX_KB} KB. Unggah SVG yang lebih kecil atau PNG.`, `SVGロゴは${SVG_MAX_KB} KBまでです。小さいSVGかPNGをアップロードしてください。`, `Un logo SVG puede ocupar como máximo ${SVG_MAX_KB} KB. Suba un SVG más pequeño o un PNG.`, `SVG标志最大为${SVG_MAX_KB} KB。请上传更小的SVG或PNG。`),
  svgBusy: t('서버가 지금 다른 그림을 그리는 중이에요. 잠시 후 다시 올려 주세요.', 'The server is busy drawing something else. Try again in a moment.', 'Server sedang menggambar hal lain. Coba lagi sebentar lagi.', 'サーバーは今ほかの描画中です。少し待ってからもう一度お試しください。', 'El servidor está ocupado dibujando otra cosa. Vuelva a intentarlo en un momento.', '服务器正在绘制其他内容。请稍后再试。'),
  type: t('PNG, JPEG, WebP, SVG 이미지만 올릴 수 있어요.', 'Only PNG, JPEG, WebP or SVG images can be used.', 'Hanya gambar PNG, JPEG, WebP, atau SVG yang bisa dipakai.', 'PNG、JPEG、WebP、SVG画像のみ使用できます。', 'Solo se pueden usar imágenes PNG, JPEG, WebP o SVG.', '只能使用PNG、JPEG、WebP或SVG图片。'),
} as const

export const say = (w: T, locale: Locale) => w[locale] ?? w.en
