// A pasted program as a connector (docs/decisions/20261206-paste-connect.md): what the chat's paste card
// (server/src/chat/connect-paste.ts) and Settings › Connectors' "Paste a command or config" box
// (web/src/components/integrations/PasteProgram.tsx) both make of one stdio item of ./paste.ts: the stored spec (each
// secret argument by its name, never a value), the fields the card asks for, the line people read (each secret as ••••)
// and whether it can only run on a computer. One rule for both, so a program reads and stores the same from either.
import { LocalMcpSpec, localCommandLines, type LocalAppSpec } from '../api/local-apps'
import type { PastedItem } from './paste'

export type PastedProgram = Extract<PastedItem, { type: 'stdio' }>

/** Programs that only run on a computer: the team server's sandbox has no Docker (the plan's D5). */
export const programComputerOnly = (i: Pick<PastedProgram, 'command'>): boolean =>
  /^(docker|podman)$/i.test(i.command.split(/[\\/]/).pop()!.replace(/\.exe$/i, ''))

/** The stored spec of a pasted program (its secret arguments by name, never a value). null: it does not fit one. */
export function programSpec(i: PastedProgram, runsOn: 'computer' | 'server'): LocalAppSpec | null {
  const s = LocalMcpSpec.safeParse({ adapter: 'mcp', command: i.command, args: i.args.map((a) => (typeof a === 'string' ? a : { secret: a.secret, ...(a.prefix ? { prefix: a.prefix } : {}) })), env: i.env, ...(runsOn === 'server' ? { runsOn: 'server' } : {}) })
  return s.success ? s.data : null
}

/** The fields a program asks for: every env value and every secret argument, by name, once each. */
export const programFields = (i: PastedProgram): string[] => [...new Set(i.secrets.filter((f) => f.to === 'env' || f.to === 'arg').map((f) => f.name))]

/** The values the paste itself holds, by field name (an empty value or a placeholder holds none). */
export function programValues(i: PastedProgram): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of i.secrets) if ((f.to === 'env' || f.to === 'arg') && f.value && !(f.name in out)) out[f.name] = f.value
  return out
}

/** The line people read: the command with each secret as •••• (as it runs on the computer; '' when it does not fit). */
export function programLine(i: PastedProgram): string {
  const s = programSpec(i, 'computer')
  return s ? localCommandLines(s)[0]! : ''
}
