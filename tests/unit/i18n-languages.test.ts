import { SAFE_OPS_TEXT } from '../../server/src/safe-ops/strings'
import { VISION_TEXT } from '../../server/src/files/vision-text'
// English is the default language, so every user-facing text table has English (and Indonesian) next to Korean, with
// no Korean left in them, and no Korean screen text hides outside those tables (docs/DECISIONS.md "언어").
// The web app's dictionaries are checked in web/test/unit/i18n.test.ts, the desktop app's in e-desktop-common.test.ts.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { CHAT_ERROR_MESSAGES, chatErrorReason, ERROR_MESSAGES, isDefaultErrorMessage, LOCALE_NAMES, Locale, type ChatErrorReason } from '@mycel/shared/api'
import { AUTH_MESSAGES } from '../../server/src/auth/messages'
import { engineError, TEXT as CHAT_TEXT } from '../../server/src/chat/i18n'
import { M as SYSTEM_TEXT } from '../../server/src/system/messages'
import { ML as LINUX_TEXT } from '../../server/src/system/messages-linux'
import { MSG as FILE_TEXT } from '../../server/src/team-files/errors'
import { pageMessage, type PageKind } from '../../relay/src/pages'
import { BROWSER_STEP_VERB, FILE_STEP_VERB, STEP_PLACE, STEP_TEXT } from '@mycel/shared'
import { PERIOD } from '../../server/src/admin/budgets'
import { T as ENGINE_TEXT } from '../../server/src/admin/engines'
import { ARCHIVE_DIR } from '../../server/src/admin/users'
import { CONFLICT_COPY } from '../../server/src/files/store'
import { INTERRUPTED } from '../../server/src/jobs/service'
import { LABELS as TRANSCRIBE_TEXT } from '../../server/src/jobs/transcribe'
import { NOTICES } from '../../server/src/relay-client/index'
import { T as SYSTEM_ROUTE_TEXT } from '../../server/src/routes/system'
import { MD_WORDS } from '../../server/src/system/export'
import { RESTORED } from '../../server/src/team-files/place'
import { TEXT as URL_GATE_TEXT } from '../../server/src/tools/url-gate'
import { TEXT as FILE_MOVE_TEXT } from '../../server/src/tools/file-moves'
import { DELETE_TEXT } from '../../server/src/chat/delete-files'
import { TEXT as SAVE_URL_TEXT } from '../../server/src/tools/save-url'
import { TEXT as SCHEDULE_CARD_TEXT } from '../../server/src/tools/schedules'
import { TEXT as INTEGRATION_TEXT } from '../../server/src/integrations/connections/text'
import { TEXT as TEAM_ICON_TEXT } from '../../server/src/admin/team-icon'
import { AVATAR_TEXT } from '../../server/src/auth/profiles'
import { TEXT as PUSH_TEXT } from '../../server/src/notifications/text'
import { PRUNE_TEXT } from '../../server/src/system/prune'

const ROOT = path.resolve(import.meta.dir, '../..')
const HANGUL = /[ㄱ-ㆎ가-힣]/

function checkTable(name: string, table: Record<string, unknown>, atLeast = 4) {
  let n = 0
  for (const [k, v] of Object.entries(table)) {
    const entry = typeof v === 'function' ? (v as (...a: string[]) => unknown)('1', '2', '3') : v
    if (!entry || typeof entry !== 'object' || !('ko' in entry)) continue
    const e = entry as Record<string, unknown>
    for (const l of Locale.options) {
      const text = e[l]
      const s = typeof text === 'function' ? String((text as (n: number) => unknown)(1)) : text
      expect({ name, k, l, ok: typeof s === 'string' && s.trim().length > 0 }).toEqual({ name, k, l, ok: true })
      if (l !== 'ko') expect({ name, k, l, korean: HANGUL.test(String(s)) }).toEqual({ name, k, l, korean: false })
    }
    n++
  }
  expect({ name, n: n >= atLeast }).toEqual({ name, n: true })
}

describe('server and relay texts', () => {
  test('error messages, auth, chat, system and file texts have all five languages, without Korean outside ko', () => {
    checkTable('errors', ERROR_MESSAGES)
    checkTable('chat errors', CHAT_ERROR_MESSAGES)
    checkTable('auth', AUTH_MESSAGES)
    checkTable('chat', CHAT_TEXT)
    checkTable('system', SYSTEM_TEXT)
    checkTable('files', FILE_TEXT)
    checkTable('steps', STEP_TEXT)
    checkTable('file step verbs', FILE_STEP_VERB)
    checkTable('browser step verbs', BROWSER_STEP_VERB)
    checkTable('step places', STEP_PLACE)
    checkTable('engines', ENGINE_TEXT)
    checkTable('url gate', URL_GATE_TEXT, 2)
    checkTable('file moves', FILE_MOVE_TEXT)
    checkTable('delete_files card', DELETE_TEXT)
    checkTable('save_url cards and refusals', SAVE_URL_TEXT, 3)
    checkTable('scheduled task card', SCHEDULE_CARD_TEXT, 10)
    checkTable('external-service connections', INTEGRATION_TEXT)
    checkTable('team logo', TEAM_ICON_TEXT)
    checkTable('profile photo', AVATAR_TEXT)
    checkTable('push notifications', PUSH_TEXT)
    checkTable('system routes', SYSTEM_ROUTE_TEXT)
    checkTable('relay notices', NOTICES, 2)
    checkTable('budget periods', PERIOD, 2)
    checkTable('safe operations', SAFE_OPS_TEXT, 9)
    checkTable('images and PDF pages for the AI', VISION_TEXT, 9)
    checkTable('transcription', TRANSCRIBE_TEXT, 3)
    checkTable('kept versions', PRUNE_TEXT, 3)
    checkTable('one-liners', { INTERRUPTED, ARCHIVE_DIR, CONFLICT_COPY, RESTORED }, 4)
    // export headings: a table per language
    checkTable('export words', Object.fromEntries(Object.keys(MD_WORDS.en).map((k) => [k, Object.fromEntries(Object.entries(MD_WORDS).map(([l, w]) => [l, (w as Record<string, string>)[k]]))])), 2)
  })
  test('relay pages', () => {
    const kinds: PageKind[] = ['team_offline', 'team_unknown', 'team_suspended', 'team_busy', 'team_no_room', 'team_timeout', 'team_connection_lost', 'bad_gateway', 'bad_request', 'request_timeout']
    for (const k of kinds) for (const l of ['en', 'id', 'ja', 'es', 'zh'] as const) expect({ k, l, korean: HANGUL.test(pageMessage(k, l, 120_000)) }).toEqual({ k, l, korean: false })
  })
  test('language pickers name each language in its own language', () => {
    expect(LOCALE_NAMES).toEqual({ en: 'English', ko: '한국어', id: 'Bahasa Indonesia', ja: '日本語', es: 'Español', zh: '简体中文' })
  })
})

