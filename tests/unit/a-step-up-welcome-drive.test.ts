// A new hosted team's owner, with Google Drive set up from the start, walks the Welcome's tools step and the chat's
// connect card with no step_up_required (docs/decisions/20261213-admin-mfa-passkey-sms.md: nothing asks in the Welcome; its
// status reads are 'setup', managing the team's Google data asks). The status read (GET /api/admin/google-drive) carries the
// team share's summary (account, works or not, how many use it), never its folders; the share list stays gated.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { listEndpoints } from '@mycel/shared/api'
import { googleDriveOf } from '../../server/src/integrations/google-drive/oauth'
import { FakeGoogleDrive, DRIVE_CONFIG } from '../lib/fake-google-drive'
import { harness, withOwner } from './a-lib'

setDefaultTimeout(120_000)
const asked = (r: { status: number; body?: any }) => r.status === 403 && r.body?.error?.params?.reason === 'step_up_required'

describe('Drive set up from the start: the Welcome tools step and the chat connect card never ask', () => {
  test('a fresh owner with no factor reads the Drive and Google apps status: no step_up_required; the share list still asks', async () => {
    const h = await harness('step-up-welcome-drive', {}, { mfa: 'default' })
    try {
      googleDriveOf(h.ctx, { config: DRIVE_CONFIG, fetch: new FakeGoogleDrive().fetch })
      const owner = await withOwner(h)
      const me = await owner.call('GET', '/api/me')
      expect(me.session.stepUp).toMatchObject({ verified: false })
      // what useGoogleTeam (ToolsStep, ConnectCard TeamConnect) and googleTeamOn read on open and after a dialog closes
      const refused: string[] = []
      for (const p of ['/api/admin/google-drive', '/api/admin/google-apps', '/api/onboarding/welcome']) {
        const r = await owner.try('GET', p)
        if (asked(r)) refused.push(p)
        else expect(r.status).toBe(200)
      }
      expect(refused).toEqual([])
      const st = await owner.call('GET', '/api/admin/google-drive')
      expect(st.configured).toBe(true)
      expect(st.teamShare ?? null).toBeNull()
      // managing stays gated: the list of shares (folders) and connecting one
      expect(asked(await owner.try('GET', '/api/admin/google-drive/shares'))).toBe(true)
      expect(asked(await owner.try('POST', '/api/admin/google-drive/shares/authorize', {}))).toBe(true)
    } finally { await h.close() }
  })
})

describe('what the Welcome and the chat card load on open never reaches a gated Google data endpoint', () => {
  test('ToolsStep, ConnectCard and the useGoogleTeam hook name no gated Google data endpoint (only the dialogs a click opens do)', () => {
    // the team's Google data endpoints that always ask an owner's or admin's sign-in without a step-up
    const gated = listEndpoints().filter(({ ep }) => ep.auth !== 'user' && ep.auth !== 'public' && !ep.stepUp && /google/.test(ep.path)).map(({ name }) => String(name))
    expect(gated).toContain('listDriveShares')
    const root = path.join(import.meta.dir, '../../web/src/components')
    const hits: string[] = []
    for (const f of ['onboarding/ToolsStep.tsx', 'chat/ConnectCard.tsx', 'integrations/GoogleTeam.tsx']) {
      const src = fs.readFileSync(path.join(root, f), 'utf8')
      for (const n of gated) if (new RegExp(`API\\.${n}\\b`).test(src)) hits.push(`${f}: ${n}`)
    }
    expect(hits).toEqual([])
  })
})
