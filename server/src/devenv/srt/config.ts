// The parts of a run on srt with no side effects (docs/research/srt-dev-env.md section 2): the srt settings file, the
// environment of the run, the arguments of a run unit (trina-dev@<runId>.service) and the argv of an older install's
// `systemd-run --scope`. Tests check each one (tests/unit/dev-env-srt.test.ts).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DEV_ENV_DEFAULT_DOMAINS, PRODUCT, mergeSites } from '@mycel/shared'
import type { FolderView } from './access'
import { BOX_BROWSER_CMD } from './box-browser'
import { gitEnv } from './git-guard'
import type { DocKit } from '../kit'

/** The pinned srt version. A new version goes into a new folder (scripts/dev-env/srt/install-srt.sh). */
export const SRT_VERSION = '0.0.81'
/** System paths of the install. They must be outside the base folder: the settings hide all of it. */
/** The real git of a run, which the git wrapper runs (macOS: the Command Line Tools' git directly). */
export const realGit = (platform: DevPlatform) => (platform === 'darwin' ? '/Library/Developer/CommandLineTools/usr/bin/git' : '/usr/bin/git')
export const SRT_PATHS = {
  node: '/opt/trina/node/bin/node',
  cli: `/opt/trina/srt/${SRT_VERSION}/cli.js`,
  /** srt's CLI with an ask callback that allows every host: the Full internet switch of one person (srt-full.mjs). The
   * deny lists and the resolved-address check stay in force; it widens only a settings file with strictAllowlist false */
  cliFull: `/opt/trina/srt/${SRT_VERSION}/full.mjs`,
  /** a team CLI tool's run (devenv/team-cli/run.ts): srt's CLI with the proxy's header injection and the token taken
   * over a one-shot socket (srt-tool.mjs) */
  cliTool: `/opt/trina/srt/${SRT_VERSION}/tool.mjs`,
  runWrap: '/opt/trina/devenv/run-wrap',
  /** the mycel-sandbox helper that a run unit runs (a preview's port-forward and port-bridge, a connector's bridge
   * forwarder): install-srt.sh copies root/mycel-sandbox here. Not root/ itself: the run template makes <base>/root
   * inaccessible to a run (devenv-run.service.in InaccessiblePaths), so a unit cannot run the server's copy */
  unitHelper: '/opt/trina/devenv/mycel-sandbox',
  systemdRun: '/usr/bin/systemd-run',
  systemctl: '/usr/bin/systemctl',
  /** the run template that install-srt.sh writes (scripts/dev-env/srt/devenv-run.service.in) */
  template: '/etc/systemd/system/trina-dev@.service',
  /** macOS (a Mac team server): srt's CLI with the localhost rules of the run's own port (srt-mac.mjs). It runs
   * full.mjs, so it is also the Full internet CLI there */
  cliMac: `/opt/trina/srt/${SRT_VERSION}/mac.mjs`,
  /** macOS: the first program of a run, as a dev slot account (scripts/dev-env/srt/run-wrap-mac) */
  runWrapMac: '/opt/trina/devenv/run-wrap-mac',
  sudo: '/usr/bin/sudo',
} as const

/** The platform of the dev environment: Linux (bubblewrap, systemd scopes) or macOS (Seatbelt, dev slot accounts). */
export type DevPlatform = 'linux' | 'darwin'
export const devPlatform = (p: string = process.platform): DevPlatform => (p === 'darwin' ? 'darwin' : 'linux')

/** The unit name of a run: an instance of the run template (the polkit rule allows only this pattern,
 * scripts/dev-env/srt/devenv.rules.in), or the scope of an older install whose root files are not updated yet
 * (docs/DECISIONS.md "Dev environment on srt: runs as template units"). */
export const UNIT_RE = /^trina-dev(?:@[a-z0-9]{16}\.service|-[a-z0-9]{16}\.scope)$/
export const TEMPLATE_UNIT_RE = /^trina-dev@[a-z0-9]{16}\.service$/
export const RUN_ID_RE = /^[a-z0-9]{16}$/
/** Is the run template installed? Then every run is an instance of it. Else this install is older and runs are scopes. */
export const templateInstalled = (file: string = SRT_PATHS.template) => fs.existsSync(file)
export const unitName = (runId: string, template: boolean = templateInstalled()) => (template ? `trina-dev@${runId}.service` : `trina-dev-${runId}.scope`)
/** the run id in a unit name of either kind, or '' */
export const runIdOfUnit = (unit: string) => (UNIT_RE.test(unit) ? unit.slice('trina-dev-'.length, unit.lastIndexOf('.')) : '')

/** Ids that become folder names: a user id or a chat id. Anything else is refused before a path is made. */
export const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const safeId = (id: string) => { if (!SAFE_ID_RE.test(id)) throw new Error(`not a safe id: ${id.slice(0, 80)}`); return id }

/** The folders of the dev environment under the base folder. The server owns all of them. A run is the person's, not
 * the project's: the home (caches, tool config) and the logs are per person, the work folder is per chat. */
export function devenvPaths(base: string) {
  const root = path.join(base, 'devenv')
  return {
    root,
    /** settings files and waiting commands of the runs (0600); hidden from the sandbox */
    run: path.join(root, 'run'),
    home: path.join(root, 'home'),
    logs: path.join(root, 'logs'),
    work: path.join(root, 'work'),
    /** the homes of a person's runs in one project folder (projectHome; QA TC-4939) */
    homeProject: path.join(root, 'hp'),
    /** programs the server puts first on a run's PATH (the git wrapper, git-guard.ts); read-only in the run */
    bin: path.join(root, 'bin'),
    /** HOME, TMPDIR and caches of the runs of one shared chat (docs/decisions/20261118-devenv-shared-chats.md) */
    chatHome: path.join(root, 'chat-home'),
    /** the work folders of shared chats with no project, one per chat and audience (sharedWork): never the private one */
    workShared: path.join(root, 'work-shared'),
    /** the output files of the commands of one shared chat */
    chatLogs: path.join(root, 'chat-logs'),
    /** TMPDIR of a shared chat's command (runTmp): short, because srt makes its proxy sockets there */
    runTmp: path.join(root, 'rt'),
    /** the files of a run's first line (srt/mounts.ts writePins), one folder per run that the server makes fresh and
     * removes when the run ends; read-only in that run, not there in any other */
    guard: path.join(root, 'guard'),
    /** what the server copies into a work folder (devenv/work-write.ts): one folder per copy, made fresh, read-only in the
     * one run that copies it in (the stage input of srtSettings), removed when the copy ends */
    stage: path.join(root, 'stage'),
    /** what was copied into a shared chat's work folder, per chat and workspace key (srt/copied-in.ts); server-only */
    copiedIn: path.join(root, 'copied-in'),
  }
}

/** Is `p` one copy's stage folder (a folder right in <base>/devenv/stage with a safe name)? */
export const isStageFolder = (base: string, p: string | null | undefined): p is string =>
  !!p && path.dirname(p) === devenvPaths(base).stage && SAFE_ID_RE.test(path.basename(p))
/** HOME, TMPDIR and the caches of one person's runs (read and write) */
export const personHome = (base: string, userId: string) => path.join(devenvPaths(base).home, safeId(userId))
/** the logs of one person's runs (the sandbox reads them, never writes them) */
export const personLogs = (base: string, userId: string) => path.join(devenvPaths(base).logs, safeId(userId))
/** HOME and caches of a shared chat's runs: everyone in the chat shares them, so nothing of one person's is in them */
export const chatHome = (base: string, chatId: string) => path.join(devenvPaths(base).chatHome, safeId(chatId))
/** the output files of a shared chat's commands */
export const chatLogs = (base: string, chatId: string) => path.join(devenvPaths(base).chatLogs, safeId(chatId))
/** the home of a run: the shared chat's, else the person's */
export interface RunOwnerPaths { userId: string; sharedChat?: string | null; runId?: string; projectFolder?: string | null
  /** a shared chat's run: the key of who sees the chat and what all of them may read (srt/runner.ts sharedLogKey), the
   * name of its logs folder */
  logKey?: string | null }
/** The home of a person's runs that start in a team folder (a project folder; `folder` team-relative): its own, never
 * the home of the person's other chats (QA TC-4939). Code of the project folder runs there on purpose (npm, make,
 * python, written by any member), so what it leaves in the home (an npx or pip cache, a startup file) must not reach
 * the runs of the person's own chats, which see their own folder users/<id>. Short (a hash), for srt's socket paths. */
