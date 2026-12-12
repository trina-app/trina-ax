// What a team CLI tool's run may be asked to do (docs/AGENTS/plan/20261211-0010-team-cli-run.md, 20261210-1714-team-
// cli-tools.md section 3): its subcommands and, for each, an exhaustive list of flags. Anything else is refused before
// a process starts. The parser reads `--flag value`, `--flag=value`, combined short flags (`-abc`; a flag that takes a
// value only last, its value the next word or the rest of the word) and `--` (every word after it is a positional).
// There is no global deny list: a flag that no subcommand lists never passes (--jq, --template, --web, --log ...).
// A flag's value may start with '-' (`gh issue list --search "-label:bug"`) where the tool's own parser takes the next
// word as the value whatever it is (cobra/pflag: gh, supabase). wrangler's (yargs) reads a next word that starts with
// '-' as a flag of its own, so there such a value must be written `--flag=-value`.
import type { CatalogId } from './catalog'

export interface FlagSpec { long: string; short?: string; value: boolean }
export interface SubcommandSpec {
  /** the words of the subcommand, e.g. ['pr', 'list'] */
  path: string[]
  flags: FlagSpec[]
  /** how many positional words it takes at most (a number, a branch, a tag) */
  maxPositional: number
  /** reads only (a scheduled run may run it; PR 2b) */
  read: boolean
  /** changes or deletes something that cannot be undone: never Always (PR 2b) */
  destructive?: boolean
}

const f = (long: string, short?: string, value = true): FlagSpec => ({ long, ...(short ? { short } : {}), value })
const bool = (long: string, short?: string): FlagSpec => f(long, short, false)

/** every gh subcommand names its repository (there is no checkout in the run) */
const REPO = f('repo', 'R')
const JSON_FIELDS = f('json')
const LIMIT = f('limit', 'L')

/** v1: gh reads only (owner and coordinator, 2026-12-11) */
const GH: SubcommandSpec[] = [
  { path: ['auth', 'status'], flags: [f('hostname', 'h'), bool('active', 'a')], maxPositional: 0, read: true },
  { path: ['repo', 'view'], flags: [JSON_FIELDS, f('branch', 'b')], maxPositional: 1, read: true },
  { path: ['pr', 'list'], flags: [REPO, JSON_FIELDS, LIMIT, f('state', 's'), f('base', 'B'), f('head', 'H'), f('assignee', 'a'), f('author', 'A'), f('label', 'l'), f('search', 'S'), bool('draft', 'd')], maxPositional: 0, read: true },
  { path: ['pr', 'view'], flags: [REPO, JSON_FIELDS, bool('comments', 'c')], maxPositional: 1, read: true },
  { path: ['pr', 'checks'], flags: [REPO, JSON_FIELDS, bool('required'), bool('fail-fast')], maxPositional: 1, read: true },
  { path: ['pr', 'diff'], flags: [REPO, bool('patch'), bool('name-only'), f('color')], maxPositional: 1, read: true },
  { path: ['issue', 'list'], flags: [REPO, JSON_FIELDS, LIMIT, f('state', 's'), f('assignee', 'a'), f('author', 'A'), f('label', 'l'), f('mention'), f('milestone', 'm'), f('search', 'S')], maxPositional: 0, read: true },
  { path: ['issue', 'view'], flags: [REPO, JSON_FIELDS, bool('comments', 'c')], maxPositional: 1, read: true },
  { path: ['run', 'list'], flags: [REPO, JSON_FIELDS, LIMIT, f('branch', 'b'), f('workflow', 'w'), f('user', 'u'), f('event', 'e'), f('status', 's'), f('commit', 'c'), f('created')], maxPositional: 0, read: true },
  { path: ['run', 'view'], flags: [REPO, JSON_FIELDS, f('job', 'j'), f('attempt', 'a'), bool('verbose', 'v'), bool('exit-status')], maxPositional: 1, read: true },
  { path: ['workflow', 'list'], flags: [REPO, JSON_FIELDS, LIMIT, bool('all', 'a')], maxPositional: 0, read: true },
  { path: ['workflow', 'view'], flags: [REPO, f('ref', 'r'), bool('yaml', 'y')], maxPositional: 1, read: true },
  { path: ['release', 'list'], flags: [REPO, JSON_FIELDS, LIMIT, bool('exclude-drafts'), bool('exclude-pre-releases'), f('order', 'O')], maxPositional: 0, read: true },
  { path: ['release', 'view'], flags: [REPO, JSON_FIELDS], maxPositional: 1, read: true },
]

