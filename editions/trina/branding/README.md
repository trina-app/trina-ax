# 트리나 공개 브랜드 설정

이 폴더는 공개 앱의 이름, 업데이트 채널, 서비스 주소와 소스 링크 설정을 담습니다. 호스팅 결제·운영 코드와 웹사이트 원본은 이 저장소에 포함되지 않습니다.

## 앱·설치 파일 이름

[product.json](product.json)을 `bun scripts/product-brand.ts editions/trina/branding/product.json`으로 검토합니다. 적용할 별도 빌드 사본에서 같은 명령에 `--apply`를 붙인 뒤 필요한 앱을 다시 빌드하세요. 설치 ID와 기존 데이터 경로는 유지합니다. [브랜드 적용 절차](../../../docs/EDITION-BRANDING.md).

## 업데이트 채널

[release-channel.json](release-channel.json)은 업데이트 주소와 신뢰할 공개 서명 키를 정합니다. `bun scripts/edition-release.ts editions/trina/branding/release-channel.json`으로 검토하고, 적용할 빌드 사본에서 `--apply`를 사용합니다. 생성 대상은 `shared/src/release-channel.ts`와 `native/internal/bundle/release_keys.go`입니다.

공개 피드 `https://updates.trina.app`는 Linux 서버와 사무실 Mac 업데이트를 제공합니다. 현재 배포 버전과 파일은 [최신 릴리스](https://github.com/trina-app/trina-ax/releases/latest)에서 확인하세요. 피드가 없다는 이전 작업 기록은 현재 상태가 아닙니다. 개인 서명 키는 저장소·로그·채팅에 넣지 않습니다. 키 교체와 운영 인프라 변경은 담당자의 별도 배포 절차를 따릅니다. [채널과 서명](../../../docs/EDITION-RELEASE.md).

## 플러그인 서명 키

[plugin-trust.json](plugin-trust.json)은 플러그인과 공식 플러그인 목록을 서명할 수 있는 공개키를 정합니다. 제품 업데이트 키와 다른 키여야 합니다. `bun scripts/plugins/trust.ts editions/trina/branding/plugin-trust.json`으로 검토하고 `--apply`로 `shared/src/plugin-trust.ts`에 적용합니다. 지금은 비어 있어 실서버가 모든 플러그인 꾸러미를 거부합니다. 키 생성·보관 절차는 [플러그인 설치·관리](../../../docs/PLUGINS.md)에 있습니다.

## 로고와 앱 아이콘

[logo/](logo/)가 로고의 원본입니다. 2026-11-16부터 밝은 로고(먹색 면, 주황 윗면)가 기본이고, 어두운 로고는 어두운 바탕에서만 씁니다. 앱 아이콘은 모든 곳에서 밝은 타일입니다. 파일 목록, 쓰는 법, 여백·최소 크기·색·하지 말 것은 [logo/README.md](logo/README.md)에 있고, 앱 아이콘 그림(웹, 데스크톱, 휴대폰, Microsoft Store)은 모두 `logo/make.py`가 만듭니다.

## 휴대폰 앱

[mobile.json](mobile.json)은 휴대폰 앱의 이름, 색, bundle id(`app.trina.ax`), Apple 팀 ID를 정하고, [mobile/](mobile/)에는 `logo/make.py`가 만든 앱 아이콘·Android 아이콘 전경과 배경·시작 화면 이미지(밝은 모드, 어두운 모드 `splash-icon-dark`)(PNG)와 그 SVG 원본이 있습니다. 시작 화면 배경은 `background`, 어두운 모드에서는 `backgroundDark`입니다. `mobile/`에서 `MYCEL_MOBILE_EDITION=trina`로 빌드하면 적용되고, 없으면 중립 Team AX 앱입니다. 휴대폰 푸시는 [service.json](service.json)의 `pushGatewayUrl`(`https://push.trina.app`)로 기본으로 켜져 있습니다. 팀 서버 운영자는 `MYCEL_PUSH_GATEWAY`(또는 server.json의 `push.gatewayUrl`)로 다른 게이트웨이를 정하거나 `off`/`''`로 끌 수 있습니다. 스토어 제출에 필요한 것은 [STORE-SUBMISSION.md](../../../mobile/STORE-SUBMISSION.md)에 있습니다.

## 앱 받는 곳

[apps.json](apps.json)은 설정 › 앱 받기·정보에 보이는 앱 링크입니다. 다운로드 페이지(`page`, 컴퓨터에서는 이 주소의 QR 코드가 나옵니다), App Store의 아이폰·맥 앱(`iphone`, `mac`), Google Play(`android`)와 Microsoft Store(`windows`)이고, 아직 없는 것은 `""`입니다. 웹 페이지만 넣고, 버전마다 바뀌는 설치 파일 주소(피드의 APK, 윈도우 설치 파일)는 넣지 않습니다(스크립트가 거부합니다). 안드로이드는 Play가 열릴 때까지 다운로드 페이지로, 윈도우는 팀 서버의 설치 파일로 갑니다. `bun scripts/edition-apps.ts editions/trina/branding/apps.json`으로 검토하고 `--apply`로 `shared/src/app-downloads.ts`에 적용합니다. 웹사이트 다운로드 페이지도 같은 링크를 따로 갖고 있으니 스토어 주소가 바뀌면 둘 다 고칩니다.

## 서비스 주소

[service.json](service.json)은 팀 도메인과 공식 중계·계정·상태 페이지의 기본 주소를 정합니다. `bun scripts/edition-service.ts editions/trina/branding/service.json`으로 검토하고, `--apply`로 `shared/src/service-hosts.ts`에 적용합니다. 주소 설정 자체는 서비스 가용성이나 무료 등록을 보장하지 않습니다. 공식 중계 등록에는 발급받은 연결 코드가 필요합니다. 기존 LaunchDaemon 이름과 데이터 경로는 호환성을 위해 유지합니다.

## 소스 링크

[source.json](source.json)은 공개 저장소 `trina-app/trina-ax`, `published: true`, 요청 메일 `contact@trina.app`을 정합니다. `bun scripts/edition-source.ts editions/trina/branding/source.json`으로 검토하고, `--apply`로 `shared/src/source.ts`에 적용합니다. 앱은 유효한 실행 버전에 해당하는 소스 태그로 연결하며, 버전이 없거나 유효하지 않으면 소스 요청 경로를 사용합니다. [소스 제공 범위](../../../docs/SOURCE-OFFER.md).

## 웹사이트 출처 기록

[웹사이트 원본 라이선스](LICENSE.website-upstream.txt)와 [기존 출처 고지](NOTICE.website-upstream.md)는 보존합니다. 이 고지는 과거 웹사이트 작업의 출처 기록이며, 비공개 웹사이트 파일이나 당시 로컬 경로가 이 공개 폴더에 존재한다는 뜻은 아닙니다. 현재 공개 앱 화면과 가상 자료의 출처는 [스크린샷 기록](../../../docs/images/README.md)에 있습니다. 상표·제3자 고지는 코드 라이선스와 별도로 확인하세요.
