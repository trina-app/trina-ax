// One run of a team CLI tool (docs/AGENTS/plan/20261210-1714-team-cli-tools.md section 5). install-srt.sh will put
// this file next to srt's cli.js as tool.mjs, owned by root (PR 2; in PR 1 the spike, tests/linux/team-cli-spike.ts,
// uses it). It runs srt's own CLI with the run's JSON settings (tlsTerminate on, a strict host list), and adds the one
// thing JSON cannot carry: srt's `network.filterRequest` callback, which sets the real Authorization header on a
// terminated HTTPS request only when its host is one of the tool's inject hosts AND its method and path are on the
// tool's HTTP allowlist (and on no deny rule). The tool's own process only ever holds the catalog's fake token. No srt
// mask mode, so nothing is ever substituted in a body.
//
// Inputs, read and removed from this process's environment before srt starts (srt passes its environment to the
// command, so none reaches the sandbox). The token is never among them:
//   TRINA_TOOL_POLICY      path of a JSON file {tool, injectHosts, httpAllow, httpDeny, graphql} (catalog.ts toolPolicy),
//                          in the run folder the sandbox cannot read
//   TRINA_TOOL_SOCK        a unix socket path in the run's host folder `h` (no sandbox sees it): the server sends the
//                          token there (takeToken), once, before srt starts; the socket is removed before the sandbox
//                          exists
//   TRINA_TOOL_KEY_SHA256  the SHA-256 of the one-time key the server sends first
//   TRINA_TOOL_LOG         optional: a file that gets one line per request decision (method, host, path, decision; never
//                          a header or a body)
import { appendFileSync, chmodSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import net from 'node:net'
import { dirname } from 'node:path'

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

/** The kinds of the definitions of a GraphQL document ('query', 'mutation', 'subscription', 'fragment'), or null when
 * it does not lex or a definition starts with anything else (type system definitions, extensions). A small lexer of
 * the GraphQL grammar: comments, strings and block strings are skipped, so a word inside them never counts. */
export function graphqlKinds(doc) {
  const s = String(doc ?? '')
  const kinds = []
  let i = 0, depth = 0, expect = true, pending = null
  const nameAt = (j) => { const m = /^[_A-Za-z][_0-9A-Za-z]*/.exec(s.slice(j, j + 256)); return m ? m[0] : '' }
  while (i < s.length) {
    const c = s[i]
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === ',' || c === '﻿') { i++; continue }
    if (c === '#') { while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++; continue }
    // a string outside a selection set (a description) is not part of an executable document
    if (c === '"' && depth === 0) return null
    if (s.startsWith('"""', i)) {
      i += 3
      while (i < s.length && !s.startsWith('"""', i)) i += s.startsWith('\\"""', i) ? 4 : 1
      if (i >= s.length) return null
      i += 3; continue
    }
    if (c === '"') {
      i++
      while (i < s.length && s[i] !== '"') { if (s[i] === '\n' || s[i] === '\r') return null; i += s[i] === '\\' ? 2 : 1 }
      if (i >= s.length) return null
      i++; continue
    }
    if (c === '{') {
      if (depth === 0 && expect) { kinds.push('query'); expect = false } // the shorthand query
      if (depth === 0 && pending) { kinds.push(pending); pending = null }
      depth++; i++; continue
    }
    if (c === '}') { depth--; if (depth < 0) return null; if (depth === 0) expect = true; i++; continue }
    if (/[_A-Za-z]/.test(c)) {
      const n = nameAt(i)
      if (depth === 0 && expect) {
        if (!['query', 'mutation', 'subscription', 'fragment'].includes(n)) return null
        pending = n; expect = false
      }
      i += n.length; continue
    }
    if (/[-0-9]/.test(c)) { const m = /^-?[0-9][0-9.eE+-]*/.exec(s.slice(i, i + 64)); if (!m) return null; i += m[0].length; continue }
    if ('!$&()[]:=@|'.includes(c)) { i++; continue }
    if (s.startsWith('...', i)) { i += 3; continue }
    return null
  }
  if (depth !== 0 || pending || !kinds.length) return null
  return kinds
}

/** Does a GraphQL request body only read? One JSON object whose `query` is a document of queries and fragments; no
 * mutation, no subscription, no batch, no persisted query without its text. */
