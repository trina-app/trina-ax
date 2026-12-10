import { CSRF_HEADER } from '@mycel/shared/api'
import { makePng } from '../../lib/images'
import type { Spec } from './cases'

// External-service connections (docs/INTEGRATIONS.md). Ownership (another member's personal connection, team access
// rules, admins not implied) and the sign-in callback's session binding are tested in tests/unit/c-integrations-*.ts;
// this permanent matrix checks the auth level of every route and that unknown ids are refused for everyone.
const NONE = '00000000-0000-7000-8000-000000000000'
export const INTEGRATION_SPECS: Record<string, Spec> = {
  listIntegrations: { build: c => c.get('/api/integrations?userId=alice'), scope: 'self' },
  // a personal connection to an address that cannot resolve: created for the caller, its check fails
  createIntegration: { build: c => c.post('/api/integrations', { kind: 'http', name: 'Matrix', url: 'https://integration-matrix.invalid/api', auth: 'none', writePolicy: 'ask' }), scope: 'self' },
  updateIntegration: { build: c => c.patch(`/api/integrations/${NONE}`, { name: 'x' }), scope: 'nobody' },
  deleteIntegration: { build: c => c.del(`/api/integrations/${NONE}`), scope: 'nobody' },
  refreshIntegration: { build: c => c.post(`/api/integrations/${NONE}/refresh`, {}), scope: 'nobody' },
  // an app on the caller's own computer (docs/decisions/20261118-local-app-connectors.md): saved for the caller; from a
  // window that is not the desktop app it is not checked (tests/unit/c-local-apps.test.ts has the rules)
  createLocalIntegration: { build: c => c.post('/api/integrations/local', { name: 'Matrix app', spec: { adapter: 'mcp', command: 'matrix-app', args: ['mcp'], env: [] } }), scope: 'self' },
  updateLocalIntegration: { build: c => c.patch(`/api/integrations/${NONE}/local`, { spec: { adapter: 'mcp', command: 'matrix-app', args: [], env: [] } }), scope: 'nobody' },
  // a program on the team server (docs/decisions/20261206-paste-connect.md): whether this server runs them, for anyone
  // signed in; the paste box's add for the caller, sent here with a sealed value that opens with no key, so it is
  // refused after the permission check (the add and its rules are tests/unit/program-settings.test.ts); a program's
  // state and Stop/Restart, for whoever manages it
  programsReady: { build: c => c.get('/api/integrations/programs/ready'), scope: 'self' },
  createProgramIntegration: { build: c => c.post('/api/integrations/programs', { name: 'Matrix program', spec: { adapter: 'mcp', command: 'npx', args: ['-y', '@acme/matrix-mcp'], env: ['API_KEY'], runsOn: 'server' }, scope: 'personal', values: [{ name: 'API_KEY', sealed: { kid: '0123456789abcdef', epk: 'A'.repeat(87), iv: 'B'.repeat(16), ct: 'C'.repeat(40) } }] }), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a program was added with a value that cannot open`) } },
  integrationProgram: { build: c => c.get(`/api/integrations/${NONE}/program`), scope: 'nobody' },
  controlIntegrationProgram: { build: c => c.post(`/api/integrations/${NONE}/program`, { action: 'stop' }), scope: 'nobody' },
  // turning one tool off: the manager of the connection only (owner / admin rules are in tests/unit/c-integrations-tools.test.ts)
  setIntegrationTool: { build: c => c.post(`/api/integrations/${NONE}/tools`, { name: 'search', enabled: false }), scope: 'nobody' },
  // a connection's service icon (integrations/connections/icon.ts): read by whoever sees the connection, changed by whoever
  // manages it; the found, uploaded and refused cases are tests/unit/c-connector-icons.test.ts
  integrationIcon: { build: c => c.get(`/api/integrations/${NONE}/icon`), scope: 'nobody' },
  putIntegrationIcon: { build: c => c.req('PUT', `/api/integrations/${NONE}/icon?type=image%2Fpng`, undefined, { raw: makePng(64, 64), headers: { 'content-type': 'application/octet-stream', [CSRF_HEADER]: '1' } }), scope: 'nobody' },
  deleteIntegrationIcon: { build: c => c.del(`/api/integrations/${NONE}/icon`), scope: 'nobody' },
  // ending one's own Always allow on a team connection: anyone who may use it (tests/unit/c-connector-approval-gate.test.ts)
  stopAlwaysAllow: { build: c => c.del(`/api/integrations/${NONE}/always-allow`), scope: 'nobody' },
  githubReach: { build: c => c.get(`/api/integrations/${NONE}/github-reach`), scope: 'nobody' },
  authorizeIntegration: { build: c => c.post(`/api/integrations/${NONE}/authorize`, {}), scope: 'nobody' },
  integrationFlow: { build: c => c.get(`/api/integrations/flows/${NONE}`), scope: 'nobody' },
  cancelIntegrationFlow: { build: c => c.del(`/api/integrations/flows/${NONE}`), scope: 'nobody' },
  listTeamIntegrations: { build: c => c.get('/api/admin/integrations'), scope: 'byLevel' },
  createTeamIntegration: { build: c => c.post('/api/admin/integrations', { kind: 'http', name: 'Team matrix', url: 'https://integration-matrix.invalid/api', auth: 'none', writePolicy: 'ask', access: { everyone: false, groups: [], users: [] } }), scope: 'byLevel' },
  // an admin's request to a member to connect a service as their own (tests/unit/c-integration-requests.test.ts: only the
  // member asked sees, answers or declines it; admins and the owner of the team get 404 too)
  listIntegrationRequests: { build: c => c.get('/api/integration-requests'), scope: 'self' },
  getIntegrationRequest: { build: c => c.get(`/api/integration-requests/${NONE}`), scope: 'nobody' },
  completeIntegrationRequest: { build: c => c.post(`/api/integration-requests/${NONE}/complete`, { secret: 'matrix-key-value' }), scope: 'nobody' },
  declineIntegrationRequest: { build: c => c.post(`/api/integration-requests/${NONE}/decline`, {}), scope: 'nobody' },
  listTeamIntegrationRequests: { build: c => c.get('/api/admin/integration-requests'), scope: 'byLevel' },
  // asks the caller themselves (any active member may be asked), at an address of its own each time (one waiting request
  // per member and address)
  createIntegrationRequest: { build: async c => { const me = await c.get('/api/me'); return c.post('/api/admin/integration-requests', { userId: me.json?.user?.id ?? 'nobody', kind: 'http', name: 'Matrix', url: `https://integration-matrix.invalid/api/${crypto.randomUUID()}`, auth: 'bearer' }) }, scope: 'byLevel' },
  withdrawIntegrationRequest: { build: c => c.post(`/api/admin/integration-requests/${NONE}/withdraw`, {}), scope: 'nobody' },
  // an admin's template, each member connects their own key (tests/unit/c-integration-templates.test.ts: only members it
  // is for see or connect it, admins included; the key never reaches an admin; changes drop the members' keys)
  listIntegrationTemplates: { build: c => c.get('/api/integration-templates'), scope: 'self' },
  connectIntegrationTemplate: { build: c => c.post(`/api/integration-templates/${NONE}/connect`, { version: 1, secret: 'matrix-key-value' }), scope: 'nobody' },
  listTeamIntegrationTemplates: { build: c => c.get('/api/admin/integration-templates'), scope: 'byLevel' },
  createIntegrationTemplate: { build: c => c.post('/api/admin/integration-templates', { kind: 'http', name: 'Matrix', url: `https://integration-matrix.invalid/api/${crypto.randomUUID()}`, auth: 'bearer', access: { everyone: false, groups: [], users: [] } }), scope: 'byLevel' },
  updateIntegrationTemplate: { build: c => c.patch(`/api/admin/integration-templates/${NONE}`, { name: 'x' }), scope: 'nobody' },
  deleteIntegrationTemplate: { build: c => c.del(`/api/admin/integration-templates/${NONE}`), scope: 'nobody' },
  listIntegrationTemplateMembers: { build: c => c.get(`/api/admin/integration-templates/${NONE}/members`), scope: 'nobody' },
}
// GET /api/integrations/oauth/callback: state, session and person binding are tested in tests/unit/c-integrations-oauth.test.ts;
// a desktop sign-in held for the app (login-CSRF, replay, expiry, another session or team) in tests/security/connect-app-return.test.ts
// GET /api/integrations/oauth/client-metadata.json: public by design (a service fetches it without a session), holds
// nothing but the product name and this server's callback; tests/unit/c-integrations-approved-apps.test.ts
// GET /team-file-links/:token: the token is the only auth by design (an app on the person's computer has no sign-in of the
// team page); one download of the bytes checked for that person, the turn's and 10 minutes' end, the same 404 for an
// unknown, used or expired token: tests/unit/c-local-file-links.test.ts and c-local-apps-shared.test.ts
export const INTEGRATION_RAW_COVERED = ['RAW GET INTEGRATION_CALLBACK', 'RAW GET CLIENT_METADATA_PATH', "RAW GET '/team-file-links/:token'"]
