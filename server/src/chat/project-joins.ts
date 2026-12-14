// Who started to see a team project (docs/DECISIONS.md "Project contents only for members"): every change that lets
// someone read a project in projects/ (an owner or admin adding themselves, someone added to one of its groups, a new
// account made in one of its groups, a change of its members) leaves an audit row `project.member_gained` (the
// project, the person, how: `via`, and `self` when they did it themselves) and one quiet inbox notice to the project's
// members, "{who} joined '{name}'" (notifications/service.ts project.joined). So nobody, an admin included, reads a
// project without its members being told and the activity log saying so (security review M5). The person's scheduled
// tasks paused for not seeing it start again.
import type { Database } from 'bun:sqlite'
import type { AppContext } from '../context'
import { audit } from '../admin/audit'
import { atLeast, inProjectZone, RuleSet, type Principal } from '../policy/access'
import { notificationsOf } from '../notifications/service'
import { getChatRuntime } from './runtime'

/** The quiet notice to a project's people when who is in it changed (its message: the ids of the changed projects the
 * person reads, comma-separated; web store/live.ts). */
export const PROJECT_PEOPLE_CHANGED = 'project_people_changed'

/** What projectJoins compares: the active people (with groups) and the rules, as admin/folders.ts captureState holds them. */
export interface JoinState { principals: readonly Principal[]; rules: RuleSet }

/**
 * Record who started to read each live team project in projects/ between `before` (null: nobody read anything, a new
 * account) and `after`. `by.actor`: who made the change; `by.via`: what it was (project, group, account, role, rules).
 * Never throws: the change is saved already.
 */
export function projectJoins(ctx: AppContext, before: JoinState | null, after: JoinState, by: { actor: string | null; via: string; only?: ReadonlySet<string> }): void {
  try {
    // projects in place, and those whose folder is in the trash (not purged): judged as if their folder were back (its
    // parked rules at its old path), so a join made while it is in the trash is recorded then, not lost at the restore
    // (security review M1)
    const projects = ctx.db.query(`SELECT p.id, p.name, p.folder_path, t.original_path, t.storage_path FROM projects p
      LEFT JOIN trash_items t ON t.id = p.trashed_with AND t.restored_at IS NULL
      WHERE p.folder_path LIKE 'projects/%' AND (p.trashed_with IS NULL OR t.id IS NOT NULL)`).all() as { id: string; name: string; folder_path: string; original_path: string | null; storage_path: string | null }[]
    // each person who reads a project whose people changed: those projects' ids (one notice each, below)
    const peopleChanged = new Map<string, string[]>()
    for (const pr of projects) {
      const segs = pr.folder_path.split('/')
      if (segs.length !== 2 || !inProjectZone(segs)) continue
      const inPlace = (s: JoinState): RuleSet => (pr.storage_path && pr.original_path ? s.rules.parkedInPlace(pr.storage_path, pr.original_path) : s.rules)
      const sets = new Map<JoinState, RuleSet>()
      const reads = (s: JoinState, p: Principal) => { let r = sets.get(s); if (!r) sets.set(s, (r = inPlace(s))); return atLeast(r.access(p, segs), 'read') }
      const was = new Set(before ? before.principals.filter((p) => reads(before, p)).map((p) => p.id) : [])
      const now = after.principals.filter((p) => reads(after, p))
      const gained = now.filter((p) => !was.has(p.id) && (!by.only || by.only.has(p.id)))
      // who stopped reading it (still an active account): one audit row each, `project.member_lost`, so their old link
      // to it or to one of its shared chats can say "You're no longer a member" (noLongerMember below; QA TC-1067)
      const nowIds = new Set(now.map((p) => p.id))
      for (const id of was) {
        if (nowIds.has(id) || (by.only && !by.only.has(id)) || !after.principals.some((p) => p.id === id)) continue
        audit(ctx.db, { actor: by.actor, action: 'project.member_lost', target: pr.id, detail: { projectId: pr.id, userId: id, name: pr.name, via: by.via, ...(by.actor === id ? { self: true } : {}) } })
      }
      // who reads it changed (someone joined or left, a guest accepted their invite): every window of its people now
      // reads its people again (the member list, "Includes 1 guest"), quietly; the notice names the project only, and
      // only to people who see it
      if (now.some((p) => !was.has(p.id)) || [...was].some((id) => !nowIds.has(id))) {
        for (const m of now) { let l = peopleChanged.get(m.id); if (!l) peopleChanged.set(m.id, (l = [])); l.push(pr.id) }
      }
      if (!gained.length) continue
      for (const g of gained) {
        // (the project's name as it was: the person's own "added you to '<name>'" notice keeps naming it after they stop
        // seeing it, QA 12-11; the name they were let in to see, never a later rename)
        const id = audit(ctx.db, { actor: by.actor, action: 'project.member_gained', target: pr.id, detail: { projectId: pr.id, userId: g.id, name: pr.name, via: by.via, ...(by.actor === g.id ? { self: true } : {}) } })
        // their scheduled tasks that paused because they did not see it start again (chat/schedules.ts resumeForProject)
        try { getChatRuntime(ctx).schedules.resumeForProject(g.id, pr.id) } catch (e) { ctx.log.warn('paused project tasks not resumed', { err: e }) }
        // the person themselves when someone else let them in (QA TC-r2u-03: added to a project, told nothing): the same
        // notice, read as "<actor> added you to '<project>'" (notifications/service.ts); never for their own change or a
        // change nobody made (a server job), nor for a new or re-enabled account (its first look shows its projects)
        if (by.actor && by.actor !== g.id && by.via !== 'account') {
          try { notificationsOf(ctx).projectJoined(g.id, String(id)) } catch { ctx.log.warn('project added notice failed') }
        }
        // its members (who saw it before; not the person, not who made the change: they know)
        for (const m of now) {
          if (m.id === g.id || m.id === by.actor || !was.has(m.id)) continue
          try { notificationsOf(ctx).projectJoined(m.id, String(id)) } catch { ctx.log.warn('project join notice failed') }
        }
      }
    }
    // only open windows (publishEach: nothing is kept for someone with none), one notice per person naming every
    // changed project they read, comma-separated
    if (peopleChanged.size) ctx.services.realtime.publishEach((to) => {
      const ids = peopleChanged.get(to)
      return ids ? { type: 'notice', data: { level: 'info', code: PROJECT_PEOPLE_CHANGED, message: ids.join(',') } } : null
    })
  } catch (e) { ctx.log.warn('project joins not recorded', { err: e }) }
}

