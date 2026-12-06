# The Chrome installer gives Claude Code and Codex a skill, `trina-chrome`, and takes it away with Remove

- Date: 2026-12-06
- Status: accepted
- Supersedes: none (adds to the **setup** rule of [20261202-chrome-local-installer](20261202-chrome-local-installer.md))
- Branch: feat/chrome-agent-skill-and-page-change (the owner, 2026-12-06: borrow ego lite's skill; plan
  [20261206-0600-chrome-agent-skill](../AGENTS/plan/20261206-0600-chrome-agent-skill.md), approved with its six
  recommendations)

- **Ask:** Claude Code and Codex knew our browser tools only from their list and a one-line MCP `instructions`; they
  picked other web tools for tasks that need the person's signed-in Chrome, did not know how to pick a profile, and
  added wait and screenshot steps our actions already do. ego lite and Aside install a skill for this.
- **Rule, what:** where the installer adds the MCP server `trina-chrome` to Claude Code or Codex (and it was added), it
  also writes the skill `trina-chrome`: Claude Code `$CLAUDE_CONFIG_DIR/skills/trina-chrome` (else
  `~/.claude/skills/…`), Codex `~/.agents/skills/trina-chrome` (Codex 0.162 reads both `~/.agents/skills` and
  `$CODEX_HOME/skills`, checked 2026-12-06 with the real Codex; we write one place). The same on Mac, Windows
  (`%USERPROFILE%`) and Linux (the per-person step). Real files (SKILL.md, for Codex also `agents/openai.yaml`), the
  whole guide in the file, generated from `chrome-extension/local/src/skill-text.ts` with the program's version. No
  skill for the Claude app (it has no folder to write); its MCP `instructions` start with the skill's "when" line.
- **Rule, what it says:** use it only when a task needs the person's own signed-in browser (their accounts, a site
  behind their login, their office network, this computer's pages, "my Chrome"), never "for all browsing"; the profile
  the person named on every step, never another on its own; background windows, one tab each for parallel work,
  `browser_batch`; no extra wait or screenshot after an action (its result has the change); the safety rules.
- **Rule, never the person's file:** a folder is ours only with our marker `.trina-chrome-skill.json` listing the sha256
  of each file we wrote. Install and the MCP server's start (version update) rewrite only ours and unchanged; uninstall
  removes only ours and unchanged, then the empty folders we made (never `skills/` or above). A folder of that name the
  person made, a symlink there, our file edited or replaced: left as it is, and the log says so. A marker naming a
  file outside the folder is not ours. The marker is written first with the old and the new sums, so a write cut short
  (a crash, a failed rename on Windows) still counts as ours; the MCP start only moves a skill forward (x.y.z newer). Uninstall
  also tries the folders setups recorded in `state.json` (a Set up again from Chrome may not see `CLAUDE_CONFIG_DIR`).
- **Rule, said and undone:** the result window says "Also set up for <apps>: a short guide on when to use your Chrome (a skill
  named "trina-chrome"). Removing Trina AX from this computer removes it too." in the six languages; **Details** names each folder; `--dry-run` lists
  them; `status` says whose each one is; `install --no-skill` leaves it out, takes away the one it added, and is remembered (a later Set up again
  and the MCP start add none) until an `install` from a terminal without the flag. Remove (the popup's Remove from this computer, the Mac installer, Settings › Apps, `uninstall`) takes it away.
- **Left out:** a line about the skill on the extension's guide page before the download (it would change the
  extension's zip, and 0.12.8 is in store review; the README says it; the next extension release can add it); a Claude Code plugin; symlinks; a CLI guide command; a skill in project folders or AGENTS.md.
- **Why the whole text and not a bootstrap (ego, Aside):** their guide comes from a CLI the agent runs; ours is MCP
  tools, and the file follows the program's version anyway.
- **Residual risk:** a program of the same OS user can edit the skill (as it can the MCP settings); an edited skill is
  then the person's and never repaired. Other agents that read `~/.agents/skills` see it too; it names only our tools.
- **Tests:** `tests/unit/chrome-local-skill.test.ts`, `tests/unit/chrome-local-setup.test.ts`; real runs on a Mac, the
  Windows QA PC and Linux (install → files → edit by hand → install again leaves it → Remove).
- **Version impact:** minor for the local program (the installer adds something new to the AI apps); the extension's
  zip is unchanged (no extension version bump here); ships with the next `chrome-v*` release.
