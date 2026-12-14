# 제3자 고지 현황

2026-10-27, 로컬 후보. 알려진 출처와 누락을 설명하며 완성된 배포용 고지 묶음이 아니다.

| 범위 | 보존된 원문·출처 | 한계 |
|---|---|---|
| Team AX/Trina 코드 | [LICENSE](../LICENSE), [NOTICE](../NOTICE) | 별도 라이선스·권리 미확정 부분을 새로 허락하지 않음 |
| 공유 cloud 프로토콜 | [폴더 한정 MIT](../shared/src/cloud-protocol/LICENSE) | ee/cloud 및 shared의 다른 폴더까지 확대하지 않음 |
| 역사적 Trina 웹사이트 | [Apache-2.0](../editions/trina/branding/LICENSE.website-upstream.txt), [원 저작권 출처](../editions/trina/branding/NOTICE.website-upstream.md) | 새 서버판 전체가 Apache라는 뜻이 아님 |
| 외부 서비스 로고 | `web/public/icons/connectors`의 40개(MCP 서버 39개와 앱 커넥터의 Google Drive)와 그 뒤에 더한 파일(Claude, Codex, Slack, 2026-11-19의 Aside·ego lite, 2026-11-24의 Playwright·Chrome DevTools). 파일별 출처는 아래 [외부 서비스 로고](#외부-서비스-로고-webpubliciconsconnectors) 표 | 각 로고는 그 소유자의 상표이고 서비스를 가리키는 데만 쓴다. 이 저장소의 라이선스가 로고에 권리를 주지 않는다. 파일별 출처와 이용 조건은 아직 확인되지 않았다 |
| 대화 앱 표시 | `web/public/icons/room-apps`의 `sentry.svg`, `github.svg`, `notion.svg`, `zendesk.svg`, `stripe.svg`: Simple Icons 16.37.0(npm `simple-icons`, CC0-1.0)의 같은 이름 파일을 바꾸지 않고 복사(2026-11-14). 아래 [대화 앱 표시](#대화-앱-표시-webpubliciconsroom-apps) | 각 표시는 그 소유자의 상표(Sentry: Functional Software, Inc., GitHub: GitHub, Inc.)이고 서비스를 가리키는 데만 쓴다. CC0는 상표권을 주지 않는다 |
| 사이트 글꼴 | 사이트(ax.trina.app)와 함께 비공개 `trina-ax-core`로 옮김. OFL 원문·Trina UI 변경 기록도 그쪽에 있다 | 사이트 배포물에 함께 넣는다 |
| 사이트 정적 출력 | 비공개 `trina-ax-core`의 `editions/trina/website/public/licenses/` | 실제 dist의 바이트 확인 필요; 대응 소스 제공과 별개 |
| 자연스러운 글 스킬(영어) | `resources/skill-packs/work/en/humanizer/`: 오픈소스 "humanizer" 스킬(MIT, Copyright (c) 2025 Siqi Chen)을 고쳐 쓴 것. MIT 고지는 [LICENSE](../resources/skill-packs/work/en/humanizer/LICENSE)와 팀이 받는 SKILL.md 끝에 둔다 | 한국어판은 회사가 쓴 것이라 해당 없음 |
| 일상 업무 스킬(6개 언어) | `resources/skill-packs/work/{ko,en,ja,zh,es,id}/{meeting-notes,team-report,customer-reply,contract-review}/`: Anthropic의 Apache-2.0 스킬을 고쳐 쓴 것. meeting-notes ← knowledge-work-plugins `sales/skills/call-summary`, `legal/skills/meeting-briefing`; team-report ← anthropics/skills `skills/internal-comms`, knowledge-work-plugins `operations/skills/status-report`; customer-reply ← `customer-support/skills/draft-response`; contract-review ← `legal/skills/review-contract`. 고정 커밋: anthropics/skills `e4bb5d960d87126ff3b3a8af1a104b7db67560ba`, anthropics/knowledge-work-plugins `0e0fcacddcc892eb92a1b7873ff9d68159c47571`. 폴더마다 Apache LICENSE와 NOTICE(출처·커밋·바꾼 점)를 두고, 팀이 받는 SKILL.md 끝에 출처와 라이선스 링크를 둔다 ([결정](decisions/20261122-onboarding-everyday-skills.md)) | knowledge-work-plugins LICENSE 파일 끝의 라이선스가 아닌 군더더기 줄은 우리 사본에서 뺐다. 팀에는 SKILL.md만 설치되므로 LICENSE 원문은 저장소에만 있다 |

Saram/chat-proto 12개 명시 파일과 ee/cloud는 [PUBLICATION](PUBLICATION.md)의 권리 근거를 따른다. PowerPoint 미리보기는 2026-10-28부터 `@aiden0z/pptx-renderer@1.4.0`(Apache-2.0)을 쓴다. 패키지 `LICENSE`·`THIRD_PARTY_NOTICES.md`와 설치된 `mtx-decompressor`(MPL-2.0)의 `LICENSE`는 웹 빌드의 `web/dist/licenses/`에 복사된다. 남은 항목: 패키지 `licenses/ECMA-text-copyright-notice.txt`는 자동 복사되지 않는다. 앱 번들은 패키지 ESM이 가져오는 설치본 `mtx-decompressor@1.8.0`을 묶으며, 패키지 고지의 1.4.2는 패키지 자체 standalone 번들 기준이다. 이전 `pptx-preview@1.0.7`(저자 LICENSE가 소스 게시를 제한)은 의존성에서 뺐다.

서버의 `postal-mime@4.2.0`(MIT-0, 2026-10-29, 전이 의존성 없음)은 대화 이메일(email into rooms, 2026-11-23)에서 전달된 메일(MIME)을 읽는다. 패키지의 `LICENSE.txt`는 서버 묶음 고지에 자동 복사된다.

서버의 `tldts@7.0.30`·`tldts-core@7.0.30`(MIT, 2026-10-30)은 Public Suffix List(MPL-2.0, https://publicsuffix.org/list/) 데이터를 코드에 담고 있다. 패키지 `LICENSE`(MIT)는 서버 묶음 고지에 자동 복사된다. PSL의 MPL-2.0 고지와 원본 위치는 패키지에 없어서 저장소의 `resources/notices/public-suffix-list/`(고지와 MPL-2.0 원문)에 두고, 고지 수집기(`scripts/release-notices.ts` `EMBEDDED_DATA`)가 tldts가 든 모든 서버·사무실 묶음의 `licenses/public-suffix-list/`에 자동으로 넣는다(2026-10-31). 파일이 없거나 고지에 원본 위치·라이선스가 없으면 빌드가 멈추고, `tests/unit/release-notices.test.ts`가 이 저장소로 확인한다.

홍보 영상 틀(`server/src/promo-video/`, 2026-11-05)의 글꼴은 Pretendard 1.3.9의 `PretendardVariable.woff2`(OFL-1.1, https://github.com/orioncactus/pretendard 릴리스 v1.3.9, 바꾸지 않음, 이름도 그대로)다. 저장소의 `resources/promo-video/fonts/`에 두고, 웹 빌드가 `web/dist/vendor/fonts/`에 복사해 채팅의 영상 페이지가 읽으며, MP4 렌더도 같은 파일을 쓴다. 회사 소개서(`server/src/intro-deck/`, 2026-11-06)는 같은 릴리스의 정적 TTF 세 개(`Pretendard-Regular.ttf`, `Pretendard-Bold.ttf`, `Pretendard-ExtraBold.ttf`, `public/static/alternative/`, 바꾸지 않음)를 `resources/fonts/pretendard/`에 두고, 리눅스 서버 번들의 `fonts/`에 넣어 typst가 PDF를 그리고 PowerPoint 파일에 통째로 넣는다(문서에 글꼴 넣기는 OFL FAQ 1.12·1.13·1.15가 허용, fsType 0). 고지와 OFL 원문은 `resources/notices/pretendard/`에 있고 고지 수집기(`BUNDLED_FONTS`)가 글꼴이 든 배포물의 `licenses/pretendard/`에 넣는다. MP4를 만드는 HyperFrames CLI 0.9.15(Apache-2.0, heygen-com/hyperframes)는 저장소 의존성이 아니다: 개발 맥에서 `scripts/promo-video/install-hyperframes.ts`가 `scripts/promo-video/hyperframes/package-lock.json`대로 저장소 밖 도구 폴더에 설치하고, 리눅스 팀 서버에서는 시스템 패키지 목록(`scripts/system/packages.json`의 `video` 그룹)이 같은 잠금 파일로 npm 레지스트리에서 받아 `/opt/trina/hyperframes`에 설치한다(2026-11-23). 어느 배포물에도 들어가지 않는다.

회사 소개서의 그림(2026-11-06)은 Lucide 아이콘 일부를 쓴다. 웹 앱이 쓰는 `lucide-react`(지금 1.54.0)의 아이콘 모양을 `scripts/gen-deck-icons.ts`가 개발할 때 경로 데이터(같은 모양의 베지어 곡선)로 바꿔 `server/src/intro-deck/icons.ts`에 넣고, 서버가 HTML·PDF·PowerPoint에 그 경로를 그린다. 새 의존성은 없다. Lucide는 ISC(Copyright (c) 2026 Lucide Icons and Contributors)이고, Lucide가 Feather에서 왔다고 적은 아이콘은 MIT(Copyright (c) 2013-present Cole Bemis)다. 웹 묶음에는 `lucide-react` 패키지의 LICENSE가 원래대로 들어가지만 서버 코드에 아이콘 모양이 들어가므로, 생성기가 고지(버전, 들어간 아이콘과 그중 Feather에서 온 것, 출처, 두 라이선스)와 `lucide-react`의 LICENSE 원문을 `resources/notices/lucide/`에 쓰고 고지 수집기(`SOURCE_DATA`)가 서버가 든 모든 묶음의 `licenses/lucide/`에 넣는다. 고지가 없으면 빌드가 멈추고, `tests/unit/release-notices.test.ts`와 `tests/unit/b-intro-deck-icons.test.ts`가 원문과 목록이 맞는지 확인한다.

맥 dmg 창의 배경(`desktop/scripts/dmg-background.svg`와 그 PNG `desktop/build-resources/background.png`, `background@2x.png`, 2026-11-15)에는 Geist(OFL-1.1, Copyright (c) 2023 Vercel, in collaboration with basement.studio; 웹사이트가 쓰는 변수 글꼴, 바꾸지 않음)로 쓴 몇 단어("To install, drag Trina AX to Applications")가 윤곽선(경로)으로만 들어간다. 글꼴 파일은 배포물에 들어가지 않는다. 고지는 `NOTICE`에 있다.

반응과 상태 메시지의 이모지 고르기(웹 `web/src/components/EmojiPicker.tsx`, 2026-11-10)는 `emojibase-data@18.0.0`(MIT, Copyright (c) 2017-2019 Miles Johnson)의 이모지 이름과 키워드(영어·한국어)를 쓴다. 이 데이터는 Unicode CLDR의 annotations와 Unicode 이모지 데이터에서 온 것이라 Unicode License v3(Unicode-3.0, Copyright © 1991-2026 Unicode, Inc.)를 따른다. 웹 빌드의 Vite 플러그인(`web/scripts/emoji-data.ts`)이 Emoji 15.0까지의 이모지(피부색 변형 제외)와 그 이름·키워드만 남겨 처음 열 때 읽는 스크립트 두 개(영어, 한국어)로 만든다. 패키지의 MIT `LICENSE`는 웹 묶음 고지에 자동으로 들어가고, 패키지에 없는 Unicode 고지와 라이선스 원문(https://www.unicode.org/license.txt, 2026-11-10 받음)은 `resources/notices/unicode-emoji/`에 두어 고지 수집기(`scripts/release-notices.ts` `EMBEDDED_DATA`)가 emojibase-data가 든 묶음의 `licenses/unicode-emoji/`에 넣는다. 고지가 없으면 빌드가 멈추고, `tests/unit/release-notices.test.ts`가 이 저장소로 확인한다.

홍보 영상의 음악 세 곡과 효과음 여섯 개(`resources/promo-video/audio/`, 2026-11-06)는 CC0 1.0이나 퍼블릭 도메인인 것, 또는 이 저장소를 위해 만들어 CC0 1.0으로 내놓은 것만 쓴다. 파일마다 제목, 만든 사람, 출처 주소, 라이선스와 고친 방법(18.5초 자르기, 음량 맞춤; 템포 120 BPM은 원본 페이지가 아니라 우리가 잰 값)은 `resources/promo-video/audio/SOURCES.md`에 있고, `tests/unit/b-promo-video.test.ts`가 폴더의 파일과 목록이 같은지, 라이선스가 허용한 것인지 확인한다. 웹 빌드가 각 소리를 data: 주소를 담은 스크립트로 `web/dist/vendor/promo-video/`에 쓰고(채팅의 영상 페이지는 소리를 켤 때만 읽는다), MP4 렌더는 파일을 그대로 섞는다. 고객의 영상에 들어가므로 저작자 표시가 필요한 CC-BY, 비상업 조건(NC), 단독 재배포를 막는 Pixabay 라이선스, AI가 만든 음악(MusicGen 가중치는 CC-BY-NC)은 쓰지 않는다.

리눅스 서버 묶음의 `fonts/`에는 Noto Sans CJK 2.004 Regular·Bold(OFL-1.1, https://github.com/notofonts/noto-cjk 태그 Sans2.004의 `Sans/OTC/*.ttc`, 바꾸지 않음)가 들어간다(2026-11-01, AI가 만드는 PDF의 한글·일본어·중국어). 같은 파일이 Debian 13의 `fonts-noto-cjk`에도 있다(SHA-256 같음). 고지와 OFL 원문은 `resources/notices/noto-sans-cjk/`에 두고, 고지 수집기(`BUNDLED_FONTS`)가 글꼴이 든 묶음의 `licenses/noto-sans-cjk/`에 넣는다. 고지가 없으면 빌드가 멈춘다. HWP 미리보기 플러그인의 Noto Sans KR(한글만 든 부분 글꼴)은 그와 별개로 플러그인 꾸러미에만 들어간다.

AI가 만드는 한글 문서(.hwpx, make_file, 2026-11-03)는 이 저장소의 코드(`server/src/files/hwpx-write.ts`, `hwpx-template.ts`, `hwpx-check.ts`, `zip-write.ts`)가 쓴다. 제3자 코드·서식 파일·문서를 넣지 않았고 새 의존성도 없다(XML 검사는 기존 `saxes`, zip 읽기는 기존 SheetJS). 한컴의 공개 OWPML(KS X 6101)·HWP 문서와 한글이 저장한 파일의 구조를 참고했고, python-hwpx(Apache-2.0)와 pypandoc-hwpx(MIT)는 파일 구조의 선례로 읽기만 했다. 한컴 공개 문서 참고 문구와 상표 안내는 [NOTICE](../NOTICE)에 있다. 기본 서식이 이름으로 가리키는 글꼴(함초롬바탕·함초롬돋움)은 파일에 넣지 않는다: 문서를 여는 한글이 가진 글꼴을 쓴다. 이미 있는 .hwpx를 채우는 편집기(edit_hwp, 2026-11-03)도 이 저장소의 코드(`server/src/files/hwpx-edit.ts`, `zip-write.ts`의 읽기)이고 새 의존성이 없다. .hwp(HWP 5.x)를 채우는 편집기(같은 도구, 2026-11-03)도 이 저장소의 코드(`server/src/files/hwp-edit.ts`, `hwp-changes.ts`, 복합 파일을 읽고 쓰는 `cfb.ts`)다. 새 의존성이 없다(압축은 Node의 zlib, 읽기 대조는 기존 SheetJS). 한컴의 공개 HWP 5.0 문서와 한글이 저장한 파일의 구조를 참고했다. 시험에 쓴 한글 저장 견본(hwplib의 sample_hwp, Apache-2.0, 법령정보센터의 법령 별지 서식)은 저장소에 넣지 않았고, `MYCEL_HWP_SAMPLES`로 폴더를 줄 때만 읽는다. hwplib의 코드는 읽지도 가져오지도 않았다. 고친 문단의 줄 배치 캐시(`hp:linesegarray`)를 지우는 이유는 python-hwpx(Apache-2.0)의 문서에서 읽었고, 코드는 가져오지 않았다. 테스트 문서는 테스트 코드가 만든 가상의 문서다.

아티팩트의 보고서 템플릿(D1, 2026-12-09, `server/src/artifacts/templates/d1-docx.ts`)은 Word 파일을 서버 의존성 `docx@9.16.2`(MIT, Copyright (c) 2016 Dolan Miu, https://github.com/dolanmiu/docx)로 쓴다. 실행 때 함께 쓰는 전이 의존성은 `fflate@0.8.4`(MIT, Copyright (c) 2026 Arjun Barrett)와 `nanoid@6.0.2`(MIT, Copyright 2017 Andrey Sitnik)다(postcss는 자기 `nanoid@3.3.20`을 따로 둔다). 패키지가 이름만 적은 `@types/node`(MIT, 타입 정의)는 실행되지 않는다. 각 패키지의 `LICENSE`는 서버 묶음 고지에 자동으로 복사된다. 보고서와 대시보드의 PDF는 이미 있는 typst로 만든다(새 의존성 없음).

관리자 2단계 인증의 패스키(2026-12-13, `server/src/auth/passkeys.ts`)는 서버 의존성 `@simplewebauthn/server@14.2.0`(MIT, Copyright (c) 2020 Matthew Miller, https://github.com/MasterKale/SimpleWebAuthn)으로 검증한다. 실행 때 함께 쓰는 전이 의존성은 `@hexagon/base64@1.1.28`(MIT), `@levischuck/tiny-cbor@0.2.13`(MIT), `@peculiar/asn1-android`·`asn1-asym-key`·`asn1-cms`·`asn1-csr`·`asn1-ecc`·`asn1-pfx`·`asn1-pkcs8`·`asn1-pkcs9`·`asn1-rsa`·`asn1-schema`·`asn1-x509`·`asn1-x509-attr`·`asn1-x509-post-quantum`@2.11.1, `@peculiar/x509@2.2.0`, `@peculiar/json-schema`, `@peculiar/utils`, `@peculiar/webcrypto`, `asn1js`, `pvtsutils`, `pvutils`(모두 MIT, PeculiarVentures), `tsyringe@4.10.0`(MIT, Microsoft), `reflect-metadata@0.2.2`(Apache-2.0, Microsoft, NOTICE 파일 없음), `tslib`(0BSD)이다. 각 패키지의 `LICENSE`/`LICENSE.md`/`LICENSE.txt`는 서버 묶음 고지에 자동으로 복사된다. 증명서(attestation)는 `none`만 받으므로 FIDO 메타데이터나 루트 인증서를 내려받지 않는다. 웹 앱은 브라우저의 `navigator.credentials`만 쓰고 새 의존성이 없다.

이미 있는 PDF에 도장·서명·로고 그림을 찍는 도구(stamp_pdf, 2026-11-16, `server/src/files/pdf-stamp.ts`)는 서버 의존성 `pdf-lib@1.17.1`(MIT, Copyright (c) 2019 Andrew Dillon, https://github.com/Hopding/pdf-lib)을 쓴다. 함께 들어오는 전이 의존성은 `@pdf-lib/standard-fonts@1.0.0`(MIT, 표준 14 글꼴의 글자 폭 자료), `@pdf-lib/upng@1.0.1`(MIT, UPNG.js에서 온 PNG 해독), `pako@1.0.11`(MIT AND Zlib, 이미 다른 패키지로 들어와 있던 것), `tslib@1.14.1`(0BSD)이다. 각 패키지의 `LICENSE`/`LICENSE.md`/`LICENSE.txt`는 서버 묶음 고지에 자동으로 복사된다. pdf-lib는 믿을 수 없는 PDF와 PNG를 메모리에서 풀기 때문에 서버 프로세스가 아니라 사무실 작업자(office worker, 격리·메모리·시간 제한 안)에서만 돈다. 코드는 고치지 않았다. 같은 날 더한 PDF 페이지 도구(edit_pdf·merge_pdfs·split_pdf, `server/src/files/pdf-pages.ts`)도 같은 pdf-lib를 쓰고, 라틴 문자가 아닌 글자(한글 등)를 PDF에 쓸 때 `@pdf-lib/fontkit@1.1.1`(MIT, Andrew Dillon이 Devon Govett의 fontkit을 고친 것, https://github.com/Hopding/fontkit)로 서버가 가진 Pretendard 글꼴을 문서에 통째로 넣는다(문서에 글꼴 넣기는 OFL FAQ가 허용; Pretendard 고지는 위와 같다). 이 패키지에는 라이선스 파일이 없어서(package.json에만 MIT) fontkit의 MIT 원문과 고지를 `resources/notices/pdf-lib-fontkit/`에 두고, 고지 수집기(`scripts/release-notices.ts` `EMBEDDED_DATA`)가 이 패키지가 든 묶음의 `licenses/pdf-lib-fontkit/`에 넣는다.
앱 웹 번들의 React/KaTeX/pdf.js/Office/viewer/vendor/폰트, 서버의 web-push, desktop의 Electron/Chromium 등은 최종 artifact에서 실제 포함 버전·전이 구성요소를 확정해야 한다. lockfile/단일 SPDX metadata만으로 모든 저작권 문구·복합 라이선스를 대체하지 않는다. JSZip의 선택형 허락, pako의 복합 허락, libvips의 별도 LGPL 및 linked library 고지도 구분한다.

최종 release에는 파일/패키지·버전·출처 revision·SHA·허락 원문·저작권·수정 내역·선택한 제공 방식이 연결된 목록과 고지 묶음을 넣는다. 필요한 대응 소스·설치/재링크 자료를 보존하고 실제 zip/tar/app/image/web output에 포함되는지 검사한다.

## 외부 서비스 로고 (`web/public/icons/connectors`)

2026-11-03 정리. 근거는 이 저장소 안의 기록(로고를 넣은 PR #36 커밋 `25b458dc`와 다시 올린 `79d46d6a`의 메시지, PR #36
본문, `docs/INTEGRATIONS.md`)과 파일 자체의 메타데이터뿐이다. 외부 사이트는 확인하지 않았다.

- 기록에 남은 출처는 묶음 전체에 대한 것뿐이다. 이 문서의 이전 문구는 "svgl.app, Simple Icons와 각 서비스 사이트에서
  받음, 목록은 mcpservers.org 기준"이었고 `docs/INTEGRATIONS.md`는 "svgl.app과 Simple Icons"만 적었다. 커밋 메시지와 PR
  본문에는 출처가 없다. 어느 파일이 어디서 왔는지는 어디에도 기록되지 않았다.
- 그래서 처음 넣은 39개 중 출처가 확인된 파일은 0개, 미확인 39개다. 2026-11-05에 더한 `google-drive.svg`(앱 커넥터의
  Google Drive)와 `claude.svg`(앱 커넥터의 Claude·Claude Code), 2026-11-11에 더한 `codex.svg`(AI 앱의 Codex),
  2026-11-12에 더한 `slack.svg`(관리자 › 연결한 서비스의 Slack)는 받은 곳과 날짜를
  표에 적었다. 그중 13개는 파일 형식(`role="img"`,
  `viewBox="0 0 24 24"`, 서비스 이름의 `<title>`, 한 가지 `fill` 색)이 Simple Icons의 배포 형식과 같다. 이것은 추정이고
  출처 확인이 아니다. `higgsfield.png`, `monday.png`, `calendly.svg`를 포함한 나머지는 파일에서도 단서가 없다.
- 이용 조건은 출처를 알아야 적을 수 있어서 모두 "미확인"이다. 출처와 무관하게 각 로고는 그 소유자의 상표다.
- 공개 저장소에 둘지는 대표 결정을 기다린다. 확인하거나 파일을 바꿀 때는 이 표에 출처 주소, 받은 날짜, 그 출처의 이용
  조건을 함께 적는다.

| 파일 | 출처 | 그 출처의 이용 조건 | 파일에서 알 수 있는 것 |
|---|---|---|---|
| `ahrefs.svg` | 미확인 | 미확인 | viewBox `0 0 128 128`; 만든 곳을 알려 주는 메타데이터 없음 |
| `asana.svg` | https://cdn.jsdelivr.net/npm/simple-icons@13.21.0/icons/asana.svg (Simple Icons 13.21.0, CC0 1.0, 2026-11-25 받음); `fill` `#F06A6A`(그 서비스의 브랜드 색)만 더함 | Simple Icons 자체는 CC0. Asana 로고는 그 소유자의 상표다. 다른 커넥터 로고처럼 서비스를 가리키는 데만 쓴다 | viewBox `0 0 24 24`; `<title>Asana</title>`; 한 가지 `fill` path, 스크립트·외부 참조 없음 |
| `aside.png` | https://aside.com/icon.png (Aside 공식 사이트의 512×512 아이콘, 2026-11-19 받음, SHA-256 `949971a6…f0adea`; macOS `sips -Z 180`으로 180×180으로 줄임) | 이용 조건은 확인하지 않음(사이트에 브랜드 자료·로고 지침이 보이지 않음). 다른 커넥터 로고처럼 서비스를 가리키는 데만 쓴다. Aside 로고는 그 소유자의 상표다 | PNG 180×180 RGBA; Settings › Connectors의 Aside 카드·연결 페이지에 쓴다 |
| `airtable.svg` | 미확인 | 미확인 | viewBox `0 0 24 24`; `<title>Airtable</title>`; Simple Icons 배포 형식과 같음(추정) |
| `atlassian.svg` | 미확인 | 미확인 | viewBox `0 0 256 256`; 만든 곳을 알려 주는 메타데이터 없음 |
| `box.svg` | https://cdn.jsdelivr.net/npm/simple-icons@13.21.0/icons/box.svg (Simple Icons 13.21.0, CC0 1.0, 2026-11-25 받음); `fill` `#0061D5`(그 서비스의 브랜드 색)만 더함 | Simple Icons 자체는 CC0. Box 로고는 그 소유자의 상표다. 다른 커넥터 로고처럼 서비스를 가리키는 데만 쓴다 | viewBox `0 0 24 24`; `<title>Box</title>`; 한 가지 `fill` path, 스크립트·외부 참조 없음 |
| `brex.svg` | 미확인 | 미확인 | viewBox `0 0 24 24`; `<title>Brex</title>`; Simple Icons 배포 형식과 같음(추정) |
| `calendly.svg` | 미확인 | 미확인 | viewBox `0 0 841.89 595.28`; Adobe Illustrator 27.5.0(으)로 내보낸 파일(파일 안 주석), 어디서 받았는지는 없음 |
| `canva.svg` | 미확인 | 미확인 | viewBox `0 0 80 80`; 만든 곳을 알려 주는 메타데이터 없음 |
| `chrome-devtools.png` | https://github.com/ChromeDevTools.png (Chrome DevTools 팀의 공식 GitHub 조직 아이콘, chrome-devtools-mcp 저장소의 주인, 2026-11-24 받음, SHA-256 `83cd225a…`; macOS `sips -Z 180`으로 180×180으로 줄임) | 이용 조건은 확인하지 않음. 다른 커넥터 로고처럼 서비스를 가리키는 데만 쓴다. Chrome·Chrome DevTools 표시는 Google의 상표 | 180×180 PNG |
| `claude.svg` | https://svgl.app/library/claude-ai-icon.svg (2026-11-05 받음) | svgl 사이트·저장소의 이용 조건은 확인하지 않음. Claude 로고는 Anthropic의 상표이고 Anthropic 브랜드 지침을 따른다 | viewBox `0 0 256 257`; 한 가지 `fill`(`#D97757`) path, 스크립트·외부 참조 없음; Settings › App connectors와 Admin › App connectors의 Claude와 Claude Code에 쓴다 |
| `clickup.svg` | 미확인 | 미확인 | viewBox `0 0 64 64`; 만든 곳을 알려 주는 메타데이터 없음 |
| `cloudflare.svg` | 미확인 | 미확인 | viewBox `0 0 256 116`; 만든 곳을 알려 주는 메타데이터 없음 |
| `cloudinary.svg` | 미확인 | 미확인 | viewBox `0 0 256 168`; 만든 곳을 알려 주는 메타데이터 없음 |
| `codex.svg` | https://svgl.app/library/codex_light.svg (2026-11-11 받음; `style`·`width`·`height` 속성만 뺌) | svgl 사이트·저장소의 이용 조건은 확인하지 않음. Codex 로고는 OpenAI의 상표이고 OpenAI 브랜드 지침을 따른다 | viewBox `0 0 24 24`; `<title>Codex</title>`; 한 가지 `fill`(`#111`) path, 스크립트·외부 참조 없음; Settings › AI apps와 Admin › AI apps의 Codex에 쓴다 |
| `ego-lite.svg` | https://lite.ego.app/favicon.svg (ego lite 공식 사이트, 2026-11-19 받음, SHA-256 `fbb16e6d…03d9c3b8`; 파일 안 주석: https://www.ego.app/icon.svg 와 같은 표시). 모양(path)은 그대로 두고, 밝은·어두운 화면용 `<style>`을 빼고 사이트의 밝은 화면 색 `#204493`을 `fill`로 넣고 `<title>`을 더함 | 이용 조건은 확인하지 않음(github.com/citrolabs/ego-lite와 사이트에 로고 지침이 보이지 않음). 다른 커넥터 로고처럼 서비스를 가리키는 데만 쓴다. ego 로고는 그 소유자의 상표다 | viewBox `0 0 16 16`; 한 가지 `fill` path, 스크립트·외부 참조 없음; Settings › Connectors의 ego lite 카드·연결 페이지에 쓴다 |
| `figma.svg` | 미확인 | 미확인 | viewBox `0 0 54 80`; 만든 곳을 알려 주는 메타데이터 없음 |
| `github.svg` | Simple Icons의 GitHub 아이콘 path(https://simpleicons.org/?q=github, CC0 1.0), 2026-11-20 손으로 옮겨 적음; `fill` `#181717`(Simple Icons의 GitHub 색) | Simple Icons 자체는 CC0. GitHub 로고는 GitHub의 상표이고 GitHub 로고 지침(https://github.com/logos)을 따른다. 다른 커넥터 로고처럼 서비스를 가리키는 데만 쓴다 | viewBox `0 0 24 24`; 한 가지 `fill` path, 스크립트·외부 참조 없음; Settings › Connectors의 GitHub 카드·연결 페이지에 쓴다 |
| `gitlab.svg` | 미확인 | 미확인 | viewBox `0 0 32 32`; 만든 곳을 알려 주는 메타데이터 없음 |
| `google-drive.svg` | https://svgl.app/library/drive.svg (2026-11-05 받음) | svgl 사이트·저장소의 이용 조건은 확인하지 않음. Google Drive 로고는 Google의 상표이고 Google 브랜드 지침을 따른다 | viewBox `0 0 87.3 78`; 여섯 색 path, 스크립트·외부 참조 없음; Settings › App connectors와 Admin › App connectors의 Google Drive에 쓴다 |
| `granola.png` | https://www.granola.ai/favicon/apple-touch-icon.png (Granola 공식 사이트 아이콘, 2026-11-25 받음, SHA-256 `906af4df…e29dafbd`, 고치지 않음) | 이용 조건은 확인하지 않음. 다른 커넥터 로고처럼 서비스를 가리키는 데만 쓴다. Granola 로고는 그 소유자의 상표다 | PNG 180×180 RGBA |
| `higgsfield.png` | 미확인 | 미확인 | PNG 180×180, EXIF는 색 공간과 크기뿐(만든 이·프로그램·날짜 없음) |
| `hubspot.svg` | https://cdn.jsdelivr.net/npm/simple-icons@13.21.0/icons/hubspot.svg (Simple Icons 13.21.0, CC0 1.0, 2026-11-25 받음); `fill` `#FF7A59`(그 서비스의 브랜드 색)만 더함 | Simple Icons 자체는 CC0. HubSpot 로고는 그 소유자의 상표다. 다른 커넥터 로고처럼 서비스를 가리키는 데만 쓴다 | viewBox `0 0 24 24`; `<title>HubSpot</title>`; 한 가지 `fill` path, 스크립트·외부 참조 없음 |
| `indeed.svg` | 미확인 | 미확인 | viewBox `0 0 24 24`; `<title>Indeed</title>`; Simple Icons 배포 형식과 같음(추정) |
| `intercom.svg` | 미확인 | 미확인 | viewBox `0 0 24 24`; `<title>Intercom</title>`; Simple Icons 배포 형식과 같음(추정) |
| `linear.svg` | 미확인 | 미확인 | viewBox `0 0 100 100`; 만든 곳을 알려 주는 메타데이터 없음 |
| `mermaid.svg` | 미확인 | 미확인 | viewBox `0 0 491 491`; 만든 곳을 알려 주는 메타데이터 없음 |
| `mintlify.svg` | 미확인 | 미확인 | viewBox `0 0 24 24`; `<title>Mintlify</title>`; Simple Icons 배포 형식과 같음(추정) |
| `monday.png` | 미확인 | 미확인 | PNG 160×160, EXIF는 색 공간과 크기뿐(만든 이·프로그램·날짜 없음) |
| `neon.svg` | 미확인 | 미확인 | viewBox `0 0 64 64`; `<title>Neon</title>`; 만든 곳을 알려 주는 메타데이터 없음 |
| `netlify.svg` | 미확인 | 미확인 | viewBox `0 0 256 226`; 만든 곳을 알려 주는 메타데이터 없음 |
| `notion.svg` | 미확인 | 미확인 | viewBox `0 0 256 268`; 만든 곳을 알려 주는 메타데이터 없음 |
| `openrouter.svg` | 미확인 | 미확인 | viewBox `0 0 24 24`; `<title>OpenRouter</title>`; Simple Icons 배포 형식과 같음(추정) |
| `paypal.svg` | 미확인 | 미확인 | viewBox `7.056000232696533 3 37.35095977783203 45`; 만든 곳을 알려 주는 메타데이터 없음 |
| `planetscale.svg` | 미확인 | 미확인 | viewBox `0 0 256 256`; 만든 곳을 알려 주는 메타데이터 없음 |
| `playwright.svg` | https://playwright.dev/img/playwright-logo.svg (Playwright 공식 사이트, 2026-11-24 받음, SHA-256 `6b0a4367…`), 바꾸지 않음 | 이용 조건은 확인하지 않음. 다른 커넥터 로고처럼 서비스를 가리키는 데만 쓴다. Playwright는 Microsoft의 오픈 소스(Apache-2.0) 프로젝트 | viewBox `0 0 400 400`; 스크립트·외부 링크 없음 |
| `posthog.svg` | 미확인 | 미확인 | viewBox `0 0 50 30`; 만든 곳을 알려 주는 메타데이터 없음 |
| `postman.svg` | 미확인 | 미확인 | viewBox `0 0 256 256`; 만든 곳을 알려 주는 메타데이터 없음 |
| `railway.svg` | 미확인 | 미확인 | viewBox `0 0 1024 1024`; 만든 곳을 알려 주는 메타데이터 없음 |
| `razorpay.svg` | 미확인 | 미확인 | viewBox `0 0 24 24`; `<title>Razorpay</title>`; Simple Icons 배포 형식과 같음(추정) |
| `resend.svg` | 미확인 | 미확인 | viewBox `0 0 24 24`; `<title>Resend</title>`; Simple Icons 배포 형식과 같음(추정) |
| `sanity.svg` | 미확인 | 미확인 | viewBox `0 0 192 192`; 만든 곳을 알려 주는 메타데이터 없음 |
| `sentry.svg` | 미확인 | 미확인 | viewBox `0 0 256 227`; 만든 곳을 알려 주는 메타데이터 없음 |
| `slack.svg` | https://svgl.app/library/slack.svg (2026-11-12 받음; `enable-background` 속성만 빼고 줄을 정리함) | svgl 사이트·저장소의 이용 조건은 확인하지 않음. Slack 로고는 Slack Technologies의 상표이고 Slack 브랜드 지침을 따른다 | viewBox `0 0 2447.6 2452.5`; 네 색 path, 스크립트·외부 참조 없음; 관리자 › 연결한 서비스의 Slack 줄과 그 페이지에 쓴다 |
| `square.svg` | 미확인 | 미확인 | viewBox `0 0 24 24`; `<title>Square</title>`; Simple Icons 배포 형식과 같음(추정) |
| `stripe.svg` | 미확인 | 미확인 | viewBox `100 100 312 312`; 만든 곳을 알려 주는 메타데이터 없음 |
| `supabase.svg` | 미확인 | 미확인 | viewBox `0 0 109 113`; 만든 곳을 알려 주는 메타데이터 없음 |
| `todoist.svg` | 미확인 | 미확인 | viewBox `0 0 24 24`; `<title>Todoist</title>`; Simple Icons 배포 형식과 같음(추정) |
| `vercel.svg` | 미확인 | 미확인 | viewBox `0 0 256 222`; 만든 곳을 알려 주는 메타데이터 없음 |
| `webflow.svg` | 미확인 | 미확인 | viewBox `0 0 24 24`; `<title>Webflow</title>`; Simple Icons 배포 형식과 같음(추정) |
| `wix.svg` | 미확인 | 미확인 | viewBox `0 0 24 24`; `<title>Wix</title>`; Simple Icons 배포 형식과 같음(추정) |
| `wordpress.svg` | 미확인 | 미확인 | viewBox `0 0 24 24`; `<title>WordPress</title>`; Simple Icons 배포 형식과 같음(추정) |

## 대화 앱 표시 (`web/public/icons/room-apps`)

2026-11-14, QA TC-1633. 대화에 글을 올리는 앱(`web/src/components/rooms/apps/AppParts.tsx` `AppTile`)의 표시.

| 파일 | 출처 | 이용 조건 | 쓰는 법 |
|---|---|---|---|
| `sentry.svg` | npm `simple-icons@16.37.0` `icons/sentry.svg`(바꾸지 않음, SHA-256 `8ba32902…adc6`). Simple Icons 데이터의 원 출처: https://sentry.io/branding/ | 파일은 CC0-1.0. Sentry 브랜드 페이지는 로고 내려받기(색, 흑백, 글리프)를 주고 "Sentry is a registered Trademark of Functional Software, Inc."라고 적는다 | 한 가지 색, 글자색(밝은 화면 검정, 어두운 화면 흰색)으로 CSS 마스크를 통해 그린다. 모양·비율은 바꾸지 않는다 |
| `github.svg` | npm `simple-icons@16.37.0` `icons/github.svg`(바꾸지 않음, SHA-256 `3bf8ccee…04bb`). 원 출처: https://github.com/logos | 파일은 CC0-1.0. GitHub 로고 지침(brand.github.com)은 "통합을 알리는 데" 허용된 로고를 쓰게 하고, 색은 흰색·검정(드물게 회색·초록)만, 색·크기 비율 변경 금지 | 같은 방식, 검정·흰색만 |
| `notion.svg` | npm `simple-icons@16.37.0` `icons/notion.svg`(바꾸지 않음, SHA-256 `b17d2a2b…2f85`, 2026-11-14, TC-1634) | 파일은 CC0-1.0. Notion의 표시는 원래 검정 한 가지 색이다. 브랜드 페이지(notion.com/media-kit)는 2026-11-14에 열리지 않았다(404): QA TC-1634에서 다시 확인 | 같은 방식, 검정·흰색 |
| `zendesk.svg` | npm `simple-icons@16.37.0` `icons/zendesk.svg`(바꾸지 않음, SHA-256 `0770c2be…d416`) | 파일은 CC0-1.0. Simple Icons가 적은 지침은 brandland.zendesk.com인데 2026-11-14에 브랜드 페이지가 아닌 곳으로 옮겨졌다(403/닫힘): TC-1634에서 다시 확인 | 같은 방식 |
| `stripe.svg` | npm `simple-icons@16.37.0` `icons/stripe.svg`(바꾸지 않음, SHA-256 `130c6d95…d870`). 원 출처: https://stripe.com/newsroom/information | 파일은 CC0-1.0. Stripe 지침은 "밝은 바탕에는 slate와 blurple, 어두운 바탕에는 흰색"만 허용한다(검정 단색 없음). 표시 이용은 Stripe Marks Usage Agreement를 따른다 | 밝은 화면 blurple `#635BFF`, 어두운 화면 흰색(`LOGO_TINT`). 모양은 바꾸지 않는다 |
| (Shopify) | 파일 없음 | Shopify 상표 지침: "Use of our brand assets must be expressly authorized in writing"(2026-11-14 확인) | 머리글자 "S" 타일. 허락을 받으면 바꿀 수 있다 |
| (Typeform) | 파일 없음 | Simple Icons의 `typeform.svg`는 글자 로고(워드마크)라 28 px 타일에서 읽히지 않는다. 브랜드 페이지는 2026-11-14에 404 | 머리글자 "Tf" 타일 |
| (Tally, Jotform) | 파일 없음 | Simple Icons에 없고, 이용 조건을 밝힌 브랜드 페이지를 찾지 못했다(Tally press kit에는 조건이 없음, Jotform 404) | 머리글자 "T", "J" 타일 |
| (Jira, HubSpot) | 파일 없음 | Atlassian과 HubSpot의 상표 지침은 제품 로고를 쓰기 전에 허락을 요구한다(2026-11-15, TC-1634에서 다시 확인) | 머리글자 "Ji", "H" 타일 |
| (Toss Payments, Channel Talk, PortOne) | 파일 없음 | 이용 조건을 밝힌 무료 로고 묶음이 없다 | 머리글자 "TP", "CT", "PO" 타일 |
| (Google Forms) | 파일 없음 | Google 제품 아이콘은 Partner Marketing Hub에서 허락을 받아야 하고 색을 바꿀 수 없다(2026-11-14 확인) | lucide `ClipboardList`(ISC)로 대신한다. 허락을 받으면 바꿀 수 있다 |
| (Other) | 파일 없음 | | lucide `Blocks`(ISC) |

`web/test/unit/connectors.test.ts`가 이 폴더의 파일이 `APP_LOGOS`와 같은지, 각 SVG가 커넥터 로고와 같은 검사(스크립트·외부 참조 없음)를 통과하는지 확인한다. 서버는 `/icons/**/*.svg`를 커넥터 로고와 같은 정책으로 보낸다.
