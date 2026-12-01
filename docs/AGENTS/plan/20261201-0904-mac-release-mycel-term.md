# The signed Mac app build takes mycel-term as a universal file

- Date (UTC): 2026-12-01 09:04
- Branch: `fix/mac-release-mycel-term`
- Status: done
- Where: `desktop/electron-builder.devid.config.ts`. Why: the release's Mac app job (`dist:mac:release`) stops on the
  terminal helper, so the next release would ship no signed Mac app (see docs/REPOSITORY-RULES.md).
- Version impact: patch, a build fix with no change for the user.

## Goal

#847 put the terminal helper `mycel-term` (one universal file, `desktop/native/term/build.sh mac`) into
`Contents/MacOS` and added it to `x64ArchFiles` in `electron-builder.config.ts`. The Developer ID build
(`electron-builder.devid.config.ts`) writes its own `x64ArchFiles` and does not name `mycel-term`. The file is the same
in the x64 and the arm64 app, so `@electron/universal` stops with "Detected file Contents/MacOS/mycel-term that's the
same in both x64 and arm64 builds and not covered by the x64ArchFiles rule". PR CI builds only the unsigned dmg (base
config), so it did not see this.

## Scope

In: add `mycel-term` to the devid `x64ArchFiles`; a unit test: every helper that the base config puts in
`Contents/MacOS` matches the devid `x64ArchFiles`.
Out: building the devid config in PR CI (it needs the signing secrets).

## Steps

1. The one-line change in `desktop/electron-builder.devid.config.ts`.
2. The guard test in `tests/unit/desktop-share-in.test.ts` (it already reads the devid config).
3. Run that test file and typecheck. Run Actions › Mac app › Run workflow on this branch (it builds, signs, notarizes
   and checks; it publishes nothing).

## Decisions

None.

## Risks

None for the user. A wrong glob fails the Mac app job again; the Mac app run in step 3 shows it before a release.

## Result

See the PR.
