// trina-chrome: <app> in Chrome for the person's own AI apps on this computer (docs/decisions/
// 20261201-chrome-standalone-local-mcp.md). One program, several modes:
//   trina-chrome mcp                      the MCP server an AI app starts (stdio)
//   trina-chrome chrome-extension://…/    the helper (Chrome starts it so, for our extension ids only)
//   trina-chrome install [--profiles=installed|all|check|none] [--only=claude,codex,claude-desktop] [--no-skill] [--dry-run]
//   trina-chrome connect --all            turn on every profile (store pages where the extension is missing)
//   trina-chrome uninstall [--gui] | status | version
//   trina-chrome setup                    the installer people double-click (the Mac app's launcher runs this; the
//                                         Windows exe started with no arguments does the same)
import os from 'node:os'
import path from 'node:path'
import { browserEnv, extensionIds, ownInstall, pathsFor, pathsOfProgram, sysOf } from './paths'
import { runHost, VERSION } from './host'
import { refreshSkills } from './skill'
import { runMcp } from './mcp'
import { StaleCheck } from './stale'
import { install, parseOnly, registerHost, removeOldCopies, skillRefused, status, uninstall } from './install'
import { terminalOutput } from './console'
import { hardenProcess } from './child'
import { macDialogs, printDialogs, runSetup, runUninstallGui, systemLocale, windowsDialogs, type SetupDeps } from './setup'
import { checklistText, ConnectAll } from './connect-all'
import { liveProfiles } from './peers'
import fs from 'node:fs'

const home = os.homedir()
const sys = sysOf()
const mode0 = process.argv[2] ?? ''
// the helper, the MCP server and an uninstall started from Settings › Apps use the folder they run from; install and
// setup use this person's
const own = mode0 === 'mcp' || mode0 === 'uninstall' || mode0.startsWith('chrome-extension://') ? pathsOfProgram() : null
const paths = own ?? pathsFor(home)
const args = process.argv.slice(2)
const flag = (name: string) => args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
/** `--name=value` or `--name value` */
const value = (name: string) => {
  const i = args.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (i < 0) return undefined
  return args[i]!.includes('=') ? args[i]!.slice(args[i]!.indexOf('=') + 1) : args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1] : ''
}
// Windows: typed in a terminal, the (GUI) program writes to that terminal's console (console.ts); Chrome's helper and
// the MCP server talk over their pipes and never attach
const term = mode0 === 'mcp' || mode0.startsWith('chrome-extension://') ? null : terminalOutput()
const log = (l: string) => { if (term) term(`${l}\n`); else process.stdout.write(`${l}\n`) }
/** this program's own file (a compiled program is its own executable) */
const self = path.basename(process.execPath).startsWith('bun') || path.basename(process.execPath).startsWith('node') ? undefined : process.execPath

const APP_NAME = 'Trina AX for Claude Code and Codex'

function setupDeps(): SetupDeps {
  const env = browserEnv(paths)
  const quiet = process.env.TRINA_CHROME_NO_DIALOG === '1'
  return {
    paths, env, ids: extensionIds(paths), home, log, ...(self ? { self } : {}), sys, version: VERSION, appName: APP_NAME,
    dialogs: quiet ? printDialogs(log) : sys === 'win32' ? windowsDialogs() : macDialogs(),
    locale: systemLocale(sys),
  }
}

async function main() {
  // Windows: out of the folder it was started in (Downloads, for the installer); no program from the working folder
  hardenProcess(sys)
  // Windows: double-clicked, the exe gets no arguments: it is the installer
  const mode = args[0] ?? (sys === 'win32' && self ? 'setup' : '')
  if (mode.startsWith('chrome-extension://')) {
    if (sys === 'win32') removeOldCopies(paths.bin)
    return runHost({ paths, origin: mode, stdin: process.stdin, stdout: process.stdout, exit: (c) => process.exit(c) })
  }
  if (mode === 'setup') {
    if (sys === 'linux') { log('On Linux, install the trina-chrome package (or use the setup command).'); process.exit(2) }
    process.exit(await runSetup(setupDeps()))
  }
  if (mode === 'uninstall' && flag('gui')) process.exit(runUninstallGui(setupDeps()))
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
      // the helper's manifests follow the program and any browser installed since (Claude Code does the same); on
      // Windows the registry keys point at one manifest for every browser already, so nothing to do at each start. Only
      // the person's own install: a copy run from another folder never points their browsers at itself
      if (sys !== 'win32' && fs.existsSync(paths.program) && ownInstall(paths, home, sys)) try { registerHost({ env, ids, paths }) } catch { /* the tools say what is missing */ }
      if (sys === 'win32') removeOldCopies(paths.bin)
      // our skills follow the program's version (only an unchanged one of ours; docs/decisions/20261206-chrome-agent-skill.md)
      try { if (!skillRefused(paths) && ownInstall(paths, home, sys)) refreshSkills(home, process.env, sys, VERSION) } catch { /* the old guide stays */ }
      // a session that outlives an update says so (stale.ts): only a program run from its install folder looks at its file
      runMcp({ paths, env, ids, ...(own && self ? { stale: new StaleCheck({ file: own.program, version: VERSION }) } : {}) }, { stdin: process.stdin, stdout: process.stdout, exit: (c) => process.exit(c) })
      return
    case 'install': {
      const p = value('profiles')
      const only = parseOnly(value('only'))
      if (typeof only === 'string') { log(`! ${only}`); process.exit(2) }
      const ok = await install(deps, { profiles: p === 'all' || p === 'none' || p === 'check' ? p : 'installed', dryRun: !!flag('dry-run'), dev: !!flag('dev'), ...(only ? { only } : {}), skill: !flag('no-skill') })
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
      log('trina-chrome: setup | install | uninstall | status | connect --all | mcp | version')
      process.exit(mode ? 2 : 0)
  }
}

void main().catch((e) => {
  const line = `trina-chrome: ${String((e as Error)?.message ?? e)}\n`
  if (term) term(line); else process.stderr.write(line)
  process.exit(1)
})
