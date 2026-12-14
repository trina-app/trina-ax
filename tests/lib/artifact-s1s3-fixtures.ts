// Fixtures of the built-in slide templates S1 (보고·발표) and S3 (주간 보고) (artifacts PR 4): every layout in Korean
// and in English, chart kinds, a sample brand (a made-up company) and its logo. Used by the golden and overflow tests
// (tests/unit/artifacts-templates-s1s3.test.ts) and the owner's screenshots. Every company and person here is made up.
import { brandTokens, type BrandKitFields } from '@mycel/shared/brand-tokens'
import { encodePng } from '../../server/src/artifacts/engine/png'
import type { BrandTokens } from '../../server/src/artifacts/engine/template'
import type { SlidesContent } from '../../server/src/artifacts/model'
import { engineTokens } from '../../server/src/artifacts/templates/theme'

export const LOGO_PATH = 'shared/브랜드/logo.png'
export const LOGO_SIZE = { width: 240, height: 72 }

/** The made-up logo: a rounded square with a gap, and three bars of a wordmark, in one colour on clear. */
export function logoPng(): Uint8Array {
  const { width: w, height: h } = LOGO_SIZE
  const data = new Uint8Array(w * h * 4)
  const ink: [number, number, number, number] = [30, 41, 99, 255]
  const set = (x: number, y: number) => data.set(ink, (y * w + x) * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // the mark: a 64 px rounded square with a diagonal gap
    const inSq = x >= 4 && x < 68 && y >= 4 && y < 68
    const r = 14, cx = Math.min(Math.max(x, 4 + r), 67 - r), cy = Math.min(Math.max(y, 4 + r), 67 - r)
    const round = (x - cx) ** 2 + (y - cy) ** 2 <= r * r
    const gap = Math.abs((x - 4) - (y - 4)) < 6 && x > 20 && x < 56
    if (inSq && round && !gap) set(x, y)
    // the wordmark: three bars
    if ((y >= 16 && y < 30 && x >= 84 && x < 232) || (y >= 40 && y < 54 && x >= 84 && x < 190)) set(x, y)
  }
  return encodePng({ width: w, height: h, data })
}

export const BRAND_FIELDS: BrandKitFields = {
  name: '한빛솔루션', logo: 'upload', primary: '#3b5bdb', secondary: '#12b886', font: 'pretendard',
  footer: '한빛솔루션 · 사내 자료', pageNumbers: true, confidential: true, theme: 'auto',
}
/** The engine's tokens of a kit (with the made-up logo). */
export function tokensOf(fields: Partial<BrandKitFields> = {}, logo = true): BrandTokens {
  const f = { ...BRAND_FIELDS, ...fields }
  return engineTokens(brandTokens(f), logo ? { src: LOGO_PATH, info: LOGO_SIZE } : null, f.primary, f.secondary)
}

