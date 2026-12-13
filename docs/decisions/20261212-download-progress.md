# A download shows how far it is in one notice; 열기 only for safe types after a real click

- Date: 2026-12-12
- Status: accepted
- Supersedes: none (extends [20261117-desktop-direct-downloads.md](20261117-desktop-direct-downloads.md): the page
  still names no path)
- Branch: feat/download-progress (the owner: nothing showed how far a download was; plan reviewed, grade B, revised)

- **Ask:** a file downloading from the app showed nothing until it was done.
- **Rule: one notice per download, replaced in place** (`web/src/lib/downloadNotice.ts`, `Toast.progress`):
  "{name} 다운로드 중", the size received of the total and the % ("12.4 MB / 40 MB · 31%"), a thin bar; a moving stripe
  while no byte came or the size is not known ("12.4 MB 받음"). The size is the answer's Content-Length, else the size
  the page knows, shown only: once more bytes came than it says, the stripe. The % stops at 99 until done. It shows only
  after 700 ms (a quick download shows only its done notice), stays until the end (sticky), and once the person closes
  it, later progress never brings it back; the done or failed notice still shows. 취소 only once there is a running
  download to stop. No preparing state, no retry, no downloads list.
- **Desktop app** (`desktop/src/main/downloads.ts`, a page that listens through `downloads.onStart`): the app tells
  each start (with the first address of its redirect chain), progress at most every 250 ms, a quiet cancel, and the
  end. The page shows the notice on the click (`startDownload` → `expectDesktopDownload`), matched to the start by the
  absolute address, first in first out; a start nobody asked for (이미지 저장) uses the app's name and size; a download
  the app does not start within 30 s, or one that takes the save window, loses its notice quietly. The running
  downloads also show on the Windows taskbar and the Mac Dock (the window that owns the team page's view; Linux only on
  docks with the Unity launcher API); cleared at the end and when the window closes.
- **열기 on the done notice**, beside 폴더에서 보기, only when all hold:
  - the type is on an allowlist (`opensSafely`, never the block list `runsCode`): pdf; docx, xlsx, pptx, hwpx; txt,
    csv, md; raster pictures; sound; video. Formats that can carry macros are left out: docm/xlsm/pptm, the older binary
    doc, xls, ppt and hwp, and the OpenDocument odt, ods, odp (Basic macros); docx/xlsx/pptx/hwpx are XML packages
    without them.
  - the downloaded mark was written (Mac quarantine, Windows Zone.Identifier). Linux has none, so the type alone, and
    there not plain text (txt, csv, md): xdg-open guesses the app from the content.
  - the main process saw a real mouse press or key on the team page within 2 s (`before-mouse-event` /
    `before-input-event`, which no page script makes). Any keyDown on the team page refreshes those 2 s, typing in a
    field too; the window is short, and a press on the notice itself is the usual one.
  - the page asking is the page that started the download (its webContents id), and it has not loaded another page
    since (a reload, a team switch): its numbers count up from 1 per window, so another team's page would otherwise
    reach them. The same holds for 취소 and 폴더에서 보기.
  - it was not opened from the notice before, and the file still has the size and modified time it had when saved.
- **Phone app** (`web/src/lib/mobile.ts` `downloadToApp`, every way in): the same notice while it fetches, with 취소;
  the stripe while the file goes to the app; gone when the share sheet opens. One at a time: a second one says "다른
  파일을 다운로드하고 있어요. 끝난 뒤 다시 해 주세요." and does not start. Over 50 MB by Content-Length is refused before
  any byte; the page's size never refuses. No change in the phone app itself.
- **Browser:** `<a download>` is the browser's own (its bar shows size, %, done, open, folder). The one download the
  page fetches itself, a document export (`pages/ArtifactView.tsx`), shows the notice there too.
- **Toasts:** a grouped toast (a running download) never folds into another, and the five-on-screen limit drops the
  oldest other notice first, so a running notice never leaves the list unless the person closes it.
- **Left out:** a Drive folder as a zip (a later feature; the stripe state covers a streamed zip), the chunk % on the
  phone (a second bar to 100 % reads as a restart), the Mac App Store build (no downloads bridge: the save window).
- **Tests:** tests/unit/e-desktop-downloads.test.ts, web/test/unit/desktop-downloads.test.ts, web/test/unit/mobile.test.ts,
  desktop/e2e/downloads.spec.ts.
- **Version impact:** minor (a visible notice and new optional bridge calls; old apps and old pages work as before).
