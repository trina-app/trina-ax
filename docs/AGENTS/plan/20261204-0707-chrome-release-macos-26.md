# Chrome extension release: the Mac jobs on macos-26

- Date (UTC): 2026-12-04 07:07
- Branch: `fix/chrome-release-macos-26`
- Status: done
- Where: `.github/workflows/chrome-extension.yml`, docs/RELEASE-CI.md section 16. Why: the Mac job of chrome-v0.12.5 cannot sign on macos-15 (see docs/REPOSITORY-RULES.md)
- Version impact: none (CI only: the extension zip and programs are unchanged, so no new extension version)

## Goal

Run 47284179440 (chrome-v0.12.5) failed twice in `local-program` on the hosted `macos-15` image (macos-15-arm64
20261130): `build.ts` re-signs the Bun-compiled helper ad hoc (`codesign --force --sign -`) and macOS 15's codesign
answers "invalid or unsupported format for signature". The same tag, the same Bun 1.3.12, builds and signs (ad hoc and
Developer ID, notarized) on macOS 26, which is how 0.12.5's Mac files were made by hand. `sign-mac` re-signs the same
helpers, so it moves too.

## Scope

In: `local-program` and `sign-mac` run on `macos-26`, `local-program` with Bun 1.4.4; `local-linux` per processor on its own runner; RELEASE-CI.md 16 names them.
Out: the build script itself (it works on macOS 26); the flaky chrome-ext-connect test (its own issue).

## Steps

1. `runs-on: macos-26` in both jobs, with the reason in a comment.
2. RELEASE-CI.md 16 table and the older paragraph.
3. `tests/unit/workflow-macos-runners.test.ts` already allows `macos-26`.

## Decisions

none

## Risks

macos-26 is a different hosted pool: if it has no capacity the Mac jobs wait; the release then follows the manual path
(docs/RELEASE-CI.md 16). No app code.

## Tests

`bun test tests/unit/workflow-*.test.ts`, `bun run check:prepush`. The next chrome-v tag is the real check.

## Result

Both jobs on macos-26. The next chrome-v tag shows it.

## Update (08:0x UTC): the cause is Bun 1.3.12, not macOS 15

Building 0.12.5 by hand showed that a program compiled with Bun 1.3.12 cannot be signed on macOS 26 either ("invalid
or unsupported format for signature"); Bun 1.4.4's output signs, notarizes and runs (the first hand build used it by
chance, from PATH). So `local-program` sets up Bun 1.4.4 instead of `env.BUN_VERSION`; macos-26 stays (where it was
proven). `local-linux` built the aarch64 rpm on an x86_64 runner, and rpmbuild refuses a `BuildArch` of another processor ("No
compatible architectures found for build"; 0.12.5's packages were made per processor in matching containers). It is now
a matrix: x64 on ubuntu-24.04, arm64 on ubuntu-24.04-arm, each packaging, installing, running and removing its own
.deb; github-release takes both artifacts. `tests/unit/workflow-linux-package-arch.test.ts` fails when a job packages a
processor its runner is not.
