// One run of a team CLI tool (docs/AGENTS/plan/20261210-1714-team-cli-tools.md section 5). install-srt.sh will put
// this file next to srt's cli.js as tool.mjs, owned by root (PR 2; in PR 1 the spike, tests/linux/team-cli-spike.ts,
// uses it). It runs srt's own CLI with the run's JSON settings (tlsTerminate on, a strict host list), and adds the one
// thing JSON cannot carry: srt's `network.filterRequest` callback, which sets the real Authorization header on a
// terminated HTTPS request only when its host is one of the tool's inject hosts AND its method and path are on the
// tool's HTTP allowlist (and on no deny rule). The tool's own process only ever holds the catalog's fake token. No srt
// mask mode, so nothing is ever substituted in a body.
//
// Inputs, both read and removed from this process's environment before srt starts (srt passes its environment to
// the command, so neither reaches the sandbox):
//   TRINA_TOOL_POLICY  path of a JSON file {tool, injectHosts, httpAllow, httpDeny} (catalog.ts toolPolicy), in the run
//                      folder the sandbox cannot read
//   TRINA_TOOL_TOKEN   the real token (PR 2 hands it over the stdio bridge's token-gated connection instead)
//   TRINA_TOOL_LOG     optional: a file that gets one line per request decision (method, host, path, decision; never
//                      a header or a body)
import { appendFileSync, readFileSync } from 'node:fs'

/** A path pattern as a RegExp: `*` within a segment is any run of characters but `/` (at least one when it is the
 * whole segment), a trailing `/**` is one or more further segments. */
