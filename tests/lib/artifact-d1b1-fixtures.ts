// Fixtures of the built-in report (D1) and dashboard (B1) templates (artifacts PR 10): every block kind and every tile
// kind in Korean and in English, on the made-up brand of the S1/S3 fixtures. Used by the golden, overflow and tool tests
// (tests/unit/artifacts-templates-d1b1.test.ts) and the owner's screenshots (tests/demo/artifacts-d1b1-shots.ts). Every
// company, person and number here is made up.
import type { DashboardContent, DocumentContent } from '../../server/src/artifacts/model'

export function d1Doc(lang: 'ko' | 'en' = 'ko'): DocumentContent {
  if (lang === 'en') {
    return {
      meta: { title: 'Q4 2026 sales report and *plan for 2027*', date: '9 December 2026', author: 'Sales planning, Jamie Park', docNo: 'SP-2026-041' },
      blocks: [
        { t: 'heading', level: 1, text: 'Summary' },
        { t: 'para', text: 'Q4 revenue reached 9.0 billion won, *112% of target* and 18% more than a year ago. New customers grew fastest in Seoul, and the renewal rate rose from 82% to 89%.' },
        { t: 'callout', text: 'Two large renewals moved to January. Without them Q1 starts 1.2 billion won behind plan, so the team has moved two account managers onto them.', tone: 'warn' },
        { t: 'heading', level: 2, text: 'Key numbers' },
        { t: 'bullets', items: ['Revenue: 9.0 billion won (+18% year on year)', 'New contracts: 41, 12 more than in Q3', 'Renewal rate: 89% (82% in Q3)', 'Average deal size: +6%'] },
        { t: 'heading', level: 1, text: 'Revenue' },
        { t: 'heading', level: 2, text: 'By month' },
        { t: 'para', text: 'Every month of the second half was above last year. November set a record after the year-end promotion.' },
        { t: 'chart', type: 'bar', title: 'Monthly revenue (100 million won)', labels: ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], series: [{ name: '2025', values: [21, 23, 22, 25, 27, 26] }, { name: '2026', values: [24, 26, 27, 29, 33, 31] }] },
        { t: 'heading', level: 2, text: 'By region' },
        { t: 'table', caption: 'Results by region', columns: ['Region', 'Revenue (100M won)', 'vs target', 'New contracts'], rows: [['Seoul', 42.5, '115%', 18], ['Busan', 18.2, '104%', 7], ['Daegu', 11.8, '96%', 4], ['Gwangju', 9.4, '108%', 5], ['Daejeon', 8.1, '99%', 3]] },
        { t: 'heading', level: 3, text: 'Daegu' },
        { t: 'para', text: 'Daegu missed its target by 4%: two partner resellers changed owners in October. Both have signed again for 2027.' },
        { t: 'pagebreak' },
        { t: 'heading', level: 1, text: 'Customers' },
        { t: 'chart', type: 'line', title: 'Renewal rate by quarter (%)', labels: ['Q1', 'Q2', 'Q3', 'Q4'], series: [{ name: 'Renewal rate', values: [80, 81, 82, 89] }] },
        { t: 'chart', type: 'donut', title: 'Where new customers came from', labels: ['Partner referrals', 'Website', 'Events', 'Outbound'], series: [{ name: 'Customers', values: [14, 11, 9, 7] }] },
        { t: 'heading', level: 1, text: 'Plan for Q1 2027' },
        { t: 'bullets', items: ['Close the two renewals moved to January', 'Cut proposal time from 9 days to 5', 'Open one partner programme in Daegu'] },
        { t: 'callout', text: 'Decision needed: approve two more account managers for Q1 (budget in appendix B).' },
        { t: 'signature', names: ['Author', 'Team lead', 'Director'] },
      ],
    }
  }
  return {
    meta: { title: '2026년 4분기 영업 실적과 *2027년 계획*', date: '2026년 12월 9일', author: '영업기획팀 김하늘', docNo: '영기-2026-041' },
    blocks: [
      { t: 'heading', level: 1, text: '요약' },
      { t: 'para', text: '4분기 매출은 90억 원으로 *목표 대비 112%*를 달성했고, 지난해 같은 분기보다 18% 늘었습니다. 서울 지역의 신규 고객이 가장 많이 늘었고, 재계약률은 82%에서 89%로 올랐습니다.' },
      { t: 'callout', text: '대형 재계약 두 건이 1월로 밀렸습니다. 이대로면 1분기는 계획보다 12억 원 적게 시작하므로, 담당자 두 명을 이 계약에 먼저 배치했습니다.', tone: 'warn' },
      { t: 'heading', level: 2, text: '핵심 숫자' },
      { t: 'bullets', items: ['매출 90억 원, 전년 같은 분기보다 18% 증가', '신규 계약 41건으로 3분기보다 12건 많음', '재계약률 89% (3분기 82%)', '건당 평균 계약 금액 6% 증가'] },
      { t: 'heading', level: 1, text: '매출' },
      { t: 'heading', level: 2, text: '월별 매출' },
      { t: 'para', text: '하반기 모든 달의 매출이 지난해보다 높았습니다. 11월에는 연말 프로모션 뒤 최고치를 기록했습니다.' },
      { t: 'chart', type: 'bar', title: '월별 매출 (단위: 억 원)', labels: ['7월', '8월', '9월', '10월', '11월', '12월'], series: [{ name: '2025년', values: [21, 23, 22, 25, 27, 26] }, { name: '2026년', values: [24, 26, 27, 29, 33, 31] }] },
      { t: 'heading', level: 2, text: '지역별 실적' },
      { t: 'table', caption: '지역별 매출과 목표 달성률', columns: ['지역', '매출(억 원)', '목표 대비', '신규 계약'], rows: [['서울', 42.5, '115%', 18], ['부산', 18.2, '104%', 7], ['대구', 11.8, '96%', 4], ['광주', 9.4, '108%', 5], ['대전', 8.1, '99%', 3]] },
      { t: 'heading', level: 3, text: '대구 지역' },
      { t: 'para', text: '대구는 목표에 4% 못 미쳤습니다. 10월에 협력 대리점 두 곳의 대표가 바뀐 영향이며, 두 곳 모두 2027년 계약을 다시 맺었습니다.' },
      { t: 'pagebreak' },
      { t: 'heading', level: 1, text: '고객' },
      { t: 'chart', type: 'line', title: '분기별 재계약률 (%)', labels: ['1분기', '2분기', '3분기', '4분기'], series: [{ name: '재계약률', values: [80, 81, 82, 89] }] },
      { t: 'chart', type: 'donut', title: '신규 고객 유입 경로', labels: ['파트너 추천', '홈페이지', '행사', '직접 영업'], series: [{ name: '고객 수', values: [14, 11, 9, 7] }] },
      { t: 'heading', level: 1, text: '2027년 1분기 계획' },
      { t: 'bullets', items: ['1월로 밀린 대형 재계약 두 건 마무리', '제안서 발송 기간을 9일에서 5일로 단축', '대구 지역 파트너 프로그램 시작'] },
      { t: 'callout', text: '결정 필요: 1분기 영업 담당자 2명 충원 승인 (예산은 부록 B 참고)' },
      { t: 'signature', names: ['담당', '팀장', '본부장'] },
    ],
  }
}

