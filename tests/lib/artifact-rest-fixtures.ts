// Fixtures of the rest of the built-in templates (artifacts PR 12): S2 KPI·데이터, D2 제안서, D3 회의록, D4 SOP and B2
// 프로젝트 트래커, every layout, block and tile in Korean and in English, on the made-up brand of the S1/S3 fixtures. Used
// by the golden, overflow, hostile-text and tool tests (tests/unit/artifacts-templates-rest.test.ts) and the owner's
// screenshots (tests/demo/artifacts-rest-shots.ts). Every company, person and number here is made up.
import type { DashboardContent, DocumentContent, SlidesContent } from '../../server/src/artifacts/model'

export function s2Deck(lang: 'ko' | 'en' = 'ko'): SlidesContent {
  if (lang === 'en') {
    return { slides: [
      { layout: 'cover', slots: { eyebrow: 'November 2026 KPIs', title: 'Sales grew *12%* on renewals', subtitle: 'Monthly numbers for the leadership meeting', meta: 'Sales planning · 9 December 2026' } },
      { layout: 'big-number', slots: { title: 'Revenue this month', stat: { value: 33.4, unit: '00M won', label: 'November revenue', delta: '+12.4%' }, context: 'The best month of the year. Renewals brought *two thirds* of the growth; new customers the rest.', source: 'Sales system, 1 December 2026' } },
      { layout: 'chart', slots: { title: 'Revenue by month', takeaway: 'Every month since July is above last year, and *November set a record* after the promotion.', chart: { type: 'bar', labels: ['Jul', 'Aug', 'Sep', 'Oct', 'Nov'], series: [{ name: '2025', values: [21, 23, 22, 25, 27] }, { name: '2026', values: [24, 26, 27, 29.7, 33.4] }] }, source: 'Sales system' } },
      { layout: 'table', slots: { title: 'Results by region', table: { columns: ['Region', 'Revenue', 'vs target', 'New contracts'], rows: [['Seoul', 14.2, '115%', 18], ['Busan', 6.1, '104%', 7], ['Daegu', 4.9, '96%', 4], ['Gwangju', 4.4, '108%', 5]] }, note: 'Revenue in 100 million won' } },
      { layout: 'comparison', slots: { title: 'Time to send a proposal', left: { value: 9, unit: 'days', label: 'Before (Q3)' }, right: { value: 5, unit: 'days', label: 'Now (November)', delta: '-4 days' }, leftNote: 'Drafted by hand from old proposals', rightNote: 'Built from templates with shared prices', takeaway: 'Faster proposals won *six more deals* this month.' } },
      { layout: 'closing', slots: { title: 'Thank you', subtitle: 'Questions and next steps', contact: 'sales-planning@hanbit.example' } },
    ] }
  }
  return { slides: [
    { layout: 'cover', slots: { eyebrow: '2026년 11월 KPI', title: '재계약이 이끈 *12% 성장*', subtitle: '경영 회의용 월간 핵심 지표', meta: '영업기획팀 · 2026년 12월 9일' } },
    { layout: 'big-number', slots: { title: '이번 달 매출', stat: { value: 33.4, unit: '억 원', label: '11월 매출', delta: '+12.4%' }, context: '올해 가장 높은 달입니다. 늘어난 매출의 *3분의 2*는 재계약에서, 나머지는 신규 고객에서 나왔습니다.', source: '영업 시스템, 2026년 12월 1일 기준' } },
    { layout: 'chart', slots: { title: '월별 매출 추이', takeaway: '7월부터 모든 달이 지난해보다 높고, *11월은 프로모션 뒤 최고치*를 기록했습니다.', chart: { type: 'bar', labels: ['7월', '8월', '9월', '10월', '11월'], series: [{ name: '2025년', values: [21, 23, 22, 25, 27] }, { name: '2026년', values: [24, 26, 27, 29.7, 33.4] }] }, source: '영업 시스템' } },
    { layout: 'table', slots: { title: '지역별 실적', table: { columns: ['지역', '매출', '목표 대비', '신규 계약'], rows: [['서울', 14.2, '115%', 18], ['부산', 6.1, '104%', 7], ['대구', 4.9, '96%', 4], ['광주', 4.4, '108%', 5]] }, note: '매출 단위: 억 원' } },
    { layout: 'comparison', slots: { title: '제안서 발송 기간', left: { value: 9, unit: '일', label: '이전 (3분기)' }, right: { value: 5, unit: '일', label: '현재 (11월)', delta: '-4일' }, leftNote: '지난 제안서를 손으로 고쳐 작성', rightNote: '공용 단가표와 템플릿으로 작성', takeaway: '빨라진 제안 덕분에 이번 달 *계약 6건*을 더 따냈습니다.' } },
    { layout: 'closing', slots: { title: '감사합니다', subtitle: '질문과 다음 단계', contact: 'sales-planning@hanbit.example' } },
  ] }
}