export function patternRe(pattern, flags = '', suffix = false) {
  const rest = pattern.endsWith('/**')
  const segs = (rest ? pattern.slice(0, -3) : pattern).split('/')
  const body = segs.map((s) => (s === '*' ? '[^/]+' : s.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*'))).join('/')
  // suffix: the last segment may also carry a format suffix (`/hooks.json`, `/logs.zip`), which some APIs serve as the
  // same resource; deny rules use it
  return new RegExp(`^${body}${rest ? '(?:/[^/]+)+' : ''}${suffix ? '(?:\\.[A-Za-z0-9]+)?' : ''}/?$`, flags)
}

/** Allow rules match as spelled; deny rules match in any letter case (an upstream that reads /Actions/secrets as
 * /actions/secrets must not get the header) */
const ruleHits = (rules, method, p, flags = '', suffix = false) => rules.some((r) => (r.method === '*' || r.method === method) && patternRe(r.path, flags, suffix).test(p))

/** A request target we refuse to judge: any percent-encoding (an upstream decodes %73ecrets to secrets after the
 * check), a ';' (matrix parameters: /env;x is /env to many servers), a '#' (a fragment never belongs on the wire), dot segments, empty segments, backslashes, or
 * anything outside printable ASCII. The CLIs of the catalog send none of these on the paths they need. */
export function ambiguousTarget(target) {
  const p = String(target ?? '').split('?')[0]
  if (!p.startsWith('/') || /[^\x21-\x7e]/.test(p)) return true
  if (/[%;#\\]|\/\/|(^|\/)\.\.?(\/|$)/.test(p)) return true
  return false
}

/**
 * The decision for one request: 'inject' (allow, real header), 'plain' (allow, no header: a non-inject host on the
 * run's host list), or 'deny' with a reason.
 * @param {{injectHosts: string[], httpAllow: {method: string, path: string}[], httpDeny: {method: string, path: string}[]}} policy
 */
export function toolDecision(policy, req) {
  const host = String(req.host ?? '').toLowerCase().replace(/\.$/, '')
  const method = String(req.method ?? '').toUpperCase()
  const target = String(req.target ?? '')
  if (!policy.injectHosts.includes(host)) return { action: 'plain' }
  if (req.scheme !== 'https') return { action: 'deny', reason: 'the team token is sent over HTTPS only' }
  if (ambiguousTarget(target)) return { action: 'deny', reason: 'an ambiguous request path' }
  const p = target.split('?')[0]
  if (ruleHits(policy.httpDeny, method, p, 'i', true)) return { action: 'deny', reason: `${method} ${p} is not allowed for this team tool` }
  if (ruleHits(policy.httpAllow, method, p)) return { action: 'inject' }
  return { action: 'deny', reason: `${method} ${p} is not on this team tool's list` }
}

/** srt's filterRequest for a policy and token. Never throws on its own (srt denies on a throw, which is also safe). */
export function filterFor(policy, token, log = () => {}) {
  return async (request, info) => {
    const host = info?.target?.host ?? new URL(request.url).hostname
    const target = info?.requestTarget ?? new URL(request.url).pathname
    const d = toolDecision(policy, { host, method: request.method, target, scheme: info?.scheme })
    log(`${request.method} ${host} ${target.split('?')[0]} ${d.action}${d.reason ? ` (${d.reason})` : ''}`)
    if (d.action === 'deny') return { action: 'deny', status: 403, reason: d.reason }
    if (d.action === 'plain') return { action: 'allow', removeHeaders: ['authorization'] }
    return { action: 'allow', removeHeaders: ['authorization'], setHeaders: [['authorization', `Bearer ${token}`]] }
  }
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())
if (isMain && process.argv[2] !== '--self-test') {
  const policyFile = process.env.TRINA_TOOL_POLICY, token = process.env.TRINA_TOOL_TOKEN ?? '', logFile = process.env.TRINA_TOOL_LOG
  delete process.env.TRINA_TOOL_POLICY; delete process.env.TRINA_TOOL_TOKEN; delete process.env.TRINA_TOOL_LOG
  if (!policyFile || !token) { console.error('srt-tool: TRINA_TOOL_POLICY and TRINA_TOOL_TOKEN are needed'); process.exit(2) }
  const policy = JSON.parse(readFileSync(policyFile, 'utf8'))
  const log = logFile ? (l) => { try { appendFileSync(logFile, l + '\n') } catch {} } : () => {}
  const { SandboxManager } = await import('./node_modules/@anthropic-ai/sandbox-runtime/dist/index.js')
  const initialize = SandboxManager.initialize
  SandboxManager.initialize = (config, ask, ...rest) =>
    initialize({ ...config, network: { ...config.network, filterRequest: filterFor(policy, token, log) } }, ask, ...rest)
  // refused connections (a host on no list, a refused sink): one line each, for the run's audit
  const seen = new Set()
  SandboxManager.getSandboxViolationStore().subscribe((all) => {
    for (const v of all ?? []) { const l = String(v?.line ?? ''); if (l && !seen.has(l)) { seen.add(l); log(`refused ${l.slice(0, 300)}`) } }
  })
  await import('./cli.js')
} else if (isMain) {
  const policy = { injectHosts: ['api.github.com'], httpAllow: [{ method: 'GET', path: '/repos/*/*/**' }, { method: 'GET', path: '/v*/user' }], httpDeny: [{ method: '*', path: '/gists/**' }, { method: 'GET', path: '/repos/*/*/actions/secrets/**' }] }
  const cases = [
    [{ host: 'api.github.com', method: 'GET', target: '/repos/a/b/pulls?x=1', scheme: 'https' }, 'inject'],
    [{ host: 'api.github.com', method: 'GET', target: '/repos/a/b', scheme: 'https' }, 'deny'],
    [{ host: 'api.github.com', method: 'GET', target: '/repos/a/b/actions/secrets/X', scheme: 'https' }, 'deny'],
    [{ host: 'api.github.com', method: 'GET', target: '/repos/a/b/../../gists/1', scheme: 'https' }, 'deny'],
    [{ host: 'api.github.com', method: 'GET', target: '/repos/a/b%2fc/pulls', scheme: 'https' }, 'deny'],
    [{ host: 'api.github.com', method: 'GET', target: '/repos/a/b/pulls', scheme: 'http' }, 'deny'],
    [{ host: 'api.github.com', method: 'GET', target: '/v3/user', scheme: 'https' }, 'inject'],
    [{ host: 'example.com', method: 'GET', target: '/', scheme: 'https' }, 'plain'],
    [{ host: 'api.github.com', method: 'GET', target: '/repos/a/b/actions/%73ecrets/X', scheme: 'https' }, 'deny'],
    [{ host: 'api.github.com', method: 'GET', target: '/repos/a/b/Actions/secrets/X', scheme: 'https' }, 'deny'],
    [{ host: 'api.github.com', method: 'GET', target: '/repos/a/b/actions/SECRETS/X', scheme: 'https' }, 'deny'],
    [{ host: 'api.github.com', method: 'GET', target: '/repos/a/b/actions/secrets;x/X', scheme: 'https' }, 'deny'],
    [{ host: 'api.github.com', method: 'GET', target: '/repos/a/b/pulls%20', scheme: 'https' }, 'deny'],
    [{ host: 'api.github.com', method: 'GET', target: '/repos/a/b/actions/secrets/X#', scheme: 'https' }, 'deny'],
    [{ host: 'api.github.com', method: 'GET', target: '/repos/a/b/actions/secrets/X.json', scheme: 'https' }, 'deny'],
    [{ host: 'api.github.com', method: 'GET', target: '/repos/a/b/pulls.json', scheme: 'https' }, 'inject'],
  ]
  const bad = cases.filter(([r, want]) => toolDecision(policy, r).action !== want).map(([r]) => `${r.method} ${r.host}${r.target}`)
  console.log(bad.length ? `bad: ${bad.join(', ')}` : 'ok')
  process.exit(bad.length ? 1 : 0)
}