export function s1Deck(lang: 'ko' | 'en' = 'ko'): SlidesContent {
  if (lang === 'en') {
    return { slides: [
      { layout: 'cover', slots: { eyebrow: 'Q4 2026 · Sales', title: 'Q4 results and *next year\'s plan*', subtitle: 'New customers up, renewals better: what worked and what comes next', meta: '9 December 2026 · Sales planning, Jamie Park' } },
      { layout: 'agenda', slots: { title: 'Agenda', items: ['Q4 at a glance', 'Revenue by region', 'Customer retention', 'Plan for Q1 2027'] } },
      { layout: 'section', slots: { title: 'Q4 at a glance', subtitle: 'Revenue, new contracts and renewals on one page' } },
      { layout: 'bullets', slots: { title: 'What we *achieved*', lead: 'We reached 112% of target, and new customers grew fastest in Seoul.', points: ['Revenue of 9.0 billion won, up 18% on last year', '41 new contracts, 12 more than in Q3', 'Renewal rate rose from 82% to 89%', 'Average deal size grew by 6%'] } },
      { layout: 'two-column', slots: { title: 'What went well, what did not', leftTitle: 'Went well', left: ['Partner referrals brought a third of new customers', 'The new onboarding call cut churn in month one', 'Seoul and Busan both beat their targets'], rightTitle: 'To improve', right: ['Daegu missed its target by 4%', 'Proposals took 9 days on average to send', 'Two large renewals slipped into January'] } },
      { layout: 'chart', slots: { title: 'Monthly revenue', chart: { type: 'bar', labels: ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], series: [{ name: '2025', values: [21, 23, 22, 25, 27, 26] }, { name: '2026', values: [24, 26, 27, 29, 33, 31] }] }, takeaway: 'Second-half revenue was *18% above* last year, with a record in November.', source: 'Internal sales system, in 100 million won' } },
      { layout: 'table', slots: { title: 'Results by region', table: { columns: ['Region', 'Revenue (100M won)', 'vs target', 'New contracts'], rows: [['Seoul', 42.5, '115%', 18], ['Busan', 18.2, '104%', 7], ['Daegu', 11.8, '96%', 4], ['Gwangju', 9.4, '108%', 5], ['Daejeon', 8.1, '99%', 3]] }, note: 'Revenue excludes VAT.' } },
      { layout: 'closing', slots: { title: 'Thank you', subtitle: 'Questions and ideas are always welcome', contact: 'sales@example.com' } },
    ] }
  }
  return { slides: [
    { layout: 'cover', slots: { eyebrow: '2026년 4분기 · 영업본부', title: '4분기 영업 실적과 *내년 계획*', subtitle: '신규 고객 확대와 재계약률 개선 결과를 정리했습니다', meta: '2026.12.09 · 영업기획팀 김하늘' } },
    { layout: 'agenda', slots: { title: '목차', items: ['4분기 실적 요약', '지역별 매출', '고객 유지율', '2027년 1분기 계획'] } },
    { layout: 'section', slots: { title: '4분기 실적 요약', subtitle: '매출, 신규 계약, 재계약률을 한눈에 봅니다' } },
    { layout: 'bullets', slots: { title: '이번 분기 *핵심 성과*', lead: '목표 대비 112%를 달성했고, 서울에서 신규 고객이 가장 많이 늘었습니다.', points: ['매출 90억 원, 전년 같은 분기보다 18% 증가', '신규 계약 41건으로 3분기보다 12건 많음', '재계약률 82%에서 89%로 상승', '건당 평균 계약 금액 6% 증가'] } },
    { layout: 'two-column', slots: { title: '잘된 점과 아쉬운 점', leftTitle: '잘된 점', left: ['파트너 추천으로 신규 고객의 3분의 1 확보', '도입 첫 달 안내 통화로 초기 이탈 감소', '서울과 부산 모두 목표 초과 달성'], rightTitle: '아쉬운 점', right: ['대구 지역은 목표에 4% 못 미침', '제안서 발송까지 평균 9일 걸림', '대형 재계약 두 건이 1월로 밀림'] } },
    { layout: 'chart', slots: { title: '월별 매출 추이', chart: { type: 'bar', labels: ['7월', '8월', '9월', '10월', '11월', '12월'], series: [{ name: '2025년', values: [21, 23, 22, 25, 27, 26] }, { name: '2026년', values: [24, 26, 27, 29, 33, 31] }] }, takeaway: '하반기 매출이 *전년보다 18%* 늘었고, 11월에 최고치를 기록했습니다.', source: '사내 영업 관리 시스템, 단위: 억 원' } },
    { layout: 'table', slots: { title: '지역별 실적', table: { columns: ['지역', '매출(억 원)', '목표 대비', '신규 계약'], rows: [['서울', 42.5, '115%', 18], ['부산', 18.2, '104%', 7], ['대구', 11.8, '96%', 4], ['광주', 9.4, '108%', 5], ['대전', 8.1, '99%', 3]] }, note: '매출은 부가세를 뺀 금액입니다.' } },
    { layout: 'closing', slots: { title: '감사합니다', subtitle: '질문이나 의견은 언제든 알려 주세요', contact: 'sales@example.com' } },
  ] }
}

