# A setup recipe is not a connector: Trina does it on the server, and keeps a pasted program only when it speaks MCP

- Date: 2026-12-10
- Status: accepted
- Supersedes: none (narrows [Paste connect](20261206-paste-connect.md): what `pasted` is for, and when a pasted program is kept)
- Branch: fix/setup-recipe-not-connector (the owner on potenlab.trina.app, 2026-12-10)

- **Ask:** the owner asked Trina "Set up Higgsfield: 1) npm i -g @higgsfield/cli 2) higgsfield auth login 3) npx skills
  add higgsfield-ai/skills". The AI passed the whole recipe to connect_service `pasted`: the CLI lines were refused,
  `npx skills add …` was saved as a team connector "skills" that exited at once, and the AI said the server "isn't
  accepting commands" and moved the work to the owner's MacBook. The owner: **"이게 서버에선 안되나?"** (can't this be
  done on the server?).
- **Rule 1, what `pasted` is for:** only an MCP server's command or config. A setup recipe (install a command-line tool,
  log in with it, add skills) is not a connector, and the AI does it on the server: the service's MCP sign-in when the
  app's list has it (by its name; it reconnects a connection that exists), which replaces the CLI's login (a CLI login
  waits for a browser on the machine it runs on); the CLI installed with box_shell in the person's own dev
  environment; skills from a public repo written as the person's own skills. The person's computer only when the
  server has no way to do it (box_shell's text and the heavy-jobs rule say the same).
- **Rule 2, a pasted program is kept only when it speaks MCP:** a program added on the team server that exits by
  itself before it ever answered MCP's `initialize` is removed again at once (the delete is in the activity log with
  `not_a_connector`) and refused in plain words. The AI hears it is a setup command, not a connector, and what to do
  instead. Only the program's own exit counts: a start the server's own setup refused (`program_unavailable`), the
  program cap, a busy queue and a deadline (a cold npx download) keep the row with its reason, as before; so does a
  program whose stderr names one of its own setting or secret names, a variable named like a key (`OPENAI_API_KEY`,
  `GITHUB_PERSONAL_ACCESS_TOKEN`) or says a key problem in clear words ("API key", "unauthorized", "authentication
  failed", "missing/invalid token", "token is missing", HTTP 401 or 403; never a bare "token", "login" or number,
  which "Unexpected token", "run `x auth login` first" and "added 401 packages" print: plan
  [20261210-2122-keyish-tighter](../AGENTS/plan/20261210-2122-keyish-tighter.md)), and one that answered and failed
  later. General: no package names are listed anywhere (review of #1372).
- **Rule 3, honest words when an install line does not run:** the reason is the real cause, one of: a confidential chat,
  a chat shared with other people, the person not among those the team lets run commands, the dev environment off for
  the team, no working dev environment on this server, or a chat kind that runs no commands. The AI is told to say that
  cause and never that the server is broken; the paste card shows the same line to the person (`program.notes`).
- **Also:** `release-assets.githubusercontent.com` joins the dev environment's default sites: GitHub release downloads
  redirect there now, not to `objects.githubusercontent.com` (kept for older links).
- **Left out:** a program on the person's computer (the desktop app confirms it there; it cannot be checked before it is
  saved); CLI logins on the server; a tool that imports a skill pack in one step.
- **Tests:** tests/unit/connector-srt.test.ts (a program that exits is not kept; one that answers is),
  tests/unit/connect-paste-cli.test.ts (each cause's words, the card note, the card path for a program that exits, the
  tool texts), the engine prompt pins.
- **Version impact:** patch: corrects what the AI and the paste card do; no new setting or route.
