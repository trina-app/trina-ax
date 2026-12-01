-- Component B: a chat whose first message came from ⌘K "Ask Trina" (docs/decisions/20261130-past-chat-search.md, QA
-- 2026-12-01): search_chats leaves it out while that question is its only one, so a find-a-chat ask never comes back as
-- a hit itself. Additive only.
ALTER TABLE chats ADD COLUMN from_search INTEGER NOT NULL DEFAULT 0;