export const projectHome = (base: string, userId: string, folder: string) =>
  path.join(devenvPaths(base).homeProject, crypto.createHash('sha256').update(`${safeId(userId)}\0${folder}`).digest('hex').slice(0, 24))
const sharedRunId = (o: RunOwnerPaths) => { if (!o.runId || !RUN_ID_RE.test(o.runId)) throw new Error('a run of a shared chat needs its run id'); return o.runId }
/** the home of a run: in a shared chat a fresh folder per command (chat-home/<chat>/<run>, removed when it ends: nothing
 * one audience's run left there reaches a later one), else the person's */
export const runHome = (base: string, o: RunOwnerPaths) => (o.sharedChat ? path.join(chatHome(base, o.sharedChat), sharedRunId(o)) : o.projectFolder ? projectHome(base, o.userId, o.projectFolder) : personHome(base, o.userId))
/** TMPDIR of a run. srt makes its two proxy bridge sockets there (srtSocketPaths), and a unix socket path has at most
 * SUN_PATH_MAX bytes: a shared chat's per-command home (chat-home/<chat uuid>/<run>) made them 124 bytes long on a
 * production base (/var/lib/mycel) and every command failed with "Failed to create bridge sockets" (QA TC-4848). So a
 * shared chat's command gets a short temp folder of its own, devenv/rt/<run>, removed when it ends like its home; a
 * person's run keeps <home>/tmp. */
export const runTmp = (base: string, o: RunOwnerPaths) => (o.sharedChat ? path.join(devenvPaths(base).runTmp, sharedRunId(o)) : path.join(runHome(base, o), 'tmp'))
/** The folder of a run's first-line files (Linux): never in a folder a run can write (a person's TMPDIR is in her
 * HOME, where an earlier run could leave a link the server would write through). Null without a valid run id. */
export const runGuard = (base: string, runId: string | undefined) => (runId && RUN_ID_RE.test(runId) ? path.join(devenvPaths(base).guard, runId) : null)
/** The longest path of a unix socket on Linux: sun_path is 108 bytes with its closing NUL. */
export const SUN_PATH_MAX = 107
/** The unix sockets srt 0.0.81 makes in TMPDIR for its network bridge (linux-sandbox-utils.js
 * initializeLinuxNetworkBridge: claude-http-<16 hex>.sock and claude-socks-<16 hex>.sock). */
export const srtSocketPaths = (tmp: string) => ['claude-http-', 'claude-socks-'].map((p) => path.join(tmp, `${p}${'0'.repeat(16)}.sock`))
/** srt's sockets in `tmp` that would not fit a unix socket path */
export const srtSocketProblems = (tmp: string): string[] => srtSocketPaths(tmp).filter((sp) => Buffer.byteLength(sp) > SUN_PATH_MAX).map((sp) => `srt's socket path is too long (${Buffer.byteLength(sp)} bytes, at most ${SUN_PATH_MAX}): ${sp}`)
/** the logs of a run: in a shared chat the folder of its people and their view (chat-logs/<chat>/<key>: the logs of the
 * chat's jobs and dev servers, which a later command of the same people reads; another audience, another empty folder),
 * else the person's */
/** The deny record of one foreground command (srt-full.mjs, docs/decisions/20261207-devenv-net-one-card.md): the hosts
 * srt refused because they are on no list, next to the run's exit file. The settings hide it from the run itself. */
export const denyRecordFile = (logs: string, runId: string) => path.join(logs, `${runId}.hosts`)
/** The environment variable that asks full.mjs for the record (never an argv flag: an older full.mjs passes argv on) */
export const DENY_RECORD_ENV = 'TRINA_SRT_DENY_RECORD'
/** The record's contents: one host per line (at most 200), then `#count <n>` (absent: the run was killed). Junk lines
 * are dropped; the hosts are checked again by the caller before any of them is shown. */
export function parseDenyRecord(text: string): { hosts: string[]; total: number } {
  const hosts: string[] = []
  let total = -1
  for (const raw of text.slice(0, 64 * 1024).split('\n')) {
    const line = raw.trim().toLowerCase()
    const m = /^#count (\d{1,7})$/.exec(line)
    if (m) { total = Number(m[1]); continue }
    if (line && line.length <= 253 && /^[a-z0-9_.:-]+$/.test(line) && !hosts.includes(line) && hosts.length < 200) hosts.push(line)
  }
  return { hosts, total: Math.max(total, hosts.length) }
}
export const runLogs = (base: string, o: RunOwnerPaths) => (o.sharedChat ? sharedLogs(base, o.sharedChat, o.logKey) : personLogs(base, o.userId))
/** the logs folder of a shared chat's runs for one key (sharedLogKey); a run of a shared chat with no key is refused */
export const sharedLogs = (base: string, chatId: string, key: string | null | undefined) => {
  if (!key || !/^[0-9a-f]{32}$/.test(key)) throw new Error('a run of a shared chat needs the key of its people')
  return path.join(chatLogs(base, chatId), key)
}
/** The work folder of a shared chat with no project, for one audience (`audienceKey`, sharedWorkKey): a chat's private
 * work folder (chatWork) is never mounted in a shared run (it may hold copies of the person's own files), and a new
 * audience gets an empty folder (nothing an earlier, smaller audience's run copied there reaches someone new). */
export const sharedWork = (base: string, chatId: string, audienceKey: string) => path.join(devenvPaths(base).workShared, safeId(chatId), safeId(audienceKey))
/** The key of a shared chat's work folder: its people and what a run there may read (`view`, the hash of the shared
 * view, srt/runner.ts sharedWorkOf). The same people with the same view, the same key; anyone more, or anyone whose
 * access narrowed (out of a group, a folder rule changed), a new empty folder: what a run copied there while they could
 * read it never reaches a run that could not. */
export const sharedWorkKey = (audience: readonly string[], view = '') => crypto.createHash('sha256').update([...new Set(audience)].sort().join('\n') + '\0' + view).digest('hex').slice(0, 32)
/** the work folder of a chat with no project (read and write); removed when the chat is purged */
export const chatWork = (base: string, chatId: string) => path.join(devenvPaths(base).work, safeId(chatId))

/** Server files outside the base folder that a run must not read. If the install adds more files outside the base,
 * they go here too (a unit test checks the list against scripts/dev-env/srt/install-srt.sh). */
export const serverFilesOutsideBase = (id: string) => [`/etc/default/${id}`]

/** What a run reads on the host besides its own folders (QA TC-306: an allow-list, not a deny list). Programs and
 * libraries (/usr; /bin, /lib, /lib64 and /sbin point into it on Debian 13), the system configuration (/etc, less
 * ETC_SECRETS) and Trina's tools (/opt/trina: node, python, srt, the headless browser). A path that is not there is
 * skipped by srt. */
export const SYSTEM_READ_PATHS = ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/etc', '/opt/trina']

/** Places in /etc that hold host secrets or service settings, often world-readable (a tunnel token in a unit file, a
 * share password in fstab, a hosted image's link token). Whole folders and files, not paths inside them: srt hides a
 * path it cannot look at by the nearest parent it can, and a path that is not there costs nothing. */
export const ETC_SECRETS = ['/etc/systemd', '/etc/cloudflared', '/etc/ssh', '/etc/polkit-1', '/etc/sudoers.d',
  '/etc/letsencrypt', '/etc/ssl/private', '/etc/wireguard', '/etc/NetworkManager', '/etc/docker',
  '/etc/default', '/etc/environment', '/etc/fstab', '/etc/crypttab', '/etc/netplan', '/etc/cron.d', '/etc/crontab',
  '/etc/openvpn', '/etc/ipsec.d', '/etc/ipsec.secrets', '/etc/pki', '/etc/samba', '/etc/rclone', '/etc/davfs2',
  '/etc/apt/auth.conf', '/etc/apt/auth.conf.d', '/etc/msmtprc', '/etc/postfix', '/etc/mysql', '/etc/ax', '/etc/cloud',
  '/etc/machine-id']

/** Hidden in every run. `/` hides the whole host: srt expands it into the root's children (not /proc, /dev, /sys) and
 * skips the ones SYSTEM_READ_PATHS gives back. srt lists the root when a run starts: a folder made at the top during a
 * run (a new mount) is visible to that run and hidden from the next one. The rest
 * name what must stay hidden even if `/` were dropped: /tmp is the server's private /tmp (PrivateTmp); /mnt, /media and
 * /srv hold the sources of connected folders (team-files/connected.ts LINUX_ROOTS), which a run sees only through
 * connected/<name> and its folder rules; /opt and /var/lib hold other apps' files. */
