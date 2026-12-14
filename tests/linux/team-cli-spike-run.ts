// Builds the srt image and tests/linux/Dockerfile.team-cli for one platform and runs the team CLI tools spike in it
// (tests/linux/team-cli-spike.ts) on the Docker direct path. --privileged: bwrap's user namespaces and mounts.
// Real tokens of test accounts, when set here, are passed through: TEAM_CLI_TOKEN_GH, _VERCEL, _WRANGLER, _SUPABASE, and
// TEAM_CLI_WRANGLER_WORKER (the Worker whose versions check 3 lists; else the account's first one).
// On an Ubuntu 24.04 Docker host (e.g. colima's VM; kernel.apparmor_restrict_unprivileged_userns=1) run
// `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` there first, as tests/linux/srt-run.ts says: else check 1
// fails with "bwrap: loopback: Failed RTM_NEWADDR".
//   bun tests/linux/team-cli-spike-run.ts [linux/arm64|linux/amd64] [tool ...]
import path from 'node:path'
const root = path.join(import.meta.dir, '..', '..')
const platform = process.argv[2] ?? 'linux/arm64'
const tools = process.argv.slice(3)
const arch = platform.split('/')[1]
const base = `trina-srt-attack:${arch}`, tag = `trina-team-cli-spike:${arch}`
const sh = (argv: string[]) => Bun.spawnSync(argv, { cwd: root, stdout: 'inherit', stderr: 'inherit' }).exitCode ?? 1
if (sh(['docker', 'build', '--platform', platform, '-f', 'tests/linux/Dockerfile.srt', '-t', base, '.'])) process.exit(1)
if (sh(['docker', 'build', '--platform', platform, '--build-arg', `BASE=${base}`, '-f', 'tests/linux/Dockerfile.team-cli', '-t', tag, '.'])) process.exit(1)
const env = ['GH', 'VERCEL', 'WRANGLER', 'SUPABASE'].flatMap((t) => (process.env[`TEAM_CLI_TOKEN_${t}`] ? ['-e', `TEAM_CLI_TOKEN_${t}`] : []))
  .concat(process.env.TEAM_CLI_WRANGLER_WORKER ? ['-e', 'TEAM_CLI_WRANGLER_WORKER'] : [])
process.exit(sh(['docker', 'run', '--rm', '--privileged', '--platform', platform, ...env, tag, 'setpriv', '--reuid=axserver', '--regid=axserver', '--init-groups', '--', '/usr/local/bin/bun', '/opt/mycel/tests/linux/team-cli-spike.ts', ...tools]))