export function d2Doc(lang: 'ko' | 'en' = 'ko'): DocumentContent {
  if (lang === 'en') {
    return {
      meta: { title: 'Website renewal for *Daon Logistics*', date: '10 December 2026', author: 'Hanbit Solutions, Jamie Park', docNo: 'HB-P-2026-118' },
      blocks: [
        { t: 'heading', level: 1, text: 'Summary' },
        { t: 'para', text: 'We propose to rebuild the Daon Logistics website in *12 weeks*, with a shipment tracking page customers can use on their phones.' },
        { t: 'facts', rows: [{ label: 'Client', value: 'Daon Logistics, marketing team' }, { label: 'Period', value: '5 January – 27 March 2027 (12 weeks)' }, { label: 'Contact', value: 'Jamie Park, jamie@hanbit.example' }] },
        { t: 'heading', level: 1, text: 'Scope' },
        { t: 'bullets', items: ['A new design for 24 pages, desktop and phone', 'Shipment tracking linked to the existing system', 'A content system the marketing team edits themselves', 'Training and one month of support after launch'] },
        { t: 'heading', level: 1, text: 'Schedule' },
        { t: 'timeline', caption: 'Milestones', items: [{ when: 'Weeks 1–2', what: 'Interviews and site map' }, { when: 'Weeks 3–5', what: 'Design for every page type' }, { when: 'Weeks 6–10', what: 'Build and tracking link' }, { when: 'Weeks 11–12', what: 'Testing, training and launch' }] },
        { t: 'heading', level: 1, text: 'Budget' },
        { t: 'budget', caption: 'Cost by work item', unit: 'won, excl. VAT', columns: ['Item', 'Days', 'Amount'], rows: [['Planning and research', 10, 8000000], ['Design', 20, 18000000], ['Build', 35, 31500000], ['Tracking link', 10, 9000000], ['Training and support', 5, 3500000]] },
        { t: 'heading', level: 1, text: 'Terms' },
        { t: 'bullets', items: ['Payment: 30% on signing, 40% at design approval, 30% at launch', 'This proposal is valid for 30 days', 'Hosting and domain costs are not included'] },
        { t: 'signature', names: ['Proposer', 'Client'] },
      ],
    }
  }
  return {
    meta: { title: '*다온물류* 홈페이지 개편 제안', date: '2026년 12월 10일', author: '한빛솔루션 김하늘', docNo: '한빛-제안-2026-118' },
    blocks: [
      { t: 'heading', level: 1, text: '제안 요약' },
      { t: 'para', text: '다온물류 홈페이지를 *12주* 안에 새로 만들고, 고객이 휴대폰으로 바로 볼 수 있는 배송 조회 화면을 더하는 것을 제안합니다.' },
      { t: 'facts', rows: [{ label: '고객사', value: '다온물류 마케팅팀' }, { label: '기간', value: '2027년 1월 5일 ~ 3월 27일 (12주)' }, { label: '담당', value: '김하늘 매니저, haneul@hanbit.example' }] },
      { t: 'heading', level: 1, text: '범위' },
      { t: 'bullets', items: ['24개 화면 새 디자인 (PC·모바일)', '기존 배송 시스템과 연동한 배송 조회', '마케팅팀이 직접 고치는 콘텐츠 관리 기능', '오픈 뒤 교육과 1개월 무상 지원'] },
      { t: 'heading', level: 1, text: '일정' },
      { t: 'timeline', caption: '주요 일정', items: [{ when: '1~2주', what: '인터뷰와 사이트 구조 설계' }, { when: '3~5주', what: '화면 유형별 디자인' }, { when: '6~10주', what: '개발과 배송 조회 연동' }, { when: '11~12주', what: '테스트, 교육, 오픈' }] },
      { t: 'heading', level: 1, text: '예산' },
      { t: 'budget', caption: '작업 항목별 비용', unit: '원, 부가세 별도', columns: ['항목', '투입 일수', '금액'], rows: [['기획·조사', 10, 8000000], ['디자인', 20, 18000000], ['개발', 35, 31500000], ['배송 조회 연동', 10, 9000000], ['교육·지원', 5, 3500000]] },
      { t: 'heading', level: 1, text: '계약 조건' },
      { t: 'bullets', items: ['대금: 계약 시 30%, 디자인 확정 시 40%, 오픈 시 30%', '이 제안은 제출일로부터 30일 동안 유효합니다', '서버·도메인 비용은 포함되지 않습니다'] },
      { t: 'signature', names: ['제안사', '고객사'] },
    ],
  }
}

