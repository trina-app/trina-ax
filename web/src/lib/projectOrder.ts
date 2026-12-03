// One order for the projects (QA audit 12-02 #64: the Projects list beside the rail went by recent activity, the
// cards on the Projects page by name): the newest activity in the project first (a chat's message, an answer), then
// the newest made, then by id so the order never jumps. Both lists use it (panels/ProjectsPanel.tsx, pages/Projects.tsx).
import type { Project } from '@mycel/shared/api'

/** `lastActivity`: a project's newest activity (useGroupsRead().groups.projectActivity), '' when none is known */
export function byRecentActivity<P extends Pick<Project, 'id' | 'createdAt'>>(list: readonly P[], lastActivity: (id: string) => string | undefined): P[] {
  const at = (p: P) => lastActivity(p.id) ?? ''
  return [...list].sort((a, b) => at(b).localeCompare(at(a)) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
}
