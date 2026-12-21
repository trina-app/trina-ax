import { z } from 'zod'
import { endpoint, empty } from './endpoint'

/** The team's switch and rules for AI apps asking the team's AI over MCP (server/src/connectors/remote-mcp/agent/,
 * docs/decisions/20261221-mcp-agent-ask.md). Off by default. */
export const CompanyAgentJev = z.object({ mode: z.enum(['off', 'log', 'enforce']), threshold: z.number().min(0).max(1), model: z.string().regex(/^jev-[a-z0-9.-]{1,40}$/) })
export const CompanyAgentSettings = z.object({
  enabled: z.boolean(),
  quotaPerHour: z.number().int().min(1).max(1000),
  blockedWords: z.array(z.string().max(100)).max(200),
  policy: z.string().max(8000),
  jev: CompanyAgentJev,
})
export const CompanyAgentInfo = CompanyAgentSettings.extend({
  /** a decision-model key is saved (never sent back) */
  jevKeySet: z.boolean(),
  /** questions waiting for an admin */
  waiting: z.number().int().nonnegative(),
})
export const CompanyAgentPatch = CompanyAgentSettings.omit({ jev: true }).extend({ jev: CompanyAgentJev.partial() }).partial().strict()
/** one question an admin decides (state escalated), or a past one */
export const CompanyAgentAsk = z.object({
  id: z.string(), userId: z.string(), userName: z.string(), question: z.string().nullable(), state: z.string(),
  decision: z.string(), decidedBy: z.string(), reason: z.string().nullable(), confidence: z.number().nullable(), createdAt: z.string(),
})
export const COMPANY_AGENT = {
  getCompanyAgent: endpoint({ method: 'GET', path: '/api/admin/company-agent', auth: 'admin', owner: 'A', response: CompanyAgentInfo, summary: 'The switch and rules for AI apps asking the team\'s AI over MCP (off by default), whether a decision-model key is saved, and how many questions wait for an admin.' }),
  updateCompanyAgent: endpoint({ method: 'PATCH', path: '/api/admin/company-agent', auth: 'admin', owner: 'A', body: CompanyAgentPatch, response: CompanyAgentInfo, summary: 'Change the switch, the quota, the blocked words, the policy or the decision model\'s mode. Audited without the policy text or the words.' }),
  setCompanyAgentJevKey: endpoint({ method: 'PUT', path: '/api/admin/company-agent/jev-key', auth: 'admin', owner: 'A', body: z.object({ key: z.string().min(8).max(500) }).strict(), response: empty, status: 204, summary: 'Save the decision model\'s (Jev by TypeSafe) API key. It is never sent back.' }),
  deleteCompanyAgentJevKey: endpoint({ method: 'DELETE', path: '/api/admin/company-agent/jev-key', auth: 'admin', owner: 'A', response: empty, status: 204, summary: 'Remove the decision model\'s API key.' }),
  listCompanyAgentAsks: endpoint({ method: 'GET', path: '/api/admin/company-agent/asks', auth: 'admin', owner: 'A', response: z.object({ items: z.array(CompanyAgentAsk) }), summary: 'The questions waiting for an admin (first), then the last 50 decided, newest first.' }),
  decideCompanyAgentAsk: endpoint({ method: 'POST', path: '/api/admin/company-agent/asks/:id', auth: 'admin', owner: 'A', body: z.object({ allow: z.boolean() }).strict(), response: CompanyAgentAsk, summary: 'Allow (the team\'s AI answers it, as the person who asked) or refuse a question waiting for an admin. 404 when it no longer waits.' }),
} as const
export type CompanyAgentInfoT = z.infer<typeof CompanyAgentInfo>
export type CompanyAgentAskT = z.infer<typeof CompanyAgentAsk>
