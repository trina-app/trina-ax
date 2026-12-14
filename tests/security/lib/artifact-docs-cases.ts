// The artifact viewer's routes (server/src/routes/artifact-docs.ts; decision docs/decisions/20261209-artifacts-viewer.md):
// alice's artifact is a Drive file in users/alice/Artifacts/, made by the artifact_doc store from a test template, its
// title and first slide carrying her canary, with two versions. Only alice reads it (the folder rules of users/alice:
// never the owner or admins); everyone else gets the 404 of a missing artifact and never a byte of it, its downloads
// included. Her chat's answer cards are hers alone, like the chat. A copy (Make a copy) is hers alone too; Request
// access answers every signed-in person the same body (decision docs/decisions/20261209-artifacts-share.md), never
// with her canary. Direct text editing (phase 2, decision docs/decisions/20261214-artifacts-direct-edit.md) works on her
// report (a D1 document with her canary in its first heading): its fields, a typed Save and the edit hold are hers alone;
// everyone else gets the 404 of a missing artifact and nothing is saved or held for them.
import { TurnFiles } from '../../../server/src/files/service'
import { createDoc, docRow, saveVersion } from '../../../server/src/artifacts/store'
import { resetArtifactDocRestores } from '../../../server/src/artifacts/http'
import { resetArtifactCommentLimits } from '../../../server/src/artifacts/comments'
import { resetArtifactExportCounts } from '../../../server/src/artifacts/export'
import { artifactTemplate } from '../../../server/src/artifacts/catalogue'
import { deck, dropTestTemplates, TEST_SLIDES, useTestTemplates } from '../../lib/artifact-test-template'
import { D1 } from '../../../server/src/artifacts/templates/d1'
import { registerArtifactTemplate, unregisterArtifactTemplate } from '../../../server/src/artifacts/catalogue'
import { resetDirectTries } from '../../../server/src/artifacts/direct-edit'
import { releaseHold } from '../../../server/src/artifacts/edit-session'
import { d1Doc } from '../../lib/artifact-d1b1-fixtures'
import type { Spec } from './cases'
import { uuidv7 } from '@mycel/shared/api'
import { C, type World } from './world'

/** The test templates only for the length of one case (registered here, dropped after): the matrix runs in one process
 * with other test files on CI, and a template left in the catalogue changes the tool list those files pin
 * (tests/unit/engine-prompt-pin.test.ts). */
export async function withTemplates<T>(run: () => Promise<T>): Promise<T> {
  const mine = !artifactTemplate(TEST_SLIDES.id)
  if (mine) useTestTemplates()
  try { return await run() } finally { if (mine) dropTestTemplates() }
}

let made: Promise<string> | null = null
/** alice's artifact (made once, on the first case that needs it): its id */
export function aliceDoc(w: World): Promise<string> {
  made ??= (async () => {
    const ctx = w.inst.ctx
    const c = { user: ctx.files.principal('alice'), turnId: null, files: new TurnFiles() }
    const content = deck('en'); content.slides[0]!.slots.title = C.aliceArtifact
    const { doc } = await createDoc(ctx, c, { template: TEST_SLIDES, title: `deck ${C.aliceArtifact}`, content, chatId: null, request: `make ${C.aliceArtifact}` })
    const v2 = deck('en'); v2.slides[0]!.slots.title = `${C.aliceArtifact} v2`
    saveVersion(ctx, c, doc.id, { base: 1, content: v2 })
    return doc.id
  })()
  return made
}

/** The Files grid's thumbnail of alice's artifact file (the matrix case `thumb`: routes/files.ts thumb, artifacts/thumb.ts),
 * asked with the test templates registered for that request only, as every case here (the draw lays the deck out with
 * its template). */
export function thumbOfAliceDoc<R>(c: { get: (url: string) => Promise<R> }, w: World): Promise<R> {
  return withTemplates(async () => c.get('/api/files/thumb?' + new URLSearchParams({ path: docRow(w.inst.ctx.db, await aliceDoc(w))!.path }).toString()))
}

