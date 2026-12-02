// trina-chrome: <app> in Chrome for the person's own AI apps on this computer (docs/decisions/
// 20261201-chrome-standalone-local-mcp.md). One program, several modes:
//   trina-chrome mcp                      the MCP server an AI app starts (stdio)
//   trina-chrome chrome-extension://…/    the helper (Chrome starts it so, for our extension ids only)
//   trina-chrome install [--profiles=installed|all|none] [--only=claude,codex,claude-desktop] [--dry-run]
//   trina-chrome connect --all            turn on every profile (store pages where the extension is missing)
//   trina-chrome uninstall | status | version
import os from 'node:os'
import path from 'node:path'
import { browserEnv, extensionIds, pathsFor, pathsOfProgram } from './paths'
import { runHost, VERSION } from './host'
import { runMcp } from './mcp'
import { install, parseOnly, registerHost, status, uninstall } from './install'
import { checklistText, ConnectAll } from './connect-all'
import { liveProfiles } from './peers'
import fs from 'node:fs'

const home = os.homedir()
const mode0 = process.argv[2] ?? ''
// the helper and the MCP server use the folder they run from; install and uninstall use this HOME's
const paths = (mode0 === 'mcp' || mode0.startsWith('chrome-extension://') ? pathsOfProgram() : null) ?? pathsFor(home)
const args = process.argv.slice(2)
const flag = (name: string) => args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
/** `--name=value` or `--name value` */
const value = (name: string) => {
  const i = args.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (i < 0) return undefined
  return args[i]!.includes('=') ? args[i]!.slice(args[i]!.indexOf('=') + 1) : args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1] : ''
}
const log = (l: string) => process.stdout.write(`${l}\n`)
/** this program's own file (a compiled program is its own executable) */
const self = path.basename(process.execPath).startsWith('bun') || path.basename(process.execPath).startsWith('node') ? undefined : process.execPath

async function main() {
  const mode = args[0] ?? ''
  if (mode.startsWith('chrome-extension://')) {
    return runHost({ paths, origin: mode, stdin: process.stdin, stdout: process.stdout, exit: (c) => process.exit(c) })
  }
  // `install --dev` (tests, development): the dev id and the browser overrides from here on
  if (mode === 'install' && flag('dev')) {
    fs.mkdirSync(paths.base, { recursive: true, mode: 0o700 })
    fs.writeFileSync(paths.devFlag, 'the public development extension id is allowed\n', { mode: 0o600 })
  }
  const env = browserEnv(paths)
  const ids = extensionIds(paths)
  const deps = { paths, env, ids, home, log, ...(self ? { self } : {}) }
  switch (mode) {
    case 'mcp':
      // the helper's manifests follow the program and any browser installed since (Claude Code does the same)
      if (fs.existsSync(paths.program)) try { registerHost({ env, ids, paths }) } catch { /* the tools say what is missing */ }
      runMcp({ paths, env, ids }, { stdin: process.stdin, stdout: process.stdout, exit: (c) => process.exit(c) })
      return
    case 'install': {
      const p = value('profiles')
      const only = parseOnly(value('only'))
      if (typeof only === 'string') { log(`! ${only}`); process.exit(2) }
      const ok = await install(deps, { profiles: p === 'all' || p === 'none' ? p : 'installed', dryRun: !!flag('dry-run'), dev: !!flag('dev'), ...(only ? { only } : {}) })
      process.exit(ok ? 0 : 1)
    }
    case 'connect': {
      const job = new ConnectAll({ env, ids, live: () => liveProfiles(paths.run) }, { stores: true, onChange: () => {} })
      const rows = await job.run(10 * 60_000)
      log(checklistText(rows))
      process.exit(0)
    }
    case 'uninstall':
      uninstall(deps)
      process.exit(0)
    case 'status':
      status(deps)
      process.exit(0)
    case 'version': case '--version':
      log(VERSION)
      process.exit(0)
    default:
      log('trina-chrome: install | uninstall | status | connect --all | mcp | version')
      process.exit(mode ? 2 : 0)
  }
}

void main().catch((e) => {
  process.stderr.write(`trina-chrome: ${String((e as Error)?.message ?? e)}\n`)
  process.exit(1)
})
