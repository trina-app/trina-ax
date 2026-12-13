// The phone app's link files (server/src/routes/app-links.ts): public on purpose, the same for everyone, and they say
// nothing about the team. Checked in tests/unit/app-links.test.ts (signed out, no cookie, JSON, no redirect).
// `/.well-known/webauthn` is a fixed 404 for everyone (no WebAuthn related origins: no other origin may use this host as
// its passkey relying party, auth/passkeys.ts); checked in the same file.
export const APP_LINKS_RAW_COVERED = ["RAW GET '/.well-known/apple-app-site-association'", "RAW GET '/.well-known/assetlinks.json'", "RAW GET '/.well-known/webauthn'"]
