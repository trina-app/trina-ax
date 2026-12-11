# Slack: a hosted team server uses the hosting service's Slack app without an environment variable

- Date (UTC): 2026-12-11 17:21
- Branch: `fix/slack-broker-hosted-default`
- Status: in progress
- Where: server/src/integrations/slack/broker.ts. Why: the hosting service's own code path for hosted teams (see docs/REPOSITORY-RULES.md)
- Version impact: patch: a hosted server that was missing a setting now gets Add to Slack; nothing else changes

## Goal

On a hosted team (`isHosted`), Admin › Connected apps › Slack shows **Add to Slack** (the official app through the
hosting service) without the operator setting `MYCEL_SLACK_BROKER_URL` on each team server, the same as Google Drive
and Sign in with Google already do (google-drive/broker.ts `brokerOrigin` / `hostedDefault`).

Found 2026-12-11 while preparing the Slack Marketplace submission: a new hosted team (0.47.0) showed the own-app steps,
`GET /api/admin/slack` said `official: false`, and the control plane has never seen a hosted team call the Slack
broker (its only install is a registered self-installed server). The reviewer's install path in the listing needs it.

## Plan

1. `slackBrokerOrigin(env, hosted)`: `MYCEL_SLACK_BROKER_URL` (or `off`) first, then
   `MYCEL_GOOGLE_DRIVE_BROKER_URL` as before; when neither is in the environment, `hostedDefault(env, hosted)`
   (the edition's console on a hosted server, never under NODE_ENV=test).
2. `slackBrokerFor` passes `isHosted(ctx.config)`.
3. Unit tests in tests/unit/c-slack-broker.test.ts: hosted with no variable gets the console; self-installed with no
   variable stays off; `off` still turns it off on a hosted server.
4. docs/SLACK.md "Server settings": a hosted server needs no variable.

## Not in scope

Self-installed servers keep needing the variable (or registration), as today. No control-plane change: it already
serves hosted teams (`SERVED` = trial, active, past_due).