export function graphqlReadOnly(body) {
  let v
  try { v = JSON.parse(body) } catch { return { ok: false, reason: 'a GraphQL body that is not JSON' } }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, reason: 'a batch or a non-object GraphQL body' }
  if (typeof v.query !== 'string') return { ok: false, reason: 'a GraphQL body with no query text' }
  const kinds = graphqlKinds(v.query)
  if (!kinds) return { ok: false, reason: 'a GraphQL document this proxy cannot read' }
  if (!kinds.includes('query')) return { ok: false, reason: 'a GraphQL document with no query' }
  const bad = kinds.find((k) => k !== 'query' && k !== 'fragment')
  if (bad) return { ok: false, reason: `a GraphQL ${bad}: this team tool only reads` }
  return { ok: true }
}

export const GRAPHQL_MAX_BYTES = 256 * 1024
async function readBody(request, max) {
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks = []
  let n = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    n += value.byteLength
    if (n > max) { try { await reader.cancel() } catch {} ; return null }
    chunks.push(value)
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8')
}

/** Is `p` (a request path, no query) the tool's GraphQL endpoint? The same matcher as the deny rules: any letter case,
 * a trailing slash, a format suffix (`/graphql/`, `/GraphQL`, `/graphql.json`), so no spelling of the endpoint that an
 * upstream serves as GraphQL reaches it without the body check. */
export const isGraphqlPath = (policy, p) => !!policy.graphql && patternRe(policy.graphql, 'i', true).test(p)

/** The request around a GraphQL body: a POST with no query string (a `?query=` would carry a second document), a JSON
 * body (`content-type: application/json`, parameters allowed) and no content-encoding (a compressed body is not the text
 * the check reads). null when it may go on to the body check, else why not. */
export function graphqlRequestProblem(method, target, headers) {
  if (String(method).toUpperCase() !== 'POST') return 'a GraphQL request that is not a POST'
  if (String(target).includes('?')) return 'a query string on the GraphQL endpoint'
  const [rawType, ...params] = String(headers?.get?.('content-type') ?? '').split(';')
  if (rawType.trim().toLowerCase() !== 'application/json') return 'a GraphQL body that is not application/json'
  // the body is read as UTF-8: no other charset (utf-16 would hide a mutation from the check)
  for (const p of params) {
    const [k, v = ''] = p.split('=').map((x) => x.trim().toLowerCase())
    if (k === 'charset' && v.replace(/^"|"$/g, '') !== 'utf-8') return 'a GraphQL body in a charset other than UTF-8'
  }
  if (headers?.has?.('content-encoding')) return 'an encoded GraphQL body'
  return null
}

/** The token (as written and URL-encoded) out of a log line: a path can hold it when someone pasted it into an
 * argument; the run's request log is read by the server (the audit row, the caller) */
export function hideToken(text, token) {
  let t = String(text)
  for (const v of token ? [token, encodeURIComponent(token)] : []) if (v.length >= 8) t = t.split(v).join('••••')
  return t
}

/** srt's filterRequest for a policy and token. Never throws on its own (srt denies on a throw, which is also safe).
 * policy.graphql: path of the tool's GraphQL endpoint ('/graphql' for gh): a request to it (isGraphqlPath) gets the
 * header only when it is a plain JSON POST (graphqlRequestProblem) whose body only reads (graphqlReadOnly). */
export function filterFor(policy, token, log = () => {}) {
  return async (request, info) => {
    const host = info?.target?.host ?? new URL(request.url).hostname
    const target = info?.requestTarget ?? new URL(request.url).pathname + new URL(request.url).search
    let d = toolDecision(policy, { host, method: request.method, target, scheme: info?.scheme })
    if (d.action === 'inject' && isGraphqlPath(policy, target.split('?')[0])) {
      const why = graphqlRequestProblem(request.method, target, request.headers)
      if (why) d = { action: 'deny', reason: why }
      else {
        const body = await readBody(request, GRAPHQL_MAX_BYTES)
        const g = body === null ? { ok: false, reason: 'a GraphQL body over 256 KB' } : graphqlReadOnly(body)
        if (!g.ok) d = { action: 'deny', reason: g.reason }
      }
    }
    log(hideToken(`${request.method} ${host} ${target.split('?')[0]} ${d.action}${d.reason ? ` (${d.reason})` : ''}`, token))
    if (d.action === 'deny') return { action: 'deny', status: 403, reason: d.reason }
    if (d.action === 'plain') return { action: 'allow', removeHeaders: ['authorization'] }
    return { action: 'allow', removeHeaders: ['authorization'], setHeaders: [['authorization', `Bearer ${token}`]] }
  }
}

