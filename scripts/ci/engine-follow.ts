// Following new Claude Code and Codex CLI releases (docs/AGENTS/plan/20261201-0615-engine-auto-follow.md; workflow
// .github/workflows/engine-follow.yml). CI holds no Claude or ChatGPT login (Trina never owns one): it runs only the
// part of the engine gate that needs none, and a bump it opens is never ready without a person's login checks.
//
//   bun scripts/ci/engine-follow.ts check [--claude <v>] [--codex <v>]     newer stable releases than versions.json
//   bun scripts/ci/engine-follow.ts fetch --engine claude|codex --version <v> --out <dir>   the macOS arm64 binary,
//                                                                          checked (manifest checksum / GitHub digest)
//   bun scripts/ci/engine-follow.ts prepare --engine claude|codex --version <v> [--codex-bin <path> | --catalog-file <f>]
//                                                                          versions.json (+ the guides' install line, or
//                                                                          the Codex catalog from the bundled list)
//   bun scripts/ci/engine-follow.ts summary --engine claude|codex --from <v> --to <v>     the release notes between,
//                                                                          with the items that touch the locked profile
//   bun scripts/ci/engine-follow.ts redact <file>                          a log with secrets and sign-in values blanked
//   bun scripts/ci/engine-follow.ts verify-lock                           engines.lock.json matches versions.json
//   bun scripts/ci/engine-follow.ts check-gate <dir> --engine e --version v   a gate artifact's files and result, checked
//   bun scripts/ci/engine-follow.ts check-bump <dir> --engine e --version v   a bump folder against BUMP_DIGESTS
//
// `check` writes claude=<v> / codex=<v> (empty: nothing newer, or a PR / issue for it is open already) to $GITHUB_OUTPUT.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { catalogFromCache, checkEnginesLock, checkLockedCatalog, codexCatalogName, DEFAULT_LOCK, ENGINES_DIR, pinnedVersion } from '../linux/lock-engines'

const REPO = path.resolve(import.meta.dir, '..', '..')
export const CLAUDE_BASE = 'https://downloads.claude.ai/claude-code-releases'
/** Claude Code's channel this follows: `stable` (a week or so behind `latest`, fewer bumps) */
export const CLAUDE_CHANNEL = 'stable'
export const CODEX_REPO = 'openai/codex'
export type Engine = 'claude' | 'codex'
export const PIN_KEY: Record<Engine, 'claude-code' | 'codex-cli'> = { claude: 'claude-code', codex: 'codex-cli' }
/** the guides whose install command names the Claude Code pin (tests/unit/docs-claude-pin.test.ts keeps them on it) */
export const CLAUDE_GUIDES = ['docs/INSTALL.md', 'docs/OFFICE.md', 'docs/OFFICE.en.md', 'docs/install/guide.html', 'docs/office/guide.html', 'scripts/office/README.txt']

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/

/** -1 / 0 / 1 for plain X.Y.Z versions */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (pa[i]! !== pb[i]!) return pa[i]! < pb[i]! ? -1 : 1
  return 0
}

/** the newer of `latest` over `pinned`, or null (not newer, or not a plain release version) */
export function newerThan(pinned: string, latest: string | null | undefined): string | null {
  const v = (latest ?? '').trim()
  return VERSION.test(v) && VERSION.test(pinned) && compareVersions(v, pinned) > 0 ? v : null
}

/** "rust-v0.172.0" -> "0.172.0"; a pre-release tag (alpha, beta, rc) -> null */
export function codexTagVersion(tag: string): string | null {
  const m = /^rust-v(\d+\.\d+\.\d+)$/.exec(tag.trim())
  return m ? m[1]! : null
}

/**
 * A log or a note with what must never reach an issue or a PR blanked: Anthropic and OpenAI keys and tokens, our
 * proxy tokens, GitHub tokens, Bearer / Basic values, private keys, JWTs, and the values of sign-in addresses (code,
 * state, code_challenge, token ...). Lines are also cut, so one runaway line cannot carry a whole file.
 */
