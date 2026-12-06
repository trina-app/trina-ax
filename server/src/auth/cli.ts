// Server-side account CLI (run on the server Mac; access to the Mac is the trust anchor, tab 4 "비밀번호 재설정").
//
//   bun server/src/auth/cli.ts status
//   bun server/src/auth/cli.ts create-owner --username kim --name "Kim" --team "Acme" [--locale en|ko|id|ja|es] < password
//   bun server/src/auth/cli.ts reset-link [--username kim]      one-time link (24 h) for the owner or the named member
//   bun server/src/auth/cli.ts list-owners                      the owner account(s): username, name, status
//
// Uses the same config as the server (--config / MYCEL_* env). The password is read from stdin, never from argv.
// Installed server: bundled as server/src/account.js and run through root/mycel-account (scripts/macos/account.sh), so a
// Mac administrator (sudo) can recover the owner without email: the local admin password is the proof.
import { notifySignInChange } from '../notifications/service'
import { PRODUCT } from '@mycel/shared'
import { DEFAULT_LOCALE, Locale, PersonName, Username } from '@mycel/shared/api'
import { loadAppConfig, type AppConfig } from '../app-config'
import { createContext, type AppContext } from '../context'
import { openDb } from '../db'
import { silentLogger } from '../log'
import path from 'node:path'
import { bootstrapOwner, createResetLink, setupStatus, userCount } from './accounts'
import { getTeamSettings } from '../admin/settings'
import { passwordProblem } from './passwords'
import { authOf, installAuth } from './service'
import { resetMfa } from './mfa'
import { audit } from '../admin/audit'
import { getUserByUsername } from './users'
import { resetLinkRefused } from '../admin/handover'

/** `code`: the process exit code (2, a refused request; 3, owner_recovery_locked, as admin.js reset-link/mfa-reset). */
export class CliError extends Error {
  constructor(message: string, readonly code = 2) { super(message) }
}
const RECOVERY_LOCKED = 'owner_recovery_locked: the team changed hands; owners and admins get no reset link or authenticator reset until the new owner claims recovery'

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}

export function openCliContext(cfg: AppConfig): AppContext {
  const db = openDb(path.join(cfg.dataDir, 'app.db'))
  const ctx = createContext({ config: cfg, db, log: silentLogger })
  ctx.onClose(() => db.close())
  installAuth(ctx)
  return ctx
}

/** Returns the text to print. Throws CliError for user mistakes. */
export async function runCli(argv: string[], o: { config?: AppConfig; stdin?: () => Promise<string> } = {}): Promise<string> {
  const cmd = argv[0]
  const cfg = o.config ?? loadAppConfig({ argv: argv.slice(1) })
  const ctx = openCliContext(cfg)
  try {
    switch (cmd) {
      case 'status': {
        const s = setupStatus(ctx)
        // the Mac's own CLI may name the team (the public setup status no longer does)
        return s.needed ? 'setup needed: no account yet (run create-owner, or open the setup page)' : `team "${getTeamSettings(ctx.db).teamName}" is set up (${userCount(ctx.db)} accounts)`
      }
      case 'create-owner': {
        const username = Username.safeParse(arg(argv, 'username'))
        const name = PersonName.safeParse(arg(argv, 'name'))
        const team = arg(argv, 'team')?.trim()
        const locale = Locale.safeParse(arg(argv, 'locale') ?? DEFAULT_LOCALE)
        if (!username.success) throw new CliError('--username: letters, digits, ".", "_", "@", "-" (2-64)')
        if (!name.success) throw new CliError('--name: 1-100 characters on one line, no invisible characters')
        if (!team) throw new CliError('--team is required')
        if (!locale.success) throw new CliError(`--locale must be one of ${Locale.options.join(', ')}`)
        if (userCount(ctx.db) > 0) throw new CliError('this team server is already set up')
        const pw = ((await (o.stdin ?? readStdin)()) ?? '').replace(/\r?\n$/, '')
        const problem = passwordProblem(pw, { username: username.data })
        if (problem) throw new CliError(`password: ${problem}`)
        const id = await bootstrapOwner(ctx, { username: username.data, name: name.data, credential: { password: pw }, teamName: team, locale: locale.data })
        return `owner "${username.data}" created (id ${id}); team "${team}"`
      }
      case 'reset-link': {
        const u = arg(argv, 'username')
        const row = u
          ? getUserByUsername(ctx.db, u)
          : (ctx.db.query("SELECT username FROM users WHERE role = 'owner' AND deleted_at IS NULL ORDER BY (status = 'active') DESC, created_at LIMIT 1").get() as { username: string } | null)
        const user = row ? getUserByUsername(ctx.db, row.username) : null
        if (!user) throw new CliError(u ? `no account "${u}"` : 'no owner yet (run create-owner)')
        if (user.status !== 'active') throw new CliError(`account "${user.username}" is disabled`)
        // a hosted handover's recovery lock (admin/handover.ts): no link for an owner or an admin until the claim
        if (resetLinkRefused(ctx.db, user)) throw new CliError(RECOVERY_LOCKED, 3)
        const base = cfg.publicOrigins[0] ?? `http://localhost:${cfg.listen.port}`
        const link = createResetLink(ctx, user.id, null, base)
        return `one-time password reset link for "${user.username}" (valid until ${link.expiresAt}):\n${link.url}`
      }
      case 'mfa-reset': {
        // a lost authenticator and lost recovery codes (auth/mfa.ts): whoever runs the server removes it; the person adds
        // a new one at the next sign-in. Their sign-ins end, so nobody keeps a verified session with the old one.
        const u = arg(argv, 'username')
        if (!u) throw new CliError('--username is required')
        const user = getUserByUsername(ctx.db, u)
        if (!user) throw new CliError(`no account "${u}"`)
        // the same lock as reset-link: removing an owner's or admin's authenticator is a second way back in
        if (resetLinkRefused(ctx.db, user)) throw new CliError(RECOVERY_LOCKED, 3)
        const had = resetMfa(ctx.db, user.id)
        authOf(ctx).endUserSessions(user.id, 'logout')
        audit(ctx.db, { actor: null, action: 'auth.mfa_reset', target: user.id, detail: { via: 'cli' } })
        notifySignInChange(ctx, user.id, null, 'signin_mfa_reset', { alsoTarget: true, owners: true })
        return had ? `authenticator removed for "${user.username}"; they add a new one at their next sign-in` : `"${user.username}" had no authenticator; their sign-ins were ended`
      }
      case 'list-owners': {
        const rows = ctx.db.query("SELECT username, name, status FROM users WHERE role = 'owner' AND deleted_at IS NULL ORDER BY created_at").all() as { username: string; name: string; status: string }[]
        if (!rows.length) return 'no owner yet (run create-owner, or open the setup page)'
        return rows.map((r) => `${r.username}\t${r.name}\t${r.status}`).join('\n')
      }
      default:
        throw new CliError(`usage: ${PRODUCT.id}-account status | list-owners | create-owner --username U --name N --team T [--locale en|ko|id|ja|es] < password | reset-link [--username U] | mfa-reset --username U`)
    }
  } finally {
    await ctx.close()
  }
}

async function readStdin(): Promise<string> {
  return await new Response(Bun.stdin.stream()).text()
}

if (import.meta.main) {
  try {
    console.log(await runCli(process.argv.slice(2)))
  } catch (e) {
    console.error(e instanceof CliError ? e.message : (e as Error).stack ?? String(e))
    process.exit(e instanceof CliError ? e.code : 1)
  }
}
