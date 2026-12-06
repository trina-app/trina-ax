# The AI knows whether this server has a Preview button; the run units' helper is placed by a tested script

- Date (UTC): 2026-12-06 20:51
- Branch: `fix/preview-availability-in-prompt`
- Status: done
- Where: `server/src/devenv/tool.ts` (box_shell's text and result), `scripts/dev-env/srt/` (install-srt.sh,
  put-unit-helper.sh), `scripts/image/build-ami.sh`, `scripts/build-bundle.ts`. Why: QA on qa.trina.app 2026-12-07 (see
  docs/REPOSITORY-RULES.md)
- Version impact: patch. Two fixes: the AI no longer promises a Preview button on a server without preview, and the
  team image's stage carries every file install-srt.sh needs.

## Goal

1. In a shared project chat on qa.trina.app (no `MYCEL_DEV_PREVIEW_ORIGIN`), the AI started a dev server and said a
   Preview button would be attached; none came. The tool text already said "no preview link on this server", but the
   `port` field's description (one schema for every server) said "the person gets a Preview button for it", and the
   result of a started dev server said nothing about it.
2. install-srt.sh's copy of the run units' helper (#1182) was not exercised on qa (the file was QA's manual copy).

## Scope

In:
- box_shell: the `port` field promises nothing; with no preview, the tool text (own, shared, Mac) and the dev
  server's result say there is no button and what to do instead (check the page yourself with curl or a headless
  screenshot and say what it shows, or how to run it on their own computer); "Preview is for a web app" only where
  there is one. Every Preview-button line of the tool is covered by a test, with preview on and off.
- `put-unit-helper.sh`: the copy as a script of its own (placed, updated by rename, same, missing), run for real by a
  unit test; install-srt.sh calls it before the image-mode exit.
- `build-ami.sh` SRT_FILES lacked stdio-bridge.mjs (#1157): an image build's install-srt.sh --image-mode stops at
  its file check. Fixed, with a test that every file install-srt.sh needs is in the server kit and the image stage.

Out: a preview on qa (the origin is a server setting).

## Decisions

none

## Risks

None known: text and install-file changes only.

## Tests

dev-env-preview (preview on and off, the shared project chat's text, the port field), dev-env-srt (put-unit-helper.sh
run for real; the install files in the kit and the image), the engine prompt pins, the tests/unit shards of the touched
areas, the web unit suite, `bun run check:prepush`.

## Result

See the PR.
