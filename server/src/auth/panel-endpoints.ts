// The endpoints the side panel of a linked browser profile may call with its panel session (chrome/panel.ts,
// docs/decisions/20261129-chrome-side-panel.md). Deny by default: every other contract endpoint answers 403 to such a
// session (http/route.ts enforceAuth), and every other /api path too, raw routes included (http/middleware.ts session),
// so a new endpoint stays closed to the panel until someone adds it here on purpose. Built from the API objects (never
// path strings). The realtime socket (/api/ws) is the one raw route it may open. Never: files, settings, people, rooms,
// admin, connections (a connect card's key: connectTurn), the person's devices or sign-in.
import { API, WS_PATH, type Endpoint } from '@mycel/shared/api'

export const PANEL_ENDPOINTS: ReadonlySet<Endpoint> = new Set<Endpoint>([
  // the person's Trina chats: the recent list, one chat, a new one, its messages, sending and Stop
  API.listChats,
  API.getChat,
  API.createChat,
  API.getChatQueue,
  API.markChatSeen,
  API.listMessages,
  API.sendMessage,
  API.stop,
  // my messages sent while an answer runs: they wait on the server and go when it ends, as the web's
  // (docs/decisions/20261207-server-send-queue.md); only ever the caller's own
  API.listQueued,
  API.addQueued,
  API.removeQueued,
  API.sendQueuedNow,
  API.queueStopSends,
  // the AI's cards of a running answer (ask_user, the browser site card); a connect card opens the app instead
  API.listTurnRequests,
  API.answerTurn,
  API.turnRequestDetail,
  // the page or a screenshot attached to a message
  API.uploadAttachment,
  API.attachmentThumbnail,
  API.discardAttachment,
])

const patterns = [...PANEL_ENDPOINTS].map((ep) => ({
  method: ep.method,
  re: new RegExp(`^${ep.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]+/g, '[^/]+')}$`),
}))

/** May a panel session make this request (one of PANEL_ENDPOINTS, or the realtime socket)? */
export function panelMayRequest(method: string, path: string): boolean {
  if (path === WS_PATH) return method === 'GET'
  const m = method === 'HEAD' ? 'GET' : method
  return patterns.some((p) => p.method === m && p.re.test(path))
}