export const DENIED_SYSTEM_PATHS = ['/', '/tmp', '/var/log', '/var/lib', '/run', '/home', '/root', '/mnt', '/media', '/srv', '/opt',
  ...ETC_SECRETS]

/** macOS (docs/DECISIONS.md "Dev environment on a Mac team server"): what a run reads on the host besides its own
 * folders. Programs and libraries (/usr, /bin, /sbin, /System, the dyld cache), the time zones, xcrun's link to the
 * developer tools (/private/var/select) and the Command Line Tools (git, python3, make: without them those are stubs
 * that only ask to install them), Homebrew's programs when the Mac has them, and Trina's tools (/opt/trina: node,
 * srt). The links /etc, /var and /tmp can be followed (srt-mac.mjs); in /private/etc only the files below. */
export const MAC_SYSTEM_READ_PATHS = ['/usr', '/bin', '/sbin', '/System', '/Library/Apple', '/Library/Developer/CommandLineTools',
  '/private/var/db/timezone', '/private/var/db/dyld', '/private/var/select', '/opt/homebrew', '/opt/trina',
  ...['hosts', 'resolv.conf', 'services', 'protocols', 'passwd', 'group', 'shells', 'localtime', 'ssl', 'profile', 'bashrc',
    'zshrc', 'zprofile', 'paths', 'paths.d', 'gitconfig'].map((f) => `/private/etc/${f}`)]

/** macOS: places in /private/etc with host secrets or settings. None of them is in MAC_SYSTEM_READ_PATHS (a unit test
 * checks it); the list is for settingsProblems, which refuses a run that would read one. */
export const MAC_ETC_SECRETS = ['/private/etc/sudoers', '/private/etc/sudoers.d', '/private/etc/ssh', '/private/etc/master.passwd',
  '/private/etc/kcpassword', '/private/etc/pf.conf', '/private/etc/pf.anchors', '/private/etc/newsyslog.d', '/private/etc/cups',
  '/private/etc/racoon', '/private/etc/ppp', '/private/etc/apache2', '/private/etc/postfix', '/private/etc/openldap']

/** macOS: hidden in every run. `/` hides the whole Mac; the rest name what must stay hidden even if `/` were dropped: the
 * people's homes, other disks and network shares (/Volumes, /Network: connected folders), /Library (the install's base
 * folder, the server's logs, other apps' data), the temp folders, /private/var (logs, the server's own temp folder
 * under /private/var/folders), /private/etc (only the files above come back), /opt and /Applications. */
export const MAC_DENIED_SYSTEM_PATHS = ['/', '/Users', '/Volumes', '/Network', '/Library', '/Applications', '/opt', '/tmp', '/private/tmp',
  '/var', '/private/var', '/etc', '/private/etc', '/cores']

/** The host lists of one platform. */
export function hostLists(p: DevPlatform) {
  return p === 'darwin'
    ? { read: MAC_SYSTEM_READ_PATHS, denied: MAC_DENIED_SYSTEM_PATHS, etcSecrets: MAC_ETC_SECRETS }
    : { read: SYSTEM_READ_PATHS, denied: DENIED_SYSTEM_PATHS, etcSecrets: ETC_SECRETS }
}

/** Private, shared, link-local and unique-local ranges. srt has a built-in set too; this list is explicit. */
export const DENIED_RANGES = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '169.254.0.0/16', '127.0.0.0/8', '0.0.0.0/8', 'fc00::/7', 'fe80::/10', '::1/128']

/** Metadata names that no run may reach, with Full internet too (the addresses are in DENIED_RANGES already). */
export const DENIED_NAMES = ['metadata.google.internal']

/** Does this run use Full internet? (The settings decide: the argv then names full.mjs.) */
export const isFull = (s: { network: { strictAllowlist: boolean } }) => s.network.strictAllowlist === false

export interface SettingsInput {
  /** the base folder (/var/lib/<ID>) */
  base: string
  /** the install id (<ID>) */
  id: string
  /** the team folder (normally <base>/team); hidden too when it is outside the base folder */
  teamRoot: string
  /** the person who owns the chat */
  userId: string
  /** the folder access of this run now (access.ts folderView with the run's starting folder), team-relative */
  view: FolderView
  /** the run's starting folder, team-relative (a project folder), or null (the chat's work folder): the only team
   * folder that the run may write, besides the person's own folder (owner decision Q0 (b)) */
  start: string | null
  /** the chat's work folder (a chat with no project), else null */
  work: string | null
  /** a run of this shared chat (docs/decisions/20261118-devenv-shared-chats.md): the home and logs are the chat's, not
   * the person's, and no personal folder is readable, the person's own included. Absent: a run of the person's own chat */
  sharedChat?: string | null
  /** the run's id: the per-command home and logs of a shared chat's run */
  runId?: string
  /** a run of the person's own chat that starts in a team folder: its home is projectHome */
  projectFolder?: string | null
  /** a shared chat's run: the key of its logs folder (sharedLogs) */
  logKey?: string | null
  network: 'open' | 'offline'
  /** the team's extra domains (devEnv.team) */
  extraDomains: readonly string[]
  /** the sites that the person allowed (always) and the sites allowed once for this run, already checked (sites.ts);
   * only with network open */
  userDomains?: readonly string[]
  /** the person's Full internet switch: every host, except the denied hosts and addresses; only with network open */
  full?: boolean
  /** host names of this Trina server and of other Trina servers */
  denyHosts: readonly string[]
  /** this VM's public IPs and other addresses to refuse */
  denyAddrs: readonly string[]
  /** server folders and files that must be hidden even when they are outside the base folder (data folder, sockets,
   * engine folders, config file, secrets, TLS key). A path inside the base folder is hidden already. */
  serverPaths?: readonly string[]
  /** the source folders of the team's connected folders (a NAS mount, for example): a run reads only the mirror in
   * connected/<name>, with its folder rules, never the source. A source goes into denyRead only when nothing there
   * hides it already (on Linux they are under /mnt, /media or /srv): srt looks at every denyRead path when a run starts,
   * and a hung network mount would stall every run */
  connectedSources?: readonly string[]
  /** linux (default: this machine) or darwin: the host lists, and on macOS no open localhost (allowLocalBinding false;
   * srt-mac.mjs adds the run's own port) */
  platform?: DevPlatform
  /** a copy into the work folder (devenv/work-write.ts): its stage folder, readable and never writable in this run */
  stage?: string | null
  /** an office Mac's document kit (devenv/kit.ts): its real folder, read-only in the run (Python, node, the libraries) */
  kit?: string | null
}

const abs = (teamRoot: string, rel: string) => (rel === '' ? teamRoot : path.join(teamRoot, rel))
const uniq = (a: string[]) => [...new Set(a)]

/** The srt settings file of one run. It is complete for each run: srt refuses a bad or empty file, so a bug fails
 * closed. */
