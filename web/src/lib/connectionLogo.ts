// A connection's logo wherever connections show (Settings › Connectors, Admin › Connected apps, a connection's page,
// a connector's card in a chat, its tool steps): a listed service's own logo (lib/connectors.ts), Aside's or ego lite's
// (lib/localApps.ts), else the service icon the server found on the service's website or someone uploaded
// (docs/decisions/20261129-connector-icons.md: GET /api/integrations/:id/icon?v=, our own server, cached by version),
// else nothing (the caller shows the first letter). Never an address outside this server: the page's content security
// policy loads no image from elsewhere, and a look at the service happens once on the server, never on a page view.
import { API, type Integration } from '@mycel/shared/api'
import { api } from './api'
import { connectorFor, connectorLogo } from './connectors'
import { localAppLogo, localAppOf } from './localApps'

/** the found or uploaded icon of a connection that is not a listed service, or undefined */
export const connectionIconUrl = (i: Pick<Integration, 'id' | 'iconVersion'>): string | undefined =>
  i.iconVersion ? api.url(API.integrationIcon, { params: { id: i.id }, query: { v: i.iconVersion } }) : undefined

/** an icon of ours (connectionIconUrl): a square tile of its own, shown edge to edge (a listed logo sits on white) */
export const isConnectionIcon = (src: string) => /\/api\/integrations\/[^/]+\/icon(\?|$)/.test(src)

/** The logo of a connection, or undefined for its letter tile. */
export function logoOfConnection(i: Pick<Integration, 'id' | 'url' | 'kind' | 'local' | 'iconVersion'>): string | undefined {
  const c = connectorFor(i.url)
  if (c) return connectorLogo(c)
  const app = localAppOf(i)
  if (app) return localAppLogo(app)
  return connectionIconUrl(i)
}

/** The connection a tool step's tool belongs to: "my_<slug>__<tool>" or "team_<slug>__<tool>" (server/src/integrations/
 * connections/tools.ts connectionKey, toolName), with or without the engine's "mcp__<server>__" in front. Null for any
 * other tool. */
export function connectionKeyOf(tool: string | undefined): { scope: 'personal' | 'team'; slug: string } | null {
  const m = /^(?:mcp__[a-z0-9-]+__)?(my|team)_([a-z0-9]{1,12})__./.exec(tool ?? '')
  return m ? { scope: m[1] === 'my' ? 'personal' : 'team', slug: m[2]! } : null
}

/** The connection of `key` in the person's own list (personal ones are theirs; a shared chat's other person's are not
 * in it: no logo there). */
export function connectionOfKey(items: readonly Integration[] | undefined, key: { scope: 'personal' | 'team'; slug: string } | null): Integration | undefined {
  if (!key || !items) return undefined
  return items.find((i) => i.scope === key.scope && i.slug === key.slug)
}
