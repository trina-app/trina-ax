-- Local Claude Code removed (docs/decisions/20261209-remove-local-claude-code.md). It shipped off by default in 0.47.0
-- and added no table: its data sits in existing rows, cleaned here. Data only, no schema change: an older build (0.47.x)
-- reads every row as before (its Local Claude Code chats now read as Claude Code chats).

-- Its chats become Claude Code chats on the team's server. Their model was a full Claude id the dev proxy forwarded
-- (claude-opus-5-5, ...), not one of the server engine's choices, so it goes back to the default; the CLI session on the
-- person's computer cannot be resumed by the server engine, so the next turn starts a fresh one.
UPDATE chats SET engine = 'claude-code',
  model = CASE WHEN model IN ('opus', 'sonnet', 'haiku') THEN model ELSE NULL END,
  engine_session_id = NULL, engine_session_leaf_id = NULL
  WHERE engine = 'local-claude';
-- Its answers and turns read as Claude answers (the store already shows an unknown engine so; this keeps it plain).
UPDATE messages SET engine = 'claude-code' WHERE engine = 'local-claude';
UPDATE turns SET engine = 'claude-code' WHERE engine = 'local-claude';

-- Its steps kept its permission cards (`approval`: a command, an edit's diff, question answers) and its checkpoints'
-- file lists (`changes`): no app reads them now, and the store never sends them (chat/store.ts withoutRemovedStepFields),
-- so they leave the stored steps too. Each step stays an object, in its order; a row that is not a JSON array is left.
UPDATE messages SET steps = (
  SELECT json_group_array(CASE WHEN type = 'object' THEN json(json_remove(value, '$.approval', '$.changes')) ELSE value END)
  FROM (SELECT key, type, value FROM json_each(messages.steps) ORDER BY key)
) WHERE json_valid(steps) AND json_type(steps) = 'array' AND (steps LIKE '%"approval"%' OR steps LIKE '%"changes"%');

-- Extra high and Max were Local Claude Code's levels; the server engines ran a stored one as High, so it stays High.
UPDATE chats SET effort = 'thorough' WHERE effort IN ('xhigh', 'max');
UPDATE turns SET effort = 'thorough' WHERE effort IN ('xhigh', 'max');
-- A person's default level and engine (users.prefs): the prefs schema reads an unknown one as absent; this keeps the
-- level they had (High) and drops the engine. Prefs that are not valid JSON are left as they are.
UPDATE users SET prefs = json_set(prefs, '$.effort', 'thorough')
  WHERE json_valid(prefs) AND json_extract(prefs, '$.effort') IN ('xhigh', 'max');
UPDATE users SET prefs = json_remove(prefs, '$.engine', '$.model')
  WHERE json_valid(prefs) AND json_extract(prefs, '$.engine') = 'local-claude';

-- Its "Always allow" rules (card_always_allow kind devagent:<rule>) and each chat's permission mode
-- (chat_card_approvals kind devagent_mode).
DELETE FROM card_always_allow WHERE substr(kind, 1, 9) = 'devagent:';
DELETE FROM chat_card_approvals WHERE kind = 'devagent_mode';

-- Its per-turn model tokens (proxy_tokens family 'dev', mdv_...): nothing takes them any more.
DELETE FROM proxy_tokens WHERE family = 'dev';

-- Admin › AI providers' switch for it (settings engines.enabled, key local-claude). The parser ignores the key anyway.
UPDATE settings SET value = json_remove(value, '$."local-claude"')
  WHERE key = 'engines.enabled' AND json_valid(value) AND json_type(value, '$."local-claude"') IS NOT NULL;
