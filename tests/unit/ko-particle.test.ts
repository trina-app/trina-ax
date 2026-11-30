// Korean particles after a filled-in value (shared/src/ko-particle.ts): the form follows how the value ends when read
// aloud, a Latin service name as Korean speakers say it; an unknown name keeps the written-out form (QA tracking TC-3042).
import { describe, expect, test } from 'bun:test'
import { KO_PARTICLE_MARKS, koEnding, koParticle, koResolveMarks } from '../../shared/src/ko-particle'
import { PRODUCT } from '../../shared/src/product'
import { DICTS, translate, type MessageKey } from '../../web/src/i18n'
import { SERVICE_CATALOG } from '../../shared/src/service-catalog'

const obj = (name: string) => name + koParticle(name, '을(를)')

describe('koParticle after service names', () => {
  test('the object particle fits the name: Canva를, Notion을, Gmail을, Figma를, Slack을, Linear를 …', () => {
    const cases: [string, string][] = [
      ['Canva', 'Canva를'], ['Notion', 'Notion을'], ['Gmail', 'Gmail을'], ['Figma', 'Figma를'], ['Slack', 'Slack을'],
      ['Linear', 'Linear를'], ['GitHub', 'GitHub을'], ['GitLab', 'GitLab을'], ['Google Drive', 'Google Drive를'],
      ['Google Calendar', 'Google Calendar를'], ['Google Sheets', 'Google Sheets를'], ['Google Docs', 'Google Docs를'],
      ['Google', 'Google을'], ['Jira', 'Jira를'], ['Confluence', 'Confluence를'], ['Atlassian', 'Atlassian을'],
      ['Stripe', 'Stripe를'], ['Supabase', 'Supabase를'], ['Vercel', 'Vercel을'], ['Airtable', 'Airtable을'],
      ['PayPal', 'PayPal을'], ['Zoom', 'Zoom을'], ['Dropbox', 'Dropbox를'], ['Discord', 'Discord를'], ['Microsoft Teams', 'Microsoft Teams를'],
      ['Outlook', 'Outlook을'], ['Excel', 'Excel을'], ['HubSpot', 'HubSpot을'], ['ClickUp', 'ClickUp을'], ['Intercom', 'Intercom을'],
      ['Sentry', 'Sentry를'], ['Webflow', 'Webflow를'], ['Wix', 'Wix를'], ['WordPress', 'WordPress를'], ['WordPress.com', 'WordPress.com을'],
      ['NAVER WORKS', 'NAVER WORKS를'], ['KakaoTalk', 'KakaoTalk을'], ['Mermaid Chart', 'Mermaid Chart를'], ['Claude', 'Claude를'],
      ['Codex', 'Codex를'], ['ChatGPT', 'ChatGPT를'], ['Hancom', 'Hancom을'], ['Monday', 'Monday를'], ['Neon', 'Neon을'],
    ]
    for (const [name, want] of cases) expect(obj(name)).toBe(want)
  })

  test('every particle mark takes its form: 이/가, 은/는, 와/과, (으)로 with 로 after ㄹ', () => {
    expect(koParticle('Canva', '이(가)')).toBe('가')
    expect(koParticle('Notion', '이(가)')).toBe('이')
    expect(koParticle('Gmail', '이(가)')).toBe('이')
    expect(koParticle('Figma', '은(는)')).toBe('는')
    expect(koParticle('Slack', '은(는)')).toBe('은')
    expect(koParticle('Canva', '와(과)')).toBe('와')
    expect(koParticle('Notion', '와(과)')).toBe('과')
    expect(koParticle('Canva', '(으)로')).toBe('로')
    expect(koParticle('Gmail', '(으)로')).toBe('로') // 지메일로: ㄹ takes 로
    expect(koParticle('Notion', '(으)로')).toBe('으로')
    expect(koParticle('Canva', '(을)를')).toBe('를')
    expect(KO_PARTICLE_MARKS.length).toBe(7)
  })

  test('Hangul and numbers as before; abbreviations in capitals letter by letter', () => {
    expect(['노션', '캔바', '서울', '마케팅'].map(koEnding)).toEqual(['consonant', 'vowel', 'rieul', 'consonant'])
    expect(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].map(koEnding)).toEqual(['consonant', 'rieul', 'vowel', 'consonant', 'vowel', 'vowel', 'consonant', 'rieul', 'rieul', 'vowel'])
    expect(obj('v1.2.3')).toBe('v1.2.3을')
    expect(obj('Windows 11')).toBe('Windows 11을')
    expect(obj('Microsoft 365')).toBe('Microsoft 365를')
    expect(obj('MCP')).toBe('MCP를')
    expect(obj('HWP')).toBe('HWP를')
    expect(obj('SQL')).toBe('SQL을')
    expect(obj('CRM')).toBe('CRM을')
    expect(koParticle('AI', '이(가)')).toBe('가')
    expect(['PDF', 'API', 'URL', 'AWS', 'IBM'].map(obj)).toEqual(['PDF를', 'API를', 'URL을', 'AWS를', 'IBM을'])
  })

  test('a capital word with a vowel letter that is not a known abbreviation is a word, read by its last letter', () => {
    expect(['WEB', 'APP', 'HOME', 'FILE', 'MAC', 'ACME', 'TEAM'].map(obj)).toEqual(['WEB을', 'APP을', 'HOME를', 'FILE를', 'MAC을', 'ACME를', 'TEAM을'])
  })

  test('the product name: Trina AX reads by AX (에이엑스): 가, 를, 는, 로', () => {
    expect(koParticle('Trina AX', '이(가)')).toBe('가')
    expect(koParticle('Trina AX', '을(를)')).toBe('를')
    expect(koParticle('Trina AX', '은(는)')).toBe('는')
    expect(koParticle('Trina AX', '(으)로')).toBe('로')
  })

  test('a closing quote or bracket after the value is not read', () => {
    expect(obj("'Canva'")).toBe("'Canva'를")
    expect(obj('Notion (팀)')).toBe('Notion (팀)을')
    expect(obj('「Slack」')).toBe('「Slack」을')
  })

  test('an unknown Latin name is read by its last letters: -l ㄹ, -m -n -ng -ck consonant, anything else a vowel', () => {
    expect(['Acmewidget', 'quote maker', 'Zqxv', 'marketing/archive', 'Quarterly'].map(obj)).toEqual(['Acmewidget을', 'quote maker를', 'Zqxv를', 'marketing/archive를', 'Quarterly를'])
    expect(['Gizmo', 'Foobar', 'Zorin', 'Spring', 'Wireless', 'Blueprint', 'Roadblock', 'Tool', 'Phantom', 'acme-corp.trina.app', 'Webshop', 'Disk'].map((n) => koParticle(n, '(으)로'))).toEqual(['로', '로', '으로', '으로', '로', '로', '으로', '로', '으로', '으로', '으로', '로'])
  })

  test('a sign or an empty value keeps the written-out form', () => {
    for (const name of ['', '…', 'https://example.com/']) {
      expect(koParticle(name, '을(를)')).toBe('을(를)')
      expect(koParticle(name, '(으)로')).toBe('(으)로')
    }
    // a word that is not a particle mark comes back as it is
    expect(koParticle('Canva', '에서')).toBe('에서')
  })

  test('every listed service whose Korean name is known reads by that name', () => {
    const HANGUL_END = (s: string) => koEnding(s)
    for (const s of SERVICE_CATALOG) {
      const ko = ('aliases' in s ? s.aliases : []).find((a: string) => /^[가-힣]+$/.test(a) && a.length > 1)
      // Monday's Korean alias is the site's name (먼데이닷컴), WordPress.com's the product's (워드프레스); GitHub's is the
      // written-out 깃허브 people search by, while the name is read 깃헙 (GitHub을, the list above); Microsoft 365's are
      // its products' names (아웃룩, 원드라이브), while the name ends in 오 (Microsoft 365를)
      if (!ko || s.id === 'monday' || s.id === 'wordpress' || s.id === 'github' || s.id === 'microsoft365') continue
      expect({ name: s.name, end: koEnding(s.name) }).toEqual({ name: s.name, end: HANGUL_END(ko) })
    }
  })
})

