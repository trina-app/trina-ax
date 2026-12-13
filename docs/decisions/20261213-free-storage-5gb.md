# The hosted Free plan states 5 GB of storage on a 10 GB disk

- Date: 2026-12-13
- Status: accepted
- Supersedes: the number in [20261213-free-storage-2-5gb](20261213-free-storage-2-5gb.md) (2.5 GB on a 5 GB disk);
  its mechanism (plan.json `storageMiB`, the limit counts the team's data) stays
- Branch: fix/free-storage-5gb (owner decision 2026-12-13, cost approved)

- **Ask:** the owner wants the Free plan's 5 GB to be real, not lowered to 2.5 GB.
- **Rule:** the control plane gives a Free VM a 10 GB data disk and sends plan.json `diskGiB` 10 with `storageMiB` 5120
  (trina-cloud #270, migration 129). Existing Free VMs grew their disk online. The app shows and enforces what
  plan.json says (#1445): no number in this repo.
- **Why 10 GB:** on a fresh Free VM the software on the data disk takes 1.96 GiB, an update about 1.1 GiB more for a
  while, the write reserve is 512 MiB and ext4 keeps about 3 %: 5 GB of team data needs a 9 GB disk at the least.
- **Not chosen:** 8 GB (5 GB would fit only between updates).
