# 사무실 모드: 설치 가이드 (맥 미니 한 대 + 데스크 PC)

[English](OFFICE.en.md) · 이 문서는 ZIP에 함께 들어가는 오프라인 운영 안내입니다.

작은 사무실·매장·학원·병원 등에서 **맥 미니 한 대**가 Trina AX를 돌리고, **여러 윈도우 데스크 PC**가 Edge로 접속하는
구성 예입니다(처리 용량 실측 보장 아님). 중계 서버(`<팀>.trina.app`)도, 운영 설치(역할 계정)도 필요 없습니다.

- AI는 대표님(팀장)의 **Claude 구독**으로 돕니다. 두 가지 방식이 있습니다(8장):
  - **권장: 구독 토큰**(`claude setup-token`으로 만든 구독 토큰, 설치 때 `--claude-token-file`). 토큰은 서버만 갖고
    (`~/TeamAX/config/claude-oauth-token`, 600), AI 엔진은 턴마다 바뀌는 가짜 토큰으로 맥 안의 모델 프록시하고만 말합니다.
    엔진은 **이 맥의 Claude 로그인을 볼 수 없습니다.**
  - **이 맥의 Claude 로그인**(토큰 파일 없이 설치했을 때). 엔진의 네트워크는 맥 안의 프록시 하나뿐이고 프록시는
    `api.anthropic.com`·`platform.claude.com`으로만 연결해 주지만, 엔진 잠금과 샌드박스가 둘 다 뚫리면 그 턴은 이 맥의
    Claude 로그인을 읽을 수 있습니다.
  - **게스트는 AI를 쓸 수 없습니다.** 사무실 모드는 팀 전체 AI가 이 맥의 Claude 로그인으로 돌기 때문에, 게스트(팀 밖에서 방이나
    프로젝트 한 곳에 초대한 사람)에게는 AI를 줄 수 없습니다. 관리자 설치(.pkg, `sudo`)로 설치하면 팀·개인 AI 연결을 쓸 수 있고,
    게스트도 AI를 쓸 수 있습니다.

  엔진은 개발 모드와 같은 구성입니다: 권한 함수, 엔진 잠금(lockdown), macOS 샌드박스(`engine.sb`). DEV 배너는 나오지
  않고, Codex는 쓰지 않습니다.
- **기본 경로: 인터넷 주소** (예: `https://team.example.com`). 데스크는 Edge로 이 주소를 열기만 하면 됩니다
  (**인증서 설치 없음**, 사무실 밖·휴대폰에서도). 맥 미니의 `cloudflared`(Cloudflare Tunnel)가 바깥으로 연결을 열어
  두므로 공유기 포트 열기·고정 IP가 필요 없습니다. 자세히: [9장 인터넷 주소](#9-인터넷-주소-cloudflare-tunnel).
- **사무실 안 대체 경로**: `https://<맥 IP>:8443`. 인터넷이 끊겨도 로컬 파일을 볼 수 있습니다. 클라우드 AI에는 인터넷이 필요합니다. 인증서는 맥이 처음 한 번 만드는 **사무실 전용
  인증 기관(CA)**이 서명하고, 이 경로를 쓰는 데스크만 이 CA를 **한 번** 설치합니다.
- 관리자 암호(sudo) 없이 설치됩니다. 모든 것이 `~/TeamAX`에 들어갑니다.
- 같은 내용의 인쇄용 PDF: `Trina-AX-사무실모드-설치가이드.pdf`(빌드해 포함한 ZIP에만 있음; 없으면 이 문서의 절차를 따르세요. 한 팀용 사본은 부록 A).

> English summary: one Mac runs Trina AX as the signed-in user with that Mac's Claude Code login (dev mode's engine
> setup, no DEV banner, no Codex). Main path: an internet address (`https://app.example.com`) through a Cloudflare
> Tunnel: the bundled cloudflared runs as a second LaunchAgent and delivers it to the loopback app port; desks just
> open it (public certificate, nothing to install). The address is made on the owner's Mac with
> `bun scripts/office/public-address.ts set <name> --cert <cloudflared cert.pem>` and given to the Mac with
> `office-install.sh --public-host <name> --tunnel-token-file <file>` or later `teamax public-address set|off|status`.
> In-office fallback: `https://<mac IP>:8443` after installing the office CA once (thumbprint from the desk card
> printed on the Mac, `teamax card`). The first-run setup is refused over the internet. No sudo, no relay. Bundle:
> `bun run build:office`; control: `~/TeamAX/teamax`. The latest release is on GitHub Releases and on the Trina update feed
> (`https://updates.trina.app`, live since 2026-10-29). The Mac checks `<feed>/office/<channel>.json` nightly;
> `teamax update now` installs at once (section 6). The Mac desktop app is the signed DMG on GitHub Releases (since 0.5.6).

## 1. 준비물

