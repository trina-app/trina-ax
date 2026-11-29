# The Lightsail team image in Singapore and Virginia too

- Date (UTC): 2026-11-29 06:18
- Branch: `feat/lightsail-image-regions`
- Status: done
- Where: `.github/workflows/team-image.yml` (job `lightsail`), `scripts/image/`, `docs/runbooks/`. Why: hostd of the
  paid team servers runs in ap-southeast-1 and us-east-1 too, and needs a Lightsail image in its own region.
- Version impact: none. Release CI and docs only: no file of the product changes.

## Goal

Each stable release's team-image run makes the Lightsail team image in ap-northeast-2, ap-southeast-1 and us-east-1,
with one signed manifest per region on the feed. The control plane template-sync and hostd installTemplate read them.

## Scope

In:
- `build-lightsail.sh --copy-to <region>`: CopySnapshot of the Seoul snapshot `teamax-<tv>` with the same name, wait
  for available, TagResource with the four tags of the Seoul snapshot (CopySnapshot takes no tags), checks as hostd,
  manifest `teamax-<tv>.<region>.lightsail.json` (`region` = that region) with its own `.sha256` and `.sig`.
  Re-runs reuse, wait for or tag an earlier copy; an error copy or other tags stop the run.
- Seoul keeps `teamax-<tv>.lightsail.json`.
- `lightsail-feed.ts`: accept the region file names; the name and `region` must agree.
- Workflow: `LIGHTSAIL_COPY_TO: ap-southeast-1 us-east-1`; the job ends only when all region manifests are on the
  feed; with the Seoul one there, no Seoul build, only the missing copies; a new AWS session for the copies; sign and
  publish each manifest; prune per region; a failed copy fails the job at the end, after the Seoul publish.
- IAM policy file: Lightsail in the three regions, builds only in Seoul, CopySnapshot only into the two regions,
  TagResource on snapshots of the three regions.
- Docs: `scripts/image/README.md`, `docs/RELEASE-CI.md`.

Out: the live IAM policy (the owner applies it), the trina-cloud CP template-sync and hostd changes.

## Steps

1. `lightsail-feed.ts` names and checks, with tests.
2. `build-lightsail.sh --copy-to`, with a dry-run test.
3. The workflow job, with a workflow test.
4. The IAM policy file, with a test.
5. Docs.

## Decisions

none

## Risks

- IAM: CopySnapshot has no resource type and no tag condition keys. The target region is its only scope, so the CI
  role can copy any snapshot of the account into the two regions. It cannot launch, export or retag a copy.
- A copied instance snapshot may not keep `fromBundleId` / `fromBlueprintId` (the AWS docs do not say). The script
  stops with a clear message then. Check it on the first run.
- Time: the Seoul build can use most of the 4-hour AWS session; the copies get a new session. A time-out is finished
  by a new dispatch of the tag.

## Tests

`bun test tests/unit/image-lightsail.test.ts tests/unit/publish-ami.test.ts tests/unit/image-ami-prune.test.ts`,
`shellcheck scripts/image/build-lightsail.sh`, `actionlint .github/workflows/team-image.yml`, `bun run typecheck`.

## Result

Built as planned: https://github.com/trina-app/trina-ax/pull/785. Changes from the plan:
- New Deny `LightsailBuildOnlyInSeoul`: with three regions allowed, builders stay in Seoul.
- The copies get a second AWS session, and `timeout-minutes` is 360.
- A dispatch runs its tag's workflow. So CI copies only for stable tags that contain this change. For an older
  release, the owner copies and publishes by hand (README).
