- MCP apps that sign in on the computer with their own return path, such as `mcp-remote`, Gemini CLI, Antigravity, MCP
  Inspector and VS Code, can now connect to Trina AX. The sign-in took only `http://localhost:<port>/callback` and
  refused the others with `invalid_redirect_uri`.
