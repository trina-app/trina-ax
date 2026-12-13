# Remove the stray local script web/qseat-ui.mjs

- Date (UTC): 2026-12-13 05:15
- Branch: `chore/remove-stray-qseat-script`
- Status: done
- Where: `web/`. Why: a one-off local screenshot script was committed by mistake on 2026-11-13 (b329aa6222) (see
  docs/REPOSITORY-RULES.md)
- Version impact: none, the file is not built, imported or run by anything in the repo

## Goal

`web/qseat-ui.mjs` imports Playwright from an absolute path in one person's home folder and writes screenshots
there. It works on no other machine and does not belong in a public repo. Remove it.

## Scope

In: delete `web/qseat-ui.mjs`.
Out: other absolute home-folder paths in tracked files are listed in the PR, not changed here.

## Steps

1. Check nothing references it (`git grep qseat`, package.json scripts, `.github/`): no hits.
2. Delete the file.

## Decisions

none

## Risks

None: no import, script or CI job uses the file. No user-visible change, so no `changes/` file.

## Tests

`bun run check:prepush`.

## Result

Deleted `web/qseat-ui.mjs`; nothing referenced it. As planned.
