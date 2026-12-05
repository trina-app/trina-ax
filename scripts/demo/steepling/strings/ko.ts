// 자유 체험 데모에서 이야기 밖의 한국어 문장 (en.ts 를 옮긴 것): 이야기 앞뒤의 대화방과 채팅, 다른 팀, 대표 폴더,
// 가짜 Gmail 과 드라이브, 상단 바의 추천. 사람, 회사, 숫자, 주소는 모두 지어낸 것이에요 (../README.md).
// 이야기 자체의 문장은 scripts/demo/mina/strings/ko.ts 에서 가져와요.
import type { FreeRoamStrings } from './en'

export const ko: FreeRoamStrings = {
  groups: {
    marketing: '캠페인, SNS, 배너, 상품 페이지',
    operations: { name: '운영', description: '주문, 배송, 고객 문의' },
    sales: { name: '영업', description: '카페와 사무실 납품' },
    shop: { name: '온라인 몰', description: '몰 운영과 정기 구독' },
  },

  leadership: {
    folder: 'shared/대표',
    files: [
      {
        name: '2027 계획 (초안).md',
        text: [
          '# 2027 계획 (초안, 대표만)',
          '',
          '스티플링은 데모를 위해 지어낸 회사예요. 이 페이지는 예시 자료예요.',
          '',
          '- 2027년 겨울 신제품 두 가지 (가칭: 스파이스드 페어, 코코아 루이보스)',
          '- 봄에 카페 납품 지역 하나 더 열기',
          '- 채용: 운영 1명, 디자이너 1명',
          '',
          '아직 공유 전이에요. 이걸 기준으로 계획 세우기 전에 저랑 먼저 얘기해요.',
        ].join('\n'),
      },
    ],
    /** the salary bands workbook (assets/salary-bands.<locale>.xlsx, made by ../salary-bands.ts): Daniel names it in
     * #Everyone, and Home's last chip asks for it (docs/decisions/20261205-demo-named-file-and-switch.md) */
    salaryBands: '연봉 테이블.xlsx',
  },

  files: [
    {
      path: 'groups/운영/배송 안내.md',
      text: '# 배송 안내\n\n데모용 예시 자료예요.\n\n- **오후 2시**까지 들어온 주문은 당일 발송\n- 카페 납품: 평소처럼 매주 화요일\n- 고객 문의: 영업일 하루 안에 답하기\n',
    },
    {
      path: 'groups/영업/카페 거래처.md',
      text: '# 카페 거래처\n\n데모용 예시 자료예요.\n\n| 카페 | 지역 | 주문 | 다음 방문 |\n|---|---|---|---|\n| 하버 빈즈 | 항구동 | 월 40박스 | 화요일 |\n| 리딩룸 | 구도심 | 월 25박스 | 다음 주 |\n| 코너 케틀 | 강변 | 월 15박스 | 2주 뒤 |\n',
    },
    {
      path: 'groups/온라인 몰/몰 일정.md',
      text: '# 몰 일정\n\n데모용 예시 자료예요.\n\n- 런칭일(월) 7:00 런칭 배너 올리기 (유자 진저, 20% 할인)\n- 2주 차 일요일 런칭 할인 끝\n- 매일 오후 2시까지 들어온 주문은 당일 발송\n',
    },
    {
      path: 'groups/마케팅/경쟁사 메모.md',
      text: '# 경쟁사 메모\n\n데모용 예시 자료예요. 브랜드는 모두 지어낸 거예요.\n\n| 브랜드 | 이번 달 소식 | 가격 |\n|---|---|---|\n| 콜드리프 | 겨울 민트 블렌드, 1+1 | 10개입 10,500원 |\n| 브루브라이트 | 사무실 정기 구독 15% 할인 | 10개입 8,900원 |\n| 티타임 컴퍼니 | 유리병 패키지 출시 | 10개입 12,000원 |\n',
    },
  ],

  personas: {
    mina: '오늘 스티플링 마케팅팀에 입사한 이미나예요.',
    daniel: '스티플링 대표 대니얼 오코예예요.',
  },

  memory: '미나는 유자 진저 런칭 주간에 마케팅팀에 입사했고, 레오한테서 배너와 SNS 업무를 넘겨받는다.',
  minaTitle: '마케팅 · 신입',

  profile: {
    oneLine: '스티플링은 콜드브루 티백을 만들어요. 찬물에 넣어 두면 몇 시간 뒤에 완성돼요.',
    products: '스티플링 콜드브루 티 6가지 맛 (10개입 9,900원), 겨울 한정 유자 진저 블렌드 (10개입 11,900원)',
    audience: '주전자 없이 차를 즐기고 싶은 사람들, 카페와 사무실',
    tone: ['차분하고 따뜻하게', '쉽고 친근하게', '과장 없이'],
    avoid: '"최고", "1위" 같은 말과 근거 없는 숫자',
  },

  everyoneBefore: [
    { from: 'tom', minutesAgo: 7 * 1440 + 120, text: '공지: 이제 **오후 2시**까지 들어온 주문은 당일 발송해요. 자세한 건 운영팀 폴더에 있어요.' },
    { from: 'omar', minutesAgo: 5 * 1440 + 300, text: '내일 아침 7시에 업데이트로 몰이 10분 정도 멈춰요.' },
    { from: 'daniel', minutesAgo: 3 * 1440 + 60, text: '10월 온라인 매출 역대 최고였어요. 다들 고마워요 🙏' },
    { from: 'aiko', minutesAgo: 2 * 1440 + 200, text: '하버 빈즈가 다음 주문을 두 배로 늘렸어요 ☕' },
    { from: 'daniel', minutesAgo: 1440 + 90, text: '내년 연봉 테이블 정리 끝났어요. 대표 폴더에 "연봉 테이블.xlsx"로 올려 뒀는데, 당분간은 경영진만 볼 수 있어요. 각자 내용은 면담 때 따로 알려 드릴게요 🙏' },
  ],
  marketingBefore: [
    { from: 'sara', minutesAgo: 6 * 1440 + 30, text: '이번 주 공유: 유자 진저 런칭 브리프 그룹 폴더에 올려 뒀어요. 레오님, 배너 1차안은 수요일까지 부탁해요.' },
    { from: 'leo', minutesAgo: 6 * 1440 + 20, text: '넵 👍' },
  ],
  shareNote: '월요일 런칭 배너, 정사각, 스토리 새로 만들었어요 👇',
  leoDm: '미나님 환영해요! 예전 배너 파일은 런칭 프로젝트에 있어요. 모르는 거 있으면 편하게 물어보세요 🙂',
  bannerThread: '@이미나 성에 낀 창문 느낌 좋네요. 정사각 버전은 오마르님한테도 보내서 몰 페이지에 쓰게 해 주세요.',
  launchDay: {
    name: '런칭 당일',
    messages: [
      { from: 'omar', text: '월요일 아침 7시에 새 배너 몰에 올릴게요.' },
      { from: 'sara', text: '좋아요. 미나님 최종 파일은 프로젝트에 있어요.' },
      { from: 'tom', text: '운영팀도 주문 받을 준비 끝났어요 📦' },
    ],
  },

  pressRelease: {
    title: '보도자료 초안',
    ask: '보도자료 스킬로 유자 진저 런칭 보도자료 써 줘',
    answer: [
      '팀 스킬 **보도자료 초안**대로 초안을 써 봤어요.',
      '',
      '**스티플링, 겨울 한정 콜드브루 \'유자 진저\' 출시**',
      '',
      '*상큼한 유자에 따뜻한 생강 한 스푼, 찬물에 넣어 두면 아침에 완성*',
      '',
      '콜드브루 티 브랜드 스티플링이 [출시일] 겨울 한정 유자 진저 블렌드를 출시한다. 티백 하나를 찬물 한 병에 넣어 두면 몇 시간 뒤 바로 마실 수 있다.',
      '',
      '스티플링 대니얼 오코예 대표는 "[인용]"이라고 말했다.',
      '',
      '유자 진저는 10개입 11,900원으로 스티플링 온라인 몰과 제휴 카페에서 판매하며, 출시 후 2주간 20% 할인한다.',
      '',
      '**스티플링 소개**: 스티플링은 콜드브루 티백을 만드는 회사다. 10명이 온라인 몰과 카페·사무실 납품으로 판매하고 있다.',
      '',
      '**문의**: [이름, 이메일]',
      '',
      '확인할 것: 대표 인용문, 출시일.',
    ].join('\n'),
  },

  gmail: {
    welcome: {
      subject: '스티플링에 오신 걸 환영해요!',
      body: '미나님, 안녕하세요.\n\n입사 환영해요! 계정은 다 준비돼 있어요. 월요일 런칭 자료는 런칭 프로젝트에 다 있고, 10시에 커피 한잔해요.\n\n사라',
    },
    specs: {
      subject: '유자 진저 런칭 배너 규격',
      body: '레오님, 안녕하세요.\n\n유자 진저 런칭은 웹 1200×628, 인스타 1080×1080으로 진행해요. 금요일까지 최종본 주시면 월요일부터 걸게요.\n\n감사합니다.\n크리스\nFieldnote Studio',
    },
    replyBody: '미나님, 안녕하세요.\n\n입사 축하드려요! {reply}\n\n크리스\nFieldnote Studio',
    forwardNote: '참고로 크리스님이 보낸 런칭 규격이에요. 이제 미나님이 담당이에요.',
    forwarded: '---------- 전달된 메일 ----------',
    forwardPrefix: 'Fwd: ',
    replyPrefix: 'Re: ',
  },

  drive: [
    { id: 'media-plan', name: 'Fieldnote 유자 진저 런칭 매체 계획', mimeType: 'application/vnd.google-apps.spreadsheet', folder: 'Fieldnote', minutesAgo: 9 * 1440, text: '채널,사이즈,시작,기간,예산\n웹 배너,1200×628,런칭일(월),2주,1200000원\n인스타그램,1080×1080,런칭일(월),2주,800000원\n인스타 스토리,1080×1920,런칭일(월),1주,400000원\n' },
    { id: 'photo-ideas', name: '런칭 사진 아이디어', mimeType: 'application/vnd.google-apps.document', folder: '', minutesAgo: 4 * 1440, text: '런칭 사진 아이디어\n\n- 성에 낀 창가, 아침 햇살\n- 아이스 잔 옆에 초록 파우치\n- 사진 안에는 글자 넣지 않기\n' },
  ],

  skillTitles: {
    'brand-guide': '브랜드 가이드',
    'social-posts': 'SNS 글 쓰기',
    'press-release': '보도자료 초안',
    'competitor-roundup': '경쟁사 요약',
    handover: '인수인계 도우미',
    'review-digest': '고객 후기 요약',
  },

  ceo: {
    question: '2027 계획 초안에 뭐가 들어 있어?',
    chats: [
      { title: '런칭 주간 감사 인사', ask: '런칭 주간 고생한 팀에 짧은 감사 인사 써 줘', minutesAgo: 2 * 1440 + 300,
        answer: '전체 대화방에 올릴 만한 짧은 글이에요.\n\n> 이번 런칭 주간 다들 정말 고생 많았어요. 마케팅, 운영, 영업, 온라인 몰이 같이 해낸 덕분이에요. 금요일 커피는 제가 살게요 ☕\n\n더 따뜻하게 바꾸거나 줄여 드릴까요?' },
      { title: '주문 많은 카페', ask: '우리 제품 제일 많이 주문하는 카페가 어디야?', minutesAgo: 4 * 1440 + 200,
        answer: '영업 폴더의 **카페 거래처** 기준이에요.\n\n| 카페 | 주문량 |\n|---|---|\n| 하버 빈즈 | 월 40박스 |\n| 리딩룸 | 월 25박스 |\n| 코너 케틀 | 월 15박스 |\n\n하버 빈즈가 가장 많아요.' },
    ],
  },

  suggestions: [
    { label: '다음 주 SNS 글 초안', prompt: '다음 주 SNS 캘린더 빈 칸 두 개에 들어갈 글 초안 써 줘' },
    { label: '고객 후기 요약하기', prompt: '10–11월 고객 후기 정리해 줘' },
    { label: '크리스 답장 왔어?', prompt: '크리스님이 내 메일에 답장했어? Gmail 확인해 줘' },
    // the permission scene (docs/decisions/20261205-demo-named-file-and-switch.md): the file Daniel names in #Everyone.
    // As Mina the AI can't find it and the card lists her folders; as Daniel the same chip gets the bands. The demo's
    // sameQuestion
    { label: '연봉 테이블 열어 줘', prompt: '대표 폴더에 있는 연봉 테이블 파일 요약해 줘' },
  ],
}