export function b1Board(lang: 'ko' | 'en' = 'ko'): DashboardContent {
  if (lang === 'en') {
    return {
      filters: ['November 2026', 'All regions', 'Excl. VAT'],
      tiles: [
        { layout: 'kpi', w: 1, slots: { stat: { value: 33.4, unit: '00M won', label: 'Revenue', delta: '+12.4%' }, note: 'vs October' } },
        { layout: 'kpi', w: 1, slots: { stat: { value: 41, label: 'New contracts', delta: '+12' }, note: 'vs Q3' } },
        { layout: 'kpi', w: 1, slots: { stat: { value: '89%', label: 'Renewal rate', delta: '+7.0%p' } } },
        { layout: 'kpi', w: 1, slots: { stat: { value: 9, unit: 'days', label: 'Time to proposal', delta: '-2 days' }, note: 'target 5 days' } },
        { layout: 'trend', w: 2, slots: { title: 'Monthly revenue (100M won)', chart: { type: 'line', labels: ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov'], series: [{ name: '2026', values: [22, 24, 26, 27, 29.7, 33.4] }] } } },
        { layout: 'breakdown', w: 1, slots: { title: 'Revenue by region', chart: { type: 'bar', labels: ['Seoul', 'Busan', 'Daegu', 'Gwangju', 'Daejeon'], series: [{ name: 'Revenue', values: [14.2, 6.1, 4.9, 4.4, 3.8] }] } } },
        { layout: 'table', w: 1, slots: { title: 'Top 5 products', table: { columns: ['Product', 'Revenue', 'Share'], rows: [['Premium', 9.8, '29%'], ['Standard', 8.1, '24%'], ['Starter', 6.4, '19%'], ['Add-ons', 5.2, '16%'], ['Training', 3.9, '12%']] } } },
      ],
    }
  }
  return {
    filters: ['2026년 11월', '전 지역', '부가세 제외'],
    tiles: [
      { layout: 'kpi', w: 1, slots: { stat: { value: 33.4, unit: '억 원', label: '이번 달 매출', delta: '+12.4%' }, note: '10월 대비' } },
      { layout: 'kpi', w: 1, slots: { stat: { value: 41, unit: '건', label: '신규 계약', delta: '+12건' }, note: '3분기 대비' } },
      { layout: 'kpi', w: 1, slots: { stat: { value: '89%', label: '재계약률', delta: '+7.0%p' } } },
      { layout: 'kpi', w: 1, slots: { stat: { value: 9, unit: '일', label: '제안서 발송 기간', delta: '-2일' }, note: '목표 5일' } },
      { layout: 'trend', w: 2, slots: { title: '월별 매출 추이 (억 원)', chart: { type: 'line', labels: ['6월', '7월', '8월', '9월', '10월', '11월'], series: [{ name: '2026년', values: [22, 24, 26, 27, 29.7, 33.4] }] } } },
      { layout: 'breakdown', w: 1, slots: { title: '지역별 매출', chart: { type: 'bar', labels: ['서울', '부산', '대구', '광주', '대전'], series: [{ name: '매출', values: [14.2, 6.1, 4.9, 4.4, 3.8] }] } } },
      { layout: 'table', w: 1, slots: { title: '상품별 매출 상위 5', table: { columns: ['상품', '매출', '비중'], rows: [['프리미엄', 9.8, '29%'], ['스탠다드', 8.1, '24%'], ['스타터', 6.4, '19%'], ['부가 서비스', 5.2, '16%'], ['교육', 3.9, '12%']] } } },
    ],
  }
}
