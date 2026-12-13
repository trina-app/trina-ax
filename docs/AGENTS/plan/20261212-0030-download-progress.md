# Say "다운로드" everywhere, and show how far a download is

- Date (UTC): 2026-12-12 00:30 (revised after the plan review, grade B, the same day)
- Branch: `feat/download-progress`
- Status: done
- Where: web (i18n, toast, `lib/api.ts` `startDownload`, `lib/mobile.ts`, `lib/desktopDownloads.ts`, a new
  `lib/downloadNotice.ts`), desktop (`main/downloads.ts`, `common/downloads.ts`, preload, `common/i18n.ts`), shared
  (`desktop-bridge.ts`, ko words), server (ko words only), Korean docs. Why: the owner's feedback on the file
  viewer's ⋯ menu (see docs/REPOSITORY-RULES.md: UI in web, the app's own work in desktop, the bridge contract in shared)
- Version impact: minor. A visible UI change (a progress notice, new words) and new, optional desktop bridge calls;
  old apps and old pages keep working as today (see Risks)

## Goal

1. **One word.** Korean says 내려받기 in the ⋯ menu and in ~170 other places, and 다운로드 in others
   (`desktopDownload.saved` "다운로드 폴더에 저장했어요", `.txt 다운로드`, `CSV 다운로드`). The owner wants **다운로드**.
   Every Korean text uses 다운로드 (noun, label) and 다운로드하다 (verb). The other five languages already say
   Download / Unduh / ダウンロード / Descargar / 下载 and do not change.
2. **Progress.** Today a download started in the app gives no sign until it is done (desktop: "다운로드 폴더에 저장했어요")
   or the share sheet opens (phone). On a big file, a slow relay or a file the server makes first, people click again.
   One small notice shows it is running and how far (size and %), then done or failed, like Slack or Chrome.

## What exists today (explored on origin/dev 3f39474367)

