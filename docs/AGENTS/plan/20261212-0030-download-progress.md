# Say "다운로드" everywhere, and show how far a download is

- Date (UTC): 2026-12-12 00:30
- Branch: `feat/download-progress`
- Status: draft (plan for review; no code yet)
- Where: web (i18n, toast, `lib/api.ts` `startDownload`, `lib/mobile.ts`, `lib/desktopDownloads.ts`), desktop
  (`main/downloads.ts`, preload, `common/i18n.ts`), shared (`desktop-bridge.ts`, ko words), server (ko words only),
  docs/site/ko. Why: the owner's feedback on the file viewer's ⋯ menu (see docs/REPOSITORY-RULES.md: UI in web,
  the app's own work in desktop, the bridge contract in shared)
- Version impact: minor. A visible UI change (a progress notice, new words) and a new, optional desktop bridge
  capability; old apps and old pages keep working as today (see Risks)

## Goal

1. **One word.** Korean says 내려받기 in the ⋯ menu and in ~80 other places, and 다운로드 in others (`desktopDownload.saved`
   "다운로드 폴더에 저장했어요", `.txt 다운로드`, `CSV 다운로드`, `pdfView.cantOpen`). The owner wants **다운로드**. Every
   Korean UI text uses 다운로드 (noun, label) and 다운로드하다 (verb). The other five languages already say
   Download / Unduh / ダウンロード / Descargar / 下载 and do not change.
2. **Progress.** Today a download started in the app gives no sign until it is done (desktop: "다운로드 폴더에 저장했어요")
   or the share sheet opens (phone). On a big file, a slow relay or a file the server makes first (PDF, a deck), people
   click again. One small notice shows it is running, how far (size and %), then done or failed, like Slack or Chrome.

## What exists today (explored on origin/dev 3f39474367)

- **Every download is one function.** `startDownload(url, name)` in `web/src/lib/api.ts` clicks an `<a download>`;
  `saveBlob` does the same with a blob URL. Callers: the file panel's ⋯ (`FilePanel.tsx`: team, room, chat file, a
  blob; "PDF로 저장" in a read-only folder → `downloadHtmlPdf`, made on request), Drive (`Files.tsx`: a file's
  menu, an older version), chats (`Messages.tsx`), rooms (`RoomMessages.tsx`), the image viewer (`lib/imageViewer.ts`),
  a shared link page (`FileLink.tsx`), decks and promo videos (`ArtifactPanel.tsx`, made on request), my chats export
  zip (`MyExport.tsx`). Nothing fetches a file in JS for a download except blobs already in memory.
- **Browser:** the browser streams to disk and shows its own download bar/bubble with size, %, done, open and show
  in folder. A blob save is instant.
- **Desktop (Electron):** `desktop/src/main/downloads.ts` takes every `will-download` of the team session, saves
  straight into Downloads (decision 20261117-desktop-direct-downloads.md), marks the file (quarantine /
  Zone.Identifier) and sends `bridge:download {id, name, ok}` at the end; the page shows "다운로드 폴더에 저장했어요" +
  name + **폴더에서 보기** (`web/src/lib/desktopDownloads.ts`). No progress, no cancel. Code-running file types and
  bursts of more than 3 go through the save window (no notice).
- **Phone app:** `downloadToApp` (`web/src/lib/mobile.ts`) fetches the whole file (max 50 MB), sends it to the
  native app in 3 MB chunks over the bridge, and the native app opens the share sheet (`mobile/src/files.ts`,
  `expo-sharing`). No sign at all while it fetches; a failure says `mobile.saveFailed` / `mobile.fileTooLarge`.
- **Drive folders / zip:** a folder has no Download (Files.tsx shows it for files only). The only zip a person
  downloads is the my-chats export (a finished file). `server/src/system/zip-out.ts` streams zips for terminal sync,
  not for people.
- **Size header:** `server/src/team-files/download.ts` sets Content-Length, but on the relay path and on a Mac
  server for big files the body is a pull stream, and Bun 1.3.12 drops Content-Length for a stream body (chunked).
  So most hosted downloads may arrive **without a total**. The page already knows each file's size (Drive list,
  room file, chat attachment, version) and passes it (below).
