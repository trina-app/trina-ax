-- min_compatible_reader: 1
-- Component B: which device a message came from, and an app on the computer's state per device
-- (docs/decisions/20261201-device-facts-phase0.md).
-- turns.device: the device facts of the window the turn was sent from (shared/src/device.ts DeviceFacts as JSON: kind,
-- system, app version, a plain name, the computer's random id). Display facts the next message of the same person in the
-- chat compares with ("the device changed"); never an access decision.
-- integration_device_state: an app on the computer (integrations.local_app) as each of its owner's devices last found
-- it. A check or call on one computer writes only its own row, so a failure on Windows no longer turns the Mac's
-- "Connected" into "not installed". device_key: "c:<computer id>" from a desktop app that says it, else "os:<system>".
-- 704: 703 is the highest number on dev. Additive only (reader 1): an older build ignores both.
ALTER TABLE turns ADD COLUMN device TEXT;
CREATE TABLE integration_device_state (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  device_key TEXT NOT NULL,
  device_name TEXT NOT NULL,
  os TEXT,
  status TEXT NOT NULL CHECK(status IN ('connected','error','needs_auth')),
  reason TEXT,
  checked_at TEXT NOT NULL,
  PRIMARY KEY (integration_id, device_key)
);