/** D1 for the length of one case, like withTemplates (a process that has it already keeps it) */
async function withD1<T>(run: () => Promise<T>): Promise<T> {
  const mine = !artifactTemplate(D1.id)
  if (mine) registerArtifactTemplate(D1)
  try { return await run() } finally { if (mine) unregisterArtifactTemplate(D1.id) }
}
let reportMade: Promise<string> | null = null
/** alice's report (a D1 document in users/alice/Artifacts, her canary in its first heading): its id */
function aliceReport(w: World): Promise<string> {
  reportMade ??= (async () => {
    const ctx = w.inst.ctx
    const c = { user: ctx.files.principal('alice'), turnId: null, files: new TurnFiles() }
    const content = d1Doc('en'); content.blocks[0] = { t: 'heading', level: 1, text: C.aliceArtifact }
    const { doc } = await createDoc(ctx, c, { template: D1, title: 'report', content, chatId: null })
    return doc.id
  })()
  return reportMade
}
/** the newest version of alice's report (the base of a Save) */
const reportLatest = (w: World, id: string) => (w.inst.ctx.db.query('SELECT MAX(version) v FROM artifact_doc_versions WHERE doc_id = ?').get(id) as { v: number }).v

let teamMade: Promise<string> | null = null
/** an artifact alice saved from Team plan's shared chat (alice and erin see the chat) into her own folder, which only she
 * reads: its title carries her canary. The chat's card list must leave it out for erin. */
function aliceTeamDoc(w: World): Promise<string> {
  teamMade ??= (async () => {
    const ctx = w.inst.ctx
    const turnId = uuidv7()
    ctx.db.query("INSERT INTO turns (id, chat_id, user_id, engine, status, message_id) VALUES (?, ?, 'alice', 'claude-code', 'done', ?)").run(turnId, w.ids.teamChat, uuidv7())
    const c = { user: ctx.files.principal('alice'), turnId, files: new TurnFiles() }
    const { doc } = await createDoc(ctx, c, { template: TEST_SLIDES, title: `team ${C.aliceArtifact}`, content: deck('en'), chatId: w.ids.teamChat, place: 'users/alice/Artifacts' })
    return doc.id
  })()
  return teamMade
}

/** a comment of alice's on her artifact, its words carrying her canary (a new one per call: a delete takes one) */
async function aliceComment(w: World): Promise<{ doc: string; id: string }> {
  const doc = await aliceDoc(w)
  const id = uuidv7()
  w.inst.ctx.db.query("INSERT INTO artifact_comments (id, doc_id, version, page, author_id, body, created_at) VALUES (?, ?, 1, 0, 'alice', ?, ?)").run(id, doc, `note ${C.aliceArtifact}`, new Date().toISOString())
  return { doc, id }
}

/** everyone but alice: the 404 of a missing artifact (anon 401, a forced password change 403), never her canary */
const onlyAlice = (r: { status: number; text: string }, _w: World, who: string) => {
  if (who === 'memberIn') { if (r.status !== 200) throw new Error(`alice got ${r.status} for her own artifact`); return }
  const status = who === 'anon' ? 401 : who === 'pwchange' ? 403 : 404
  if (r.status !== status) throw new Error(`${who} artifact status: ${r.status}`)
  if (r.text.includes(C.aliceArtifact)) throw new Error(`${who} learned of alice's artifact`)
}

