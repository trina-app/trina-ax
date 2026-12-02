// The key that finds two names that differ only by case, Unicode normalization or width ("Logo.png" and "logo.png",
// "ｆｉｌｅ" and "file"). Moved here from the server's name rules (server/src/policy/names.ts re-exports it), so the
// server and the desktop app compare names the same way. No imports: Bun and Node load this file as it is.

/** Key used to detect siblings that differ only by case / Unicode normalization / width. */
export const foldKey = (name: string) => name.normalize('NFKC').toLowerCase().normalize('NFKC')