/**
 * Files whose code may contain Korean, and why. Everything else (components, routes, services) must take its words
 * from a table: a new Korean string elsewhere is a text that English (the default) would never get. Within these
 * files only lines that are the Korean slot of a ko / en / id table entry (`ko: '…'`, or the first text of a
 * `t('…', 'English', 'Indonesian')` / `fail('…', …)` call) may hold Korean, plus the lines a file's own pattern names.
 */
const KOREAN_ALLOWED: Record<string, { why: string; also?: RegExp }> = {
  'shared/src/schedule-zone.ts': { why: 'the zone\'s city names and "{city} time" lines in each language (shared by server tool results and the app), written as language tables' },
  'server/src/chat/person-aliases.ts': { why: 'title and team words the server matches in the person\'s own message (팀장, 팀원들 …) and Korean particles after them, in every language: data, not screen text (docs/decisions/20261123-do-then-undo.md)', also: /./ },
  'server/src/files/office-profile.ts': { why: 'the Korean names of Office fonts (맑은 고딕, 바탕 …) the page render replaces with the kit\'s fonts: data a file holds, not screen text', also: /^\s*\.\.\.\['[^']*'(, '[^']*')*\]/ },
  'server/src/docs-help/search.ts': { why: 'Korean words the docs search leaves out (어떻게, 해요 …), and names and loanwords written in Hangul, katakana or Han that it reads as the English words of the docs (슬랙 → slack, 로그인 → sign): grammar and data, not screen text (docs/decisions/20261124-trina-docs-tool.md)', also: /./ },
  'server/src/safe-ops/strings.ts': { why: 'safe image/PowerPoint workflow messages (ko next to en/id/ja/es)' },
  'server/src/connectors/remote-mcp/agent/escalate.ts': { why: 'the notice to owners and admins that a question from an AI app waits for them (ko next to en/id/ja/es/zh)' },
  'server/src/onboarding/skill-examples.ts': { why: 'the invented company of the intro deck\'s examples by the picture\'s language, 숲틈 (ko next to en/ja/zh/es/id)' },
  'server/src/tools/edit-office.ts': { why: 'the card before a signature or seal that is not the asker\'s own goes into a Word document (ko next to en/id/ja/es)' },
  'server/src/files/vision-text.ts': { why: 'notes the AI gets instead of an image (ko next to en/id/ja/es)' },
  'server/src/files/media-text.ts': { why: 'notes the AI gets about a video or audio read (ko next to en/id/ja/es)' },
  'server/src/files/locations.ts': { why: 'the words of the place labels the AI sees, "시트 \'매출\'", "슬라이드 3" (ko next to en/id/ja/es)' },
  'server/src/rooms/apps/mail/parse.ts': { why: 'patterns that find quoted mail and out-of-office answers in Korean mail (not screen text)', also: /^const QUOTE_START = \/|부재중\|/ },
  'server/src/files/media.ts': { why: 'a whisper marker dropped from transcripts, and its video-outro inventions a retry may not be (not screen text)', also: /MUSIC\|음악|^const OUTRO = \// },
  'server/src/chat/personal-skills.ts': { why: 'the words with which a person asks to save, change or delete a skill, in every language (request patterns, not screen text)', also: /^\s*\/스킬|^const NOT = \// },
  'server/src/chat/typed-secrets.ts': { why: 'words that name a password, a PIN or a one-time code in the person\'s own message, in every language (secret patterns the server matches, not screen text; docs/decisions/20261130-browser-like-claude.md)', also: /./ },
  'server/src/chat/auto-memory.ts': { why: 'words that mark a password or a one-time code in a memory, in every language (secret patterns, not screen text)', also: /const SECRET_WORD = |\(\?:is\|was\|은|인증\\s\*번호|와이파이|로그인|골뱅이|"wifi pass is|"로그인|기억해|기억하세요|잊지/ },
  'server/src/notifications/text.ts': { why: 'generic push notification texts (ko next to en/id/ja/es)' },
  'server/src/connectors/remote-mcp/upload.ts': { why: "the Korean name of the app's 팀 스킬 page, quoted in English text for an outside AI (not screen text)", also: /\(팀 스킬\)/ },
  'server/src/connectors/remote-mcp/guide.ts': { why: "the Korean name of the app's 팀 스킬 page, quoted in English text for an outside AI (not screen text)", also: /\(팀 스킬\)/ },
  'server/src/chat/device-line.ts': { why: 'the words a person may use for this computer (이 컴퓨터, 여기) and the name of the Korean certificate programs (공동인증서) the AI is told about: words in the AI\'s instructions, not screen text (docs/decisions/20261201-device-facts-phase0.md)', also: /./ },
  'server/src/chat/schedule-templates.ts': { why: 'template schedule names and the instruction the AI is given (ko next to en/id/ja/es)' },
  'server/src/devenv/jobs.ts': { why: 'dev environment job and box stop notices (ko next to en/id/ja/es)' },
  'desktop/src/common/i18n.ts': { why: 'the desktop dictionary (ko next to en/id/ja/es)', also: /^\s*'[\w.]+': '/ },
  'desktop/src/common/work-places.ts': { why: 'Korean folder names that Find work files recognises (회사, 업무, KakaoTalk\'s 받은 파일 folder): data, not screen text', also: /^\s*(?:\/\/ ko|'[가-힣 ]+',|\{ label: 'KakaoTalk'|'회사')/ },
  'desktop/src/common/locales.ts': { why: 'the name 한국어 in the language picker', also: /label: '한국어'/ },
  'server/src/team-files/move-suggest.ts': { why: 'Korean filler words (최종, 사본, 임시 …) the Move picker\'s folder scoring ignores in file names (not screen text)', also: /^\s*'[가-힣]+',/ },
  'desktop/src/main/pane/page-script.js': { why: 'Korean synonyms the AI\'s "find" understands on Korean pages (not screen text)', also: /./ },
  'relay/src/pages.ts': { why: 'relay page texts (ko next to en/id/ja/es)', also: /if \(lang === 'ko'\)/ },
  'shared/src/api/common.ts': { why: 'the name 한국어 in language pickers', also: /ko: '한국어'/ },
  'shared/src/api/errors.ts': { why: 'error messages (ko next to en/id/ja/es); the older wordings (합니다체, and every language before the plain-words pass) kept only to match stored errors', also: /^\s*\w+: '[^']*니다[^']*',$|^\s*\w+: \[.*\],$/ },
  'shared/src/chat-send-route.ts': { why: 'the Korean particles and honorifics that may follow "@트리나" in a group chat ("@트리나야", "@트리나님께": a word list the call check matches, not screen text)', also: /^const KO_TAIL = / },
  'shared/src/step-labels.ts': { why: 'step words (ko next to en/id/ja/es); the older wordings (합니다체, and every language before the plain-words pass) kept only to match stored steps', also: /^\s*\w+: '[^']*니다[^']*',$|^\s*\w+: \[.*\],$/ },
  'shared/src/browser-step-words.ts': { why: 'the in-app browser step words (ko next to en/id/ja/es), split out of step-labels.ts for the desktop app', also: /^\s*\w+: t\('|^export const BROWSER_STEP_FALLBACK/ },
  'shared/src/key-labels.ts': { why: 'Korean words that name a key or token before a pasted value, for the message box hold (not screen text)', also: /토큰\|인증키/ },
  'shared/src/secrets.ts': { why: 'Korean words that announce a password or token in pasted text (not screen text)', also: /비밀번호\|비번\|패스워드/ },
  'shared/src/page-keys.ts': { why: 'Korean words that label a key on a web page and say a key is shown only once (patterns the server matches in browser results, not screen text)', also: /^const KO_(KEY_WORD|WEAK_KEY_WORD|PASSWORD_WORD|TOKEN_WORD|NAMED_KEY|REVEAL|SAMPLE_BEFORE) = \// },
  'shared/src/cloud-protocol/sms.ts': { why: 'the one fixed Korean text of a step-up code the hosting service texts (ko next to en, the plan\'s wording)', also: /^\s*ko: \(code, brand\) => / },
  'shared/src/search-text.ts': { why: 'the Korean particles a room message search leaves off a word ("회의를" is searched as "회의") and the Hangul syllable range (grammar, not screen text)', also: /^const (PARTICLES|HANGUL_WORD)\b/ },
  'shared/src/search-ko.ts': { why: 'the Korean verb endings and syllables a search reads a verb\'s other forms by ("만든" finds "만들었어요"; grammar, not screen text)', also: /./ },
  'server/src/rooms/search.ts': { why: 'from:나 (Korean for from:me) and the Hangul syllable range a search ranks with (not screen text)', also: /v === '나'|^const HANGUL = / },
  'shared/src/honorific.ts': { why: 'the honorifics a name may already end with (님, 씨) and the Korean particles after them (grammar, not screen text)', also: /^const (HONORIFICS|RO|PARTICLES)\b/ },
  'shared/src/service-catalog.ts': { why: 'the Korean and Japanese names people type for a listed service (노션, 피그마), matched when someone asks for it (not screen text)', also: /aliases: \[/ },
  'server/src/admin/budgets.ts': { why: 'budget texts (ko next to en/id/ja/es)' },
  'server/src/files/hwp.ts': { why: 'the HWP term 배포용 in a note to the AI about a distribution document (not screen text)', also: /\(배포용\)/ },
  'server/src/files/hwp-edit.ts': { why: 'the HWP terms 배포용, 개인 정보 보안, 변경 추적 and 문서 연결 in notes to the AI about a document it will not change (not screen text)', also: /\((배포용|개인 정보 보안|변경 추적|문서 연결)\)/ },
  'server/src/files/hwpx-template.ts': { why: 'the style and font names Hangul documents use (바탕글, 개요 1, 함초롬바탕) in the built-in .hwpx template (document content, not screen text)', also: /^\s*(const FACES = |style\(\d+, '(PARA|CHAR)', '|\.\.\.OUTLINE\.map\(\(_, i\) => style\()/ },
  'server/src/files/hwpx-check.ts': { why: 'the Hangul syllables (가나다 …) that Korean documents number their items with, recognised as outline labels in a document (document content, not screen text)', also: /^const GANADA = / },
  'server/src/files/hwpx-write.ts': { why: 'the name of Hangul\'s outline styles (개요 N) looked for in a template (document content, not screen text)', also: /s\.name === `개요 \$\{l \+ 1\}`/ },
  'server/src/admin/engines.ts': { why: 'engine status texts (ko next to en/id/ja/es)' },
  'server/src/admin/users.ts': { why: 'archived-accounts folder name (ko next to en/id/ja/es)' },
  'server/src/admin/handover.ts': { why: '팀장 넘기기 refusals and the role-refresh lines (ko next to en/id/ja/es)' },
  'server/src/auth/messages.ts': { why: 'auth messages (ko next to en/id/ja/es)' },
  'server/src/uploads/file-type.ts': { why: 'why an upload was refused: a program, a disguised page, not a sound (ko next to en/id/ja/es/zh)' },
  'server/src/http/route-messages.ts': { why: 'API route refusals (ko next to en/id/ja/es/zh)' },
  'server/src/devenv/messages.ts': { why: 'dev environment refusals in the team settings (ko next to en/id/ja/es)' },
  'server/src/chat/i18n.ts': { why: 'chat texts (ko next to en/id/ja/es)' },
  'server/src/chat/room-copy-words.ts': { why: 'patterns of the AI\'s "only you can open it" sentences left out of an answer\'s room copy, in each language (not screen text)', also: /^\s*\/.*\/i?,$/ },
  'server/src/chat/access-request-text.ts': { why: 'refusals of Ask for access on a chat or project link (ko next to en/id/ja/es)' },
  'server/src/files/share-text.ts': { why: 'refusals of files shared one by one (ko next to en/id/ja/es)' },
  'server/src/rooms/apps/text.ts': { why: 'the cards and lines of apps posting in rooms (ko next to en/id/ja/es)' },
  'server/src/rooms/apps/presets/notion.ts': { why: 'not screen text: recognises a Notion property named "상태" (Status) for the card\'s status line', also: /\(status\|상태\)/ },
  'server/src/credentials/i18n.ts': { why: 'AI connection texts: states, checks, notices (ko next to en/id/ja/es)' },
  'server/src/credentials/hosted-speech.ts': { why: 'hosted transcription failures: free hours used up, hosting key refused (ko next to en/id/ja/es)' },
  'server/src/credentials/migrate.ts': { why: 'names of connections moved from the older setup (ko next to en/id/ja/es)' },
  'server/src/skills/text.ts': { why: 'team skills texts: the confirmation card, notices, errors (ko next to en/id/ja/es)' },
  'server/src/chat/hwpx-guide.ts': { why: 'the Korean document terms (공문, 수신, 붙임, 가. …) of the Hangul writing guide in the AI\'s instructions (not screen text)', also: /./ },
  'server/src/chat/prompt.ts': { why: 'the language name given to the model', also: /ko: 'Korean \(한국어\)'/ },
  'server/src/files/store.ts': { why: 'conflict copy names (ko next to en/id/ja/es)', also: /동시에 고친 사본/ },
  'server/src/sync/chat-folder.ts': { why: 'the folder name of solo chats\' synced folders per language (ko next to en/ja/zh/es/id: a path, made once)', also: /동기화/ },
  'server/src/jobs/service.ts': { why: 'job texts (ko next to en/id/ja/es)' },
  'server/src/jobs/transcribe.ts': { why: 'transcription texts (ko next to en/id/ja/es) and a whisper marker', also: /^\s*'[^']*',$|MUSIC\|음악/ },
  'server/src/jobs/openrouter-stt.ts': { why: 'voice input failures from OpenRouter (ko next to en/id/ja/es)', also: /^\s*('[^']*'|`[^`]*`),$/ },
  'server/src/jobs/meeting-piece.ts': { why: 'voice input piece refusals (ko next to en/id/ja/es/zh, the fail() of transcribe.ts)', also: /^\s*'[^']*',$/ },
  'server/src/office/login-item.ts': { why: 'office-mode terminal output for the office owner (teamax status / start when the Login Items entry is switched off), Korean and English side by side like cli.ts (docs/OFFICE.md)', also: /./ },
  'server/src/office/cli.ts': { why: 'office-mode terminal output for the office owner, Korean and English side by side (docs/OFFICE.md)', also: /./ },
  'server/src/office/update-cli.ts': { why: 'teamax update terminal output for the office owner, Korean and English side by side (docs/OFFICE.md)', also: /./ },
  'server/src/office/helper.ts': { why: 'the office certificate page, Korean then English on one page (no session, no language picker; docs/OFFICE.md)', also: /./ },
  'server/src/rooms/reader.ts': { why: 'the words people add after a room\'s or a person\'s name (방, 대화방, 님), the words for the everyone room, matched when the AI names a room, and the file type words a search matches against file names (엑셀, 사진) (not screen text)', also: /^const (NAME_EXTRAS|EVERYONE_WORDS|FILE_TYPE_WORDS)[ :=]/ },
  'server/src/policy/names.ts': { why: 'invisible Hangul filler characters refused in names', also: /const INVISIBLE/ },
  'server/src/routes/office-update.ts': { why: 'automatic update messages (ko next to en/id/ja/es)' },
  'server/src/relay-client/index.ts': { why: 'relay notices (ko next to en/id/ja/es)' },
  'server/src/routes/system.ts': { why: 'system screen texts (ko next to en/id/ja/es)' },
  'server/src/system/export.ts': { why: 'export headings (ko next to en/id/ja/es)' },
  'server/src/system/my-export.ts': { why: 'the file line of the Settings export (ko next to en/id/ja/es/zh)' },
  'server/src/system/prune.ts': { why: 'the kept-versions line in diagnostics (ko next to en/id/ja/es)' },
  'server/src/system/windows-app.ts': { why: 'the Windows app line in diagnostics (ko next to en/id/ja/es)' },
  'shared/src/tools.ts': { why: 'a Korean example project name in a tool description the AI reads (not screen text)', also: /e\.g\. "견적"/ },
  'server/src/system/system-packages.ts': { why: 'the system packages line in diagnostics (ko next to en/id/ja/es)' },
  'server/src/notifications/push-secrets.ts': { why: 'the push secrets folder line in diagnostics (ko next to en/id/ja/es)' },
  'server/src/sync/messages.ts': { why: 'the project sync line in diagnostics (ko next to en/id/ja/es/zh)' },
  'server/src/policy/pinned.ts': { why: 'the team file saves line in diagnostics, shown on a fallback (ko next to en/id/ja/es/zh)' },
  'server/src/system/messages.ts': { why: 'diagnostics texts (ko next to en/id/ja/es)' },
  'server/src/team-files/errors.ts': { why: 'file errors (ko next to en/id/ja/es)' },
  'server/src/team-files/place.ts': { why: 'restored names (ko next to en/id/ja/es)', also: /복원됨\|/ },
  'server/src/tools/page-data.ts': { why: 'website path words matched in a sitemap ("/회사소개" next to "/about", "/会社概要", "/empresa") and a Hangul range, never shown', also: /^\s*\/\(\?:\^|가-힣/ },
  'server/src/tools/pdf-tools.ts': { why: 'the words of made PDFs\' names, "견적서 (합침).pdf" (ko next to en/id/ja/es)' },
  'server/src/tools/resize-images.ts': { why: 'the word of a photo copy\'s name, "IMG_2041-작게.jpg" (ko next to en/id/ja/es)' },
  'server/src/tools/stamp-pdf.ts': { why: 'the word of a stamped PDF\'s name, "견적서 (날인).pdf" (ko next to en/id/ja/es)' },
  'server/src/tools/own-picture.ts': { why: 'the card before a signature or seal that is not the asker\'s own goes into a document (ko next to en/id/ja/es)' },
  'server/src/tools/replace-unread.ts': { why: 'the card before an AI-made file replaces a file someone else wrote (ko next to en/id/ja/es/zh)' },
  'server/src/tools/make-file.ts': { why: 'a wide-character range for table widths', also: /가-힣|\\uAC00|ᄀ/ },
  'server/src/tools/url-gate.ts': { why: 'confirmation texts (ko next to en/id/ja/es)' },
  'shared/src/web-allow-all.ts': { why: 'the "Allow all websites" risk sentence, one versioned text for the address card, Settings and the desktop window (ko next to en/id/ja/es)' },
  'server/src/tools/file-moves.ts': { why: 'the move / copy confirmation texts (ko next to en/id/ja/es)' },
  'server/src/chat/app-map-labels.ts': { why: 'the labels the AI\'s map of the app names, generated from web/src/i18n (ko next to en/id/ja/es/zh; tests/unit/ai-app-map.test.ts checks it is current)' },
  'server/src/policy/refusal.ts': { why: 'the screen names a refusal points the person to, as the app shows them (ko next to en/id/ja/es)' },
  'server/src/chat/delete-files.ts': { why: 'the delete_files card (ko next to en/id/ja/es)' },
  'server/src/devenv/bulk.ts': { why: 'the bulk card of a project folder (ko next to en/id/ja/es/zh)' },
  'server/src/tools/schedules.ts': { why: 'the scheduled task confirmation card (ko next to en/id/ja/es)' },
  'server/src/integrations/connections/text.ts': { why: 'external-service connection texts: the confirmation card, refusals, check results (ko next to en/id/ja/es)' },
  'server/src/integrations/slack/text.ts': { why: 'what the Slack connector says in Slack and its screens\' refusals (ko next to en/id/ja/es)' },
  'server/src/integrations/slack/home.ts': { why: 'the Slack app\'s Home tab (ko next to en/id/ja/es/zh)' },
  'server/src/admin/team-icon.ts': { why: 'team logo upload refusals (ko next to en/id/ja/es)' },
  'server/src/admin/brand-text.ts': { why: 'brand kit refusals: a stale save, no uploaded logo, an SVG that is too large, busy or cannot be drawn (ko next to en/id/ja/es/zh)' },
  'server/src/auth/profiles.ts': { why: 'profile photo upload refusals (ko next to en/id/ja/es)' },
  'server/src/auth/setup-console.ts': { why: 'the first owner\'s fallback name, "Admin" in the team language (ko next to en/id/ja/es/zh)' },
  'server/src/auth/status-plan.ts': { why: 'status message refusals (ko next to en/id/ja/es)' },
  'server/src/tools/higgsfield.ts': { why: 'the video confirmation card (ko next to en/id/ja/es)' },
  'server/src/tools/save-url.ts': { why: 'the large-download card and the disk refusal (ko next to en/id/ja/es)' },
  'server/src/chat/runtime.ts': { why: 'queue-full messages (ko next to en/id/ja/es)' },
  'server/src/system/limits.ts': { why: 'plan limit messages: seats, concurrency (ko next to en/id/ja/es)' },
  'server/src/system/storage.ts': { why: 'the storage notice (ko next to en/id/ja/es)' },
  'server/src/system/egress.ts': { why: 'the cloud API address refusal (ko next to en/id/ja/es)' },
  'server/src/system/messages-linux.ts': { why: 'Linux and cloud diagnostics texts (ko next to en/id/ja/es)' },
  'server/src/system/update-job.ts': { why: 'update progress lines (ko next to en/id/ja/es)' },
  'server/src/system/restart.ts': { why: 'restart refusals and wait lines (ko next to en/id/ja/es/zh)' },
  'server/src/onboarding/profile.ts': { why: 'company profile save refusals (ko next to en/id/ja/es)' },
  'server/src/onboarding/draft.ts': { why: 'company profile draft: the request message, chat title and refusals (ko next to en/id/ja/es)' },
  'server/src/onboarding/skill-draft.ts': { why: 'team skill draft: the request and rewrite messages, chat title, refusals, the skill file\'s headings and fixed lines, the examples the model gets (ko next to en/id/ja/es)', also: /^\s*(ko: \{ title1:|files: \{ ko:|how: \{ ko:|rules: \{ ko:|ko: \(folder: string, like: string\) =>)/ },
  'server/src/onboarding/form-skill.ts': { why: 'a form skill: the fixed procedure and rules written into its SKILL.md in the team\'s language, and the examples the model gets (ko next to en/id/ja/es; multi-line ko blocks)', also: /./ },
  'shared/src/api/onboarding-skill.ts': { why: 'a form\'s name: the Korean date, version and form words left out of it (not screen text)', also: /^const (DATE_WORDS|VERSION_WORDS|FORM_WORDS) = / },
  'server/src/onboarding/specifics.ts': { why: 'the Korean job titles, words that are no one\'s name, day and money words looked for in a run so they do not stay in a team skill (not screen text)', also: /./ },
  'server/src/onboarding/site-icon.ts': { why: 'the Korean word for logo (로고) looked for in a header picture\'s class, id or file name (not screen text)', also: /^const LOGO_MARK = / },
  'server/src/onboarding/brand-assets.ts': { why: 'the Korean word for logo (로고) looked for in a page\'s picture names and labels (not screen text)', also: /^const LOGO_WORD = / },
  'server/src/onboarding/site-icon-ai.ts': { why: 'the logo task\'s hidden chat title and request (ko next to en/id/ja/es/zh), and the Korean word for logo (로고) looked for in a page\'s picture names', also: /^const LOGO_WORD = / },
  'server/src/onboarding/files-organize.ts': { why: 'the setup folder plan\'s chat title and request (ko next to en/id/ja/es)' },
  'shared/src/api/files-organize.ts': { why: 'the folder plan\'s name rules (Korean words that tell a document\'s kind from its file name, not screen text) and its folder names (ko next to en/id/ja/es)', also: /^\s*\['(form|minutes|proposal|report|intro|policy|training|brand)', \// },
  'server/src/skills/version-note.ts': { why: 'a skill version\'s "what changed" turn: its chat title and request (ko next to en/id/ja/es/zh)' },
  'server/src/onboarding/file-rank.ts': { why: '팀 파일\'s AI picks: the pick chat\'s title and request (ko next to en/id/ja/es)' },
  'server/src/onboarding/welcome-result.ts': { why: 'the first result\'s chat title, messages, file names and the company intro file\'s words (ko next to en/id/ja/es)', also: /^\s*ko: \{ head: \(n\) => / },
  'server/src/artifacts/team-templates.ts': { why: 'the table headers that name people (담당, 이름, …), matched to blank their cells in a team template\'s sample (not screen text)', also: /^export const PERSON_COLUMN = / },
  'shared/src/api/onboarding-packs.ts': { why: 'the marketing pack\'s team folder names (ko next to en/id/ja/es)' },
  'server/src/onboarding/company-words.ts': { why: 'the legal forms left out of a company name (주식회사, (주)), matched in names (not screen text)', also: /^const LEGAL = / },
  'shared/src/file-scan.ts': { why: 'the Korean words for brand and logo folders, screenshots, saved pages, untitled files, chat exports and copies, matched in file names (not screen text)', also: /^const (brandFolder|SCREENSHOT|SAVED_PAGE|SAVED_PAGE_SUFFIX|AUTO_NAME|CHAT_EXPORT|COPY_MARK) = / },
  'shared/src/folder-labels.ts': { why: 'the top folders\' words on screen and the templates and archive folder names (ko next to en/id/ja/es)' },
  'server/src/onboarding/skill-packs.ts': { why: 'the kept skills\' one line in the catalog (ko next to en/id/ja/es)' },
  'shared/src/api/rooms.ts': { why: 'the AI\'s Korean name that calls it in a room ("@트리나"; matched in messages, not screen text)', also: /^(export )?const AI_OWN_NAMES = \['트리나', / },
  'server/src/demo/guard.ts': { why: 'demo mode refusals (ko next to en/id/ja/es)' },
  'server/src/demo/free-roam.ts': { why: 'free-roam demo answer errors (ko next to en/id/ja/es/zh)' },
  'server/src/demo/fakes/gmail.ts': { why: 'Korean honorifics and particles the demo Gmail search drops from a name ("크리스님" → "크리스", TC-6712): data, not screen text', also: /^(?:const KO_ENDINGS = \[|\s+'에게서', )/ },
  'server/src/integrations/google-drive/callback-page.ts': { why: 'the Google sign-in return page\'s words (ko first in t(ko, en, id, ja, es, zh); a long one\'s Korean on its own line)', also: /^ {4}'[^']*',$/ },
  'server/src/promo-video/tool.ts': { why: 'the promo video\'s style names and player words (ko next to en/id/ja/es)', also: /^\s*ko: \{ (ink|play): / },
  'server/src/promo-video/spec.ts': { why: 'the Korean brand folder names (브랜드/이미지) named in the problems the AI gets back (not screen text)', also: /…\/브랜드\/이미지\// },
  'server/src/promo-video/layout.ts': { why: 'the Hangul range that picks a Korean line\'s measure (not screen text)', also: /^export const hasHangul = / },
  'server/src/promo-video/metrics.ts': { why: 'the characters whose widths are measured from the bundled font (not screen text)', also: /^const EXTRA_CHARS = / },
  'shared/src/api/promo-video.ts': { why: 'Korean examples in the promo_video tool\'s slot descriptions the AI reads (not screen text)', also: /\.describe\(|\b(Text|Line)\(\d+, '/ },
  'shared/src/api/intro-deck.ts': { why: 'Korean examples in the intro_deck tool\'s slot descriptions the AI reads (not screen text)', also: /\.describe\(|\b(Text|Opt|T|O)\(\d+, '/ },
  'server/src/intro-deck/theme.ts': { why: 'the intro deck\'s theme names (ko next to en/id/ja/es)', also: /^\s*ko: \{ paper: / },
  'server/src/intro-deck/figures.ts': { why: 'the timeline\'s "next" word (ko next to en/id/ja/es), and the Korean time units a bar chart converts to compare durations (not screen text)', also: /^const TIME: / },
  'server/src/intro-deck/layout2.ts': { why: 'the deck\'s own labels: "회사 소개서" on the cover and the contact ledger\'s labels (ko next to en/id/ja/es), and the legal forms read off a company name ("(주)", "주식회사") before its letter is drawn (not screen text)', also: /^\s*const LEGAL = \// },
  'server/src/intro-deck/spec2.ts': { why: 'the notes\' source label (ko next to en/id/ja/es)' },
  'server/src/intro-deck/web.ts': { why: 'Korean words that mark a company site\'s about, product, case and news pages (a pattern the server matches, not screen text)', also: /^const WANT = / },
  'server/src/artifacts/engine/html.ts': { why: 'the deck pager\'s words (ko next to en/id/ja/es)', also: /^\s*ko: \{ slide: / },
  'server/src/artifacts/templates/kit.ts': { why: 'the slide templates\' fixed words (목차, 핵심, 대외비, the status words), ko next to en', also: /^\s*ko: \{ agenda: / },
  'server/src/artifacts/page.ts': { why: 'the free-form pseudo-template\'s name in the catalogue (ko next to en/ja/zh/es/id)' },
  'server/src/artifacts/templates/s1.ts': { why: 'the template\'s name in the catalogue (ko next to en/ja/zh/es/id)' },
  'server/src/artifacts/templates/s3.ts': { why: 'the template\'s name in the catalogue (ko next to en/ja/zh/es/id), and the Korean status words in a problem the AI reads (not screen text)', also: /no status in the table: / },
  'server/src/artifacts/templates/print.ts': { why: 'the report and dashboard templates\' fixed words (그림, 표, 목차, 결재 …), ko next to en', also: /^\s*ko: \{ figure: / },
  'server/src/artifacts/templates/d1.ts': { why: 'the template\'s name in the catalogue (ko next to en/ja/zh/es/id), and the Korean figure and table words named in its one line for the AI (not screen text)', also: /^\s*use: 'a report on A4 pages/ },
  'server/src/artifacts/templates/d1-docx.ts': { why: 'the template\'s fixed words come from print.ts; the Korean in its header comment only' },
  'server/src/artifacts/templates/b1.ts': { why: 'the template\'s name in the catalogue (ko next to en/ja/zh/es/id), and Korean example filters and deltas in its one line for the AI (not screen text)', also: /^\s*use: 'a one-page KPI dashboard/ },
  'server/src/artifacts/tool.ts': { why: 'the person\'s own Korean words the artifact_doc tool text quotes for the AI ("템플릿 없이", a named template), and the free-form option\'s example label (not screen text)', also: /^\s*'Which template: / },
  'server/src/artifacts/templates/s2.ts': { why: 'the template\'s name in the catalogue (ko next to en/ja/zh/es/id), a Korean example eyebrow in its one line for the AI, and the comparison\'s "차이" next to "Difference"', also: /^\s*use: 'a deck that leads with numbers|const txt = `\$\{d\.lang === 'ko' \? '차이'/ },
  'server/src/artifacts/templates/docs.ts': { why: 'the templates\' names in the catalogue (ko next to en/ja/zh/es/id) and Korean example labels in their one line for the AI (not screen text)', also: /^\s*use: '(meeting notes on A4|a proposal on A4|a standard operating procedure)/ },
  'server/src/artifacts/templates/b2.ts': { why: 'the template\'s name in the catalogue (ko next to en/ja/zh/es/id), the Korean task-state words a cell may hold (patterns the layout matches) and Korean examples in its one line and its problem for the AI', also: /^\s*use: 'a one-page project tracker|^\s*'(todo|doing|done|late|at risk)': |^const PLANNED = |no state column: |^\s*\/\/ / },
  'server/src/artifacts/templates/table.ts': { why: 'the Korean status words a status cell may hold (정상, 주의, 지연, 완료) and the Korean units a number cell may end with (patterns the layout matches, not screen text)', also: /^\s*'(on-track|at-risk|late|done)': |^const isNumeric = / },
  'server/src/intro-deck/spec.ts': { why: 'the Korean superlatives a deck may use only when its sources do (a word list the check matches, not screen text), and the notes\' source label', also: /^export const SUPERLATIVES = / },
  'server/src/skills/share.ts': { why: '내 스킬 가져오기: the judge and merge chats\' titles and requests, refusals, the notice and the team rule\'s file name (ko next to en/id/ja/es)' },
  'server/src/skills/share-merge.ts': { why: '내 스킬 가져오기 v5: the merge chat\'s title and its fixed request (ko next to en/id/ja/es), and the Inbox words its comments quote' },
  'server/src/skills/share-judge.ts': { why: 'the example title the skill share judge gets (ko next to en/id/ja/es)' },
  'server/src/skills/folder-actions.ts': { why: 'a skill folder name in another language, as the example the AI gets when a name is refused (#1069: any language), not screen text', also: /suggest a name like "estimate-docs" or "견적-문서"/ },
  'server/src/chat/connect-google-app.ts': { why: 'the Korean names people type for Gmail, Google Calendar, Docs and Sheets (지메일, 구글 캘린더 …), matched to tell a built-in Google app (not screen text)', also: /^\s*(gmail|calendar|docs|sheets): \[/ },
  'server/src/chat/narration.ts': { why: 'the Hangul letter range that tells a Korean answer, and the Korean words of a message asking for another language or English copy (matched, not screen text; #1066), and of one that asks for Korean copy (demo re-test 11-22)', also: /^\s*ko: \/\[|^\s*'(영어|영작)'|^\s*'한국어', '한국말'|^const OFTEN_ENGLISH = \/|^\s*return script === 'ko' && \// },
  'server/src/demo/fakes/higgsfield.ts': { why: 'the demo photo matcher\'s words in every demo language (common words that never pick a scene, scene elements no photo has: matched, not screen text), and the no-photo line (ko next to en/id/ja/es/zh)', also: /^\s+'(foto|유자|함께|product)', |^const ABSENT_KO = \// },
  'server/src/engine/api-honest.ts': { why: 'Korean words that tell an API engine answer already says a step failed (실패, 못 했 …), so the server adds no line (matched, not screen text; TC-4829)', also: /^\s*'실패했', / },
  'server/src/chat/room-hint.ts': { why: 'Korean words the room hint skips when it matches a request to room messages (a stop-word list, not screen text; #1078)', also: /^const STOP = new Set\(/ },
  'server/src/skills/share-check.ts': { why: 'Korean words that tell the AI to run a script (matched in a SKILL.md, not screen text)', also: /^\s*\/스크립트\[/ },
  'server/src/connectors/remote-mcp/share.ts': { why: 'the app\'s own name of "스킬로 제안", quoted to Claude Code and to a member it refuses (not screen text of this server)', also: /스킬로 제안/ },
  'shared/src/api/skill-shares.ts': { why: 'the step\'s button names quoted in the API summaries (not screen text)', also: /나중에 하기/ },
  'server/src/chat/group-tools.ts': { why: 'department card words in GROUP_TEXT (ko next to en/id/ja/es/zh)' },
  'server/src/chat/folder-access-tool.ts': { why: 'change_folder_access\'s card words (ko next to en/id/ja/es/zh)' },
  'server/src/chat/stop-sharing.ts': { why: 'the group and everyone words a name in the person\'s own "stop sharing with …" may carry (word lists the name match strips or reads, not screen text)', also: /^const (GROUP_WORDS|EVERYONE_WORDS) = / },
  'server/src/chat/project-members.ts': { why: 'the members card\'s words (ko next to en/id/ja/es), and the Korean particles that may follow a name in the person\'s own words (a word list the red mark\'s check matches, not screen text), the honorifics and group words a name given may end with (word lists the name match strips, not screen text)', also: /^const (PARTICLE|HONORIFICS|GROUP_WORDS) = / },
  'server/src/chat/often-asked.ts': { why: '"what my group often asks": the Korean titles and particles after a name that make a plain word stand for a person (patterns the name check matches, not screen text)', also: /^const KO_TITLES = |\(\?:한테\|에게\|께서\||\(\?:의\|과\|와\|하고\|도\)\)/ },
  'server/src/chat/often-asked-words.ts': { why: '"what my group often asks": the Korean function words, plain verbs and endings a sentence is read with (word lists, not screen text), and the Korean first lines of the app\'s own box prompts (matched, checked against web/src/i18n by b-often-asked-words.test.ts)', also: /^ {2}[가-힣 ]+$|^ {4}"(?:[^"\\]|\\.)*",$/ },
}

/** Whether every Korean text on the line is the Korean slot of a table entry: `ko: '…'` (or `ko: (n) => `…``, or
 * `ko: { title: '…', … }`), or
 * `ko: koResolveMarks(`…`)` (a Korean text with particle marks after filled-in values: shared/src/ko-particle.ts), or
 * the first text of `t('…', '…', '…')` / `fail('…', …)`. */
function isKoreanSlot(line: string): boolean {
  const rest = line
    .replace(/\bko:\s*\{[^{}]*\}/g, '')
    .replace(/\bko:\s*(?:\([^)]*\)\s*=>\s*)?(?:koResolveMarks\()?(['"`])(?:\\.|(?!\1)[\s\S])*\1\)?/g, '')
    .replace(/\b(?:t|fail)\(\s*(['"`])(?:\\.|(?!\1)[\s\S])*\1(?=\s*,)/g, '')
  return !HANGUL.test(rest)
}

/** Source without comments (strings kept). Lines that still look like comment lines are dropped as well. */
function codeLines(text: string): string[] {
  let out = ''
  let mode: 'code' | "'" | '"' | '`' | 'line' | 'block' = 'code'
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    const n = text[i + 1]
    if (mode === 'line') { if (c === '\n') { mode = 'code'; out += c } continue }
    if (mode === 'block') { if (c === '*' && n === '/') { mode = 'code'; i++ } else if (c === '\n') out += c; continue }
    if (mode === 'code') {
      if (c === '/' && n === '/') { mode = 'line'; i++; continue }
      if (c === '/' && n === '*') { mode = 'block'; i++; continue }
      if (c === "'" || c === '"' || c === '`') mode = c
      out += c
      continue
    }
    if (c === '\\') { out += c + (n ?? ''); i++; continue }
    if (c === mode || (c === '\n' && mode !== '`')) mode = 'code'
    out += c
  }
  return out.split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l))
}

describe('no Korean screen text outside the language tables', () => {
  test('server, desktop, relay and shared code', () => {
    const found = new Set<string>()
    for (const dir of ['server/src', 'desktop/src', 'relay/src', 'shared/src']) {
      for (const f of fs.readdirSync(path.join(ROOT, dir), { recursive: true }).map(String)) {
        if (!/\.(ts|tsx|js)$/.test(f)) continue
        const rel = `${dir}/${f}`
        if (codeLines(fs.readFileSync(path.join(ROOT, rel), 'utf8')).some((l) => HANGUL.test(l))) found.add(rel)
      }
    }
    const unexpected = [...found].filter((f) => !(f in KOREAN_ALLOWED))
    expect(unexpected).toEqual([])
  })
  test('in the files that may hold Korean, only the Korean slots of language tables do', () => {
    for (const [f, rule] of Object.entries(KOREAN_ALLOWED)) {
      const bad = codeLines(fs.readFileSync(path.join(ROOT, f), 'utf8')).filter((l) => HANGUL.test(l) && !isKoreanSlot(l) && !rule.also?.test(l))
      expect({ f, bad }).toEqual({ f, bad: [] })
    }
  })
  test('menubar app: every text is given in Korean, English and Indonesian', () => {
    for (const f of ['menubar/Sources/App.swift', 'menubar/Sources/StatusModel.swift']) {
      const lines = codeLines(fs.readFileSync(path.join(ROOT, f), 'utf8'))
      for (const l of lines.filter((x) => HANGUL.test(x))) expect({ f, l, tri: /T\.s\(lang,\s*"|label\("/.test(l) }).toEqual({ f, l, tri: true })
    }
  })
})

describe('stored chat error reasons', () => {
  test('new errors preserve the reason, retry delay and localized fallback in every language', () => {
    for (const reason of Object.keys(CHAT_ERROR_MESSAGES) as ChatErrorReason[]) {
      for (const locale of Locale.options) {
        const error = engineError(reason, locale, 17)
        expect(error).toEqual({ code: CHAT_ERROR_MESSAGES[reason].code, message: CHAT_ERROR_MESSAGES[reason][locale], params: { reason }, retryAfter: 17 })
        expect(chatErrorReason({ ...error, message: 'An older fallback phrase' })).toBe(reason)
      }
    }
  })
  test('legacy official phrases match exactly, with their code, for all five languages', () => {
    for (const reason of Object.keys(CHAT_ERROR_MESSAGES) as ChatErrorReason[]) {
      const text = CHAT_ERROR_MESSAGES[reason]
      for (const locale of Locale.options) {
        expect(chatErrorReason({ code: text.code, message: text[locale] })).toBe(reason)
        expect(chatErrorReason({ code: 'bad_request', message: text[locale] })).toBeNull()
        expect(chatErrorReason({ code: text.code, message: text[locale] + ' Details.' })).toBeNull()
      }
    }
  })
  test('errors stored with the Korean wording before 0.2.16 (합니다체) still match, and only with their code', () => {
    expect(chatErrorReason({ code: 'engine_unavailable', message: 'AI 연결에 문제가 있습니다. 관리자에게 AI 연결을 확인해 달라고 해 주세요.' })).toBe('auth')
    expect(chatErrorReason({ code: 'busy', message: '시간 제한을 넘겨 답변을 멈췄습니다.' })).toBe('timeout')
    expect(chatErrorReason({ code: 'internal', message: '시간 제한을 넘겨 답변을 멈췄습니다.' })).toBeNull()
    expect(isDefaultErrorMessage('internal', '서버 오류가 발생했습니다.')).toBe(true)
    expect(isDefaultErrorMessage('internal', ERROR_MESSAGES.internal.ko)).toBe(true)
    expect(isDefaultErrorMessage('forbidden', '서버 오류가 발생했습니다.')).toBe(false)
    expect(isDefaultErrorMessage('conflict', '누군가 먼저 저장했어요.')).toBe(false)
  })
  test('unknown reasons or messages and mismatched codes are not reinterpreted', () => {
    const error = engineError('auth', 'ko')
    for (const reason of ['future_failure', '__proto__', 'toString', 1, false]) {
      expect(chatErrorReason({ ...error, params: { reason } })).toBeNull()
    }
    expect(chatErrorReason({ ...error, code: 'forbidden' })).toBeNull()
    expect(chatErrorReason({ code: 'engine_unavailable', message: 'Unknown upstream failure' })).toBeNull()
    expect(chatErrorReason({ code: 'engine_unavailable', message: ` ${error.message}` })).toBeNull()
  })
  test('auth, absent credentials, proxy startup and missing engines remain different reasons', () => {
    const reasons = ['auth', 'no_credential', 'proxy_down', 'engine_missing'] as const
    expect(reasons.map(reason => engineError(reason, 'ko').code)).toEqual(reasons.map(() => 'engine_unavailable'))
    expect(new Set(reasons.map(reason => engineError(reason, 'id').message)).size).toBe(reasons.length)
    expect(chatErrorReason(engineError('wall_timeout', 'ko'))).toBe('wall_timeout')
    expect(chatErrorReason(engineError('timeout', 'ko'))).toBe('timeout')
    expect(chatErrorReason(engineError('stalled', 'ko'))).toBe('stalled')
  })
})

test('storage diagnostics use Spanish decimal separators on Mac and Linux', () => {
  const bytes = 1.5 * 1024 ** 3
  for (const messages of [SYSTEM_TEXT.diskOk(bytes, 25), SYSTEM_TEXT.diskLow(bytes, 10), SYSTEM_TEXT.diskReadOnly(bytes), LINUX_TEXT.storageOk(bytes, 25), LINUX_TEXT.storageHigh(bytes, 90), LINUX_TEXT.storageFull(bytes, 99)]) {
    expect(messages.es).toContain('1,5 GB')
    expect(messages.ja).toContain('1.5 GB')
    expect(messages.en).toContain('1.5 GB')
  }
})

describe('address card "Allow all websites" (QA TC-512)', () => {
  test('names no Browser row: a phone has none (its switch is under Allowed for Trina), and the server cannot tell a phone', () => {
    const browser = { en: 'Browser', ko: '브라우저', id: 'Browser', ja: 'ブラウザー', es: 'Navegador', zh: '浏览器' } as const
    for (const l of ['en', 'ko', 'id', 'ja', 'es', 'zh'] as const) expect(URL_GATE_TEXT.all[l]).not.toContain(browser[l])
  })
})