/** A new account (made by an admin, from an invite or the team link) that sees team projects through its groups: the
 * same trail as any other join. Call after the account and its groups are written. */
export function projectJoinsOfNewAccount(ctx: AppContext, userId: string, actor: string | null, now: JoinState): void {
  projectJoins(ctx, { principals: now.principals.filter((p) => p.id !== userId), rules: now.rules }, now, { actor, via: 'account', only: new Set([userId]) })
}

/**
 * A team project `userId` read once and does not read now: its name, for the one sentence their old link to it (or to
 * one of its shared chats they saw) shows, "You're no longer a member of <project>" (QA TC-1067). Only when the latest
 * of their `project.member_gained` / `project.member_lost` rows for it is a loss (`at`: when), so it tells them nothing
 * they did not know: the project's name AS IT WAS when they lost it (stored in that row; never its current name, which
 * would tell them every later rename: security review of #768) and that they were in it. Null otherwise (never a
 * member, back in it since, the project gone, a row without a name, or the trail gone): the generic not-found.
 */
export function noLongerMember(db: Database, projectId: string, userId: string): { name: string; at: string } | null {
  try {
    // the projects join only checks that the project still exists; the name is the row's own
    const row = db.query(`SELECT a.action, a.at, json_extract(a.detail, '$.name') AS name FROM audit_log a JOIN projects p ON p.id = a.target
      WHERE a.target = ? AND a.action IN ('project.member_gained', 'project.member_lost') AND json_valid(a.detail)
      AND json_extract(a.detail, '$.userId') = ? ORDER BY a.id DESC LIMIT 1`).get(projectId, userId) as { action: string; at: string; name: unknown } | null
    return row && row.action === 'project.member_lost' && typeof row.name === 'string' && row.name ? { name: row.name, at: row.at } : null
  } catch { return null }
}
