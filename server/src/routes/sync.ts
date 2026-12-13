// Route module "sync" (docs/decisions/20261202-folder-sync.md). Implements: SYNC (shared/src/api/sync.ts). Logic:
// server/src/sync/service.ts. The person comes from the session (the desktop app uses the team page's session, with the
// CSRF header); every call finds the chat through chatFor and checks the folder again. Start-up finishes or rolls back
// the sends a crash cut off (server/src/sync/journal.ts) and the history swaps (rewrite.ts); an hourly timer closes text
// conflicts left 24 h (pending.ts).
import fs from 'node:fs'
import { API, type SyncChangesList } from '@mycel/shared/api'
import { HttpError } from '../http/errors'
import { served } from '../http/served-stream'
import { mapErrors } from '../team-files/errors'
import { syncOf } from '../sync/service'
import { recoverJournals } from '../sync/journal'
import { lastUpkeep, recoverRewrites, syncUpkeep } from '../sync/rewrite'
import { zipOut, type ZipOutEntry } from '../system/zip-out'
import type { RouteModule } from './module'
import { dropDeadSyncRoots, dropDeadSyncRootsLocked, sweepSyncOrphans } from '../sync/cleanup'

async function* one(b: Uint8Array): AsyncIterable<Uint8Array> { yield b }

export const syncRoutes: RouteModule = {
  name: 'sync',
  owner: 'C',
  register(kit, ctx) {
    const sync = syncOf(ctx)
    // first: a history swap a crash cut off is finished or undone (sync/rewrite.ts), before any call could make an empty
    // repo in place of a missing one
    try { recoverRewrites(ctx) } catch (e) { ctx.log.warn('folder sync: start-up recovery of history swaps failed', { err: e }) }
    void recoverJournals(ctx).catch((e) => ctx.log.warn('folder sync: start-up recovery failed', { err: e }))
    // text conflicts no one combined in 24 h become conflict copies (server/src/sync/pending.ts), also with no sync call
    const hourly = setInterval(() => { void sync.expireAll().catch((e) => ctx.log.warn('folder sync: closing old conflicts failed', { err: e })) }, 3_600_000)
    hourly.unref?.()
    ctx.onClose(() => clearInterval(hourly))
    // purged linked subfolders, and repos and state caches with no row (a project deleted by an older build): removed
    // (without the lock: only purged ones; moved-out and long-missing ones are dropped at a link, under the lock)
    try { dropDeadSyncRoots(ctx, undefined, { purgedOnly: true }); sweepSyncOrphans(ctx) } catch (e) { ctx.log.warn('folder sync: clean-up of old repos failed', { err: e }) }
    // the full rule (moved out, missing past the grace) under each project's lock: now and once a day
    void dropDeadSyncRootsLocked(ctx)
    // the nightly upkeep (purges, then repack: sync/rewrite.ts) runs after the nightly backup (system/ops.ts); a server
    // whose backup does not run (no disk room, none scheduled) still gets it once a day from here
    const daily = setInterval(() => {
      void dropDeadSyncRootsLocked(ctx)
      if (Date.now() - lastUpkeep(ctx) > 26 * 3600_000) void syncUpkeep(ctx)
    }, 24 * 3600_000)
    daily.unref?.()
    ctx.onClose(() => clearInterval(daily))
    // TeamFiles' own refusals (a managed folder, a path that changed while writing) become their HTTP answers
    kit.handle(API.syncLink, ({ c, auth, body }) => mapErrors(c.get('locale'), () => sync.link(auth.user.id, body.chatId, body.subfolder)))
    kit.handle(API.syncChanges, async ({ c, auth, params, query }) => {
      const { list, read, oids } = await mapErrors(c.get('locale'), () => sync.changes(auth.user.id, params.id, query.chatId, query.since ?? null))
      const now = new Date()
      async function* entries(): AsyncIterable<ZipOutEntry> {
        const head: SyncChangesList = list
        const json = Buffer.from(JSON.stringify(head))
        yield { name: 'changes.json', mtime: now, size: json.length, data: () => one(json) }
        for (const f of list.files) {
          const oid = oids.get(f.path)!
          const bytes = await read(oid)
          yield { name: `files/${f.path}`, mtime: now, size: bytes.length, data: () => one(bytes) }
        }
      }
      const z = zipOut(entries())
      const stream = new ReadableStream<Uint8Array>({
        async pull(c) {
          try { const r = await z.next(); if (r.done) c.close(); else c.enqueue(r.value) } catch (e) { c.error(e) }
        },
        cancel() { void z.return(undefined) },
      })
      // sent by Bun.serve through a direct stream (a cancelled download crashed Bun 1.3.12: http/served-stream.ts)
      return new Response(served(c.req.raw, stream), { status: 200, headers: { 'content-type': 'application/zip', 'cache-control': 'no-store' } })
    })
    kit.handle(API.syncSend, async ({ c, auth, params, body }) => {
      let meta: unknown
      try { meta = JSON.parse(body.fields.meta) } catch { throw new HttpError('validation', undefined, { fields: { 'body.meta': 'not JSON' } }) }
      let zip: Uint8Array
      try { zip = body.file.size ? fs.readFileSync(body.file.path) : new Uint8Array(0) } finally { fs.rmSync(body.file.path, { force: true }) }
      return mapErrors(c.get('locale'), () => sync.send(auth.user.id, params.id, meta, zip, { sendId: body.fields.sendId }))
    })
  },
}
