- A browser profile whose connection dropped for a moment (the extension reconnects by itself) still counts as
  connected: the AI's next step waits up to 30 seconds for it and goes on, instead of saying the browser is
  disconnected. This holds for Trina's AI and for AI apps connected over Trina AX MCP (Claude, Claude Code, Codex).
- When an AI app connected over Trina AX MCP needs your OK for a site, it gives you the link and waits: once you allow
  it on that page, the app goes on by itself. You no longer have to come back and tell it to continue.
