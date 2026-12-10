// Everything a route module gets: config, DB, logger, file service, services of other components, and the engine
// core (tools gate + launcher), started on first use.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Database } from 'bun:sqlite'
import { uuidv7 } from '@mycel/shared'
import { setInternalErrorLog } from './tools/internal-error'
import { anthropicGateway, DEFAULT_PROXY_PORT, gatewayHost, gatewayModelIds, isManaged, type AppConfig } from './app-config'
import { resolveLayout } from './system/layout'
import { defaultConfig, engineSandboxProfile, findCodexBin, type ServerConfig } from './config'
import { brokerOf, startCredentialMaintenance } from './credentials/maintenance'
import { codexCatalogFor, lockedCatalogModels } from './engine/codex'
import { FileService } from './files/service'
import { trackSkillChanges } from './skills/changes'
import { trackSkillVersions } from './skills/versions'
import { startVersionNotes } from './skills/version-note'
import { membersOnlyOnce } from './chat/members-only-once'
import { markTeamShares } from './chat/team-shares'
import type { Logger } from './log'
import type { AppBindings } from './http/env'
import { startServer, type Running } from './server'
import type { LauncherSandbox } from './native'
import { launcherHeldLogin } from './native'
import { CLAUDE_CONNECT_HOSTS } from './proxy/connect'
import { startRefreshTerminator } from './proxy/refresh-terminator'
import { noSessions, nullRealtime, type Services } from './services'
import { engineSockets, socketPathMessage, tooLongSockets, type SocketPathProblem } from './system/sockets'
import pkg from '../package.json'
import { hostKind } from './system/deployment'
import { hostMessages } from './system/messages-linux'
import { setManageDefault } from './auth/manage-context'

/** Release builds set the version at bundle time (scripts/build-bundle.ts: --define process.env.MYCEL_BUILD_VERSION). */
export const SERVER_VERSION: string = process.env.MYCEL_BUILD_VERSION || pkg.version

export interface AppContext {
  config: AppConfig
  /** stage-1 engine/file configuration derived from config */
  engineConfig: ServerConfig
  db: Database
  log: Logger
  version: string
  /** random id of this server start (WebSocket resume epoch) */
  epoch: string
  startedAt: number
  /** team folder access through the policy function (stage 1) */
  files: FileService
  services: Services
  /** "METHOD /path" -> route module, filled by RouteKit */
  implemented: Map<string, string>
  /** The finished app's fetch (set by buildApp). The relay client calls it in-process with the real client IP. */
  appFetch(req: Request, env: AppBindings): Promise<Response>
  /** Tools gate + launcher + turn registry (stage 1 core). Started on first call; throws a clear error when the
   * native helpers are not built or the engine can't run. */
  core(): Promise<Running>
  /** run on shutdown, last registered first */
  onClose(fn: () => void | Promise<void>): void
  close(): Promise<void>
}

export interface ContextOptions {
  config: AppConfig
  db: Database
  log: Logger
  /** override the engine core starter (tests) */
  startCore?: (ctx: AppContext) => Promise<Running>
}

export class CoreUnavailableError extends Error { name = 'CoreUnavailableError' }

/** The OS sandbox dev engine turns run under. macOS: scripts/macos/engine.sb with the owner's login opened (LOCAL_LOGIN=1)
 * and no model proxy. Before security audit r1 (os-layer #2) dev ran engines with no OS layer at all: the CLI's own
 * tool lockdown was the only thing between a turn (of any team member, through the relay) and everything the owner
 * can read and write. Missing profile or sandbox-exec = no engine (fail closed). Other platforms: none (no bwrap
 * profile for engines yet; the DEV banner says so). */
export function devEngineSandbox(platform: NodeJS.Platform = process.platform, profile = engineSandboxProfile()): LauncherSandbox | null {
  if (platform !== 'darwin') return null
  if (!fs.existsSync(profile)) throw new CoreUnavailableError(`engine sandbox profile missing (${profile}): engines will not run without it`)
  if (!fs.existsSync('/usr/bin/sandbox-exec')) throw new CoreUnavailableError('/usr/bin/sandbox-exec missing: engines will not run without the OS sandbox')
  return { profile, localLogin: true }
}

/** Engine sockets of this server whose paths do not fit in a Unix socket address (checked at start and before the
 * engine core starts; Diagnostics shows the same). */
export function socketPathProblems(config: AppConfig, engineConfig: ServerConfig): SocketPathProblem[] {
  const prodLauncher = config.mode === 'prod' ? config.engine.launcherSock ?? path.join(engineConfig.runDir, 'launcher.sock') : null
  return tooLongSockets(engineSockets(engineConfig.runDir, prodLauncher))
}