export function srtSettings(i: SettingsInput) {
  const home = runHome(i.base, i), logs = runLogs(i.base, i)
  const platform = i.platform ?? devPlatform()
  const host = hostLists(platform)
  // the team's No network (and the plan's) wins over every site a person allowed and over Full internet
  const open = i.network === 'open'
  const domains = open ? mergeSites(DEV_ENV_DEFAULT_DOMAINS, i.extraDomains, i.userDomains ?? []) : []
  const full = open && !!i.full
  const fixedHidden = [...hiddenUsers(i.teamRoot, i.sharedChat ? '' : i.userId, platform), abs(i.teamRoot, PRODUCT.systemDir)]
  // srt binds a denied folder's allowed paths back writes first, then reads: a writable folder inside a read-only one
  // (the starting folder inside a folder that Q0 (b) made read-only, for example the team root of an admin) would be
  // read-only. A denyRead landing on the writable folder itself makes srt bind it back again, writable, after the
  // read-only folder above it (srt 0.0.81 linux-sandbox-utils pushReadDenyDirMounts; Docker attack A28c).
  // Linux (bwrap) only. On macOS srt's Seatbelt rules are paths, not mounts: a writable folder inside a read-only one is
  // writable already, and a denyRead on it hides it from the run (srt keeps read-denied paths inside write roots from
  // being written; Mac mini, 2026-11-12: `ls` and `cp` into the person's own folder failed with EPERM)
  const writeInRead = platform === 'linux' ? i.view.write.filter((w) => i.view.read.some((r) => r !== w && (r === '' || w.startsWith(r + '/')))) : []
  // the whole base folder, not a list of its folders: a file made later in a hidden folder stays hidden
  const deny = uniq([i.base, ...(inside(i.teamRoot, i.base) ? [] : [i.teamRoot]), ...(platform === 'linux' ? serverFilesOutsideBase(i.id) : []), ...host.denied,
    ...(i.serverPaths ?? []).filter((p) => !inside(p, i.base)), ...fixedHidden, ...i.view.denyRead.filter((r) => platform === 'linux' || r !== 'users').map((r) => abs(i.teamRoot, r)),
    ...writeInRead.map((w) => abs(i.teamRoot, w))])
  const guard = platform === 'linux' ? runGuard(i.base, i.runId) : null
  const allowRead = uniq([...i.view.read, ...i.view.write].map((r) => abs(i.teamRoot, r)).concat([home, logs, devenvPaths(i.base).bin], i.work ? [i.work] : [], guard ? [guard] : [], isStageFolder(i.base, i.stage) ? [i.stage] : [], host.read, kitOf(i)))
  return {
    filesystem: {
      denyRead: uniq(deny.concat((i.connectedSources ?? []).filter((src) => !hiddenBy(deny, allowRead, src)))),
      allowRead,
      allowWrite: uniq(i.view.write.map((r) => abs(i.teamRoot, r)).concat([home], i.sharedChat ? [runTmp(i.base, i)] : [], i.work ? [i.work] : [])),
      denyWrite: uniq(i.view.denyWrite.map((r) => abs(i.teamRoot, r))),
    },
    network: {
      allowedDomains: domains,
      deniedDomains: [...new Set([...i.denyHosts.map((h) => h.toLowerCase()), ...DENIED_NAMES])],
      deniedResolvedAddresses: [...new Set([...DENIED_RANGES, ...i.denyAddrs])],
      // Linux: the run has a network namespace of its own, so its localhost is its own. macOS: one localhost for the
      // whole Mac (the server's ports, other runs): srt allows only its proxy, srt-mac.mjs adds the run's own port
      allowLocalBinding: platform === 'linux',
      // false only for Full internet: then srt asks its callback for a host that is not on the list, and the callback
      // of full.mjs says yes. The denied hosts and addresses are checked before it
      strictAllowlist: !full,
    },
    mandatoryDenySearchDepth: 3,
  }
}

/** The personal folders a run must not see. Linux: users/ as a whole (the person's own folder comes back: the deepest
 * rule wins in bwrap). macOS: every other person's folder by name. In srt's Seatbelt profile a deny inside an allowed
 * folder is written after the allows and wins over a deeper allow, so a hidden users/ would also hide the person's own
 * folder whenever the team root is readable (an admin; Mac mini, 2026-11-12). A folder made in users/ during a run is
 * empty and is hidden from the next run. */
export function hiddenUsers(teamRoot: string, userId: string, platform: DevPlatform): string[] {
  const users = path.join(teamRoot, 'users')
  if (platform === 'linux') return [users]
  let names: string[] = []
  try { names = fs.readdirSync(users) } catch { return [] }
  return names.filter((n) => n !== userId).map((n) => path.join(users, n))
}

 /** the kit folder a run reads (SettingsInput.kit): an absolute path that is no team, base-wide or host-wide folder */
const kitOf = (i: Pick<SettingsInput, 'kit' | 'teamRoot' | 'base'>): string[] =>
  i.kit && path.isAbsolute(i.kit) && i.kit !== '/' && !inside(i.kit, i.teamRoot) && !inside(i.teamRoot, i.kit) && !inside(i.base, i.kit) ? [i.kit] : []

/** Is `child` the same folder as `parent`, or inside it? */
const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith('/') ? parent : parent + '/')

/** Is `p` hidden in a run with these settings? srt gives an allowRead path back inside a denied folder (allowRead wins
 * over denyRead, a tie too), so the deepest entry at or above `p` decides. */
function hiddenBy(denyRead: readonly string[], allowRead: readonly string[], p: string): boolean {
  const depth = (list: readonly string[]) => Math.max(-1, ...list.filter((e) => inside(p, e)).map((e) => (e === '/' ? 0 : e.split('/').length - 1)))
  return depth(denyRead) > depth(allowRead)
}
const hidden = (s: ReturnType<typeof srtSettings>, p: string) => hiddenBy(s.filesystem.denyRead, s.filesystem.allowRead, p)

/** Checks that a settings file keeps the rules of the design. Returns the problems (empty = good). The runner calls it
 * before every spawn, so a bug in the builder does not reach srt. */
