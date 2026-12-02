- Owners and admins now confirm each sign-in with a code from an authenticator app (Google Authenticator, Microsoft
  Authenticator, 1Password and the like). The first sign-in after the update shows a QR code to add it and ten
  recovery codes to keep. Until the code is entered, nothing else opens. A lost phone and lost recovery codes: an
  owner resets it (with their password), or on the server `mycel-account mfa-reset --username U`. A Chrome profile
  linked before the update is linked once more, and MCP connectors approved before are approved again for group tools.
- A temporary password now works for 48 hours instead of 7 days, and one an admin types needs letters and digits.
  The first-run setup code is renewed after 48 hours.
- Programs and scripts (.exe, .msi, .bat, .ps1, .vbs, .jar and the like, or any Windows, Linux or macOS program
  whatever its name) are refused as uploads and as a new file name (rename, copy, save), and a picture, PDF or Office
  file that is really a web page is refused.
- The desktop app's e-mail sign-in takes the new 6-character codes of letters and digits (6-digit codes still work),
  and asks for the authenticator app's code when the account console needs it; an account without an authenticator
  is sent to sign in once in the browser to set it up.