- **Naming decisions:** nothing settles 내려받기 vs 다운로드 (docs/decisions, the naming memory). Only
  20261212-ux-cuts-places.md lists the ⋯ items "채팅에 추가, 드라이브에서 열기, 공유, 내려받기, PDF로 저장"; the new
  decision below supersedes that one word.

## Scope

In:
- Korean wording: every UI text in `web/src/i18n/ko.ts` (45), `desktop/src/common/i18n.ts` (14), the ko texts the
  server and shared code show people (`server/src/chat/i18n.ts`, `chat/app-map-labels.ts`, `system/messages.ts`,
  `system/messages-linux.ts`, `system/storage.ts`, `http/route-messages.ts`, `files/media-text.ts`,
  `jobs/transcribe.ts`, `office/cli.ts`, `shared/src/step-labels.ts`), code comments that quote the label,
  `docs/site/ko/**` (user docs must match the screen), and e2e specs that look for the word. Not
  `docs/DECISIONS.md` (archive) and not old plans.
- A progress notice for downloads in the **desktop app** and the **phone app**; done and failed states; cancel; on
  the desktop also open, show in folder, retry, and the taskbar/Dock progress.
- The browser keeps its own download UI (no change).

Out (each a later plan if wanted):
- **Download a Drive folder as a zip.** A new feature (server zip of what the person may read, per-file checks,
  limits). This plan's "size unknown" state already covers a streamed zip, so it plugs in without UI work.