export function d3Doc(lang: 'ko' | 'en' = 'ko'): DocumentContent {
  if (lang === 'en') {
    return {
      meta: { title: 'Website renewal kickoff', date: '10 December 2026', author: 'Jamie Park', docNo: 'MTG-2026-212' },
      blocks: [
        { t: 'facts', rows: [{ label: 'When', value: '10 December 2026, 14:00–15:30' }, { label: 'Where', value: 'Meeting room 3 and video call' }, { label: 'Attendees', value: 'Jamie Park, Alex Kim, Morgan Lee, Sam Choi (Daon Logistics)' }, { label: 'Absent', value: 'Robin Han' }] },
        { t: 'heading', level: 1, text: 'Agenda' },
        { t: 'bullets', items: ['Goals and success measures', 'Tracking page requirements', 'Schedule and reviews'] },
        { t: 'heading', level: 1, text: 'Discussion' },
        { t: 'heading', level: 2, text: 'Goals and success measures' },
        { t: 'para', text: 'Daon wants fewer calls asking where a parcel is. The team agreed to measure calls per week before and after launch.' },
        { t: 'heading', level: 2, text: 'Tracking page' },
        { t: 'para', text: 'The tracking page reads from the existing system through its API. Daon will share the API document this week.' },
        { t: 'callout', text: 'The API allows 10 requests a second. If that is too few, Daon has to ask its vendor before January.', tone: 'warn' },
        { t: 'heading', level: 1, text: 'Decisions' },
        { t: 'decisions', items: ['Launch on 27 March 2027', 'Design reviews every second Wednesday', 'Success measure: *30% fewer* tracking calls by June'] },
        { t: 'heading', level: 1, text: 'Action items' },
        { t: 'actions', items: [{ task: 'Share the API document', owner: 'Sam Choi', due: '12 Dec', status: 'doing' }, { task: 'Count tracking calls for 4 weeks', owner: 'Morgan Lee', due: '9 Jan', status: 'todo' }, { task: 'Send the interview schedule', owner: 'Jamie Park', due: '11 Dec', status: 'done' }, { task: 'Ask the vendor about the API limit', owner: 'Sam Choi', due: '8 Dec', status: 'late' }] },
      ],
    }
  }
  return {
    meta: { title: '홈페이지 개편 착수 회의', date: '2026년 12월 10일', author: '김하늘', docNo: '회의-2026-212' },
    blocks: [
      { t: 'facts', rows: [{ label: '일시', value: '2026년 12월 10일 (목) 14:00~15:30' }, { label: '장소', value: '3층 회의실, 화상 회의 병행' }, { label: '참석자', value: '김하늘, 박서준, 이도윤, 최민서 (다온물류)' }, { label: '불참', value: '한지우' }] },
      { t: 'heading', level: 1, text: '안건' },
      { t: 'bullets', items: ['개편 목표와 성과 지표', '배송 조회 화면 요구 사항', '일정과 검토 방식'] },
      { t: 'heading', level: 1, text: '논의 내용' },
      { t: 'heading', level: 2, text: '개편 목표와 성과 지표' },
      { t: 'para', text: '다온물류는 배송 위치를 묻는 전화를 줄이고 싶어 합니다. 오픈 전후의 주간 문의 전화 수로 성과를 보기로 했습니다.' },
      { t: 'heading', level: 2, text: '배송 조회 화면' },
      { t: 'para', text: '배송 조회는 기존 시스템의 API로 정보를 가져옵니다. 다온물류가 이번 주 안에 API 문서를 보내 주기로 했습니다.' },
      { t: 'callout', text: 'API는 초당 10건까지만 받습니다. 부족하면 1월 전에 다온물류가 공급사에 증설을 요청해야 합니다.', tone: 'warn' },
      { t: 'heading', level: 1, text: '결정 사항' },
      { t: 'decisions', items: ['오픈일은 2027년 3월 27일로 한다', '디자인 검토는 격주 수요일에 한다', '성과 지표: 6월까지 배송 문의 전화 *30% 감소*'] },
      { t: 'heading', level: 1, text: '실행 항목' },
      { t: 'actions', items: [{ task: 'API 문서 공유', owner: '최민서', due: '12월 12일', status: 'doing' }, { task: '4주간 배송 문의 전화 수 집계', owner: '이도윤', due: '1월 9일', status: 'todo' }, { task: '인터뷰 일정 안내 메일 발송', owner: '김하늘', due: '12월 11일', status: 'done' }, { task: '공급사에 API 한도 문의', owner: '최민서', due: '12월 8일', status: 'late' }] },
    ],
  }
}

