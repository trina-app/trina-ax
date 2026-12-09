// "Ask people to clean up" (docs/decisions/20261116-room-files-cleanup.md): the notice's words and where it opens (Drive:
// the "Files you sent" page left the screen in Phase 1b, docs/decisions/20261209-simple-member-ui.md).
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { InboxNotification, uuidv7 } from '@mycel/shared/api'
import { translate } from '../../src/i18n'
import { noticeLink, noticeText } from '../../src/components/settings/Notifications'

const en = (k: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('en', k, p)
const notice = (by: string | null) => InboxNotification.parse({
  id: uuidv7(), eventType: 'storage.cleanup', sourceId: '2026-11-17', code: 'storage.cleanup', createdAt: '2026-11-17T01:00:00.000Z', readAt: null, chatId: null, link: 'sent_files', outcome: null, cleanup: { by },
})
const text = (item: InboxNotification) => renderToStaticMarkup(<>{noticeText(item, en, 'en')}</>)

test('the clean-up notice names who asked (or "An admin") and opens Drive; it names nobody else', () => {
  expect(text(notice('Mina Park'))).toBe('Mina Park asked the people whose files in conversations take the most space to delete what they no longer need. See the files you sent.')
  expect(text(notice(null))).toBe('An admin asked the people whose files in conversations take the most space to delete what they no longer need. See the files you sent.')
  expect(noticeLink(notice(null))).toEqual({ to: '/files', testId: 'notification-sent-files-link' })
})

test('the admin\'s ask says nobody is named', () => {
  expect(en('storage.askConfirmBody')).toContain("You won't see who.")
})
