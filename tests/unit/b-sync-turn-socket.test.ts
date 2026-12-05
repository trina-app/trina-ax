// The turn-start folder sync is asked only over a window's WebSocket (chat/folder-sync-turn.ts turnSyncWanted; browser
// review of batch 2026-12-05): a desktop window on the long-poll fallback never gets that call (routes/browser.ts filters
// it), so its turns do not wait 10 s for it.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { harness, type Harness } from './a-lib'
import { turnStartSync, turnSyncWanted } from '../../server/src/chat/folder-sync-turn'
import { TERMINAL_BRIDGE_VERSION_SYNC } from '@mycel/shared'

let h: Harness
const CHAT = '01970000-0000-7000-8000-00000000c0a1'
beforeAll(async () => {
  h = await harness('sync-turn-socket')
  // a chat's own synced folder (no project): what makes a turn want the sync
  h.ctx.db.query("INSERT INTO sync_chat_roots (id, chat_id, folder_id, created_at) VALUES ('01970000-0000-7000-8000-00000000c0a2', ?, 'f1', ?)").run(CHAT, new Date().toISOString())
})
afterAll(async () => { await h.close() })

function exec(socket: boolean, calls: string[]) {
  return {
    rt: { db: h.ctx.db, relay: { paneVersion: () => TERMINAL_BRIDGE_VERSION_SYNC, socketOpen: () => socket, call: async (c: { tool: string }) => { calls.push(c.tool); return { ok: true } } } },
    spec: { clientKind: 'desktop', userId: 'u1', chatId: CHAT, turnId: 't1' },
    shared: false, restricted: false, templateRun: false, appWindow: 'window-1', fromSlack: false,
    abort: new AbortController(),
  } as unknown as Parameters<typeof turnStartSync>[0]
}

describe('the turn-start sync and the long-poll fallback', () => {
  test('a window with an open WebSocket is asked', async () => {
    const calls: string[] = []
    expect(turnSyncWanted(exec(true, calls))).toBe(true)
    expect(await turnStartSync(exec(true, calls))).toBe('synced')
    expect(calls).toEqual(['folder_sync'])
  })

  test('a window only on the long-poll is not asked and the turn does not wait', async () => {
    const calls: string[] = []
    expect(turnSyncWanted(exec(false, calls))).toBe(false)
    const t0 = Date.now()
    expect(await turnStartSync(exec(false, calls))).toBeNull()
    expect(Date.now() - t0).toBeLessThan(1000)
    expect(calls).toEqual([])
  })
})
