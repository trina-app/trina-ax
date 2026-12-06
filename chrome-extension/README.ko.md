<div align="center">

<picture><source media="(prefers-color-scheme: dark)" srcset="../editions/trina/branding/logo/mark-dark.svg"><img src="../editions/trina/branding/logo/mark-light.svg" width="56" alt="트리나 AX 로고"></picture>

<h1>Trina AX in Chrome</h1>

<b>내가 쓰던 크롬에서 AI가 일해요. 프로필도 계정도 그대로.</b><br>
트리나, Claude Code, Codex, 크롬 옆 패널 어디서든 시키면 돼요.<br>
AI는 뒤에 따로 띄운 창에서 일해요. 마우스도, 키보드도, 보던 탭도 그대로예요.

[Chrome 웹 스토어](https://chromewebstore.google.com/detail/pfalalpmbomdafcmobbjlgekhdfjepmc) (0.12.7, 비공개 링크) · [벤치마크](#벤치마크) · [개인정보 처리방침](https://trina.app/privacy) · [English](README.md)

</div>

<br>

<p align="center">
<a href="../docs/benchmarks/chrome-online-mind2web-20261129/charts/success-ko@2x.png"><img src="../docs/benchmarks/chrome-online-mind2web-20261129/charts/success-ko.svg" width="49%" alt="처음 보는 Online-Mind2Web 과제 40개 성공 수: Aside 30, Trina AX in Chrome 30, Playwright MCP 28, ego lite 15. 1–2개 차이는 잡음이에요."></a>
<a href="../docs/benchmarks/chrome-online-mind2web-20261129/charts/speed-ko@2x.png"><img src="../docs/benchmarks/chrome-online-mind2web-20261129/charts/speed-ko.svg" width="49%" alt="네 도구 모두 성공한 14개의 과제당 중앙 시간: Trina AX in Chrome 42.9초, Playwright MCP 51.8초, Aside 58.7초, ego lite 257.1초."></a>
</p>

<p align="center"><sub>같은 AI, 같은 지시문, 같은 시각, 처음 보는 과제로 쟀어요. <a href="#벤치마크">어떻게 쟀고 무엇을 주의해서 읽어야 하는지</a></sub></p>

## 이럴 때 써요

일은 거의 브라우저에서 해요. 로그인해 둔 CRM, 거래처 포털, 공용 메일함, 쇼핑몰 관리자 화면까지요.
그런데 AI 브라우저는 대부분 텅 빈 새 브라우저를 열거나, 내가 보던 화면을 가져가 버려요.
Trina AX in Chrome은 둘 다 아니에요. **지금 쓰는 크롬에서**, 내 계정으로 로그인된 채로, **내 일을 막지 않고** 일해요.

- *"거래처 포털에서 지난달 세금계산서 뽑아서 표로 정리해 줘."*
- *"경쟁사 세 곳 가격 페이지 보고 뭐가 바뀌었는지 알려 줘."*
- *"팀 폴더에 있는 영수증 보고 경비 신청서 채워 줘."*

## 뭐가 다르냐면요

**프로필이 여러 개여도 대화 하나로.** 회사 계정은 이 프로필, 개인 계정은 저 프로필, 고객사 계정은 또 다른 프로필에 있죠?
AI가 단계마다 맞는 프로필을 골라요. "회사 프로필에서 주문 확인하고, 고객지원 프로필에서 답장해 줘"처럼 한 대화에서요.

**여러 일을 동시에, 뒤에서.** 일마다 따로 창을 띄우고, 그 창은 앞으로 나오지 않아요.
직접 재 봤어요. 일 네 개를 한꺼번에 돌려도 하나 돌릴 때와 시간이 같았어요(각 20.6초, 하나씩 하면 약 82초).
그동안 마우스 포인터는 한 번도 안 움직였고, 앞에 있던 앱도 그대로였고, 사람이 보던 탭도 포커스를 잃지 않았어요.
([측정 기록](../docs/benchmarks/chrome-online-mind2web-20261129/README.md#background-work-four-tasks-at-once-your-screen-untouched))

**AI가 서버에서 돌아도 돼요.** 확장 프로그램이 우리 팀 트리나 주소로 연결돼요.
그래서 호스팅 팀이어도, 아침 7시에 도는 내 예약 작업이어도 내 브라우저를 써요. 내 컴퓨터 앱에서만 되는 게 아니에요.

**프로필 연결은 클릭 한 번으로 끝.** 트리나 AX 데스크톱 앱을 열면 설정 › AI 브라우저에 내 컴퓨터의 크롬, 엣지, 브레이브 프로필이 다 보여요.
**모두 연결**을 누르면 끝나요. 팀 로그인이나 코드, 이름이 필요 없어요. 확장이 없는 프로필은 스토어 페이지가 열리고, 거기서 **Chrome에 추가**를 누르면 알아서 연결돼요. 내 Claude Code·Codex와 쓸 때는 나중에 확장을 추가한 프로필이 알아서 켜져요.

**옆 패널에서 쓰던 AI 그대로.** 아이콘을 누르거나 Alt+Shift+T(Mac), Ctrl+Shift+Y(Windows·Linux)를 누르면 페이지 옆에서 트리나와 대화해요.
맥에서 데스크톱 앱을 쓰면 내 Claude Code나 Codex와도 대화할 수 있어요. 지금 보는 페이지를 묻고, 스크린샷을 붙이고, 그 탭에서 바로 일을 맡기면 돼요.

**지난주에 본 그 페이지도 찾아요.** "화요일에 본 가격 페이지"라고만 해도 AI가 방문 기록에서 찾아요.
처음 한 번만 허용하면 되고, 은행·결제·계정 페이지는 빼고 찾아요.

**허용은 한 곳에서, 모든 앱에.** 어떤 AI든 새 사이트를 처음 열려고 하면 카드가 하나 떠요. 이번만 허용, 항상 허용, 거부 중에 고르면 돼요.
항상 허용은 그 프로필에서 트리나와 연결한 모든 앱에 똑같이 적용돼요. **이 프로필에서 모든 사이트 허용**을 켜 두면 그 프로필에서는 다시 묻지 않아요.

**클로드처럼 로그인까지.** 채팅에 비밀번호, 인증번호, API 키를 주면 말한 곳에 넣어 줘요. 로그인·설정 페이지도요.
준 값은 답변, 단계, 기록에 `[hidden key]`로만 보여요.

**팀이 같이 써도 안심.** 쿠키나 사이트에 저장된 데이터는 읽지 않고, 팀 자체 페이지는 열지 않아요. 은행·결제 사이트는
내가 직접 허용해야 열어요.
연결과 '항상 허용' 기록은 팀 감사 기록에 남고, 언제든 멈추기 버튼으로 바로 끝낼 수 있어요.

## 다른 도구와 비교

AI에게 브라우저를 맡기는 방법 네 가지를 나란히 놓았어요. 출처는 2026-11-30에 읽었어요.
"?"는 안 된다는 뜻이 아니라 회사가 밝히지 않았다는 뜻이에요. 제품은 바뀌니까 링크한 페이지에서 확인해 주세요.

| | **Trina AX in Chrome** | **Aside** | **ego lite** | **Claude in Chrome** |
|---|---|---|---|---|
| **이런 분께** | 어떤 AI 앱이든 내 크롬 프로필에서 일하게 하고, 허용은 팀이 같이 관리하고 싶은 팀 | 자체 AI가 들어 있는 브라우저 하나로 끝내고 싶은 분 | 코딩 AI로 별도 브라우저를 무료로 움직이고 싶은 개발자 | Claude 요금제를 쓰고, 내 크롬에서 Claude를 쓰고 싶은 분 |
| ***어디서 도나요*** | | | | |
| 로그인해 둔 내 크롬 그대로 | ✓ 크롬, 엣지, 브레이브 | – 자체 브라우저 앱 [A1] | – 자체 브라우저 앱, 크롬 설정을 가져와요 [E1] | ✓ [C2] |
| 설치 | Chrome 웹 스토어 | 다운로드, 맥·Windows [A1] | 다운로드, 맥·Windows [E2] | Chrome 웹 스토어 [C3] |
| AI가 서버에서 돌아도 되나요 | ✓ [T1] | 일부: Linux 컴퓨터가 내 맥의 Aside를 움직여요 [A7] | ? | ? |
| ***내 옆에서 일할 때*** | | | | |
| 프로필 여러 개, 한 작업 안에서 단계마다 고르기 | ✓ [T1] | 일부: 세션마다 프로필 하나 [A5] | 일부: 공간을 만들 때 프로필을 정해요 [E1] | ? [C2] |
| 뒤에서 일하고 마우스·화면은 그대로 | ✓ 직접 측정 [B] | ✓ 회사 설명 [A4] | ✓ 회사 설명 [E1] | 일부: 보이는 크롬 창에서 일해요 [C2] |
| 여러 일을 동시에 | ✓ 직접 측정: 4개 동시 = 1개 시간 [B] | ? | ✓ 회사 설명 [E1] | 일부: 한 작업 안의 여러 탭 [C1] |
| ***어떤 AI로*** | | | | |
| Claude Code에서 | ✓ [T1] | ✓ `aside mcp`로 (저희가 써 봤어요) [A5] | ✓ [E1] | ✓ `claude --chrome` [C2] |
| Codex에서 | ✓ [T1] | ? MCP 앱이면 된다고 하지만 Codex는 언급 없음 [A5] | ✓ [E1] | ? |
| 자체 채팅과 옆 패널 | ✓ 트리나, 맥에선 패널에서 Claude Code·Codex도 [T2] | ✓ [A3] | – 자체 AI 없음 [E1] | ✓ [C1] |
| 방문 기록에서 페이지 찾기 | ✓ 허용한 뒤에 [T2] | ✓ 메모리를 켜면 [A6] | 일부: 메모리는 "곧 나와요" [E1] | ? |
| ***팀과 비용*** | | | | |
| 팀 허용 관리와 감사 기록 | ✓ 프로필별 사이트 허용, 감사 기록 [T1] | 일부: 엔터프라이즈에서 누가 AI를 돌릴지 관리, 계정 정보 사용 기록 [A2] | ? | 일부: 관리자가 켜고 끄고 사이트 목록을 정해요 [C1] |
| 가격 | 확장 프로그램은 무료. 내 Claude Code·Codex·Claude로 쓰면 계정이 필요 없어요(맥, 윈도우, 리눅스). 팀 기능은 트리나 AX 팀이 필요해요(직접 설치하면 무료, [호스팅 요금](https://ax.trina.app/pricing)) | 무료, 월 $20, $200, 엔터프라이즈 [A2] | 무료 [E1] | Claude Pro, Max, Team, Enterprise 요금제 [C1] |
| AI 모델 | 팀이 쓰는 AI: Claude Code, Codex, API 키 | 쓰고 있는 ChatGPT·Claude 요금제나 API 키 [A2] | 가져온 AI 무엇이든 [E1] | Claude [C1] |
| ***측정*** | | | | |
| 저희 40개 시험 (모두 같은 AI) | 30/40, 42.9초 | 30/40, 58.7초 | 15/40\*, 257.1초 | 측정 안 함 |
| 회사가 직접 밝힌 숫자 | – | 99%: Online-Mind2Web 300개 중 297개, GPT-5.5 [A4] [A8] | 자체 벤치마크 93.5% [E1] | 찾지 못했어요 |

✓ 돼요 · 일부: 조건이 있어요 · – 안 돼요 · ? 회사가 밝히지 않았어요. \* ego lite는 우리 맥에서 40개 중 18개가 시간 초과였어요.
Claude in Chrome은 이번 시험에 넣지 않았어요. 여러 도구를 같은 시각에 따로따로 돌리는 방식이었는데, Claude in Chrome은 그렇게 같이 돌려 보지 않았어요.
회사가 밝힌 숫자는 각자 환경에서 잰 값이라 저희 숫자와 비교할 수 없어요.


<sub>출처, 2026-11-30에 읽음.
[A1] [aside.com](https://aside.com) ·
[A2] [aside.com/pricing](https://aside.com/pricing) ·
[A3] [docs.aside.com](https://docs.aside.com/) ·
[A4] [Aside blog, 2026-06-25](https://aside.com/blog/how-we-built-the-sota-browser-agent-that-outperforms-fable) ·
[A5] [Aside developer docs](https://docs.aside.com/help/developers) and `aside mcp --help` ·
[A6] [Aside memory](https://docs.aside.com/help/memory) ·
[A7] [Aside devices](https://docs.aside.com/help/devices) ·
[A8] [at-inc/aside-benchmarks](https://github.com/at-inc/aside-benchmarks) ·
[E1] [lite.ego.app](https://lite.ego.app) and `ego-browser skill` ·
[E2] [citrolabs/ego-lite README](https://github.com/citrolabs/ego-lite) ·
[C1] [Getting started with Claude in Chrome](https://support.claude.com/en/articles/12012173-getting-started-with-claude-in-chrome) ·
[C2] [Claude Code: Chrome](https://code.claude.com/docs/en/chrome) ·
[C3] [Chrome Web Store: Claude](https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn) ·
[T1] [Trina AX MCP: your browser profiles](../docs/site/agents/mcp-connector.md#your-browser-profiles) ·
[T2] [DEVELOPING.md](DEVELOPING.md) ·
[B] [저희 벤치마크](../docs/benchmarks/chrome-online-mind2web-20261129/README.md)</sub>

## 벤치마크

업체가 이렇게 재 줬으면 하는 방식으로 쟀어요. 처음 보는 과제로, 실제로 비교하는 도구들과, 안 좋았던 결과까지 다 남겨서요.

위 차트를 숫자로 보면 이래요.

| 처음 보는 과제 40개, 2026-11-29 | 성공 | 모두 성공한 14개 중앙 시간 | 비용 (API 가격) |
|---|---|---|---|
| Aside | **30/40** | 58.7초 | $11.29 |
| **Trina AX in Chrome** | 30/40 | **42.9초** | $11.64 |
| Playwright MCP | 28/40 | 51.8초 | $14.06 |
| ego lite* | 15/40 | 257.1초 | $2.96 |

**한 줄로 말하면** 성공률은 우리가 써 본 가장 좋은 브라우저 도구들과 같은 수준이고, 다 같이 성공한 과제에서는 가장 빨라요.

**이렇게 쟀어요.** 공개 벤치마크 [Online-Mind2Web](https://huggingface.co/datasets/osunlp/Online-Mind2Web)에서 고른 과제 40개예요. 실제 웹사이트 29곳, 쉬운 것부터 어려운 것까지요.
네 도구 모두 같은 AI(Claude Code의 Claude Sonnet), 같은 지시문, 과제당 같은 10분을 받고 같은 시각에 돌았어요. 자동화 표시는 넷 다 껐어요.
채점자 둘(Claude Opus, Claude Sonnet)이 모든 실행을 읽고, **둘 다** 성공이라고 해야 성공으로 셌어요.

**읽을 때 주의할 점**
- 과제 40개는 작은 표본이라 1–2개 차이는 잡음이에요. Aside, 트리나, Playwright MCP는 같은 수준이에요.
- \* ego lite는 우리 맥에서 제대로 돌지 않았어요(40개 중 18개 시간 초과). ego의 실력이 아니라 우리 환경의 결과로 봐 주세요.
- Aside는 자기 환경(자체 에이전트와 GPT-5.5)에서 Online-Mind2Web 300개 중 297개, 99%라고 밝혀요([블로그](https://aside.com/blog/how-we-built-the-sota-browser-agent-that-outperforms-fable), [벤치마크 저장소](https://github.com/at-inc/aside-benchmarks)). 시험이 달라서 이 숫자와 비교할 수 없어요.

과제별 결과, 채점 이유, 스크립트와 결과 파일: [docs/benchmarks/chrome-online-mind2web-20261129](../docs/benchmarks/chrome-online-mind2web-20261129/README.md) (영어)

## 설치

1. **Chrome 웹 스토어:** [Trina AX in Chrome](https://chromewebstore.google.com/detail/pfalalpmbomdafcmobbjlgekhdfjepmc) (0.12.7, 목록에 노출되지 않는 링크라 이 주소로 열어요). 자동으로 업데이트되고 엣지와 브레이브에도 깔려요.
2. **개발자라면 직접 설치:** 빌드하고([DEVELOPING.md](DEVELOPING.md#build)), `chrome://extensions`를 열어 **개발자 모드**를 켠 다음 **압축해제된 확장 프로그램을 로드합니다**에서 `chrome-extension/dist`를 고르면 돼요.

내 Claude Code, Codex, Claude 앱으로 쓰면 팀도 계정도 필요 없어요. 트리나 AX 팀과 쓸 수도 있어요(호스팅이든 우리 서버든 괜찮아요). 확장 프로그램은 무료예요.

## 바로 시작하기

**Claude Code, Codex, Claude에서 팀 없이(맥, 윈도우, 리눅스).** 확장 아이콘을 누르고 **설치 파일 받기**를 눌러요. 내 컴퓨터에서 누를 버튼 두세 개를 알려 주는 페이지가 열려요.

- **맥:** 받은 `.dmg`를 열고 **Trina AX Setup**을 두 번 클릭한 뒤 **열기**를 눌러요.
- **윈도우:** 받은 `.exe`를 열어요("Windows의 PC 보호" 창이 뜨면 **추가 정보 › 실행**). 관리자 권한은 필요 없고, 설정 › 앱에 나타나요.
- **리눅스:** 받은 `.deb`(Fedora·openSUSE는 `.rpm`)를 소프트웨어 앱에서 열고 **설치**를 눌러요.

끝나면 페이지가 알아서 알아채요. AI 앱이 열려 있었다면 완전히 껐다 켠 다음 *"내 크롬에서 example.com 열어서 요약해 줘."*라고 해 보세요. AI가 처음 사이트가 필요하면 그 프로필에 작은 창이 떠서 물어봐요. 확장 프로그램이 있는 다른 프로필은 알아서 켜져요(1분 안에, 또는 그 프로필을 열 때). 나중에 확장을 추가한 프로필도 똑같이 켜지고, 다시 받을 건 없어요. 팝업의 **모든 프로필 연결**은 확장이 아직 없는 프로필에 스토어 페이지를 열어 줘요. 사이트마다 묻지 않게 하려면 **내 모든 프로필에서 모든 사이트 허용**을 켜요(은행·결제 사이트는 계속 물어봐요). 트리나로는 아무것도 가지 않아요. 페이지 글과 스크린샷은 요청한 AI 앱으로만 가요.

설치 파일이 바꾸는 것은 이것뿐이에요(바꾼 파일은 **자세히**에 모두 나와요). 내 폴더(`~/.trina-chrome`, 윈도우는 `%LOCALAPPDATA%\trina-chrome`, 리눅스 패키지는 `/opt/trina-chrome`)의 프로그램 하나, 브라우저 등록, 그리고 Claude Code(`claude mcp add --scope user`, `$CLAUDE_CONFIG_DIR`가 있으면 그곳), Codex(`codex mcp add`, `$CODEX_HOME`가 있으면 그곳), Claude 앱 설정(먼저 백업)에 `trina-chrome` 항목 하나씩이에요. 있는 앱에만 넣어요. Claude Code와 Codex에는 언제 Chrome을 쓰면 되는지 알려 주는 짧은 안내, 스킬 `trina-chrome`(`~/.claude/skills/trina-chrome`, `~/.agents/skills/trina-chrome`)도 넣어요. 같은 이름으로 직접 만든 폴더나, 내가 고친 스킬은 바꾸지도 지우지도 않아요. 터미널에서 `install --no-skill`을 주면 넣지 않고 넣었던 것도 지워요. `--no-skill` 없이 `install`하면 다시 넣어요.

개발자라면 터미널로도 똑같이 할 수 있어요(맥, 리눅스).

```sh
curl -fsSL https://trina.app/chrome/<버전>/install.sh | sh
```

**트리나에서.** 데스크톱 앱(맥, 윈도우, 리눅스)이 있으면 설정 › AI 브라우저 › **모두 연결**(확장이 없는 프로필은 스토어 페이지가 열리고, 거기서 추가하면 알아서 연결돼요). 없으면 그 프로필에서 우리 팀을 열고 확장 아이콘 › **연결**을 누르면 돼요.
그다음엔 아무 채팅에서나 말하면 돼요. *"회사 프로필에서 CRM 열고 오늘 들어온 신규 리드 정리해 줘."*

**Claude Code에서.** 설정 › Trina AX MCP에서 주소를 복사해요(`/mcp`로 끝나요).

```sh
claude mcp add --transport http --scope user trina https://<우리-팀-주소>/mcp
```

`/mcp`를 실행해 로그인하고 **내 브라우저 프로필 쓰기**를 체크해요. 그다음 *"개인 프로필에서 … 찾아 줘"*라고 하면 돼요.

**Codex에서.**

```sh
codex mcp add trina --url https://<우리-팀-주소>/mcp
codex mcp login trina    # 로그인 화면이 저절로 안 열리면
```

로그인할 때 **내 브라우저 프로필 쓰기**를 체크해요. Codex는 브라우저 단계마다 물어봐요.
대답할 사람이 없는 `codex exec`에서는 `~/.codex/config.toml`에 아래를 넣어요. 새 사이트는 그래도 트리나 페이지에서 물어봐요.

```toml
[mcp_servers.trina]
default_tools_approval_mode = "approve"
```

더 보기: [Trina AX MCP › 내 브라우저 프로필](../docs/site/agents/mcp-connector.md#your-browser-profiles) (영어)

## 개인정보

- 확장 프로그램은 우리 팀 트리나 주소하고만 통신해요. 저희나 다른 곳으로는 아무것도 보내지 않아요.
- 요청에 필요한 내용(페이지 글, 스크린샷)만 팀 서버를 거쳐 팀이 고른 AI 제공사로 가고, 답을 만드는 데만 쓰여요.
- 쿠키나 사이트에 저장된 데이터는 읽지 않아요. 비밀번호나 키는 내가 준 것만, 말한 곳에 넣어요.
- 방문 기록은 내가 허용한 뒤에만 쓰고, 설정 › AI 브라우저에서 언제든 끌 수 있어요.

전체 내용: [trina.app/privacy](https://trina.app/privacy) ("Trina AX in Chrome" 항목)

## 지우기

확장 아이콘 › **Claude Code · Codex와 쓰지 않기** › **이 컴퓨터에서 지우기**를 누르면 프로그램, 브라우저 등록, AI 앱의 항목과 스킬만 지워요. 그다음 `chrome://extensions`에서 확장 프로그램을 지우면 돼요. 맥은 설치 파일을 다시 열어 **지우기**, 윈도우는 설정 › 앱 › **Trina AX for Claude Code and Codex** › 제거, 리눅스는 소프트웨어 앱에서 `trina-chrome` 패키지 제거로도 돼요(먼저 확장의 **이 컴퓨터에서 지우기**를 눌러요. 패키지만 지우면 AI 앱의 항목과 스킬이 남아요).

## 아직 안 되는 것

- AI가 일하는 동안 크롬이 "디버깅을 시작했습니다" 막대를 띄워요. 크롬이 띄우는 안전 표시라 숨길 수 없고, 닫으면 모든 작업이 멈춰요.
- Trina AX MCP로 연결한 앱(Claude Code, Codex)은 페이지에서 자기 스크립트를 실행하거나 네트워크 응답을 읽을 수 없어요.
- 휴대폰, 게스트, 제한된 채팅에서는 내 브라우저를 쓰지 않아요.
- 사이트마다 자동화 이용 규칙이 있다면 그건 직접 지켜 주세요.

## 개발자라면

동작 방식, 빌드, 테스트, 보호 장치, 릴리스: [DEVELOPING.md](DEVELOPING.md) (영어)
라이선스: AGPL-3.0-only, [트리나 AX](../README.ko.md) 나머지와 같아요.