export function settingsProblems(s: ReturnType<typeof srtSettings>, i: Pick<SettingsInput, 'base' | 'teamRoot' | 'userId' | 'work' | 'serverPaths' | 'start' | 'connectedSources' | 'platform' | 'sharedChat' | 'runId' | 'stage' | 'kit'>): string[] {
  const out: string[] = []
  const platform = i.platform ?? devPlatform()
  const host = hostLists(platform)
  const deny = s.filesystem.denyRead
  const users = path.join(i.teamRoot, 'users'), own = path.join(users, i.userId), system = path.join(i.teamRoot, PRODUCT.systemDir)
  const home = runHome(i.base, i), logs = runLogs(i.base, i)
  if (!deny.includes(i.base)) out.push('the base folder is not hidden')
  if (!deny.some((d) => inside(i.teamRoot, d))) out.push('the team folder is not hidden')
  if (platform === 'linux' && !deny.includes(users)) out.push('the personal folders are not hidden')
  if (platform === 'darwin') for (const u of hiddenUsers(i.teamRoot, i.sharedChat ? '' : i.userId, 'darwin')) if (!deny.includes(u)) out.push(`a personal folder is not hidden: ${u}`)
  if (!deny.includes(system)) out.push('the system folder is not hidden')
  // a base folder from the environment that is not the real one must not show the server's data (fail closed)
  for (const sp of i.serverPaths ?? []) if (!hidden(s, sp)) out.push(`a server path is not hidden: ${sp}`)
  // the host: everything outside the allowed paths is hidden, the connected sources too (QA TC-306)
  for (const d of host.denied) if (!deny.includes(d)) out.push(`a host path is not hidden: ${d}`)
  for (const d of host.denied) if (d !== '/' && !hidden(s, d)) out.push(`a host path is given back: ${d}`)
  for (const src of i.connectedSources ?? []) {
    if (!hidden(s, src)) out.push(`a connected folder's source is not hidden: ${src}`)
    for (const r of s.filesystem.allowRead) if (inside(r, src)) out.push(`a path in a connected folder's source is readable: ${r}`)
  }
  // a shared chat's work folder is never the private one (devenv/work), and a private run never gets a shared one
  const workRoot = i.sharedChat ? path.join(devenvPaths(i.base).workShared, i.sharedChat) : devenvPaths(i.base).work
  if (i.work !== null && (i.work === workRoot || !inside(i.work, workRoot))) out.push(`the work folder is not in the base folder's ${path.relative(i.base, workRoot)}: ${i.work}`)
  /** a path a run may get: a team folder (not .system, not another person's personal folder), the home, the work folder */
  const allowed = (p: string, extra: string[]) => {
    if (p === home || (i.sharedChat && p === runTmp(i.base, i)) || (i.work !== null && p === i.work) || extra.includes(p)) return true
    if (!inside(p, i.teamRoot)) return false
    if (inside(p, system)) return false
    if (inside(p, users)) return inside(p, own)
    return true
  }
  for (const w of s.filesystem.allowWrite) if (!allowed(w, [])) out.push(`a path that a run may not write: ${w}`)
  // Q0 (b): in the team folder, only the starting folder and the person's own folder are writable (a view of the
  // person, not of the run, fails here)
  const start = i.start === null || i.start === '' ? null : abs(i.teamRoot, i.start)
  for (const w of s.filesystem.allowWrite) {
    if (inside(w, i.teamRoot) && !inside(w, own) && !(start !== null && inside(w, start))) out.push(`a team folder outside the starting folder is writable: ${w}`)
  }
  const guard = platform === 'linux' ? runGuard(i.base, i.runId) : null
  // a copy's stage folder (devenv/work-write.ts): only one right in <base>/devenv/stage, only as the input names it
  if (i.stage != null && !isStageFolder(i.base, i.stage)) out.push(`a stage folder outside the base folder's devenv/stage: ${i.stage}`)
  const stage = isStageFolder(i.base, i.stage) ? [i.stage] : []
  for (const r of s.filesystem.allowRead) if (!allowed(r, [logs, devenvPaths(i.base).bin, ...(guard ? [guard] : []), ...stage, ...host.read, ...kitOf(i)])) out.push(`a path that a run may not read: ${r}`)
  // the kit is read, never written
  for (const k of kitOf(i)) for (const w of s.filesystem.allowWrite) if (inside(w, k) || inside(k, w)) out.push(`the document kit is writable: ${w}`)
  // the stage folder is only ever read in a run: the copy goes into the work folder with the run's own rights
  for (const w of s.filesystem.allowWrite) if (inside(w, devenvPaths(i.base).stage) || inside(devenvPaths(i.base).stage, w)) out.push(`a stage folder is writable: ${w}`)
  // the run's first-line files are read-only in it
  for (const w of s.filesystem.allowWrite) if (inside(w, devenvPaths(i.base).guard) || inside(devenvPaths(i.base).guard, w)) out.push(`the run's guard folder is writable: ${w}`)
  // the server's programs are read-only in a run (a run that could write the git wrapper would switch it off)
  for (const w of s.filesystem.allowWrite) if (inside(w, devenvPaths(i.base).bin) || inside(devenvPaths(i.base).bin, w)) out.push(`the server's programs are writable: ${w}`)
  // a shared chat (docs/decisions/20261118-devenv-shared-chats.md): no personal folder, the person's own neither, no
  // person's home or logs, and in a project chat no team folder outside the project folder
  if (i.sharedChat) {
    const given = [...s.filesystem.allowRead, ...s.filesystem.allowWrite]
    for (const r of given) if (inside(r, users)) out.push(`a personal folder is readable in a shared chat: ${r}`)
    for (const r of given) if (inside(r, devenvPaths(i.base).home) || inside(r, devenvPaths(i.base).logs)) out.push(`a person's home or logs are readable in a shared chat: ${r}`)
    for (const r of given) if (inside(r, devenvPaths(i.base).work)) out.push(`a private work folder is readable in a shared chat: ${r}`)
    if (start !== null) for (const r of given) if (inside(r, i.teamRoot) && !inside(r, start)) out.push(`a team folder outside the project folder is readable in a shared chat: ${r}`)
  }
  // a host secret in /etc must not be given back
  for (const r of s.filesystem.allowRead) if (host.etcSecrets.some((e) => inside(r, e))) out.push(`a host secret is readable: ${r}`)
  for (const sys of Object.values(SRT_PATHS)) if (inside(sys, i.base)) out.push(`${sys} is inside the base folder`)
  // Linux: srt's bridge sockets in TMPDIR must fit a unix socket path, else every command fails with "Failed to create
  // bridge sockets" (QA TC-4848); refused here with the reason instead
  // (on a Linux host only: the sockets are made on this machine; the tests of a fake Linux system on a Mac have long
  // temp folders and make no sockets)
  if (platform === 'linux' && process.platform === 'linux') {
    let tmp = ''
    try { tmp = runTmp(i.base, i) } catch { out.push('a shared chat\'s run has no run id') }
    if (tmp) out.push(...srtSocketProblems(tmp))
  }
  // the network: the private, link-local and metadata ranges are always denied, with every site list and Full internet
  const n = s.network
  // macOS: localhost is the whole Mac's (the server's ports, other runs' dev servers)
  if (platform === 'darwin' && n.allowLocalBinding !== false) out.push('localhost is open (allowLocalBinding must be false on macOS)')
  for (const r of DENIED_RANGES) if (!n.deniedResolvedAddresses.includes(r)) out.push(`a denied range is missing: ${r}`)
  for (const d of DENIED_NAMES) if (!n.deniedDomains.includes(d)) out.push(`a denied name is missing: ${d}`)
  for (const a of n.allowedDomains) {
    const host = a.startsWith('*.') ? a.slice(2) : a
    if (host.includes('*') || host.includes(':') || host.includes('/') || /^[0-9.]+$/.test(host)) out.push(`an allowed site is not a host name: ${a}`)
    if (n.deniedDomains.some((d) => d === host || d.endsWith('.' + host))) out.push(`an allowed site covers a denied host: ${a}`)
  }
  return out
}

/** The real folder a run starts in: `rel` (already checked by boxCwd: no "..", not absolute) must not leave the root
 * folder (the project folder, or the chat's work folder) through a link. Null when it does, or when it is not a
 * folder. */
export function resolveRunCwd(root: string, rel: string): string | null {
  try {
    const r = fs.realpathSync(root)
    const real = fs.realpathSync(path.join(root, rel))
    if (!inside(real, r) || !fs.statSync(real).isDirectory()) return null
    return real
  } catch { return null }
}

/** The dev environment's Python on Linux: a venv with the system's site-packages (scripts/system/packages.json python
 * python-pptx; docs/decisions/20261121-box-python-libs.md). First on a run's PATH: python3 there has apt's libraries plus
 * python-pptx and matplotlib. It is read-only in a run, and the user site stays off (PYTHONNOUSERSITE, git-guard.ts):
 * other packages go into a venv of the folder (python3 -m venv .venv). */
export const BOX_PYTHON_BIN = '/opt/trina/python/python-pptx/current/bin'
/** Node libraries of a run (pptxgenjs, docx: scripts/dev-env/srt/node-libs.package-lock.json), on NODE_PATH */
/** uv and uvx (the list's uv: install-srt.sh, install-srt-mac.sh), on a run's PATH after node and Python */
export const BOX_UV_BIN = '/opt/trina/uv'
export const BOX_NODE_LIBS = '/opt/trina/node-libs/current/node_modules'
/** The document skills' folder in the server's read-only bin folder (devenv/doc-skills.ts) */
export const DOC_SKILLS_DIR = 'doc-skills'
/** what a run's python3 and node have without pip or npm install (the box_shell tool text names them) */
export const BOX_PYTHON_LIBS = ['python-pptx', 'python-docx', 'openpyxl', 'lxml', 'Pillow', 'XlsxWriter', 'numpy', 'pandas', 'matplotlib', 'reportlab', 'pypdf', 'pdfplumber', 'pypdfium2', 'pdf2image', 'defusedxml'] as const
export const BOX_NODE_LIB_NAMES = ['pptxgenjs', 'docx'] as const

/** The fonts a run's tools pick by default (QA TC-7043: ffmpeg drawtext took DejaVu, which has no Hangul, and drew
 * boxes): a fontconfig file and a matplotlibrc the server writes next to its git wrapper (read-only in a run), Linux
 * only. fonts.conf prefers Noto CJK (fonts-noto-cjk, packages.json group fonts: Korean, Japanese, Chinese and Latin) for
 * sans-serif, serif and monospace before the system's own rules (a <prefer> put first stays first), then reads the
 * system's /etc/fonts/fonts.conf; a server without Noto CJK falls back to the system's choice. */
export const boxFontsDir = (base: string) => path.join(devenvPaths(base).bin, 'fonts')
export const BOX_FONTS_CONF = `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<!-- Written by the Trina server for the dev environment's commands (server/src/devenv/srt/config.ts). -->
<fontconfig>
${[['sans-serif', 'Noto Sans CJK KR'], ['sans', 'Noto Sans CJK KR'], ['serif', 'Noto Serif CJK KR'], ['monospace', 'Noto Sans Mono CJK KR']]
    .map(([g, f]) => `  <alias binding="strong"><family>${g}</family><prefer><family>${f}</family>${f === 'Noto Sans CJK KR' ? '' : '<family>Noto Sans CJK KR</family>'}</prefer></alias>`).join('\n')}
  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
</fontconfig>
`
export const BOX_MATPLOTLIBRC = `# Written by the Trina server for the dev environment's commands (server/src/devenv/srt/config.ts)
font.family: sans-serif
font.sans-serif: Noto Sans CJK KR, Noto Sans CJK JP, DejaVu Sans
axes.unicode_minus: False
`
/** an office Mac (devenv/kit.ts): matplotlib's fonts there. The Mac's own AppleGothic has Korean; the run can read
 * /System/Library/Fonts (MAC_SYSTEM_READ_PATHS) */
export const BOX_MATPLOTLIBRC_MAC = `# Written by the Trina server for the documents profile's commands (server/src/devenv/srt/config.ts)
font.family: sans-serif
font.sans-serif: AppleGothic, Apple SD Gothic Neo, Arial Unicode MS, DejaVu Sans
axes.unicode_minus: False
`
const isFile = (p: string) => { try { return fs.statSync(p).isFile() } catch { return false } }

