# Voice input transcribed on the computer in the Windows desktop app

- Date (UTC): 2026-12-03 07:52
- Branch: `feat/on-device-dictation-windows`
- Status: done
- Where: `desktop/` (main process), `web/src/lib` + i18n (words), `scripts/system/packages.json`. Why: the desktop app
  owns the computer's programs and the bridge; the page path stays one (docs/REPOSITORY-RULES.md)
- Version impact: minor (a new on-device voice path in the Windows app and new page words; no server change)

## Goal

On a team whose voice input goes outside (`voiceInputOutside`, OpenRouter), a confidential chat (and Safe operations 1A)
refuses the mic unless the computer transcribes. The Mac app does that with Apple's SpeechTranscriber
(docs/decisions/20261119-mac-dictation.md); the Windows app has nothing, so a Windows person cannot dictate in
confidential chats at all. Owner rule: full parity with the Mac, same flow, same clicks, no terminal. After this the
Windows app offers the same `dictation` bridge: first tap fetches the speech model once with a progress line, then the
words appear in the box while the person talks, everywhere the mic shows, confidential chats included. Nothing leaves
the computer, nothing is kept.

## What exists (checked)

- The Mac path is Apple's recognizer, not whisper. The page side (`web/src/lib/macDictation.ts`, `useVoiceInput.ts`)
  only talks to the bridge (`check` / `install(progress)` / `start` / `push` / `stop` / `cancel` / `onEvent`), so a
  Windows bridge with the same answers needs no page logic change.
- The desktop side (`desktop/src/main/dictation.ts`, `DictationHost`) spawns a helper per check/install/recording and
  speaks JSON lines on stdout, 16 kHz s16le PCM on stdin (`probe`, `install` with `progress`/`installed`, `listen` with
  `ready`/`text{final}`/`done`/`error`).
- The server's whisper path builds whisper.cpp **v1.9.5** from source (`scripts/linux/downloads.ts`), model files and
  sha256 in `server/src/jobs/transcribe.ts`, and filters whisper's non-speech lines in `server/src/jobs/no-speech.ts`.
