# The hosted Free plan states 2.5 GB: plan.json storageMiB, a limit on the team's data below the disk

- Date: 2026-12-13
- Status: accepted
- Supersedes: in [20261207-storage-counts-team-data](20261207-storage-counts-team-data.md), "over" as used + the real
  disk's reserve above the plan's bytes
- Branch: fix/free-storage-2-5gb (owner decision, item 117)

- **Ask:** the app and the site said a Free team has 5 GB. On its VM the software we install takes so much of the 5 GB
  disk that a team can really store only about 2.6 GB. The owner chose to state and enforce 2.5 GB rather than pay for
  bigger disks.
- **Rule:** plan.json gets an optional `storageMiB`, the team data the plan allows when it is less than the plan's disk
  (`diskGiB` stays the disk the VM gets: a whole number, at least 5, that ax-hostd sizes the VM by). The hosted Free
  plan sends 2560 with diskGiB 5. The server's storage guard, the storage card and the plan card use storageMiB (else
  diskGiB); the disk.plan check ("the disk is smaller than the plan") keeps using diskGiB. An older mycel-ctl refuses
  the key, so the control plane sends it only to a kit newer than the release before it (as maxGuests).
- **Over:** the team's data above the plan's bytes. Since the plan counts the team's data, the real disk's reserve
  (512 MiB at least) is no longer taken off the plan: it put the line of a 2.5 GB plan at 2.0 GB. The real disk keeps
  its reserve for itself.
- **First start:** until the first measurement of the team's data (5 minutes after the first start) the plan's limit
  does not apply: statfs then counts the software too, and a plan well under the disk would read as over and start a
  grace period on a new team.
- **Left out:** the real disk. With 1.4 to 2.4 GB of software on a 4.84 GiB disk, the real disk's 512 MiB reserve can
  refuse writes before 2.5 GB of team data when the software is at the high end; sizing the Free disk is a
  control-plane and cost decision.
- **Tests:** tests/unit/g-storage.test.ts "a plan that allows less than its disk (storageMiB)", native/internal/plan
  TestStorageMiB.
- **Version impact:** patch.
