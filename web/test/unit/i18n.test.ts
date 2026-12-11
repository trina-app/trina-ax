// Tab 5 "다국어": ko / en / id have the same keys (CI check), the same {placeholders}, no empty texts, no Korean left in
// the English and Indonesian texts, and no screen text in Korean outside the Korean dictionary.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_LOCALE } from '@mycel/shared/api'
import { localizeStep, PRODUCT } from '@mycel/shared'
import { browserLocale, DICTS, format, joinPageLocale, koRo, LOCALES, pickLocale, placeholdersOf, translate } from '../../src/i18n'
import { ko } from '../../src/i18n/ko'

const placeholders = (s: string) => placeholdersOf(s)

describe('translations', () => {
  test('account deletion describes private archive transfer without a fixed path', () => {
    for (const loc of ['ko', 'en', 'id', 'ja', 'es', 'zh'] as const) {
      const body = translate(loc, 'members.removeBody', { days: 7 })
      expect(placeholders(DICTS[loc]['members.removeBody'])).toEqual(['days'])
      expect(body).not.toContain('users/')
    }
    expect(translate('en', 'members.removeBody')).toContain('moved to an archive in the owner’s personal folder')
    expect(translate('en', 'members.removeBody')).toContain('Only the owner can read')
  })
  test('chat trash and account deletion guidance show the team chat retention, not a fixed 7 days', () => {
    for (const loc of ['ko', 'en', 'id', 'ja', 'es', 'zh'] as const) {
      for (const key of ['trash.desc', 'members.removeBody', 'chat.deleteBody', 'projects.deleteBodyShared'] as const) {
        // the chat delete confirms name the trash by the Trina list's name for it (a rename there follows)
        const trash = key === 'chat.deleteBody' || key === 'projects.deleteBodyShared'
        expect(placeholders(DICTS[loc][key])).toEqual(trash ? ['days', 'trash'] : ['days'])
        expect(DICTS[loc][key]).not.toMatch(/\d/)
        const p = { days: 3, ...(trash ? { trash: translate(loc, 'sidebar.trash') } : {}) }
        expect(translate(loc, key, p)).toContain('3')
        expect(translate(loc, key, p)).not.toContain('7')
        if (trash) expect(translate(loc, key, p)).toContain(translate(loc, 'sidebar.trash'))
      }
    }
    expect(translate('en', 'trash.desc', { days: 1 })).toContain('for 1 day ')
    expect(translate('en', 'trash.desc', { days: 30 })).toContain('for 30 days ')
    expect(translate('ko', 'members.removeBody', { days: 14 })).toContain('14일 뒤')
    expect(translate('id', 'trash.desc', { days: 14 })).toContain('14 hari')
    expect(translate('en', 'chat.deleteBody', { days: 1 })).toContain('for 1 day ')
    expect(translate('ko', 'chat.deleteBody', { days: 14 })).toContain('14일 동안')
    expect(translate('id', 'chat.deleteBody', { days: 14 })).toContain('selama 14 hari')
  })
  test('file deletion guidance uses the team retention policy and each item’s saved date', () => {
    for (const loc of ['ko', 'en', 'id', 'ja', 'es', 'zh'] as const) {
      expect(translate(loc, 'files.deleteBody')).not.toMatch(/\d/)
      expect(placeholders(translate(loc, 'files.deleteBody'))).toEqual([])
      expect(placeholders(DICTS[loc]['files.purgeAt'])).toEqual(['date'])
      // the trash's one line: the team's retention as a number (QA TC-1040)
      expect(placeholders(DICTS[loc]['files.trashNoteDays'])).toEqual(['days'])
      expect(translate(loc, 'files.trashNoteDays', { days: 18 })).toContain('18')
      expect(placeholders(DICTS[loc]['files.purgeIn'])).toEqual(['when'])
    }
    expect(translate('en', 'files.deleteBody')).toContain('retention period set by your team at the time of deletion')
    expect(translate('en', 'files.trashNoteDays', { days: 1 })).toBe("Items are removed for good 1 day after they're deleted.")
    expect(translate('en', 'files.trashNoteDays', { days: 30 })).toBe("Items are removed for good 30 days after they're deleted.")
    expect(translate('en', 'files.trashCopies', { n: 3 })).toBe('3 copies')
  })
  test('Korean engine guidance uses the translated owner role', () => {
    for (const key of ['engines.betaHint', 'engines.choiceDesc'] as const) {
      expect(ko[key]).toContain(ko['role.owner'])
      expect(ko[key]).not.toMatch(/\bowner\b/i)
    }
  })
  test('every language has exactly the Korean keys', () => {
    const keys = Object.keys(ko).sort()
    for (const [loc, d] of Object.entries(DICTS)) expect({ loc, keys: Object.keys(d).sort() }).toEqual({ loc, keys })
  })
  test('placeholders match and no text is empty', () => {
    for (const [loc, d] of Object.entries(DICTS)) {
      for (const [k, v] of Object.entries(d)) {
        expect({ loc, k, empty: !v.trim() }).toEqual({ loc, k, empty: false })
        expect({ loc, k, p: placeholders(v) }).toEqual({ loc, k, p: placeholders(ko[k as keyof typeof ko]) })
      }
    }
  })
  test('no screen text is hard-coded where a key belongs: product name comes from PRODUCT, not "Saram"', () => {
    const src = path.resolve(import.meta.dir, '../../src')
    const files = fs.readdirSync(src, { recursive: true }).map(String).filter((f) => /\.(tsx?|css)$/.test(f))
    for (const f of files) {
      const text = fs.readFileSync(path.join(src, f), 'utf8')
      expect({ f, saram: /\bSaram\b/.test(text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')) }).toEqual({ f, saram: false })
    }
  })
  test('the product name is never written in a text: {product} / {productFile} fill it from PRODUCT', () => {
    for (const [loc, d] of Object.entries(DICTS)) {
      for (const [k, v] of Object.entries(d)) {
        for (const n of [PRODUCT.displayName, PRODUCT.shortName, PRODUCT.artifactBase]) expect({ loc, k, hardCoded: v.includes(n) }).toEqual({ loc, k, hardCoded: false })
      }
    }
    expect(translate('en', 'browser.desktopOnly')).toBe(`The in-app browser is only available in the ${PRODUCT.displayName} desktop app.`)
    expect(translate('ko', 'apps.winHow')).toContain(`${PRODUCT.artifactBase}-Setup-`)
    expect(format('{product}', { product: 'X' })).toBe('X') // a caller's own value wins
  })
  test('every audit action the server writes has words on the audit screen', () => {
    const server = path.resolve(import.meta.dir, '../../../server/src')
    const actions = new Set<string>()
    for (const f of fs.readdirSync(server, { recursive: true }).map(String).filter((x) => x.endsWith('.ts'))) {
      const text = fs.readFileSync(path.join(server, f), 'utf8')
      for (const m of text.matchAll(/action: '([a-z_]+(?:\.[a-z_]+)+|setup)'/g)) actions.add(m[1]!)
    }
    expect(actions.size).toBeGreaterThan(20)
    for (const a of actions) expect({ a, label: `audit.act.${a}` in ko }).toEqual({ a, label: true })
    // file events (migration 001 CHECK list)
    for (const a of ['create', 'update', 'delete', 'conflict', 'rejected', 'upload', 'restore']) expect(`audit.file.${a}` in ko).toBe(true)
  })
  test('format, fallback and locale choice: own choice, else the team default, else English', () => {
    expect(format('{a} and {b}', { a: 1 })).toBe('1 and {b}')
    expect(translate('en', 'chat.queued', { n: 3 })).toBe('Waiting · estimated position 3')
    expect(pickLocale(null, 'ko')).toBe('ko')
    expect(pickLocale('id', 'ko')).toBe('id')
    expect(pickLocale(null, null)).toBe('en')
    expect(DEFAULT_LOCALE).toBe('en')
    // pickers: English first, each language in its own language
    expect(LOCALES).toEqual([{ id: 'en', label: 'English' }, { id: 'ko', label: '한국어' }, { id: 'id', label: 'Bahasa Indonesia' }, { id: 'ja', label: '日本語' }, { id: 'es', label: 'Español' }, { id: 'zh', label: '简体中文' }])
  })
  test('English counts take the singular or the plural form', () => {
    expect(translate('en', 'steps.summary', { n: 1 })).toBe('1 step')
    expect(translate('en', 'steps.summary', { n: 3 })).toBe('3 steps')
    expect(translate('en', 'files.summary.conflicts', { n: 1 })).toBe('1 saved as a copy')
    expect(translate('en', 'members.days', { n: 1 })).toBe('1 day')
    expect(translate('ko', 'steps.summary', { n: 1 })).toContain('1')
    expect(placeholdersOf('{n, plural, one {# day} other {# days}} {x}')).toEqual(['n', 'x'])
    // "1 steps" style texts: a count right before an English plural noun must use the plural form
    for (const [k, v] of Object.entries(DICTS.en)) expect({ k, bare: /\{n\} \w+s\b/.test(v) }).toEqual({ k, bare: false })
  })
  // App review 2026-11-01: "1 uses · 1 people" on the Skills page. Any count, not only {n}, and "people" too.
  test('every count before a plural noun has its singular form (English, Spanish)', () => {
    expect(translate('en', 'files.shareBody', { n: 1 })).toBe('1 more person will see this file.')
    expect(translate('es', 'files.shareBody', { n: 1 })).toBe('1 persona más podrá ver este archivo.')
    expect(translate('en', 'files.narrowBody', { n: 1 })).toContain('means 1 other person can no longer see it')
    expect(translate('es', 'files.narrowBody', { n: 2 })).toContain('2 personas dejarán de poder verlo')
    expect(translate('en', 'projects.widenBody', { n: 1 })).toBe('1 more person will see this project.')
    expect(translate('es', 'projects.widenBody', { n: 2 })).toBe('2 personas más verán este proyecto.')
    expect(translate('en', 'projects.whoMembers', { n: 1 })).toBe('1 person')
    expect(translate('en', 'projects.loseAccess', { n: 1, names: 'Kim' })).toBe('1 person loses access: Kim')
    expect(translate('en', 'projects.narrowBody', { n: 2 })).toBe('2 people will no longer see this project.')
    expect(translate('en', 'projects.widenFilesOthers', { n: 1, m: 1 })).toBe('1 file (1 put there by other people)')
    expect(translate('en', 'notifications.unread', { count: 1 })).toBe('1 unread notification')
    expect(translate('es', 'notifications.unread', { count: 1 })).toBe('1 notificación sin leer')
    expect(translate('en', 'connected.last', { time: 'today', files: '1', size: '2 KB' })).toBe('Last today · 1 file · 2 KB')
    expect(translate('es', 'picker.selected', { n: '1' })).toBe('Seleccionados: 1')
    expect(translate('en', 'credentials.month', { tokens: '1,204' })).toBe('Tokens this month: 1,204')
    // a bare {count} right before a plural noun: none left (limits that are never 1 and numbers written with
    // separators, which no plural rule reads, are listed; welcome.ai.why and credentials.order are "{product} uses …", a verb, not a count)
    const bare = /\{\w+\} (?:more |other |unread )?(?:people|times|uses|files|items|rows|lines|notifications|questions|tokens|members|chats|skills|personas|veces|usos|archivos|elementos|filas|líneas|notificaciones|preguntas|seleccionados|caracteres)(?![\p{L}])/u
    const notCounts = new Set(['preview.sheetRowsCut', 'ask.skillLines', 'composer.answerTooLong', 'memory.hint', 'memory.tooLong', 'budgets.tokensPerDay', 'budgets.tokensPerMonth', 'budgets.usedTokensToday', 'budgets.usedTokensMonth',
      // a guest's Team AI limit: an amount written compact ("5M"), never a bare 1
      'guest.ai.tokens', 'guest.admin.upTo', 'guest.aiLimitTokens', 'welcome.ai.why', 'credentials.order',
      // a group's name, not a count ("Design skills")
      'skills.groupPlace',
      // a message's text limit, written formatted ("200,000"), never a bare 1
      'composer.pastedAsFile', 'composer.textTooLong'])
    for (const loc of ['en', 'es'] as const) for (const [k, v] of Object.entries(DICTS[loc])) expect({ loc, k, bare: !notCounts.has(k) && bare.test(v) }).toEqual({ loc, k, bare: false })
  })
  test('steps of older answers follow the language on screen', () => {
    expect(localizeStep({ kind: 'tool', tool: 'read', label: 'Read · shared/fruit.md' }, 'ko').label).toBe('파일 읽기 · shared/fruit.md')
    expect(localizeStep({ kind: 'tool', tool: 'remember', label: '기억함: I prefer short answers.' }, 'en').label).toBe('Remembered: I prefer short answers.')
    expect(localizeStep({ kind: 'ask_user', tool: 'ask_user', label: 'Question: Which fruit?', detail: 'Not answered' }, 'ko')).toEqual({ label: '질문: Which fruit?', detail: '답하지 않음' })
    expect(localizeStep({ kind: 'thinking', label: '생각하는 중' }, 'id').label).toBe('Berpikir')
    expect(localizeStep({ kind: 'browser', tool: 'navigate', label: '페이지 열기 · https://a.example' }, 'en').label).toBe('Open page · https://a.example')
    expect(localizeStep({ kind: 'web_search', tool: 'WebSearch', label: 'Cari di web: durian' }, 'en').label).toBe('Web search: durian')
    // a label that is not ours stays as it is
    expect(localizeStep({ kind: 'tool', tool: 'mystery', label: 'Something else' }, 'ko').label).toBe('Something else')
  })
  test('English and Indonesian texts have no Korean left in them', () => {
    for (const loc of ['en', 'id', 'ja', 'es'] as const) {
      for (const [k, v] of Object.entries(DICTS[loc])) expect({ loc, k, korean: HANGUL.test(v) }).toEqual({ loc, k, korean: false })
    }
  })
  test('unlocalized bootstrap pages (index.html and public files) default to English', () => {
    const root = path.resolve(import.meta.dir, '../..')
    for (const f of ['index.html', ...fs.readdirSync(path.join(root, 'public')).filter((x) => /\.(js|html)$/.test(x)).map((x) => `public/${x}`)]) {
      const text = stripComments(fs.readFileSync(path.join(root, f), 'utf8'))
      expect({ f, korean: HANGUL.test(text), lang: /<html lang="(?!en")/.test(text) }).toEqual({ f, korean: false, lang: false })
    }
  })
  test('Korean "(으)로" after a value follows how it is read: v1로, v3으로, 마케팅으로, 서울로; Latin by its last letters', () => {
    expect(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].map(koRo)).toEqual(['으로', '로', '로', '으로', '로', '로', '으로', '로', '로', '로'])
    expect(translate('ko', 'files.restoreTitle', { version: 1 })).toBe('v1로 되돌릴까요?')
    expect(translate('ko', 'files.restored', { version: 3 })).toBe('v3으로 되돌렸어요.')
    expect(translate('ko', 'files.restored', { version: 10 })).toBe('v10으로 되돌렸어요.')
    expect(translate('ko', 'files.moved', { path: 'shared/마케팅' })).toBe('shared/마케팅으로 옮겼어요.')
    expect(translate('ko', 'files.moved', { path: 'shared/서울' })).toBe('shared/서울로 옮겼어요.')
    expect(translate('ko', 'files.moved', { path: 'shared/자료' })).toBe('shared/자료로 옮겼어요.')
    expect(translate('ko', 'files.moved', { path: 'marketing/archive' })).toBe('marketing/archive로 옮겼어요.')
    // other languages have no such marker; a value left unfilled stays as written
    expect(translate('en', 'files.restored', { version: 1 })).toBe('Restored v1.')
    expect(format('{x}(으)로', {}, 'ko')).toBe('{x}(으)로')
  })
  test('Korean particles after a service name read as it is said: Canva를, Notion을, Gmail이; unknown names by their last letters', () => {
    expect(translate('ko', 'connectors.mcp.about', { name: 'Canva' })).toBe('Canva를 연결하면 AI가 내 계정으로 대화에서 사용해요.')
    expect(translate('ko', 'connectors.mcp.about', { name: 'Notion' })).toBe('Notion을 연결하면 AI가 내 계정으로 대화에서 사용해요.')
    expect(translate('ko', 'connectors.mcp.aboutTeam', { name: 'Figma' })).toMatch(/^Figma는 팀이/)
    expect(translate('ko', 'connectors.mcp.aboutTeam', { name: 'Slack' })).toMatch(/^Slack은 팀이/)
    expect(translate('ko', 'notifications.event.integration.templateNamed', { name: 'Gmail' })).toMatch(/^Gmail이 준비됐어요/)
    expect(translate('ko', 'notifications.event.integration.templateNamed', { name: 'Linear' })).toMatch(/^Linear가 준비됐어요/)
    expect(translate('ko', 'connectors.mcp.about', { name: 'Acmewidget' })).toMatch(/^Acmewidget을 연결하면/)
    // a closing quote between the placeholder and the particle: the value decides, the quote stays
    // (texts with a name people type put the particle after a fixed word instead: "'{folder}' 폴더를")
    expect(format("'{folder}'을(를) 볼 수 있음", { folder: '마케팅' }, 'ko')).toBe("'마케팅'을 볼 수 있음")
    expect(format("'{folder}'을(를) 볼 수 있음", { folder: '자료' }, 'ko')).toBe("'자료'를 볼 수 있음")
    expect(format('"{q}"와(과) 맞는 파일', { q: 'Canva' }, 'ko')).toBe('"Canva"와 맞는 파일')
    expect(translate('ko', 'folderAccess.teamViewsAbove', { team: 'Acme', folder: 'Budget Review' })).toBe("Acme의 모든 사용자가 'Budget Review' 폴더를 볼 수 있어요")
    expect(translate('ko', 'projects.trashTitle', { name: 'QA-Budget Review' })).toBe("'QA-Budget Review' 프로젝트를 휴지통으로 옮길까요?")
    // other languages carry no marks; a quote after an unfilled placeholder stays as written
    expect(translate('en', 'connectors.mcp.about', { name: 'Canva' })).toBe('Connect Canva so the AI can use it in your chats with your own account.')
    expect(format("'{x}'을(를)", {}, 'ko')).toBe("'{x}'을(를)")
  })
  test('a name that already ends with an honorific does not get a second one: 대표님, never 대표님님', () => {
    expect(translate('ko', 'home.greeting', { name: '대표님' })).toBe('대표님, 무엇을 도와드릴까요?')
    expect(translate('ko', 'home.greeting', { name: '김민지 씨' })).toBe('김민지 씨, 무엇을 도와드릴까요?')
    expect(translate('ko', 'home.greeting', { name: 'Mia' })).toBe('Mia님, 무엇을 도와드릴까요?')
    expect(translate('ko', 'home.greeting', { name: '김님희' })).toBe('김님희님, 무엇을 도와드릴까요?')
    expect(translate('ja', 'home.greeting', { name: '田中様' })).toBe('田中様、どのようなお手伝いができますか？')
    expect(translate('ja', 'home.greeting', { name: '山田さん' })).toBe('山田さん、どのようなお手伝いができますか？')
    expect(translate('ja', 'home.greeting', { name: '佐藤先生' })).toBe('佐藤先生、どのようなお手伝いができますか？')
    expect(translate('ja', 'home.greeting', { name: 'Mia' })).toBe('Miaさん、どのようなお手伝いができますか？')
    // a name in the middle of a sentence, and a value that is not filled in stays as written
    expect(translate('ko', 'goal.waitingMany', { name: '팀장님', n: 2, skill: "'광고 문구'는" })).toBe("팀장님 외 2명이 들어왔어요. '광고 문구'는 아직 써 보기 전이에요.")
    expect(format('{name}님', {}, 'ko')).toBe('{name}님')
    // with a space before the honorific ("{name} 님"), as in about 18 Korean and 9 Japanese texts
    expect(translate('ko', 'accessView.summaryNone', { name: '대표님' })).toBe('대표님과 그 AI가 볼 수 있는 팀 폴더는 없어요.')
    expect(translate('ko', 'notifications.event.room.dmNamed', { name: '대표님' })).toBe('대표님이 메시지를 보냈어요.')
    expect(translate('ko', 'accessView.summaryNone', { name: '김님희' })).toBe('김님희 님과 그 AI가 볼 수 있는 팀 폴더는 없어요.')
    expect(translate('ko', 'notifications.event.room.dmNamed', { name: '김님희' })).toBe('김님희 님이 메시지를 보냈어요.')
    expect(translate('ko', 'accessView.summaryNone', { name: '이민준' })).toBe('이민준 님과 그 AI가 볼 수 있는 팀 폴더는 없어요.')
    // the particle after it follows the name's last sound: 씨 ends in a vowel
    expect(translate('ko', 'notifications.event.room.dmNamed', { name: '김민지 씨' })).toBe('김민지 씨가 메시지를 보냈어요.')
    expect(translate('ko', 'demo.start', { name: '김민지 씨' })).toBe('김민지 씨로 시작하기')
    expect(translate('ko', 'demo.start', { name: '대표님' })).toBe('대표님으로 시작하기')
    // a file name ends in its extension (".md"), so no particle is glued to it: quotes instead (QA TC-483)
    expect(translate('ko', 'welcome.organize.remove', { name: '3분기_영업_보고서.md' })).toBe("'3분기_영업_보고서.md' 그대로 두기")
    expect(translate('en', 'welcome.organize.remove', { name: 'Q3 report.md' })).toBe('Leave Q3 report.md where it is')
    expect(translate('ja', 'accessView.who.person', { name: '田中様' })).toBe('田中様')
    expect(translate('ja', 'accessView.summaryNone', { name: '山田さん' })).toBe('山田さんとその AI が見られるチームフォルダーはありません。')
    expect(translate('ja', 'accessView.summaryNone', { name: '山田' })).toBe('山田 さんとその AI が見られるチームフォルダーはありません。')
    // English, Spanish and Indonesian add no honorific of their own: the name stays as it is
    expect(translate('en', 'home.greeting', { name: '대표님' })).toBe('How can I help you, 대표님?')
    expect(translate('id', 'home.greeting', { name: 'Bapak Budi' })).toBe('Halo Bapak Budi, ada yang bisa saya bantu?')
    expect(translate('es', 'home.greeting', { name: 'Sra. García' })).toBe('¿En qué puedo ayudarle, Sra. García?')
  })
  test('no Korean screen text outside the Korean dictionary (comments aside)', () => {
    const src = path.resolve(import.meta.dir, '../../src')
    // the one place that must recognise a Korean file name: conflict copies made by a Korean team ("충돌 사본")
    // and the Korean object and topic particles after a skill's name (을 / 를, 은 / 는: grammar, not text;
    // lib/teamGoal.ts objectParticle, topicParticle), and "(으)로" / "(을)를" after a filled-in value (i18n/index.ts koRo,
    // koEul); the honorifics a name may already end with are in shared/src/honorific.ts; the name of the invented company
    // the kept skills' examples are made on, by the example's language, not the screen's (EXAMPLES-PLAN; FLOW-v6 §2.2)
    const allowed: Record<string, RegExp> = {
      [path.join('components', 'skills', 'SkillExampleViewer.tsx')]: /^export const EXAMPLE_COMPANY: Record<Locale, string> = \{ ko: '예시커피', en: 'Example Coffee',/,
      'lib/paths.ts': /충돌 사본\|conflict copy\|salinan konflik/,
      'lib/teamGoal.ts': /^[^\uAC00-\uD7A3]*(?:[을를은는][^\uAC00-\uD7A3]*)+$/,
      'i18n/index.ts': /^[^\uAC00-\uD7A3]*(?:[으로을를][^\uAC00-\uD7A3]*)+$/,
      // 팀 파일's word lists, matched in file and folder names on the person's computer (not screen text)
      // the city names of the usual time zones in Korean (lib/time-zones.ts: Intl has none; a label table like the cloud console's)
      // and the parts of the world that lead a zone's label in Korean when Intl names it in Latin letters (zoneLead AREA)
      'lib/time-zones.ts': /^  ko: \{ (?:'Asia\/Seoul': '서울'|America: '아메리카'),/,
      'lib/teamFiles.ts': /^const (brandFolder|PERSONAL_KO|PERSONAL_WHOLE|KEEP_WORDS) = /,
      // the chatter hint's word list, matched in what the person types (not screen text; docs/decisions/20261211-comments-under-answers.md)
      [path.join('components', 'chat', 'Comments.tsx')]: /^const CHATTER = /,
    }
    const files = fs.readdirSync(src, { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f) && f !== path.join('i18n', 'ko.ts'))
    for (const f of files) {
      const lines = stripComments(fs.readFileSync(path.join(src, f), 'utf8')).split('\n')
      // (a regex literal can throw the comment stripper off: lines that look like comment lines are skipped too)
      const bad = lines.filter((l) => HANGUL.test(l) && !/^\s*(\*|\/\/|\/\*)/.test(l) && !(allowed[f]?.test(l)))
      expect({ f, bad }).toEqual({ f, bad: [] })
    }
  })
})

const HANGUL = /[\u3131-\u318E\uAC00-\uD7A3]/

/** Source without // and /* *\/ comments (strings kept; a "//" inside a string ends nothing here: good enough). */
function stripComments(text: string): string {
  let out = ''
  let mode: 'code' | "'" | '"' | '`' | 'line' | 'block' = 'code'
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    const n = text[i + 1]
    if (mode === 'line') {
      if (c === '\n') { mode = 'code'; out += c }
      continue
    }
    if (mode === 'block') {
      if (c === '*' && n === '/') { mode = 'code'; i++ } else if (c === '\n') out += c
      continue
    }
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
  return out
}

describe('browserLocale (first-run setup starts in the browser language)', () => {
  test('the first of the browser languages we have', () => {
    expect(browserLocale(['ko-KR', 'en-US'])).toBe('ko')
    expect(browserLocale(['ja-JP', 'en-US'])).toBe('ja')
    expect(browserLocale(['es-MX', 'en-US'])).toBe('es')
    expect(browserLocale(['es-ES'])).toBe('es')
    expect(browserLocale(['fr-FR', 'ja'])).toBe('ja')
    expect(browserLocale(['fr-FR', 'id-ID', 'en'])).toBe('id')
    expect(browserLocale(['fr-FR'])).toBeNull()
    expect(browserLocale(undefined)).toBeNull()
  })
})

describe('joinPageLocale (launch walk P8: a join page speaks the language the person reads)', () => {
  test('the invite language when the browser reads it, at any place in its list', () => {
    expect(joinPageLocale('ko', ['en-US', 'ko-KR'])).toBe('ko')
    expect(joinPageLocale('en', ['ko-KR', 'en'])).toBe('en')
  })
  test('else the browser\'s first language we have: a Korean reader of an English team reads Korean', () => {
    expect(joinPageLocale('en', ['ko-KR'])).toBe('ko')
    expect(joinPageLocale('en', ['fr-FR', 'ja-JP'])).toBe('ja')
  })
  test('else the invite language; nothing at all without either', () => {
    expect(joinPageLocale('ko', ['fr-FR'])).toBe('ko')
    expect(joinPageLocale(undefined, ['de-DE'])).toBeNull()
    expect(joinPageLocale(undefined, ['zh-CN'])).toBe('zh')
    expect(joinPageLocale(null, undefined)).toBeNull()
  })
})
