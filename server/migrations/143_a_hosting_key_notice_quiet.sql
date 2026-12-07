-- min_compatible_reader: 1
-- Component A: the hosting service's copy of the AI connections' key (admin.js credentials-escrow-out) no longer gives
-- the owners an Inbox notice (launch QA 2026-12-07, docs/decisions/20261207-key-escrow-no-bell.md): the control plane
-- takes it from every hosted team on day one, so a brand-new team found one unread, alarming notice. The activity log
-- line hosting.key_escrow stays. Notices made before this build are hidden the way a muted notice is (suppressed rows
-- are not listed or counted); no row is deleted. Data only (reader 1): an older build reads the column as it always did.
-- Numbered 143: 142 (a_shared_subscriptions_keep) is the highest A migration on dev.
UPDATE hosting_notices SET suppressed = 1 WHERE event_type = 'hosting.key_copied' AND suppressed = 0;