export interface EnvInput { base: string; userId: string; teamRoot: string; work: string | null; nodeBin?: string; platform?: DevPlatform; sharedChat?: string | null; runId?: string; projectFolder?: string | null; logKey?: string | null
  /** the box's fonts folder (default boxFontsDir on Linux when its fonts.conf is there; null: none) */
  fonts?: string | null
  /** the box's Python bin (default BOX_PYTHON_BIN on Linux when it is there; null: none) */
  boxPython?: string | null
  /** the Node libraries folder (default BOX_NODE_LIBS when it is there; null: none) */
  nodeLibs?: string | null
  /** the headless browser of a run (default boxBrowser; null: none) */
  browser?: string | null
  /** an office Mac's document kit (devenv/kit.ts): its Python and Node libraries, instead of /opt/trina's */
  kit?: Pick<DocKit, 'pythonBin' | 'nodeLibs' | 'node'> | null }

const there = (p: string) => { try { return fs.statSync(p).isDirectory() } catch { return false } }

/** The pinned chrome-headless-shell of the list's browser group (files/html-pdf.ts PINNED_BROWSER; a unit test compares
 * them). The one browser that starts in a Linux run: srt's seccomp filter refuses socket(AF_UNIX), and Debian's chromium
 * aborts on that in ProcessSingleton. The headless shell has none, and that filter stays as it is. */
export const BOX_BROWSER = '/opt/trina/chrome-headless-shell/current/chrome-headless-shell'
/** The browser a run is told about, or null (a Mac, a Linux server without the browser group, or one that turned it off). */
export const boxBrowser = (platform: DevPlatform = devPlatform(), file: string = BOX_BROWSER, env: NodeJS.ProcessEnv = process.env): string | null => {
  // an admin's "no headless browser on this server" (files/html-pdf.ts findPdfBrowser) holds for runs too
  if (platform !== 'linux' || env.MYCEL_HTML_PDF_BROWSER === 'none') return null
  try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile() ? file : null } catch { return null }
}

/** Where a person's own command-line programs install in a run's home (npm's global prefix, uv's tools): `npm i -g x`
 * and `uv tool install x` there need no root and stay the person's (docs/decisions/20261206-paste-connect.md D8). */
export const personalPrefix = (home: string) => path.join(home, '.local')
/** The folder of those programs: the LAST entry of a run's PATH (runEnv), after the git wrapper, node, Python, uv and the
 * system's folders, so a program installed there never runs in place of one of them. */
export const personalBin = (home: string) => path.join(personalPrefix(home), 'bin')

/** The whole environment of a run. Nothing comes from the server's own environment (srt passes its caller's
 * environment to the command). srt adds its proxy variables. */
export function runEnv(i: EnvInput): Record<string, string> {
  const home = runHome(i.base, i), tmp = runTmp(i.base, i)
  const mac = (i.platform ?? devPlatform()) === 'darwin'
  const node = path.dirname(i.nodeBin ?? i.kit?.node ?? SRT_PATHS.node)
  const boxPython = i.boxPython !== undefined ? i.boxPython : i.kit ? i.kit.pythonBin : !mac && there(BOX_PYTHON_BIN) ? BOX_PYTHON_BIN : null
  const nodeLibs = i.nodeLibs !== undefined ? i.nodeLibs : i.kit ? i.kit.nodeLibs : there(BOX_NODE_LIBS) ? BOX_NODE_LIBS : null
  const browser = i.browser !== undefined ? i.browser : boxBrowser(mac ? 'darwin' : 'linux')
  const wrapper = path.join(devenvPaths(i.base).bin, BOX_BROWSER_CMD)
  const browserCmd = browser && isFile(wrapper) ? wrapper : browser
  const fonts = i.fonts !== undefined ? i.fonts : !mac && isFile(path.join(boxFontsDir(i.base), 'fonts.conf')) ? boxFontsDir(i.base) : null
  return {
    // macOS: Trina's Python 3 (install-srt-mac.sh), git and make of the Command Line Tools directly (the /usr/bin stubs
    // run xcrun, which needs the developer folder that xcode-select names), Homebrew's programs when the Mac has them
    // (MAC_SYSTEM_READ_PATHS); /usr/local is not readable there
    // the git wrapper first (git-guard.ts): every git call checks the repository's settings. The person's own programs
    // (personalBin: npm i -g, uv tool install) come LAST, so nothing installed there can stand in for git, node, python
    // or a system program (docs/decisions/20261206-paste-connect.md D8)
    PATH: (mac ? `${devenvPaths(i.base).bin}:${node}:${boxPython ?? '/opt/trina/python3/bin'}:${BOX_UV_BIN}:/Library/Developer/CommandLineTools/usr/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin` : `${devenvPaths(i.base).bin}:${node}:${boxPython ? `${boxPython}:` : ''}${BOX_UV_BIN}:/usr/local/bin:/usr/bin:/bin`) + `:${personalBin(home)}`,
    ...(nodeLibs ? { NODE_PATH: nodeLibs } : {}),
    // Korean, Japanese and Chinese in what a command draws (ffmpeg drawtext, matplotlib, LibreOffice): QA TC-7043
    ...(fonts ? { FONTCONFIG_FILE: path.join(fonts, 'fonts.conf'), MATPLOTLIBRC: path.join(fonts, 'matplotlibrc') } : {}),
    // an office Mac: matplotlib draws Korean with the Mac's own AppleGothic (BOX_MATPLOTLIBRC_MAC)
    ...(mac && i.kit && isFile(path.join(boxFontsDir(i.base), 'matplotlibrc')) ? { MATPLOTLIBRC: path.join(boxFontsDir(i.base), 'matplotlibrc') } : {}),
    HOME: home,
    // srt's own temp files (proxy sockets) land here too. A server-only TMPDIR for the srt process was tried (S7,
    // 2026-11-04, Docker suite): srt then binds that folder into the sandbox writable and the allowed-site proxy broke
    // (a shared chat's command: a short folder of its own, runTmp: srt's sockets there must fit SUN_PATH_MAX)
    TMPDIR: tmp,
    // srt sets TMPDIR in the sandbox to this value (else /tmp/claude, which the settings hide)
    CLAUDE_CODE_TMPDIR: tmp,
    // node 22.21+ sends http, https and fetch through HTTPS_PROXY only with this: without it a node program (the
    // Remotion browser download, for example) has no network in srt (spike VM, 2026-11-04)
    NODE_USE_ENV_PROXY: '1',
    LANG: mac ? 'en_US.UTF-8' : 'C.UTF-8',
    TERM: 'dumb',
    CI: '1',
    SHELL: '/bin/bash',
    npm_config_cache: path.join(home, '.npm'),
    // `npm i -g` and `uv tool install` (pip, pipx) install into the run's own home: their programs land in
    // personalBin, the end of PATH. pip --user stays off (PYTHONNOUSERSITE, git-guard.ts; the box's Python is a venv)
    npm_config_prefix: personalPrefix(home),
    // uv copies from its cache instead of hard-linking: a file with two names is never opened to the run account by a
    // later pass (mycel-ctl devenv-acl), so a tool installed in one run could not be read in the next (QA 2026-12-07)
    UV_LINK_MODE: 'copy',
    UV_TOOL_DIR: path.join(personalPrefix(home), 'share', 'uv', 'tools'),
    UV_TOOL_BIN_DIR: personalBin(home),
    PIP_CACHE_DIR: path.join(home, '.cache', 'pip'),
    PLAYWRIGHT_BROWSERS_PATH: '0',
    // the browser that starts here, for the tools that read a path from the environment: the command that adds the
    // flags and the proxy login (box-browser.ts). Playwright has no such variable: the tool text names TRINA_BROWSER.
    // HyperFrames gets the real shell: it needs the binary itself, and fetches a composition's remote files by itself
    ...(browser ? { TRINA_BROWSER: browserCmd!, PUPPETEER_EXECUTABLE_PATH: browserCmd!, CHROME_PATH: browserCmd!, HYPERFRAMES_BROWSER_PATH: browser } : {}),
    // git runs no repository hook or program by itself, nothing is read from the home (QA TC-4939, git-guard.ts)
    ...gitEnv(),
    TRINA_LOGS: runLogs(i.base, i),
    /** the team folder: team paths of the file tools are under it */
    TRINA_TEAM: i.teamRoot,
    ...(i.work ? { TRINA_WORK: i.work } : {}),
    // the document skills, read-only (devenv/doc-skills.ts): only where a run has their Python libraries
    ...((!mac || i.kit) && boxPython && fs.existsSync(path.join(devenvPaths(i.base).bin, DOC_SKILLS_DIR, 'SOURCE.json')) ? { TRINA_DOC_SKILLS: path.join(devenvPaths(i.base).bin, DOC_SKILLS_DIR) } : {}),
  }
}

