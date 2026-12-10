# No card for what the person already asked for; the web address card once per site

- Date: 2026-12-10
- Status: accepted
- Supersedes: the "no explicit-ask skip" of [20261116-team-folder-ai-and-ask.md](20261116-team-folder-ai-and-ask.md)
  (security review M8) for folder access and project members; the save card's "never with an explicit ask" of
  [20261201-no-taint-cards.md](20261201-no-taint-cards.md)
- Branch: fix/asks-person-already-asked (asks audit of 2026-12-10, items 3, 8 and 10)

- **Ask:** the owner, 2026-12-10, after counting how often Trina asks compared with Claude Code: "왜 더 못한 길로 계속
  가는걸까?" (why do we keep taking the worse road?). Claude Code asks once per tool, command prefix or domain and
  offers "don't ask again"; a tool call the user asked for does not ask again once the tool is allowed. Trina asked
  again for things the person had just typed ("add Mina to the Spring project", "move report.md to Company-wide"), and
  asked for every web address while the server's own address was unknown.
- **Rule, "you asked for it" (folder access, project members, move and copy, the save card):** no card when the asker's
  own typed message of this turn asks for the action and names its target in their words:
  - `change_folder_access` and `change_project_members` (narrowed the same day after three review rounds of #1363,
    the coordinator's call: reading which name goes with which verb was whack-a-mole): the skip holds only for one
    plain change. The message names exactly one person or group (counting every person and group on the team it
    names), exactly one folder or project (every quoted name of a folder they can see and every path is this one, at
    most one place phrase such as "to …" or "…에"; for a project, this chat's own or its name, and no other project they
    can see named), and one kind of request word for the call's action: an add word and no remove or level word for an
    add (give, grant, add, invite, 추가해줘, 권한 줘; never make, let or put), a remove word and no add or level word for a
    removal (remove, revoke, take … off, 빼줘), change or set with the level and neither for a level change. No word
    that leaves someone out or turns it around anywhere (빼고, 빼주고, 말고, 대신, 제외, instead of, except, rather than,
    not, but, without), no "don't", and the level as typed (edit only with an edit word, or "write" next to an access
    word, and no view word; "view access" never lets an edit through). Anything else, "remove Mina and add Joon", "Erin은
    빼고 Bob 추가해줘", two folders, two people: the card. A call with several changes therefore always shows its card.
  - Both: a name another account or group also goes by never skips (the AI picked one by id; the card's
    "같은 이름 N명" is how the person tells them apart). Removing file links is never decided without the card: the
    skip keeps them, as "Always allow" does.
  - `move_files` / `copy_files` (the existing skip, `chat/explicit-place.ts`) and the wider-audience save card
    ("Save {file} to {area}, where {n} people can see it?", `turn.ts` confirmWidening): the message asks to save, move
    or copy there and names the place (and, for a move or copy, the files, or the AI made them in this answer). Not
    after a room read or content someone else wrote: a room message or a shared file is another person's words, and
    they could have picked the content or the place (security review of #1347), so "summarize #sales and save it to
    Company-wide" keeps its card.
  - Never: in a chat another person wrote in, with a guest among a shared chat's people, after a room read or content
    someone else wrote (a page, a file shared with them; for folder access and members also a tainted session), in a
    scheduled run, Slack, a restricted or template run, a confidential chat, a message the app sent
    for the person, or while a waiting call runs again. A project or shared chat only the person wrote in counts as
    their own words, as share_files and share_folder already did (decision 20261123-do-then-undo). When unsure, the
    card stays.
- **Rule, the web address card (`site.web`, `site.web.marked`):**
  - "Always allow this site" is the first answer and is offered on every address of a site the person can keep one
    for, also one with a random-looking part, a long name or a user name (an echo of what the AI sent still gets none).
    The allowance already covered such addresses (decision 20261207-loosen-web-gates); now the card offers it there.
    Accepted risk: the echo guard only catches an address that repeats what the AI sent to a tool; an address the AI
    built itself with the person's data in it (an injected page asking for it) is not an echo, and one click on "Always
    allow this site" there trusts that site for good. What keeps the person informed is the card itself: the marked
    part stays highlighted under the address, with the line "If you don't recognize it, don't open it." The owner
    chose Claude Code's per-domain prompt over a card that could never be made permanent.
  - Plain words: "The AI wants to open this page." instead of "Check that it holds none of your information" (a check
    a non-developer cannot make). The marked part's line says "If you don't recognize it, don't open it."
  - While the server's own exit address is unknown: an address with a public site name follows the same rules as with
    a known one. Only an address without a site name or with a local name (what the unknown exit address guards: a
    loop back through the router to this server, hairpin NAT), and every address in a run nobody watches, keeps the
    exit-address card ("It has no site name, so it may lead to a device on your network."). A redirect to such an
    address asks too while the address is unknown. Private and office addresses stay refused or asked as before
    (web-fetch.ts, `site.office`).
- **Why:** each of these cards asked the person to confirm their own sentence or a risk they cannot judge. The skip
  reads only the person's typed words, so other people's words (a room, another member, a page) can still never skip
  a card; the change's result card says what was done.
- **Left out:** auto mode's kinds, connector writes, terminal and sync cards, the sources card (other PRs); "Open" does
  not add the site for the chat (a card never adds a site there, url-gate ①f).
- **Tests:** `tests/unit/c-folder-access-tool.test.ts`, `tests/unit/b-project-members-tool.test.ts`,
  `tests/unit/ask-less-explicit-save.test.ts`, `tests/unit/no-taint-cards.test.ts`, `tests/unit/site-allow.test.ts`,
  `tests/unit/p0-webfetch-gate.test.ts`, `tests/unit/egress-learn.test.ts`, `tests/unit/url-gate-connector-links.test.ts`,
  `tests/unit/web-allow-all.test.ts`, `web/test/e2e/exfil-followups.spec.ts`.
- **Version impact:** minor (fewer cards and new card wording the person sees; no API or data change).