export function d4Doc(lang: 'ko' | 'en' = 'ko'): DocumentContent {
  if (lang === 'en') {
    return {
      meta: { title: 'Handling a customer refund request', date: '2 January 2027', author: 'Customer support, Alex Kim', docNo: 'SOP-CS-014' },
      blocks: [
        { t: 'heading', level: 1, text: 'Purpose' },
        { t: 'para', text: 'Every refund request is answered within *one working day* and handled the same way, whoever takes it.' },
        { t: 'heading', level: 1, text: 'Scope' },
        { t: 'facts', rows: [{ label: 'Applies to', value: 'Refunds for online orders up to 1 million won' }, { label: 'Owner', value: 'Customer support team lead' }, { label: 'Systems', value: 'Order admin, payment console, helpdesk' }] },
        { t: 'heading', level: 1, text: 'Procedure' },
        { t: 'steps', items: [
          { text: 'Find the order in the order admin by its number or the customer\'s phone number.' },
          { text: 'Check that the order is within 14 days of delivery and the item is unused.', note: 'Items marked "final sale" cannot be refunded; reply with the standard answer.' },
          { text: 'Approve the refund in the payment console and choose the original payment method.', warn: 'Never refund to a different account or card than the one that paid. It breaks the payment rules.' },
          { text: 'Reply to the customer with the refund date and close the ticket in the helpdesk.' },
        ] },
        { t: 'heading', level: 1, text: 'Responsibilities' },
        { t: 'raci', roles: ['Agent', 'Team lead', 'Finance', 'Logistics'], rows: [{ task: 'Check the order and the return', cells: ['R', 'A', '', 'C'] }, { task: 'Approve the refund', cells: ['R', 'A', 'I', ''] }, { task: 'Settle the payment', cells: ['I', 'C', 'A/R', ''] }, { task: 'Reply and close', cells: ['A/R', 'I', '', ''] }] },
        { t: 'heading', level: 1, text: 'Revision history' },
        { t: 'revisions', items: [{ version: '1.0', date: '2026-03-02', author: 'Alex Kim', change: 'First version' }, { version: '1.1', date: '2026-09-15', author: 'Alex Kim', change: 'Refund window from 7 to 14 days' }, { version: '2.0', date: '2027-01-02', author: 'Morgan Lee', change: 'New payment console; finance settles the payment' }] },
      ],
    }
  }
  return {
    meta: { title: '고객 환불 요청 처리 절차', date: '2027년 1월 2일', author: '고객지원팀 박서준', docNo: 'SOP-CS-014' },
    blocks: [
      { t: 'heading', level: 1, text: '목적' },
      { t: 'para', text: '모든 환불 요청에 *영업일 하루 안에* 답하고, 누가 받아도 같은 방법으로 처리합니다.' },
      { t: 'heading', level: 1, text: '적용 범위' },
      { t: 'facts', rows: [{ label: '대상', value: '100만 원 이하 온라인 주문의 환불' }, { label: '책임자', value: '고객지원팀장' }, { label: '사용 시스템', value: '주문 관리, 결제 콘솔, 헬프데스크' }] },
      { t: 'heading', level: 1, text: '처리 절차' },
      { t: 'steps', items: [
        { text: '주문 관리에서 주문 번호나 고객 전화번호로 주문을 찾습니다.' },
        { text: '배송 완료 후 14일 이내이고 사용하지 않은 상품인지 확인합니다.', note: '"최종 할인" 표시가 있는 상품은 환불할 수 없으니 정해진 안내 문구로 답합니다.' },
        { text: '결제 콘솔에서 환불을 승인하고 처음 결제한 수단을 고릅니다.', warn: '결제한 계좌나 카드가 아닌 곳으로 환불하지 않습니다. 결제 규정 위반입니다.' },
        { text: '고객에게 환불 예정일을 안내하고 헬프데스크에서 문의를 닫습니다.' },
      ] },
      { t: 'heading', level: 1, text: '역할과 책임' },
      { t: 'raci', roles: ['상담원', '팀장', '재무팀', '물류팀'], rows: [{ task: '주문과 반품 상태 확인', cells: ['R', 'A', '', 'C'] }, { task: '환불 승인', cells: ['R', 'A', 'I', ''] }, { task: '결제 정산', cells: ['I', 'C', 'A/R', ''] }, { task: '고객 안내와 종료', cells: ['A/R', 'I', '', ''] }] },
      { t: 'heading', level: 1, text: '개정 이력' },
      { t: 'revisions', items: [{ version: '1.0', date: '2026-03-02', author: '박서준', change: '최초 작성' }, { version: '1.1', date: '2026-09-15', author: '박서준', change: '환불 가능 기간을 7일에서 14일로 변경' }, { version: '2.0', date: '2027-01-02', author: '이도윤', change: '새 결제 콘솔 반영, 결제 정산을 재무팀으로 이관' }] },
    ],
  }
}

