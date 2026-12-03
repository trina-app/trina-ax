# Voice input transcribed on the computer in the Windows desktop app

- Date (UTC): 2026-12-03 07:52
- Branch: `feat/on-device-dictation-windows`
- Status: in progress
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

## Design

1. **The same protocol, in the app.** `desktop/src/main/whisper-dictation.ts`: a helper process stand-in
   (`WhisperHelper`, stdin/stdout streams, `kill`, `exitCode`, `close`/`error` events) that answers `probe`, `install`
   and `listen` with the Swift helper's lines. `DictationHost` gets one new dep, `spawn` (default `child_process.spawn`),
   and on Windows main.ts passes the whisper one. Everything above it (IPC, preload, bridge, page) is unchanged.
2. **probe:** available when `whisper-cli.exe` is beside the app (`<app>/whisper/`); supported for whisper's languages
   (the app's six included); installed when the model file has the pinned size and its sha256 matched once in this app
   run (checked in the background at the first probe; a bad file is removed).
3. **install:** one pinned URL (`huggingface.co/ggerganov/whisper.cpp/resolve/<commit>/ggml-small-q8_0.bin`) through
   Electron's `net.fetch` (system proxy), to `<model dir>/ggml-small-q8_0.bin.part`, sha256 and size checked while it
   streams, then renamed. Progress lines every whole percent. One download at a time; a second language joins it. No
   other network use: probe and listen never fetch.
4. **Model dir:** `%LOCALAPPDATA%\<desktop data dir>\models\whisper` (per user, not Roaming, not the install folder);
   under `MYCEL_DESKTOP_USER_DATA` when that is set (tests and QA).
5. **listen:** `ready` once the model is verified. PCM is kept in memory only. A 100 ms level meter cuts the speech into
   utterances: a cut after 0.7 s quiet following speech, or at the quietest point once an utterance passes 15 s.
   While an utterance runs, a guess (`final: false`) at most every ~1.5 s when whisper is idle; at a cut, the final
   text (`final: true`). After stdin ends: the last utterance's final text, then `done`. One whisper-cli at a time,
   finals before guesses. whisper-cli per pass: `-m <file> -l <lang> -f - -of <unused> -nt -np -bs 1 -sns -t <n>
   -ac <utterance length>` with `cwd` = model dir (ASCII file name: a user name outside the ANSI code page never reaches
   whisper's narrow `argv`). Audio goes over the pipe as an in-memory WAV, never to disk.
6. **Non-speech:** silent utterances go to no model (`soundOf`/`silent`), whisper's sound tags and learned subtitle
   lines on weak sound and letter loops are dropped, with the server's own rules: `server/src/jobs/no-speech.ts` moves
   to `shared/src/speech/no-speech.ts` (the server file re-exports it; no behaviour change).
7. **Process lifetime:** each whisper-cli is a child of this recording; cancel/stop-all/app quit kill it by its own PID
   (`taskkill /T /F /PID` on Windows), never by name. A whisper-cli that fails a final ends the recording with an
   error; the page keeps the words so far and uses the team server for the rest of the page's life (as on the Mac).
8. **Shipping:** `scripts/system/packages.json` gets artifact `whisper-cpp` (version 1.9.5 build b5454), platform
   `windows-amd64` (new platform name; the Linux copy drops it, so no root update). A build step
   `desktop/scripts/fetch-whisper.ts win` downloads it, checks sha256 and size, and extracts only `whisper-cli.exe`,
   `whisper.dll`, `ggml.dll`, `ggml-base.dll`, `ggml-cpu-*.dll` into `desktop/native-build/whisper/windows-x64/`;
   `dist:win` runs it and `win.extraFiles` copies it to `<app>/whisper/`. electron-builder signs the `.exe` with the
   app (one more signature per Windows release); the DLLs stay as published (like Electron's own `ffmpeg.dll`).
   `scripts/release/windows-inputs.ts` lists the new inputs, so a whisper change ships a Windows release.
   **Release owner:** this adds one signed exe per Windows release (eSigner quota) and a download in `build-windows`.
9. **Words:** the page says "this Mac" today. New keys `voice.pcPreparing`, `voice.pcGettingReady`, `voice.pcStopped`
   ("this computer") in all six languages, picked when the desktop app is not a Mac.

## Scope

In: Windows x64 desktop app; packages.json entry; no-speech move to shared; words; unit tests; a real run on the QA PC.
Out: GPU (CUDA/Vulkan builds are 300-700 MB; later), Windows on Arm (the app is x64 only), the Linux app (whisper.cpp
publishes `whisper-bin-ubuntu-*` builds needing glibc 2.34; same code would work, but the .deb/AppImage packaging and a
real Linux desktop test are a follow-up), a setting to choose computer or server, a second "better" model.

## Decisions

New: `docs/decisions/20261203-on-device-dictation-windows.md`. Changes the "Left out: Windows" line of
docs/decisions/20261119-mac-dictation.md (stays accepted for the Mac).

## Risks

- CPU: a pass takes ~2 s on a 4-core laptop; guesses are throttled and dropped while a final runs.
- Supply chain: a third-party exe and DLLs from GitHub, pinned by sha256 at build time and signed by us; the model by
  sha256. A DLL planted beside the exe needs write access to the install folder (per-user install: the user's own).
- Hallucination on silence or noise: the server's filters; silent audio never runs whisper.
- Privacy: audio in memory and over a pipe only; no temp files; whisper-cli writes no output file; no network but the
  one model download.
- No migration, no server change, no new permission prompt (the page records as before).

## Tests

`tests/unit/e-desktop-dictation.test.ts` (spawn dep), new `tests/unit/e-desktop-whisper-dictation.test.ts` (probe,
install with progress and a bad hash, listen with a fake whisper-cli: guesses, finals, done, cancel kills, silence
skipped, no file left), `tests/unit/system-packages.test.ts` (the new platform and artifact),
`web/test/unit/macDictation.test.ts` / i18n for the new words; `bun run typecheck`, `bun run check:i18n`,
`bun run check:docs`, `bun run check:prepush`. Real run on the Windows QA PC: the built helper with the pinned whisper
build and model, generated Korean and English WAV fed through the protocol.

## Result

(at the end)