- **Almost every download is one function.** `startDownload(url, name)` in `web/src/lib/api.ts` clicks an
  `<a download>`; `saveBlob` does the same with a blob URL. Callers of `startDownload`: the file panel's ⋯
  (`FilePanel.tsx`: team, room, chat file; "PDF로 저장" in a read-only folder → `downloadHtmlPdf`, made on request),
  Drive (`Files.tsx`: a file's menu, an older version), chats (`Messages.tsx`), rooms (`RoomMessages.tsx`), the image
  viewer (`lib/imageViewer.ts`), a shared link page (`FileLink.tsx`), decks and promo videos (`ArtifactPanel.tsx`,
  made on request), my chats export zip (`MyExport.tsx`). Callers of `saveBlob` (a blob already in memory, instant,
  no progress needed): `FilePanel.tsx` (a local blob), `Markdown.tsx` (code), `RecoveryCodes.tsx`, `admin/Usage.tsx`
  (CSV), `ArtifactView.tsx` (free-form HTML), `ArtifactPanel.tsx`.
- **One download is fetched in JS:** `useArtifactExport` (`pages/ArtifactView.tsx`) fetches a document export (pptx,
  pdf, docx; built on the server first) with `api.call`, reads it whole and calls `saveBlob`. The button says
  "Preparing PowerPoint…" meanwhile; nothing shows how far.
- **Browser:** the browser streams `<a download>` to disk and shows its own download bar/bubble with size, %, done,
  open and show in folder.
- **Desktop (Electron):** `desktop/src/main/downloads.ts` takes every `will-download` of the team session, saves
  straight into Downloads (decision 20261117-desktop-direct-downloads.md), marks the file (quarantine /
  Zone.Identifier) and sends `bridge:download {id, name, ok}` at the end; the page shows "다운로드 폴더에 저장했어요" +
  name + **폴더에서 보기** (`web/src/lib/desktopDownloads.ts`). No progress, no cancel. Code-running file types and
  the 4th save within 10 s go through the save window (no notice). The Mac App Store build has no `downloads` bridge
  (the save window, as before) and gets none of this plan.
- **Phone app:** `downloadToApp` (`web/src/lib/mobile.ts`) fetches the whole file (max 50 MB), sends it to the
  native app in 3 MB chunks over the bridge (`sendFileToApp`, one transfer at a time: a second one throws
  `mobile_transfer_busy`, shown today as the generic `mobile.saveFailed`), and the app opens the share sheet
  (`mobile/src/files.ts`). Every phone download goes through `downloadToApp`: `startDownload`, the `mycel:download`
  event and the `a[download]` click catcher. No sign at all while it fetches.
- **Drive folders / zip:** a folder has no Download (Files.tsx shows it for files only). The only zip a person
  downloads is the my-chats export (a finished file with a size).
- **Size header:** `server/src/team-files/download.ts` sets Content-Length, but on the relay path and on a Mac
  server for big files the body is a pull stream, and Bun 1.3.12 drops Content-Length for a stream body (chunked).
  So many hosted downloads arrive **without a total**. The page knows most files' sizes and passes them as a hint.
- **Naming decisions:** nothing settles 내려받기 vs 다운로드. Only 20261212-ux-cuts-places.md lists the ⋯ items with the
  word 내려받기; the new decision supersedes that one word.

## Scope

In:
- **Korean wording, every text people or admins read:** `web/src/i18n/ko.ts`, `desktop/src/common/i18n.ts`, the ko
  texts of server and shared code (`chat/i18n.ts`, `chat/app-map-labels.ts`, `system/messages.ts`,
  `system/messages-linux.ts`, `system/storage.ts`, `http/route-messages.ts`, `files/media-text.ts`,
  `jobs/transcribe.ts`, `office/cli.ts`, `shared/src/step-labels.ts`), the code comments that quote the label
  (`lib/fileMenu.ts:3`, `FileMenu.tsx:4`, `ImageViewer.tsx`, `Messages.tsx`, `RoomMessages.tsx`, `voiceInput.ts`,
  `chat/turn.ts:7993`, `api/entities.ts:1106`), the Korean docs and guides (`docs/site/ko/**`, `docs/guide/guide.html`,
  `docs/office/guide.html`, `docs/office/windows-guide.html`, `docs/install/guide.html`, `docs/INSTALL-WINDOWS.ko.md`,
  `docs/for-admins.ko.md`, `docs/TRY-IT.md`, `docs/OFFICE.md`, `docs/INSTALL-LINUX.md`, `docs/PLUGINS.md`,
  `docs/RELEASE-CI.md`, `docs/REPOSITORY-RULES.md`, `scripts/office/README.txt`), the engine prompt pins and the
  tests that look for the word.
- **Excluded (history, not shown):** `CHANGELOG.md`, `docs/DECISIONS.md`, `docs/decisions/**` (dated records; the
  new decision supersedes the word), `docs/AGENTS/plan/**`, `docs/THIRD-PARTY-NOTICES.md`. The guard test skips
  exactly these.
- A progress notice for downloads in the **desktop app** and the **phone app**, and for the one JS-fetched download
  (`useArtifactExport`) in every surface; done and failed states; cancel once the download really started; on the
  desktop also **열기** (safe types only) and the taskbar/Dock progress.
- The browser keeps its own download UI for `<a download>` (no change).

Out (each a later plan if wanted):
- **Download a Drive folder as a zip.** A new feature. The "size unknown" state below covers a streamed zip, so it
  plugs in without UI work.
- A downloads list/history panel; retry (the person clicks Download again).
- A notice in the **browser** for `<a download>` files the server makes first: the page cannot see when the browser's
  download starts.
- Downloads bigger than 50 MB on the phone (the bridge's limit stays).
- **Follow-up, other repo:** the website (trina.app, ax.trina.app) Korean copy says 내려받기 in places; a separate PR
  there.

## The UI

One notice per download, in the existing toast stack (bottom right on a computer, above the tab bar on a phone),
replaced in place as it moves (`Toast.group` = `download:<n>`), never a second toast for the same file. One new
optional field on `Toast`: `progress?: { done: number; total?: number }` draws a 3 px bar under the text (accent
fill; an indeterminate stripe when `total` is unknown). No new component.

| State | Text (ko) | Second line | Actions |
| --- | --- | --- | --- |
| Running, no bytes yet / size unknown | {name} 다운로드 중 | (empty) / 12.4 MB 받음; stripe bar | 취소 once the download started (desktop: after `will-download`; phone, export: at once) |
| Running, size known | {name} 다운로드 중 | 12.4 MB / 40 MB · 31% | 취소 |
| Done, desktop | 다운로드 폴더에 저장했어요 (as today) | the saved name | **열기** (safe types) · 폴더에서 보기 |
| Done, phone | no notice: the share sheet opens (as today) | | |
| Done, export in a browser | no notice: the browser's own download shows | | |
| Failed | {name} 파일을 다운로드하지 못했어요. 다시 시도해 주세요. | | |
| Phone, a second download while one runs | 다른 파일을 다운로드하고 있어요. 끝난 뒤 다시 해 주세요. | | |
| Cancelled | the notice goes, nothing else (as today) | | |

- **Sticky while running.** The running notice stays until it ends. If the person closes it (✕), later progress
  never shows it again (`toast()` with a group adds a new one when the old one is gone: the notice checks its own id
  first); the done or failed notice still shows.
- **No flash.** The running notice shows only after 700 ms; a download that ends sooner shows only the done notice.
- **Give up.** On the desktop the page shows the notice on the click, before the app has the download. If the app
  reports no start within 30 s (an error page, a server that never answered), the notice goes quietly.
- **Size.** Content-Length when the response has it, else the size hint the page passed
  (`startDownload(url, name, { size })`), shown only, never trusted: when the bytes received pass the total, the
  notice switches to the "received" line and the stripe. The % stops at 99 until the app says done. Sizes use
  `formatSize`.
- Screen readers: the stack is `aria-live="polite"`; the bar is `role="progressbar"` with `aria-valuenow` (no
  announcement every update). Updates at most every 250 ms.

New keys (the rest reuse `common.cancel`, `desktopDownload.*`):

| Key | ko | en | id | ja | es | zh |
| --- | --- | --- | --- | --- | --- | --- |
| `download.running` | {name} 다운로드 중 | Downloading {name} | Mengunduh {name} | {name} をダウンロード中 | Descargando {name} | 正在下载 {name} |
| `download.ofTotal` | {done} / {total} · {percent}% | same | same | same | same | same |
| `download.received` | {done} 받음 | {done} received | {done} diterima | {done} 受信済み | {done} recibidos | 已接收 {done} |
| `download.open` | 열기 | Open | Buka | 開く | Abrir | 打开 |
| `download.busy` | 다른 파일을 다운로드하고 있어요. 끝난 뒤 다시 해 주세요. | Another file is downloading. Try again when it is done. | File lain sedang diunduh. Coba lagi setelah selesai. | 別のファイルをダウンロード中です。終わってからもう一度お試しください。 | Se está descargando otro archivo. Inténtelo de nuevo cuando termine. | 正在下载另一个文件。完成后再试一次。 |

Korean wording rules (all ~170 texts): 내려받기 → 다운로드; 내려받는 중 → 다운로드 중; the verb 내려받다 → 다운로드하다
(내려받아(서/요) → 다운로드해(서/요), 내려받은 → 다운로드한, 내려받지 → 다운로드하지, 내려받을 → 다운로드할 …).
Examples: `common.download` 내려받기 → 다운로드; `openApp.download` 앱 내려받기 → 앱 다운로드; `rooms.downloadFile`
{name} 내려받기 → {name} 다운로드; `preview.unsupported` …내려받아서 열어 주세요 → …다운로드해서 열어 주세요;
`desktopDownload.failed` …내려받지 못했어요 → …다운로드하지 못했어요. Particles after 다운로드 need no change (no 받침).
Words with 받다 alone (올리거나 받지, 받음) mean receive and stay.

## Each surface

- **Browser:** `<a download>` unchanged; the browser's own bar shows size, %, done, open and folder. The document
  export (`useArtifactExport`) shows the running notice while the server builds it and while its body is read (with
  progress), then hands the blob to `saveBlob` and the notice goes (the browser, or the desktop app, says done).
- **Desktop (Mac, Windows, Linux alike):** `main/downloads.ts` keeps its one `will-download` handler. For a page that
  subscribed to progress (a separate ready flag, so an old page gets nothing new):
  - `bridge:download-start {id, url, name, total, direct}` at once: `url` is `item.getURLChain()[0]` (the address the
    page asked for, before redirects). A download that takes the save window sends `direct: false` and nothing more.
  - `bridge:download-progress {id, received, total}` from the item's `updated`, at most every 250 ms
    (`getTotalBytes()` 0 = unknown).
  - the existing `bridge:download {id, name, ok}` at the end, plus `open: true` when 열기 may be offered.
  - The page matches a start to the `startDownload` that asked for it by the absolute URL, first in first out for
    the same URL (two clicks on one file are two downloads). A start nobody asked for (이미지 저장 in the right-click
    menu) uses the item's own name and size.
  - `cancel(id)`: `item.cancel()` on a running direct download of that number.
  - **열기** (`open(id)`), the safe way:
    - only for an allowlist of types: pdf; docx/xlsx/pptx; hwpx; txt/csv/md (not on Linux);
      png/jpg/jpeg/gif/webp/bmp/heic; mp3/m4a/wav/aac/ogg/flac; mp4/mov/m4v/webm. Everything else gets only 폴더에서 보기
      (no format that can carry macros: docm, doc, xls, ppt, hwp, odt, ods, odp; no html/svg, nothing that runs).
    - only for the page that started it (its webContents id), before that page loaded another page; the same for
      취소 and 폴더에서 보기 (code review of #1426).
    - only when the downloaded mark was written (Mac quarantine, Windows Zone.Identifier); a failed mark means no
      열기. Linux has no mark: 열기 only for the allowlisted types, as everywhere.
    - only after a real click: the main process takes `open` only within 2 s of a real mouse press or key on the
      team page (`before-mouse-event` / `before-input-event`, which no page script can make), and only once per
      number.
    - only when the file still has the size and modified time it had when it was saved; else nothing opens.
  - Taskbar/Dock: the team page lives in a `WebContentsView` inside a `BaseWindow`, so
    `BrowserWindow.fromWebContents` finds nothing; the app window that owns the page sets `setProgressBar` (the share
    of all running direct downloads with a known size; Windows' indeterminate mode when none is known; nothing on a
    Mac then) and clears it when the last ends and when the window closes. Linux shows it only on docks with the Unity
    launcher API.
  - Windows parity: the same events; `showItemInFolder`/`openPath` work the same; Zone.Identifier is written before
    the done notice, so SmartScreen and Office's Protected View still ask on open.
- **Phone app:** no native change (no store release needed). Inside `downloadToApp` (so every way in is covered):
  the running notice with 취소 (aborts the fetch), the body read with progress (`readMobileDownload` gets
  `onProgress`), then the stripe while the file goes to the app (the chunk %, a second bar running to 100 %, would
  read as a restart; left out), then the notice goes as the share sheet opens. More than 50 MB by Content-Length:
  refused at once with `mobile.fileTooLarge` (a size hint never refuses). A second download while one runs: the
  `download.busy` notice, nothing starts.
- **Large files:** desktop streams to disk (as today). Unknown totals show bytes received and the stripe.

## Steps

1. Wording commit: the texts and docs above, `docs/decisions/20261212-ko-download-word.md`, guard test
   `tests/unit/ko-download-word.test.ts` (no 내려받 in any tracked text file but the exclusions), the engine prompt pins.
2. shared: `DesktopBridge.downloads` gets optional `onStart`, `onProgress`, `cancel`, `open`; `DesktopDownloadDone`
   gets optional `open`.
3. desktop: `common/downloads.ts` `opensSafely(name)`; `markDownloaded` says whether it marked; `main/downloads.ts`
   start/progress/cancel/open, the real-click and same-file checks, the progress bar; preload and main.ts wiring.
4. web: `Toast.progress` + bar in `ui.tsx`; `lib/downloadNotice.ts` (the running notice: 700 ms, sticky, closed
   stays closed, the size rules); `desktopDownloads.ts` (matching, 30 s give-up, 열기); `startDownload(url, name,
   { size })` with the sizes callers know; `mobile.ts`; `useArtifactExport`.
5. Six languages for the new keys; `changes/download-progress.md`; `docs/decisions/20261212-download-progress.md`.

## Decisions

- New: `docs/decisions/20261212-ko-download-word.md`: Korean says 다운로드 / 다운로드하다, never 내려받기, for every
  download (files, apps, updates, models). Supersedes the word 내려받기 in
  [20261212-ux-cuts-places.md](../../decisions/20261212-ux-cuts-places.md) (the item order stays).
- New: `docs/decisions/20261212-download-progress.md`: one replacing notice per download in the desktop and phone
  apps; the browser's own UI is enough for `<a download>`; 열기 only for safe types after a real click. Extends
  [20261117-desktop-direct-downloads.md](../../decisions/20261117-desktop-direct-downloads.md) (the page still names
  no path).

## Risks

- **Old and new mixes.** An old desktop app with a new page: no `onStart`, so the page shows nothing on the click and
  today's done notice at the end. A new app with an old page: the page never subscribes to progress, so the app sends
  only today's done message (`open` is an extra field it ignores). A phone app needs no update. The Mac App Store
  build: none of this (save window).
- **열기 from a notice:** allowlisted types, a written mark, a real click, once, the same file. Reviewed as a
  security change.
- **Toast stack:** at most 5 toasts; three downloads at once are three notices (the 4th within 10 s takes the save
  window anyway).
- No migration, no permission change, no server API change.

## Tests

- `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`.
- Unit, desktop (`tests/unit/e-desktop-downloads.test.ts`, extended): start with the first URL of a redirect chain;
  progress throttled; cancel; `open` refused without a recent real input, twice, for a type off the allowlist, when
  the mark failed, when the file changed; Linux without a mark; the Windows mark (Zone.Identifier) written before
  the done message; the progress bar cleared; a page not ready for progress gets only today's message.
- Unit, web: `desktop-downloads.test.ts` (matching FIFO and absolute URLs, an unasked download, the 30 s give-up,
  bytes past the total → stripe, closing the notice mid-download, done with and without 열기, an old app without
  `onStart`; the notice itself: 700 ms, sticky, 99 % cap, closed stays closed); the phone (`mobile` tests: progress, cancel, a second download, the 50 MB
  rule from Content-Length only); the wording guard (the HTML guides are scanned, the exclusions skipped).
- Desktop e2e on the Mac: a slow download shows the bar, 취소 removes it, done shows 열기 · 폴더에서 보기.
- Real devices: Windows QA PC (parity), the Android test phone with a 49 MB and a 51 MB file.
- Screenshots of running, done and failed (Korean, light and dark, desktop and 390 px) for the PR.

## Result

Built as planned in PR #1426, with these differences:
- The notice's own tests live in `web/test/unit/desktop-downloads.test.ts` (no separate `download-notice.test.ts`).
- The phone shows the stripe while the file goes to the app; the chunk % (nice-to-have) is left out, because a second
  bar running to 100 % reads as a restart.
- A cancel (취소, or the app's own) is told to a page that shows progress as a `cancelled` progress message, so its
  notice goes; an older page hears nothing, as before.
- `shared/src/step-labels.ts` is part of the Chrome extension's zip, so its new Korean word bumps the extension to
  0.16.23 (`bun run chrome:bump patch`, docs/RELEASE-CI.md "Chrome extension releases").
- Desktop e2e: `desktop/e2e/downloads.spec.ts` (start with the asked address, progress in order, done with `open`,
  열기 refused from a script and after the first real click, 취소 of an unknown-size download leaves no file).
