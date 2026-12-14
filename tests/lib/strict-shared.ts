// For a test file whose subject is the strict shared-chat rules (the read card, the one-time notices, a card for every
// connector change, Auto off): every chat made from now on counts as one another person wrote in (chats.not_solo_at),
// so a chat only its first person wrote in does not follow the private-chat rules there
// (server/src/chat/solo-chat.ts; docs/decisions/20261210-solo-project-chat-private-rules.md). The solo side itself:
// tests/unit/g-solo-chat.test.ts.
import type { Database } from 'bun:sqlite'

export function strictSharedChats(db: Database): void {
  db.exec(`CREATE TRIGGER IF NOT EXISTS test_strict_shared_chats AFTER INSERT ON chats BEGIN
    UPDATE chats SET not_solo_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
  END`)
}