export interface ScopeLimits { cpus: number; memoryMiB: number; pids: number; runtimeMaxSec: number }

/** The argv of one run on an older install (no run template yet): systemd-run makes the scope with the limits, run-wrap
 * sets rlimits and the OOM score and writes the exit code, srt runs the command. One argv, no shell. Remove with the
 * scope path when every server has the template. */
export function scopeArgv(o: { runId: string; id: string; limits: ScopeLimits; exitFile: string; settingsFile: string; command: string; full?: boolean; record?: boolean; tool?: boolean }): string[] {
  const m = o.limits.memoryMiB
  return [
    SRT_PATHS.systemdRun, '--scope', '--quiet', '--no-ask-password',
    `--unit=${unitName(o.runId)}`, `--slice=${o.id}-devenv.slice`,
    // no MemoryHigh: it throttles a run near the limit for hours in place of an OOM kill (spike VM, A21)
    '-p', `MemoryMax=${m}M`, '-p', 'MemorySwapMax=0',
    '-p', `CPUQuota=${Math.round(o.limits.cpus * 100)}%`, '-p', `TasksMax=${o.limits.pids}`,
    '-p', 'OOMPolicy=kill', '-p', `RuntimeMaxSec=${o.limits.runtimeMaxSec}`,
    '--', ...wrappedArgv(o),
  ]
}
/** the command line of srt in a run (after run-wrap's `<exit-file> --`) */
export function srtArgv(o: { settingsFile: string; command: string; full?: boolean; record?: boolean; tool?: boolean }): string[] {
  // full.mjs for Full internet, and for a run that asks for srt's deny record (it acts as cli.js with a strict list,
  // keeps the record and takes TRINA_SRT_DENY_RECORD out of the command's environment)
  return [SRT_PATHS.node, o.tool ? SRT_PATHS.cliTool : o.full || o.record ? SRT_PATHS.cliFull : SRT_PATHS.cli, '--settings', o.settingsFile, '-c', o.command]
}

/** The run's cgroup values for `systemctl set-property --runtime` before the start of its unit. The template sets
 * OOMPolicy=kill, MemorySwapMax=0 and a RuntimeMaxSec ceiling; RuntimeMaxSec cannot change at runtime on systemd 255, so
 * the runner stops a run at its own limit. No MemoryHigh: it throttles a run near the limit for hours in place of an
 * OOM kill (spike VM, A21). */
export function unitLimits(l: ScopeLimits): string[] {
  return [`MemoryMax=${l.memoryMiB}M`, 'MemorySwapMax=0', `CPUQuota=${Math.round(l.cpus * 100)}%`, `TasksMax=${l.pids}`]
}

/** The arguments file of a run unit (<base>/devenv/run/<runId>.args), which run-wrap --unit reads: NUL-separated
 * fields, see scripts/dev-env/srt/run-wrap. The environment names are checked; no field may hold a NUL. */
export function unitArgs(o: { cwd: string; stdoutFile: string; stderrFile: string; exitFile: string; env: Record<string, string>; argv: string[] }): string {
  const env = Object.entries(o.env).map(([k, v]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error(`bad environment variable ${k.slice(0, 40)}`)
    return `${k}=${v}`
  })
  if (env.length > 999) throw new Error('too many environment variables')
  if (!o.argv.length || !path.isAbsolute(o.argv[0]!)) throw new Error('the program of a run must be an absolute path')
  const fields = ['trina-run-1', o.cwd, o.stdoutFile, o.stderrFile, o.exitFile, String(env.length), ...env, ...o.argv]
  if (fields.some((f) => f.includes('\0'))) throw new Error('a NUL in the arguments of a run')
  return fields.map((f) => `${f}\0`).join('')
}

/** run-wrap and srt, also used with no systemd (MYCEL_DEV_ENV_SRT_DIRECT=1: the Docker attack test). */
export function wrappedArgv(o: { exitFile: string; settingsFile: string; command: string; full?: boolean; record?: boolean; tool?: boolean }): string[] {
  return [SRT_PATHS.runWrap, o.exitFile, '--', ...srtArgv(o)]
}

/** macOS: the argv of one run (docs/DECISIONS.md "Dev environment on a Mac team server"). sudo switches to the run's
 * dev slot account (the sudoers rule names only run-wrap-mac and the slot accounts) and sets the run's environment
 * (the SETENV tag; sudo would reset it). run-wrap-mac sets the limits, starts the RAM watchdog and writes the exit
 * code; srt-mac.mjs runs srt with the run's own port. One argv, no shell. */
export function macArgv(o: { account: string; env: Record<string, string>; limits: ScopeLimits; poolMiB: number; exitFile: string; settingsFile: string; command: string }): string[] {
  if (!SLOT_ACCOUNT_RE.test(o.account)) throw new Error(`not a dev slot account: ${o.account.slice(0, 40)}`)
  const env = Object.entries(o.env).map(([k, v]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || v.includes('\0')) throw new Error(`bad environment variable ${k.slice(0, 40)}`)
    return `${k}=${v}`
  })
  return [SRT_PATHS.sudo, '-n', '-u', o.account, ...env, SRT_PATHS.runWrapMac, 'run', o.exitFile, String(o.limits.memoryMiB), String(o.limits.pids),
    String(o.limits.runtimeMaxSec), String(o.poolMiB), '--', SRT_PATHS.node, SRT_PATHS.cliMac, '--settings', o.settingsFile, '-c', o.command]
}
/** A dev slot account: a role account with a number (run-wrap-mac refuses any other: its kill -1 hits every process of
 * the account it runs as). */
export const SLOT_ACCOUNT_RE = /^_[a-z][a-z0-9]{0,30}dev[0-9]{1,2}$/

// ---------------- the connector profile (docs/AGENTS/plan/20261206-0834-paste-mcp-command-connect.md D6) ----------------
// A program that a team connects as an MCP server (stdio) runs on the team server as a long-lived srt run of its own:
// its only writable folder is its own home, it sees no team folder, no other home, no data/ or secrets/, and it has the
// Full internet mode with the deny lists (the team's own host, other Trina hosts, private, CGNAT, link-local and metadata
// addresses, this VM's public IPs). The team's dev-environment network switch is for the AI's commands and does not
// apply here. srt/stdio.ts starts it.

/** What one connector program may use: 768 MiB, 128 tasks, half a CPU. Memory counts the whole run: srt's node, the
 * bridge's node and the program; an idle run with a probe program already used about 216 MiB on the Docker path (more
 * on amd64), so the plan's 256 MiB killed a real `npx <server>` (npx's node and the server's node) mid-call
 * (2026-12-06). The total of all programs stays at CONNECTOR_BUDGET_SHARE of the slice (stdio.ts connectorCap): a server
 * too small for one program refuses it in words instead. Tasks are threads: srt's node, the bridge's
 * node and the program's node have about 11 each before the program does anything, so the plan's 64 stopped a program
 * that starts one more node (`npx` does) with pthread_create EAGAIN (Docker attack CN7, 2026-12-06). RuntimeMaxSec:
 * the template's ceiling is the longest kind (8 h 10 min); a program that runs longer is started again at its next
 * call. */
export const CONNECTOR_LIMITS: ScopeLimits = { cpus: 0.5, memoryMiB: 768, pids: 128, runtimeMaxSec: 8 * 3600 }

/** The folders of one connector program: home (HOME: the npx and uv caches and any login state stay between starts)
 * and run (its output and exit files, which the server reads and the sandbox never sees). In devenv/, where the run
 * template may write (ReadWritePaths) and mycel-ctl devenv-acl gives the run account these two kinds (connectors/<id>/
 * home and run). The server account owns them, so Remove deletes them. */