- whisper.cpp publishes Windows CPU builds per build tag: `b5454` is exactly tag v1.9.5 (commit d1be6fde), asset
  `whisper-bin-x64.zip` (8 928 640 bytes, sha256 `6ba69e34…6ccb`, GitHub's asset digest). `whisper-cli.exe` reads WAV
  from stdin (`-f -`) and prints segments to stdout when `-of` names a file and no `--output-*` is set (no file is
  written; `-of -` would write to `CON` on Windows, not our pipe).
- Electron's `runAsNode` fuse is off, so the helper cannot be a Node script run by the app's exe.

## Measured on the Windows QA PC (i5-1135G7, 4 cores / 8 threads, 8 GB; whisper-cli, CPU, 4 threads, greedy)

9.4 s of Korean and 9 s of English (macOS `say`, 16 kHz):

| model | file | full 30 s window | audio window cut to the clip (`-ac 512`) |
|---|---|---|---|
| base q8_0 | 82 MB | 1.3 s | 0.5-0.8 s |
| small q5_1 | 190 MB | 4.8-5.3 s | 2.2 s |
| **small q8_0** | **264 MB** | 4.5-4.7 s | **2.2-2.5 s** (2.1 s with 8 threads) |
| large-v3-turbo q5_0 | 574 MB | 30-36 s | not usable on this laptop |

All but turbo wrote both sentences right on TTS. The Mac decision's real-speech bench: small 10.8 % CER (ko) / 8.3 %
WER (en), turbo 6.7 / 5.0, Apple 6.1 / 3.7. Turbo is 15x too slow for an office laptop's CPU, base is clearly worse in
Korean. **Choice: `ggml-small-q8_0.bin` (264 464 607 bytes, multilingual: ko, en, ja, zh, es, id and the rest of
whisper's languages, one file for all).** Pinned by Hugging Face commit `5359861c` and LFS sha256 `49c8fb02…779f`.

## Design (after the review of 2026-12-03: a worker built from source, not the prebuilt zip)

1. **A worker built from the server's whisper.cpp source.** `desktop/native/whisper/main.cpp` (~200 lines) links
   whisper.cpp v1.9.5 statically (the tarball and sha256 the server already pins in `scripts/linux/downloads.ts`),
   CPU only, `GGML_BACKEND_DL=OFF`, AVX2/FMA/F16C, MinGW-w64 `-static`: one `mycel-whisper.exe`, no DLLs, no VC++
   runtime, nothing loaded from the current folder. It keeps the model loaded for a recording and takes requests on
   stdin ("<samples> <guess>" + s16le PCM) and answers one JSON line each (text, first-word probability, time). It opens
   the model by its wide path (a user folder outside the ANSI code page). `probe` says whether the CPU has AVX2 (older
   ones get "unavailable"). `build.sh win` cross-builds it on a Mac/Linux or with MinGW gcc in Git Bash on Windows;
   without a toolchain the app ships without it (a warning, the server as today), like `native/dictation/build.sh`.
2. **The same protocol, in the app.** `desktop/src/main/whisper-dictation.ts` is a helper-process stand-in that
   answers `probe` / `install` / `listen` with the Swift helper's lines. `DictationHost` gets a `spawn` dep and its four
   time limits as deps; main.ts passes the whisper ones on Windows. IPC, preload and page logic stay one path.
3. **Scope: only where the team server may not hear the sound.** The bridge gets `scope: 'blocked'` on Windows: the
   page uses the computer only in a confidential chat / Safe operations 1A on a team whose voice goes outside; the team
   server everywhere else, as before (its OpenRouter model is more accurate than small, and nobody downloads 264 MB who
   never needs it). The Mac keeps `all`.
4. **probe:** the worker runs and the CPU can (once per app run), the language is one of whisper's, the model has the
   pinned size and its sha256 matched once in this run (a bad file is removed). Longer limits for this path (60 s) for
   the first sha256 read on a slow disk.
5. **install:** the pinned Hugging Face URL through Electron's `net.fetch` (system proxy) into `<file>.part`, sha256 and
   size checked, renamed. Progress every whole percent. No total time limit: a download that sends nothing for 120 s
   stops, and the next tap resumes with `Range` (the part is hashed again first; a server that ignores Range starts
   over). Free disk checked first (the rest + 64 MB). One model for every language: after it, every language is ready.
6. **Model dir:** `%LOCALAPPDATA%\<app data dir>\models\whisper` (per user, not roaming), under
   `MYCEL_DESKTOP_USER_DATA` when set.
7. **listen:** the worker loads the model, then `ready`. Sound stays in memory. A 100 ms level meter cuts utterances
   (0.7 s pause after speech, or the quietest point once past 15 s). A guess (`final: false`) about every 1.2 s while
   the worker is idle, the final words at each cut, the last utterance after Stop, then `done`. Silent utterances never
   reach the worker; whisper's sound tags, learned subtitle lines and letter loops are dropped by the server's own rules
   (`no-speech.ts` moves to `shared/`, the server re-exports it) with the worker's first-word probability. When finals
   take longer than 0.8x their sound, guesses stop for that recording (a slow CPU keeps up after Stop). A worker that
   fails is started again once and redoes the sound; a second failure ends the recording with an error (the page keeps
   the words, as on the Mac). After Stop the limit is 120 s.
8. **Process lifetime:** one worker per recording, ended with stdin at Stop and killed by its own handle on
   cancel / a new recording / app quit. Its environment is only SystemRoot, windir and PATH (no app secrets, no proxy).
   `windowsHide`.
9. **Shipping:** `dist:win` runs `native/whisper/build.sh win`; `win.extraFiles` copies `mycel-whisper.exe` beside the
   app's program; electron-builder signs it with the app (one more eSigner signature per Windows release).
   `scripts/release/windows-inputs.ts` fingerprints the worker's files and the whisper source pin (only that entry of
   downloads.ts), and `DICTATION_BRIDGE_VERSION` now counts for Windows. **Release owner:** the windows-2025 runner
   needs MinGW-w64 gcc and CMake on PATH for `dist:win` (the image lists both; if not, the installer ships without
   on-device voice input and the log has a warning).
   packages.json: no new entry. The only downloaded program is the whisper.cpp source, already pinned in
   `scripts/linux/downloads.ts` (shared with the server); the model is data pinned in code like the server's models.
10. **Words:** "this computer" notes (`voice.pcPreparing`, `voice.pcGettingReady` with the 264 MB size,
    `voice.pcStopped`) in all six languages. Chinese gets a Mandarin prompt (simplified characters). A microphone
    Windows blocks (Windows' words, Open Settings) is left to PR #1013, which does exactly that.

## Scope

In: Windows x64 desktop app; the worker; no-speech move to shared; words; unit tests; a real run on the QA PC.
Out: GPU (CUDA/Vulkan builds are 300-700 MB; later), Windows on Arm (the app is x64 only), the Linux app (whisper.cpp
publishes `whisper-bin-ubuntu-*` builds needing glibc 2.34; same code would work, but the .deb/AppImage packaging and a
real Linux desktop test are a follow-up), a setting to choose computer or server, a second "better" model.

## Decisions

New: `docs/decisions/20261203-on-device-dictation-windows.md`. Changes the "Left out: Windows" line of
docs/decisions/20261119-mac-dictation.md (stays accepted for the Mac).

## Risks

- CPU: a pass takes ~2 s on a 4-core laptop; guesses are throttled and dropped while a final runs.
- Supply chain: our own build of the pinned source (no third-party binary), one static exe signed with the app; the
  model by sha256. No plugin DLLs, so nothing is loaded from the model folder or the current folder.
- Hallucination on silence or noise: the server's filters; silent audio never runs whisper.
- Privacy: audio in memory and over a pipe only; no temp files; whisper-cli writes no output file; no network but the
  one model download.
- No migration, no server change, no new permission prompt (the page records as before).

## Review (2026-12-03, one independent reviewer) and what changed

- Build our own static worker instead of the prebuilt zip (unsigned DLLs blocked by Smart App Control, plugin DLLs
  loaded from the current folder, model reloaded per pass, VC++ runtime): done (Design 1).
- Slow lines: no 10-minute cap, a 120 s stall limit, resume with Range, a disk check: done (5).
- Slow CPUs and Stop: guesses stop when finals lag, 120 s after Stop: done (7).
- Normal chats: the computer only where the server may not hear (scope 'blocked'): done (3).
- One failed pass turned it off: one restart and retry: done (7).
- Words: "this computer" in six languages with the size: done (10). Windows' blocked-mic words and Open Settings:
  PR #1013 (taken out of this PR so the two do not collide).
- zh traditional characters: a Mandarin prompt: done. First sha256 read vs the 10 s probe limit: 60 s limits: done.
- Kill by handle, not taskkill: done. Release fingerprint: worker files and only the whisper pin: done.
- Left: a model mirror on our feed (Hugging Face blocked networks), uninstall leaving 264 MB, a proxy that asks for a
  login (net.fetch fails, the tap tries again).

## Tests

`tests/unit/e-desktop-dictation.test.ts` (spawn dep), new `tests/unit/e-desktop-whisper-dictation.test.ts` (probe,
install with progress, a bad hash, resume, a server without Range; listen with a fake worker: guesses, finals, done,
silence never sent, a worker that fails once or always, a slow computer, cancel ends the worker, no file written), `tests/unit/system-packages.test.ts` (the new platform and artifact),
`web/test/unit/macDictation.test.ts` / i18n for the new words; `bun run typecheck`, `bun run check:i18n`,
`bun run check:docs`, `bun run check:prepush`. Real run on the Windows QA PC: the cross-built worker with the pinned model, generated
Korean and English WAV fed through the same protocol, and the folder checked for files afterwards.

## Follow-up (coordinator, 2026-12-03, same PR)

1. The release job and the PR's Windows job install CMake 4.5.1 and llvm-mingw 20261202 (exact versions, sha256 per
   zip) with `scripts/ci/windows-toolchain.ps1`; `build.sh win` fails without them (no silent ship).
2. `SIGNINGS_PER_RELEASE` 4 → 6 (five signed files + a retry); the guard is not loosened.
3. The model is mirrored on the update feed (`models/whisper/ggml-small-q8_0-49c8fb02.bin`, Worker rule added) and
   fetched from there first, Hugging Face second, the same sha256 for both.
4. The uninstaller removes the model folder (not on an update), with a unit test.
5. packages.json: unchanged (its rule covers the server, dev and office-Mac install paths, not CI build tools or app
   data); `tests/unit/system-packages.test.ts` passes.

## Result

Built as in Design (after the review): the static worker `desktop/native/whisper` (cross-built here with llvm-mingw;
only Windows system DLLs imported), `desktop/src/main/whisper-dictation.ts`, `DictationHost`'s spawn and limits, the
bridge `scope`, the page's "this computer" notes, `no-speech.ts` in `shared/`, the
release fingerprint. Decision: [20261203-on-device-dictation-windows.md](../../decisions/20261203-on-device-dictation-windows.md).
Real run on the Windows QA PC (numbers in the decision): Korean and English word for word, 1.2-1.4 s per 9 s
utterance, every word final 0.5-1.4 s after Stop, silence sent nothing, the model opened from a Korean-named folder,
no file written. Differs from the first plan: our own worker instead of the prebuilt zip, the computer only where the
server may not hear, no packages.json entry (the source pin already exists in scripts/linux/downloads.ts).
