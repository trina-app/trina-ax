# The free-roam demo names a leadership-only file in a room, and the visitor can switch between Mina and Daniel

- Date: 2026-12-05
- Status: accepted
- Supersedes: none. Amends [20261122-demo-permission-scene.md](20261122-demo-permission-scene.md) (the scene's chip)
  and [20261119-demo-free-roam-a.md](20261119-demo-free-roam-a.md) ("exactly one persona"); Rules 1–3 of the
  permission scene stay as they are.
- Branch: feat/demo-named-file-switch (plan
  [20261205-0803-demo-named-file-switch.md](../AGENTS/plan/20261205-0803-demo-named-file-switch.md)); the demo gate's
  side is in its own private repository.

- **Ask:** the demo's permission scene ("Show me the management folder" → "can't find") read like a missing folder,
  not like access control. A visitor should see in one minute that a real file exists, that the new hire's AI can't
  open it or tell it is there, and that the CEO gets it with the same question.
- **Rule 1, a person tells, not the product:** Daniel's message in #Everyone names the file and says it is
  leadership-only for now, as plain text (no attachment, no file link). The product still never names or hints at what
  the person can't open (Rules 1–3 of 20261122). Naming the file in a post or a message is fine: the rules are about
  what the product shows a person who can't open it.
- **Rule 2, the file:** one workbook in the CEO's folder per language, with no year in its name (en `Salary
  bands.xlsx`, ko `연봉 테이블.xlsx`; it would go stale), no month names and no dates inside. Committed assets
  (`scripts/demo/steepling/assets/salary-bands.<locale>.xlsx`), not made at build time.
- **Rule 3, the chip:** Home's last chip asks to summarize that file, and it is the demo's same question. As Mina the
  AI can't find it among her folders and the my_folders card lists hers; as Daniel it answers from the file.
- **Rule 4, the owner is never a demo person:** Grace Kim (office and finance) owns the team; Daniel is a member with
  write on the CEO's folder and read on each other team's folder (one rule per group folder, so a folder made later is
  not opened by it). The instance's switch signs in only active members with the public demo password
  (`server/src/routes/demo.ts`), and content.ts refuses a persona that is the owner. Daniel, a member, cannot share
  the CEO's folder, so the demo has no sharing scene.
- **Rule 5, two people, chosen by the gate:** a free-roam demo file has the new hire and at most one more person
  (`DemoFile`). The demo gate writes each copy's demo.json and cuts its people to its `pool.switchPersonas` (the new
  hire alone when that is empty), so the gate decides whether a copy has the switch. The web shows "Switch person" only
  when the copy has more than one person.
- **Rule 6, the switch:** a same-origin form POST to the gate's `/__demo/switch` (`who=<key>`). The gate checks the
  origin, the visitor's own live copy and the key, limits switches per copy, calls the copy's persona switch with its
  key (never sent to the browser) and the visitor's copy cookies (never the gate's own cookie), so the copy ends the
  old session. Success: 303 to `/` with the new session; every failure: 303 to `/?switch=failed`, which the web says in
  one line and drops from the address. The demo limit is the copy's, not the person's: a switch is no new budget. The
  tab's own keys (rail, screen history, the notice last opened) are kept per person; unsent drafts stay.
- **Rule 7, the wall is between people, not visitors:** one visitor plays both Mina and Daniel. "Mina can't open the
  CEO's folder" holds for Mina's session and her AI; as Daniel the visitor can copy or share the file to Mina, or leave a
  message or file as Mina that Daniel's AI later reads. That is the product working, not a leak, and the demo adds no
  per-visitor guard. Say it this way wherever the demo is described: the wall is between people; the visitor plays both.
  A snapshot whose demo file names the owner, an admin or an inactive account as a person fails its check
  (build-snapshot.ts `hygieneProblems`).
- **Left out:** per-person stats, a canary for the switch, a sharing scene, a third person, a bigger question budget.
- **Rollback:** `pool.switchPersonas: []` in the gate's config and a gate restart: every copy has Mina alone.
- **Tests:** tests/unit/demo-company-seed.test.ts (owner, Daniel's rules, the file, the message, the chip, per
  language), tests/unit/demo-named-hidden-file.test.ts (as a person who can't open the folder, read, list, glob, grep,
  query_data, unzip_file, copy_files, edit_office, the chat attach, download and history answer the hidden file like a
  missing one; no listing, search or Recent names it), tests/unit/a-demo-free-roam.test.ts (the switch: a member with
  the gate key, the old session ends, never the owner or an admin, one demo limit), web/test/unit/demo-free-roam.test.tsx
  (the button, the sheet, the failure line, the CEO's chips, per-person tab keys), the snapshot build's check on a
  clone (scripts/demo/free-roam/build-snapshot.ts).
- **Version impact:** minor (the free-roam demo gets a second person and a person switch; nothing changes outside demo
  mode).
