// Builds tests/linux/Dockerfile.team-cli on the srt attack image and runs tests/linux/team-cli-run-wrap.ts in it twice,
// each in a fresh container (--privileged: bwrap's user namespaces and mounts): `direct` as the server account (the
// Docker direct path), and `root`, which plays the run template's passes and starts the server's side as axserver with
// runs as axrun (the run account path). The base image is built first unless --no-base (it takes a while).
//   bun tests/linux/team-cli-run-wrap-run.ts [linux/arm64|linux/amd64] [--no-base]
import path from 'node:path'
const root = path.join(import.meta.dir, '..', '..')
const platform = process.argv.slice(2).find((a) => a.startsWith('linux/')) ?? 'linux/arm64'
const arch = platform.split('/')[1]
const base = `trina-srt-attack:${arch}`, tag = `trina-team-cli-spike:${arch}`
const sh = (argv: string[]) => Bun.spawnSync(argv, { cwd: root, stdout: 'inherit', stderr: 'inherit' }).exitCode ?? 1
if (!process.argv.includes('--no-base') && sh(['docker', 'build', '--platform', platform, '-f', 'tests/linux/Dockerfile.srt', '-t', base, '.'])) process.exit(1)
if (sh(['docker', 'build', '--platform', platform, '--build-arg', `BASE=${base}`, '-f', 'tests/linux/Dockerfile.team-cli', '-t', tag, '.'])) process.exit(1)
const direct = sh(['docker', 'run', '--rm', '--privileged', '--platform', platform, tag, 'setpriv', '--reuid=axserver', '--regid=axserver', '--init-groups', '--', '/usr/local/bin/bun', '/opt/mycel/tests/linux/team-cli-run-wrap.ts', 'direct'])
const account = sh(['docker', 'run', '--rm', '--privileged', '--platform', platform, tag, '/usr/local/bin/bun', '/opt/mycel/tests/linux/team-cli-run-wrap.ts', 'root'])
process.exit(direct || account ? 1 : 0)
