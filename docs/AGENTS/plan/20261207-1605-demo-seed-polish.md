# Free-roam demo seed: salary sheet columns, daytime story clock, photos for everyone

- Date (UTC): 2026-12-07 16:05
- Branch: `fix/demo-seed-polish`
- Status: done
- Where: scripts/demo (the demo's seed and snapshot builder). Why: demo QA 12-07 on demo.trina.app (see docs/REPOSITORY-RULES.md)
- Version impact: none: only the demo's seed and snapshot builder change; nothing in the app or server

## Goal

Three rough edges a demo visitor saw: the salary workbook's preview hid its numbers (column A sized to the long
disclaimer); a Korean/Asian copy's team wrote at 1 to 4 in the night (the snapshot is built at 05:00 Seoul time and the
story counts back from the build); Nadia, Ben and Grace had initials next to everyone else's photos.

## Scope

In: merge the long rows of salary-bands.<locale>.xlsx over the five columns; storyNow() in build-snapshot.ts dates the
story in its language's working afternoon (en New York, es Mexico City, ko Seoul, ja Tokyo, zh Shanghai, id Jakarta);
three Higgsfield photos of made-up people (512x512) for the three new people.
Out: a per-visitor time shift at clone time (an English visitor in Asia still sees US afternoon times).

## Steps

1. Workbook merges, regenerated assets.
2. storyNow + test; the snapshot's own time (manifest, the checks) stays the build time, the late-notice check uses the story time.
3. Avatars for ben, nadia, grace.

## Test

tests/unit/demo-story-clock.test.ts, demo-free-roam, demo-company-seed, demo-named-hidden-file; a local ko snapshot
build: messages 13:07 to 17:05 KST, all ten people with a photo, every snapshot check green.

## Result

As planned.
