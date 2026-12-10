// Full internet for one run of the dev environment (docs/DECISIONS.md "Dev environment: sites a person allows").
// install-srt.sh puts this file next to srt's cli.js as full.mjs, owned by root. It runs srt's own CLI, but gives
// SandboxManager an ask callback for the hosts that are on no list. srt calls the callback only when strictAllowlist is
// false (the runner writes false only for a person who turned Full internet on), and only after its deny list (the
// team server, metadata names). With strictAllowlist true this file acts as cli.js.
//
// The callback allows a public host NAME only. srt's resolved-address guard then refuses a name that resolves to a loopback,
// link-local, metadata, private (deniedResolvedAddresses) or own address. The guard does not judge an IP literal or the
// loopback names (srt 0.0.81 resolved-address-guard.js: "hostnames only"), so the callback refuses those itself:
// 127.0.0.1, 169.254.169.254, 2852039166, 0x7f.1, [::1], localhost and *.localhost never pass (macOS check 2026-11-06:
// without this, 127.0.0.1 and 169.254.169.254 went through the proxy).
import { appendFileSync, writeFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { SandboxManager } from './node_modules/@anthropic-ai/sandbox-runtime/dist/index.js'
import { canonicalizeHost } from './node_modules/@anthropic-ai/sandbox-runtime/dist/sandbox/parent-proxy.js'

/** Names of the local network and of metadata services. The same list as LOCAL_SUFFIXES in
 * shared/src/dev-env-domains.ts (this file cannot import it; tests/unit/dev-env-srt.test.ts checks that they agree). */
export const LOCAL_SUFFIXES = ['localhost', 'local', 'internal', 'lan', 'corp', 'home', 'home.arpa', 'intranet', 'private', 'localdomain', 'test', 'invalid', 'example']

/** A host name that is not an address, not a local name and not under a denied host; anything else is refused.
 * `denied`: the settings' deniedDomains. srt checks them before the callback, but on its own canonical form, which
 * keeps one of two trailing dots ("team.example.com.."): this check does not depend on that. */
export function fullAllows(host, denied = []) {
  const raw = String(host ?? '').replace(/^\[|\]$/g, '')
  if (!raw || raw.includes('%')) return false
  const c = (canonicalizeHost(raw) ?? '').toLowerCase()
  // one trailing dot is the same name; more than one, or an empty label, is not a host name
  const h = c.endsWith('.') ? c.slice(0, -1) : c
  if (!h || h.endsWith('.') || h.includes('..') || isIP(h) || isIP(raw)) return false
  if (LOCAL_SUFFIXES.some((s) => h === s || h.endsWith('.' + s))) return false
  for (const d of denied) {
    const n = String(d).toLowerCase().replace(/^\*\./, '').replace(/\.$/, '')
    if (n && (h === n || h.endsWith('.' + n))) return false
  }
  return /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(h)
}

const ask = (denied) => async ({ host }) => (fullAllows(host, denied) ? true : { allow: false, reason: 'Full internet allows public host names only, not addresses, local names or the team server' })

const initialize = SandboxManager.initialize
SandboxManager.initialize = (config, _ask, ...rest) =>
  initialize(config, config?.network?.strictAllowlist === false ? ask([...(config.network.deniedDomains ?? [])]) : undefined, ...rest)

/** The deny record of one run (docs/decisions/20261207-devenv-net-one-card.md): the server asks for it with the
 * environment variable TRINA_SRT_DENY_RECORD (never an argv flag: an older full.mjs passes argv on to cli.js, and an
 * unknown flag there would fail every run). The variable leaves this process's environment before cli.js loads, so
 * the command never sees it. srt records every refused connection in its violation store; in strict-allowlist mode a
 * host on no list is refused with the reason below. Each new host goes into the file at once (a run killed by
 * SIGKILL keeps what it had); only the count line is written at exit. The store keeps the last 100 entries and hands
 * over that whole tail on each change, so the set of hosts seen is what keeps the real ones behind a flood. */
export const RECORD_ENV = 'TRINA_SRT_DENY_RECORD'
export const RECORD_MAX_HOSTS = 200
const NOT_LISTED = /^deny network-outbound (.{1,300}):(\d{1,5}) \(host is not on the allow list\)$/

/** The host of one violation line that srt wrote for a host on no list, else null. */
export function deniedHostOf(line) {
  const m = NOT_LISTED.exec(String(line ?? ''))
  if (!m) return null
  const h = m[1].replace(/^\[|\]$/g, '').toLowerCase()
  return h.length <= 253 && /^[a-z0-9_.:-]+$/.test(h) ? h : null
}

/** Keeps the distinct hosts; `write` gets each new one (at most RECORD_MAX_HOSTS), `count()` all of them. */
export function denyRecorder(write) {
  const seen = new Set()
  return {
    take(violations) {
      for (const v of violations ?? []) {
        const h = deniedHostOf(v?.line)
        if (!h || seen.has(h)) continue
        seen.add(h)
        if (seen.size <= RECORD_MAX_HOSTS) write(h)
      }
    },
    count: () => seen.size,
  }
}

const recordFile = process.env[RECORD_ENV]
delete process.env[RECORD_ENV]
if (recordFile && process.argv[2] !== '--self-test') {
  try {
    // made before srt reads its settings, so the settings' denyRead of this file finds it (bwrap and Seatbelt)
    writeFileSync(recordFile, '', { mode: 0o600 })
    const rec = denyRecorder((h) => { try { appendFileSync(recordFile, `${h}\n`) } catch {} })
    SandboxManager.getSandboxViolationStore().subscribe((all) => rec.take(all))
    process.on('exit', () => { try { appendFileSync(recordFile, `#count ${rec.count()}\n`) } catch {} })
  } catch { /* no record: the server falls back to the command's own words */ }
}

if (process.argv[2] !== '--self-test') await import('./cli.js')
else {
  const denied = ['team.trina.app']
  const no = ['127.0.0.1', '169.254.169.254', '2852039166', '0x7f.1', '127.1', '127.0.0.1.', '[::1]', '::ffff:127.0.0.1', 'localhost', 'localhost.', 'a.localhost', '10.0.0.1', 'fe80::1%eth0', 'x', '',
    'metadata.google.internal', 'printer.local', 'router.lan', 'team.trina.app', 'Team.Trina.App.', 'team.trina.app..', 'x.team.trina.app', 'a..example.com']
  const yes = ['example.com', 'example.com.', 'api.example.co.uk', 'trina.app']
  const bad = [...no.filter((h) => fullAllows(h, denied)), ...yes.filter((h) => !fullAllows(h, denied))]
  // the deny record: only "not on the allow list" lines, each host once, the count beyond the cap
  const got = []
  const rec = denyRecorder((h) => got.push(h))
  rec.take([{ line: 'deny network-outbound reddit.com:443 (host is not on the allow list)' }, { line: 'deny network-outbound reddit.com:443 (host is not on the allow list)' },
    { line: 'deny network-outbound 10.0.0.1:80 (resolved address is denied)' }, { line: 'deny network-outbound team.trina.app:443 (host is on the deny list)' }])
  for (let i = 0; i < RECORD_MAX_HOSTS + 5; i++) rec.take([{ line: `deny network-outbound h${i}.example.com:443 (host is not on the allow list)` }])
  if (got[0] !== 'reddit.com' || got.length !== RECORD_MAX_HOSTS || rec.count() !== RECORD_MAX_HOSTS + 6 || process.env[RECORD_ENV] !== undefined) bad.push('deny record')
  console.log(bad.length ? `bad: ${bad.join(', ')}` : 'ok')
  process.exit(bad.length ? 1 : 0)
}
