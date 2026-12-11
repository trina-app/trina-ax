# Slack docs: the official app's handle is @Trina

- Date (UTC): 2026-12-11 17:49
- Branch: `docs/slack-handle-trina`
- Status: in progress
- Where: docs/site/*/use/slack.md, docs/SLACK.md. Why: user docs (see docs/REPOSITORY-RULES.md)
- Version impact: none: docs only

## Goal
The live official Slack app (A0CGU1CK47M) shows its bot as "Trina" (handle @trina). The docs said `/invite @trina-ax`
and "@Trina AX", which do not match it. Decision (2026-12-12): keep the live handle and fix the docs. A team's own
Slack app keeps the manifest name `trina-ax`, so the docs name that too. In-app texts already use the real bot name
(`{bot}`).

## Plan
1. The six language pages: `/invite @Trina`, mention `@Trina`, and one line for a team's own app.
2. docs/SLACK.md: the opening line and the official-app invite line.
