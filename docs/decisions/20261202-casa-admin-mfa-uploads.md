# CASA revalidation on team servers: MFA for owners and admins, 48-hour temporary credentials, upload type checks

- Date: 2026-12-02
- Status: accepted (its 3.3.1 sign-in gate superseded by [20261205-admin-step-up-mfa](20261205-admin-step-up-mfa.md))
- Supersedes: the 7-day lifetime of temporary passwords (docs/DECISIONS.md, temporary passwords); uploads of any type
  into team files
- Branch: fix/casa-reval-ax (Google CASA AL1 by TAC Security, results 2026-12-02; the CTO approved fixing all of them)

## 3.3.1: administrative interfaces use MFA

- **Ask:** the tester found that team owners and admins reach the team server's administration with a password (or a
  Google sign-in) alone.
- **Rule:** every owner and admin has a second factor, an authenticator app (TOTP, RFC 6238: HMAC-SHA1, 30-second
  steps, 6 digits, one step of drift each way, a step once accepted never again). A session of an owner or admin is
  pending until a code is entered in it (`sessions.mfa_at`, migration 136_a). A pending session reaches nothing but
  `/api/me`, the password change, logout and the three code-step endpoints: every other endpoint answers 403
  `forbidden`, `params.reason` `mfa_required` (`server/src/http/route.ts` enforceAuth, the same place as the forced
  password change), the realtime socket closes (`realtime/hub.ts`), app downloads are refused (`routes/downloads.ts`),
  and an MCP connector approved in it gets no `mcp:admin` (`connectors/remote-mcp/oauth.ts` mayGrantAdmin; migration
  136_a takes `mcp:admin` off every connector approved before this build). A Chrome side panel counts as verified only
  when the sign-in that paired its profile was (`chrome_pair_codes.mfa_at` → `chrome_links.mfa_at` → the panel
  session, migration 476_b; a pending sign-in cannot pair; a link from before asks for a new pairing). So the
  admin functions that live in member-level endpoints (team connections, skill managers, project and room powers)
  are covered as well. How the person signed in does not matter (password, Google,
  invite, the desktop or phone app's codes). The web app (also inside the desktop and phone apps) shows only the code
  step until then: the first time a QR code, the key to type, a code to confirm, and ten recovery codes shown once.
  - The secret: 20 random bytes, AES-256-GCM sealed with the server's credentials key `<secrets>/credentials.key`
    (0600, never in the database or its backups), bound to the person's id and kind `totp`. So it is escrowed and
    restored with the hosted server's credentials (credentials-escrow-out, mycel-enroll restore) and encrypted again
    by credentials-rekey. A secret the key no longer opens is "broken": `Me.session.mfa.broken`, the app says the
    authenticator must be reset, and a code is answered 409 `mfa_broken`, never "wrong code".
  - Recovery codes: ten, 10 characters each, only their SHA-256 stored, each used once.
  - Wrong codes count on the person's re-check limit (the same counter as a wrong password at a re-check) and are
    audited (`auth.mfa_failed`); `auth.mfa_enrol_started`, `auth.mfa_enrolled`, `auth.mfa_verified` (`method` totp or
    recovery) and `auth.mfa_reset` record the rest.
  - Lost phone and codes, or a broken secret: an owner (verified, with the password again) resets it
    (`POST /api/admin/users/:id/mfa-reset`); on the server `mycel-account mfa-reset --username U`; the hosting service
    through the tenant command `mfa-reset` (`mycel-ctl mfa-reset --json --username U`, contract in
    `shared/src/cloud-protocol/tenant-commands.ts`). Each removes it and ends the person's sessions; the next sign-in
    enrols again.
  - A member made owner or admin is asked at their next request to an admin endpoint.
- **Left out:** a demo server (MYCEL_DEMO: fictional people, a public password, no real data); a developer's own local
  server with `MYCEL_DEV_NO_MFA=1` (`bun run demo`, `bun run ai:scenarios`; only in dev mode, listening on this computer
  only, outside office mode, without TLS: `devNoMfa`). Members and guests (no administration). WebAuthn/passkeys (later).
- **Why TOTP:** it works offline on the self-installed and office servers, with no SMS or e-mail provider, and every
  common authenticator app reads it.

## 1.1.2: system-generated initial passwords and activation codes

- **Ask:** initial passwords and activation codes have letters and numbers, at least 6 characters, are valid at most
  48 hours and cannot become a permanent credential.
- **Rule:**
  - A temporary password (admin "add member" or "new temporary password") is valid 48 hours, was 7 days
    (`TEMP_PASSWORD_TTL_HOURS`; migration 136_a cuts one set before to 48 hours from the update). The one the server
    makes is a word and four digits (8-11 characters); one the admin types must also have a letter and a digit. It is
    one-time as before: the person must set their own password at the first sign-in (`must_change_password`), the
    temporary sign-in lives one hour, and 50 wrong tries void it.
  - The first-run setup token in `<data>/setup-token` (made by the server at its first start, or written by the
    hosting service at enrollment and by `mycel-ctl setup-token-rotate`) is valid 48 hours from when it was written
    (the file's time), checked by the team server itself at start and before every setup check
    (`auth/accounts.ts` refreshSetupToken): a hosted server that slept through the service's rotation still refuses
    the old one, and a rotation written while the server runs replaces the one it read at start at once. After 48 hours
    a new random token nobody was told replaces it (file and the installer's copy `<base>/setup/code`); the hosting
    service rotates again to get a valid one. Spent at setup. A token the operator gives in `MYCEL_SETUP_TOKEN` is
    theirs and is left alone.
  - Already within the rule: the desktop app's sign-in codes (32 random bytes, 3 minutes, once), reset links (32
    bytes, 24 hours, once), invite links, the hosting console's owner claim (32 bytes, 30 minutes, once).
  - The account console's e-mail sign-in code (trina-cloud #235) is 6 letters and digits. The shared contract
    (`shared/src/cloud-protocol/owner-claim.ts`, byte-identical to trina-cloud's mirror
    `src/vendor/public/cloud-protocol/owner-claim.ts` at #235 head 01a05322) has `APP_EMAIL_CODE_RE = /^[A-Za-z0-9]{6}$/`,
    so the older 6-digit codes still match and the order of the deploys does not matter. The desktop app's code field
    takes letters (`desktop/src/ui/create.ts`; spaces and dashes are dropped before sending, `desktop/src/main/create-team.ts`).
  - The same contract carries the console's second factor for the app's e-mail sign-in (CASA 3.3.1 on the console):
    an optional `mfaCode` (`APP_MFA_CODE_RE`, 6 digits) and the answers `mfa_required` (403), `mfa_setup_required`
    (403) and `mfa_invalid` (400). The desktop app asks for the authenticator code on `mfa_required` and sends the
    verify again with both codes; on `mfa_setup_required` it says to sign in once in the browser (`/app/connect`,
    where the console sets the authenticator up) and offers that button.

## 5.2.1: malicious file uploads

- **Ask:** describe the file-type validation of every upload surface; team files took any type.
- **Rule:** one check, `server/src/uploads/file-type.ts`, on the bytes as they arrived and before a file is put
  anywhere:
  1. a denylist of extensions that run when opened (Windows programs and libraries, installers, script host files,
     shortcuts, `.reg`, Java programs). Only the last extension decides, as on the computer that opens it
     (`acme.com.pdf` is kept). The same name rule runs where a person names a file in the team's files: a move or
     rename to another extension, a copy, the editor's save (`routes/files.ts`), so a file cannot come in as `.txt`
     and be renamed;
  2. content sniffing of the first 4 KiB: a native program (Windows PE, Linux ELF, macOS Mach-O; a universal binary
     told from a Java class file by its architecture count) is refused whatever its name;
  3. a file named as a type with a fixed signature (PNG, JPEG, GIF, WebP, PDF, ZIP, DOCX/XLSX/PPTX, HWPX) that is
     really markup (HTML, SVG, XML) is refused: a page disguised as a picture or a document;
  4. voice input: a page is refused, the rest goes to the sound decoder (it reads only sound and video) and is deleted
     after; nothing of it is kept or served.

  | Upload surface | Endpoint | Where the check runs | Accepts |
  |---|---|---|---|
  | Team files (Files screen) | `POST /api/files/upload` | `http/route.ts` multipart, before the handler | any data file; 1-3 above |
  | Chat attachments | `POST /api/uploads` | same | same |
  | Room files | `POST /api/rooms/:id/files` | same | same |
  | Voice input | `POST /api/transcribe`, `POST /api/transcribe/piece` | same (`AUDIO_UPLOADS` in `http/route.ts`) | 1-2, no page; decoded as sound, then deleted |
  | Plugin inspection (admin) | `POST /api/admin/plugins/inspect` | same; then the signed-package check | `.trinaplugin` signed archives |
  | Chunked uploads (large files to a folder, a chat, a room, voice input) | `POST /api/upload-sessions` and `.../complete` | the name at the start (`uploads/sessions.ts` checkTarget), the assembled file at complete (`finish`); a refused file is deleted | as above for each target |
  | MCP connector (upload links and `upload_file`) | `PUT /connector-uploads/:token`, the `upload_file` tool | `connectors/remote-mcp/upload.ts` placeConnectorUpload | same as team files |
  | Profile photo, team icon, connection and room app icons | `PUT /api/me/avatar`, `/api/admin/team-icon`, ... | decoded where taken | PNG, JPEG, WebP images only |

  Nothing uploaded is run or served as a page: files are stored outside the web root and served with
  Content-Disposition, `X-Content-Type-Options: nosniff` and a sandboxing Content-Security-Policy, a page or script
  type shown inline as text/plain (`team-files/download.ts` streamFile).
- **Why a denylist and not an allowlist for team files:** team files are the team's shared drive (code, documents,
  archives, data of any program); an allowlist would refuse ordinary work files. What can harm a person who opens a
  file, a program or a script host file, is refused.
- **Left out:** antivirus scanning.

## Tests

`tests/unit/a-admin-mfa.test.ts` (RFC 6238 vectors, enrolment, refusal before the code, replay, recovery codes,
rate limit, CLI reset, demo), `tests/unit/a-temp-passwords.test.ts` (48 hours, letters and digits),
`tests/unit/a-setup-token-ttl.test.ts`, `tests/unit/c-upload-file-type.test.ts`.

## Version impact

minor: owners and admins add an authenticator app at their next sign-in.