export function b2Board(lang: 'ko' | 'en' = 'ko'): DashboardContent {
  if (lang === 'en') {
    return {
      filters: ['Week 2, December 2026', 'Website renewal'],
      tiles: [
        { layout: 'kpi', w: 1, slots: { stat: { value: '64%', label: 'Progress', delta: '+9%p' }, note: 'vs last week' } },
        { layout: 'kpi', w: 1, slots: { stat: { value: 23, label: 'Open tasks', delta: '-6' } } },
        { layout: 'kpi', w: 1, slots: { stat: { value: 2, label: 'Late tasks', delta: '+1' }, note: 'API, copy' } },
        { layout: 'kpi', w: 1, slots: { stat: { value: 15, unit: 'weeks', label: 'Time left' }, note: 'launch 27 Mar' } },
        { layout: 'burndown', w: 2, slots: { title: 'Remaining tasks by week', chart: { type: 'line', labels: ['W1', 'W2', 'W3', 'W4', 'W5', 'W6'], series: [{ name: 'Actual', values: [64, 58, 49, 41, 29, 23] }, { name: 'Plan', values: [64, 54, 44, 34, 24, 14] }] } } },
        { layout: 'status', w: 1, slots: { title: 'Tasks by state', chart: { type: 'donut', labels: ['Done', 'In progress', 'To do', 'Late'], series: [{ name: 'Tasks', values: [41, 9, 12, 2] }] } } },
        { layout: 'milestones', w: 1, slots: { title: 'Milestones', milestones: { columns: ['Date', 'Milestone', 'State'], rows: [['Dec 19', 'Site map signed off', 'Done'], ['Jan 23', 'Designs approved', 'In progress'], ['Feb 27', 'Tracking link live', 'At risk'], ['Mar 27', 'Launch', 'To do']] } } },
      ],
    }
  }
  return {
    filters: ['2026년 12월 2주차', '홈페이지 개편'],
    tiles: [
      { layout: 'kpi', w: 1, slots: { stat: { value: '64%', label: '전체 진행률', delta: '+9%p' }, note: '지난주 대비' } },
      { layout: 'kpi', w: 1, slots: { stat: { value: 23, unit: '건', label: '남은 작업', delta: '-6건' } } },
      { layout: 'kpi', w: 1, slots: { stat: { value: 2, unit: '건', label: '지연 작업', delta: '+1건' }, note: 'API, 문구' } },
      { layout: 'kpi', w: 1, slots: { stat: { value: 15, unit: '주', label: '오픈까지' }, note: '3월 27일 오픈' } },
      { layout: 'burndown', w: 2, slots: { title: '주별 남은 작업', chart: { type: 'line', labels: ['1주', '2주', '3주', '4주', '5주', '6주'], series: [{ name: '실제', values: [64, 58, 49, 41, 29, 23] }, { name: '계획', values: [64, 54, 44, 34, 24, 14] }] } } },
      { layout: 'status', w: 1, slots: { title: '상태별 작업', chart: { type: 'donut', labels: ['완료', '진행 중', '예정', '지연'], series: [{ name: '작업 수', values: [41, 9, 12, 2] }] } } },
      { layout: 'milestones', w: 1, slots: { title: '주요 일정', milestones: { columns: ['날짜', '마일스톤', '상태'], rows: [['12월 19일', '사이트 구조 확정', '완료'], ['1월 23일', '디자인 승인', '진행 중'], ['2월 27일', '배송 조회 연동', '주의'], ['3월 27일', '오픈', '예정']] } } },
    ],
  }
}

