-- Questions an outside AI app asked the team's AI over MCP (server/src/connectors/remote-mcp/agent/,
-- docs/decisions/20261221-mcp-agent-ask.md): one row per `ask`, with the gate's decision and, once it runs, the chat
-- turn that answers it. `question` is kept only while an admin has to decide (state 'escalated') and cleared after.
-- chat_id / turn_id / message_id point at chat rows (component B) by value only, no foreign key.
-- Additive only: an older build never reads it.
CREATE TABLE mcp_agent_asks (
  id TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES remote_mcp_grants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  decision TEXT NOT NULL,
  decided_by TEXT NOT NULL,
  reason TEXT,
  confidence REAL,
  route TEXT,
  jev_decision TEXT,
  question TEXT,
  chat_id TEXT,
  turn_id TEXT,
  message_id TEXT,
  admin_id TEXT,
  admin_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX mcp_agent_asks_user ON mcp_agent_asks (user_id, created_at);
CREATE INDEX mcp_agent_asks_state ON mcp_agent_asks (state, created_at);