/** S1 with one chart slide of each kind (bar is in s1Deck). */
export function s1Charts(): SlidesContent {
  return { slides: [
    { layout: 'cover', slots: { title: '차트 모음' } },
    { layout: 'chart', slots: { title: '신규 고객 수 추이', chart: { type: 'line', labels: ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월'], series: [{ name: '온라인', values: [12, 15, 14, 19, 23, 22, 27, 31] }, { name: '파트너', values: [8, 9, 11, 10, 12, 15, 14, 18] }] }, takeaway: '온라인 유입이 *8개월 만에 2.6배*가 됐습니다.' } },
    { layout: 'chart', slots: { title: '매출 구성', chart: { type: 'donut', labels: ['구독', '설치 서비스', '교육', '기타'], series: [{ name: '매출', values: [54, 23, 15, 8] }] }, takeaway: '구독 매출이 *절반을 넘었습니다*. 반복 매출 비중을 계속 높입니다.', source: '사내 회계 자료, 단위: 억 원' } },
    { layout: 'chart', slots: { title: '분기별 제품군 매출', chart: { type: 'stacked', labels: ['1분기', '2분기', '3분기', '4분기'], series: [{ name: '기본형', values: [30, 32, 35, 38] }, { name: '고급형', values: [12, 15, 19, 24] }, { name: '기업형', values: [5, 7, 8, 11] }] }, takeaway: '고급형과 기업형이 *성장을 이끌었습니다*.' } },
    { layout: 'closing', slots: { title: '끝' } },
  ] }
}

export function s3Deck(lang: 'ko' | 'en' = 'ko'): SlidesContent {
  if (lang === 'en') {
    return { slides: [
      { layout: 'cover', slots: { week: 'Week 2 of December 2026', title: 'Mobile app *redesign*', meta: 'Product team · by Dana Lee', overall: 'at-risk' } },
      { layout: 'update', slots: { title: 'This week', done: ['Home screen design approved', 'Login moved to the new API', 'Beta testers recruited (40 people)'], next: ['Payment screen build', 'Push notification test', 'Store listing draft'], risks: ['Payment provider review may take two weeks', 'One iOS developer is away next week'] } },
      { layout: 'status', slots: { title: 'Status by workstream', table: { columns: ['Workstream', 'Owner', 'Status', 'Note'], rows: [['Design', 'Mina', 'done', 'All screens approved'], ['Login and accounts', 'Joon', 'on-track', 'API switch finished'], ['Payments', 'Sora', 'at-risk', 'Waiting for provider review'], ['Notifications', 'Hyun', 'on-track', 'Test on Thursday'], ['Store release', 'Dana', 'late', 'Screenshots not ready']] }, note: 'Status as of Friday, 12 December.' } },
      { layout: 'timeline', slots: { title: 'Milestones', milestones: { columns: ['Date', 'Milestone', 'Status'], rows: [['11/18', 'Requirements signed off', 'done'], ['11/29', 'Design approved', 'done'], ['12/13', 'Beta release', 'at-risk'], ['12/27', 'Store launch', 'on-track']] } } },
      { layout: 'closing', slots: { title: 'See you next week', subtitle: 'Send questions to the product channel', contact: 'product@example.com' } },
    ] }
  }
  return { slides: [
    { layout: 'cover', slots: { week: '2026년 12월 2주차', title: '모바일 앱 *리뉴얼* 프로젝트', meta: '프로덕트팀 · 작성 이도윤', overall: 'at-risk' } },
    { layout: 'update', slots: { title: '이번 주 진행 상황', done: ['홈 화면 디자인 승인', '로그인을 새 API로 전환', '베타 테스터 40명 모집'], next: ['결제 화면 개발', '푸시 알림 테스트', '스토어 소개 문구 초안'], risks: ['결제사 심사가 2주 걸릴 수 있음', 'iOS 개발자 1명 다음 주 휴가'] } },
    { layout: 'status', slots: { title: '과제별 상태', table: { columns: ['과제', '담당', '상태', '메모'], rows: [['디자인', '김민아', '완료', '전 화면 승인'], ['로그인·계정', '박준', '정상', 'API 전환 끝'], ['결제', '최소라', '주의', '결제사 심사 대기'], ['알림', '정현', '정상', '목요일 테스트'], ['스토어 출시', '이도윤', '지연', '스크린샷 준비 안 됨']] }, note: '12월 12일 금요일 기준입니다.' } },
    { layout: 'timeline', slots: { title: '주요 일정', milestones: { columns: ['날짜', '마일스톤', '상태'], rows: [['11/18', '요구사항 확정', 'done'], ['11/29', '디자인 시안 승인', 'done'], ['12/13', '베타 출시', 'at-risk'], ['12/27', '정식 출시', 'on-track']] } } },
    { layout: 'closing', slots: { title: '다음 주에 뵙겠습니다', subtitle: '궁금한 점은 프로덕트 채널에 남겨 주세요', contact: 'product@example.com' } },
  ] }
}