export const connectorPaths = (base: string, integrationId: string) => {
  const root = path.join(devenvPaths(base).root, 'connectors', safeId(integrationId))
  return { root, home: path.join(root, 'home'), run: path.join(root, 'run') }
}
/** TMPDIR of a connector run: short (srt makes its proxy sockets there, SUN_PATH_MAX), its own, removed when it ends */
export const connectorTmp = (base: string, runId: string) => {
  if (!RUN_ID_RE.test(runId)) throw new Error('a connector run needs its run id')
  return path.join(devenvPaths(base).runTmp, runId)
}

export interface ConnectorSettingsInput {
  base: string
  id: string
  teamRoot: string
  integrationId: string
  runId: string
  /** host names of this Trina server and of other Trina servers */
  denyHosts: readonly string[]
  /** this VM's public IPs and other addresses to refuse */
  denyAddrs: readonly string[]
  /** server folders and files outside the base folder that stay hidden (SettingsInput.serverPaths) */
  serverPaths?: readonly string[]
  /** the source folders of connected folders (SettingsInput.connectedSources) */
  connectedSources?: readonly string[]
  platform?: DevPlatform
}

/** The srt settings of one connector run. Like srtSettings, complete for each run and checked before each spawn
 * (connectorSettingsProblems). */
export function connectorSettings(i: ConnectorSettingsInput) {
  const platform = i.platform ?? devPlatform()
  const host = hostLists(platform)
  const { home } = connectorPaths(i.base, i.integrationId)
  const tmp = connectorTmp(i.base, i.runId)
  const deny = uniq([i.base, ...(inside(i.teamRoot, i.base) ? [] : [i.teamRoot]), ...(platform === 'linux' ? serverFilesOutsideBase(i.id) : []), ...host.denied,
    ...(i.serverPaths ?? []).filter((p) => !inside(p, i.base)), ...hiddenUsers(i.teamRoot, '', platform), abs(i.teamRoot, PRODUCT.systemDir)])
  const allowRead = uniq([home, tmp, ...host.read])
  return {
    filesystem: {
      denyRead: uniq(deny.concat((i.connectedSources ?? []).filter((src) => !hiddenBy(deny, allowRead, src)))),
      allowRead,
      allowWrite: [home, tmp],
      denyWrite: [] as string[],
    },
    network: {
      // the registries, as a box run's list starts; every other public host name through full.mjs's callback
      allowedDomains: mergeSites(DEV_ENV_DEFAULT_DOMAINS, [], []),
      deniedDomains: [...new Set([...i.denyHosts.map((h) => h.toLowerCase()), ...DENIED_NAMES])],
      deniedResolvedAddresses: [...new Set([...DENIED_RANGES, ...i.denyAddrs])],
      // Linux: the run's own network namespace (the bridge listens there); macOS: one localhost, the slot's port only
      allowLocalBinding: platform === 'linux',
      // Full internet (owner decision 2026-12-06): full.mjs allows public host names; the deny lists come first
      strictAllowlist: false,
    },
    mandatoryDenySearchDepth: 3,
  }
}

/** Checks a connector run's settings against the design (empty = good): the base folder, the team folder, every
 * personal folder and .system hidden; nothing readable but its home, its TMPDIR and the host's system paths; nothing
 * writable but its home and TMPDIR; the denied ranges and names in place. */
export function connectorSettingsProblems(s: ReturnType<typeof connectorSettings>, i: Pick<ConnectorSettingsInput, 'base' | 'teamRoot' | 'integrationId' | 'runId' | 'serverPaths' | 'connectedSources' | 'platform'>): string[] {
  const out: string[] = []
  const platform = i.platform ?? devPlatform()
  const host = hostLists(platform)
  const deny = s.filesystem.denyRead
  const { home } = connectorPaths(i.base, i.integrationId)
  const tmp = connectorTmp(i.base, i.runId)
  if (!deny.includes(i.base)) out.push('the base folder is not hidden')
  if (!deny.some((d) => inside(i.teamRoot, d))) out.push('the team folder is not hidden')
  if (!deny.includes(path.join(i.teamRoot, PRODUCT.systemDir))) out.push('the system folder is not hidden')
  for (const d of host.denied) if (!deny.includes(d)) out.push(`a host path is not hidden: ${d}`)
  for (const d of host.denied) if (d !== '/' && !hiddenBy(deny, s.filesystem.allowRead, d)) out.push(`a host path is given back: ${d}`)
  for (const sp of i.serverPaths ?? []) if (!hiddenBy(deny, s.filesystem.allowRead, sp)) out.push(`a server path is not hidden: ${sp}`)
  for (const src of i.connectedSources ?? []) if (!hiddenBy(deny, s.filesystem.allowRead, src)) out.push(`a connected folder's source is not hidden: ${src}`)
  for (const r of s.filesystem.allowRead) if (r !== home && r !== tmp && !host.read.includes(r)) out.push(`a path that a connector may not read: ${r}`)
  for (const r of s.filesystem.allowRead) if (inside(r, i.teamRoot) || host.etcSecrets.some((e) => inside(r, e))) out.push(`a team folder or host secret is readable: ${r}`)
  for (const w of s.filesystem.allowWrite) if (w !== home && w !== tmp) out.push(`a path that a connector may not write: ${w}`)
  for (const sys of Object.values(SRT_PATHS)) if (inside(sys, i.base)) out.push(`${sys} is inside the base folder`)
  if (platform === 'linux' && process.platform === 'linux') out.push(...srtSocketProblems(tmp))
  const n = s.network
  if (platform === 'darwin' && n.allowLocalBinding !== false) out.push('localhost is open (allowLocalBinding must be false on macOS)')
  for (const r of DENIED_RANGES) if (!n.deniedResolvedAddresses.includes(r)) out.push(`a denied range is missing: ${r}`)
  for (const d of DENIED_NAMES) if (!n.deniedDomains.includes(d)) out.push(`a denied name is missing: ${d}`)
  for (const a of n.allowedDomains) {
    const h = a.startsWith('*.') ? a.slice(2) : a
    if (n.deniedDomains.some((d) => d === h || d.endsWith('.' + h))) out.push(`an allowed site covers a denied host: ${a}`)
  }
  return out
}

/** Environment names a connector's own values may never set: the runner sets them, and a pasted config must not move
 * the sandbox's home, path, shell, loader or proxy (plan D1). Any letter case for the proxy names. */
export const connectorEnvReserved = (name: string): boolean =>
  ['HOME', 'TMPDIR', 'PATH', 'SHELL', 'NODE_OPTIONS', 'CLAUDE_CODE_TMPDIR'].includes(name) || /^(LD_|DYLD_)/.test(name) || /(^|_)PROXY$/i.test(name) || /^NO_PROXY$/i.test(name)

/** The environment of a connector run, without the program's own values (those reach the program over the bridge's
 * connection, never a file or an argv: srt/stdio.ts). Nothing of the server's own environment. */
export function connectorEnv(i: { base: string; integrationId: string; runId: string; platform?: DevPlatform; nodeBin?: string; boxPython?: string | null }): Record<string, string> {
  const { home } = connectorPaths(i.base, i.integrationId)
  const tmp = connectorTmp(i.base, i.runId)
  const mac = (i.platform ?? devPlatform()) === 'darwin'
  const node = path.dirname(i.nodeBin ?? SRT_PATHS.node)
  const boxPython = i.boxPython !== undefined ? i.boxPython : !mac && there(BOX_PYTHON_BIN) ? BOX_PYTHON_BIN : null
  return {
    // node, the box's Python, then uv and uvx (a pasted `uvx pkg` runs as it does in a run: BOX_UV_BIN). A connector has
    // no git wrapper (no repository and no git-guard folder of its own), so nothing goes before node
    PATH: mac ? `${node}:${boxPython ?? '/opt/trina/python3/bin'}:${BOX_UV_BIN}:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin` : `${node}:${boxPython ? `${boxPython}:` : ''}${BOX_UV_BIN}:/usr/local/bin:/usr/bin:/bin`,
    HOME: home,
    TMPDIR: tmp,
    CLAUDE_CODE_TMPDIR: tmp,
    NODE_USE_ENV_PROXY: '1',
    LANG: mac ? 'en_US.UTF-8' : 'C.UTF-8',
    TERM: 'dumb',
    SHELL: '/bin/bash',
    npm_config_cache: path.join(home, '.npm'),
    npm_config_update_notifier: 'false',
    PIP_CACHE_DIR: path.join(home, '.cache', 'pip'),
    UV_CACHE_DIR: path.join(home, '.cache', 'uv'),
    UV_LINK_MODE: 'copy',
    PLAYWRIGHT_BROWSERS_PATH: '0',
  }
}
