import { afterEach, expect, test } from 'bun:test'
import { PRODUCT } from '@mycel/shared'
import { Locale, PushEventType, PushSettings } from '@mycel/shared/api'
import { addMember, harness, withOwner, type Harness } from './a-lib'
import { setUserLocale } from '../../server/src/auth/users'
import { updateTeamSettings } from '../../server/src/admin/settings'

let h: Harness
afterEach(async () => { await h?.close() })
const expected = {
  ja: ['定期タスクが完了しました。', '定期タスクの確認が必要です。', '接続のために再ログインが必要です。', '新しいメッセージがあります', 'トークであなたがメンションされました。', 'リーダー用リンクで誰かが参加しました。アプリで確認してください。', 'パスワードの確認で何度も間違いがありました。アプリで確認してください。', 'トリナがチャットで返信しました。', '誰かがチャットを共有しました。', 'トークのアプリが今日は一時停止されました。', '誰かがファイルを共有しました。', 'スレッドに返信がありました。', 'ファイルを開くリクエストが届きました。', 'チャットまたはプロジェクトへのアクセスリクエストが届きました。', '新しいメッセージがあります'],
  es: ['Se completó una tarea programada.', 'Una tarea programada requiere su atención.', 'Una conexión requiere que vuelva a iniciar sesión.', 'Tienes un mensaje nuevo', 'Alguien le mencionó en una conversación.', 'Alguien entró con su enlace para el responsable. Revíselo en la aplicación.', 'Su contraseña se introdujo mal varias veces. Revíselo en la aplicación.', 'Trina respondió en su chat.', 'Alguien compartió un chat con usted.', 'Una aplicación de una conversación se pausó por hoy.', 'Alguien compartió archivos con usted.', 'Alguien respondió en un hilo.', 'Alguien pidió abrir un archivo.', 'Alguien pidió acceso a un chat o proyecto.', 'Tienes un mensaje nuevo'],
  ko: ['예약 작업이 완료됐어요.', '예약 작업에 확인할 일이 있어요. 앱에서 확인해 주세요.', '연결에 다시 로그인이 필요해요.', '새 메시지가 있어요', '대화에서 나를 언급한 메시지가 있어요.', '팀장 링크로 누군가 들어왔어요. 앱에서 확인해 주세요.', '비밀번호 확인이 여러 번 틀렸어요. 앱에서 확인해 주세요.', '트리나가 채팅에 답했어요.', '누군가 채팅을 공유했어요.', '대화에 추가한 앱이 오늘 하루 멈췄어요.', '누군가 파일을 공유했어요.', '스레드에 답글이 달렸어요.', '누군가 파일을 열게 해 달라고 요청했어요.', '누군가 채팅이나 프로젝트를 열게 해 달라고 요청했어요.', '새 메시지가 있어요'],
  en: ['A scheduled task completed.', 'A scheduled task needs your attention.', 'A connection needs you to sign in again.', 'You have a new message', 'Someone mentioned you in a conversation.', 'Someone joined with your team lead link. Check it in the app.', 'Your password was entered wrong several times. Check it in the app.', 'Trina replied in your chat.', 'Someone shared a chat with you.', 'An app in a conversation was paused for today.', 'Someone shared files with you.', 'Someone replied in a thread.', 'Someone asked to open a file.', 'Someone asked for access to a chat or project.', 'You have a new message'],
  id: ['Tugas terjadwal selesai.', 'Tugas terjadwal perlu perhatian Anda.', 'Koneksi perlu login ulang.', 'Ada pesan baru', 'Seseorang menyebut Anda di percakapan.', 'Seseorang bergabung lewat tautan ketua tim. Periksa di aplikasi.', 'Kata sandi Anda beberapa kali salah dimasukkan. Periksa di aplikasi.', 'Trina membalas di obrolan Anda.', 'Seseorang membagikan obrolan dengan Anda.', 'Sebuah aplikasi di percakapan dijeda untuk hari ini.', 'Seseorang membagikan file dengan Anda.', 'Seseorang membalas di utas.', 'Seseorang meminta untuk membuka file.', 'Seseorang meminta akses ke obrolan atau proyek.', 'Ada pesan baru'],
  zh: ['定时任务已完成。', '有一个定时任务需要你查看。', '有一个连接需要你重新登录。', '你有一条新消息', '有人在聊天中提到了你。', '有人通过你的团队负责人链接加入。请在应用中查看。', '你的密码多次输入错误。请在应用中查看。', 'Trina在你的对话中回复了。', '有人与你共享了一个对话。', '聊天中的一个应用今天已暂停。', '有人与你共享了文件。', '有人在话题中回复了。', '有人请求打开文件。', '有人请求访问对话或项目。', '你有一条新消息'],
}
function check(settings: unknown, locale: Locale) {
  const messages = PushSettings.parse(settings).messages!
  expect(messages.title).toBe(PRODUCT.displayName)
  expect(PushEventType.options.map(event => messages.bodies[event])).toEqual(expected[locale])
}

test.each(Locale.options)('%s account gets localized text for every push event, overriding team and browser language', async locale => {
  h = await harness('push-locale')
  const c = await withOwner(h)
  const other = locale === 'ko' ? 'en' : 'ko'
  updateTeamSettings(h.ctx.db, { defaultLocale: other })
  setUserLocale(h.ctx.db, 'olga', locale, { actor: null, source: 'system' })
  check(await c.call('GET', '/api/push', undefined, { 'Accept-Language': other }), locale)
  expect(c.lastHeaders?.get('Cache-Control')).toBe('no-store')
  // A later team change does not overwrite an explicit account choice.
  updateTeamSettings(h.ctx.db, { defaultLocale: 'id' })
  check(await c.call('GET', '/api/push'), locale)
})

test('recipients in the same team retain separate display languages across requests', async () => {
  h = await harness('push-locale-recipients')
  const owner = await withOwner(h)
  const member = await addMember(h, owner, { username: 'reader' })
  setUserLocale(h.ctx.db, 'olga', 'ko', { actor: null, source: 'system' })
  setUserLocale(h.ctx.db, member.id, 'id', { actor: null, source: 'system' })
  updateTeamSettings(h.ctx.db, { defaultLocale: 'en' })
  for (let round = 0; round < 2; round++) {
    const [a, b] = await Promise.all([owner.call('GET', '/api/push'), member.client.call('GET', '/api/push')])
    check(a, 'ko')
    check(b, 'id')
  }
})

test('push settings remain readable from an older server without localized text', () => {
  const legacy = { configured: true, enabled: true, publicKey: null, subscriptionId: 'old-subscription' }
  expect(PushSettings.parse(legacy)).toEqual(legacy)
})

test('no account choice follows the current team default, or English without a team setting', async () => {
  h = await harness('push-locale')
  const c = await withOwner(h)
  h.ctx.db.query("DELETE FROM settings WHERE key='defaultLocale'").run()
  setUserLocale(h.ctx.db, 'olga', null, { actor: null, source: 'system' })
  check(await c.call('GET', '/api/push'), 'en')
  for (const locale of Locale.options) {
    updateTeamSettings(h.ctx.db, { defaultLocale: locale })
    check(await c.call('GET', '/api/push'), locale)
  }
  // Changing the account choice takes effect on the next display-time request.
  setUserLocale(h.ctx.db, 'olga', 'ko', { actor: null, source: 'system' })
  check(await c.call('GET', '/api/push'), 'ko')
  setUserLocale(h.ctx.db, 'olga', null, { actor: null, source: 'system' })
  check(await c.call('GET', '/api/push'), Locale.options.at(-1)!)
})