/** v1: wrangler reads only; a Worker is named with --name (there is no project folder in the run). No `deployments
 * list`: it reads each version's details, which hold the Worker's plain_text bindings (catalog.ts denies them, as it
 * denies a Worker's settings) */
const WRANGLER: SubcommandSpec[] = [
  { path: ['whoami'], flags: [bool('account'), bool('json')], maxPositional: 0, read: true },
  { path: ['versions', 'list'], flags: [f('name'), bool('json')], maxPositional: 0, read: true },
  { path: ['kv', 'namespace', 'list'], flags: [], maxPositional: 0, read: true },
  { path: ['kv', 'key', 'list'], flags: [f('namespace-id'), f('prefix'), bool('remote')], maxPositional: 0, read: true },
  { path: ['d1', 'list'], flags: [bool('json')], maxPositional: 0, read: true },
  { path: ['d1', 'info'], flags: [bool('json')], maxPositional: 1, read: true },
]
/** v1: supabase reads only; a project is named with --project-ref / --project-id */
const SUPABASE: SubcommandSpec[] = [
  { path: ['projects', 'list'], flags: [f('output', 'o')], maxPositional: 0, read: true },
  { path: ['functions', 'list'], flags: [f('project-ref'), f('output', 'o')], maxPositional: 0, read: true },
  { path: ['branches', 'list'], flags: [f('project-ref'), f('output', 'o')], maxPositional: 0, read: true },
  { path: ['gen', 'types', 'typescript'], flags: [f('project-id'), f('schema', 's')], maxPositional: 0, read: true },
]

/** v1: vercel reads only. There is no linked project in the run: `list` names its project (or --all), and --scope
 * picks the team (a token scoped to a team that is not its owner's default needs it; `teams list` names the slugs). No `logs`, `inspect --logs` (build logs may print a secret, as
 * gh's run logs are denied), `env`, and no --json on `inspect` and `project list` (the raw objects, not the table) */
const SCOPE = f('scope', 'S')
const PAGE = [f('limit', 'n'), f('next')]
const VERCEL_LIST: Omit<SubcommandSpec, 'path'> = { flags: [SCOPE, bool('json'), ...PAGE, bool('all', 'a'), f('environment', 'e'), f('status'), f('meta'), f('policy')], maxPositional: 1, read: true }
const VERCEL_PROJECTS: Omit<SubcommandSpec, 'path'> = { flags: [SCOPE, ...PAGE, f('query', 'q')], maxPositional: 0, read: true }
const VERCEL_DOMAINS: Omit<SubcommandSpec, 'path'> = { flags: [SCOPE, bool('json'), ...PAGE], maxPositional: 0, read: true }
const VERCEL_TEAMS: Omit<SubcommandSpec, 'path'> = { flags: [f('next')], maxPositional: 0, read: true }
const VERCEL: SubcommandSpec[] = [
  { path: ['whoami'], flags: [SCOPE, bool('json')], maxPositional: 0, read: true },
  { path: ['list'], ...VERCEL_LIST },
  { path: ['ls'], ...VERCEL_LIST },
  // no --wait/--timeout: it polls every 250 ms until the run's time limit
  { path: ['inspect'], flags: [SCOPE], maxPositional: 1, read: true },
  { path: ['project', 'list'], ...VERCEL_PROJECTS },
  { path: ['project', 'ls'], ...VERCEL_PROJECTS },
  { path: ['domains', 'list'], ...VERCEL_DOMAINS },
  { path: ['domains', 'ls'], ...VERCEL_DOMAINS },
  { path: ['teams', 'list'], ...VERCEL_TEAMS },
  { path: ['teams', 'ls'], ...VERCEL_TEAMS },
]

export const SUBCOMMANDS: Readonly<Record<CatalogId, readonly SubcommandSpec[]>> = { gh: GH, vercel: VERCEL, wrangler: WRANGLER, supabase: SUPABASE }

/** Does the tool's own parser take the word after a value-taking flag as its value even when it starts with '-'?
 * cobra/pflag (gh, supabase) does; yargs (wrangler) and arg (vercel) do not. */