/** Dev / local-login: launcher runs as the current user; claude / codex from PATH (or config.engine.*Bin). */
export async function startLocalCore(ctx: AppContext): Promise<Running> {
  const cfg = ctx.engineConfig
  const gate = path.join(cfg.nativeBin, 'mycel-gate')
  if (!fs.existsSync(gate)) throw new CoreUnavailableError(`native helpers not built (${gate} missing): run \`bun run build:native\``)
  // without this the gate failed with "bind: invalid argument" and every chat said "the AI engine stopped unexpectedly"
  const long = socketPathProblems(ctx.config, cfg)
  if (long.length) throw new CoreUnavailableError(socketPathMessage(long, ctx.config.mode === 'dev'))
  const modelProxy = managedProxy(ctx)
  if (ctx.config.mode === 'prod') {
    // production: the launcher is a LaunchDaemon as _axagent (component G installs it); we only connect
    // The model proxy is the engine account's only network path (pf + engine sandbox allow just this port): model
    // requests get the turn's AI connection swapped in (Claude /v1, Codex /codex), the ChatGPT sign-in tunnels to
    // auth.openai.com through it (CONNECT). It runs whatever the auth mode (without managed mode it has no model path).
    const proxy = modelProxy ?? { ...prodProxyBase(ctx), broker: null }
    return startServer(cfg, { db: ctx.db, files: ctx.files, externalLauncher: ctx.config.engine.launcherSock ?? path.join(cfg.runDir, 'launcher.sock'), toolsSockMode: '0660', modelProxy: proxy })
  }
  const codex = findCodexBin(ctx.config.engine.codexBin)
  const allowCmds = [cfg.claudeBin, ...(codex ? [codex] : [])]
  if (modelProxy) {
    // dev + managed ("same user" rehearsal of production, tests/unit/g-subscription.test.ts): the engine runs as
    // the current user under the production sandbox profile (no owner login files, no direct HTTPS, only the proxy
    // port), with the model proxy and the per-turn token exactly as in production; no pf and no separate account
    const s = devEngineSandbox()
    return startServer(cfg, { db: ctx.db, files: ctx.files, modelProxy, launcher: { allowCmds, proxyPort: modelProxy.port, ...(s ? { sandbox: { ...s, localLogin: false, proxyPort: modelProxy.port } } : {}) } })
  }
  // the Mac user's Codex login opens to engines only when Codex is on (office mode turns it off)
  const sandbox = devEngineSandbox()
  const sessionRoots = [path.join(os.homedir(), '.claude', 'projects')]
  const tunnel = officeLoginProxy(ctx)
  if (tunnel) {
    // office mode with the Mac user's login (security round 4b): the engine sandbox gets no network but the proxy port
    // (no :443 to any address, no DNS). Claude Code's model requests go to the proxy's HTTP path, which checks every
    // body like managed mode and forwards the engine's own login (TC-359); only the login refresh tunnels (CONNECT to
    // CLAUDE_CONNECT_HOSTS for a running Claude turn's own processes)
    // the refresh host also answers the Messages API: its tunnel ends at the refresh terminator, which passes the
    // refresh only (TC-359)
    let refresh: ReturnType<typeof startRefreshTerminator>
    // the real refresh token stays with the launcher's Claude login broker; the engine holds a placeholder (TC-358)
    const login = launcherHeldLogin(path.join(cfg.runDir, 'private', 'launcher.sock'))
    try { refresh = startRefreshTerminator({ db: ctx.db, dir: path.join(tunnel.secretsDir, 'claude-refresh-ca'), log: tunnel.log, login }) } catch (e) {
      throw new CoreUnavailableError(`the Claude sign-in renewal certificate could not be made (${(e as Error).message}): engines will not run without it`)
    }
    ctx.onClose(() => refresh.stop())
    const modelProxy = { ...tunnel, refreshCaPem: refresh.caPem, connect: { ...tunnel.connect, terminate: { hosts: CLAUDE_CONNECT_HOSTS, dial: refresh.dial } } }
    return startServer(cfg, { db: ctx.db, files: ctx.files, modelProxy, launcher: { allowCmds, sessionRoots, ...(sandbox ? { sandbox: { ...sandbox, localCodex: !!codex, proxyPort: tunnel.port } } : {}) } })
  }
  return startServer(cfg, { db: ctx.db, files: ctx.files, launcher: { allowCmds, sessionRoots, ...(sandbox ? { sandbox: { ...sandbox, localCodex: !!codex } } : {}) } })
}

/** Office mode with the Mac user's own Claude login: the proxy that carries the engines' traffic (the checked HTTP
 * path with the engine's own login, TC-359; CONNECT to the login refresh host only; no credential in the proxy). null
 * in every other mode. */
export function officeLoginProxy(ctx: AppContext) {
  if (!ctx.config.office || ctx.config.engine.authMode !== 'local-login') return null
  return { ...prodProxyBase(ctx), broker: null, ownLogin: {}, connect: { claudeHosts: CLAUDE_CONNECT_HOSTS } }
}