export function redact(text: string, maxLine = 2000): string {
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[private key]')
    .replace(/\bsk-ant-[A-Za-z0-9]{2,8}-[A-Za-z0-9_-]{8,}/g, 'sk-ant-[redacted]')
    .replace(/\bsk-(?:proj-|or-v1-)?[A-Za-z0-9_-]{20,}/g, 'sk-[redacted]')
    .replace(/\bmpx_[A-Za-z0-9_-]{8,}/g, 'mpx_[redacted]')
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, 'gh_[redacted]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}/g, 'github_pat_[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[jwt]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]')
    .replace(/([?&#](?:code|state|code_challenge|code_verifier|token|access_token|refresh_token|id_token|key)=)[^&\s"'<>]+/gi, '$1[redacted]')
    .replace(/((?:api[_-]?key|token|secret|password)["']?\s*[:=]\s*["']?)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[redacted]')
    .split('\n').map((l) => (l.length > maxLine ? l.slice(0, maxLine) + ' …[cut]' : l)).join('\n')
}

/** what a release note item touches in the locked profile (engine/claude.ts, engine/codex.ts, the sign-in) */
export const RISK_WORDS: Record<Engine, { area: string; re: RegExp }[]> = {
  claude: [
    { area: 'built-in plugins / mods', re: /\bbuilt-?in (?:plugin|mod)s?\b|\bmods? (?:that|which) (?:run|load)|enabledPlugins/i },
    { area: 'tools', re: /--tools\b|allowedTools|disallowedTools|\bToolSearch\b|\bWebSearch\b|\bWebFetch\b|\bbuilt-?in tools?\b|\bnew tools?\b|`[A-Z][A-Za-z]+` tool\b/ },
    { area: 'stream-json / -p', re: /stream-json|\binit (?:event|message)|`-p`|\bheadless\b|--print|--output-format|--input-format/ },
    { area: 'permissions', re: /dontAsk|permission mode|--permission-mode|--restricted|deny rules?|denyInsteadOfPrompting/ },
    { area: 'sub-agents', re: /\bsub-?agents?\b|\bAgent tool\b|--agents\b|FORK_SUBAGENT|SUBAGENT/i },
    { area: 'compaction / sessions', re: /compact_boundary|microcompact|compaction|--resume|session files?|transcript/i },
    { area: 'settings / hooks / skills', re: /--setting-sources|--settings\b|\bhooks?\b|\bskills?\b|CLAUDE\.md|AGENTS\.md|slash commands?/i },
    { area: 'sign-in / tokens', re: /setup-token|sign-?in link|\bauth status\b|CLAUDE_CODE_OAUTH|OAuth token|oat0\d/i },
    { area: 'environment switches', re: /\b(?:CLAUDE_CODE|CLAUDE_AGENT_SDK|DISABLE|ENABLE|ANTHROPIC)_[A-Z0-9_]+\b/ },
    { area: 'MCP', re: /--mcp-config|strict-mcp|\bMCP (?:server|tool)s?\b/ },
  ],
  codex: [
    { area: 'model catalog', re: /models?[_ ]cache|model catalog|model metadata|shell_type|tool_mode|code mode/i },
    { area: 'tools / sandbox', re: /\bsandbox|\bshell tools?\b|apply_patch|unified_exec|exec-server|approval polic/i },
    { area: 'exec events', re: /`codex exec`|exec --json|--json\b|\bitem\.(?:started|completed)|thread\.started/i },
    { area: 'features / config', re: /feature flag|\bfeatures\.|--enable|--disable|-c \b|config overrides?/i },
    { area: 'web search', re: /web[_ ]search|\bweb\.run\b|alpha\/search|literature search/i },
    { area: 'sub-agents', re: /multi[_-]agent|\bcollab|sub-?agents?/i },
    { area: 'MCP', re: /\bMCP (?:server|tool)s?\b|mcp_servers/i },
    { area: 'login', re: /codex login|auth\.json|login status|API key login|device (?:code|auth)/i },
  ],
}
/** surfaces the server never runs (editors, desktop apps, the terminal UI, other clouds): not flagged */
const NOT_OURS = /^\[(?:VSCode|VS Code|JetBrains|IDE|Desktop|Windows|Remote Control|Claude Tag)\]|\b(?:fullscreen|spinner|status ?line|keybinding|Vim mode|TUI|Bedrock|Vertex|Foundry)\b/i

/** one item per "- " line of a section; a line that does not start a new item goes on with the one above */
function itemsOf(section: string): string[] {
  const out: string[] = []
  for (const l of section.split('\n')) {
    if (/^\s*[-*] /.test(l)) out.push(l.replace(/^\s*[-*] /, '').trim())
    else if (out.length && l.trim() && !/^#/.test(l)) out[out.length - 1] += ' ' + l.trim()
  }
  return out
}

/** Claude Code's CHANGELOG.md: the "## <version>" sections after `from` up to `to`, newest first */
export function claudeSections(changelog: string, from: string, to: string): { version: string; items: string[] }[] {
  const parts = changelog.split(/^## /m).slice(1)
  return parts.map((p) => { const nl = p.indexOf('\n'); return { version: p.slice(0, nl).trim(), body: p.slice(nl + 1) } })
    .filter((s) => VERSION.test(s.version) && compareVersions(s.version, from) > 0 && compareVersions(s.version, to) <= 0)
    .map((s) => ({ version: s.version, items: itemsOf(s.body) }))
}

/** the release-note summary: every item that touches the locked profile, by version, then a count of the others */
export function summarize(engine: Engine, sections: { version: string; items: string[] }[], from: string, to: string): string {
  const name = engine === 'claude' ? 'Claude Code' : 'Codex CLI'
  const lines = [`### ${name} ${from} → ${to}: release notes that touch the locked profile`, '']
  let flagged = 0, total = 0
  for (const s of sections) {
    const hits = s.items.filter((it) => !NOT_OURS.test(it)).map((it) => ({ it, areas: RISK_WORDS[engine].filter((w) => w.re.test(it)).map((w) => w.area) })).filter((x) => x.areas.length)
    total += s.items.length
    if (!hits.length) continue
    lines.push(`**${s.version}**`)
    for (const h of hits) { flagged++; lines.push(`- [${h.areas.join(', ')}] ${h.it.slice(0, 400)}`) }
    lines.push('')
  }
  lines.push(`${flagged} of ${total} items flagged by keyword (a first filter: a person still reads every flagged item, and skims the rest).`)
  return redact(lines.join('\n'))
}

// ---------------- network ----------------
async function get(url: string, o: { json?: boolean; github?: boolean } = {}): Promise<any> {
  const headers: Record<string, string> = { 'user-agent': 'trina-ax-engine-follow' }
  if (o.github) { headers.accept = 'application/vnd.github+json'; if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}` }
  const r = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(60_000) })
  if (!r.ok) throw new Error(`GET ${url}: HTTP ${r.status}`)
  return o.json ? r.json() : r.text()
}
export const latestClaude = async () => (await get(`${CLAUDE_BASE}/${CLAUDE_CHANNEL}`)).trim() as string
export async function latestCodex(): Promise<string | null> {
  const rel = await get(`https://api.github.com/repos/${CODEX_REPO}/releases/latest`, { json: true, github: true })
  return rel?.prerelease || rel?.draft ? null : codexTagVersion(String(rel?.tag_name ?? ''))
}

export type GhList = (args: string[]) => { exitCode: number; stdout: string }
const ghList: GhList = (args) => { const r = Bun.spawnSync(['gh', ...args], { stdout: 'pipe', stderr: 'pipe' }); return { exitCode: r.exitCode, stdout: r.stdout.toString() } }
/** An open PR or issue of this workflow names that version already: nothing to do again. A failed or unreadable
 * lookup counts as open (fail closed): the run skips that version rather than opening a second PR or issue. */
export function alreadyOpen(engine: Engine, v: string, gh: GhList = ghList): boolean {
  const title = `${engine === 'claude' ? 'Claude Code' : 'Codex CLI'} ${v}`
  for (const kind of ['pr', 'issue']) {
    const r = gh([kind, 'list', '--state', 'open', '--search', `"${title}" in:title`, '--json', 'number', '--jq', 'length'])
    const n = Number(r.stdout.trim())
    if (r.exitCode !== 0 || r.stdout.trim() === '' || !Number.isInteger(n)) { console.error(`${kind} lookup for "${title}" failed: treated as open`); return true }
    if (n > 0) return true
  }
  return false
}

/** what a gate job's artifact may hold, at these exact paths (the gate ran the new engine, so nothing in it is code
 * to run; the report job only reads result.txt and the logs as text, and takes the Codex catalog as checked data) */
const GATE_FILES = /^(result\.txt|catalog\.json|logs\/gate-[a-z-]+\.log)$/
const MAX_GATE_FILE = 8 * 1024 * 1024
/** Lists a downloaded gate artifact and refuses anything but regular files at the allowed paths (no symlink, no
 * folder outside logs/, no "..", no file over 8 MB). Returns the relative paths. */
export function checkGateArtifact(dir: string): string[] {
  const out: string[] = []
  const walk = (rel: string) => {
    for (const name of fs.readdirSync(path.join(dir, rel))) {
      const r = rel ? `${rel}/${name}` : name
      if (name === '..' || name === '.' || r.includes('..')) throw new Error(`gate artifact: bad name ${JSON.stringify(r)}`)
      const st = fs.lstatSync(path.join(dir, r))
      if (st.isSymbolicLink()) throw new Error(`gate artifact: ${r} is a symlink`)
      if (st.isDirectory()) { if (r !== 'logs') throw new Error(`gate artifact: unexpected folder ${r}`); walk(r); continue }
      if (!st.isFile()) throw new Error(`gate artifact: ${r} is not a regular file`)
      if (!GATE_FILES.test(r)) throw new Error(`gate artifact: unexpected file ${r}`)
      if (st.size > MAX_GATE_FILE) throw new Error(`gate artifact: ${r} is too big`)
      out.push(r)
    }
  }
  walk('')
  return out.sort()
}

/** the files of one engine's bump, at their repository paths (engine-follow-report.sh bump_files says the same) */
export function bumpFiles(engine: Engine, version: string): string[] {
  return ['versions.json', 'scripts/linux/engines.lock.json', ...(engine === 'claude' ? CLAUDE_GUIDES : [`scripts/linux/engines/codex-${version}.model_catalog.json`])].sort()
}

/** A downloaded `bumps/bump-<engine>` folder against the bump job's own outputs: exactly the expected regular files
 * (no symlink, nothing more), each with the SHA-256 the bump job reported ("engine<TAB>path<TAB>sha256" lines). A gate
 * process that uploaded an artifact of that name first cannot make it pass. */
export function checkBumpDir(dir: string, engine: Engine, version: string, digests: string): void {
  const want = bumpFiles(engine, version)
  const have: string[] = []
  const walk = (rel: string) => {
    for (const name of fs.readdirSync(path.join(dir, rel))) {
      const r = rel ? `${rel}/${name}` : name
      const st = fs.lstatSync(path.join(dir, r))
      if (st.isSymbolicLink()) throw new Error(`bump: ${r} is a symlink`)
      if (st.isDirectory()) { walk(r); continue }
      if (!st.isFile()) throw new Error(`bump: ${r} is not a regular file`)
      have.push(r)
    }
  }
  walk('')
  if (JSON.stringify(have.sort()) !== JSON.stringify(want)) throw new Error(`bump: files ${JSON.stringify(have)}, expected ${JSON.stringify(want)}`)
  const exp = new Map(digests.split('\n').map((l) => l.split('\t')).filter((x) => x.length === 3 && x[0] === engine).map((x) => [x[1]!, x[2]!]))
  for (const f of want) {
    const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex')
    if (!/^[0-9a-f]{64}$/.test(exp.get(f) ?? '') || exp.get(f) !== sha) throw new Error(`bump: ${f} does not match the bump job's digest`)
  }
}

/** A gate's result.txt, strictly: engine and version must be the ones the (trusted) check job asked for */
export function readGateResult(text: string, want: { engine: Engine; version: string }): { ok: boolean; steps: string } {
  const kv = Object.fromEntries(text.split('\n').filter(Boolean).map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)] }))
  if (kv.engine !== want.engine || kv.version !== want.version) throw new Error(`gate result is for ${kv.engine} ${kv.version}, not ${want.engine} ${want.version}`)
  if (kv.ok !== 'true' && kv.ok !== 'false') throw new Error('gate result: ok is not true or false')
  const steps = String(kv.steps ?? '')
  if (!/^[a-z: -]{0,300}$/.test(steps)) throw new Error('gate result: bad steps line')
  return { ok: kv.ok === 'true', steps }
}

/** The Codex catalog a gate made from its binary's bundled list, as data: a regular file, JSON, that version's,
 * every model locked (no shell, no apply_patch, direct tools). Returns the parsed catalog. */
export function checkCatalogFile(file: string, version: string): any {
  const st = fs.lstatSync(file)
  if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_GATE_FILE) throw new Error('catalog: not a regular file of a sane size')
  const j = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (j?.client_version !== version) throw new Error(`catalog: client_version ${String(j?.client_version)}, not ${version}`)
  checkLockedCatalog(j)
  return j
}

async function sha256File(f: string): Promise<string> {
  return crypto.createHash('sha256').update(new Uint8Array(await Bun.file(f).arrayBuffer())).digest('hex')
}

/** the macOS arm64 binary of that version, checked: Claude Code by its release manifest's checksum, Codex by GitHub's
 * asset digest. Returns the executable's path. */
export async function fetchEngine(engine: Engine, v: string, out: string): Promise<string> {
  if (!VERSION.test(v)) throw new Error(`not a version: ${v}`)
  fs.mkdirSync(out, { recursive: true })
  if (engine === 'claude') {
    const manifest = JSON.parse(await get(`${CLAUDE_BASE}/${v}/manifest.json`))
    const want = manifest?.platforms?.['darwin-arm64']?.checksum
    if (typeof want !== 'string' || !/^[0-9a-f]{64}$/.test(want)) throw new Error('claude manifest: no darwin-arm64 checksum')
    const bin = path.join(out, 'claude')
    fs.writeFileSync(bin, new Uint8Array(await (await fetch(`${CLAUDE_BASE}/${v}/darwin-arm64/claude`, { signal: AbortSignal.timeout(600_000) })).arrayBuffer()))
    if (await sha256File(bin) !== want) { fs.rmSync(bin); throw new Error('claude: checksum does not match the manifest') }
    fs.chmodSync(bin, 0o755)
    return bin
  }
  const rel = await get(`https://api.github.com/repos/${CODEX_REPO}/releases/tags/rust-v${v}`, { json: true, github: true })
  const asset = (rel.assets ?? []).find((a: any) => a.name === 'codex-aarch64-apple-darwin.tar.gz')
  const digest = asset?.digest?.startsWith('sha256:') ? asset.digest.slice(7) : null
  if (!asset || !digest) throw new Error(`codex ${v}: no digest for the macOS arm64 archive`)
  const tgz = path.join(out, 'codex.tar.gz')
  fs.writeFileSync(tgz, new Uint8Array(await (await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(600_000) })).arrayBuffer()))
  if (await sha256File(tgz) !== digest) { fs.rmSync(tgz); throw new Error('codex: SHA-256 does not match GitHub\'s digest') }
  const x = Bun.spawnSync(['tar', '-xzf', tgz, '-C', out, 'codex-aarch64-apple-darwin'], { stderr: 'pipe' })
  if (x.exitCode !== 0) throw new Error(`codex: unpacking failed: ${x.stderr.toString().slice(0, 200)}`)
  fs.rmSync(tgz)
  const bin = path.join(out, 'codex')
  fs.renameSync(path.join(out, 'codex-aarch64-apple-darwin'), bin)
  fs.chmodSync(bin, 0o755)
  return bin
}

