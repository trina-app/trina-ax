# Team-server images carry no AI engine; first boot downloads the pinned engines

- Date: 2026-12-05
- Status: accepted
- Supersedes: none
- Branch: fix/image-no-claude-binary (the owner: the real fix, not a patch)

- **Ask:** the release feed served the team-server qcow2 to anyone, and the image had Claude Code in it. Claude Code is
  Anthropic's proprietary program: we may not hand it out. Nothing Trina publishes may contain it, and what did must
  stop being publicly downloadable.
- **Rule:**
  - An image (AMI, Lightsail snapshot, qcow2) never carries an engine binary, Claude Code or Codex. The kit's
    `--image-mode` records the engines (`root/install.json`, the config, the launcher's `--allow-cmd`) and downloads
    nothing; it refuses `--engine NAME=FILE`. `scripts/image/customize.sh` stops the build when an engine is on the
    image's disk anyway (a file under `app/engines`, an ELF program named `claude` or `codex`, or a file with the size and
    SHA-256 of an `engines.lock.json` download).
  - At first boot `mycel-enroll` runs the kit the image keeps: `install-linux.sh engines --from /usr/lib/mycel/kit`. It
    installs the engines `root/install.json` names that are not on disk, with the same code as `install` (one download
    function, the host cache, pinned SHA-256 and size, ELF check, `--version` as the engine account). It runs after the
    seed and before the one-time enroll token is used and before any unit starts (the launcher refuses to start without
    its engine). Three tries within 3 minutes, then `engine_download_failed` with the installer's reason, which hostd
    reports. Codex goes the same way: its licence would allow bundling, but one rule for both keeps the image simple.
  - The feed Worker serves a `server/<v>/teamax-<tv>.qcow2` only when the object's custom metadata says `engines=none`
    (`publish-qcow2.ts` sets it from 0.38.2, the first release built this way), when the template version is in the
    Worker's plain-text binding `QCOW2_OPEN`, or with a URL the control plane signed (`?exp=&sig=`, HMAC-SHA256 with the
    Worker secret `QCOW2_URL_KEY` over `<key>\n<exp>`, at most 30 days ahead). Otherwise 403. Images that may carry an
    engine are never cached. Their manifest, checksum and signature stay public. Nothing in R2 is deleted.
  - `QCOW2_OPEN` is for the transition only: the control plane installs the qcow2 of its current new-team template on
    its free Proxmox hosts (also the auto-scaled ones) by a plain download of the feed URL. Once its template is a clean
    image, or it signs its URLs, the list is emptied (`hosting.ts setup --qcow2-open ""`).
- **Why:** the Linux kit and Docker already download the engine at install and first start (`lock-engines.ts`: "the
  engines are never in the bundle"; the dev environment's box had the same rule, archive "Hole 6, Claude Code licence").
  The image went through the same installer and so downloaded the engine at build time into the seed. Moving that
  download to first boot through the same installer command keeps one code path.
- **Left out:** deleting old objects or AMIs (reversible first; the owner decides). AMIs and Lightsail snapshots are
  private to the account (no public image, no launch permission for another account, no public snapshot; checked
  2026-12-05), so they are not distribution.
- **Tests:** `tests/unit/g-scripts.test.ts` (image mode records and never downloads, `engines` command, the build check,
  run on a scratch tree on Linux), `tests/unit/feed-worker-qcow2.test.ts` (the Worker's three ways and 403),
  `tests/unit/image-qcow2.test.ts` (the metadata on upload), `native/cmd/mycel-enroll` (the step, its retries, its
  failure before the token is used).
- **Version impact:** patch.
