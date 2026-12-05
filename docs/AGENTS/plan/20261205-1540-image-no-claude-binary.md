# The team-server image carries no AI engine binary; old images stop being public

- Date (UTC): 2026-12-05 15:40
- Branch: `fix/image-no-claude-binary`
- Status: done
- Where: scripts/install-linux.sh, scripts/image/, native/cmd/mycel-enroll, scripts/release/. Why: the hosted image
  (AMI, Lightsail snapshot, qcow2) is built with the engines installed, and the qcow2 is served on the public feed, so
  we hand out Claude Code (proprietary, not ours to redistribute) to anyone with the URL.
- Version impact: patch. Nothing changes for people using a team; the image downloads the engines at first boot instead
  of carrying them, and the feed stops serving old images.

## Goal

No file Trina publishes contains the Claude Code binary, and the ones that did are no longer publicly downloadable.

What ships the binary today:

- `scripts/image/customize.sh` runs `install-linux.sh install --image-mode --engine claude --engine codex`, which
  downloads both engines into the seed (`/usr/lib/mycel/seed-base/app/engines/<name>/<sha12>/`). Every image made
  from it carries them: the AMI (private, never shared), the Lightsail snapshots (private) and the qcow2 made from the
  AMI's snapshot, which `publish-qcow2.ts` puts on the public feed (`server/<v>/teamax-<tv>.qcow2`, 24 files from 0.19.1
  to 0.38.1; the Worker serves them to anyone).
- Not affected: the Linux kit and Docker (they download the pinned engine at install / first start), the office Mac
  kit (it uses the person's own Claude Code), the desktop apps, the Android APK, plugins.

## Scope

In:

1. `install-linux.sh`
   - `--image-mode` never downloads an engine and refuses `--engine NAME=FILE`: the engines named are recorded in
     `root/install.json` and set up (config, launcher `--allow-cmd`) at their `app/engines/<name>/current/<name>` path,
     but the file is not there yet.
   - New command `install-linux.sh engines [--from <kit>]`: downloads and installs the engines `root/install.json` names
     that are not on disk, with the same download, cache, SHA-256, size, ELF and `--version` checks as `install` (the
     download and install code moves into two functions both commands call; no second downloader). Nothing else
     changes. No-op when every engine is there.
2. `mycel-enroll`: a new step `engines` after `seed` (modes new and restore, before the one-time token is used; also
   reattach and `--standalone`; not verify) runs `<kit>/install-linux.sh engines --from <kit>` (`--kit`, default
   `/usr/lib/mycel/kit`, the copy the image keeps). Three tries within a deadline, then it fails with
   `engine_download_failed` and the installer's message (for example the address it could not reach), which hostd
   reports. The launcher refuses to start without its engine file, so the units start only after this step.
3. Checks that fail a build carrying an engine:
   - `customize.sh` stops when the image (seed or OS disk) has a file named `claude` or `codex` under `app/engines`,
     or a file with the size and SHA-256 of a pinned engine.
   - Unit tests: image mode never downloads and refuses FILE, the kit file list has no engine, customize.sh runs
     the check, mycel-enroll runs and reports the step.
4. Feed Worker: a `server/<v>/*.qcow2` is served only when the object says it carries no engine (R2 custom metadata
   `engines: none`, set by `publish-qcow2.ts` from this change on), or when its template version is in the Worker's
   transition list `QCOW2_OPEN` (comma-separated template versions, a plain-text binding set at deploy). Others answer
   403. The `.qcow2.json`, `.sha256` and `.sig` files stay public (no binary in them). Nothing in R2 is deleted.
5. Docs: RELEASE-CI.md (what the feed serves), scripts/image/README.md (what is in the image, first boot),
   INSTALL-LINUX (en/ko: the `engines` command), NOTICE.

Out (reported to the owner, not changed here):

- The control plane installs the qcow2 of its current new-team template (0.23.1) on its free Proxmox hosts, including
  the auto-scaled ones, by a plain `curl` of the feed URL. Blocking that one now would stop new free hosts. It stays in
  `QCOW2_OPEN` until the control plane's template is a clean image (0.38.3 or later) or the control plane gets an
  authenticated URL. Then the list is emptied.
- AMIs and Lightsail snapshots: private (checked read-only: no public image, no launch permission for another account,
  no public snapshot). Nothing to change.
- Deleting old R2 objects or AMIs: not done.

## Steps

1. This plan.
2. install-linux.sh: functions, image-mode deferral, `engines` command, tests.
3. mycel-enroll step, tests.
4. customize.sh check, README.
5. Worker + publish-qcow2 metadata + hosting.ts binding, tests.
6. Docs, changes/image-no-claude-binary.md.
7. Checks, PR, review, queue; deploy the Worker with `QCOW2_OPEN=0.23.1-d13-20261129`.

## Decisions

`docs/decisions/20261205-image-without-engines.md`: images never carry an engine; first boot downloads the pinned
engines through the installer; the feed serves only images marked clean.

## Risks

- First boot takes longer by the download (Claude Code about 400 MB, Codex about 110 MB: seconds on AWS, about 40 s
  on a free Proxmox host's 12.5 MB/s). hostd waits 300 s (Proxmox, EC2) and 720 s (Lightsail) for enroll.
- downloads.claude.ai or GitHub unreachable from a team server: the enroll fails with a clear message instead of a
  server whose AI never starts.
- The engine binaries must not end up in the image through another path (a FILE, a cache): the build check covers it.
- The Worker change must not cut the control plane's Proxmox hosts off: the transition list keeps 0.23.1 open.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/g-scripts.test.ts tests/unit/g-bundle-linux.test.ts
tests/unit/release-worker*.test.ts` (and the image tests), `go test ./cmd/mycel-enroll/` in native/.

## Result

PR https://github.com/trina-app/trina-ax/pull/1110. Built as planned, plus: a signed-URL path in the Worker
(`QCOW2_URL_KEY`, unused until the control plane signs), `hosting.ts setup --qcow2-open`, and from the review: the floor
for `engines=none` is 0.38.3 (v0.38.2 was tagged before this change), mycel-enroll kills the installer's whole process
group at its deadline, `--codex-models` is refused with `--image-mode`, and `engines` clears downloads a killed run left.
