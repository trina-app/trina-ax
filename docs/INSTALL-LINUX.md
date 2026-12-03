# 리눅스 서버에 설치하기 (자체 설치)

같은 코드를 세 가지로 쓴다: **Trina AX 호스팅**(별도 서비스), **자기 리눅스 서버**(이 문서, 무료), **사무실 맥 미니**
(`docs/OFFICE.md`). 호스팅도 이 문서와 같은 설치 키트(`install-linux.sh` + 리눅스 번들)를 `--hosted`로 쓴다.

릴리스 키트와 설치기는 공개되어 있습니다. [GitHub Releases](https://github.com/trina-app/trina-ax/releases)에서
게시된 버전과 파일을 확인하세요. 이 문서는 설치 절차를 설명하며 모든 배포판·장비에서의 동작 보장은 아닙니다.

현재 버전은 [최신 릴리스](https://github.com/trina-app/trina-ax/releases/latest)에서 확인하세요. GitHub Releases와 트리나 업데이트 피드(`https://updates.trina.app`, 2026-10-29부터 운영)에서 배포합니다. 설치된 서버는 피드의 `server/stable.json`(서명됨)에서 업데이트를 받습니다(8장).

[English](INSTALL-LINUX.en.md) · [윈도우 PC(WSL2)](INSTALL-WINDOWS.ko.md) · 전용 서버나 VM에서 설치하세요. **systemd가 PID 1이고 cgroup v2가 필요합니다. 일반 Docker 컨테이너는 운영 설치 대상이 아닙니다.**

## 한눈에 보는 순서

순서대로 하세요. 각 단계에 어느 기계에서 하는지 적었습니다.

1. **서버:** [2. 요구 사항](#2-요구-사항)을 확인합니다.
2. **서버:** 비어 있는 새 폴더에서 [3. 키트 받기와 확인](#3-키트-받기와-확인)의 명령을 실행합니다. 끝나면 푼 키트 폴더
   (`TrinaAX-server-<버전>-linux-<아키텍처>`) 안에 있습니다.
3. **서버, 그 키트 폴더 안에서:** [4. 설치](#4-설치)를 실행합니다.
4. **내 컴퓨터:** SSH 터널과 설정 화면을 엽니다([5. 첫 설정](#5-첫-설정)). 그다음 owner와 팀을 만듭니다.

[부록: 소스에서 키트 만들기](#부록-소스에서-키트-만들기-개발용)는 개발자용입니다. 설치할 때는 건너뛰세요.

## AI 에이전트로 설치하기

1–3단계는 AI 코딩 에이전트(Claude Code, Codex)에게 맡길 수 있습니다. 에이전트를 서버에서 실행하거나, SSH로 서버에
들어갈 수 있는 내 컴퓨터에서 실행하세요. 아래 프롬프트를 복사해 넣으세요.

```text
이 리눅스 서버에 Trina AX를 설치해 줘. https://github.com/trina-app/trina-ax/blob/main/docs/INSTALL-LINUX.md 를 따라 해.
- 서명된 최신 릴리스 키트를 써. 비어 있는 새 폴더에서 "3. 키트 받기와 확인"을 실행하고, 푼 키트 폴더 안에서 "4. 설치"를 실행해.
- 소스에서 빌드하지 마. --allow-unsigned는 절대 쓰지 마.
- sudo 명령마다 실행 전에 무엇을 하는지 한 줄로 알려 줘. 점검이 실패하면 멈추고 나에게 물어봐.
- owner 계정은 만들지 마. 설치 코드를 이 채팅에 보여 주지 마.
- 마지막에 "sudo mycel-ctl status"를 실행하고 결과를 요약해 줘. 그리고 내 컴퓨터에서 실행할 SSH 터널 명령, 설정 화면 주소, 설치 코드를 보는 명령을 알려 줘.
```

owner와 팀은 설정 화면에서 직접 만드세요. 에이전트도 이 문서를 읽고 따라 하므로, 팀원을 초대하기 전에 에이전트가 한
일을 확인하세요.

## 1. 이런 경우에 씀

- 회사 서버나 클라우드 VM(우리 호스팅이 아닌 곳)에 팀 서버를 직접 둘 때. 파일을 회사 서버에 보관하려는 경우. 단, AI가 읽는 문맥은 모델 제공사로 전송된다.
- 맥 미니 없이 리눅스 한 대로 팀 서버를 운영할 때(처리 인원 실측 보장 아님).
- 한 서버 = 한 팀이다. 여러 팀이면 팀마다 VM(또는 LXC 컨테이너)을 하나씩 둔다.

## 휴대폰·데스크톱 앱으로 들어오기

팀원은 앱 첫 화면에 받은 초대 링크(또는 팀 초대 링크)를 붙여 넣어 들어와요. 직접 설치한 서버는 전체 주소로 넣고, 앱은 트리나가 운영하지 않는 주소에 처음 연결할 때 한 번 확인해요.

- **데스크톱 앱**: 컴퓨터가 믿는 인증서가 필요해요. 자체 서명 인증서는 첫 확인에서 실패해요.
- **휴대폰 앱**: 공인 인증 기관의 https 인증서가 필요하고(자체 서명·사용자가 설치한 인증 기관은 믿지 않아요), `GET /api/health`가 리다이렉트 없이 바로 답해야 해요.
- **휴대폰 알림**은 기본으로 트리나 알림 서비스(`https://push.trina.app`)를 거쳐 가요. 끄려면 `MYCEL_PUSH_GATEWAY=off`(또는 `''`), 직접 운영하는 게이트웨이를 쓰려면 그 `https://` 주소를 넣어요. 변수를 넣지 않았다면 소유자나 관리자가 설정 › 알림 › 휴대폰에서도 고를 수 있어요.
- **팀 주소**는 로그인한 사람 누구나 설정 › 앱에서 보고 복사할 수 있어요.
- **누른 링크**: 앱은 `*.trina.app`의 초대 링크만 바로 열어요(유니버설 링크·앱 링크). 직접 설치한 서버의 주소에서는 링크가 브라우저로 열리고, 가입 화면의 **앱에서 열기**(`trina-ax://open?url=…`)로 데스크톱·휴대폰 앱을 열 수 있어요. 어느 쪽이든 앱은 "{주소}에 연결할까요?"를 먼저 묻고, 답하기 전에는 아무것도 열지 않아요.

## 리눅스 데스크톱 앱

이 절은 서버가 아니라 리눅스 컴퓨터에서 쓰는 팀 데스크톱 앱 이야기다. x64와 arm64용이 있다.
웹사이트의 다운로드 페이지나 [최신 GitHub Release](https://github.com/trina-app/trina-ax/releases/latest)에서 받고, 시스템에 맞춰 고른다.

| 파일 | 대상 | 업데이트 |
|---|---|---|
| `Trina-AX-<v>-linux-amd64.deb`, `Trina-AX-<v>-linux-arm64.deb` | Ubuntu 24.04, Debian 12·13과 그 위에 만든 시스템 | 새 버전이 나오면 앱이 알려 준다. 새 .deb를 그대로 덮어 설치한다 |
| `Trina-AX-<v>-linux-x86_64.AppImage`, `Trina-AX-<v>-linux-arm64.AppImage` | 그 밖의 배포판(Fedora, Arch …) | 스스로: 팀 서버에서 받아, 서명된 릴리스가 그 파일을 가리킬 때만, 앱이 끝날 때 바꾼다 |

**.deb** (App Center로 열거나 터미널에서):

```sh
sudo apt install ./Trina-AX-<v>-linux-amd64.deb
```

앱 목록에 앱을 넣고, `trina-ax://` 링크(웹의 **앱에서 열기**)가 앱을 열게 하고, AppArmor 프로필(`/etc/apparmor.d/trina-ax`)을
깐다. 그래서 Ubuntu 24.04가 user namespace를 막아도 Chromium 샌드박스가 돈다. `sudo apt remove trina-ax`가 이것을 모두 지운다.
데이터는 `~/.config/Team AX`에 남는다. 그것까지 지우려면 그 폴더를 지운다.

**AppImage:**

```sh
chmod +x Trina-AX-<v>-linux-x86_64.AppImage
./Trina-AX-<v>-linux-x86_64.AppImage
```

- **FUSE:** AppImage는 FUSE의 `fusermount3`(또는 `fusermount`)로 자기 자신을 마운트한다. GNOME·KDE 데스크톱에는 이미 있고,
  최소 설치 시스템이면 `fuse3`를 설치한다(Fedora `sudo dnf install fuse3`, Arch `sudo pacman -S fuse3`, Debian·Ubuntu
  `sudo apt install fuse3`). FUSE 2 라이브러리는 필요 없다. 0.5.18 이하의 AppImage는 아직 FUSE 2가 필요하다: Fedora는 `fuse`
  패키지(`fusermount`와 `fuse-libs`를 함께 설치한다. `fuse-libs`만으로는 안 된다), Arch `fuse2`, Ubuntu 24.04 `libfuse2t64`.
  이 AppImage들은 스스로 새 방식으로 업데이트된다.
- **샌드박스:** 앱은 Chromium 샌드박스 안에서만 돈다. AppArmor 프로필이 없는 프로그램의 user namespace를 막는 시스템(Ubuntu 24.04
  이후)에서는 AppImage가 샌드박스를 쓸 수 없어서, 앱이 ".deb를 설치하세요"라고 말하고 끝난다. 거기서는 .deb를 쓴다. AppImage를
  손으로 `--no-sandbox`와 함께 띄워도 같이 거절한다. .deb의 앱도 `--no-sandbox`로 띄우지 않는다.
- 메뉴 항목과 링크 처리기를 만들지 않는다. `trina-ax://` 링크가 필요하면 .deb를 쓴다.
- 스스로 업데이트하려면 쓸 수 있는 폴더(예: `~/Applications`)에 둔다.

**키링:** "내 컴퓨터의 앱"은 설정값(토큰, 키)을 Secret Service를 통해 시스템 키링(GNOME Keyring 또는 KWallet)에 둔다. 세션에
키링이 없으면(창 관리자만 쓸 때, `gnome-keyring` 없는 Xfce 등) 설정을 저장하지 않고 앱이 그렇게 알려 준다. 연결은 설정 없이도 된다.
로그인 쿠키도 키링이 있으면 Chrome처럼 그것으로 보호된다. Chromium이 모르는 데스크톱(sway, i3 등)에서는 키링이 떠 있어도 Electron이
그것을 고르지 않을 수 있다. 거기서는 앱을 `--password-store=gnome-libsecret`(또는 `kwallet6`)로 띄운다.

**받은 파일 확인**(버전의 GitHub Release에 있는 서명된 체크섬으로):

```sh
V=<version> # 예: 0.5.18
BASE="https://github.com/trina-app/trina-ax/releases/download/v$V"
F="Trina-AX-$V-linux-amd64.deb"
curl -fLO "$BASE/$F" -fLO "$BASE/SHA256SUMS" -fLO "$BASE/SHA256SUMS.sig"
sha256sum --ignore-missing -c SHA256SUMS
# SHA256SUMS의 서명: 이 저장소의 릴리스 키로(Bun 필요)
git clone --depth 1 --branch "v$V" https://github.com/trina-app/trina-ax trina-ax-src
bun trina-ax-src/scripts/release/release-ci.ts verify-sums SHA256SUMS
```

`verify-sums`는 그 버전 소스의 릴리스 키로 `SHA256SUMS.sig`를 확인한 뒤, `SHA256SUMS`에 있고 같은 폴더에 있는 파일을 모두 확인한다.
앱 안의 업데이트는 같은 릴리스 서명을 스스로 확인한다.

## 2. 요구 사항

| 항목 | 값 |
|---|---|
| OS | 데비안 13(권장), 데비안 12, 우분투 24.04. 우분투 22.04·RHEL 계열은 받지 않음(설치 점검이 거부) |
| CPU | amd64(SSE4.2 이상) 또는 arm64 |
| 메모리 | 4 GB 이상 권장(2 GB면 동시 실행 1) |
| 디스크 | 20 GB 이상(팀 파일 + 버전 기록 + 휴지통 + 로컬 백업, 앱 약 1–1.5 GB: 8장 "보관하는 버전") |
| 커널 | 6.12 이상 권장. 그 미만은 턴끼리 추상 소켓·시그널을 막지 못함(진단이 경고) |
| 기타 | systemd(PID 1), cgroup v2, 인터넷(설치·업데이트·AI 모델) |

**서버의 공인 주소:** 서버는 시작할 때와 30분마다 릴리스 피드(`https://updates.trina.app/ip`)에 IPv4·IPv6로 한 번씩 물어 자기 공인 주소를 알아 둡니다. AI가 여는 웹 주소가 그 주소(서버 앞의 공유기·NAT로 되돌아오는 길)면 거절합니다. 그 주소를 모르는 동안(인터넷이 없거나 피드로 나가는 연결이 막힌 서버)에는 AI가 여는 모든 웹 주소를 사람에게 묻고, 예약 작업은 웹 주소를 열지 못합니다. 피드에 묻지 않게 하려면 `/etc/default/mycel`에 `MYCEL_EXIT_ADDRESS_CHECK=off`를 넣으세요(그러면 계속 묻습니다).

**HWP/HWPX 미리보기:** 선택해서 설치하는 '한글 문서 미리보기' 플러그인입니다. 관리 > 플러그인의 공식 목록에서 설치하면 서버가 고정된 빌드를 릴리스 피드(업데이트를 받는 주소)에서 https로 받으므로, 서버에서 그 주소로 나가는 연결이 열려 있어야 합니다. 기본 릴리스 키트에는 rhwp 실행 파일을 포함하지 않습니다. Debian 12는 제품 지원 대상이지만 HWP 미리보기는 사용할 수 없고, 관리 화면에 '이 서버에서는 쓸 수 없어요'로 보입니다(glibc 2.36; 고정 렌더러는 2.39 필요). AI의 한글 문서 만들기·채우기도 이 플러그인과 함께 켜지므로 Debian 12에서는 쓸 수 없습니다. 원본 다운로드와 기존 글자 읽기는 유지됩니다. OS 최소 지원 버전은 바꾸지 않습니다. 실행 조건과 한계는 [HWP 런타임 안내](../resources/hwp/README.md)를 참고하세요.

**PDF의 한글·일본어·중국어:** AI가 만드는 PDF는 키트에 든 Noto Sans CJK 글꼴(`app/<버전>/fonts/`, OFL-1.1, 고지는 `licenses/noto-sans-cjk/`)로 그립니다. 리눅스 서버에는 이 글자들을 그릴 글꼴이 없어서, 0.2.15까지는 PDF의 한글이 빈 네모로 나왔습니다. 서버에 글꼴 꾸러미를 따로 설치할 필요는 없고, 이미 설치한 서버도 평소 업데이트로 글꼴을 받습니다(root 단계·apt 없음). 그 전에 만든 PDF는 다시 만들어야 합니다. 글꼴 때문에 키트가 약 32 MB(풀면 40 MB) 커졌습니다.

설치 전에 바꾸지 않고 확인만 한다:

```sh
sudo ./install-linux.sh check --from .
```

**글자 인식(OCR):** Linux 서버는 글자 인식을 하지 않는다. AI가 사진·스캔 PDF 페이지를 읽으면 이미지를 직접 보고(관리자 > 팀 설정 "이미지·PDF 페이지·영상 장면을 AI에게 보내기", 기본 켜짐), 스캔 문서와 사진은 글자로 검색되지 않는다. Claude Code의 검색과 같다.

**영상·오디오:** AI는 영상·오디오 파일을 배포판의 ffmpeg·ffprobe(`ffmpeg` 패키지 5.1 이상, 다른 패키지와 함께 apt로 설치, 키트에 넣지 않음)로 읽는다. 장면과, 팀 설정 › 음성 입력에서 허용하면 받아쓰기. 디코더가 사람들이 올린 파일을 읽으므로 Debian·Ubuntu 보안 업데이트를 켜 둔다(예: `unattended-upgrades` 패키지; ffmpeg 보안 수정이 이 길로 온다). ffmpeg가 없으면 AI가 이 서버에서는 영상을 읽을 수 없다고 말한다.

## 3. 키트 받기와 확인

릴리스 키트는 GitHub Releases에 있다(태그 `v<버전>`마다 amd64·arm64 키트, `SHA256SUMS`와 서명).

빈 다운로드 폴더에서 최신 버전을 한 번만 선택해 모든 파일에 같은 버전을 사용합니다.

```sh
V=$(curl -fsSL -o /dev/null -w '%{url_effective}' https://github.com/trina-app/trina-ax/releases/latest)
V=${V##*/v}
ARCH=amd64 # use arm64 for an ARM server
BASE="https://github.com/trina-app/trina-ax/releases/download/v$V"
KIT="TrinaAX-server-$V-linux-$ARCH.tar.gz"
curl -fLO "$BASE/$KIT"
curl -fLO "$BASE/SHA256SUMS"
python3 - "$KIT" <<'CHECK'
import hashlib, pathlib, sys
name = sys.argv[1]
entries = {parts[1].lstrip('*'): parts[0] for line in pathlib.Path('SHA256SUMS').read_text().splitlines() if len(parts := line.split()) == 2}
assert name in entries, 'Artifact missing from SHA256SUMS'
assert hashlib.sha256(pathlib.Path(name).read_bytes()).hexdigest() == entries[name], 'Checksum mismatch'
print('Checksum OK')
CHECK
tar xzf "$KIT"
cd "TrinaAX-server-$V-linux-$ARCH"
./app/$V/root/mycel-ctl verify-bundle "./app/$V"
sudo ./install-linux.sh check --from .
```

체크섬은 전송 손상을 확인하며 독립적인 진위 보증은 아닙니다. 번들 검증기는 내장 릴리스 서명을 확인하고 설치기도 재확인합니다. 공개 릴리스에 `--allow-unsigned`를 쓰지 마세요. 실행 전에 소스와 배포 신뢰 경로를 확인하세요.


## 4. 설치

서버에서, 3장에서 푼 키트 폴더(`install-linux.sh`가 있는 `TrinaAX-server-<버전>-linux-<아키텍처>`) 안에서 실행합니다.

```sh
sudo ./install-linux.sh install --from . --engine claude --engine codex
```

- 계정 `axserver`(서버)·`axagent`(AI 엔진)을 시스템 계정으로 만든다. 모든 파일은 `/var/lib/mycel` 아래.
  개발 환경을 켜면 AI가 돌리는 명령(`box_shell`)용 계정 `axrun`도 만든다. 데이터베이스·비밀·설정에는 손이 닿지 않는다
  (업데이트도 알아서 옮긴다. [결정](decisions/20261202-devenv-run-account.md)).
- 시스템 패키지는 키트 안의 한 목록(`app/<버전>/root/packages.json`, 저장소의 `scripts/system/packages.json`)에서 apt로
  설치한다(`--skip-apt`로 끔). 호스팅 서버의 이미지도 같은 목록에서 설치하므로, 기본 설치는 호스팅 서버와 같은 패키지를 갖는다.
  - 늘 설치(`--minimal`에서도): bubblewrap, nftables, poppler-utils, ffmpeg, libheif-examples 등 서버가 쓰는 것. 설치할 수
    없거나 목록의 최소 버전보다 낮으면 설치를 멈춘다.
  - 기본 설치(`--minimal`이면 빠짐): 한중일 글꼴(fonts-noto-cjk), AI가 Word·PowerPoint·Excel 파일의 쪽을 볼 때 쓰는 LibreOffice와
    Carlito·Caladea 글꼴(Debian 13은 DSA-6635-1 보안 수정 이상), 개발 환경의 도구(python3, git, build-essential, ripgrep,
    Debian의 chromium …; 패키지만 넣고 개발 환경은 켜지 않는다. 켜는 것은 `scripts/dev-env/srt/install-srt.sh`), 그리고 HTML을
    PDF로 바꾸는 헤드리스 브라우저. 이것들이 설치되지 않으면 경고만 하고 계속한다(`repair`가 다시 시도).
  - 브라우저: 목록이 고정한 Chrome for Testing `chrome-headless-shell`(버전과 SHA-256 고정)을
    `/opt/trina/chrome-headless-shell/<버전>/`에 받고 `current` 링크를 건다. root 소유이고 다른 계정은 쓸 수 없다.
    `/etc/default/<id>`의 `MYCEL_HTML_PDF_BROWSER`가 이 브라우저를 가리킨다. 새 버전은 받아서(최대 8분) 확인하고 한 번
    실행해 본 뒤(`--version`) `current`를 옮긴다. 실행되지 않으면 옛 버전이 그대로 남는다. 바로 앞 버전은 다음 전환 때까지 남긴다
    (인쇄가 아직 쓰고 있을 수 있다). 같은 기계의 다른 설치가 둔 더 새 브라우저는 그대로 둔다. 단 목록이 그 버전을 취소하면
    (`"revoked"`: 잘못 고정한 버전을 되돌림) 맞춤이 고정 버전으로 되돌린다.
  - 업데이트: 목록은 모든 릴리스의 root 파일(`root/packages.json`, Linux 부분만)이라 목록이 바뀐 릴리스는 root 업데이트다. 오피스 Mac의 다운로드만 바뀐 릴리스는 root 업데이트가 아니다. `mycel-ctl update`가
    root 파일과 앱을 넣은 뒤 맞춤(`packages.sh sync`: 빠진 패키지, 그다음 브라우저)을 따로 된 systemd 유닛
    `<id>-packages-sync.service`로 시작하고 바로 끝난다. 그래서 느린 받기가 업데이트 시간에 들어가지 않는다. 맞춤은 결과를
    `root/packages.synced`에 적고, 돈 시스템(`/etc/os-release`와 machine-id)도 적는다. 그래서 다시 설치한 서버는 다시 맞춘다. `sudo mycel-ctl status`와 관리자 › 시스템 › 진단("시스템 패키지")에 보인다. 그 기록이
    `root/`의 목록과 다르면(예: 옛 `mycel-ctl`이 릴리스를 설치했을 때) 업데이트 타이머가 업데이트 시간에 맞춘다. *끝내지 못한*
    맞춤(받기나 apt 실패, dpkg 잠금이 5분 넘게 잡힘)은 6시간 뒤 타이머가 다시 하고, *관리자가 할 일이 있는* 맞춤(빈 공간 부족,
    사람 없이 apt를 돌리면 안 되는 서버)은 타이머가 건드리지 않고, 관리자가 직접 돌리는 `sudo mycel-ctl update`나
    `sudo ./install-linux.sh repair`가 다시 한다. 맞출 일이 남아 있어도 앱이 스스로 받는 릴리스를 타이머가 대신 받지는 않는다:
    타이머는 내려받지 않고 옆에서 맞추기만 한다. 사람 없이 도는 맞춤은 이 설치 프로그램으로 `--skip-apt` 없이 설치한 서버와
    호스팅 서버에서만 apt를 돌린다. 목록 전에 설치한 자체 설치 서버에서는 빠진 것만 알리고, `repair`가 설치한다. 맞춤 중 apt는 따로 된 임시 systemd 유닛으로
    돈다(`systemd-run`, 기록은 `/var/log/trina-packages-apt.log`). 그래서 업데이트 작업이 멈춰도 dpkg가 중간에 끊기지 않는다.
    apt는 dpkg 잠금을 기다리고, 먼저 빈 공간을 확인하고, 브라우저 라이브러리를 따로 한 번에 설치한다. 맞춤은 앱 업데이트를
    붙잡지도 실패시키지도 않는다. 맞춤이 `MYCEL_HTML_PDF_BROWSER`를 쓰기 전에도 서버는 `/opt/trina/chrome-headless-shell/current/`의
    브라우저를 스스로 찾는다.
  - 패키지 버전: 배포판 릴리스(Debian 12·13, Ubuntu 24.04)를 고정하고, 패키지마다 최소 버전을 확인한다. 그 릴리스의 최신
    버전(보안 업데이트 포함)을 설치하고, 정확한 버전은 고정하지 않는다(미러가 옛 버전을 지우면 설치가 깨진다).
  - tesseract는 더 이상 설치하지 않는다(이미 있어도 쓰지 않음).
- 엔진 바이너리는 공식 주소에서 받아 고정된 SHA-256과 비교한다(번들에 넣지 않음).
- 방화벽(nftables)을 먼저 넣고, 실패하면 설치를 멈춘다: AI 엔진 계정은 `127.0.0.1:<모델 프록시 포트>` 말고는 아무 데도 못 나간다.
- systemd 유닛: `mycel-firewall.timer`, `mycel-launcher.service`, `mycel-server.service`, `mycel-update.timer`.
- 마지막 줄이 `installed …`이면 성공. 실패하면 이유를 출력하고 1로 끝난다.

자주 쓰는 옵션: `--id ID`(한 서버에 시험 설치를 하나 더. systemd 자체 그룹 이름인 `system`·`user`·`machine`·`capsule`은 쓸 수 없다), `--port N`(기본 47820), `--proxy-port N`(기본 47821),
`--tls-port N`(사무실 안 직접 연결, 기본 끔), `--no-auto-update`, `--plan FILE`(요금제 파일, 아래 9장),
`--minimal`(늘 필요한 패키지만. repair·update가 기억하고, `--no-minimal`로 되돌린다).

공개 주소와 연동(7장 "공개 주소"):

- `--public-host HOST`: 팀의 공개 주소 `https://HOST`(`server.json`의 `tunnel.host`). `none`이면 지운다.
- `--app-connectors`: 팀원이 자기 Claude(Claude Code, Claude Desktop, claude.ai)를 이 서버에 연결한다(앱 커넥터,
  `https://HOST/mcp`). 공개 주소가 있어야 한다. `--no-app-connectors`로 끈다.
- `--google-drive-client FILE`: 개인 Google Drive 연결용 OAuth 클라이언트(`docs/GOOGLE-DRIVE.md`). Google Cloud에서 받은
  JSON을 그대로 주면 된다.

`repair`와 `update`는 `--public-host`와 `--app-connectors`를 기억한다. Drive 클라이언트 파일은 기억하지 않고, 설치된 파일을
그대로 둔다. 잘못된 값은 아무것도 바꾸기 전에 거절한다.

### 회사 HTTP 프록시 뒤의 서버

서버가 회사 프록시로만 인터넷에 나갈 때의 설정이에요(2026-11-16 Debian 13 + squid로 확인, QA TC-2860). 명령과 프록시가 허용할 호스트 목록은 영어 문서 [Behind an HTTP proxy](INSTALL-LINUX.en.md#behind-an-http-proxy)에 있어요. 요약:

1. apt: `sudo`는 셸의 프록시 변수를 apt에 넘기지 않아요. `/etc/apt/apt.conf.d/95proxy`에 `Acquire::http::Proxy`, `Acquire::https::Proxy`를 쓰세요.
2. 설치 프로그램: 셸에 `https_proxy`/`http_proxy`/`no_proxy`(대문자도)를 정하고 `sudo -E ./install-linux.sh install …`로 실행하세요. `repair`, `update`도 `sudo -E`로요.
3. 서버: 같은 변수를 `/etc/default/mycel`에 넣고 `sudo systemctl restart mycel-server`. `NO_PROXY`에 `127.0.0.1,localhost`를 남기세요. 이게 없으면 AI 키 확인이 "확인 중…", 답이 "생각 중…"에서 멈춰요.
4. 루트 업데이트 타이머(`mycel-update.service`)는 `/etc/default/mycel`을 읽지 않아요: systemd drop-in으로 `HTTPS_PROXY`를 주세요.

아직 프록시를 쓰지 않는 것: 서버의 공인 주소 확인(`https://updates.trina.app/ip`)과 AI가 여는 웹 페이지는 직접 연결해요. 프록시로만 나갈 수 있으면 공인 주소가 "알 수 없음"이 되고, AI가 여는 웹 주소마다 사람에게 묻고 예약 작업은 열지 않아요. 관리 › 시스템은 첫 확인 전에는 "아직 확인하지 않았어요", 확인이 실패하면 "업데이트 서버에 연결하지 못했어요"라고 해요(프록시가 `updates.trina.app`을 허용하는지 확인하세요).

## 5. 첫 설정

서버에는 화면이 없으므로 SSH 터널로 연다.

```sh
# 서버에서: 설치 코드 보기(서버가 읽는 data/setup-token과 같은 값, 남에게 보이지 않게)
sudo cat /var/lib/mycel/setup/code
# 내 PC에서: 터널을 열고 이 창을 열어 둔다
ssh -L 47820:127.0.0.1:47820 <서버>
# 내 PC의 브라우저: http://127.0.0.1:47820/setup?token=<설치 코드>
```

팀 이름, 언어, owner 계정을 만든다. 설정이 끝나면 서버가 설치 코드(`setup/code`와 `data/setup-token`)를 지운다. 한 번 쓰면
끝이다(예전 서버가 남긴 `setup/code`는 다음 repair·update나 데이터를 남기는 제거가 지운다). **팀 시간대는 이 브라우저의 시간대로
정해진다**(관리자 › 팀 설정 › 팀 시간대에서 바꿈).
오늘·이번 달 사용량, 예약 작업, 야간 백업이 이 시간대를 따른다(서버 자체는 보통 UTC로 돈다).

이 터널 주소(`http://127.0.0.1:47820`)로 연 화면에서 만든 초대·비밀번호 재설정·팀 링크는 **이 PC에서만 열린다**(화면에도 안내가
뜬다). 팀원을 초대하기 전에 7장의 팀 주소를 정하고, 그 주소로 들어와서 링크를 만든다.

첫 주: **권한 → AI 연결 → 팀원 초대 → 첫 스킬 → 첫 백업**.

1. 관리자 › 부서와 관리자 › 폴더 권한에서 접근 범위를 정하고 두 계정으로 확인합니다.
2. 아래 6장에서 허용된 AI 연결을 등록합니다. 새 팀은 회사 연결 하나를 팀 전체가 쓰는 설정이 기본 켜짐이며 기존 선택은 유지됩니다. 개인 연결이 우선이고 연결별 동의가 필요합니다. 설정은 제공사 약관상 허가가 아닙니다.
3. 7장의 팀 주소를 준비하고 그 주소로 들어온 뒤 관리자 › 멤버·초대에서 초대 링크를 만들어 소수 팀원에게 전달합니다.
4. 파일 화면에서 팀장이 `skills/회의-정리/SKILL.md`를 만들고 아래 예시를 저장합니다. 새 채팅에서 `/`로 골라 가상 회의록의 출처·결과를 비교합니다.
5. 10장의 백업·보관본과 복구 연습을 완료합니다.

```md
---
name: 회의-정리
description: 허용된 회의록의 결정과 할 일을 정리합니다.
---
읽을 수 있는 회의록만 사용하세요. 결정·담당·기한을 표로 정리하세요.
없는 정보는 확인 필요로 표시하고 출처 파일을 적으세요.
사람이 검토할 초안을 내 개인 폴더에 저장하세요.
```

## 6. AI 연결

- owner가 브라우저에서 **관리자 › AI 제공사**로 연결한다: Claude(구독은 "Claude 구독 연결" 버튼으로 브라우저에서 승인하고 코드를 붙여 넣기,
  또는 `claude setup-token` 토큰 붙여 넣기; 또는 Anthropic API 키), Codex(ChatGPT 기기 로그인 또는 OpenAI API 키). 진짜 토큰·키는 서버의 열쇠로 봉인되고 AI 엔진에는 가지 않는다(모델
  프록시가 요청마다 바꿔 끼움). 자체 설치는 네 종류를 다 쓸 수 있고(구독을 팀이 함께 쓸 때의 약관 안내가 화면에 뜸),
  `server.json`의 `engine.credentialKinds`로 좁힐 수 있다. 호스팅도 기본으로 네 종류를 지원하지만 실제 허용 범위는 운영 설정과 제공사 약관을 따릅니다.
- CLI 대체(브라우저 연결이 안 될 때만): `sudo /var/lib/mycel/root/set-claude-token < 토큰파일`(표준 입력만),
  Codex는 `sudo mycel-ctl codex-login`. 다음 시작 때 AI 연결로 옮겨진다.
- 팀 API 엔진(OpenAI 호환, 실험 단계)은 관리자 › AI 제공사 › API 엔진. 자체 설치는 사내 주소(예: 로컬 Ollama)도 된다.

## 7. 팀원 연결

- 중계: `https://<팀>.trina.app`(관리자 › 시스템 › 연결). 서버는 밖으로만 연결하므로 열 포트가 없다. 공식 중계는
  등록이 닫혀 있어(작업 증명만으로는 `registration_closed`) 계정 콘솔의 공식 중계 애드온에서 받은 **연결 코드**를 함께
  넣는다. 자체 중계(`self-relay`)는 코드 없이 된다.
- 사무실 안 직접 연결: 설치 때 `--tls-port 8443`. 서버의 방화벽(ufw·firewalld)에서 그 포트를 연다.
- 공개 주소: Cloudflare Tunnel 같은 터널이 `https://<HOST>`를 `127.0.0.1:47820`(`--port`)으로 보낸다. 터널(cloudflared와
  그 토큰)은 설치기 밖에서 만든다. 그다음 `sudo ./install-linux.sh repair --public-host <HOST>`. 앱 커넥터와 Google Drive도
  쓰면 같은 줄에 `--app-connectors --google-drive-client client_secret.json`을 붙인다. Drive 클라이언트의 승인된 리디렉션
  URI는 `https://<HOST>/api/integrations/google-drive/callback`이어야 한다.

## 8. 업데이트

트리나 업데이트 피드(`https://updates.trina.app`)는 2026-10-29부터 운영한다. 서버는 피드의 `server/stable.json`(서명됨)에서 새 버전을 받는다. 2026-10-29 실제 시험에서 리눅스 서버가 피드로 0.2.4에서 0.2.5로 업데이트했다. 피드 없이 업데이트하려면 새 GitHub Release 키트의 체크섬·서명을 확인하고 기존 설치를 백업한 뒤 설치기를 다시 실행한다. 설치기의 `update`(와 `repair`)는 새로 필요한 것을 팀 서버가 도는 동안 먼저 설치한다: 목록의 시스템 패키지, 헤드리스 브라우저, Google Workspace 라이브러리, `--engine`으로 준 엔진. 그다음에야 서버를 멈추고 `app/current`를 바꾸고 다시 켠다. 서버가 멈춰 있는 시간은 보통 1분이 훨씬 안 된다. 전체 시간은 릴리스가 패키지를 많이 더하거나(0.4로 설치한 서버의 첫 0.5 업데이트는 빌드 도구·Chromium 라이브러리·한중일 글꼴·브라우저 등 약 1 GB) 네트워크가 느리면 10분 가까이 걸릴 수 있다. 새 패키지가 없는 업데이트는 1~2분이면 된다. `./install-linux.sh check --from .`는 키트가 설치할 것을 보여 주고 아무것도 바꾸지 않는다. 무엇이든 설치하기 전에 설치 폴더 디스크의 빈 공간을 확인한다(새 버전 사본, root 파일, 업데이트 뒤 서버가 마이그레이션 전에 만드는 DB 사본, 여유 512 MB). 모자라면 "약 X GB가 필요한데 Y GB만 비어 있다"고 알리고 아무것도 바꾸지 않은 채 끝나며 서버는 계속 돈다. 새 버전은 서버가 도는 동안 root만 쓰는 폴더(`.install-stage`)에 복사한다. 서버를 멈춘 뒤 무언가 실패하면 `root/`(`root/VERSION` 포함)를 원래대로 되돌리고, 이번에 넣은 버전 폴더를 지우고, 멈추기 전에 돌던 유닛을 다시 켠 뒤 0이 아닌 코드로 끝난다(QA TC-339: 예전에는 공간이 모자라면 두 유닛이 멈춘 채 남았다). `app/current`를 바꾼 뒤의 실패나, 버전을 바꾸지 않는 실행의 마지막 단계(엔진 방화벽, 유닛)에서의 실패는 새 root 파일을 그대로 두고, 유닛 단계가 아직이었으면 그 파일로 유닛을 만들어 넣은 뒤 유닛을 다시 켠다. 예전 실행이 남긴 반쪽 사본(`app/versions/<버전>.partial`)은 새로 복사하기 전에 지운다. 새 버전이 뜨지 않으면 bootstrap이 이전 버전으로 돌아간다. `sudo mycel-ctl update`도 내려받기 전에 같은 방식으로 확인하고 필요한 공간과 빈 공간을 알린다.

- **앱만 바뀌는 릴리스**: 서버가 스스로 적용한다(`server.json`의 `update.auto: true`, 설치기가 자체 설치에 켬). 팀 시간대의
  업데이트 창(관리자 › 설정 › 업데이트 시간, 기본 03:00–05:00) 안에서, 답변이 하나도 돌지 않을 때만. 새 버전이 켜지지 않으면
  bootstrap이 이전 버전으로 되돌리고, 그 버전은 7일 동안 자동으로 다시 시도하지 않는다. 피드의 단계적 배포(`rollout`, 아래)를 따른다.
- **root 부분(실행기·샌드박스·유닛, root가 따로 두는 1A 프로그램 `mycel-safeops`·`pandoc`)이 바뀌는 릴리스**: 관리자 › 시스템 › 업데이트에 "관리자 권한 필요"가 보이고 진단이 경고한다.
  `mycel-update.timer`가 15분마다 확인하고, 팀 시간대의 업데이트 시간(관리자 › 설정 › 업데이트 시간, 비었으면 03:00–05:00)
  안에서 진행 중인 답변이 없을 때만 설치한다. 답변이 돌고 있으면 끊지 않고 조용해질 때까지 기다린다(한 번에 최대 1시간,
  업데이트 시간이 끝나면 다음 날). 사흘 동안 그런 때가 없으면 다음 업데이트 시간에 최대 10분 기다린 뒤 설치한다. 업데이트
  시간 밖의 확인은 네트워크 없이 바로 끝난다. 바로 하려면 `sudo mycel-ctl update`. 피드의 `rootSince`(그 릴리스와 같은 root
  부분을 가진 가장 오래된 릴리스)보다 root 부분(`root/VERSION`)이 오래된 서버는 root 업데이트로 받고(root 릴리스를 건너뛴
  서버), 그보다 새롭거나 같은 서버는 앱 업데이트로 스스로 받는다.
  - 설치가 실패하거나 bootstrap이 되돌린 버전은 타이머가 한동안 다시 시도하지 않는다(`root/update-failed.json`). root
    부분을 넣은 뒤 앱이 실패하면 처음엔 20시간(다음 날 업데이트 시간에 다시), 같은 버전이 연달아 실패하면 44시간, 92시간,
    최대 7일. root 부분을 넣기 전에 실패하면(내려받기가 끊김, 해시가 다름, 디스크가 참) 1시간부터 두 배씩 최대 20시간이고,
    조용한 때를 기다린 사흘은 이어서 센다. 그사이 확인마다 내려받고 다시 시작하지 않는다. 그 버전은 서버의 앱 업데이트도
    건드리지 않고 타이머가 다시 시도한다. `sudo mycel-ctl status`에(앱이 0.2.19 이상이면 관리자 › 진단에도) 언제 다시
    시도하는지 보인다. `sudo mycel-ctl update`(root 부분이 이미 들어가 있으면 관리자 › 시스템 › 업데이트에서 바로 하는 업데이트도)는
    기다리지 않고 바로 다시 시도하고, 더 새 릴리스가 나오거나 업데이트가 되면 기다림이 끝난다.
  - 되돌려진 앱이 업데이트 시간을 알려 주지 못하는 옛 버전(0.2.18 이하)이면, root 부분 버전(`root/VERSION`)의 앱
    폴더에 있는 `admin.js`가 팀의 업데이트 시간과 시간대를 읽는다(읽기만). 그것도 안 되면 root가 마지막으로 받아 둔 시간,
    그다음은 `/etc/default/<id>`의 `MYCEL_TEAM_TZ`(없으면 서버 시계)로 03:00–05:00이다.
- **The dev environment on srt is turned on by the installer** (`docs/DECISIONS.md` "Dev environment: the installer
  turns srt on"). On Debian 13 and Ubuntu 24.04 with the default groups and systemd, `install-linux.sh` runs
  `<base>/root/dev-env-srt/install-srt.sh` after the server answers. `--no-dev-env` keeps it off; `--dev-env` stops the
  install when the system cannot have it (Debian 12, `--minimal`, `--no-systemd`). `mycel-ctl update`
  brings new srt files in; `uninstall` removes them.
- **Each dev environment run is a systemd unit `trina-dev@<run id>.service`** (`docs/DECISIONS.md` "Dev environment on
  srt: runs as template units"). `install-srt.sh` writes the template `/etc/systemd/system/trina-dev@.service` (the
  server account, the `<id>-devenv.slice`, the server unit's sandbox lines) and a polkit rule that lets the server
  account start, stop, reset-failed and set-property of these units only. This works on Ubuntu 24.04 too: its systemd
  255 gives polkit the unit name for such a unit (not for a transient scope, which the runner used before). AppArmor
  needs no profile of its own: srt's `apply-seccomp` inherits the installer's `<id>-bwrap` profile, and the sysctl
  `kernel.apparmor_restrict_unprivileged_userns` stays on. One dev environment per machine. An Ubuntu 24.04 server
  installed before this change: `sudo ./install-linux.sh update --from <kit>` (or `repair`) turns it on;
  `mycel-ctl update` alone does not. `systemctl list-units
  'trina-dev@*'` lists the runs while they run.
- **Removed: the box runner** (`docs/DECISIONS.md` "Dev environment: box runner removed, srt only"). The dev
  environment runs only in srt (`scripts/dev-env/srt/install-srt.sh`). Up to v0.5.0-beta.1 every kit had
  `root/mycel-boxd`, and `scripts/dev-env/install-trial.sh` could add the box runner to a server. On a server where it
  ran, `install-linux.sh update` and `sudo mycel-ctl update` do this before the team server starts again. The first
  `sudo mycel-ctl update` to this release runs the `mycel-ctl` of the older version, which does not know this step: run
  `sudo mycel-ctl update` once more after it. That run finds the server at this version, does the step and restarts the
  team server.
  - it stops and disables `mycel-boxd.service`, ends the boxes of the account `mycel-devbox` (`podman rm -af`), unmounts
    the box mounts and deletes the unit file;
  - it deletes the drop-in `/etc/systemd/system/<id>-server.service.d/dev-env.conf` when the drop-in names
    `MYCEL_BOXD_SOCK` and not `MYCEL_DEV_ENV_RUNNER=srt`. The dev environment is then off. To use it again, run
    `install-srt.sh`. A drop-in that `install-srt.sh` wrote stays;
  - it deletes `<base>/root/mycel-boxd` (on every server with systemd);
  - it does not delete the box state, and the result has a note that names it. Box folders were mounts of project
    folders, so a delete through a mount that is still there deletes team files.

  The box state is the account `mycel-devbox`, `<base>/boxd` (box volumes), `<base>/boxd-storage` (the podman storage),
  `/var/lib/mycel-boxd` (an older trial), `/var/lib/mycel-boxd-trial` (the trial's own record) and the packages that the
  trial added. `install-trial.sh` also turned off `<id>-update.timer`. To remove all of it and turn the timer back on,
  run the uninstall script of the last release that has it, as root, **before** `install-srt.sh`: it deletes `dev-env.conf`
  whatever is in it, also the file of srt.

  ```bash
  git -C /path/to/trina-ax show v0.5.0-beta.1:scripts/dev-env/uninstall-trial.sh > /root/uninstall-trial.sh
  sudo bash /root/uninstall-trial.sh --id mycel
  ```

  It unmounts every box folder first and stops if a mount stays, then deletes the state and the account. It also
  restarts the team server. It purges the packages that the trial added (`python3` among them on some servers): add
  `--keep-packages` when srt is used or will be, because srt needs `python3`. Then install srt if the team wants the dev
  environment.
- **더 오래된 릴리스로 내려가지 않음**: `mycel-update.timer`와 `--version` 없는 `sudo mycel-ctl update`는 피드의 버전이 지금 돌고 있는 앱보다 새로울 때만 설치한다(서버의 앱 업데이트와 같은 버전 순서. 0.2.18-pre.1 같은 사전 릴리스가 돌면 0.2.17 피드는 건너뛰고 그렇게 적는다). 일부러 되돌리려면 버전을 준다: `sudo mycel-ctl update --version <버전>`(더 새 root 부분은 그대로 둔다). 업데이트 전 버전으로 팀을 되돌리는 순서는 10장 "업데이트 전 버전으로 되돌리기"를 따른다(그냥 다시 시작하면 새 버전이 떠서 되돌린 DB를 다시 바꾼다). 업데이트 도중 리셋·정전으로 root 프로그램이 반만 바뀌었으면 `sudo mycel-ctl status`가 "AN UPDATE DID NOT FINISH"라고 알린다. 실행했던 명령을 그대로 다시 실행한다: 키트로 업데이트했으면 그 키트 폴더에서 `sudo ./install-linux.sh update --from .`, 아니면 `sudo mycel-ctl update`(키트가 피드보다 새 버전이었으면 `mycel-ctl update`만으로는 끝내지 못하고 그 이유를 말한다). 이 릴리스의 설치 스크립트는 바로, `mycel-ctl update`는 이 릴리스의 `mycel-ctl`부터 `mycel-ctl`을 먼저 바꾸므로 그때부터는 무엇이든 바뀌었으면 이 확인이 있다. 0.4.x에서 `mycel-ctl update`나 업데이트 타이머로 올리는 업데이트는 아직 0.4의 `mycel-ctl`과 그 순서로 돈다. 그것이 중간에 멈추면 피드의 릴리스가 더 새로우므로 `sudo mycel-ctl update`가 마저 끝낸다.
- **단계적 배포**: 새 stable 릴리스는 모든 서버에 같은 밤 가지 않는다. 피드가 게시된 뒤 첫날 약 10%, 둘째 날 약 50%, 셋째
  날부터 모든 서버가 자동 업데이트로 받는다. 나쁜 릴리스가 닿는 팀이 적어진다. 서버마다 설치 id(`MYCEL_INSTALL_ID`, 없으면
  앱이 만든 id)와 릴리스마다 새로 정하는 값으로 차례가 정해지고, 각 서버가 피드의 서명된 `publishedAt`부터 스스로 센다. 서버의
  앱 업데이트, `mycel-update.timer`, 사무실 맥이 같은 규칙을 쓴다. 차례가 오면 그다음 업데이트 시간에 설치한다. 설치 id를 읽을
  수 없는 서버는 마지막 차례(100%)다. 앞 릴리스의 단계가 끝나기 전에 낸 릴리스는 그 단계를 이어서, 몇 시간 간격으로 여러 번 내도 첫 릴리스 뒤 이틀 안에 모든 서버에 닿는다. beta 채널, 급한 릴리스(`urgent`), 관리자가 직접 하는 업데이트(관리자 › 시스템 ›
  업데이트, `sudo mycel-ctl update`)는 기다리지 않는다. 차례를 기다리는 동안 `sudo mycel-ctl status`가 "this server's turn comes
  at …"을 보여 주고, 앱의 업데이트 상태(`GET /api/admin/update`)에 `turnAt`이 있다. 이 규칙을 모르는 0.4.0-beta.2 이하 서버는
  예전처럼 바로 받는다.
- 끄기·켜기: `sudo mycel-ctl auto-update off|on`(타이머와 `server.json`의 `update.auto`를 함께 바꾸고 답변이 없을 때 서버를
  다시 시작한다. 설치 때는 `--no-auto-update`/`--auto-update`). repair·update는 이 플래그가 없으면 지금 타이머 상태를 그대로
  둔다. 꺼져 있으면 `sudo mycel-ctl status`와 관리자 › 진단이 경고한다.
- **관리자 홈의 안내**: 새 버전이 나오면 소유자의 관리자 › 홈에 "새 버전 … 오늘 밤 03:00–05:00에 자동으로 설치돼요"처럼 언제 설치되는지 나온다(팀 시간대의 업데이트 시간). 자동 업데이트가 꺼져 있으면 같은 줄에 "지금 설치" 버튼이 있고, root 권한이 필요한 릴리스는 업데이트 타이머가 설치한다고만 나온다. 업데이트가 관리자에게 남기는 할 일(예: HWP 플러그인 켜기)도 관리자 › 홈에 버튼과 함께 나오고, "필요 없어요"로 끌 수 있다.
- **보관하는 버전**: 업데이트마다 버전 폴더 하나(`app/versions/<버전>`, 압축을 푼 크기 약 540 MB)가 생긴다. 서버가 켜진 지
  10분 뒤(bootstrap이 새 버전을 확인한 뒤)와 그 뒤 매시간, 되돌리기에 쓰는 것만 남기고 지운다. 서버 계정이 하므로 root 단계가 없다.
  - 남김: 지금 버전(`app/current`), 이전 버전(`app/state.json`의 `previous`. 관리자 › 시스템 › 업데이트 "되돌리기"와, 지금
    버전이 확인을 통과하지 못할 때 bootstrap이 돌아가는 곳), 받아 두고 아직 적용하지 않은 가장 새 버전, 지금 버전보다 새롭고 하루 안에
    바뀐 버전 폴더(`mycel-ctl update`나 설치기가 막 넣고 전환하려는 것), 지금 버전보다 오래되고 한 시간 안에 바뀐 버전 폴더(진행 중인 되돌리기).
  - 지움: 그 밖의 버전 폴더, 끊긴 업데이트가 남긴 `.staging-*`·`*.partial`(하루 지난 것), `current`가 가리키지 않는 엔진 폴더
    `app/engines/<이름>/<sha12>`(설치기로 엔진을 바꾸고 하루 뒤). 링크는 따라가지 않고, 버전 이름이 아닌 것은 그대로 둔다.
    지울 폴더는 먼저 `.prune-<hex>`로 이름을 바꾼 뒤 지우고, 지우다 끊겨 남은 것은 하루 뒤에 지운다.
    그사이 바뀌었는데 원래 이름으로 돌릴 수 없는 폴더는 `.prune-hold-<hex>`로 남기고(지우지 않음), 이름을 바꾸거나 지울 때까지 진단에 보인다.
    다른 계정 소유 폴더(예: 중간에 멈춘 설치기가 남긴 root 폴더)는 진단에 알리고 root가 지우도록 남긴다.
    마운트 지점이거나 안에 마운트 지점이 있는 폴더는 지우지 않는다.
  - 업데이트가 진행 중(`state.json`의 `pending`)이면 그 회차는 건너뛴다.
  - 그래서 `app/`은 보통 1–1.5 GB다(버전 2–3개와 엔진). 진단(관리자 › 시스템 › 진단)의 "보관 중인 버전" 줄에 남긴 버전과 크기가 보인다.
  - 지금 하기: `trina_admin prune-versions --dry-run`(지울 것만 JSON으로 보여 줌, root로도 됨), `trina_admin prune-versions`(10장의 `trina_admin`, root로는 안 됨).
  - 0.2.16으로 처음 업데이트하면 그동안 쌓인 버전이 업데이트 10분 뒤 한 번에 지워진다. 시험(데비안 13 컨테이너)에서 버전 9개, 4.5 GB, 파일 약 4만 개에
    5초 걸렸다. 디스크가 느린 서버에서는 수십 초 걸릴 수 있고, 그동안 서버는 평소처럼 답한다.
  - 설치기로 더 오래된 키트를 넣은 경우(`older`, 지금 버전은 그대로) 그 버전은 한 시간 동안만 남는다. 그 안에 `admin.js switch <버전>`으로 바꾼다.
    그 뒤에는 `sudo mycel-ctl update --version <버전>`이나 설치기를 다시 쓴다.
- 릴리스는 버전 태그로 나간다(`docs/RELEASE-CI.md`): 피드의 `server/<채널>.json` + `.sig`, 버전마다 업데이트 묶음과 kit.
  배포 스크립트가 root 부분을 두 채널의 현재 버전과 비교해 `rootSince`를 정한다. `needsRoot`는 `rootSince`를 모르는 0.2.18
  이하 서버를 위해 `rootSince`가 0.2.18보다 새로우면 켜 둔다(그런 서버의 앱이 root 부분 없이 새 앱을 받지 않도록).

### AI 엔진도 키트를 따라 업데이트

릴리스마다 함께 시험한 Claude Code·Codex 버전을 고정한다(`engines.lock.json`, root는 `root/engines.lock.json`에 따로 둔다). `sudo mycel-ctl update`(업데이트 타이머, 관리자, 호스팅 서비스)는 가져오는 릴리스가 고정한 엔진도 설치한다. 그래서 스스로 업데이트하는 서버도 새 엔진을 받는다.

- **바꾸기 전에:** 서버가 도는 동안, 엔진은 공식 주소(`downloads.claude.ai`, `github.com/openai/codex/releases`)나 호스트의 읽기 전용 캐시에서만 받고, 고정값의 SHA-256·크기와 맞아야 하고 이 서버의 리눅스 프로그램이어야 한다. `app/engines/<이름>/<sha12>/`에 놓은 뒤, 엔진 계정으로 네트워크 없는 샌드박스에서 `--version`이 고정 버전을 말해야 한다.
- **바꾸기:** 앱을 바꾸는 같은 조용한 때(돌고 있는 답변이 없을 때) `app/engines/<이름>/current`가 새 엔진을 가리킨다. 서버가 이미 그 릴리스를 돌리고 있으면(이 기능이 들어온 첫 업데이트, 설치기 `--engine` 없이 한 업데이트) 업데이트 시간의 다음 확인에서 엔진만 따라잡고, 실행기가 새 엔진을 답변 샌드박스에서 한 번 켜 본다. 켜지지 않으면 바로 되돌린다.
- **되돌리기:** 바꾼 뒤 bootstrap이 평소 확인과 함께 새 엔진을 `--version`으로 켜 본다. 이번 업데이트가 넣은 엔진이 켜지지 않으면 버전을 되돌리고 엔진도 함께 되돌린다. 앱이 이전 버전으로 돌아가면(시작 실패, 또는 나중에 관리자 › 시스템 › 업데이트 › 되돌리기) 그 버전의 엔진도 폴더가 남아 있는 동안 함께 돌아온다(이전 버전을 남겨 두는 동안 서버가 마지막 엔진 전환의 폴더를 남긴다). 폴더가 지워졌으면 새 엔진을 그대로 쓰고 진단이 알려 준다.
- **엔진 설치가 실패하면:** 앱 업데이트는 지금 엔진으로 그대로 진행한다(앱은 앞뒤 릴리스의 고정 엔진과 함께 동작한다). 업데이트 타이머는 같은 고정 버전을 20시간 뒤 다시 시도하고, `sudo mycel-ctl update`는 바로 시도한다. 모든 확인을 통과하기 전에는 아무것도 바뀌지 않는다.
- **직접 넣은 엔진:** 자체 설치에서 `--engine claude=FILE`(또는 `codex=FILE`)로 넣은 엔진은 그대로 두고, `sudo mycel-ctl status`와 진단에 "직접 넣은 파일"로 보인다. `sudo ./install-linux.sh update --from . --engine claude`로 고정 버전을 다시 넣으면 그때부터 키트를 따른다. 이 기능 전에 설치한 Codex는 이 명령을 한 번 돌리기 전까지 직접 넣은 것으로 본다.
- **어디서 보나:** 업데이트 저널(`journalctl -u <id>-update`)에 엔진 단계마다 한 줄, `sudo mycel-ctl update --json`과 `root/update-last.json`의 `engines`, `sudo mycel-ctl status`의 `engines:` 줄, 관리자 › 시스템 › 진단의 **AI 엔진 업데이트** 행(최대 경고, 오류로는 표시하지 않음). 이유에는 URL 쿼리, 프록시 주소의 비밀번호, 엔진의 출력이 들어가지 않는다.
- **이 기능 전의 root 파일:** root 파일에 `root/engines.lock.json`이 없는 서버는 엔진을 그대로 두고, 진단에 **needs_root**가 보인다. 다음 root 업데이트(업데이트 타이머 또는 `sudo mycel-ctl update`)가 사본을 가져온다. 고정 버전을 바꾸는 릴리스는 root 릴리스라서, 업데이트 타이머를 끈 자체 설치(`sudo mycel-ctl auto-update off`)는 관리자가 `sudo mycel-ctl update`를 돌리기 전까지 그런 릴리스를 받지 않는다.

### 8a. Windows 앱 (Windows app)

Windows 데스크톱 앱은 자기 팀 서버의 `/downloads/latest.yml`만 보고 업데이트한다(4시간마다, 앱을 닫을 때 설치). 리눅스 서버는
켜진 지 15분 뒤(업데이트 뒤에도 다시 켜짐)와 그 뒤 6시간마다 지금 돌고 있는 릴리스의 Windows 설치 파일과 `latest.yml`을
`data/downloads`에 넣는다. 설정 › 앱에도 그 파일이 보이고, 관리자 › 시스템 › 진단의 "Windows 앱" 줄에 마지막 결과가 보인다.
자동 업데이트를 끈 서버(`--no-auto-update`, `update.auto: false`)는 켜질 때만(곧 직접 업데이트한 뒤에만) 피드를 본다.

- 출처: 서버 피드와 같은 곳의 `office/<채널>.json`(서명됨). 서명, 두 파일의 크기·SHA-256, `latest.yml`이 그 설치 파일을 가리키는지
  확인한다. 서버보다 새 버전의 앱은 서버가 그 릴리스를 받은 뒤에 넣는다. 서명된 그 매니페스트도 설치 파일 옆에
  `/downloads/<채널>.json`으로 둔다. Windows 앱은 받은 파일을 그 서명된 릴리스가 가리킬 때만 설치한다(없으면 릴리스 피드에
  묻고, 둘 다 맞지 않으면 설치하지 않는다).
- Windows 설치 파일은 하나만 둔다(약 110 MB, 예전 것은 지움). 받고 나서 남는 공간이 팀 폴더의 쓰기 여유분(512 MB와 디스크의 2% 중
  큰 쪽)보다 적어지면 받지 않는다. 손으로 넣은 더 새 버전은 그대로 둔다.
- 이미 깔린 Windows 앱은 따로 할 일이 없다. 다음 확인 때 새 버전을 받는다.
- 지금 하기: `trina_admin desktop-refresh`(10장의 `trina_admin`, 결과는 JSON, root로는 안 됨). 받은 파일이 맞지 않던 버전은 하루
  뒤에 다시 시도하고, `--force`는 바로 다시 한다.
- 인터넷이 없는 서버: 다른 컴퓨터에서 서버 채널의 `https://updates.trina.app/office/stable.json`(beta 채널은 `beta.json`)과
  거기 적힌 Windows 설치 파일, `latest.yml`(`office/<버전>/`)을 받아 서버 계정이 읽을 수 있는 한 폴더에 두고
  `trina_admin desktop-refresh --from /전체/경로`(상대 경로는 안 됨: `trina_admin`은 `/`에서 돈다). 똑같이 확인한다. 그 릴리스가
  서버보다 새로우면 넣지 않으니(`ahead`) 서버를 먼저 업데이트한다. 결과가 `offered`·`current`·`newer`(직접 올린 더 새 설치 파일)가
  아니면 0이 아닌 값으로 끝난다.
- 채널이 이미 더 새 릴리스로 넘어갔으면 서버는 자기 릴리스의 서명된 매니페스트(`office/<버전>/<채널>.json`, 0.2.19부터 릴리스마다
  피드에 남김)를 대신 쓴다.
- 사무실 모드(맥)는 자기 업데이트 에이전트가 같은 일을 한다. 호스팅 서비스의 팀 서버는 켜질 때마다(서비스의 업데이트가 다시 켬)
  한 번만 자기 피드에서 받고, 결과는 진단에 보인다.

## 9. 요금제 파일(선택)과 자원 한도

자체 설치는 요금제 파일이 없어도 된다(인원 제한 없음, 동시 실행은 관리자가 1–16). 파일을 두면 서버와 실행기가 따른다:

```json
{ "format": 1, "plan": "team", "maxConcurrency": 3, "memoryMiB": 4096, "cpuCores": 2, "diskGiB": 50,
  "maxActiveMembers": 15, "readMaxMiB": 128, "localBackupRetentionDays": 7 }
```

`sudo mycel-ctl apply-plan < plan.json`(root 소유 `/var/lib/mycel/root/plan.json`, 서버 계정은 읽기만). 바로 반영되고
재시작이 필요 없다. 동시 실행 = min(관리자 설정, `maxConcurrency`), 인원(활성 계정) = `maxActiveMembers`까지(넘으면 409
`plan_limit`), 로컬 백업 보존일 = `localBackupRetentionDays`. 스키마는 `shared/src/cloud-protocol/files.ts`의 `PlanFile` 하나다
(Trina AX Cloud가 더 쓰는 `display`·`links`는 관리자 › 시스템 › 요금제 카드에 보인다. `speechFreeHours`는 호스팅 받아쓰기의 한 달
무료 시간이고(필드가 없거나 null이면 10시간), 호스팅 서비스의 받아쓰기 키가 있을 때만 쓰인다. 이 필드는 0.4.0-beta.10보다
새 키트만 읽는다. 그보다 오래된 `mycel-ctl apply-plan`은 이 필드가 든 파일을 통째로 거절한다). 파일이 있으면 그 카드가 생긴다.

리눅스에서는 요금제 파일이 없어도 서버의 보조 프로그램이 코어를 다 쓰지 않는다(ripgrep 2스레드, 받아쓰기 최대 4스레드,
32 MB 넘는 엑셀·한글 파일은 서버 안에서 읽지 않음). 대기열은 팀 max(10, 4×동시 실행), 한 사람 3개까지.

Voice input is off by default. In Admin › Team settings › Voice input, saving the team's OpenRouter API key turns it on
(audio goes to OpenRouter; about $0.1 per hour of recording), or pick this server (whisper.cpp; on 2 vCPU a 2 s clip
takes 10–38 s). On small servers, use OpenRouter. The server account can reach public https hosts (openrouter.ai), so
the firewall needs no change.

### 서버 메모리 한도

서버 유닛(`<id>-server.service`)은 컴퓨터 메모리의 75%까지만 쓰고 스왑은 쓰지 않는다(`MemoryMax=75%`,
`MemorySwapMax=0`). 안전장치다: 서버가 돌려줘야 할 메모리를 계속 쥐고 있으면 커널이 이 한도에서 서버를 끝내고 서버는
몇 초 안에 다시 시작한다. 그러지 않으면 컴퓨터 전체 메모리가 바닥나 멈춘다. 평소 사용은 한도보다 훨씬 아래다(업로드,
문서 변환, 인쇄는 각자 더 작은 한도가 있다). 이 한도를 가져오는 업데이트는 유닛을 바꾸므로 root 업데이트다(업데이트
타이머 또는 `sudo mycel-ctl update`). 한도는 늦어도 서버가 다시 시작될 때 적용된다. 호스팅 요금제는 자기 서버 한도를 따로 두며
그것이 우선한다(스왑을 쓰지 않는 것은 그대로 적용된다). 확인: `systemctl show <id>-server -p MemoryMax`.

### 9a. 안전한 PowerPoint(1A, 선택)

기밀 문서용 PowerPoint 만들기(`docs/SAFE-OPS-1A.md`)는 기본으로 꺼져 있다. 켜기·끄기·상태:

```sh
sudo mycel-ctl safe-ops on       # 확인 → root 소유 변환 프로그램 → MYCEL_SAFE_OPS_1A=1 → 자원 그룹 한도 → 재시작
sudo mycel-ctl safe-ops status   # 준비됐는지, 아니면 무엇이 빠졌는지
sudo mycel-ctl safe-ops off
```

- 서버와 AI 엔진은 늘 `mycel.slice` 한 그룹에서 돈다. 1A가 켜져 있는 동안만 이 그룹에 한도가 붙는다:
  메모리 `min(4 GiB, 서버 메모리 − 512 MiB)`, 스왑 없음, 작업 512개, CPU 최대 4개. 큰 서버에서도 1A를 켠 동안에는 팀 전체가
  이 안에서 돈다. 메모리가 2304 MiB보다 적은 서버는 켜지 않는다.
- 1A 작업은 root 소유 실행 파일만 돌린다. 설치기와 `mycel-ctl update`가 `mycel-safeops`·`pandoc`의 root 소유 사본을
  `/var/lib/mycel/root/safe-ops/`에 둔다(검증된 키트·묶음에서만). `--allow-unsigned`로 설치한 서버에 사본이 없으면 키트로
  `sudo ./install-linux.sh update --from <키트>`를 실행한다.
- 켜고 끌 때 서버와 실행기가 다시 시작된다(진행 중인 답은 멈춘다). 1A 작업을 한 채팅은 끈 뒤에도 웹·커넥터·브라우저 없이
  남는다. 1A 작업을 하지 않은 채팅은 끄면 원래대로 돌아온다.
- 관리자 › 시스템 › 진단의 "안전한 PowerPoint(1A)"가 준비 상태나 빠진 것과 고칠 명령을 보여 준다.

## 10. 저장 공간·백업과 복원

- 관리자 › 시스템 › 저장 공간: 디스크 사용률과 항목별 크기(팀 파일, 파일 기록, 휴지통, 백업, 모델, 서버 데이터, 앱, 기타).
  "앱"은 보관 중인 버전과 엔진이다. 오래된 버전은 서버가 지운다(8장 "보관하는 버전").
  80%가 넘으면 owner·관리자에게 하루 한 번 알린다. 남은 공간이 max(512 MB, 2%) 아래로 내려가면 저장·업로드·AI의 파일 쓰기를
  받지 않는다(507). 휴지통 비우기, 파일 기록 보존일 줄이기(관리자 › 설정)로 공간을 만든다.
- 로컬 백업: 매일 밤 팀 시간대 03:00(호스팅 서버는 팀의 시작 시각), 그 밤에 꺼져 있었으면 켜지는 즉시(설치 직후에도 한 번), `/var/lib/mycel/team/.system/backups`(DB는 `data/backups`), 14일(plan.json의 `localBackupRetentionDays`가 있으면 그 값. 관리자 › 시스템 › 백업에 나온다).
- 다른 곳에 두기(권장): `admin.js archive`로 age 암호화 아카이브를 만들어 서버 밖에 보관한다(비밀값 제외).
- 오래된 기록 정리: 도구 기록(감사 보존일, 기본 90일), 파일 활동(1년 이상), 턴(400일, 채팅마다 마지막 턴은 남김)은 자동으로 지운다.

### 백업·복구 명령 (기본 설치)

```sh
trina_admin() (
  cd / && sudo -u axserver env MYCEL_CONFIG=/var/lib/mycel/config/server.json \
    /var/lib/mycel/app/current/bin/bun /var/lib/mycel/app/current/server/src/admin.js "$@"
)
trina_admin backup --scope full
trina_admin list-backups
trina_admin archive --out /var/lib/mycel/data/off-host.tar.zst.age --password-stdin
```

암호는 8자 이상이며 비공개 터미널에서 echo를 끄거나 암호 관리자에서 표준 입력으로 전달하고 EOF로 끝내세요. 명령 인자·로그에 넣지 마세요. `encrypted: true`를 확인하고 mode 600 보관본을 보호된 외부 저장소로 복사해 양쪽 SHA-256을 비교합니다. 암호는 별도로 보관합니다.

- DB만 복원: 현재 백업 후 관리자 → 시스템 → 백업 → 복원(암호 확인), 또는 `trina_admin stage-restore --backup ID`(같은 버전일 때. 업데이트 전 버전으로 돌아갈 때는 아래 "업데이트 전 버전으로 되돌리기"). `sudo systemctl restart mycel-server` 뒤 모든 사용자가 다시 로그인합니다. 팀 파일은 그대로이며 이전 DB는 `data/backups/before-restore-*`에 남습니다.
- 파일만 복구: `trina_admin restore-team --backup ID --to /var/lib/mycel/data/recovered-team`. 새 폴더로 복구하며 전체·증분 백업 묶음이 모두 필요합니다. 비교 후 필요한 파일만 앱으로 되돌립니다.
- 보관본 연습: `trina_admin restore-archive --in /var/lib/mycel/data/off-host.tar.zst.age --to /var/lib/mycel/data/recovery-drill --password-stdin`. 새 폴더의 `db/app.sqlite`와 `team/`을 확인합니다. 추출 자체는 서버나 세션을 바꾸지 않습니다.

### 업데이트 전 버전으로 되돌리기

업데이트(예: 0.4.0 → 0.5.0) 뒤 문제가 있어 예전 버전으로 돌아가야 할 때 씁니다. 예전 버전은 새 버전이 바꾼 DB를 읽지 못하므로, 업데이트 직전의 DB 사본을 올려 두고 바로 예전 버전을 켭니다. 관리자 › 시스템 › 업데이트의 "되돌리기"나 서버 재시작만으로는 안 됩니다. 재시작하면 새 버전이 떠서 올려 둔 사본을 다시 바꿉니다.

잃는 것: 업데이트 뒤 트리나에 쓴 모든 것(메시지·대화, 새 계정, 설정, 예약 작업 실행). 모두 다시 로그인합니다. 팀 파일은 그대로입니다(업데이트 뒤 저장한 파일도 남음. 업데이트 뒤 대화방에서 보낸 파일은 `.system/rooms-orphans/`로 옮겨져 30일 뒤 지워짐).

1. 자동 업데이트를 끕니다. 서버를 다시 시작하므로 맨 먼저 합니다: `sudo mycel-ctl auto-update off`
2. 업데이트 직전 사본 찾기: `trina_admin list-backups`. `"kind": "pre-migrate"`이고 `createdAt`이 업데이트한 때인 가장 새 항목의 `id`를 적습니다(새 버전이 처음 켜질 때, 무엇이든 바꾸기 전에 만든 사본). 없으면 업데이트 전의 가장 새 `"kind": "pre-update"` 항목을 씁니다.
3. 그 사본을 올려 둡니다(아직 아무것도 바뀌지 않음): `trina_admin stage-restore --backup <id>`. 이때부터 4단계가 끝날 때까지 서버나 컴퓨터를 다시 시작하지 않습니다. 새 버전이 켜지면 사본을 넣고 다시 바꿔서, 업데이트 뒤에 쓴 것을 잃습니다.
4. 곧바로 예전 버전을 설치합니다. 서버를 멈추고 예전 버전으로 바꿔 켜며, 켜질 때 올려 둔 사본이 들어갑니다: `sudo mycel-ctl update --version 0.4.0`. 출력의 **첫 줄**(결과. 그 뒤에 "root files 0.5.0 are newer than 0.4.0; kept" 같은 `note:` 줄이 올 수 있고 정상)이 `ok: 0.5.0 -> 0.4.0`으로 시작해야 합니다. 아니면:
   - `rolled_back:`으로 시작: 예전 버전이 뜨지 않아 새 버전으로 돌아갔습니다. 2~4단계를 다시 합니다.
   - 그 밖(`error:`, `verify_failed:`, `busy:`)으로 시작: 아직 아무것도 다시 시작하지 말고 `sudo mycel-ctl status`를 봅니다. 첫 줄의 `version …`이 지금 도는 버전입니다. `version 0.4.0`이고 `health:` 줄에 `ok:true`가 있으면 예전 버전이 돌고 사본도 들어갔으니 5단계로 갑니다. 아니면 올려 둔 사본을 취소합니다: `sudo -u axserver rm -f /var/lib/mycel/data/restore-pending.json /var/lib/mycel/data/restore-staged.db`(`restore-pending.json`이 없으면 서버는 지금 DB로 켜짐. `restore-staged.db`는 올려 둔 DB 사본으로 DB만큼 자리를 차지하고 더는 쓰이지 않음. 사본이 이미 들어갔으면 두 파일 다 없으므로 지워도 해가 없음). 그다음 메시지의 원인을 고치고 2단계부터 다시 합니다.
5. 확인: `sudo mycel-ctl status`와 `curl -s http://127.0.0.1:47820/api/health`가 예전 버전(`version 0.4.0`)을 보여 줍니다. `root files`는 더 새 버전으로 남는 것이 정상입니다(root 프로그램은 앞으로만 가고 예전 버전과도 동작). 로그인해서 업데이트 전의 대화와 파일을 엽니다. 그것들은 있고 업데이트 뒤에 쓴 것은 없어야 합니다. 0.4.0에서는 관리자 › 시스템 › 백업과 활동 기록이 백업을 되돌렸다고 알려 주지 않으므로(0.5.0부터 알려 줌) 이렇게 확인합니다.
6. 자동 업데이트가 꺼져 있는 동안 관리자 › 홈에 새 버전과 **지금 설치** 버튼이 보입니다. 문제가 풀릴 때까지 누르지 않습니다. 문제가 풀리면 먼저 백업합니다. 그다음 새 버전을 지금 한 번만 설치하려면 `sudo mycel-ctl update`(자동 업데이트는 계속 꺼짐), 자동 업데이트를 다시 켜려면 `sudo mycel-ctl auto-update on`(다음 업데이트 시간에 새 버전이 설치됨).

### 서버를 잃었을 때: 새 서버에 보관본으로 되살리기

리눅스에는 이 일을 한 번에 하는 명령이 없습니다. 아래 순서대로 합니다(기본 설치 경로 `/var/lib/mycel`, 서버 계정 `axserver`).

1. 새 서버에 예전 서버와 **같은 버전**(또는 더 새 버전)을 `install-linux.sh`로 설치합니다. 첫 설정 페이지를 열지 않고 팀을 만들지 않습니다.
2. 보관본을 새 서버로 복사해 적어 둔 SHA-256과 비교(`sha256sum off-host.tar.zst.age`)한 뒤 서버 계정에 넘깁니다:
   `sudo install -o axserver -g axserver -m 600 off-host.tar.zst.age /var/lib/mycel/data/off-host.tar.zst.age`
3. 새 폴더에 풉니다(암호는 표준 입력으로. DB 사본을 검사하고 그 안의 로그인을 끝냄):
   `trina_admin restore-archive --in /var/lib/mycel/data/off-host.tar.zst.age --to /var/lib/mycel/data/recovered --password-stdin`
4. 트리나를 멈춥니다: `sudo systemctl stop mycel-update.timer mycel-server mycel-launcher`
5. 새 설치의 빈 DB와 팀 폴더를 옆으로 옮깁니다. `app.db-wal`·`app.db-shm`도 `app.db`와 함께 옮깁니다(남겨 두면 되살린 DB에 적용되어 DB가 망가짐):

   ```sh
   sudo mkdir -m 700 /var/lib/mycel/data/fresh-install
   sudo sh -c 'mv /var/lib/mycel/data/app.db /var/lib/mycel/data/app.db-wal /var/lib/mycel/data/app.db-shm /var/lib/mycel/data/fresh-install/ 2>/dev/null; ls /var/lib/mycel/data/fresh-install'
   sudo mv -T /var/lib/mycel/team /var/lib/mycel/team.fresh-install
   ```

6. 되살린 것을 제자리에 둡니다(`db/app.sqlite` → `data/app.db`, `team/` → 팀 폴더):

   ```sh
   sudo mv /var/lib/mycel/data/recovered/db/app.sqlite /var/lib/mycel/data/app.db
   sudo mv -T /var/lib/mycel/data/recovered/team /var/lib/mycel/team
   ```

7. 서버 계정만 읽게 합니다(폴더 700, 파일 600, 새 설치와 같게):

   ```sh
   sudo chown -R axserver:axserver /var/lib/mycel/team /var/lib/mycel/data/app.db
   sudo chmod 600 /var/lib/mycel/data/app.db
   sudo find /var/lib/mycel/team -type d -exec chmod 700 {} +
   sudo find /var/lib/mycel/team -type f -exec chmod 600 {} +
   sudo stat -c '%U %a %n' /var/lib/mycel/team /var/lib/mycel/data /var/lib/mycel/config /var/lib/mycel/data/app.db
   ```

   `stat` 출력에서 세 폴더는 `axserver 700`, `app.db`는 `axserver 600`이어야 합니다.
8. 켜고 확인합니다: `sudo systemctl start mycel-launcher mycel-server mycel-update.timer`, `sudo mycel-ctl status`. 켠 직후에는 `health:` 줄이 `connection refused`일 수 있습니다(서버가 아직 켜지는 중). 몇 초 기다렸다가 `sudo mycel-ctl status`를 다시 실행하면 `ok:true`가 보입니다.
9. 모두 예전 암호로 다시 로그인합니다. 예전 로그인·쓰지 않은 초대 링크·암호 재설정 링크는 더 이상 안 되므로 필요하면 새로 초대합니다.
10. **관리자 › AI 제공사**에서 AI 계정을 다시 연결하고 연동(Google, Slack 등)도 다시 연결합니다. 열쇠가 예전 서버의 키로 봉인되어 있고 그 키는 보관본에 없습니다. 예전 서버나 지원 첨부의 키 파일을 복사하지 않습니다.
11. 아래 확인을 하고 새 백업을 만든 뒤 `/var/lib/mycel/data/off-host.tar.zst.age`와 `/var/lib/mycel/data/recovered`를 지웁니다. `fresh-install`과 `team.fresh-install`은 일주일 뒤 지웁니다.

리눅스에서 팀 폴더는 늘 `/var/lib/mycel/team`입니다(설치기가 설치·repair·업데이트마다 정함). 그 자리에 네트워크 공유나 다른 디스크를 마운트했다면 이 순서대로는 안 됩니다. 마운트 지점은 `mv`가 실패하고("Device or resource busy"), NFS·SMB에서는 `chown`/`chmod`가 안 될 수 있습니다. 공유는 마운트한 채로 두고 5·6단계의 팀 폴더 `mv`는 건너뜁니다. 새 설치가 공유에 만든 것을 옆으로 옮긴 뒤 되살린 `team/`의 내용을 공유에 복사하고, 서버 계정만 읽을 수 있는지 공유 관리자와 확인합니다. 설정·인증서·키는 새 설치의 것을 그대로 씁니다(보관본에 없음). 자세한 설명: [BACKUP-RESTORE.md](BACKUP-RESTORE.md#linux-a-new-server-from-the-archive).

앱 롤백은 DB·팀 파일을 되돌리지 않습니다. 업데이트 전 백업과 호환 버전을 사용하세요. 복구 뒤 SQLite 무결성, 알려진 파일, 두 계정의 권한, 스킬, 진단·백업 일정을 확인하고 새 백업을 만듭니다. 실행 중인 DB를 단순 `cp`로 백업하지 마세요.

## 11. 문제 해결

- 관리자 › 시스템 › 진단: 방화벽(nftables), 실행기, 샌드박스(bwrap·Landlock·seccomp), 커널 격리(ptrace_scope·cgroup·사용자
  네임스페이스), 안전한 PowerPoint(1A를 켰을 때), 저장 공간, 백업, 업데이트. 고칠 명령을 함께 보여 준다.
- `sudo mycel-ctl status`, `journalctl -u mycel-server -u mycel-launcher -n 200`.
- 답이 안 나오거나 화면이 멈출 때: 관리자 › 시스템 › 상태 점검의 **다시 시작…**(소유자와 관리자). **AI만**(실행기만 다시 시작)이나 **Trina AX 전체**를
  답변이 끝나면(최대 10분) 또는 지금 바로(소유자만) 다시 시작한다. 한 시간에 5번까지, 활동 기록에 남는다. SSH에서는 `sudo systemctl restart mycel-server`.
- 자주 보는 실패:
  - 우분투 24.04에서 샌드박스 실패: AppArmor가 사용자 네임스페이스를 막음. 설치기가 bwrap 전용 프로필을 넣는다(`repair`로 다시).
  - 컨테이너 안 설치: `nesting=1`이 없으면 bwrap의 `/proc` 마운트가 실패한다. 호스트 설정이 필요하다.
  - "방화벽 확인이 멈췄어요": `systemctl status mycel-firewall.timer`. 다른 도구가 nftables를 비웠으면 `sudo mycel-ctl firewall apply`.
  - "AI 엔진의 네트워크 보호가 지금 꺼져 있어요": 다른 도구(`nft flush ruleset`, ufw·Docker 다시 읽기)가 규칙을 지웠다. 실행기가 턴마다
    엔진 계정으로 규칙이 실제로 막는지 시험하고, 막지 않으면 그 턴을 시작하지 않는다(채팅에는 "서버의 네트워크 보호가 꺼져 있어요").
    방화벽 타이머가 30초마다 다시 넣는다. 계속되면 `sudo mycel-ctl firewall apply`, `sudo mycel-ctl status`(커널에 있는 표를 직접
    확인한다: `firewallLive`).
  - 커널이 오래됨(6.12 미만): 진단 "커널 격리"·"샌드박스"가 경고. 배포판 커널을 올린다.
  - 서버가 돌지만 응답하지 않을 때: 부트스트랩이 30초마다 `/api/health`를 묻고, 10번 내리 답이 없으면(약 5분) 멈춘 것으로 본다.
    그러면 서버를 다시 시작한다(`journalctl -u mycel-server`의 `watchdog:` 줄, 한 시간에 3번까지). `server.json`에
    `"watchdog": {"kill": false}`를 넣으면 로그에만 남긴다(재시작 필요 없음). 3번 뒤에는 그대로 두고 `sudo mycel-ctl status`가 `SERVER HANGS`로
    알린다. 서버가 다시 답하면 풀린다. 그때는 `sudo systemctl restart mycel-server`로 직접 다시 시작한다([설정](CONFIGURATION.md)).

## 12. 보안 모델(요약)

- AI 엔진은 턴마다 bwrap 샌드박스에서 돈다: 자기 채팅 폴더만 보이고, 실행할 수 있는 것은 엔진과 도구 다리뿐(Landlock), 다른 턴의
  프로세스는 보이지 않으며(pid 네임스페이스), 위험한 시스템 호출은 막힌다(seccomp). 팀 파일은 서버가 권한 함수로 거른 결과만 준다.
- 엔진 계정의 네트워크는 nftables로 `127.0.0.1:<모델 프록시 포트>`뿐이다. 진짜 AI 자격 증명은 서버에만 있다.
- 이 서버에서 하지 말 것: 엔진 계정(`axagent`)에 다른 일 시키기, nftables 표 지우기, `kernel.yama.ptrace_scope`를 0으로.

## 13. 제거

```sh
sudo ./install-linux.sh uninstall              # 앱·실행기·유닛 삭제, 데이터(data/ team/ config/ secrets/)는 남김
sudo ./install-linux.sh uninstall --purge      # 전부 삭제, 계정도 삭제
```

제거하면 `/etc/default/<id>`의 `MYCEL_SAFE_OPS_1A`·`MYCEL_HTML_PDF_BROWSER` 줄도 지운다(다시 설치하면 1A는 꺼진 채로 시작한다). 그 파일의 다른 줄은 남는다. apt 패키지와 `/opt/trina`의 브라우저는 남긴다(다른 설치가 쓸 수 있다).

## 부록: 소스에서 키트 만들기 (개발용)

개발자용입니다. 공개 릴리스를 설치할 때는 [3. 키트 받기와 확인](#3-키트-받기와-확인)과 [4. 설치](#4-설치)를 쓰세요.

키트를 만들 리눅스 기계에서(설치할 서버와 같은 아키텍처). 2026-10-28 Lightsail 데비안 13(2 vCPU, 4 GB)에서 확인했다.
2 vCPU에서 whisper 빌드가 약 10분, 키트 만들기가 몇 분 걸린다.

```sh
sudo apt-get install -y git curl unzip ca-certificates xz-utils zstd build-essential cmake
# Go(native/go.mod의 버전, 예: 1.27.x)는 https://go.dev/dl/ 에서 /usr/local/go로, Bun은 고정 버전으로:
curl -fsSL https://bun.sh/install | bash -s "bun-v1.3.12"
export PATH=$HOME/.bun/bin:/usr/local/go/bin:$PATH

git clone https://github.com/trina-app/trina-ax.git && cd trina-ax
bun install --frozen-lockfile --ignore-scripts                    # 패키지 설치 스크립트 없이: Node.js가 필요 없다
ARCHS=amd64 bash native/build.sh                                   # arm64면 ARCHS=arm64
bash scripts/linux/build-whisper.sh --arch amd64 --out dist/whisper   # 음성 받아쓰기(없으면 --no-whisper)
bun run build:web                                                  # 웹 앱. 빠뜨리면 키트에 앱 화면이 없다
bun scripts/build-bundle.ts --os linux --arch amd64 --version 0.2.9-dev.1 --whisper-dir dist/whisper --out dist/linux
cd dist/linux && sudo ./install-linux.sh install --from . --allow-unsigned --engine claude
```

- `--ignore-scripts`: 서버 키트에는 패키지 설치 스크립트(Electron·Windows 설치 파일)가 필요 없다. 이 옵션 없이 `bun install`이 `node: command not found`
  (`electron-winstaller` exited with 127)로 멈추면, bun이 `node` 대신 쓰는 `/tmp/bun-node-*/node`가 지워진 bun을 가리키는
  것이다(이전 빌드의 bun을 지운 경우, 2026-10-30 QA). `--ignore-scripts`로 다시 하거나 그 폴더를 지운다.
- 직접 만든 키트는 서명이 없으므로 `--allow-unsigned`가 필요하고, 진단이 그렇다고 알린다. 이 설정은 repair·update에도 남으므로
  서명된 릴리스로 옮긴 뒤에는 `sudo mycel-ctl allow-unsigned off`(설치기는 `--require-signed`)로 되돌린다. 켜져 있는 동안
  `sudo mycel-ctl status`와 관리자 › 진단이 경고한다.

소스 빌드 버전은 예시입니다. 소스의 버전에서 고유한 개발 버전을 정하세요. 공식 릴리스 설치·업데이트에는 서명 확인을 우회하지 마세요.
