- Free-roam demo gate (demo.trina.app): answers visitors with an Anthropic API key only. `ai.mode` has the one value
  `anthropic-api-key` (an older config is moved to it by the Linux `install.sh`; any other value stops the gate at
  start), the key goes upstream as `x-api-key` and never as a Bearer token, and the Linux hosting files no longer copy
  a Claude login into the gate. A 429 still shows visitors when the AI is back.
