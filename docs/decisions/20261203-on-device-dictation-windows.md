# The Windows app transcribes voice input on the computer where the team server may not hear it

- Date: 2026-12-03
- Status: accepted
- Supersedes: none (adds Windows to [20261119-mac-dictation.md](20261119-mac-dictation.md), whose "Left out: Windows"
  this replaces; the Mac's rule stays as it is)
- Branch: feat/on-device-dictation-windows (owner rule: full parity between Windows and Mac; Windows parity plan G8)

Plan: [docs/AGENTS/plan/20261203-0752-on-device-dictation-windows.md](../AGENTS/plan/20261203-0752-on-device-dictation-windows.md).

- **Ask:** on a team whose voice input goes outside (OpenRouter), a confidential chat (and Safe operations 1A) refused
  the mic unless the Mac transcribed it, so a Windows person could not dictate there at all. Same flow and clicks as on
  the Mac, no terminal.
- **Rule:** the Windows app offers the same `dictation` bridge as the Mac app, through whisper.cpp on the CPU:
  `desktop/native/whisper` (our own ~200-line worker linked statically with whisper.cpp v1.9.5, the source tarball and
  sha256 the server already pins in `scripts/linux/downloads.ts`; one `mycel-whisper.exe` beside the app, signed with
  it, no DLLs, no plugins, AVX2/FMA/F16C) and `desktop/src/main/whisper-dictation.ts`, which answers the Swift
  helper's `probe` / `install` / `listen` lines in the app's process, so `DictationHost`, the IPC, the preload and the
  page stay one path. The bridge says `scope: 'blocked'`: the page uses the computer **only where the team server may
  not hear the sound** (a confidential chat, Safe operations 1A on an outside-voice team) and the team server
  everywhere else, as before. The Mac keeps `all`.
- **Model:** `ggml-small-q8_0.bin` (264 MB, multilingual: one file for every app language, Indonesian included),
  pinned by its sha256, fetched from our update feed first
  (`https://updates.trina.app/models/whisper/ggml-small-q8_0-49c8fb02.bin`, served by `scripts/release/worker.js`,
  immutable) and from Hugging Face at commit `5359861c` when the feed is down or sends other bytes (the same sha256
  check on both), on the first tap in such a chat with the same
  "setting up … %" note as the Mac (which says "this computer" and the size). Kept per user in
  `%LOCALAPPDATA%\<app data dir>\models\whisper` (not roaming), its sha256 checked once per app run. A stalled
  download (120 s without data) stops and the next tap resumes it (Range, from either source); the disk is checked
  first. The uninstaller removes that folder (not on an update; `desktop/build-resources/installer.nsh`).
- **Recording:** the sound stays in memory; a level meter cuts utterances (0.7 s pause, or by 15 s); the worker keeps
  the model loaded for the recording and answers each utterance: a guess about every 1.2 s while the person talks, the
  final words at each pause, the rest after Stop. Silent utterances never reach the model; whisper's sound tags,
  learned subtitle lines and letter loops are dropped by the server's own rules (`no-speech.ts` moved to `shared/`).
  A computer whose finals lag (slower than 0.8x the sound) stops guessing for that recording. A worker that fails is
  started once more for the same sound; a second failure ends the recording (the words so far stay, the team server
  takes the next ones, as on the Mac). Chinese gets a Mandarin prompt (simplified characters).
- **Privacy:** nothing leaves the computer and nothing is kept: no temp file, no output file, the worker opens no
  network and gets none of the app's environment; the only network use is the one model download. The worker is
  killed by its own handle on cancel, a new recording and quit.
- **Words:** `voice.pcPreparing` / `voice.pcGettingReady` (with the download size) / `voice.pcStopped` in six
  languages; a microphone Windows blocks is said in Windows' words (`voice.deniedWindows`, Settings › Privacy &
  security › Microphone) with Open Settings (`ms-settings:privacy-microphone`), as the Mac's is.