/** B2 as a task view: the burndown, the status donut and the milestones in one row, the task table under them. */
export function b2BoardTasks(lang: 'ko' | 'en' = 'ko'): DashboardContent {
  const b = b2Board(lang)
  const tasks = lang === 'ko'
    ? { columns: ['작업', '담당', '기한', '상태'], rows: [['API 문서 받기', '최민서', '12월 12일', '진행 중'], ['배송 조회 화면 설계', '박서준', '12월 20일', '예정'], ['메인 문구 확정', '이도윤', '12월 9일', '지연'], ['사이트 구조 검토', '김하늘', '12월 19일', '완료']] }
    : { columns: ['Task', 'Owner', 'Due', 'State'], rows: [['Get the API document', 'Sam Choi', 'Dec 12', 'In progress'], ['Design the tracking page', 'Alex Kim', 'Dec 20', 'To do'], ['Final home page copy', 'Morgan Lee', 'Dec 9', 'Late'], ['Review the site map', 'Jamie Park', 'Dec 19', 'Done']] }
  // the short tile's legend is in two columns: the English states in a word each
  const status = lang === 'ko' ? b.tiles[5]! : { ...b.tiles[5]!, slots: { ...b.tiles[5]!.slots, chart: { type: 'donut', labels: ['Done', 'Doing', 'To do', 'Late'], series: [{ name: 'Tasks', values: [41, 9, 12, 2] }] } } }
  return {
    filters: b.filters,
    tiles: [b.tiles[4]!, status, b.tiles[6]!, { layout: 'tasks', w: 4, slots: { title: lang === 'ko' ? '이번 주 작업' : 'This week\'s tasks', table: tasks } }],
  }
}
