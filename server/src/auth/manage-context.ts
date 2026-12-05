// Who may MANAGE in the work being done now (docs/decisions/20261205-admin-step-up-mfa.md, review 2 finding 2): the
// administrative interface needs a stepped-up sign-in (auth/mfa.ts canManage), also where management happens inside the
// server rather than at an admin endpoint (a project's members changed from a chat card, a managed folder moved, a team
// connection changed, a skill approved). Every principal the files service builds (files/service.ts principal) carries
// `manage` from here, and the management checks read it (policy/access.ts isManager), never the role alone:
//  - an HTTP request runs inside its caller's answer (http/middleware.ts session: canManage(auth));
//  - an AI tool call runs inside its turn's requesting sign-in, read live at each call (chat/turn.ts runAsCall:
//    auth/mfa.ts sessionCanManage);
//  - anything else (a scheduled run, a turn nobody asked from a sign-in, a start-up recovery) has none: it never manages,
//    except where the step-up is off on this server (FileService.manageDefault).
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Database } from 'bun:sqlite'

interface Managing { userId: string; manage: boolean; live: boolean }
const store = new AsyncLocalStorage<Managing>()

/** Run `fn` with `userId` managing (or not), for as long as `fn` runs: once it settles the context is spent, so a timer,
 * a loop or a service a request happened to start (they keep the async context they were made in) never manages with
 * it later (review of #1094 finding 5). Such a start also runs outside the store (runUnmanaged). */
export async function runManaging<T>(m: { userId: string; manage: boolean }, fn: () => T | Promise<T>): Promise<T> {
  const live: Managing = { ...m, live: true }
  try { return await store.run(live, fn) } finally { live.live = false }
}

/** Run `fn` outside any managing context (a long-lived loop or timer started from inside a request). */
export function runUnmanaged<T>(fn: () => T): T { return store.exit(fn) }

/** whether `userId` may manage in the work being done now: true or false when it runs for them, undefined otherwise */
export function managingNow(userId: string): boolean | undefined {
  const m = store.getStore()
  return m && m.live && m.userId === userId ? m.manage : undefined
}

/** For code that holds a person's id and role rather than a principal: an owner or admin who may manage in the work being
 * done now (else, outside any request or turn of theirs, only where the step-up is off: FileService.manageDefault). */
export function mayManageNow(ctx: { files: { manageDefault: () => boolean } }, userId: string, role: string): boolean {
  if (role !== 'owner' && role !== 'admin') return false
  return managingNow(userId) ?? ctx.files.manageDefault()
}

/** Per database (one per team server; tests make many): whether a principal built outside any request or turn of its
 * person may manage. The app sets it to "the step-up is off on this server" (server/src/context.ts: auth/mfa.ts mfaOff);
 * false until then. */
const defaults = new WeakMap<Database, () => boolean>()
export function setManageDefault(db: Database, fn: () => boolean): void { defaults.set(db, fn) }

/** `manage` of a principal of this person built now (policy/access.ts loadPrincipal: every principal, whoever builds it) */
export function manageFor(db: Database, userId: string): boolean {
  return managingNow(userId) ?? defaults.get(db)?.() ?? false
}
