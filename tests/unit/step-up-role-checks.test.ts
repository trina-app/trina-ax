// Management needs a stepped-up sign-in (docs/decisions/20261205-admin-step-up-mfa.md, review 2 finding 2): in server
// code the check is auth/mfa.ts canManage (a request) or policy/access.ts isManager (a principal), never the role alone.
// Raw owner/admin role checks stay only where they are data reach (policy/access.ts isStaff), display, audiences or role
// bookkeeping, or behind an admin endpoint that enforceAuth already guards. This pins how many each file has: a new
// one fails here until it is a canManage / isManager check, or a reviewed data-reach or display use counted below.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'bun:test'
import { WELCOME_KEY } from '../../server/src/onboarding/welcome-open'
import { WELCOME_SETTING } from '../../server/src/onboarding/welcome'

const ROLE_CHECK = /role === '(owner|admin)'|role !== '(owner|admin)'|isAdmin\(|isTeamAdmin\(|isAdminRole\(|isStaff\(/g

/** reviewed raw role checks per file (2026-12-05): data reach, display, audiences, role bookkeeping, admin endpoints */
const ALLOWED: Record<string, number> = {
  'admin/engine-choice.ts': 4,
  'admin/handover-notices.ts': 1,
  'admin/handover.ts': 3,
  'admin/users.ts': 17,
  'auth/accounts.ts': 10,
  'auth/deletion-requests.ts': 4,
  'auth/google-login.ts': 2,
  'auth/guest-invites.ts': 2,
  'auth/manage-context.ts': 2,
  'auth/mfa.ts': 6,
  'auth/team-links.ts': 2,
  'chat/access-requests.ts': 1,
  'chat/app-map.ts': 2,
  'chat/connect-service.ts': 16,
  // a paste card's "Everyone" and team scope: the role read with mayManageNow, as connect-service.ts does
  'chat/connect-paste.ts': 5,
  'chat/folder-access-tool.ts': 3,
  // Both department checks follow needsStepUp (at the call and on yes); the role selects the member's admin request.
  'chat/group-tools.ts': 2,
  'chat/old-projects.ts': 2,
  'chat/people-share.ts': 6,
  'chat/post-to-room.ts': 1,
  'chat/project-access.ts': 9,
  'chat/project-members.ts': 9,
  'chat/projects.ts': 4,
  'chat/reconnect-card.ts': 1,
  'chat/share-folder.ts': 3,
  'chat/share-with-person.ts': 4,
  'chat/side-room.ts': 2,
  'chat/situation.ts': 11,
  'chat/skills.ts': 1,
  'chat/tools.ts': 4,
  'chat/turn.ts': 2,
  'connectors/remote-mcp/groups.ts': 2,
  'connectors/remote-mcp/oauth.ts': 2,
  'connectors/remote-mcp/share.ts': 2,
  'connectors/remote-mcp/tools.ts': 5,
  'credentials/access.ts': 2,
  'credentials/login.ts': 2,
  'credentials/service.ts': 2,
  'credentials/store.ts': 1,
  'files/access-routes.ts': 2,
  'files/service.ts': 1,
  // +1 forGroup: offer eligibility only; staff act themselves. The member's request grants nothing.
  'files/share-fixes.ts': 5,
  'files/share-undo.ts': 1,
  'files/shares.ts': 5,
  'http/route.ts': 3,
  'integrations/connections/requests.ts': 2,
  'integrations/connections/service.ts': 5, // +1 2026-12-06 createProgram: the refusal's wording after mayManageNow (as manageable)
  'integrations/connections/store.ts': 4,
  'integrations/connections/templates.ts': 5,
  'integrations/connections/tools.ts': 1,
  'integrations/google-apps/service.ts': 1,
  'notifications/service.ts': 4,
  // the owner-only Welcome setup window narrows the step-up exception (it never grants management by itself)
  'onboarding/welcome-open.ts': 1,
  'onboarding/member-welcome.ts': 7,
  'onboarding/skill-draft.ts': 2,
  'onboarding/team-files.ts': 2,
  'policy/access.ts': 12,
  'policy/convert-additive.ts': 2,
  'policy/legacy-deepest.ts': 2,
  'rooms/file-moves.ts': 2,
  'rooms/reader.ts': 5,
  'rooms/service.ts': 2,
  'routes/admin.ts': 8,
  'routes/chats.ts': 9,
  'routes/credentials.ts': 8,
  'routes/dev-env.ts': 5,
  'routes/jobs.ts': 1,
  'routes/onboarding-packs.ts': 1,
  'routes/slack.ts': 1,
  'routes/system.ts': 3,
  'skills/folder-actions.ts': 2,
  'skills/managers.ts': 2,
  'skills/move.ts': 2,
  'skills/share.ts': 2,
  'system/managed.ts': 3,
  // display: the GitHub-mode repository's name is shown to its setter, the owner and admins (folder sync, 12-06)
  'sync/github.ts': 4,
  'team-files/service.ts': 14,
}

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? files(p) : /\.tsx?$/.test(e.name) ? [p] : []
  })
}

describe('management checks use canManage / isManager, not the role alone', () => {
  test('no new raw owner/admin role check in server/src', () => {
    const root = path.join(import.meta.dir, '../../server/src')
    const found: Record<string, number> = {}
    for (const f of files(root)) {
      const n = (fs.readFileSync(f, 'utf8').match(ROLE_CHECK) ?? []).length
      if (n) found[path.relative(root, f).split(path.sep).join('/')] = n
    }
    const over = Object.entries(found).filter(([f, n]) => n > (ALLOWED[f] ?? 0)).map(([f, n]) => `${f}: ${n} (allowed ${ALLOWED[f] ?? 0})`)
    expect(over).toEqual([])
  })
  test('the Welcome setup window reads the Welcome row\'s own key', () => {
    expect(WELCOME_KEY).toBe(WELCOME_SETTING)
  })
})