- **Why not** the prebuilt `whisper-bin-x64.zip`: its unsigned CPU-variant DLLs fall to Smart App Control, ggml loads
  backend DLLs from the current folder, it needs the VC++ runtime, and `whisper-cli` reloads the model on every pass
  (`-of -` even writes to `CON` on Windows). Not `whisper-server`: an open localhost port. Not large-v3-turbo: 30-36 s
  for 9 s of speech on a 4-core i5-1135G7. Not the computer in normal chats: small (10.8 % CER ko / 8.3 % WER en on the
  Mac decision's real-speech bench) is less accurate than the server's OpenRouter turbo (6.7 / 5.0) and would cost
  every Windows user 264 MB.
- **packages.json:** no new entry. That list is what the server image, the Linux installer, the dev environment and
  the office Mac install (its platforms are Linux and macOS). The worker is built from the whisper.cpp source already
  pinned in `scripts/linux/downloads.ts` (one pin for the server and the app), the CI toolchain is pinned in its script
  like the release job's CodeSignTool, and the model is data pinned in code, like the server's models in
  `server/src/jobs/transcribe.ts`.
- **Measured** (2026-12-03, the Windows QA PC: i5-1135G7, 4 cores, 8 GB; the worker cross-built with MinGW-w64 GCC
  and with llvm-mingw, 4 threads, 3.4 MB, only Windows system DLLs imported; macOS `say` speech): 9.4 s of Korean in
  1.34-1.44 s, 8.7 s of English in 1.2-1.4 s, both word for word. Through the app's code (this Mac, the PC's worker
  over ssh, fed in real time, two runs): guesses every 1.2-1.6 s while talking, every word final 0.5-0.9 s (ko) and
  1.4-1.8 s (en) after Stop; 3 s of silence sent nothing. The model (downloaded by the app's install code from the
  pinned URL: 264 MB in 13 s, sha256 matched) opened from a folder named in Korean. No file was written next to the
  worker or the model, and no worker process was left. The pinned toolchain (scripts/ci/windows-toolchain.ps1) installed
  on the PC in about 2 minutes and built the worker natively there in 38 s (3.2 MB); that exe wrote both sentences word
  for word too.
- **Left out:** GPU builds; Windows on Arm (the app is x64 only); processors without AVX2 (the team server, or the
  refusal in a confidential chat, as on an Intel Mac); the Linux app (the same worker builds there; packaging and a
  real test are a follow-up).
- **Release:** `dist:win` runs `native/whisper/build.sh win`, which **fails** without its toolchain: a Windows app never
  ships without this by accident. `scripts/ci/windows-toolchain.ps1` installs CMake 4.5.1 and llvm-mingw 20261202
  (each zip's sha256 checked) in release.yml build-windows and desktop.yml windows-install. electron-builder signs every
  .exe beside the app, so a Windows build signs five files (the app, mycel-term, mycel-whisper, the uninstaller, the
  installer; mycel-term was not counted before): `SIGNINGS_PER_RELEASE` is 6 with one retry. On the tier-1 plan (20 a
  month) that is three signed Windows releases per 30 days, not the weekly four or five: the guard skips the rest
  until the owner raises the plan and `WINDOWS_SIGNING_MONTHLY_LIMIT`. `scripts/release/windows-inputs.ts` counts the
  worker's files, the toolchain script, the whisper.cpp pin and `DICTATION_BRIDGE_VERSION`. The feed Worker must be
  redeployed (`bun scripts/release/hosting.ts setup`) before the feed serves `models/whisper/`; until then the app
  gets a 404 there and takes Hugging Face.
- **Tests:** `tests/unit/e-desktop-whisper-dictation.test.ts` (with `tests/fixtures/dictation/fake-whisper.ts`),
  `tests/unit/e-desktop-dictation.test.ts`, `tests/unit/windows-cadence.test.ts`, `web/test/unit/macDictation.test.ts`.
- **Version impact:** minor (voice input on the computer in the Windows app, new words; no server change).
