// The artifact viewer's routes (server/src/routes/artifact-docs.ts; decision docs/decisions/20261209-artifacts-viewer.md):
// alice's artifact is a Drive file in users/alice/Artifacts/, made by the artifact_doc store from a test template, its
// title and first slide carrying her canary, with two versions. Only alice reads it (the folder rules of users/alice:
// never the owner or admins); everyone else gets the 404 of a missing artifact and never a byte of it. Her chat's
// answer cards are hers alone, like the chat.
import { TurnFiles } from '../../../server/src/files/service'
import { createDoc, saveVersion } from '../../../server/src/artifacts/store'
import { resetArtifactDocRestores } from '../../../server/src/artifacts/http'
import { deck, TEST_SLIDES, useTestTemplates } from '../../lib/artifact-test-template'
import type { Spec } from './cases'
import { C, type World } from './world'

let made: Promise<string> | null = null
/** alice's artifact (made once, on the first case that needs it): its id */
function aliceDoc(w: World): Promise<string> {
  made ??= (async () => {
    useTestTemplates()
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

/** everyone but alice: the 404 of a missing artifact (anon 401, a forced password change 403), never her canary */
const onlyAlice = (r: { status: number; text: string }, _w: World, who: string) => {
  if (who === 'memberIn') { if (r.status !== 200) throw new Error(`alice got ${r.status} for her own artifact`); return }
  const status = who === 'anon' ? 401 : who === 'pwchange' ? 403 : 404
  if (r.status !== status) throw new Error(`${who} artifact status: ${r.status}`)
  if (r.text.includes(C.aliceArtifact)) throw new Error(`${who} learned of alice's artifact`)
}

export const ARTIFACT_DOC_SPECS: Record<string, Spec> = {
  getArtifactDoc: { build: async (c, w) => c.get(`/api/artifact-docs/${await aliceDoc(w)}`), scope: 'users-alice', check: onlyAlice },
  listArtifactDocVersions: { build: async (c, w) => c.get(`/api/artifact-docs/${await aliceDoc(w)}/versions`), scope: 'users-alice', check: onlyAlice },
  getArtifactDocPages: { build: async (c, w) => c.get(`/api/artifact-docs/${await aliceDoc(w)}/pages?version=1`), scope: 'users-alice', check: onlyAlice },
  // a restore writes her file: alice only (each of her runs adds a version); everyone else learns nothing
  restoreArtifactDoc: { build: async (c, w) => { resetArtifactDocRestores(); return c.post(`/api/artifact-docs/${await aliceDoc(w)}/restore`, { version: 1 }) }, scope: 'users-alice', check: onlyAlice },
  listChatArtifactDocs: { build: (c, w) => c.get(`/api/chats/${w.ids.chatA}/artifact-docs`), scope: 'own-alice-chat' },
}
