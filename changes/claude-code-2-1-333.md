- The AI engine is now Claude Code 2.1.333; it was 2.1.305. New installs and Docker images download it. An installed
  Linux server gets it when the installer runs again with `--engine claude`, because the automatic update does not
  change the engine.
- Claude subscription sign-in in the browser works with Claude Code 2.1.330 and later. Those versions print a short
  sign-in link, which the sign-in refused.
- Every built-in Claude Code plugin is turned off for the team's AI, including the ones Claude Code 2.1.333 added. If a
  plugin still loads, the answer stops with the lockdown error instead of running with it.
- Claude Code on a model gateway (OpenRouter and others) again assumes a 200K context. Since Claude Code 2.1.323 it
  assumed 1M for model names it does not know.
- The Claude token messages say "starts with sk-ant-oat". Tokens can now start with `sk-ant-oat02-`, not only `oat01-`.
