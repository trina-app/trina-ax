// The recovery codes of an owner's or admin's two-step sign-in (server/src/auth/mfa.ts), as the text that Copy puts
// on the clipboard and Download saves: shown once, so the person keeps them outside the app. Plain text, one code a
// line, with the team and the account they sign in to (a sheet found in a drawer says what it is for).

export interface RecoveryCodesSheet {
  /** the first line: what this is ("Trina AX recovery codes"), in the person's language */
  title: string
  team: string
  username: string
  codes: string[]
  /** when they were made (already formatted for the person) */
  made: string
  /** the last line: each code works once */
  note: string
}

export function recoveryCodesText(s: RecoveryCodesSheet): string {
  return [s.title, `${s.team} · ${s.username}`, s.made, '', ...s.codes, '', s.note, ''].join('\n')
}

/** The download's name: the team's host-free name and the account, nothing that could not be a file name. */
export function recoveryCodesFileName(team: string, username: string): string {
  const safe = (v: string) => v.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '').replace(/\s+/g, '-').slice(0, 40)
  return `${[safe(team), safe(username)].filter(Boolean).join('-') || 'account'}-recovery-codes.txt`
}