const NEXT_WORD_IS_VALUE: Readonly<Record<CatalogId, boolean>> = { gh: true, supabase: true, wrangler: false, vercel: false }

export type ArgvCheck = { ok: true; sub: SubcommandSpec; key: string } | { ok: false; reason: string }

const SAFE_WORD = /^[^\0\r\n]{0,4096}$/
/** a value that looks like a path or a URL to somewhere else is not a value any listed flag takes */
const PATHISH = /^(?:\/|~|\.\.?\/|[A-Za-z]:\\|file:|https?:)/

/** Checks one run's argv (the words after the program) against the tool's list. */
export function checkArgv(tool: CatalogId, args: readonly string[]): ArgvCheck {
  if (args.length > 64) return { ok: false, reason: 'too many arguments' }
  if (args.reduce((n, a) => n + a.length, 0) > 16 * 1024) return { ok: false, reason: 'the arguments are too long' }
  for (const a of args) if (typeof a !== 'string' || !SAFE_WORD.test(a)) return { ok: false, reason: 'an argument with a NUL or a line break' }
  const subs = SUBCOMMANDS[tool] ?? []
  // the longest subcommand path the words start with (flags may not come before it)
  const sub = [...subs].sort((a, b) => b.path.length - a.path.length).find((s) => s.path.every((w, i) => args[i] === w))
  if (!sub) return { ok: false, reason: `${tool} ${args.slice(0, 2).join(' ')}: not a subcommand this team tool allows (allowed: ${subs.map((s) => s.path.join(' ')).join(', ')})` }
  const rest = args.slice(sub.path.length)
  const byLong = new Map(sub.flags.map((x) => [x.long, x]))
  const byShort = new Map(sub.flags.filter((x) => x.short).map((x) => [x.short!, x]))
  let positional = 0
  const name = sub.path.join(' ')
  // inWord: the value is part of the flag's own word (`--flag=v`, `-fv`), never read as a flag by any parser
  const value = (flag: FlagSpec, v: string | undefined, inWord: boolean): string | null => {
    if (v === undefined) return `--${flag.long} needs a value`
    if (!inWord && v.startsWith('-') && v !== '-' && !NEXT_WORD_IS_VALUE[tool]) return `--${flag.long} needs a value, not ${v.slice(0, 40)} (write --${flag.long}=${v.slice(0, 40)})`
    if (PATHISH.test(v)) return `--${flag.long}: a path or address is not allowed here`
    return null
  }
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!
    if (a === '--') {
      const after = rest.slice(i + 1)
      if (after.some((w) => PATHISH.test(w))) return { ok: false, reason: `${tool} ${name}: a path or address is not allowed as an argument` }
      positional += after.length
      break
    }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=')
      const long = a.slice(2, eq < 0 ? undefined : eq)
      const flag = byLong.get(long)
      if (!flag) return { ok: false, reason: `${tool} ${name}: --${long.slice(0, 40)} is not allowed` }
      if (!flag.value) { if (eq >= 0) return { ok: false, reason: `--${long} takes no value` }; continue }
      const err = value(flag, eq >= 0 ? a.slice(eq + 1) : rest[++i], eq >= 0)
      if (err) return { ok: false, reason: err }
      continue
    }
    if (a.startsWith('-') && a.length > 1) {
      const letters = a.slice(1)
      for (let j = 0; j < letters.length; j++) {
        const flag = byShort.get(letters[j]!)
        if (!flag) return { ok: false, reason: `${tool} ${name}: -${letters[j]} is not allowed` }
        if (!flag.value) continue
        // a value-taking letter: the rest of the word is its value, or the next word
        const err = j + 1 < letters.length ? value(flag, letters.slice(j + 1), true) : value(flag, rest[++i], false)
        if (err) return { ok: false, reason: err }
        break
      }
      continue
    }
    if (PATHISH.test(a)) return { ok: false, reason: `${tool} ${name}: a path or address is not allowed as an argument` }
    positional++
  }
  if (positional > sub.maxPositional) return { ok: false, reason: `${tool} ${name} takes at most ${sub.maxPositional} argument${sub.maxPositional === 1 ? '' : 's'}` }
  return { ok: true, sub, key: `${tool} ${name}` }
}