- A downloads list/history panel (Chrome's ⋯ › Downloads). One notice per download is enough for now.
- A "preparing" notice in the **browser** for files the server makes first (PDF, deck): the page cannot see when the
  browser's download starts. The button's own busy state stays as today.
- Downloads bigger than 50 MB on the phone (the bridge's limit stays).

## The UI

One notice per download, in the existing toast stack (bottom right on a computer, above the tab bar on a phone),
replaced in place as it moves (`Toast.group` = `download:<id>`), never a second toast for the same file. Two new
optional fields on `Toast`: `progress?: { done: number; total?: number }` draws a 3 px bar under the text (neutral
fill; indeterminate stripe when `total` is unknown). No new component.

| State | Text (ko) | Second line | Actions |
| --- | --- | --- | --- |
| Preparing (no bytes yet; shown only after 700 ms) | 다운로드 준비 중 | the name | 취소 |
| Running, size known | {name} 다운로드 중 | 12.4 MB / 40 MB · 31% | 취소 |
| Running, size unknown | {name} 다운로드 중 | 12.4 MB 받음 (stripe bar) | 취소 |
| Done, desktop | 다운로드 폴더에 저장했어요 (as today) | the saved name | **열기** · 폴더에서 보기 |
| Done, phone | no toast: the share sheet opens (as today) | | |
| Failed | {name} 파일을 다운로드하지 못했어요. 다시 시도해 주세요. | | 다시 시도 (desktop, http URLs only) |
| Cancelled | the notice goes, nothing else (as today) | | |

- A download that ends within 700 ms shows only the done notice, as today (no flash).
- The size comes from Content-Length when the response has it, else from the size the page passed
  (`startDownload(url, name, { size })`); the % stops at 99 until the app says done. Sizes use `formatSize`.
- Screen readers: the notice is `role="status"` and announces start and end only; the bar is `role="progressbar"`
  with `aria-valuenow` (no announcement every update).
- Updates at most every 250 ms.

New keys (the rest reuse `common.cancel`, `common.retry`, `desktopDownload.*`):

| Key | ko | en | id | ja | es | zh |
| --- | --- | --- | --- | --- | --- | --- |
| `download.preparing` | 다운로드 준비 중 | Preparing download | Menyiapkan unduhan | ダウンロードを準備中 | Preparando la descarga | 正在准备下载 |
| `download.running` | {name} 다운로드 중 | Downloading {name} | Mengunduh {name} | {name} をダウンロード中 | Descargando {name} | 正在下载 {name} |
| `download.ofTotal` | {done} / {total} · {percent}% | same | same | same | same | same |
| `download.received` | {done} 받음 | {done} received | {done} diterima | {done} 受信済み | {done} recibidos | 已接收 {done} |
| `download.open` | 열기 | Open | Buka | 開く | Abrir | 打开 |

Korean wording, the main changes (all others follow the same two rules: label → 다운로드, verb → 다운로드하다):

| Key | Now | New |
| --- | --- | --- |
| `common.download` (⋯ menu, Drive, viewer) | 내려받기 | 다운로드 |
| `apps.download`, desktop `update.failed.download`, `update.mac.download` | 내려받기 | 다운로드 |
| `openApp.download` (+ server app-map label) | 앱 내려받기 | 앱 다운로드 |
| `rooms.downloadFile` | {name} 내려받기 | {name} 다운로드 |
| `md.downloadCode` | 코드 내려받기 | 코드 다운로드 |
| `desktopDownload.failed` | {name} 파일을 내려받지 못했어요. … | {name} 파일을 다운로드하지 못했어요. … |
| `preview.*`, `hwp.*`, `viewer.*` | 내려받아서 열어 주세요 / 원본을 내려받아 주세요 | 다운로드해서 열어 주세요 / 원본을 다운로드해 주세요 |
| `officeUpdate.step.download`, server `download` | 내려받는 중 / 새 버전 내려받는 중 | 다운로드 중 / 새 버전 다운로드 중 |
| desktop `sandbox.download` | 내려받기 페이지 열기 | 다운로드 페이지 열기 |
| speech model texts | 모델을 내려받는 중 / 내려받지 못했어요 | 모델을 다운로드하는 중 / 다운로드하지 못했어요 |

Particles after 다운로드 need no change (no 받침). Words with 받다 alone (올리거나 받지, 받음) mean receive and stay.

## Each surface

- **Browser:** unchanged; the browser's own bar shows size, %, done, open and folder. No JS fetch is added (it
  would hold the file in memory). Blob saves are instant. `startDownload` stays an `<a download>` click.
- **Desktop (Mac, Windows, Linux alike):** `main/downloads.ts` keeps its one `will-download` handler and adds, for a
  direct save: `bridge:download-start {id, url, name}` at once, then `bridge:download-progress {id, received, total}`
  from the item's `updated` (throttled 250 ms; `getTotalBytes()` 0 = unknown), then the existing `bridge:download`.
  New calls from the page take the download's number only: `cancel(id)` (`item.cancel()`), `open(id)`
  (`shell.openPath` on a file this app saved, never a code-running type: those never take the direct path), `retry(id)`
  (`wc.downloadURL(url)` again, http(s) URLs of the team only; not blob URLs). The window's
  `setProgressBar` shows the total of running downloads on the Windows taskbar and the Mac Dock (Linux where the
  desktop supports it) and is cleared at the end. The page matches `download-start`'s URL to the `startDownload` that
  asked for it, for the name and the size the page knows; the "preparing" notice (page side, after 700 ms) is
  replaced by it. A download that takes the save window instead sends `download-start` with `direct: false`, and the
  page drops its preparing notice (the system window is the sign). The page never sees a path (as today).
  Windows parity: same events, `showItemInFolder`/`openPath` work the same; Zone.Identifier stays, so SmartScreen and
  Office Protected View still ask on open.
- **Phone app:** no native change (no store release needed). `downloadToApp` shows the preparing notice, then reads
  the body with progress (`readMobileDownload` gets an `onProgress`; total from Content-Length or the page's size),
  then while it hands the file to the app (chunks) shows "다운로드 중" with the stripe, then closes as the share sheet
  opens. 취소 aborts the fetch (the controller it already has) and sends `file-abort`. Over 50 MB: refused at once with
  the existing `mobile.fileTooLarge` (from Content-Length or the page's size), before any bytes.
- **Large files:** desktop streams to disk (as today); progress costs nothing. Phone is capped at 50 MB (as today).
  Unknown totals (relay, Mac server streams, a future zip) show bytes received and the stripe.

## Steps

1. Measure: does Content-Length reach the browser and Electron on qa.trina.app via the team address, and on a Mac
   office server over LAN, for a 5 MB and a 200 MB file? Write the answer in this plan; it decides only whether the
   page's size is the main source or the fallback.
2. Wording commit: ko texts, desktop i18n, server/shared ko texts, comments quoting the label, docs/site/ko, e2e
   specs; decision file `docs/decisions/20261212-ko-download-word.md` (supersedes that one word in
   20261212-ux-cuts-places.md); guard test `tests/unit/ko-download-word.test.ts`: no "내려받" in any Korean UI text
   (ko.ts, desktop i18n, server/shared ko entries, docs/site/ko).
3. shared: `DesktopBridge.downloads` gets optional `onStart`, `onProgress`, `cancel`, `open`, `retry`.
4. desktop: events, throttle, cancel/open/retry by number, `setProgressBar`; preload wiring; the page's subscription
   to `onProgress` marks it ready for progress (separate from the existing ready flag).
5. web: `Toast.progress` + bar in `ui.tsx`; `lib/downloadProgress.ts` (one place: preparing timer, URL→size/name
   map, state → toast); `startDownload(url, name, { size })` and the callers that know a size pass it;
   `desktopDownloads.ts` adds 열기 (`action2`) and the progress handlers; `mobile.ts` progress + cancel.
6. Five languages + ko for the new keys; `changes/download-progress.md`.

## Decisions

- New: `docs/decisions/20261212-ko-download-word.md`: Korean says 다운로드 / 다운로드하다, never 내려받기, for every
  download (files, apps, updates, models). Supersedes the word 내려받기 in
  [20261212-ux-cuts-places.md](../../decisions/20261212-ux-cuts-places.md) (the item order stays).
- New: `docs/decisions/20261212-download-progress.md`: one replacing notice per download in the desktop and phone
  apps; the browser's own UI is enough in a browser; no downloads panel. Extends
  [20261117-desktop-direct-downloads.md](../../decisions/20261117-desktop-direct-downloads.md) (adds 열기, cancel,
  retry, progress; the page still names no path).

## Risks

- **Old and new mixes.** An old desktop app with a new page: no `onProgress`, so today's done notice only. A new app
  with an old page: the page never subscribes to progress; the app sends nothing extra. A phone app needs no update.
- **Open from a notice:** only a file this app saved under that number; code-running types never take the direct
  path, and the system's downloaded mark still makes Gatekeeper/SmartScreen ask. Reviewed as a security change.
- **Retry** re-downloads only the same team http(s) URL in the same session; never a URL the page passes again.
- **Toast stack:** at most 5 toasts; three downloads at once are three notices (a 4th goes through the save window
  today anyway, SaveBurst).
- **The e2e and unit tests that look for 내려받기** change with the word (file-menu, files, room-file-viewer,
  room-files-open, html-pdf, ux-cuts-places, voice, hwp-retry and others): one commit, checked by grep.
- No migration, no permission change, no server API change.

## Tests

- `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`.
- Unit: `web/test/unit/desktop-downloads.test.ts` (start → progress → done/failed/cancel; open and retry by number;
  unknown total; the 700 ms rule), a new `download-progress.test.ts` (toast state machine, 99% cap, size from the
  page), `desktop` tests for `main/downloads.ts` (throttle, cancel, open refuses an unknown number, retry refuses
  blob:, `setProgressBar` cleared), `mobile` download test (progress, abort, too large up front), the new wording guard.
- e2e: web file menu and Drive specs with the new word; desktop e2e: a slow 30 MB download from the test server
  shows the bar and %, 취소 removes the file, done shows 열기 · 폴더에서 보기. Run on Mac here and on the Windows QA PC
  (parity), Linux in CI.
- Real-app walk before merge (release UI walk gate): desktop Mac and Windows, phone (Android test phone), browser,
  at 1440 and 390, light and dark; a screenshot of each state for the PR.

## Result

Filled in at the end.