/** versions.json's value for the engine, set to `v` (a note after the version is not kept: the pin is the version) */
export function setPin(versionsJson: string, engine: Engine, v: string): string {
  const key = PIN_KEY[engine]
  const re = new RegExp(`("${key}"\\s*:\\s*")[^"]*(")`)
  if (!re.test(versionsJson)) throw new Error(`versions.json has no "${key}"`)
  return versionsJson.replace(re, `$1${v}$2`)
}

/** a guide's install lines (`install.sh | bash -s X`, `claude install X`) moved from `from` to `to` */
export function moveGuidePins(text: string, from: string, to: string): string {
  const f = from.replaceAll('.', '\\.')
  return text.replace(new RegExp(`(install\\.sh \\| bash -s |claude install )${f}\\b`, 'g'), `$1${to}`)
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const engineArg = (): Engine => { const e = arg('--engine'); if (e !== 'claude' && e !== 'codex') throw new Error('--engine claude|codex'); return e }

if (import.meta.main) {
  const cmd = process.argv[2]
  const versions = () => JSON.parse(fs.readFileSync(path.join(REPO, 'versions.json'), 'utf8')) as Record<string, string>
  if (cmd === 'check') {
    const v = versions()
    const res: Record<Engine, string> = { claude: '', codex: '' }
    for (const e of ['claude', 'codex'] as const) {
      const pinned = pinnedVersion(v, PIN_KEY[e])
      const forced = arg(`--${e}`)
      const latest = forced ? forced : e === 'claude' ? await latestClaude() : await latestCodex()
      const newer = forced && VERSION.test(forced) ? forced : newerThan(pinned, latest)
      const open = newer && !forced ? alreadyOpen(e, newer) : false
      res[e] = newer && !open ? newer : ''
      console.log(`${e}: pinned ${pinned}, ${forced ? 'asked for' : `${e === 'claude' ? CLAUDE_CHANNEL : 'latest release'}`} ${latest ?? '?'}${open ? ' (a PR or issue for it is open)' : ''} -> ${res[e] || 'nothing to do'}`)
    }
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `claude=${res.claude}\ncodex=${res.codex}\n`)
  } else if (cmd === 'fetch') {
    console.log(await fetchEngine(engineArg(), arg('--version') ?? '', arg('--out') ?? ''))
  } else if (cmd === 'prepare') {
    const e = engineArg(), v = arg('--version') ?? ''
    if (!VERSION.test(v)) throw new Error('--version X.Y.Z')
    const vf = path.join(REPO, 'versions.json')
    const before = pinnedVersion(versions(), PIN_KEY[e])
    fs.writeFileSync(vf, setPin(fs.readFileSync(vf, 'utf8'), e, v))
    if (e === 'claude') {
      for (const g of CLAUDE_GUIDES) { const f = path.join(REPO, g); fs.writeFileSync(f, moveGuidePins(fs.readFileSync(f, 'utf8'), before, v)) }
    } else {
      // the locked catalog from the list this Codex carries (no account in CI): marked as such in the PR, a person
      // replaces it with an account's models_cache.json of this version before merging (lock-engines.ts --codex-models)
      const f = path.join(ENGINES_DIR, path.basename(codexCatalogName(v)))
      const given = arg('--catalog-file')
      if (given) {
        // the report side: a catalog a gate made, checked as data and written by this code (never copied as it came)
        const catalog = checkCatalogFile(given, v)
        fs.writeFileSync(f, JSON.stringify(catalog, null, 1) + '\n')
        console.log(`${path.relative(REPO, f)} (checked, from the gate): ${checkLockedCatalog(catalog).join(', ')}`)
        console.log(`${PIN_KEY[e]}: ${before} -> ${v}`)
        process.exit(0)
      }
      const bin = arg('--codex-bin')
      if (!bin) throw new Error('--codex-bin <path> (the catalog comes from its bundled list) or --catalog-file <file>')
      const r = Bun.spawnSync([bin, 'debug', 'models', '--bundled'], { stdout: 'pipe', stderr: 'pipe', env: { PATH: '/usr/bin:/bin', HOME: fs.mkdtempSync(path.join(process.env.RUNNER_TEMP ?? '/tmp', 'codex-home-')) } })
      if (r.exitCode !== 0) throw new Error(`codex debug models --bundled failed: ${redact(r.stderr.toString()).slice(0, 300)}`)
      const cache = { client_version: v, models: JSON.parse(r.stdout.toString()).models }
      const catalog = catalogFromCache(cache, v)
      const models = checkLockedCatalog(catalog)
      fs.writeFileSync(f, JSON.stringify(catalog, null, 1) + '\n')
      console.log(`${path.relative(REPO, f)} (from the bundled list): ${models.join(', ')}`)
    }
    console.log(`${PIN_KEY[e]}: ${before} -> ${v}`)
  } else if (cmd === 'summary') {
    const e = engineArg(), from = arg('--from') ?? '', to = arg('--to') ?? ''
    let sections: { version: string; items: string[] }[]
    if (e === 'claude') sections = claudeSections(await get('https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md'), from, to)
    else {
      sections = []
      for (let page = 1; page <= 5; page++) {
        const rels = await get(`https://api.github.com/repos/${CODEX_REPO}/releases?per_page=50&page=${page}`, { json: true, github: true }) as any[]
        for (const r of rels) {
          const v = codexTagVersion(String(r.tag_name ?? ''))
          if (v && compareVersions(v, from) > 0 && compareVersions(v, to) <= 0) sections.push({ version: v, items: itemsOf(String(r.body ?? '')) })
        }
        if (rels.length < 50) break
      }
      sections.sort((a, b) => compareVersions(b.version, a.version))
    }
    console.log(summarize(e, sections, from, to))
  } else if (cmd === 'check-gate') {
    // check-gate <dir> --engine e --version v: the artifact's listing, then its result (prints ok=true|false and steps)
    const dir = process.argv[3]!
    checkGateArtifact(dir)
    const r = readGateResult(fs.readFileSync(path.join(dir, 'result.txt'), 'utf8'), { engine: engineArg(), version: arg('--version') ?? '' })
    console.log(`ok=${r.ok}\nsteps=${r.steps}`)
  } else if (cmd === 'check-bump') {
    // check-bump <dir> --engine e --version v (BUMP_DIGESTS: the bump job's output)
    checkBumpDir(process.argv[3]!, engineArg(), arg('--version') ?? '', process.env.BUMP_DIGESTS ?? '')
    console.log('bump files match the bump job')
  } else if (cmd === 'verify-lock') {
    // engines.lock.json in shape and on versions.json's pins (the report job commits the gate's lock as it came)
    const vf = arg('--versions'), lf = arg('--lock')
    const v = vf ? JSON.parse(fs.readFileSync(vf, 'utf8')) as Record<string, string> : versions()
    checkEnginesLock(JSON.parse(fs.readFileSync(lf ?? DEFAULT_LOCK, 'utf8')), { claude: pinnedVersion(v, 'claude-code'), codex: pinnedVersion(v, 'codex-cli') })
    console.log('engines.lock.json matches versions.json')
  } else if (cmd === 'redact') {
    process.stdout.write(redact(fs.readFileSync(process.argv[3]!, 'utf8')))
  } else {
    console.error('usage: engine-follow.ts check | fetch | prepare | summary | redact (see the head of this file)')
    process.exit(2)
  }
}