| | |
|---|---|
| 맥 미니 | macOS 13 이상(Apple Silicon 또는 Intel). **Trina AX 전용**으로 두고 개인 자료·다른 프로그램을 두지 마세요 |
| FileVault | 켜 두세요(시스템 설정 → 개인정보 보호 및 보안 → FileVault). 민감한 자료가 디스크에 암호화되어 저장됩니다 |
| Claude Code | 맥 미니의 그 사용자 계정에 설치. **권장**: 대표님이 아무 맥에서나 `claude setup-token`으로 만든 토큰을 한 줄짜리 파일(`claude-token.txt`)로 가져오기(2장). 토큰 없이 설치하면 이 맥에서 구독 계정으로 로그인되어 있어야 합니다 |
| 네트워크 | 인터넷 연결(유선 권장). 사무실 안 대체 경로도 쓰려면 공유기에서 맥 미니 주소를 **고정(DHCP 예약)** |
| 인터넷 주소 | 설치 담당자 맥(Cloudflare에 로그인하는 맥)에서 미리 만든 **연결 토큰 파일**(`team.example.com.tunnel-token`, [9장 ①·②](#9-인터넷-주소-cloudflare-tunnel)). 공유기 설정은 필요 없음 |
| zip 파일 | `TrinaAX-office-<버전>-mac.zip` (USB·AirDrop로 맥 미니의 `다운로드` 폴더에) |
| 데스크 | 윈도우 10/11 + Edge. 데스크마다 직원 윈도우 계정으로 하면 됩니다(관리자 암호 필요 없음) |
| 그 밖에 | 프린터(데스크 카드 1장), 외장 디스크(주 1회 보관용), 가능하면 UPS |

맥 미니에는 Go·Node·Homebrew·GitHub 접근이 **필요 없습니다**. zip에 런타임 도구가 들어 있습니다. Claude Code는 별도 설치해야 합니다. 받은 ZIP의 `app/versions.json`에 있는 `claude-code` 버전을 사용하세요. 프로젝트 폴더 동기화는 Apple Command Line Tools의 git을 씁니다. 없으면 설치 프로그램이 한 줄(`xcode-select --install`을 실행하라는 안내)만 보여 주고 계속합니다. 그때 동기화만 꺼지고 나머지는 그대로 됩니다.

## 2. 맥 미니 설치 (15분)

맥 미니에서 **AI가 쓸 Claude 로그인이 있는 그 사용자**로 로그인한 뒤, 터미널을 열고 한 줄씩 붙여 넣습니다.

Claude Code가 없으면 `curl -fsSL https://claude.ai/install.sh | bash -s 2.1.333` 후 터미널을 다시 엽니다(이 소스의 검증 버전; 받은 ZIP의 `app/versions.json`이 다르면 그 버전 사용). 기본 local-login은 전용 Mac 사용자로 `claude`를 실행해 허용된 계정으로 로그인합니다. 구독이 팀 사용을 자동 허가하지 않으므로 계정·요금제의 약관을 확인하세요.

**권장: 구독 토큰.** 대표님이 아무 맥에서나 `claude setup-token`을 실행하고(브라우저에서 구독 계정으로 승인) 나온
`sk-ant-oat01-…` 한 줄을 파일 `claude-token.txt`에 넣어 AirDrop·USB로 맥 미니의 `다운로드`에 둡니다. 아래 설치 명령에
`--claude-token-file ~/Downloads/claude-token.txt`를 붙이면 이 맥에서 Claude에 로그인할 필요가 없고, AI 엔진이 이 맥의
Claude 로그인을 볼 수 없습니다(8장). 설치 뒤 파일은 지웁니다(`~/TeamAX/config/claude-oauth-token`에 600으로 복사됨).

토큰 없이 설치하려면 먼저 이 맥에서 로그인합니다:

```sh
claude auth status
```
확인: `"loggedIn": true`. 아니면 `claude` 실행 → `/login` → 구독 계정으로 로그인.

연결 토큰 파일(9장)을 AirDrop·USB로 맥 미니의 `다운로드` 폴더에 받아 둔 뒤:

```sh
# 최신 릴리스에서 받은 정확한 버전으로 VERSION을 바꾸세요.
OFFICE_ZIP="$HOME/Downloads/TrinaAX-office-VERSION-mac.zip"
shasum -a 256 "$OFFICE_ZIP"
# 같은 릴리스의 SHA256SUMS와 일치하는지 확인한 뒤 풉니다.
ditto -x -k "$OFFICE_ZIP" "$HOME/Downloads"
OFFICE_DIR="${OFFICE_ZIP%-mac.zip}"
bash "$OFFICE_DIR/office-install.sh" --check-only
bash "$OFFICE_DIR/office-install.sh" \
  --public-host team.example.com --tunnel-token-file ~/Downloads/team.example.com.tunnel-token \
  --claude-token-file ~/Downloads/claude-token.txt
rm ~/Downloads/team.example.com.tunnel-token ~/Downloads/claude-token.txt
```
(토큰 없이: 마지막 옵션과 `claude-token.txt`를 뺍니다. 이미 설치한 맥을 나중에 바꾸기:
`~/TeamAX/teamax configure --claude-token-file <파일> && ~/TeamAX/teamax restart`. 되돌리기: `--claude-auth local-login`.)
체크섬은 손상 확인이며 독립적인 진위 증명은 아닙니다. 최신 릴리스와 SHA256SUMS를 함께 확인하세요.
확인: 마지막에 `=== 설치 끝 / installed: <버전> ===`, 그 위에 `https://team.example.com 답함 / answers`,
**인터넷 주소**, 사무실 안 대체 경로(**데스크 주소** `https://192.168.x.x:8443`, **인증서 받는 곳**
`http://192.168.x.x:8442`, **인증서 지문**), **첫 설정 링크**가 나오고, 첫 설정 페이지가 맥 미니의 브라우저에 열립니다.
토큰은 `~/TeamAX/config/tunnel-token`(600)에 복사되므로 받은 파일은 지웁니다. 인터넷 주소 없이 설치하려면 두 옵션을
빼면 됩니다(나중에 `teamax public-address set`).

설치기가 하는 일: macOS·프로세서·Claude 로그인(구독 토큰이면 토큰 형식)·포트·토큰 확인 → `~/TeamAX/app`에 프로그램 복사 →
HTML을 PDF로 바꾸는 헤드리스 브라우저(Chrome for Testing `chrome-headless-shell`, 약 105 MB, 번들의 목록
`app/scripts/system/packages.json`이 고정한 버전과 SHA-256)를 서버를 멈추기 전에 `~/TeamAX/browser/`에 받아 실행해 보기(이 맥
사용자 소유, 최대 8분. 받지 못하면 HTML→PDF 없이 계속하고, 설치 프로그램이 다음에 돌 때(다음 업데이트나 다시 설치) 다시 시도) →
같은 방식으로 **문서 도구**(LibreOffice, 문서용 Python·Node 라이브러리, srt, 한글·한자 글꼴 Noto CJK; 약 450 MB를 받아 디스크 약
1.4 GB, 이 맥에서 첫 설치 약 2분 30초)를 `~/TeamAX/kit/`에 받기(아래 "문서 도구") → 설정
`~/TeamAX/config/office.env` → LaunchAgent `app.team-ax.office` 시작 → 서버가 답할 때까지 기다림 → 인터넷 주소가 있으면
두 번째 LaunchAgent `app.team-ax.office.tunnel`(번들의 `cloudflared`) 시작 → 주소·지문·링크 출력.
`--check-only`를 붙이면 확인만 하고 아무것도 바꾸지 않습니다. 포트가 다른 프로그램에 잡혀 있으면 설치 전에 멈추고
`--lan-port`·`--app-port`·`--helper-port`로 다른 번호를 고르라고 알려 줍니다.

**이 맥 사용자의 `~/.claude.json`에 MCP 서버가 있으면**(토큰 없이 설치할 때만): 이 방식에서는 서버가 시작할 때와 AI 답마다
그 파일의 MCP 설정(사용자·프로젝트의 MCP 서버, `.mcp.json` 승인, Claude CLI가 두는 그 파일의 사본)을 비웁니다(8장). 그래서
설치기가 지울 것을 이름과 개수로 보여 주고(`--check-only`도 같음) **새 설치를 멈춥니다**. 고르세요.
- 남기기: 구독 토큰(`--claude-token-file`)으로 설치합니다. 이 방식의 서버는 `~/.claude.json`을 읽지도 바꾸지도 않습니다. 또는
  Trina AX만 쓰는 다른 맥 사용자로 설치합니다.
- 지우기: `--remove-claude-mcp`를 붙여 다시 실행합니다. 설치기가 서버를 켜기 전에 사본을 `~/TeamAX/config/claude-mcp-backups/`
  (이 맥 사용자만 읽음)에 두고, 사본을 못 두면 거기서 멈춥니다.

이미 설치된 맥과 자동 업데이트는 멈추지 않고, 이 버전부터 서버가 지우기 전에 사본을 둡니다(`office-uninstall.sh`로 프로그램을
지운 뒤 다시 설치하면 새 설치로 봅니다). 처음 무언가를 지운 뒤에는 소유자가 관리자 › 홈에서 한 번 안내를 봅니다(무엇을 왜
지웠는지, 사본 위치, `--claude-token-file`로 바꾸는 방법). 확인·사본·되돌리기:
`~/TeamAX/teamax claude-mcp check | backups | restore <사본>`(8장).

> **앱 포트(`--app-port`)를 바꿨다면**: Cloudflare 터널도 그 포트를 가리켜야 합니다. 설치 담당자 맥에서
> `bun scripts/office/public-address.ts set team.example.com --port <새 포트> --cert <cert 파일>`을 한 번 더 실행하세요
> (맥 미니는 다시 할 일이 없음). 안 하면 인터넷 주소가 **502**를 내고, 설치기·`teamax public-address status`가 이 명령을
> 그대로 알려 줍니다. 지금 앱 포트: `teamax public-address status`의 `app port`.

### 이 맥이 꺼지지 않게 (한 번, 관리자 암호 필요)

```sh
sudo pmset -a sleep 0 disksleep 0 womp 1 autorestart 1
```
확인: `pmset -g | grep -E ' sleep|autorestart'` → `sleep 0`, `autorestart 1`. (화면 꺼짐은 괜찮습니다.)

- **방화벽**: macOS 방화벽이 켜져 있으면 "bun이 들어오는 연결을 허용하겠습니까?" → **허용**. 설치기가 방화벽이 켜져 있으면
  미리 허용하는 명령도 보여 줍니다.
- **공유기 DHCP 예약**(사무실 안 대체 경로를 쓸 때): 맥 미니의 IP(설치기가 보여 준 주소)를 공유기 관리 화면에서
  고정합니다. 대체 경로의 Edge 앱과 로그인은 그 IP에 묶여 있어서, IP가 바뀌면 대체 경로를 쓰는 데스크만 다시 로그인하고
  앱을 다시 설치해야 합니다. 인터넷 주소는 맥 미니의 IP와 상관없습니다.

### 데스크 카드 인쇄

```sh
~/TeamAX/teamax card
```
열린 페이지를 인쇄(⌘P)합니다. 카드에는 인증서 받는 곳, **인증서 지문**, 데스크 주소가 있습니다. 이 카드는 맥 미니에서 만든
것이라 네트워크로 바뀔 수 없습니다. 데스크 직원은 인증서를 설치하기 전에 **이 카드의 지문과** 비교합니다.

## AI 에이전트로 설치하기

다운로드·확인·설치는 이 맥의 AI 코딩 에이전트(Claude Code, Codex)에게 맡길 수 있습니다. 아래 프롬프트를 복사해 넣으세요.

```text
이 맥에 Trina AX를 사무실 모드로 설치해 줘. https://github.com/trina-app/trina-ax/blob/main/docs/OFFICE.md 를 따라 해.
- 먼저 Claude Code가 설치되어 있고 로그인되어 있는지 확인해("claude auth status"). 아니면 멈추고 나에게 알려 줘.
- 최신 GitHub 릴리스에서 정확한 TrinaAX-office-<버전>-mac.zip과 SHA256SUMS를 받아 체크섬을 비교하고, 푼 다음 office-install.sh --check-only, 그다음 office-install.sh를 실행해.
- 소스에서 빌드하지 마. sudo를 쓰지 마.
- 설치기가 ~/.claude.json의 MCP 설정을 지운다고 하면, --remove-claude-mcp나 --claude-token-file을 쓰기 전에 멈추고 나에게 물어봐.
- owner 계정은 만들지 마. 설정 링크와 토큰을 이 채팅에 보여 주지 마.
- 마지막에 "~/TeamAX/teamax status"를 실행하고 결과를 요약해 줘. 설치기가 로컬 설정 링크를 어디에 보여 줬는지 알려 줘.
```

owner와 팀은 설정 화면에서 직접 만드세요.

## 3. 첫 설정 (팀장 계정)

맥 미니에 열린 페이지(`http://localhost:47830/setup?token=…`; 다시 보려면 `~/TeamAX/teamax setup-link`)에서:
(첫 설정은 **맥 미니에서**(또는 사무실 안 대체 경로의 데스크에서)만 됩니다. 인터넷 주소는 첫 설정 전에도 **로그인 화면만**
보여 주고, 설정 요청은 토큰이 맞아도 거부합니다.)

1. **팀 이름**: 예) `OO사무실`.
2. **팀 언어**: **한국어** (브라우저가 한국어면 처음부터 한국어로 열립니다). 팀원 화면과 AI 답변의 기본 언어입니다.
3. **팀장 계정**: 대표님 이름, 아이디, 비밀번호(8자 이상, 아이디와 같으면 안 됨). 이 계정이 팀원·폴더 권한을 관리합니다.

확인: 홈 화면이 열리고 오른쪽 위에 대표님 이름이 보입니다.

첫 주는 **권한 → AI 연결 → 팀원 초대 → 첫 스킬 → 첫 백업** 순서입니다. 먼저 관리자 → 폴더 권한에서 그룹별 접근을 두 계정으로 확인하고, 이 Mac의 허용된 Claude 연결로 가상 자료 질문을 시험하세요. 새 팀은 구독 하나를 팀 전체가 쓰는 구독 공유가 팀장이나 관리자가 켜기 전까지 **꺼짐**이며(AI 연결 방법은 팀이 직접 고르고, API 키가 맨 위에 있습니다), 저장된 선택은 유지됩니다. 관리형 연결의 연결별 동의도 필요하고, 소프트웨어 설정은 제공사 약관상 허가가 아닙니다. office local-login은 이 Mac의 CLI 연결을 사용합니다.

그다음 **관리자 → 멤버**에서 데스크마다 **초대 링크**를 만듭니다(메일 발송 없음, 링크 복사). 맥 미니에서 만들면 링크는
인터넷 주소(`https://team.example.com/invite/…`; 인터넷 주소가 없으면 데스크 주소 `https://192.168.x.x:8443/…`)로
나옵니다. 메신저 등으로 각 데스크에 전달합니다.
초대 대신 **직접 추가**도 됩니다: 임시 비밀번호 칸에 외우기 쉬운 비밀번호(예: `tiger4271`)가 미리 들어 있고, 그대로 쓰거나 직접 정할 수 있습니다(8자 이상). 처음 로그인하면 새 비밀번호만 정하면 되고(임시 비밀번호를 다시 묻지 않음), 임시 비밀번호는 48시간 뒤 쓸 수 없습니다.

초대 뒤 팀장으로 파일 화면에서 `skills/회의-정리/SKILL.md`를 만들고 아래 내용을 저장하세요. 팀 스킬 변경 확인이 나오면 내용을 검토하고 승인합니다.

```md
---
name: 회의-정리
description: 허용된 회의록에서 결정과 할 일을 정리합니다.
---
읽을 수 있는 회의록만 사용하세요. 결정 사항과 담당자·기한을 표로 정리하세요.
없는 담당자나 날짜를 만들지 말고 확인 필요로 표시하세요.
출처 파일을 적고 사람이 검토할 초안을 users/<내 아이디>/에 저장하세요.
```

가상 회의록으로 새 채팅에서 `/` 목록의 스킬을 골라 결과와 출처를 확인합니다. 마지막으로 `~/TeamAX/teamax backup`과 5장의 암호화 보관본을 만들고 복구를 연습하세요.

## 4. 데스크 PC 연결 (PC마다 2분)

### 기본: 인터넷 주소

1. Edge에서 `https://team.example.com` (카드 맨 위의 인터넷 주소). 확인: 경고 없이 자물쇠, 로그인 화면.
2. Edge 오른쪽 위 **⋯ → 앱 → 이 사이트를 앱으로 설치** → 설치.
3. 받은 초대 링크를 Edge에서 열어 가입. 확인: 채팅에서 "안녕하세요"를 보내면 답이 옵니다.

인증서 설치는 필요 없습니다(Cloudflare의 공인 인증서). 집·휴대폰에서도 같은 주소입니다.

### 사무실 안 대체 경로 (인터넷이 끊겼을 때)

인터넷이 끊겨도 쓰려는 데스크만 아래를 한 번 해 둡니다. 로그인은 주소마다 따로입니다(앱도 주소마다 하나).

### ① 인증서 설치 (처음 한 번)

1. Edge 주소창에 카드의 **인증서 받는 곳**을 `http://`까지 그대로 입력: `http://192.168.x.x:8442`
   (Edge가 https로 바꿔 열려다 실패하면 `http://`를 다시 확인하세요.)
2. **윈도우용 인증서 받기(.cer)**. Edge가 "안전하게 다운로드할 수 없습니다"라고 하면 **⋯ → 유지**(이 페이지가 http라서
   나오는 안내입니다).
3. 받은 파일을 엽니다 → 인증서 창 **자세히** 탭 → **지문**. 값이 **카드의 지문과 같은지** 확인합니다(대소문자·띄어쓰기 무시,
   전체 지문). **다르면 설치하지 말고** 대표님께 알립니다.
4. **일반** 탭 → **인증서 설치…** → **현재 사용자** → 다음 → **모든 인증서를 다음 저장소에 저장** → 찾아보기 →
   **신뢰할 수 있는 루트 인증 기관** → 확인 → 다음 → 마침.
5. "보안 경고" 창의 지문이 카드와 같으면 **예**.

더 안전한 방법: 맥 미니의 `~/TeamAX/tls/ca.cer`를 **USB**로 복사해 데스크에서 바로 열면 1~2단계가 필요 없습니다(네트워크를
거치지 않음). 3~5단계는 같습니다. 한 PC를 여러 윈도우 계정이 쓰면 계정마다 4~5단계를 하거나, PC 관리자가 4단계에서
**로컬 컴퓨터**를 고릅니다(이때는 보안 경고 창이 나오지 않으므로 3단계 확인이 꼭 필요합니다).

### ② Edge 주소

Edge를 **모두 닫았다가** 다시 열고 카드의 데스크 주소 `https://192.168.x.x:8443`. 확인: 주소창에 경고 없이 자물쇠가
보이고 로그인 화면이 나옵니다.

### ③ 앱으로 설치

Edge 오른쪽 위 **⋯ → 앱 → 이 사이트를 앱으로 설치** → 설치. 바탕화면·작업 표시줄에 Trina AX 아이콘이 생기고 별도 창으로
열립니다. (Chrome: ⋮ → 전송, 저장, 공유 → 페이지를 앱으로 설치)

### ④ 초대 링크로 가입

받은 초대 링크를 Edge에서 엽니다 → 이름·아이디·비밀번호 → 가입. 다음부터는 바탕화면 아이콘으로 열고 로그인합니다.
확인: 채팅에서 "안녕하세요"를 보내면 답이 옵니다.

데스크 직원용 안내(인쇄용): `Trina-AX-윈도우-데스크-가이드.pdf`(빌드해 ZIP에 포함한 경우; 없으면 이 장과 7장의 절차 사용): Edge 앱 설치,
데스크톱 앱, 문제 해결(530, 로그인, 비밀번호 재설정 링크, 캐시), 하지 말 것. 데스크는 **Edge 앱이 기본**이고, 데스크톱 앱
(`Trina-AX-Setup-<버전>-win-x64.exe`)은 AI가 웹사이트를 직접 열어야 하는 자리에만 설치합니다([부록 C](#부록-c-윈도우-데스크톱-앱-키트)).

## 5. 매일 운영

**꺼지지 않게**
- Trina AX는 맥 미니 사용자가 **로그인해 있는 동안** 돌고, 멈추면 스스로 다시 켜집니다. 화면이 잠겨 있어도 됩니다.
  **로그아웃하지 마세요.**
- 정전·재시동 뒤: FileVault가 켜져 있으면 맥 미니 앞에서 **암호를 한 번** 입력해야 합니다(그러면 Trina AX가 스스로 켜집니다).
  FileVault와 자동 로그인은 함께 쓸 수 없습니다. 민감한 자료가 있으므로 FileVault + 암호 한 번을 권장합니다.
- 상태 보기: `~/TeamAX/teamax status` (확인: `running`, 주소마다 `answers`).

**백업**
- **매일 밤 자동 백업**(14일 보관)이 맥 미니 디스크에 생깁니다: `~/TeamAX/data/backups/`(DB)와
  `~/TeamAX/team/.system/backups/`(팀 폴더). 관리자 → 시스템 → 백업에서 보고 "지금 백업"을 누를 수 있습니다.
  터미널: `~/TeamAX/teamax backup`.
- **맥 미니가 고장·도난되면 같은 디스크의 백업도 사라집니다.** 그래서 외장 디스크에 하나 더 둡니다:
  1. **Time Machine (권장, 자동)**: 외장 디스크를 꽂고 시스템 설정 → 일반 → Time Machine → 백업 디스크 추가 →
     **백업 암호화** 켜기. `~/TeamAX` 전체(인증서 포함)가 매시간 백업됩니다.
  2. **암호화 보관본 (주 1회, 다른 맥으로 옮길 때도 이것)**:
     ```sh
     ~/TeamAX/teamax archive /Volumes/<디스크 이름>/teamax-$(date +%F).age
     ```
     암호(8자 이상)를 두 번 묻습니다. 확인: `보관본을 만들었어요 … 암호화됨`. 암호를 잊으면 열 수 없습니다.
- **보관본 되돌리기**: `~/TeamAX/teamax restore-archive <파일> --replace`(지금 자료는 `*.before-restore-*`로 옆에 남음).
  되돌리면 **모든 로그인이 끝납니다**: 대표님과 데스크 모두 다시 로그인합니다. 보관본을 만든 뒤 로그아웃했거나 비밀번호를
  바꾼 로그인이 되살아나지 않게 하려는 것입니다. 아직 안 쓴 초대·재설정 링크도 없어지므로 관리자 → 멤버에서 새로 만드세요.

## 6. 업데이트 (GitHub Releases에서 수동 설치)

현재 버전은 [최신 릴리스](https://github.com/trina-app/trina-ax/releases/latest)에서 확인하세요. [GitHub Releases](https://github.com/trina-app/trina-ax/releases/latest)와
트리나 업데이트 피드(`https://updates.trina.app`, 2026-10-29부터 운영)에서 배포합니다. 사무실 맥은 팀의 업데이트 시간
(관리자 › 팀 설정 › 자동 업데이트 시간, 팀 시간대, 비우면 03:00–05:00)에 `<피드>/office/<채널>.json`을 확인해 새 버전을
설치합니다. 리눅스 서버와 같은 설정 하나입니다. 업데이트 에이전트는 15분마다 깨어나고, 그 시간 밖이면 네트워크 없이 바로
끝납니다. 바로 설치하려면 `teamax update now`를 실행하세요.
손으로 설치하려면 릴리스의 체크섬·서명을 확인한 사무실 ZIP을 받아 설치기를 다시 실행하세요. 기존 설치를 먼저 백업하고
압축 파일과 폴더 이름이 다운로드한 버전과 일치하는지 확인하세요. 아래 VERSION은 받은 릴리스 버전으로 바꾸세요:

```sh
cd ~/Downloads
ditto -x -k TrinaAX-office-VERSION-mac.zip .
bash ./TrinaAX-office-VERSION/office-install.sh
~/TeamAX/teamax update status
```

설치기는 기존 데이터·팀 폴더·설정을 유지하며 앱을 교체합니다. 인증서가 바뀐 경우 데스크 카드를 다시 확인하세요.
Mac 데스크톱 앱(서명·공증된 DMG, 0.5.6부터)과 Windows 설치 파일은 GitHub Releases에서 따로 받습니다.

### 피드 업데이트의 동작

아래는 피드 업데이트의 동작입니다. Trina 공개 피드(`https://updates.trina.app`)는 2026-10-29부터 이 경로로 사무실 맥 ZIP과 윈도우 설치 파일을 제공합니다.

자동 업데이트가 하는 일 (`server/src/office/update.ts`, 기록 `~/TeamAX/logs/update.log`, 상태 `~/TeamAX/update/state.json`):
1. 채널(stable 기본, beta)의 릴리스 정보를 받아 **서명**(Ed25519, 서명 키는 해당 배포 운영자만 보유, 공개 키는 프로그램 안)과
   채널을 확인합니다. **더 오래된 버전으로는 절대 내려가지 않고**, 릴리스가 정한 최소 버전보다 오래된 설치는 "손으로 한
   번 설치하세요"라고만 알립니다. 새 stable 릴리스는 **단계적으로** 갑니다: 게시된 뒤 첫날 약 10%, 둘째 날 약 50%, 셋째
   날부터 모든 사무실이 밤 업데이트로 받습니다(리눅스 서버와 같은 규칙, 이 맥의 설치 id로 차례가 정해짐). 차례를 기다리는
   동안 `teamax update status`의 새 버전 줄에 "이 맥 차례"가 보입니다. beta 채널과 `teamax update now`·"지금 업데이트"는
   기다리지 않습니다.
2. zip을 받아 크기·SHA-256을 확인하고 풉니다. 새 zip의 설치 프로그램이 먼저 점검만 합니다(`--check-only`).
3. 진행 중인 답변이 끝나기를 기다리고, 데이터베이스를 백업합니다(백업 목록에 `업데이트 전`). 밤 업데이트는 답변을 끊지
   않습니다: 업데이트 시간이 끝날 때까지(한 번에 최대 1시간) 기다렸다가 그래도 답변이 돌고 있으면 다음 기회로 미룹니다.
   사흘 동안 미뤄지면 그다음 업데이트 시간에 최대 10분만 기다리고 설치합니다. `지금 업데이트`는 최대 10분 기다립니다. 서버가
   최근에 답변 수를 적지 않았으면(`status/status.json`이 2분보다 오래됨) 서버가 켜져 있는 동안 답변이 도는 것으로 봅니다.
4. 새 zip의 설치 프로그램으로 설치합니다(`office-install.sh --update`: 서버와 cloudflared를 멈추고, 이전 프로그램은
   `app.previous`, 새 프로그램을 `app`으로, 다시 시작). 새 zip의 패키지 목록(`app/scripts/system/packages.json`)이 HTML을
   PDF로 바꾸는 헤드리스 브라우저(`chrome-headless-shell`)의 새 버전을 고정하면, 서버를 멈추기 **전에** 그 버전을 받아
   SHA-256을 확인하고 한 번 실행해 봅니다(최대 4분: 업데이트는 설치 프로그램을 10분 뒤 멈추고 되돌리므로). 서버를 멈춘 뒤에는
   다운로드하지 않고 `~/TeamAX/browser/chrome-headless-shell/current`만 옮기며, 바로 앞 버전은 다음 전환 때까지 남깁니다. 받지
   못하거나 실행되지 않으면 경고만 하고 옛 브라우저로 계속합니다: 업데이트를 실패시키거나 되돌리지 않습니다. 같은 버전이면
   아무것도 받지 않습니다.
   문서 도구도 같습니다: 목록이 새 LibreOffice(보안 수정)나 라이브러리를 고정하면 서버를 멈추기 전에 받아 확인하고(최대 5분),
   바뀌지 않은 부분은 지금 도구에서 복사만 하며(디스크를 더 쓰지 않음), 멈춘 뒤 `~/TeamAX/kit/current`만 옮깁니다. 사용자가 할
   일은 없습니다.
5. 새 버전이 `http://127.0.0.1:<앱 포트>/api/health`에 그 버전으로 답하고 15초 뒤에도 답해야 성공입니다. 2분 30초 안에
   답하지 않거나 곧 멈추면 **이전 버전으로 저절로 되돌립니다**(`app` → `app.failed`, `app.previous` → `app`, 다시 시작).
   되돌린 버전은 밤마다 다시 시도하지 않습니다(`teamax update now`로만).
   **되돌릴 수 없는 경우(QA TC-335):** 새 버전이 데이터베이스를 이전 버전이 읽지 못하는 단계(schema reader level)로 바꿨다면
   이전 버전은 시작할 수 없습니다(종료 코드 75). 그래서 새 설치 프로그램은 그 `app.previous`를 `app.unreadable`로 옮기고,
   업데이트는 되돌리지 않고 새 버전을 한 번 더 시작합니다. 0.4.0처럼 이 기능이 없는 이전 버전의 업데이트 에이전트는 되돌리려다
   `app.previous`가 없어서 멈추고(새 버전은 그대로), 서버를 멈춘 채로 끝납니다. 그러면 15분 안에 새 버전의 업데이트 에이전트가
   서버를 다시 시작합니다(`update/heal.json`). 서버 감독(`office.js run`)도 75로 끝난 서버를 다시 띄우지 않습니다: 읽을 수 있는
   새 버전이 `app.failed`에 있으면 그 버전으로 앞으로 가고, 없으면 한 줄 안내를 남기고 멈춥니다.
   **큰 데이터베이스:** 새 버전이 데이터베이스를 바꿔야 하면(마이그레이션) 먼저 사본을 만들고(`data/backups/pre-migrate-*.db`)
   마이그레이션을 적용한 뒤에 시작합니다. 데이터베이스가 몇 GB면 몇 분에서 수십 분 걸릴 수 있습니다. 그동안 새 버전은
   `/api/health`에 503 "migrating"(진행: 남은 마이그레이션, 복사 중이면 복사한 MB)으로 답하고, 업데이트는 그 답이 오는 동안
   기다립니다: 전환 뒤 최대 **60분**(리눅스 서버의 부트스트랩 `--migrate-timeout`과 같은 한도), 끝난 뒤 다시 2분 30초.
   60분이 지나도 계속 "migrating"이면 되돌립니다. 진행은 `update.log`에 1분마다 남고, `teamax status`의 "this Mac" 줄에도
   보입니다. 단, 업데이트를 돌리는 것은 **설치되어 있던(이전) 버전**의 업데이트 에이전트입니다. 이 기능이 없는 버전에서 올라가는
   첫 업데이트만 새 설치 프로그램이 기다리는 약 4분 + 2분 30초 안에 끝나는 마이그레이션만 통과하고, 그보다 길면 되돌립니다.
   이 경우 업데이트 시간에 맥 미니에서 새 zip의 `office-install.sh`를 손으로 실행하세요(손으로 하는 설치는 최대 60분 기다림).
   이 동안 **사무실 안 대체 경로(데스크 주소 `https://192.168.x.x:8443`, TLS)로 붙는 데스크는 업데이트 안내 대신 "연결이
   거부됨"(connection refused)을 봅니다**: 그 포트는 서버가 다 시작한 뒤에야 열립니다(인증서 받는 곳 `:8442`는 계속
   답함). 기다리는 동안 서버 쪽에서 답하는 것은 `127.0.0.1:<앱 포트>`뿐입니다. 인터넷 주소는 설치 프로그램이 cloudflared를
   다시 켠 뒤부터(자동 업데이트: 약 4분 뒤, 손으로 하는 설치: 다 끝난 뒤) Cloudflare를 거쳐 이 포트로 와서 503
   `The server is updating its database after an update. Try again in a few minutes.`를 받고, 그 전에는 Cloudflare 오류입니다. 데이터베이스가 크면 업데이트는
   업데이트 시간(밤)에 두고, 낮의 `지금 업데이트`는 데스크에 미리 알리세요.
6. 릴리스에 든 **데스크용 윈도우 앱**(설치 파일 + `latest.yml`)을 `data/downloads`에 넣습니다(설정 > 앱 받기에 보이는 곳,
   이전 윈도우 설치 파일은 지움). 데스크의 Trina AX 앱(0.2.0부터)은 시작할 때와 4시간마다 팀 주소의 `/downloads/`를
   확인해 뒤에서 받고, 받은 파일이 서명된 릴리스(같이 넣는 `/downloads/<채널>.json`, 없으면 릴리스 피드)가 가리키는
   파일일 때만 설치할 준비를 합니다(아니면 지우고 설치하지 않음). 묻지 않고 앱을 닫을 때 설치되고, 컴퓨터를 한동안
   쓰지 않고 잃을 것(올리는 중인 파일, 쓰던 글, 녹음, 앱 안 브라우저의 페이지)이 없으면 저절로 다시 시작해 보던 화면으로
   돌아옵니다(메뉴의 "업데이트 준비됨 — 다시 시작"으로 바로 할 수도 있음). 0.1.0 데스크 앱은 자동 업데이트가 없으니 한 번만
   설정 > 앱 받기에서 새 앱을 받아 설치합니다. Developer ID로 서명된 맥 앱(dmg)도 같은 방식이고, 앱을 닫은 직후 다시 열어도
   설치가 끝난 새 버전으로 열립니다. dmg에서 바로 실행한 맥 앱은 스스로 바뀌지 못해 "응용 프로그램으로 옮기기" 한 줄만
   보여 줍니다(docs/decisions/20261116-quiet-desktop-updates.md).

업데이트는 `data/`, `team/`, `tls/`, `config/`를 건드리지 않습니다. 데스크 로그인도 그대로입니다.

**웹에서도 업데이트를 관리할 수 있습니다.** 팀장·관리자는 어느 데스크에서나(윈도우 앱·Edge·집) 웹의
**관리자 > 시스템 > 자동 업데이트**에서 현재 버전, 채널, 다음 확인 시각, 마지막 결과를 보고 **지금 업데이트**(비밀번호를 한
번 더 입력)와 **자동 업데이트 끄기/켜기**를 누릅니다. 진행 단계(다운로드 중 → 설치하고 서버를 다시 시작하는 중 → 새 버전
확인)가 보이고, 서버가 다시 뜨면 화면이 스스로 다시 연결되어 새 버전으로 바뀝니다. 새 버전이 나오면 팀장·관리자에게만
화면 위에 "새 버전 x.y.z이 있어요 — 지금 업데이트 · 팀의 업데이트 시간 03:00-05:00(Asia/Seoul)에 자동으로 설치돼요" 띠가 보입니다(닫으면 그 버전은 다시
안 보임, 팀원에게는 안 보임). 웹 서버는 설치를 직접 하지 않습니다: 요청 파일(`update/request.json`)을 쓰고 업데이트
에이전트를 깨울 뿐이고, 설치는 에이전트가 합니다(서버는 `app/`을 건드리지 않음). 같은 일을 맥 미니 터미널에서:
```sh
~/TeamAX/teamax update status            # 버전·채널·업데이트 시간(팀 시간대)·다음 확인·마지막 결과
~/TeamAX/teamax update check             # 지금 확인만 (설치하지 않음)
~/TeamAX/teamax update now               # 지금 설치 (터미널 창을 닫아도 계속됨)
~/TeamAX/teamax update pause             # 자동 업데이트 끄기 (resume: 다시 켜기)
~/TeamAX/teamax update channel beta      # 시험판 받기 (stable: 정식판으로)
~/TeamAX/teamax update time 02:30        # 팀의 업데이트 시간 바꾸기(02:30-04:30, 팀 시간대. 02:00-05:00처럼도 됨)
```
`teamax update time`은 관리자 › 팀 설정의 자동 업데이트 시간과 같은 설정을 바꿉니다(0.2.18까지는 이 맥의 시계로 따로
저장했고, 그 값은 팀 설정이 비어 있는 동안만 쓰입니다. 그동안 팀 설정의 칸은 비어 있고, 적용 중인 시간을 자리표시자와 안내로 알려 줍니다). 세 번째 LaunchAgent `app.team-ax.office.update`가 15분마다 이 일을
합니다(맥이 잠들어 있었다면 깨어날 때). 제거
(`office-uninstall.sh`)하면 함께 지워집니다.

### 릴리스 내보내기 (유지보수자, 개발 맥에서)

아래 버전은 과거 예시입니다. 실제 게시에는 승인된 새 릴리스 버전을 사용합니다.
GitHub Actions는 태그로 GitHub Release를 만들고, 피드 게시 설정이 있으면 피드에도 게시한다(`docs/RELEASE-CI.md`). Trina 공개 피드는 2026-10-29부터 운영한다. 아래는 손으로 할 때다.
서명 키는 한 번 만들어 `~/.config/teamax-release/release-key.pem`(600)에만 둡니다(`bun scripts/release/keygen.ts`,
저장소·zip·로그에 넣지 않음). 피드는 Cloudflare R2 버킷 `teamax-updates` 앞의 Worker(`scripts/release/worker.js`,
`bun scripts/release/hosting.ts setup|status`)입니다. 새 버전은 먼저 beta로, 확인한 뒤 stable로:
```sh
bun scripts/release/publish.ts --channel beta --build --version 0.2.1-beta.1
bun scripts/release/publish.ts --channel stable --build --version 0.2.1
```
`--build`는 office zip(`bun run build:office`)과 윈도우 앱(`desktop dist:win`, 키트 아님)을 그 버전으로 만들고, 서명한
릴리스 정보를 파일을 다 올린 뒤 마지막에 올립니다. 이미 만든 파일을 쓰려면 `--office <zip> --windows <exe>`(옆에
`latest.yml`). 채널은 뒤로 가지 않고(더 오래된 버전은 거부), 한 번 올린 파일은 다른 파일로 바꾸지 않습니다.
`--min-from <버전>`: 그보다 오래된 설치는 자동으로 올리지 않음(기본 0.2.0-0).

## 7. 문제 해결

| 증상 | 할 일 |
|---|---|
| 인터넷 주소: Cloudflare 오류 **530 / 1033** | 터널에 연결된 맥 미니가 없음: 맥 미니가 꺼졌거나, 로그아웃했거나, 인터넷이 끊김(또는 토큰이 다른 터널 것). 맥 미니에서 `teamax public-address status`(`cloudflared running`), `teamax logs`(끝에 `tunnel.log`) |
| 인터넷 주소: Cloudflare 오류 **502** | 터널은 연결됐지만 맥 미니의 앱 포트가 아닌 곳을 가리킴(설치 때 `--app-port`를 바꾼 경우) 또는 Trina AX 서버가 멈춤. `teamax public-address status`가 알려 주는 대로: 설치 담당자 맥에서 `public-address.ts set <이름> --port <app port>`; 서버가 멈췄으면 `teamax restart` |
| 답이 안 나오거나 화면이 멈춤 | 관리자 › 시스템 › 상태 점검의 **다시 시작…**: Trina AX 전체를 답변이 끝나면(최대 10분) 또는 지금 바로(소유자만) 다시 시작해요. 맥 미니에서는 `teamax restart` |
| 서버가 돌지만 응답하지 않음 | 감시: 30초마다 `/api/health`를 묻고, 한 번 답한 뒤 10번 내리 답이 없으면(약 5분) 멈춘 것으로 봐요. 그러면 서버를 다시 시작해요(한 시간에 3번까지, `teamax logs`의 `watchdog:` 줄). 그 뒤에는 그대로 두고 상태 점검이 알려요. 서버가 다시 답하면 풀려요. 3번 셈은 메모리에만 있어 `teamax restart`나 재부팅 뒤에는 새로 세요. `office.env`에 `TEAMAX_WATCHDOG_KILL=0`이면 로그에만 남겨요(재시작 필요 없음) |
| 인터넷 주소: 403 "not open to your network" | 허용 목록(`TEAMAX_PUBLIC_ALLOW_FROM`·`TEAMAX_PUBLIC_COUNTRIES`, 9장)에 그 네트워크가 없음 |
| 첫 설정 "인터넷 주소에서 할 수 없어요" | 정상. 맥 미니에서 `teamax setup-link`의 `http://localhost…` 링크로 |
| 데스크: "연결이 비공개로 설정되어 있지 않습니다" | 인증서를 **신뢰할 수 있는 루트 인증 기관**에 넣었는지, Edge를 모두 닫았다 열었는지, 카드의 주소인지 |
| 업데이트 중 데스크 주소(8443): "연결이 거부됨" | 새 버전이 큰 데이터베이스를 바꾸는 중일 수 있음(6장 5단계, 몇 분에서 최대 60분). 맥 미니에서 `teamax status`의 "this Mac" 줄이 "updating its database"면 기다리세요. 진행은 `~/TeamAX/logs/update.log` |
| 데스크: 아예 안 열림 | 같은 네트워크인지, 맥 미니에서 `teamax status`, 맥 방화벽에서 bun 허용, IP가 바뀌지 않았는지(`teamax info`) |
| 맥에 "백그라운드 항목이 추가됨: Trina AX" 알림이 뜸 / 로그인 항목을 바꾼 뒤 서버가 시작되지 않음 | 정상 알림: 서버와 자동 업데이트가 **Trina AX**라는 백그라운드 항목 두 개로 실행됨(시스템 설정 > 일반 > 로그인 항목 및 확장 프로그램 > "백그라운드에서 허용"). 이전 설치에서는 "Jarred Sumner"(함께 들어 있는 Bun 런타임 제작자)의 소프트웨어로 보였고, 첫 업데이트 때 새 이름으로 알림이 다시 뜸. 항목을 끄면 서버나 업데이트가 멈추며, macOS가 알려 주면 `teamax status`에 표시됨. Trina AX 항목을 모두 다시 켠 다음 `~/TeamAX/teamax start`. 활성 상태 보기와 방화벽에는 계속 `bun`으로 보임 |
| 403 "office network" | 다른 네트워크(VPN·게스트 Wi-Fi)에서 접속함. 맥 미니와 같은 사무실 네트워크에서 |
| `tailscale-address on`: "HTTPS certificates are off" | Tailscale 관리 화면 → DNS에서 MagicDNS와 HTTPS Certificates를 켜고 다시 실행 |
| `tailscale-address on`: "used by `tailscale serve`" | 그 포트는 이 맥의 serve·Funnel이 씀. `--port <다른 포트>` |
| Tailscale 주소: 안 열림 | 그 기기가 같은 tailnet에 연결됐는지(Tailscale 앱), 맥 미니에서 `teamax tailscale-address status`, `teamax logs` |
| 421 "Misdirected request" | 카드에 없는 주소·이름으로 접속함. `teamax info`의 주소를 쓰세요 |
| 지문이 카드와 다름 | 설치하지 말고 USB로 `ca.cer`를 옮겨 설치. 누군가 네트워크에서 바꿔치기했을 수 있습니다 |
| 채팅이 "엔진을 쓸 수 없음" | 맥 미니에서 `claude auth status`(만료 시 `claude` → `/login`), `teamax logs`(서버 로그 포함) |
| 비밀번호 잊음 | 팀원: 관리자 → 멤버 → 재설정 링크. 대표님: 맥 미니에서 `~/TeamAX/teamax reset-link` |
| 공유기를 바꿔 주소 대역이 달라짐 (예: 192.168.0.x → 192.168.1.x) | 인증서가 새 대역을 이름에 넣지 못합니다. `teamax stop` → `mv ~/TeamAX/tls ~/TeamAX/tls.old` → `teamax start` → 새 카드 인쇄 → 데스크마다 인증서 다시 설치 |
| 포트가 이미 쓰이는 중 | 설치기의 안내대로 `--lan-port 9443` 등 다른 번호 |
| 관리자 > 시스템 "이전 버전으로 되돌렸어요" | 새 버전이 제대로 뜨지 않아 자동으로 되돌림(데이터 그대로). `~/TeamAX/logs/update.log` 끝과 `teamax update status`를 관리자나 프로젝트 이슈 트래커에 보내 주세요. 원인을 고친 뒤 `teamax update now`로 다시 시도합니다 |
| 업데이트 뒤 팀 서버가 안 뜸, `teamax logs`에 "database needs schema reader level 8 … this build reads level 4"가 반복 | 새 버전이 데이터베이스를 바꾼 뒤 옛 버전으로 되돌아갔습니다(QA TC-335). 옛 zip을 다시 설치해도 **소용없습니다**. 받아 둔 **가장 새 zip**(실패한 업데이트의 버전 이상)으로 같은 설치 폴더에 `bash <푼 폴더>/office-install.sh --prefix ~/TeamAX`를 실행하세요(데이터 그대로). 이 수정이 들어간 버전으로 올라갈 때는 새 설치 프로그램이 옛 앱을 `app.unreadable`로 치워서 이렇게 되지 않습니다(옛 업데이트 에이전트가 서버를 멈추면 15분 안에 새 버전이 다시 시작). 되돌아간 앱이 이미 이 수정을 가진 버전일 때만 그 감독이 스스로 새 버전으로 앞으로 가거나 이 안내를 `teamax logs`와 `teamax update status`에 남기고 멈춥니다. 다시 설치하면 `teamax update status`의 옛 실패 안내도 지워집니다 |
| 자동 업데이트가 안 됨 | `teamax update status`: "설치 안 됨"이면 새 zip(0.2.0 이상)으로 `office-install.sh`를 한 번(6장), "꺼짐"이면 `teamax update resume`, 마지막 결과가 `failed`면 이유(인터넷·설정한 피드 주소 차단 등)가 함께 나옵니다 |

명령 모음(`~/TeamAX/teamax …`): `status`, `info`(주소·지문, `~/TeamAX/ADDRESSES.txt`와 같음), `card`, `logs [n]`,
`start` / `stop` / `restart`, `setup-link`, `reset-link [--username U]`, `backup`, `archive <파일>`,
`restore-archive <파일> [--replace]`, `public-address set <이름> <토큰 파일>` / `off` / `status`,
`update [status|check|now|pause|resume|channel stable|beta|time HH:MM]`(6장). 설정은 `~/TeamAX/config/office.env`를 고친 뒤 `teamax restart`
(`config/server.json`은 시작마다 다시 쓰이므로 고치지 마세요). 제거: `bash office-uninstall.sh`(데이터는 남김,
`--delete-data`는 전부 지움).

## 8. 보안 메모

**인터넷 주소를 열었을 때 (꼭 읽기)**
- 로그인 화면이 **인터넷 전체에** 보입니다. 대표님·관리자 비밀번호는 **길고 다른 곳에 쓰지 않는 것**(예: 단어 4개 + 숫자,
  16자 이상)으로 정하세요. 팀원도 8자 이상(서버가 강제)이며, 퇴사자는 바로 **관리자 → 멤버 → 비활성**.
- **2단계 인증(2FA)은 아직 없습니다.** 대신 로그인 시도 제한이 **접속한 사람의 실제 IP**(Cloudflare가 알려 주는
  `CF-Connecting-IP`) 기준과 계정 기준(15분에 10번)으로 걸립니다. 계정 기준은 길마다 따로 셉니다: 인터넷에서 누가 아이디를
  알고 틀린 비밀번호를 쏟아 내도 **맥 미니, 사무실 안 경로, 그 사람이 전에 로그인한 네트워크(사무실의 인터넷)**에서는 맞는
  비밀번호로 그대로 들어옵니다(처음 보는 네트워크에서만 15분 기다림). 로그인·실패·제한은 **관리자 → 활동 로그**에 줄마다 IP와 함께
  남고, 인터넷 주소로 들어온 것은 **인터넷** 표시가 붙습니다(줄을 누르면 전체 내용). 초대·재설정 링크를 맞혀 보는 시도도
  IP별로 막힙니다.
- 인터넷에는 버전을 알려 주지 않습니다(`/api/health`는 로그인 전엔 `ok`와 시각만).
- **첫 설정(팀장 계정 만들기)은 인터넷 주소로 할 수 없습니다**(맥 미니 또는 사무실 안 데스크만). 설치 직후 누군가
  먼저 팀장이 되는 일이 없습니다.
- 인터넷 주소는 https만입니다(http는 https로 보냄, HSTS). 로그인 쿠키는 `__Host-`·Secure·HttpOnly, 다른 사이트에서 온
  요청(Origin이 다른 것)은 403입니다. 맥 미니의 앱 포트는 그대로 `127.0.0.1`에만 열려 있고, 들어오는 포트를 공유기에서
  열지 않습니다(cloudflared가 바깥으로 연결).
- 민감한 자료가 **Cloudflare를 거쳐** 갑니다(Cloudflare가 TLS를 끝내고 맥 미니까지는 터널 안). 이것이 안 되는 자료라면
  인터넷 주소를 끄고(`teamax public-address off`) 사무실 안 경로만 쓰세요.
- 더 좁히려면 `~/TeamAX/config/office.env`에 `TEAMAX_PUBLIC_COUNTRIES=KR`(한국에서만) 또는
  `TEAMAX_PUBLIC_ALLOW_FROM=<사무실 공인 IP>/32`(IPv4만; 이때 IPv6 손님은 거부) → `teamax restart`. 기본은 꺼짐.
- (선택, Cloudflare 대시보드) http 요청은 지금도 서버가 https로 돌려보내지만, Cloudflare에서 먼저 막으면 더 좋습니다.
  존 전체 설정인 "Always Use HTTPS"는 **꼭대기 웹사이트에도 적용**되므로, 그 이름만 대상으로 **Rules → Redirect Rules**
  (호스트 = 그 이름, http → https)와 **Security → WAF → Rate limiting**(경로 `/api/auth/login`, IP당 분당 10번 정도)을
  만드세요. 둘 다 다른 이름·꼭대기에는 영향이 없습니다. 스크립트는 존 설정을 바꾸지 않습니다.

**사무실 모드가 지키는 것**
- 폴더 권한과 채팅 비공개는 운영 모드와 **같은 권한 함수**가 모든 파일 접근(AI 도구 포함)에서 판단합니다. AI는 질문한
  사람이 볼 수 있는 파일만 봅니다([PERMISSIONS.md](PERMISSIONS.md)).
- **엔진 잠금**: Claude Code 자체 도구(셸·파일·웹)는 꺼져 있고 Trina AX 도구만 씁니다. **macOS 샌드박스**(`engine.sb`)가
  엔진이 그 채팅 폴더 밖(`/Users`, 다른 채팅, 서버 데이터, 인증서 키)을 못 읽게 막습니다.
- 데이터(DB, 팀 폴더, 백업)는 **그 사무실의 맥 미니에만** 있습니다. 중계 서버를 거치지 않습니다.
- **민감한 자료는 AI에게 묻는 요청의 일부로만 Anthropic(Claude)에 전송됩니다**: 질문 내용과 AI가 그 질문에 답하려고 읽은
  파일 내용(엔진 잠금이 지켜지는 한; 뚫린 경우는 아래). 다른 AI 회사(Codex 등)는 사무실 모드에서 쓰지 않고, 엔진은 이 맥의
  Codex 로그인(`~/.codex`)을 읽을 수 없습니다.
- **엔진의 네트워크는 맥 안의 프록시 하나뿐입니다**(보안 4차 보완). 샌드박스가 443 포트·DNS를 모두 막고, 프록시는 그 턴의
  엔진 프로세스에게만, `api.anthropic.com`(AI 답)과 `platform.claude.com`(로그인 갱신)으로만 연결해 줍니다. 엔진이 뚫려도
  인터넷의 다른 곳이나 **사무실 LAN의 업무 서버·NAS·공유기**에는 닿지 않습니다. 웹 검색은 Anthropic 쪽에서 하므로 됩니다.
- **구독 토큰 방식(권장, `--claude-token-file`)**: 엔진은 HOME이 채팅 폴더 안이고 키체인·`~/.claude.json`·`~/.claude`를 열 수
  없으며, 턴마다 바뀌는 가짜 토큰만 받습니다(진짜 토큰은 프록시가 Anthropic에 보낼 때만 붙임). 엔진 잠금과 샌드박스가 둘 다
  뚫려도 **이 맥의 Claude 로그인과 구독 토큰은 엔진이 읽을 수 없습니다.** 남는 것은 그 턴이 읽은 자료를 Anthropic API로
  보내는 길뿐이고(프록시가 요청 내용을 검사함), 이것은 운영 설치와 같습니다.
- **이 맥의 Claude 로그인 방식**(토큰 없이 설치): 엔진은 키체인을 직접 열 수 없습니다(TC-358). `/usr/bin/security` 실행,
  키체인 파일, 키체인 서비스, `~/.claude/.credentials.json`이 모두 막혀 있고, Claude Code가 로그인을 읽고 갱신할 때 쓰는
  `security`는 실행기의 **Claude 로그인 중개**로 갑니다. 중개는 이 맥 사용자의 Claude 로그인 항목 하나(그 안의 Claude
  로그인 부분만)만 답하고, 갱신된 로그인만 그 항목에 저장합니다. 그래서 키체인의 **다른 항목**(다른 프로그램의 토큰·암호)은
  엔진 잠금과 샌드박스가 둘 다 뚫려도 읽을 수 없습니다. 오래 가는 **갱신 토큰도 엔진에 가지 않습니다**: 엔진은 자리표시만
  받고, 갱신은 프록시가 진짜 토큰으로 대신 보내고 새 토큰을 보관합니다. 남는 것: 엔진은 몇 시간 안에 만료되는
  **접근 토큰**은 받습니다(Claude Code가 그것으로 요청에 서명하므로). 엔진의 네트워크는 프록시뿐이고 프록시는 요청 내용을 검사해
  `api.anthropic.com`으로만, 로그인 갱신만 `platform.claude.com`으로 보냅니다. 그래도 뚫린 턴이 그 토큰을 답에 적어 보일 수
  있으니, **엔진에 토큰이 전혀 없게 하려면 구독 토큰 방식**을 쓰세요. 이 방식으로 둘 때는 이 맥을 **Trina AX 전용**으로
  두세요.
- 이 방식에서는 엔진이 `~/.claude.json`을 쓸 수 있으므로 서버가 시작할 때와 매 턴 뒤에 그 파일과 백업
  (`~/.claude.json.backup`, `~/.claude/backups/`)에서 **MCP 서버를 지우고**, 그 자리에 링크가 있으면 보통 파일로 바꿉니다
  (관리자 → 활동 로그에 `engine.claude_json_mcp_removed`). 샌드박스는 그 이름들에 링크를 만들지 못하게 합니다. 파일은 Claude Code와
  똑같이 읽고(맨 앞 BOM은 건너뜀), 읽거나 다시 쓸 수 없는 파일(JSON이 아니거나 너무 깊게 중첩됨)은 통째로
  `~/TeamAX/config/claude-mcp-backups/moved-…`로 옮기고 그 자리에 빈 설정 `{}`을 둡니다(기록에 남음). 맨 위의 `env`도
  지웁니다(사본에 남음): Claude Code가 그 값을 자기가 실행하는 모든 명령의 환경에 넣기 때문입니다. 이 맥 계정에서
  터미널 `claude`는 **로그인(`/login`) 말고 쓰지 마세요**. 로그인이 만료돼 다시 로그인하기 전에 `claude mcp list`가
  "No MCP servers configured"인지 보세요.
- **지운 MCP 설정은 사본으로 남습니다**(0.2.19부터). 지우기 전에 `~/TeamAX/config/claude-mcp-backups/claude-mcp-<시각>-install.json`
  (설치기), `…-start.json`(서버 시작 때) 또는 `…-turn.json`(AI 답 뒤)에 그대로 둡니다(바로 앞 사본과 같으면 새로 만들지 않음). 폴더 700·파일 600이라 이 맥 사용자만 읽고 엔진은 읽지도 쓰지도
  못합니다. 기록 항목에 사본 이름이 나오고, 값(키가 든 `env` 등)은 사본에만 있습니다. `-turn` 사본은 최근 20개만 남깁니다.
  `teamax claude-mcp check`는 지금 지울 것을 보여 주고(아무것도 바꾸지 않음), `teamax claude-mcp backups`는 사본 목록입니다.
- **되돌리기**: 서버가 더 이상 지우지 않게 한 뒤(`teamax configure --claude-token-file <파일> && teamax restart`, 또는 Trina AX를
  치울 때 `teamax uninstall-agent`를 먼저) `~/TeamAX/teamax claude-mcp restore <사본>`. 이미 있는 설정은 그대로 두고 없는 것만
  넣습니다. 어느 사본이든 AI 턴이 심은 서버가 섞였을 수 있어서(특히 `-turn`) 먼저 서버마다 전부(명령·인자·`env`·헤더·주소; 키처럼 보이는 이름의 값은 가림)를 한 줄씩 보여 주고, 확인한 뒤
  `--yes`를 붙여야 넣습니다. 서버가 아직 이 맥의 로그인으로 돌고 있으면(토큰으로 바꾸고 `restart` 전) 넣지 않습니다. `office-uninstall.sh`는
  `config/`를 남기므로 사본도 남습니다(일반 JSON이라 직접 옮겨도 됨). `--delete-data`는 사본도 지웁니다.
- 구독 토큰 방식에서 이 맥의 로그인 방식으로 되돌릴 때(`teamax configure --claude-auth local-login`)도 `~/.claude.json`에 MCP
  설정이 있으면 멈추고, `--remove-claude-mcp`를 붙여야 바꿉니다.
- 사무실 네트워크에는 **https만** 열리고, **맥 미니와 같은 사무실 대역**(예: 192.168.1.0/24)에서 온 연결만 받습니다(VPN·다른
  대역은 403). 평문 앱 포트는 맥 미니 안(`127.0.0.1`)에서만. 인증서 페이지(8442)는 인증서와 안내만 주고 API가 없습니다.
  서버는 자기 주소로 온 요청만 받습니다(다른 Host는 421). 로그인 쿠키는 `__Host-`·Secure·HttpOnly, 로그인 시도 제한은
  데스크의 실제 IP 기준.
- 사무실 CA는 **이름 제한**이 걸려 있어 **이 맥 미니의 `.local` 이름과 사무실 대역의 주소만** 보증할 수 있습니다(맥 이름이
  `dental`처럼 실제 도메인 끝과 같아도 그 아래 공개 사이트는 보증하지 못함). CA 키가 새더라도
  은행·포털, 다른 `.local` 기기, 다른 대역의 업무 서버·NAS·공유기를 데스크에 사칭할 수 없습니다. CA 키(`tls/ca.key`, 600)는
  맥 밖으로 나가지 않습니다.
- 인증서 페이지는 평문 http라서 **지문을 보여 주지 않습니다**. 데스크는 맥 미니에서 인쇄한 카드와 비교합니다(또는 USB).

**운영 설치가 나중에 더하는 것**
- 엔진이 **별도 계정**(`_axagent`)으로 돌아 OS 계정 경계가 하나 더 생기고, **pf 방화벽**이 샌드박스와 별도로 엔진의
  네트워크를 모델 프록시 하나로 막습니다. 사무실 모드의 엔진은 맥 미니 사용자 계정으로 돌고(샌드박스 안, 네트워크는 프록시
  포트만), 이 맥의 Claude 로그인 방식이면 그 계정의 Claude 로그인 토큰(중개를 거쳐, 키체인의 다른 항목은 아님)과
  `~/.claude.json`을 읽을 수 있습니다.
- 그래서 지금은 **Trina AX 전용 맥 미니, 개인 자료 없음, FileVault 켜기, 맥 미니 사용자 암호는 대표님만**을 권장합니다.
- 서명·공증된 앱이 아닙니다(설치기가 다운로드 격리 표시를 지웁니다).

## 9. 인터넷 주소 (Cloudflare Tunnel)

구성: 데스크 → `https://<이름>` → Cloudflare(공인 인증서) → 터널 → 맥 미니의 `cloudflared`(LaunchAgent
`app.team-ax.office.tunnel`) → `http://127.0.0.1:47830`(앱 포트). 서버는 이 길로 온 요청만(앱 포트 + 루프백 + Host가 그
이름) https로 다루고, 손님 IP를 `CF-Connecting-IP`에서 읽습니다. 그 밖의 경로에서는 그 헤더를 무시합니다.

### ① 설치 담당자 맥에서 처음 한 번 준비

맥 미니가 아니라 **Cloudflare 계정에 로그인할 수 있는 설치 담당자 맥**에서 합니다. 필요한 것: Bun, 이 저장소, 그 도메인의
Cloudflare 자격 증명 하나.

```sh
git clone https://github.com/trina-app/trina-ax.git ~/trina-ax && cd ~/trina-ax && bun install   # 이미 있으면: git pull && bun install
```

자격 증명은 둘 중 하나:
- **cloudflared 인증서(cert.pem)**: `brew install cloudflared` → `cloudflared tunnel login` → 브라우저에서 그 도메인
  (`example.com`)을 고름 → `~/.cloudflared/cert.pem`이 생김. 알아보기 쉽게
  `mv ~/.cloudflared/cert.pem ~/.cloudflared/cert-example.pem`. (이미 `cert.pem`이 있으면 `tunnel login`이
  거부하므로 먼저 그 파일 이름을 바꿔 두세요. 도메인마다 cert 파일이 하나씩입니다.)
- **API 토큰**: Cloudflare 대시보드 → My Profile → API Tokens → Create Token → Custom: **Zone · DNS · Edit**(그 존만) +
  **Account · Cloudflare Tunnel · Edit**. 토큰 한 줄을 파일에 저장(`chmod 600`)하고 `--cert` 대신 `--api-token-file <파일>`.

### ② 주소와 연결 토큰 만들기

```sh
cd ~/trina-ax
bun scripts/office/public-address.ts set team.example.com --cert ~/.cloudflared/cert-example.pem
```
확인: 마지막에 `https://team.example.com → tunnel … → http://127.0.0.1:47830`, `connector token: …(600; not
shown)`. 맥 미니를 `--app-port`로 다른 포트에 설치했다면 `--port <그 포트>`를 붙입니다.
- 그 이름의 존을 찾고, **존 꼭대기(`example.com`)는 거부**(`--allow-apex`가 없으면), 그 이름에 터널 CNAME이 아닌
  기록(웹사이트·메일 등)이 하나라도 있으면 **아무것도 바꾸지 않고 거부**합니다. 다른 이름·기록은 건드리지 않습니다.
- 그 이름이 가리키는 터널이 있으면 다시 쓰고, 없으면 `teamax-<이름>` 터널을 만듭니다(설정이 Cloudflare에 있는 원격 관리형).
  **터널 하나 = 사무실 맥 하나**: 연결 토큰은 터널의 모든 이름에 같고 Cloudflare는 모든 이름의 손님을 그 터널의 모든 맥에
  나눠 보냅니다. 그래서 다른 이름(다른 사무실)이 이미 쓰는 터널은 **거부**합니다(`--tunnel`로 고르든, CNAME이 가리키든). 같은
  맥 한 대가 이름 여럿을 맡을 때만 `--share-tunnel`. 로컬 설정 터널(`config.yml`)은 쓰지도 지우지도 않습니다.
  터널 설정: 그 이름 → `http://127.0.0.1:47830`(Host 헤더 = 그 이름), 마지막은 `http_status:404`.
- 그 이름의 **프록시 CNAME 하나만** 만들거나 고칩니다. 연결 토큰을 `~/.config/teamax-office/<이름>.tunnel-token`(600,
  `--token-out`으로 바꿈)에 씁니다. 토큰은 화면·로그에 나오지 않습니다.
- 자격 증명: `--cert`(cloudflared `cert.pem`, 한 존용 API 토큰이 들어 있음) 또는 `--api-token-file`(Zone:DNS:Edit +
  Account:Cloudflare Tunnel:Edit 권한의 API 토큰 한 줄). `--dry-run`은 할 일만 보여 줍니다. `status <이름>`은 기록·터널·연결 수.

### ③ 맥 미니에 넣기

토큰 파일을 AirDrop·USB로 옮긴 뒤 설치기에 `--public-host <이름> --tunnel-token-file <파일>`(2장),
또는 이미 설치된 맥 미니에서:
```sh
~/TeamAX/teamax public-address set team.example.com ~/Downloads/team.example.com.tunnel-token
rm ~/Downloads/team.example.com.tunnel-token
```
확인: `인터넷 주소가 답해요 / the internet address answers`. `teamax public-address status`: `answers`, 터널 id,
`cloudflared running`, `app port`. 서버가 새 이름을 쓰도록 한 번 다시 켜집니다(몇 초). 답이 없으면 명령이 실패(종료 코드 1)로
끝나고 이유(502: 포트, 530: 연결 없음)와 고칠 명령을 보여 줍니다.

### ④ 주소 바꾸기 (명령 두 개)

예: `team.example.com` → `teamax.새도메인.com` (새 도메인이면 ①처럼 그 도메인의 cert.pem부터)
1. 설치 담당자 맥: `bun scripts/office/public-address.ts set teamax.새도메인.com --cert <그 도메인의 cert.pem>`
   (앱 포트를 바꿨다면 `--port <포트>`)
2. 맥 미니: 토큰 파일을 옮기고 `~/TeamAX/teamax public-address set teamax.새도메인.com <토큰 파일>` → 받은 파일 `rm`

그다음:
- **데스크 카드 다시 인쇄**: 맥 미니에서 `~/TeamAX/teamax card`.
- **데스크마다** (로그인·앱은 주소마다 따로): 옛 앱 제거(Edge **⋯ → 앱 → 앱 관리** → 옛 Trina AX → **제거**; 남겨 두면 오류
  530만 보이는 "Trina AX"와 새 "Trina AX 1"이 함께 생김) → 새 주소를 Edge로 열어 **앱으로 설치** → 다시 로그인. 채팅·파일은
  그대로입니다.
- **아직 안 쓴 초대·재설정 링크**는 옛 주소로 만들어졌습니다. 관리자 → 멤버에서 새로 만들거나, 링크의 주소 부분만 새 주소로
  바꿔 보내도 됩니다(`/invite/…` 뒷부분은 그대로 유효).
- 옛 이름 정리(설치 담당자 맥):
  `bun scripts/office/public-address.ts remove team.example.com --cert ~/.cloudflared/cert-example.pem`
  (그 이름의 CNAME과, 다른 이름이 쓰지 않으면 그 터널과 토큰 파일을 지움. 터널 CNAME이 아닌 기록은 지우지 않음.
  `--keep-tunnel`이면 터널은 남기고 그 이름의 규칙만 뺌. 터널이 남으면 그 **비밀을 바꿔** 옛 이름에 내준 토큰이 더는 붙지
  못하게 하고, 다른 이름이 남아 있으면 그 이름의 새 토큰 파일을 써서 "그 맥에 새 토큰을 넣으라"고 알려 줌(`--no-rotate`는
  같은 맥이 모든 이름을 맡을 때만). 토큰이 샜다고 의심되면 `rotate <이름>`: 비밀을 바꾸고 새 토큰을 씀 → 맥 미니에서
  `teamax public-address set <이름> <새 토큰 파일>`. 어느 쪽이든 계정의 다른 원격 관리 터널에 그 이름의 규칙이 남아
  있으면 함께 뺌. `set`도 이름을 다른 터널로 옮길 때 옛 터널의 그 이름 규칙을 뺌: 이름 하나는 터널 하나에만.)

### ⑤ 끄기

맥 미니에서 `~/TeamAX/teamax public-address off`(cloudflared 멈춤, 토큰 지움, 사무실 안 경로는 그대로; 설치 담당자 맥에서 할
`remove` 명령을 그 이름으로 보여 줌), 그다음 설치 담당자 맥에서 그 `remove`. 업데이트(새 zip)는 인터넷 주소 설정과 토큰을 그대로
둡니다.

**한도**: 요청 하나는 Cloudflare 무료 요금제의 100 MB를 넘지 않습니다. 50 MB가 넘는 파일은 웹 앱이 8 MB 조각으로 올립니다
(120 MB 시험 통과). Cloudflare는 100초 동안 답이 없는 요청을 끊지만, 긴 작업은 이미 작업(job)과 WebSocket으로 갑니다.

## 10. Tailscale 주소 (같은 tailnet의 기기, 어디서나)

구성: 휴대폰·노트북(같은 tailnet, 모바일 데이터도 됨) → `https://<맥 이름>.<tailnet>.ts.net:<포트>` → 맥 미니의 Tailscale
IPv4 주소(100.x)에만 열린 TLS 포트. 인증서는 Tailscale이 받아 주는 **Let's Encrypt 인증서**라서 **기기에 아무것도 설치하지
않고 경고 없이** 열립니다. 도메인도 Cloudflare도 필요 없습니다.

### ① 준비 (한 번)

- 맥 미니에 **Tailscale 앱**을 설치하고 로그인합니다(https://tailscale.com/download/mac). 멤버의 기기도 같은 tailnet에 넣습니다.
- Tailscale 관리 화면 → **DNS**(https://login.tailscale.com/admin/dns)에서 **MagicDNS**와 **HTTPS Certificates**를 켭니다.

### ② 켜기

```sh
~/TeamAX/teamax tailscale-address on
```
확인: `Tailscale 주소 / Tailscale address: https://<이름>.ts.net:<포트>`와 `답함 / answers`. 이 명령은 `tailscale status`에서 이
맥의 이름을 읽고, 인증서를 먼저 받고(못 받으면 아무것도 바꾸지 않음), 설정을 쓰고, 서버를 한 번 다시 켭니다.
- 포트: 기본은 사무실 포트 + 1(예: 8443 → 8444). 바꾸려면 `--port <포트>`. 이 맥의 `tailscale serve`·Funnel이 이미 쓰는 포트
  (`tailscale serve status`)는 거부합니다. 그 포트의 tailnet 연결은 tailscaled가 받으므로 서버에 오지 않습니다. 443도 그 맥에서
  serve가 쓰지 않으면 됩니다(`--port 443`: 주소에 포트가 없음).
- 상태: `teamax tailscale-address status`(이 맥의 Tailscale 주소, 인증서 남은 날, 답하는지), `teamax status`의 `tailnet` 줄.
- 끄기: `teamax tailscale-address off`(설정과 인증서 파일을 지우고 서버를 다시 켬; 사무실 안 주소는 그대로).

### ③ 동작

- 감시 프로세스가 30초마다 `tailscale status`를 보고, 12시간마다 `tailscale cert`를 다시 부릅니다. 인증서는 tailscaled가 끝나기
  전에 스스로 갱신하고, 서버는 새 파일을 1분 안에 읽어 그 포트만 다시 엽니다(채팅은 끊기지 않음). 남은 날이 7일보다 적으면
  `office.log`에 경고가 남습니다.
- 로그인 때 맥 미니가 Tailscale보다 먼저 켜지면 그 포트는 Tailscale이 연결될 때까지 기다립니다. 다른 주소는 그대로 동작합니다.
- 이 맥의 Tailscale 이름이 바뀌면(맥 이름 변경) `office.log`가 알려 줍니다. `teamax tailscale-address on`을 다시 실행하세요.
- 초대·재설정 링크는 인터넷 주소가 없으면 Tailscale 주소로 만들어집니다.

### ④ 보안 메모

- **첫 설정(팀장 계정 만들기)은 Tailscale 주소로 할 수 없습니다.** 맥 미니나 사무실 데스크에서 하세요. 인터넷 주소와 같게,
  로그인 전 `/api/health`는 `ok`와 시각만 알려 주고, 로그인 실패 제한은 인터넷 기준으로 셉니다. 활동 로그에는 `tailnet`으로 남습니다.
- **tailnet의 모든 기기가 로그인 화면에 닿습니다.** 누가 들어올 수 있는지는 Tailscale의 기기 승인과 ACL이 정합니다. 퇴사자는
  Trina AX에서 비활성으로 하고 tailnet에서도 빼세요. 다른 tailnet에서 공유받은 기기와, 서브넷 라우터 뒤의 기기(기본으로
  라우터의 100.x 주소로 바뀜)도 tailnet 기기로 들어옵니다.
- 포트는 **Tailscale 주소(100.x)에만** 열리고 사무실 네트워크에는 없습니다. 서버는 100.64.0.0/10 대역의 연결과 그 이름의 Host만
  받습니다(다른 연결 403, 다른 Host 421). 사무실 포트는 그대로 사무실 대역만 받습니다: `TEAMAX_INCLUDE_VPN`·`TEAMAX_ALLOW_FROM`에
  100.64.0.0/10을 넣지 마세요.
- `tailscale serve`로 앱 포트에 연결하지 않는 이유: serve를 거친 요청은 맥 자신(127.0.0.1)에서 온 것처럼 보여서, 사무실 대역
  검사와 첫 설정 거부가 동작하지 않습니다.
- 인증서는 공개 인증서 투명성(CT) 기록에 남습니다. 그래서 **맥 이름과 tailnet 이름(`<이름>.<tailnet>.ts.net`)이 공개**됩니다.
  주소를 알아도 tailnet 밖에서는 연결할 수 없습니다.
- 데이터는 Tailscale의 WireGuard 연결 안에서 기기와 맥 미니 사이를 오가고, TLS는 맥 미니에서 끝납니다. 직접 연결이 안 되면
  Tailscale 중계(DERP)가 패킷을 나르지만, 암호화된 채로 나르므로 중계는 내용을 읽지 못합니다.

## 부록 A. 번들 만들기 (개발 맥에서)

```sh
bun install
bun docs/install/build-pdf.ts --office   # docs/office/Trina-AX-사무실모드-설치가이드.pdf (zip에 함께 들어감)
bun docs/install/build-pdf.ts --windows  # docs/office/Trina-AX-윈도우-데스크-가이드.pdf
bun run build:office        # PDF를 먼저 만든 뒤 ZIP에 포함
# → dist/office/TrinaAX-office-<버전>-mac.zip
# 데스크톱 앱 설치 파일도 zip 옆에: --with-desktop (desktop dist:win + dist:mac을 빌드) 또는 --desktop-prebuilt (desktop/release에 있는 것)
TEAMAX_KIT_TEAM=team.example.com TEAMAX_KIT_LOCALE=ko bun scripts/build-office.ts --with-desktop
# → dist/office/Trina-AX-Setup-<버전>-win-x64.exe, dist/office/Trina-AX-<버전>-mac-universal.dmg
```

**한 팀용 키트**(그 팀의 주소가 들어간 설치 파일과 안내서). 저장소의 원본은 고치지 않고 빌드할 때 넣습니다:
```sh
bun docs/install/build-pdf.ts --office --team-host team.example.com --place 사무실 --boss 대표님 \
  --title '사무실 모드 설치 가이드' --out out/Trina-AX-사무실모드-설치가이드.pdf     # --img-dir <폴더>: 그 팀 화면으로 찍은 그림
bun docs/install/build-pdf.ts --windows --team-host team.example.com --out out/Trina-AX-윈도우-데스크-가이드.pdf
TEAMAX_KIT_TEAM=team.example.com TEAMAX_KIT_LOCALE=ko bun scripts/build-office.ts --with-desktop --out out \
  --guide out/Trina-AX-사무실모드-설치가이드.pdf --desk-guide out/Trina-AX-윈도우-데스크-가이드.pdf
```
옵션 전체는 `docs/install/build-pdf.ts`와 `scripts/build-office.ts` 머리말에 있습니다. 고객별 값(주소, 터널 이름, 인증 파일
위치, 그 팀용 안내서 제목·그림)은 이 저장소가 아니라 저장소 밖의 비공개 배포 폴더에 두고, 그 폴더의 스크립트가 위 명령을
부릅니다.
bun·ripgrep·pandoc·cloudflared(2026.10.0, Cloudflare 서명)는 GitHub 릴리스에서 버전과 SHA-256을 고정해 받습니다(`scripts/build-office.ts`의 `DOWNLOADS`,
`dist/cache/`에 보관). zip에는 이 문서(`app/docs/OFFICE.md`)와 영문 운영 안내(`OFFICE.en.md`)가 들어갑니다. 위 순서대로 PDF를 먼저 빌드해야 함께 들어갑니다. PDF가 없는 키트도 이 문서의 설치·운영 절차를 사용할 수 있습니다.

## 부록 B. 운영 설치(역할 계정)로 옮기기

운영 설치(`scripts/install-macos.sh`)도 같은 자료 구조를 씁니다: `data/app.db` + `team/`. 옮기는 길은 암호화 보관본입니다:

1. 사무실 모드에서 `teamax archive <파일>`.
2. 운영 설치에서 `_axserver`로 `admin.js restore-archive --in <파일> --to <새 폴더> --password-stdin`
   → 그 안의 `db/app.sqlite`를 `data/app.db`로, `team/`을 `team/`으로(서버를 멈춘 상태에서, 소유자 `_axserver`).

로컬 암호화 보관본 추출·파일 복구는 확인했지만, 실제 교체 Mac 전체 복구는 별도 검증이 필요합니다. 운영 설치로의 복원은 아직 시험하지
않았습니다. 운영 설치는 자기 LAN 인증서를 쓰므로 데스크는 그때 다시 연결해야 합니다. 새 맥으로 옮길 때도
보관본에는 CA가 없으므로 데스크는 새 인증서를 설치합니다(같은 CA를 쓰려면 `~/TeamAX/tls/`를 따로 옮기세요).

## 부록 C. 윈도우 데스크톱 앱 (키트)

공개 Windows 릴리스 이름은 `Trina-AX-Setup-<버전>-win-x64.exe`입니다. `build-office.ts --with-desktop`의 별도 키트는 ZIP 옆 복사본을 `Trina-AX-Setup-<버전>-x64.exe`로 바꿀 수 있으므로, 그 키트의 `desktop.sha256`에 적힌 정확한 이름을 사용하세요. Mac DMG는 0.5.6부터 릴리스에 서명·공증된 `Trina-AX-<버전>-mac-universal.dmg`로 들어 있고, 아래 DMG 단계는 그 파일에도 같습니다.

데스크 대부분은 Edge 앱이면 됩니다. AI가 웹사이트를 직접 열어 읽고 클릭해야 하는 자리만 데스크톱 앱을 씁니다(앱 안
브라우저 창, 사이트마다 묻기). 그 팀용 설치 파일은 개발 맥에서 만듭니다(맥에서 윈도우용으로 빌드됨, wine 필요 없음):

```sh
cd desktop
TEAMAX_KIT_TEAM=team.example.com TEAMAX_KIT_LOCALE=ko bun run dist:win
# → desktop/release/Trina-AX-Setup-<버전>-win-x64.exe (약 110 MB)
```

- `TEAMAX_KIT_TEAM`: 첫 화면 "팀 주소를 입력하세요"에 그 주소가 **미리 채워집니다**(직원은 `연결`만). 제안일 뿐이라 같은
  검사(https, `/api/health`)를 거치고, 저장된 팀이 있으면 나오지 않습니다. `TEAMAX_KIT_LOCALE=ko`: 팀 화면이 언어를
  알려 주기 전(첫 화면·메뉴)부터 한국어. 둘 다 `dist/kit.json`으로 앱 안에 들어갑니다(`desktop/src/common/kit.ts`). 빼면
  일반 설치 파일(빈 주소, 영어로 시작).
- 설치 파일은 **사용자별 원클릭 NSIS**(`%LOCALAPPDATA%\Programs`, 관리자 암호·UAC 없음, 바탕 화면·시작 메뉴 바로 가기, 설치
  뒤 바로 실행)입니다. **서명이 없어** SmartScreen "Windows의 PC 보호" → `추가 정보` → `실행`이 필요합니다.
- 주소는 `team.example.com` 그대로 또는 `https://`를 붙여 입력해도 됩니다. 맥 미니가 꺼져 Cloudflare가 530을 내면
  "팀 서버에 연결할 수 없어요"로 나옵니다(주소가 틀렸다는 뜻이 아님).

### 설정 → 앱에서 다운로드하게 하기

팀원은 **설정 → 앱 → 데스크톱 앱**에서 설치 파일을 다운로드합니다(로그인한 사람만, 이 컴퓨터용이 맨 위, 윈도우는
SmartScreen `추가 정보 → 실행`, 맥은 `시스템 설정 → 개인정보 보호 및 보안 → 그래도 열기` 안내가 함께 나옴). "아직 팀
서버에 올라온 데스크톱 앱이 없어요"가 나오면 맥 미니에 설치 파일이 아직 없는 것입니다. 올리는 길은 둘입니다:

- **설치할 때 자동으로**: `Trina-AX-Setup-<버전>-win-x64.exe`(윈도우)·`Trina-AX-<버전>-mac-universal.dmg`(맥)를 office zip과 같은
  폴더(보통 `~/Downloads`)에 두고 `office-install.sh`를 실행(또는 다시 실행)하면, 압축을 푼 폴더와 그 옆에서 찾아 플랫폼마다
  가장 새 버전을 올리고 무엇을 올렸는지 출력합니다(`--no-desktop`으로 끔, `--check-only`는 실제 실행과 같은 판단으로 올릴
  파일만 보여 줌). zip 옆이 아닌 `~/Downloads`는 그 플랫폼 파일이 zip 옆에 없을 때만 보고, **물어본 뒤에만** 올립니다(예전
  파일이나 엉뚱한 파일이 모두가 받는 앱이 되지 않게). `--with-desktop`으로 만든 zip에는 `desktop.sha256`이 들어 있어, 그때는
  목록의 파일(이름과 SHA-256이 같은 것)만 올리고 나머지는 건너뛴다고 알려 줍니다.
- **명령으로**:
  ```sh
  ~/TeamAX/teamax desktop add ~/Downloads/Trina-AX-Setup-<버전>-win-x64.exe   # 검사 → data/downloads에 복사 → 목록 갱신
  ~/TeamAX/teamax desktop list                                           # 올라간 것 (버전, 크기, 서명 여부)
  ~/TeamAX/teamax desktop remove Trina-AX-Setup-<버전>-win-x64.exe
  ```
  `.exe`는 NSIS 설치 파일인지, `.dmg`는 디스크 이미지인지, 그리고 **끝까지 다 있는지**(설치 파일 머리에 적힌 길이와 비교:
  복사·다운로드가 중간에 끊긴 파일은 거절) 확인하고 받습니다. 버전은 파일 이름에서 읽고, 이름에 없으면 실제 버전을 `--version <버전>`으로 지정합니다.
  같은 플랫폼의 이전 버전은 지워집니다(둘 다 두려면 `--keep`). 서버를 다시 시작할 필요는 없습니다. 파일은
  `~/TeamAX/data/downloads/`(폴더 700, 파일 600)에 있고 `index.json`이 목록입니다. 서버는 **목록에 있는 파일만** 내줍니다
  (폴더에 다른 파일·링크가 있어도 안 보임).
- **서명**: `서명 확인됨`은 실제 검사가 통과했을 때만입니다(윈도우: `osslsigncode verify`, 맥: Gatekeeper
  `spctl -a -t open --context context:primary-signature`). 인증서가 붙어 있기만 하거나 ad-hoc 서명인 파일은 `서명 있음(확인 안
  됨)`이고, 설정 → 앱은 SmartScreen·Gatekeeper 단계를 계속 보여 줍니다. 윈도우 빌드는 아직 서명하지 않으므로 `서명 없음`.
  맥 dmg는 0.5.6부터 Developer ID로 서명·공증되어(`docs/RELEASE-CI.md` "Mac app") 이 맥에서 `서명 확인됨`이 됩니다. 서명된 맥 앱은
  업데이트 6단계가 `/downloads/`에 두는 업데이트 zip과 `latest-mac.yml`로 윈도우 앱처럼 스스로 업데이트합니다.
- **맥 dmg**: `-mac-universal.dmg`(인텔·애플 실리콘 모두)를 올리세요. `-mac-arm64.dmg`를 올리면 설정 → 앱에 "Apple Silicon(M1
  이후) 맥 전용"이 붙고, 같은 버전이면 universal이 우선입니다.

개발 맥에서 zip과 설치 파일을 함께 만들려면 `bun scripts/build-office.ts --with-desktop`(부록 A): 설치 파일은 zip 안이 아니라
**zip 옆** `dist/office/`에 놓입니다(각 110–200 MB). 세 파일을 같은 폴더로 보내면 됩니다. 다운로드는 Cloudflare 인터넷 주소로도
되고(이어받기 가능), Cloudflare가 복사본을 저장하지 않습니다(`Cache-Control: private`, `Vary: Cookie, Authorization`).
**Cloudflare 대시보드에서 이 이름에 "Cache Everything"·Edge Cache TTL 같은 캐시 규칙을 걸지 마세요**: 그런 규칙은 `private`를
무시하고 `.exe`/`.dmg`를 확장자로 캐시해 로그인 없이 내줄 수 있습니다. 영역 전체에 캐시 규칙이 꼭 필요하면 `/downloads/*`를
우회(Bypass cache)하는 Cache Rule을 먼저 두세요.

## 알려진 한계

- **구독 토큰 방식(`--claude-token-file`)은 실제 Anthropic으로 아직 확인하지 않았습니다.** 같은 경로(모델 프록시 + 턴별
  가짜 토큰)를 가짜 Anthropic 서버로 시험했고(`tests/security/r4b-office-subscription.test.ts`), 실제 토큰은 대표님이
  `claude setup-token`을 실행한 뒤 한 턴으로 확인합니다. 그 전까지 첫 시범 설치는 이 맥의 Claude 로그인 방식입니다.
- 엔진의 네트워크는 맥 안의 프록시 포트(기본 47831, `TEAMAX_PROXY_PORT`, 다른 프로그램이 쓰면 `--proxy-port`)뿐입니다.
  그 포트를 못 열면 AI 답이 "프록시를 쓸 수 없음"으로 끝나고 서버가 10초마다 다시 시도합니다.

- **윈도우 실제 PC에서의 인증서 설치·Edge 앱 설치는 시험하지 못했습니다.** 같은 인증서 체인을 macOS 신뢰 평가, OpenSSL,
  Node, Linux Chromium(CA를 신뢰 목록에 넣고, 인증서 고정 없이: 보안 연결·서비스 워커·PWA 설치 가능)으로 확인했습니다.
  첫 데스크에서 위 4장을 따라 해 보고 나머지 9대를 진행하세요. 어떤 데스크가 인증서를 거부하면 `~/TeamAX/tls`를 옮겨 두고
  `office.env`에 `TEAMAX_CA_CONSTRAINTS=0`, `teamax restart`(새 CA, 이름 제한 없음, 데스크 재설치).
- IPv4만 씁니다(IPv6 주소는 인증서·접속 대상에 넣지 않음). 사무실 포트는 VPN(Tailscale 등) 주소도 빼며, 필요하면 `TEAMAX_INCLUDE_VPN=1`과
  `TEAMAX_ALLOW_FROM=<CIDR,…>`(또는 `any`). Tailscale로 밖에서 쓰려면 이 둘 대신 10장의 Tailscale 주소를 쓰세요(인증서 설치 없음).
- 맥 이름을 바꾸면 `.local` 주소가 인증서에서 빠집니다(IP 주소는 계속 됨). 이름까지 쓰려면 위 "주소 대역" 항목처럼 새 CA.
- AI가 사진(png·jpg·heic 등)과 글자 층이 없는 스캔 PDF 페이지를 읽으면 Claude Code처럼 이미지를 직접 봅니다(관리자 > 팀 설정 "이미지·PDF 페이지·영상 장면을 AI에게 보내기", 기본 켜짐; 끄면 애플 Vision 글자 인식으로 대신). PDF의 글자 층과 페이지 이미지는 번들의 `mycel-ocr`(PDFKit)로, `pdftotext`(Homebrew `poppler`)가 있으면 글자 층은 그것으로 읽습니다. 스캔 PDF는 애플 Vision으로 글자를 인식해 검색 색인에 넣습니다(쪽당 약 1초, 최대 100쪽; 사진은 색인하지 않음). docx·pptx는 번들의 pandoc으로, 한글 문서(.hwp·.hwpx)는 따로 설치 없이 읽습니다(배포용·암호 문서는 미리보기 글만).
- 음성 입력과 녹음·영상 파일(Apple 실리콘 맥, M1 이상): 키 없이 됩니다. 번들에 든 whisper-cli(Metal, 맥 앱과 같은 Developer ID로 서명·공증)가 맥 안에서 받아쓰고, 녹음은 macOS의 afconvert·afinfo·avconvert가 풉니다(변환기 샌드박스, 네트워크 없음). 받아쓰기 방식을 고르지 않았고 OpenRouter 키도 없다면 "이 서버에서"가 기본이고, 팀의 OpenRouter 키는 관리자가 고를 수 있는 다른 방법입니다. 처음 쓸 때 음성 인식 모델(약 490MB, sha256 확인)을 한 번 다운로드하며 그렇게 알려 줍니다(설치할 때는 다운로드하지 않음). AI는 m4a·mp3·wav·aiff·flac 파일과 mp4·mov 영상의 소리를 글로 읽고, 영상의 장면은 보지 않습니다. webm·mkv·avi·wma는 못 엽니다.
- 인텔 맥: 영상·오디오 파일은 읽지 못합니다. AI가 그렇다고 쉬운 말로 알려 주고, 들어 보고 주요 내용을 말해 주거나 받아 적은 글을 붙여 달라고 합니다(음성 입력이 되면 마이크로 말해도 된다고 덧붙임). 음성 입력은 OpenRouter 키로 켭니다. Linux 서버에서는 장면과 받아쓰기로 읽습니다.
- 맥 사용자가 로그아웃하면 멈춥니다(LaunchAgent, cloudflared, 자동 업데이트도). 운영 설치는 LaunchDaemon이라 로그인 없이 돕니다.
- 자동 업데이트(6장): 데이터베이스는 되돌리지 않습니다(호환되는 앱 버전인지 먼저 확인하고 필요하면
  `업데이트 전` 백업으로 복원). 키트로 만든 데스크 앱(부록 C)은 자동 업데이트 뒤 일반 빌드가 되고, 새로 설치하는 데스크는
  첫 화면에서 팀 주소를 직접 입력합니다(이미 쓰던 데스크는 저장된 주소 그대로). 윈도우 앱 자동 업데이트는 실제 윈도우
  PC에서 아직 확인하지 않았습니다(맥에서 피드·인증·latest.yml까지 확인).
- 인터넷 주소: 2FA 없음(8장). 허용 목록은 IPv4 CIDR과 나라(`CF-IPCountry`)만, 사람별 허용(Cloudflare Access 등)은 나중.
  같은 맥의 다른 프로그램은 앱 포트에 그 이름으로 요청해 IP를 꾸밀 수 있습니다(계정별 로그인 제한은 그대로). 그래서 인터넷
  주소로 온 기록의 IP는 그 맥의 다른 프로그램만큼만 믿을 수 있습니다: 맥 미니에 다른 사용자 계정·프로그램을 두지 마세요.
- 실제 윈도우 PC·Edge로 인터넷 주소 앱 설치는 아직 확인하지 않았습니다(공인 인증서라 일반 웹사이트와 같음).
- 윈도우 데스크톱 앱(부록 C)은 맥에서 교차 빌드만 했고 실제 윈도우 PC에서 설치·실행해 보지 않았습니다. 서명이 없어
  SmartScreen 경고가 나오고, 회사 정책이 서명 없는 프로그램을 막는 PC에서는 쓸 수 없습니다(그 자리는 Edge 앱).


## 문서 도구

워드·파워포인트·엑셀·PDF 파일을 AI가 디자인해서 만들고, 보내기 전에 쪽을 직접 봅니다(호스팅 팀과 같은 방식). 설치기가
`~/TeamAX/kit/<키>/`에 받는 것(목록 `app/scripts/system/packages.json`의 `doc-kit-mac`, 모두 이 맥 사용자 소유, sudo 없음):

| 무엇 | 확인 |
|---|---|
| LibreOffice (The Document Foundation의 DMG) | 고정한 버전과 SHA-256, Developer ID 서명(팀 7P5S3ZLCN7)과 Apple 공증 |
| CPython과 문서 라이브러리(python-docx, python-pptx, openpyxl, pandas, matplotlib …) | 휠마다 SHA-256 |
| node, srt, Node 라이브러리(pptxgenjs, docx) | 번들의 잠금 파일(npm ci) |
| 글꼴 Noto Sans·Serif CJK | SHA-256 |

- **만들기:** AI의 명령은 srt(macOS Seatbelt) 안에서 로그인한 사용자로 돕니다. 네트워크 없음, 홈 폴더·팀 폴더·키체인·다른
  프로그램 접근 없음, 그 채팅의 작업 폴더에만 씁니다(프로젝트 채팅도 그 채팅의 작업 폴더에서). 게스트가 아닌 모든 팀원에게
  켜져 있는 "문서 모드"이고, 설정 화면에는 한 줄로 켜져 있다고 나옵니다. 명령은 하나하나 활동 로그에 남습니다. 끄려면
  `~/TeamAX/config/office.env`에 `TEAMAX_DOCUMENTS_MODE=0`을 넣고 `teamax restart`(쪽 보기는 그대로). 명령 하나는 이 사용자 프로세스 수(지금 + 한도)와 CPU
  시간을 넘을 수 없고, 끝나면 그 명령이 남긴 프로세스도 끝냅니다.
- **보기:** LibreOffice가 쪽을 그림으로 그립니다. 자기 `sandbox-exec` 프로필 안에서: IP 네트워크 없음, `/Users` 아래는 앱·글꼴·
  빈 작업 폴더만 읽기, soffice 말고는 실행·fork 없음, 클립보드·키체인·창 서버 접근 없음, 다른 앱·URL·Apple 이벤트 없음.
  쓰는 곳은 작업 폴더와 LibreOffice 자신의
  파이프(`/private/var/tmp/OSL_PIPE_…`, 듣기만, 다른 LibreOffice에 연결 못 함)뿐입니다.
- **업데이트:** 위 "자동 업데이트" 4번. LibreOffice 보안 수정은 목록의 새 고정 버전으로 다음 업데이트에 들어옵니다.
- **받지 못했을 때:** 경고만 하고 서버는 그대로 돕니다. AI는 더 단순한 파일(`make_file`)을 만들고 그렇다고 말합니다. 다음
  업데이트가 다시 받습니다.
- **Intel 맥:** 같은 목록에 Intel용 LibreOffice·Python·node가 있지만 아직 Intel 맥에서 시험하지 않았습니다.
- 지우기: `office-uninstall.sh`가 `kit/`도 지웁니다.
