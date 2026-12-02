# README: Claude Code and Codex work only through Trina's tools

- Date (UTC): 2026-12-02 01:02
- Branch: `docs/readme-engine-tools`
- Status: done
- Where: README.md and its five translations, docs/security-and-permissions(.ko/.zh).md. Why: the README says the engine's own tools are off only under the Linux sandbox heading, but the code turns them off on every install (see docs/REPOSITORY-RULES.md)
- Version impact: none, docs only

## Goal

Readers should know that on every install the engines' own shell and file tools are off and the AI acts only through
Trina's tools, whose file requests are checked against the asking person's access. Today this sits inside the
"Linux servers" sandbox subsection and reads as Linux-only.

## Scope

In: a new "How it's built" subsection right after "The AI has no access of its own" in README.md and README.ko/ja/es/zh-CN/id.md;
the Linux sandbox subsection drops its tools-off sentence (keeps bubblewrap/Landlock/seccomp and the Linux-only note);
one matching sentence in docs/security-and-permissions.md, .ko.md and .zh.md.
Out: the Chrome side panel's local engines (separate decision, already WebSearch-only); the architecture image.

## Steps

1. Check the claim on dev: server/src/engine/claude.ts (CLAUDE_BUILTIN_DENIED, --tools, --disallowedTools) and
   server/src/engine/codex.ts (CODEX_DISABLED_FEATURES, shell_type "disabled"), and that server/src/chat/turn.ts uses
   them with no per-platform branch (Linux, Windows via WSL2, Docker, office Mac all run the same server).
2. Edit the six READMEs and the three security docs.
3. `bun run check:docs`, `bun run check:prepush`.

## Decisions

none

## Risks

Wording only. The claim must match the code on every install type.

## Tests

`bun run check:docs`, `bun run check:prepush`.

## Result

Built as planned. Checked on dev: server/src/chat/turn.ts builds every chat turn with buildClaudeLaunch / buildCodexLaunch
(server/src/engine/claude.ts, codex.ts), with no per-platform branch; Windows runs the Linux server in WSL2. The
security docs did not say it, so one sentence was added in English, Korean and Chinese.

Added after the first pass (owner): a diagram under the new subsection in all six READMEs,
docs/images/readme/v5/engine-tools-{light,dark}.png (2x PNG, labels in English, same style as architecture-*.png).
It draws what the code does: the server makes a random per-turn token for the asking person (server/src/turns.ts
create), the launcher writes it to a 0600 file that the MCP bridge reads and deletes (native/cmd/mycel-launcher,
native/cmd/mycel-bridge), and the tool socket runs every call as that turn's user (server/src/mcp/socket.ts). The
model never sees the token and no tool argument names the user.