// QA b3s TC-b3s-17: "주간 실적.xlsx을(를)", "버전 2을"
describe('koParticle after file names and numbers', () => {
  test('a file name by its extension as read', () => {
    expect(koParticle('주간 실적.xlsx', '\uc744(\ub97c)')).toBe('\ub97c')
    expect(koParticle('보고서.pdf', '\uc774(\uac00)')).toBe('\uac00')
    expect(koParticle('page.html', '(\uc73c)\ub85c')).toBe('\ub85c')
    expect(koParticle('data.json', '\uc744(\ub97c)')).toBe('\uc744')
    expect(koParticle('a.docx', '\uc744(\ub97c)')).toBe('\ub97c')
    expect(koParticle('example.com', '\uc744(\ub97c)')).toBe('\uc744')
    expect(koParticle('2', '\uc744(\ub97c)')).toBe('\ub97c')
    expect(koParticle('3', '(\uc73c)\ub85c')).toBe('\uc73c\ub85c')
  })
})

// QA TC-9508: the Korean Home welcome card read "<app>이(가) … 이 컴퓨터에서에서 나만 봐요".
describe('Korean texts filled with the product name and the place label', () => {
  const PRODUCTS = [PRODUCT.displayName, 'Mycel']
  test('the product name (read 에이엑스) takes 가, 를, 로; Mycel (마이셀) takes 이, 을, 로', () => {
    expect(koParticle(PRODUCT.displayName, '이(가)')).toBe('가')
    expect(koParticle(PRODUCT.displayName, '을(를)')).toBe('를')
    expect(koParticle(PRODUCT.displayName, '(으)로')).toBe('로')
    expect(koParticle('Mycel', '이(가)')).toBe('이')
    expect(koParticle('Mycel', '을(를)')).toBe('을')
    expect(koParticle('Mycel', '(으)로')).toBe('로')
  })
  test('no Korean text keeps a written-out particle or doubles 에서 once the product and place are filled in', () => {
    const bad: string[] = []
    for (const product of PRODUCTS) {
      for (const k of Object.keys(DICTS.ko) as MessageKey[]) {
        const raw = DICTS.ko[k]
        if (!/\{(app|product|place|placeName)\}/.test(raw)) continue
        const params: Record<string, string> = {}
        for (const [, name] of raw.matchAll(/\{(\w+)\}/g)) params[name!] = name === 'place' || name === 'placeName' ? translate('ko', 'files.findWork.myPlace') : name === 'app' || name === 'product' ? product : '1'
        const out = translate('ko', k, params)
        if (/\(\uac00\)|\(\ub97c\)|\(\uc73c\)\ub85c|\(\uc740\)|\(\uacfc\)|\uc5d0\uc11c\uc5d0\uc11c|\uc5d0\uc11c\uc5d0 /.test(out)) bad.push(`${k}: ${out}`)
      }
    }
    expect(bad).toEqual([])
  })
  test('the welcome card step reads right', () => {
    const out = translate('ko', 'memberWelcome.filesHint', { app: PRODUCT.displayName, place: translate('ko', 'files.findWork.myPlace') })
    expect(out).not.toMatch(/\(가\)|에서에서/)
    expect(out).toContain(`${PRODUCT.displayName}가 `)
  })
})

describe('koResolveMarks: a text that is already filled in', () => {
  test('each mark takes the form of the word before it; the last word of a name decides', () => {
    expect(koResolveMarks('Trina AX이(가) 업무 파일로 보이는 것을 골라요')).toBe('Trina AX가 업무 파일로 보이는 것을 골라요')
    expect(koResolveMarks('v3(으)로 되돌렸어요. v1(으)로도요.')).toBe('v3으로 되돌렸어요. v1로도요.')
    expect(koResolveMarks("AI 연결 '개인 키'을(를) 다시 연결해 주세요")).toBe("AI 연결 '개인 키'를 다시 연결해 주세요")
    expect(koResolveMarks('Notion은(는) 팀 앱이에요, Canva은(는) 아니에요')).toBe('Notion은 팀 앱이에요, Canva는 아니에요')
    expect(koResolveMarks('이 문장에는 표시가 없어요 (괄호)')).toBe('이 문장에는 표시가 없어요 (괄호)')
  })
})