export const ARTIFACT_DOC_SPECS: Record<string, Spec> = {
  getArtifactDoc: { build: (c, w) => withTemplates(async () => c.get(`/api/artifact-docs/${await aliceDoc(w)}`)), scope: 'users-alice', check: onlyAlice },
  listArtifactDocVersions: { build: (c, w) => withTemplates(async () => c.get(`/api/artifact-docs/${await aliceDoc(w)}/versions`)), scope: 'users-alice', check: onlyAlice },
  getArtifactDocPages: { build: (c, w) => withTemplates(async () => c.get(`/api/artifact-docs/${await aliceDoc(w)}/pages?version=1`)), scope: 'users-alice', check: onlyAlice },
  // a download (artifacts/export.ts): the PowerPoint file of her v1, built as the requester; alice only, everyone else
  // the 404 of a missing artifact with none of its bytes (no attachment)
  exportArtifactDoc: { build: (c, w) => withTemplates(async () => { resetArtifactExportCounts(); return c.get(`/api/artifact-docs/${await aliceDoc(w)}/export/pptx?version=1`) }), scope: 'users-alice',
    check: (r, w, who) => {
      onlyAlice(r, w, who)
      if (who === 'memberIn' && !r.text.startsWith('PK')) throw new Error('alice did not get a PowerPoint file')
    } },
  // a restore writes her file: alice only (each of her runs adds a version); everyone else learns nothing
  restoreArtifactDoc: { build: (c, w) => withTemplates(async () => { resetArtifactDocRestores(); return c.post(`/api/artifact-docs/${await aliceDoc(w)}/restore`, { version: 1 }) }), scope: 'users-alice', check: onlyAlice },
  // a copy reads her artifact: alice only (each of her runs makes a copy in her own files)
  copyArtifactDoc: { build: (c, w) => withTemplates(async () => { resetArtifactDocRestores(); return c.post(`/api/artifact-docs/${await aliceDoc(w)}/copy`, {}) }), scope: 'users-alice', check: onlyAlice },
  // Request access: the one answer for everyone signed in, whether the artifact opens for them, does not, or is unknown
  requestArtifactDocAccess: { build: (c, w) => withTemplates(async () => c.post(`/api/artifact-docs/${await aliceDoc(w)}/request`, {})), scope: 'self',
    check: (r, _w, who) => {
      if (r.text.includes(C.aliceArtifact)) throw new Error(`${who} learned of alice's artifact through Request access`)
      if (who === 'anon' || who === 'pwchange') return
      if (r.status !== 200 || r.json?.status !== 'sent' || Object.keys(r.json ?? {}).sort().join() !== 'askedAt,status') throw new Error(`${who} got another answer from Request access: ${r.status} ${r.text}`)
    } },
  // the AI edits running and waiting: alice only (she reads the file); everyone else the 404, never her canary
  listArtifactDocEdits: { build: (c, w) => withTemplates(async () => c.get(`/api/artifact-docs/${await aliceDoc(w)}/edits`)), scope: 'users-alice', check: onlyAlice },
  // asking the AI to change it (PR 8): alice may (her request is queued: 200; or 409 no_ai / queue_full, 429 after her
  // runs reach the limits); everyone else gets the 404 of a missing artifact and nothing is queued for them
  startArtifactDocEdit: { build: (c, w) => withTemplates(async () => c.post(`/api/artifact-docs/${await aliceDoc(w)}/edits`, { request: 'make the title shorter' })), scope: 'users-alice',
    check: (r, w, who) => {
      if (r.text.includes(C.aliceArtifact)) throw new Error(`${who} learned of alice's artifact through the request box`)
      if (who === 'memberIn') { if (![200, 409, 429].includes(r.status)) throw new Error(`alice could not ask for an edit: ${r.status} ${r.text}`); return }
      onlyAlice(r, w, who)
    } },
  // direct text editing: the fields of her report, alice only (they carry her canary); everyone else the 404
  getArtifactDocText: { build: (c, w) => withD1(async () => c.get(`/api/artifact-docs/${await aliceReport(w)}/text`)), scope: 'users-alice', check: onlyAlice },
  // a typed Save writes her file: alice only (her runs add versions; 429 once she reaches the limit); everyone else the
  // 404, and no version is added for them
  saveArtifactDocText: { build: (c, w) => withD1(async () => { resetDirectTries(); const id = await aliceReport(w); return c.put(`/api/artifact-docs/${id}/text`, { base: reportLatest(w, id), fields: [{ path: 'blocks[1].text', value: 'Typed.' }] }) }), scope: 'users-alice',
    check: (r, w, who) => {
      if (who === 'memberIn') { if (![200, 429].includes(r.status) || (r.status === 200 && r.json?.saved !== true)) throw new Error(`alice could not save her report: ${r.status} ${r.text}`); return }
      onlyAlice(r, w, who)
    } },
  // the edit hold makes AI edits wait: alice only; everyone else the 404 and no hold. Each case ends her hold again.
  holdArtifactDocText: { build: (c, w) => withD1(async () => { const id = await aliceReport(w); try { return await c.post(`/api/artifact-docs/${id}/text/hold`, {}) } finally { releaseHold(w.inst.ctx, id, 'alice') } }), scope: 'users-alice', check: onlyAlice },
  releaseArtifactDocText: { build: (c, w) => withD1(async () => c.del(`/api/artifact-docs/${await aliceReport(w)}/text/hold`)), scope: 'users-alice',
    check: (r, w, who) => {
      if (who === 'memberIn') { if (r.status !== 204) throw new Error(`alice could not end her hold: ${r.status}`); return }
      onlyAlice(r, w, who)
    } },
  // comments (docs/decisions/20261214-artifacts-comments.md): every route opens the artifact first, so alice only;
  // everyone else the 404 of a missing artifact, never her comment's words or her canary
  listArtifactDocComments: { build: (c, w) => withTemplates(async () => { await aliceComment(w); return c.get(`/api/artifact-docs/${await aliceDoc(w)}/comments`) }), scope: 'users-alice', check: onlyAlice },
  postArtifactDocComment: { build: (c, w) => withTemplates(async () => { resetArtifactCommentLimits(); return c.post(`/api/artifact-docs/${await aliceDoc(w)}/comments`, { body: 'a note', version: 1, page: 0 }) }), scope: 'users-alice', check: onlyAlice },
  resolveArtifactDocComment: { build: (c, w) => withTemplates(async () => { const m = await aliceComment(w); return c.post(`/api/artifact-docs/${m.doc}/comments/${m.id}/resolve`, { resolved: true }) }), scope: 'users-alice', check: onlyAlice },
  deleteArtifactDocComment: { build: (c, w) => withTemplates(async () => { const m = await aliceComment(w); return c.del(`/api/artifact-docs/${m.doc}/comments/${m.id}`) }), scope: 'users-alice', check: onlyAlice },
  // apply with the AI: alice may (200, or the request box's 409 / 429); everyone else the 404 and nothing is queued
  applyArtifactDocComment: { build: (c, w) => withTemplates(async () => { const m = await aliceComment(w); return c.post(`/api/artifact-docs/${m.doc}/comments/${m.id}/apply`, {}) }), scope: 'users-alice',
    check: (r, w, who) => {
      // (alice's own answer carries her comment, canary and all)
      if (who === 'memberIn') { if (![200, 409, 429].includes(r.status)) throw new Error(`alice could not apply her comment: ${r.status} ${r.text}`); return }
      if (r.text.includes(C.aliceArtifact)) throw new Error(`${who} learned of alice's artifact through apply`)
      onlyAlice(r, w, who)
    } },
  listArtifactDocCommentPeople: { build: (c, w) => withTemplates(async () => c.get(`/api/artifact-docs/${await aliceDoc(w)}/comment-people`)), scope: 'users-alice', check: onlyAlice },
  // the cards of a chat two people see (Team plan's shared chat: alice and erin): alice gets her card; erin sees the
  // chat but cannot read the file, so its card is left out and nothing of it reaches her; everyone else: the chat's 404
  listChatArtifactDocs: { build: (c, w) => withTemplates(async () => { await aliceTeamDoc(w); return c.get(`/api/chats/${w.ids.teamChat}/artifact-docs`) }), scope: 'team-chat',
    check: async (r, w, who) => {
      const id = await withTemplates(() => aliceTeamDoc(w))
      if (who === 'memberIn') { if (r.status !== 200 || !r.text.includes(id)) throw new Error(`alice did not get her card (${r.status})`); return }
      if (who === 'other') { if (r.status !== 200) throw new Error(`erin could not list the chat's cards: ${r.status}`) }
      else if (r.status < 400) throw new Error(`${who} listed the shared chat's cards`)
      if (r.text.includes(C.aliceArtifact) || r.text.includes(id)) throw new Error(`${who} learned of alice's artifact through the chat's cards`)
    } },
}