function prodProxyBase(ctx: AppContext) {
  const inner = ctx.config.engine.proxyInnerPort
  return { port: ctx.config.engine.proxyPort ?? DEFAULT_PROXY_PORT, ...(inner ? { innerPort: inner } : {}), secretsDir: resolveLayout(ctx.config).secretsDir, log: ctx.log.child({ c: 'model-proxy' }) }
}

/** The locked Codex catalog's models (the proxy's Codex path forwards only these): prod next to the installed engine,
 * dev the copy chat/engines.ts writes into the data folder. */
export function codexCatalogModels(ctx: Pick<AppContext, 'config'>): string[] {
  const c = ctx.config
  return lockedCatalogModels(c.mode === 'prod' ? (c.engine.codexBin ? codexCatalogFor(c.engine.codexBin) : null) : path.join(c.dataDir, 'codex-catalog.json'))
}

/** managed mode: the model proxy settings (port, the team's AI connections); null in other modes */
export function managedProxy(ctx: AppContext) {
  if (!isManaged(ctx.config)) return null
  return { ...prodProxyBase(ctx), broker: brokerOf(ctx), codexModels: () => codexCatalogModels(ctx) }
}

export function createContext(o: ContextOptions): AppContext {
  const { config, db, log } = o
  fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 })
  fs.mkdirSync(config.teamRoot, { recursive: true, mode: 0o700 })
  const engineConfig = defaultConfig({
    teamRoot: config.teamRoot,
    dataDir: config.dataDir,
    authMode: config.engine.authMode,
    ...(config.engine.claudeBin ? { claudeBin: config.engine.claudeBin } : {}),
    ...(config.engine.runDir ? { runDir: config.engine.runDir } : {}),
    ...(config.engine.agentRoot ? { agentRoot: config.engine.agentRoot } : {}),
    ...(config.engine.agentUid !== undefined ? { agentUid: config.engine.agentUid } : {}),
  })
  // a tool call's internal error goes to this server's log with its reference (tools/internal-error.ts)
  setInternalErrorLog(log)
  const closers: (() => void | Promise<void>)[] = []
  let core: Promise<Running> | null = null
  const ctx: AppContext = {
    config, engineConfig, db, log,
    version: SERVER_VERSION,
    epoch: uuidv7(),
    startedAt: Date.now(),
    files: new FileService(db, engineConfig),
    services: { sessions: noSessions, realtime: nullRealtime, jobs: null, relay: null },
    implemented: new Map(),
    async appFetch() { throw new Error('appFetch used before buildApp finished') },
    core() {
      if (!core) {
        core = (o.startCore ?? startLocalCore)(ctx).then((r) => { closers.push(() => r.close()); if (r.proxy) ctx.services.modelProxy = r.proxy; return r })
        core.catch((e) => { log.error('engine core failed to start', { err: e }); core = null })
      }
      return core
    },
    onClose(fn) { closers.push(fn) },
    async close() {
      for (const fn of closers.splice(0).reverse()) {
        try { await fn() } catch (e) { log.error('close hook failed', { err: e }) }
      }
    },
  }
  // every change under skills/ is audited and announced to the owner and admins (skills/changes.ts)
  trackSkillChanges(ctx)
  // and every saved change to a skill is its next version (v1, v2, …) with a "what changed" line (skills/versions.ts)
  trackSkillVersions(ctx)
  startVersionNotes()
  // team projects are members only: once, what the owner and admins kept from reading every project by role goes
  // (chat/members-only-once.ts)
  void membersOnlyOnce(ctx)
  // every team project shares its new chats; a rollback build may have turned the column off (chat/team-shares.ts)
  try { markTeamShares(ctx.db, null, 'default') } catch (e) { ctx.log.warn('team project chat sharing not marked', { err: e }) }
  if (config.engine.authModeAlias) log.info(`authMode "${config.engine.authModeAlias}" is read as "managed"`)
  const gateway = anthropicGateway(config)
  if (gateway) log.info('engine.anthropicGateway: Claude requests go to the gateway, on its models only; Claude subscription connections are off', { gateway: gatewayHost(gateway), models: gatewayModelIds(gateway) })
  // managed mode: the older single token file / company keys / Codex login become AI connections (once), the daily
  // ChatGPT refresh and expiry notices run (credentials/maintenance.ts)
  if (isManaged(config)) startCredentialMaintenance(ctx)
  // management outside any request or turn (a scheduled run, a recovery): an owner or admin manages by their role, as in
  // a request; the step-up guards only the team's Google data (docs/decisions/20261207-step-up-google-data-only.md)
  ctx.files.manageDefault = () => true
  setManageDefault(db, ctx.files.manageDefault)
  return ctx
}
