import type { Spec } from './cases'
/** The company agent's admin screen: owners and admins only. Behaviour is in tests/unit/remote-mcp-agent-*.test.ts. */
export const COMPANY_AGENT_SPECS: Record<string, Spec> = {
  getCompanyAgent: { build: c => c.get('/api/admin/company-agent'), scope: 'byLevel' },
  updateCompanyAgent: { build: c => c.patch('/api/admin/company-agent', { quotaPerHour: 30 }), scope: 'byLevel' },
  setCompanyAgentJevKey: { build: c => c.put('/api/admin/company-agent/jev-key', { key: 'test-key-not-real' }), scope: 'byLevel' },
  deleteCompanyAgentJevKey: { build: c => c.del('/api/admin/company-agent/jev-key'), scope: 'byLevel' },
  listCompanyAgentAsks: { build: c => c.get('/api/admin/company-agent/asks'), scope: 'byLevel' },
  decideCompanyAgentAsk: { build: c => c.post('/api/admin/company-agent/asks/unknown-ask', { allow: false }), scope: 'byLevel', allowNotFound: true },
}
