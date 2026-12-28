// Admin › AI apps: the team's switch and rules for AI apps asking the team's AI over MCP, the decision model's key and
// the questions waiting for an admin (server/src/connectors/remote-mcp/agent/, docs/decisions/20261221-mcp-agent-ask.md).
import { COMPANY_AGENT } from '@mycel/shared/api'
import type { AppContext } from '../context'
import type { RouteModule } from './module'
import { fail } from '../http/errors'
import { agentSettings, updateAgentSettings } from '../connectors/remote-mcp/agent/settings'
import { deleteJevKey, jevKeySet, setJevKey } from '../connectors/remote-mcp/agent/jev-key'
import { decideAsk, listAsks, registerEscalation, waitingCount } from '../connectors/remote-mcp/agent/escalate'

const info = (ctx: AppContext) => ({ ...agentSettings(ctx.db), jevKeySet: jevKeySet(ctx), waiting: waitingCount(ctx) })

export const companyAgentRoutes: RouteModule = {
  name: 'company-agent', owner: 'A',
  register(kit, ctx) {
    // escalations from `ask` tell the owner and admins in the app
    registerEscalation()
    kit.handle(COMPANY_AGENT.getCompanyAgent, () => info(ctx))
    kit.handle(COMPANY_AGENT.updateCompanyAgent, ({ body, auth }) => { updateAgentSettings(ctx.db, body, auth.user.id); return info(ctx) })
    kit.handle(COMPANY_AGENT.setCompanyAgentJevKey, ({ body, auth }) => {
      const key = body.key.trim()
      if (!/^[\x21-\x7e]{8,500}$/.test(key)) fail('validation', undefined, { fields: { 'body.key': 'not an API key' } })
      setJevKey(ctx, key, auth.user.id)
    })
    kit.handle(COMPANY_AGENT.deleteCompanyAgentJevKey, ({ auth }) => { deleteJevKey(ctx, auth.user.id) })
    kit.handle(COMPANY_AGENT.listCompanyAgentAsks, () => ({ items: listAsks(ctx) }))
    kit.handle(COMPANY_AGENT.decideCompanyAgentAsk, ({ params, body, auth }) => decideAsk(ctx, auth.user.id, params.id, body.allow) ?? fail('not_found'))
  },
}
