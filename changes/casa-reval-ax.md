- Owners and admins now confirm each sign-in with a code from an authenticator app (Google Authenticator, Microsoft
  Authenticator, 1Password and the like). The first sign-in after the update shows a QR code to add it and ten
  recovery codes to keep. Until the code is entered, admin and owner functions are refused. A lost phone and lost
  recovery codes: the server's `mycel-account mfa-reset --username U`.
- A temporary password now works for 48 hours instead of 7 days, and one an admin types needs letters and digits.
  The first-run setup code is renewed after 48 hours.
- Uploads of programs and scripts (.exe, .msi, .bat, .ps1, .vbs, .jar and the like, or any Windows, Linux or macOS
  program whatever its name) are refused, and a picture, PDF or Office file that is really a web page or markup is
  refused. Voice input takes sound and video files only.
- The desktop app's e-mail sign-in code field takes the new 6-character codes of letters and digits (the 6-digit
  codes still work).