export const HANDOFF_MS = 30_000
/** What srt-tool.mjs answers to the server's nonce: HMAC-SHA256 keyed with the SHA-256 of the one-time key (all this
 * process holds of it), so the server knows it talks to the process the run started with that hash, not to whatever
 * else made a socket at the path first (team-cli/handoff.ts sendToken checks it before the token leaves). */
export const handoffProof = (keySha256, nonce) => createHmac('sha256', Buffer.from(keySha256, 'hex')).update(`srt-tool\n${nonce}`).digest('hex')

/** Takes the token over a one-shot unix socket at `sock` (the run's host folder `h`, which no sandbox sees): exactly
 * one connection. The server sends `hello <nonce>`, this answers `proof <handoffProof>`, the server sends the one-time
 * key whose SHA-256 is `keySha256` and then {"token": "..."}, each on a line, and this answers `ok`. The socket is
 * removed before this returns, so it is gone before srt makes the sandbox. Rejects on a wrong key, a timeout or a bad
 * line. */
export function takeToken(sock, keySha256, ms = HANDOFF_MS) {
  return new Promise((resolve, reject) => {
    let done = false
    const finish = (err, token) => { if (done) return; done = true; clearTimeout(t); srv.close(); try { unlinkSync(sock) } catch {} ; err ? reject(err) : resolve(token) }
    const srv = net.createServer((c) => {
      srv.close()
      let buf = '', proved = false
      c.setEncoding('utf8')
      c.on('data', (d) => {
        buf += d
        if (buf.length > 64 * 1024) { c.destroy(); finish(new Error('handoff: too long')); return }
        const lines = buf.split('\n')
        if (!proved) {
          if (lines.length < 2) return
          const m = /^hello ([0-9a-f]{64})$/.exec(lines[0].trim())
          if (!m) { c.destroy(); finish(new Error('handoff: no hello')); return }
          c.write(`proof ${handoffProof(keySha256, m[1])}\n`)
          proved = true
          buf = lines.slice(1).join('\n')
          return
        }
        if (lines.length < 3) return
        const key = lines[0].trim()
        const want = Buffer.from(keySha256, 'hex'), got = createHash('sha256').update(key).digest()
        if (want.length !== 32 || !timingSafeEqual(want, got)) { c.destroy(); finish(new Error('handoff: wrong key')); return }
        let token = ''
        try { token = String(JSON.parse(lines[1]).token ?? '') } catch {}
        if (!token || /[\r\n]/.test(token)) { c.destroy(); finish(new Error('handoff: no token')); return }
        c.end('ok\n')
        finish(null, token)
      })
      c.on('error', () => finish(new Error('handoff: connection error')))
      c.on('close', () => finish(new Error('handoff: the connection closed before the token came')))
    })
    const t = setTimeout(() => finish(new Error('handoff: no connection in time')), ms)
    srv.on('error', (e) => finish(e))
    // connecting needs write on the socket. Run as the server account (the direct path), the server is its owner: 0600.
    // Run as the run account, the server account connects as group or other: 0622 (write only, which is all connect
    // needs). Only the server account (the folder's owner, 0700) and this run's account (its ACL entry on this run's
    // `h`, mycel-ctl devenv-acl hostFolder) can reach the folder at all.
    srv.listen(sock, () => {
      try { chmodSync(sock, process.getuid?.() === statSync(dirname(sock)).uid ? 0o600 : 0o622) } catch {}
    })
  })
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())
if (isMain && process.argv[2] !== '--self-test') {
  // the policy file, the handoff socket and the key's hash: never the token. They leave the environment before srt
  // starts (srt passes its environment to the command)
  const policyFile = process.env.TRINA_TOOL_POLICY, sock = process.env.TRINA_TOOL_SOCK, keySha = process.env.TRINA_TOOL_KEY_SHA256 ?? '', logFile = process.env.TRINA_TOOL_LOG
  for (const k of ['TRINA_TOOL_POLICY', 'TRINA_TOOL_SOCK', 'TRINA_TOOL_KEY_SHA256', 'TRINA_TOOL_LOG', 'TRINA_TOOL_TOKEN']) delete process.env[k]
  if (!policyFile || !sock || !/^[0-9a-f]{64}$/.test(keySha)) { console.error('srt-tool: TRINA_TOOL_POLICY, TRINA_TOOL_SOCK and TRINA_TOOL_KEY_SHA256 are needed'); process.exit(2) }
  const policy = JSON.parse(readFileSync(policyFile, 'utf8'))
  const log = logFile ? (l) => { try { appendFileSync(logFile, l + '\n') } catch {} } : () => {}
  let token
  try { token = await takeToken(sock, keySha) } catch (e) { console.error(`srt-tool: ${e.message}`); process.exit(2) }
  const { SandboxManager } = await import('./node_modules/@anthropic-ai/sandbox-runtime/dist/index.js')
  const initialize = SandboxManager.initialize
  SandboxManager.initialize = (config, ask, ...rest) =>
    initialize({ ...config, network: { ...config.network, filterRequest: filterFor(policy, token, log) } }, ask, ...rest)
  // refused connections (a host on no list, a refused sink): one line each, for the run's audit
  const seen = new Set()
  SandboxManager.getSandboxViolationStore().subscribe((all) => {
    for (const v of all ?? []) { const l = String(v?.line ?? ''); if (l && !seen.has(l)) { seen.add(l); log(hideToken(`refused ${l}`, token).slice(0, 300)) } }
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
  const gq = [
    ['{"query":"query { viewer { login } }"}', true],
    ['{"query":"{ viewer { login } }"}', true],
    ['{"query":"query Q($a: String) { repo(name: $a) { ...F } } fragment F on Repo { id }"}', true],
    ['{"query":"# mutation\\nquery { x(s: \\"mutation {\\") }"}', true],
    ['{"query":"mutation { createIssue(input: {}) { id } }"}', false],
    ['{"query":"query { a } mutation M { b }"}', false],
    ['{"query":"subscription { a }"}', false],
    ['[{"query":"{ a }"}]', false],
    ['{"query":"query { a "}', false],
    ['{"query":"type X { a: Int }"}', false],
    ['{"extensions":{"persistedQuery":{}}}', false],
  ]
  for (const [b, ok] of gq) if (graphqlReadOnly(b).ok !== ok) bad.push(`graphql ${b}`)
  // every spelling of the GraphQL endpoint gets the body check; only a plain JSON POST with no query string goes on to it
  const gp = { graphql: '/graphql' }
  for (const [p, want] of [['/graphql', true], ['/graphql/', true], ['/GraphQL', true], ['/graphql.json', true], ['/graphqlx', false], ['/repos/a/b', false]]) if (isGraphqlPath(gp, p) !== want) bad.push(`graphql path ${p}`)
  const H = (o) => new Headers(o)
  for (const [m, t, h, want] of [
    ['POST', '/graphql', H({ 'content-type': 'application/json; charset=utf-8' }), null],
    ['POST', '/graphql', H({ 'content-type': 'application/json; charset=utf-16' }), 'charset'],
    ['POST', '/graphql', H({ 'content-type': 'application/json; charset="UTF-8"' }), null],
    ['POST', '/graphql?query=mutation', H({ 'content-type': 'application/json' }), 'q'],
    ['POST', '/graphql?', H({ 'content-type': 'application/json' }), 'q'],
    ['POST', '/graphql', H({ 'content-type': 'application/graphql' }), 't'],
    ['POST', '/graphql', H({}), 't'],
    ['POST', '/graphql', H({ 'content-type': 'application/json', 'content-encoding': 'gzip' }), 'e'],
    ['GET', '/graphql', H({ 'content-type': 'application/json' }), 'm'],
  ]) if ((graphqlRequestProblem(m, t, h) === null) !== (want === null)) bad.push(`graphql request ${m} ${t}`)
  const f = filterFor({ injectHosts: ['api.github.com'], httpAllow: [{ method: 'POST', path: '/graphql' }], httpDeny: [], graphql: '/graphql' }, 'T')
  const ask = (t, body) => f(new Request(`https://api.github.com${t}`, { method: 'POST', body, headers: { 'content-type': 'application/json' } }), { target: { host: 'api.github.com' }, requestTarget: t, scheme: 'https' })
  if ((await ask('/graphql/', '{"query":"mutation { a }"}')).action !== 'deny') bad.push('a mutation to /graphql/')
  if ((await ask('/graphql', '{"query":"query { a }"}')).action !== 'allow') bad.push('a query to /graphql')
  if ((await ask('/graphql?x=1', '{"query":"query { a }"}')).action !== 'deny') bad.push('a query string on /graphql')
  console.log(bad.length ? `bad: ${bad.join(', ')}` : 'ok')
  process.exit(bad.length ? 1 : 0)
}
