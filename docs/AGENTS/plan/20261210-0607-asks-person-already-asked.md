# No card for what the person already asked for, and a web address card once per site

- Date (UTC): 2026-12-10 06:07
- Branch: `fix/asks-person-already-asked`
- Status: done
- Where: server (chat cards, the web address gate). Why: the owner (2026-12-10) "왜 더 못한 길로 계속 가는걸까?": Trina
  asks far more than Claude Code (asks audit of 2026-12-10, items 3, 8 and 10)
- Version impact: minor (fewer cards and new card wording the person sees)

## Goal

Stop asking a person to confirm what their own message just asked for, and make the web address card work like
Claude Code's WebFetch prompt: once per site, "Always allow this site" first, plain words.

## Scope

In:
1. Web address card (`server/src/tools/url-gate.ts`): "Always allow this site" first and also on an address with a
   random-looking part or a user name (not on an echo of what the AI sent); plain words ("The AI wants to open this
   page.") instead of "Check that it holds none of your information"; while the server's own exit address is unknown,
   only an address without a site name or with a local name (and every address in a run nobody watches) asks; other
   addresses follow the normal rules. A redirect to an address without a site name asks while the exit address is
   unknown.
2. "Save {file} to {area}, where {n} people can see it?" (`turn.ts` confirmWidening): no card when the person's own
   message of this turn asked to save there and named the place (`chat/explicit-place.ts`), also after a room read.
3. The explicit-ask skip for change_folder_access, change_project_members and the move/copy card: the asker's own
   message asks for it and names who and where; also in a project or shared chat nobody else wrote in; never with a
   guest, after another person's words in the chat, after a room read (moves, folder access, members), in a scheduled
   run, Slack, a restricted or confidential run, a message the app sent.
4. Delete dead i18n keys `rememberConfirm`, `yes`, `no`, `ownSkill*` (`server/src/chat/i18n.ts`).
5. `docs/ASKS.md`: these rows, the `files.delete` trigger, stale `turn.ts` line numbers.

Out: terminal checker, folder pick, team-files footer, answer/project/Slack sends, solo-project-chat rules, Auto mode,
connector `tools.ts`, the sources ask (`turn.ts` sharedReadConfirm).

## Steps

1. This plan.
2. `chat/explicit-place.ts`: the gate as the share rules (other authors, room read, guest); option for saves after a
   room read. `turn.ts` confirmWidening: one local line.
3. `chat/explicit-change.ts`: the request words for access and members changes; used by folder-access-tool.ts and
   project-members.ts.
4. url-gate.ts: options order, offerSite on marked addresses, words, noEgress only for site-less/local/unattended;
   connectionHops for unknown exit addresses.
5. i18n dead keys, ASKS.md, decision file, changes file, tests.

## Decisions

`docs/decisions/20261210-asks-person-already-asked.md`. Changes parts of 20261201-no-taint-cards.md (the save card now
takes the explicit ask) and 20261116-team-folder-ai-and-ask.md / M8 (folder access and members now skip on an explicit
ask).

## Risks

Security: a skipped card must never follow other people's words: the skip reads only the asker's own typed message and
needs the target named there. Web: the exit-address card now shows only for site-less or local addresses; private
addresses stay refused after the lookup. No migration.

## Tests

`bun run typecheck`, `bun run check:prepush`, touched unit files (url gate, egress, web-allow-all, explicit place,
folder access, project members, file moves), `tests/security`, touched e2e (exfil-followups) with one worker.

## Result

Built as planned. Differences: the explicit skip never applies to a name another account or group also goes by (the
AI picked one by id; security tests of project members), and the save card's skip never covers an instruction file
(CLAUDE.md, AGENTS.md). After the security review of #1347: no skip after a room read or content someone else wrote
(the save card too), or in a tainted session (access and members); the typed words must ask for the action and level.
The marked address card's line says "If you don't recognize it, don't open it." PR: see the
pull request linked from this branch.
