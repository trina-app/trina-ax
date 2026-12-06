// Paste a command, a config or an install line (shared/src/connect/paste.ts; plan
// docs/AGENTS/plan/20261206-0834-paste-mcp-command-connect.md D1, PR-1): every pasted form, flag orders, Windows,
// secrets taken out of the command, refusals that never hold a value, the exact-compare helper, and a fuzz run.
import { describe, expect, test } from 'bun:test'
import { codexServers } from '../../shared/src/connect/codex-toml'
import { findSecrets } from '../../shared/src/secrets'
import {
  PASTE_MAX_BYTES, PASTE_MAX_ITEMS, fieldsToFill, isPlaceholder, nameFrom, parsePasted, pastedKey, reservedEnvName, samePasted, samePasteResult,
  type PasteResult, type PastedItem,
} from '../../shared/src/connect/paste'

const one = (text: string, style?: 'posix' | 'windows'): PastedItem => {
  const r = parsePasted(text, style)
  expect(r.refused).toEqual([])
  expect(r.items).toHaveLength(1)
  return r.items[0]!
}
const refusedOnly = (text: string, style?: 'posix' | 'windows') => {
  const r = parsePasted(text, style)
  expect(r.items).toEqual([])
  expect(r.refused.length).toBeGreaterThan(0)
  return r.refused
}
const KEY = 'sk-live-Qw3rTy7uIoP1aSdF9gHjK2lZ' // fake, findSecrets-shaped
const GHP = 'ghp_FAKE0000notreal1111abcdEFGH2222ijkl'

describe('launchers (stdio)', () => {
  test('npx, bunx, pnpm dlx, uvx, pipx run, node, python -m', () => {
    expect(one('npx -y @playwright/mcp@latest')).toEqual({ type: 'stdio', name: 'playwright', command: 'npx', args: ['-y', '@playwright/mcp@latest'], env: [], secrets: [] })
    expect(one('bunx @modelcontextprotocol/server-everything')).toMatchObject({ name: 'everything', command: 'bunx' })
    expect(one('pnpm dlx mcp-remote https://x.example.com/sse')).toMatchObject({ name: 'remote', command: 'pnpm', args: ['dlx', 'mcp-remote', 'https://x.example.com/sse'] })
    expect(one('uvx mcp-server-fetch')).toMatchObject({ name: 'fetch', command: 'uvx', args: ['mcp-server-fetch'] })
    expect(one('uvx --from git-mcp-tool mcp-git')).toMatchObject({ name: 'git', command: 'uvx' })
    expect(one('pipx run mcp-server-time')).toMatchObject({ name: 'time', command: 'pipx' })
    expect(one('node /opt/servers/weather-server.js --port 0')).toMatchObject({ name: 'weather', command: 'node', args: ['/opt/servers/weather-server.js', '--port', '0'] })
    expect(one('python3 -m mcp_server_sqlite --db x.db')).toMatchObject({ name: 'sqlite', command: 'python3' })
  })

  test('docker run: -e K=V moves into env, argv keeps -e K', () => {
    const it = one(`docker run -i --rm -e GITHUB_PERSONAL_ACCESS_TOKEN=${GHP} --env=LOG=debug -e EMPTY ghcr.io/github/github-mcp-server:latest`)
    expect(it).toMatchObject({ type: 'stdio', name: 'github', command: 'docker', env: ['GITHUB_PERSONAL_ACCESS_TOKEN', 'LOG', 'EMPTY'] })
    if (it.type !== 'stdio') throw new Error()
    expect(it.args).toEqual(['run', '-i', '--rm', '-e', 'GITHUB_PERSONAL_ACCESS_TOKEN', '-e', 'LOG', '-e', 'EMPTY', 'ghcr.io/github/github-mcp-server:latest'])
    expect(it.secrets).toEqual([
      { to: 'env', name: 'GITHUB_PERSONAL_ACCESS_TOKEN', value: GHP },
      { to: 'env', name: 'LOG', value: 'debug' },
      { to: 'env', name: 'EMPTY', value: null },
    ])
    expect(JSON.stringify(it.args)).not.toContain(GHP)
    // after the image, -e is the container program's own
    expect(one('docker run -i --name x -v /a:/b img -e K=V')).toMatchObject({ name: 'img', env: [], args: ['run', '-i', '--name', 'x', '-v', '/a:/b', 'img', '-e', 'K=V'] })
  })

  test('env K=V and K=V in front of a command', () => {
    expect(one(`API_KEY=${KEY} npx -y some-mcp`)).toMatchObject({ env: ['API_KEY'], secrets: [{ to: 'env', name: 'API_KEY', value: KEY }] })
    expect(one('env A=1 B= uvx thing-mcp')).toMatchObject({ env: ['A', 'B'], secrets: [{ name: 'A', value: '1' }, { name: 'B', value: null }] })
  })

  test('a program path; a line that is not a command is refused', () => {
    expect(one('/usr/local/bin/aside mcp')).toMatchObject({ command: '/usr/local/bin/aside', args: ['mcp'], name: 'aside' })
    expect(refusedOnly('Please add this one')[0]!.reason).toBe('not-a-command')
    expect(refusedOnly('docker ps')[0]!.reason).toBe('not-a-command')
  })

  test('prompts, code fences, comments and line continuations', () => {
    const r = parsePasted('```bash\n# install\n$ npx -y \\\n  @modelcontextprotocol/server-memory\n```')
    expect(r.refused).toEqual([])
    expect(r.items).toMatchObject([{ command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'], name: 'memory' }])
    expect(one('npx -y ^\n  @playwright/mcp', 'windows')).toMatchObject({ args: ['-y', '@playwright/mcp'] })
  })

  test('several lines give several items, names kept unique', () => {
    const r = parsePasted('npx -y @playwright/mcp\nnpx -y @playwright/mcp@1.2\nnpm i -g cowsay')
    expect(r.items.map((i) => (i.type === 'cli' ? 'cli' : i.name))).toEqual(['playwright', 'playwright-2', 'cli'])
  })
})

describe('claude mcp add', () => {
  test('stdio with -e/--env, -s/--scope, -- separator, flags before and after the name', () => {
    const want = { type: 'stdio', name: 'airtable', command: 'npx', args: ['-y', 'airtable-mcp-server'], env: ['AIRTABLE_API_KEY'] }
    for (const line of [
      `claude mcp add airtable --env AIRTABLE_API_KEY=${KEY} -- npx -y airtable-mcp-server`,
      `claude mcp add --env AIRTABLE_API_KEY=${KEY} airtable -- npx -y airtable-mcp-server`,
      `claude mcp add -e AIRTABLE_API_KEY=${KEY} -s user airtable -- npx -y airtable-mcp-server`,
      `claude mcp add --scope=project --env=AIRTABLE_API_KEY=${KEY} airtable -- npx -y airtable-mcp-server`,
      `claude mcp add -t stdio airtable -e AIRTABLE_API_KEY=${KEY} -- npx -y airtable-mcp-server`,
      `claude mcp add --transport=stdio airtable -e AIRTABLE_API_KEY=${KEY} npx -y airtable-mcp-server`,
    ]) {
      const it = one(line)
      expect(it).toMatchObject(want)
      expect(it.secrets).toEqual([{ to: 'env', name: 'AIRTABLE_API_KEY', value: KEY }])
    }
  })

  test('-e takes several K=V until the next option or the name', () => {
    expect(one('claude mcp add -e A=1 B=2 -s local srv -- uvx a-mcp')).toMatchObject({ name: 'srv', env: ['A', 'B'] })
  })

  test('after the command, flags are the program\'s own', () => {
    expect(one('claude mcp add fs npx -y @modelcontextprotocol/server-filesystem /tmp')).toMatchObject({ args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp'] })
  })

  test('http and sse, with -H/--header in every place', () => {
    for (const line of [
      'claude mcp add --transport http secure-api https://api.example.com/mcp --header "Authorization: Bearer your-token"',
      'claude mcp add -t http -H "Authorization: Bearer your-token" secure-api https://api.example.com/mcp',
      'claude mcp add secure-api https://api.example.com/mcp --transport=http --header="Authorization: Bearer your-token"',
    ]) {
      expect(one(line)).toEqual({ type: 'remote', name: 'secure-api', url: 'https://api.example.com/mcp', transport: 'http', headers: ['Authorization'], secrets: [{ to: 'header', name: 'Authorization', value: null, prefix: 'Bearer ' }] })
    }
    expect(one('claude mcp add -s user -t sse linear https://mcp.linear.app/sse')).toMatchObject({ transport: 'sse', url: 'https://mcp.linear.app/sse' })
    const it = one(`claude mcp add -t http api https://a.example.com/mcp -H "X-Api-Key: ${KEY}" -H "X-Org: acme"`)
    expect(it.secrets).toEqual([{ to: 'header', name: 'X-Api-Key', value: KEY }, { to: 'header', name: 'X-Org', value: 'acme' }])
  })

  test('add-json', () => {
    const it = one(`claude mcp add-json weather '{"type":"stdio","command":"/path/to/weather-cli","args":["--api-key","${KEY}"],"env":{"CACHE_DIR":"/tmp"}}'`)
    expect(it).toMatchObject({ type: 'stdio', name: 'weather', command: '/path/to/weather-cli', args: ['--api-key', { secret: 'API_KEY' }], env: ['CACHE_DIR'] })
    expect(one(`claude mcp add-json -s user api '{"type":"http","url":"https://a.example.com/mcp"}'`)).toMatchObject({ type: 'remote', transport: 'http' })
  })

  test('refusals: no target, unknown option, unknown transport, arguments after an address', () => {
    expect(refusedOnly('claude mcp add only-a-name')[0]!.reason).toBe('no-command')
    expect(refusedOnly('claude mcp add --frobnicate x npx y')[0]!.reason).toBe('unsupported-flag')
    expect(refusedOnly('claude mcp add -t ws x https://a.example.com')[0]!.reason).toBe('unsupported-flag')
    expect(refusedOnly('claude mcp add -t http x https://a.example.com extra')[0]!.reason).toBe('no-command')
    expect(refusedOnly('claude mcp remove x')[0]!.reason).toBe('not-a-command')
  })
})

describe('codex mcp add', () => {
  test('stdio with --env and --', () => {
    expect(one('codex mcp add context7 --env K=V -- npx -y @upstash/context7-mcp')).toMatchObject({ type: 'stdio', name: 'context7', command: 'npx', env: ['K'], secrets: [{ name: 'K', value: 'V' }] })
    expect(one('codex mcp add --env=K=V context7 -- npx -y @upstash/context7-mcp')).toMatchObject({ name: 'context7', env: ['K'] })
    expect(one('codex mcp add ctx npx -y @upstash/context7-mcp')).toMatchObject({ command: 'npx', args: ['-y', '@upstash/context7-mcp'] })
  })
  test('--url with --bearer-token-env-var: an Authorization field to fill', () => {
    expect(one('codex mcp add figma --url https://mcp.figma.com/mcp --bearer-token-env-var FIGMA_OAUTH_TOKEN')).toEqual({
      type: 'remote', name: 'figma', url: 'https://mcp.figma.com/mcp', transport: 'http', headers: ['Authorization'], secrets: [{ to: 'header', name: 'Authorization', value: null, prefix: 'Bearer ' }],
    })
    expect(one('codex mcp add figma --url=https://mcp.figma.com/mcp')).toMatchObject({ headers: [] })
  })
  test('refusals', () => {
    expect(refusedOnly('codex mcp add')[0]!.reason).toBe('no-command')
    expect(refusedOnly('codex mcp add x --')[0]!.reason).toBe('no-command')
    expect(refusedOnly('codex mcp add x --weird 1 -- npx y')[0]!.reason).toBe('unsupported-flag')
  })
})

describe('JSON', () => {
  const desktop = JSON.stringify({ mcpServers: {
    github: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: { GITHUB_PERSONAL_ACCESS_TOKEN: '<YOUR_TOKEN>' } },
    linear: { url: 'https://mcp.linear.app/sse' },
    api: { type: 'http', url: 'https://a.example.com/mcp', headers: { Authorization: `Bearer ${KEY}` } },
    fs: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/Users/me/Desktop'], cwd: '/tmp' },
  } }, null, 2)

  test('Claude Desktop / Cursor mcpServers with many servers', () => {
    const r = parsePasted(desktop)
    expect(r.refused).toEqual([])
    expect(r.items).toEqual([
      { type: 'stdio', name: 'github', command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: ['GITHUB_PERSONAL_ACCESS_TOKEN'], secrets: [{ to: 'env', name: 'GITHUB_PERSONAL_ACCESS_TOKEN', value: null }] },
      { type: 'remote', name: 'linear', url: 'https://mcp.linear.app/sse', transport: 'sse', headers: [], secrets: [] },
      { type: 'remote', name: 'api', url: 'https://a.example.com/mcp', transport: 'http', headers: ['Authorization'], secrets: [{ to: 'header', name: 'Authorization', value: KEY, prefix: 'Bearer ' }] },
      { type: 'stdio', name: 'fs', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/Users/me/Desktop'], env: [], cwd: '/tmp', secrets: [] },
    ])
    expect(fieldsToFill(r)).toEqual([{ item: 0, field: { to: 'env', name: 'GITHUB_PERSONAL_ACCESS_TOKEN', value: null } }])
  })

  test('VS Code servers and mcp.servers, a bare map, one server, Gemini httpUrl, Windsurf serverUrl', () => {
    expect(one('{"servers":{"mem":{"type":"stdio","command":"npx","args":["-y","@modelcontextprotocol/server-memory"]}}}')).toMatchObject({ name: 'mem', command: 'npx' })
    expect(one('{"mcp":{"servers":{"mem":{"command":"npx","args":["x-mcp"]}}}}')).toMatchObject({ name: 'mem' })
    expect(one('{"mem":{"command":"uvx","args":["mcp-server-time"]}}')).toMatchObject({ name: 'mem', command: 'uvx' })
    expect(one('{"command":"uvx","args":["mcp-server-time"]}')).toMatchObject({ name: 'server', command: 'uvx' })
    expect(one('{"name":"Time","command":"uvx","args":["mcp-server-time"]}')).toMatchObject({ name: 'time' })
    expect(one('{"g":{"httpUrl":"https://g.example.com/mcp"}}')).toMatchObject({ type: 'remote', transport: 'http' })
    expect(one('{"mcpServers":{"w":{"serverUrl":"https://w.example.com/sse"}}}')).toMatchObject({ type: 'remote', transport: 'sse' })
  })

  test('JSONC, a fence, and a paste that starts at "mcpServers":', () => {
    expect(one('```json\n{\n  // my servers\n  "mcpServers": { "t": { "command": "uvx", "args": ["mcp-server-time",], }, },\n}\n```')).toMatchObject({ name: 't' })
    expect(one('"mcpServers": { "t": { "command": "uvx", "args": ["mcp-server-time"] } }')).toMatchObject({ name: 't' })
    expect(one('/* a */ {"t":{"command":"uvx"}}')).toMatchObject({ name: 't' })
  })

  test('a command with spaces and no args is split; ${VAR} env values are fields to fill', () => {
    expect(one('{"x":{"command":"npx -y some-mcp","env":{"TOKEN":"${GITHUB_TOKEN}","MODE":"fast"}}}')).toMatchObject({
      command: 'npx', args: ['-y', 'some-mcp'], env: ['TOKEN', 'MODE'], secrets: [{ name: 'TOKEN', value: null }, { name: 'MODE', value: 'fast' }],
    })
  })

  test('refusals: broken JSON, no server, disabled, bad args, bad env', () => {
    expect(refusedOnly('{"mcpServers": {')[0]!.reason).toBe('bad-json')
    expect(refusedOnly('{"hello":"world"}')[0]!.reason).toBe('bad-json')
    expect(refusedOnly('{"mcpServers":{"x":{"command":"npx","disabled":true}}}')[0]!.reason).toBe('disabled')
    expect(refusedOnly('{"x":{"command":"npx","args":"-y foo"}}')[0]!.reason).toBe('no-command')
    expect(refusedOnly('{"x":{"command":"npx","env":{"A":{"b":1}}}}')[0]!.reason).toBe('bad-env-name')
    expect(refusedOnly('{"x":{"command":"npx","env":{"BAD-NAME":"1"}}}')[0]!.reason).toBe('bad-env-name')
    expect(refusedOnly('{"x":{"url":"https://a.example.com","headers":{"Bad Header":"1"}}}')[0]!.reason).toBe('bad-header')
  })
})

describe('Codex TOML', () => {
  const toml = `
# codex config
model = "gpt-5"
[mcp_servers.context7]
command = "npx"
args = ["-y", "@upstash/context7-mcp"]
cwd = "/srv"
env = { "API_KEY" = "${KEY}", MODE = "fast" }

[mcp_servers.figma]
url = "https://mcp.figma.com/mcp"
bearer_token_env_var = "FIGMA_TOKEN"

[mcp_servers.acme]
url = "https://acme.example.com/mcp"
http_headers = { "X-Org" = "acme" }
env_http_headers = { "X-Api-Key" = "ACME_KEY" }

[mcp_servers.off]
command = "npx"
enabled = false

[mcp_servers.time.env]
TZ = "Asia/Seoul"
[mcp_servers.time]
command = "uvx"
args = ["mcp-server-time"]
`
  test('stdio with env and cwd, remote with a bearer variable and header variables, disabled left out', () => {
    const r = parsePasted(toml)
    expect(r.refused).toEqual([])
    expect(r.items).toEqual([
      { type: 'stdio', name: 'context7', command: 'npx', args: ['-y', '@upstash/context7-mcp'], env: ['API_KEY', 'MODE'], cwd: '/srv', secrets: [{ to: 'env', name: 'API_KEY', value: KEY }, { to: 'env', name: 'MODE', value: 'fast' }] },
      { type: 'remote', name: 'figma', url: 'https://mcp.figma.com/mcp', transport: 'http', headers: ['Authorization'], secrets: [{ to: 'header', name: 'Authorization', value: null, prefix: 'Bearer ' }] },
      { type: 'remote', name: 'acme', url: 'https://acme.example.com/mcp', transport: 'http', headers: ['X-Org', 'X-Api-Key'], secrets: [{ to: 'header', name: 'X-Org', value: 'acme' }, { to: 'header', name: 'X-Api-Key', value: null }] },
      { type: 'stdio', name: 'time', command: 'uvx', args: ['mcp-server-time'], env: ['TZ'], secrets: [{ to: 'env', name: 'TZ', value: 'Asia/Seoul' }] },
    ])
  })
  test('codexServers keeps values; a broken table is dropped', () => {
    expect(codexServers('[mcp_servers.a]\ncommand = "x"\nargs = ["1", 2]\n')).toEqual([{ name: 'a', command: 'x', odd: true, env: [], httpHeaders: [], envHttpHeaders: [] }])
    expect(codexServers('[mcp_servers.a]\ncommand = "x\n[mcp_servers.b]\ncommand = "y"\n').map((s) => s.name)).toEqual(['b'])
    expect(refusedOnly('[mcp_servers.a]\ncommand = "x"\nargs = ["1", 2]\n')[0]!.reason).toBe('no-command')
  })
})

describe('a bare address', () => {
  test('https is a remote server; /sse is sse', () => {
    expect(one('https://mcp.notion.com/mcp')).toEqual({ type: 'remote', name: 'notion', url: 'https://mcp.notion.com/mcp', transport: 'http', headers: [], secrets: [] })
    expect(one('https://mcp.example.com/sse')).toMatchObject({ transport: 'sse' })
    expect(one('http://localhost:3000/mcp')).toMatchObject({ url: 'http://localhost:3000/mcp' })
  })
  test('http elsewhere, other schemes, broken addresses are refused', () => {
    expect(refusedOnly('http://example.com/mcp')[0]!.reason).toBe('not-https')
    expect(refusedOnly('{"x":{"url":"ftp://example.com"}}')[0]!.reason).toBe('not-https')
    expect(refusedOnly('{"x":{"url":"https://"}}')[0]!.reason).toBe('bad-url')
  })
})

describe('installs (cli)', () => {
  test('npm, pnpm, bun, yarn global installs', () => {
    for (const l of ['npm i -g cowsay', 'npm install -g cowsay', 'npm install --global cowsay', 'npm i cowsay --location=global', 'pnpm add -g cowsay', 'bun add -g cowsay', 'yarn global add cowsay', 'npm.cmd i -g cowsay'])
      expect(one(l)).toEqual({ type: 'cli', manager: 'npm', packages: ['cowsay'], secrets: [] })
    expect(one('npm i -g @anthropic-ai/claude-code@latest typescript')).toMatchObject({ packages: ['@anthropic-ai/claude-code@latest', 'typescript'] })
  })
  test('pip, pip --user, python -m pip, pipx, uv tool, brew', () => {
    expect(one('pip install mcp-server-fetch')).toEqual({ type: 'cli', manager: 'pip', packages: ['mcp-server-fetch'], secrets: [] })
    expect(one('pip install --user mcp-server-fetch')).toMatchObject({ manager: 'pip', packages: ['mcp-server-fetch'] })
    expect(one('pip3 install -U "httpx>=0.27" rich[jupyter]')).toMatchObject({ packages: ['httpx>=0.27', 'rich[jupyter]'] })
    expect(one('python3 -m pip install --user black')).toMatchObject({ manager: 'pip', packages: ['black'] })
    expect(one('pipx install poetry')).toMatchObject({ manager: 'pipx', packages: ['poetry'] })
    expect(one('uv tool install ruff')).toMatchObject({ manager: 'uv', packages: ['ruff'] })
    expect(one('brew install jq')).toMatchObject({ manager: 'brew', packages: ['jq'] })
    expect(one('brew install --cask homebrew/cask/visual-studio-code')).toMatchObject({ manager: 'brew' })
  })
  test('refusals: no -g, a file, another index, an address, no package', () => {
    expect(refusedOnly('npm install cowsay')[0]!.reason).toBe('not-global')
    expect(refusedOnly('pip install -r requirements.txt')[0]!.reason).toBe('unsupported-flag')
    expect(refusedOnly('pip install --index-url=https://evil.example.com/simple foo')[0]!.reason).toBe('unsupported-flag')
    expect(refusedOnly('npm i -g git+https://github.com/x/y.git')[0]!.reason).toBe('not-a-package')
    expect(refusedOnly('pip install ./local-dir')[0]!.reason).toBe('not-a-package')
    expect(refusedOnly('brew install')[0]!.reason).toBe('not-a-package')
  })
})

describe('Windows', () => {
  test('JSON "command":"cmd","args":["/c","npx",…] unwraps to npx', () => {
    const it = one(JSON.stringify({ mcpServers: { fs: { command: 'cmd', args: ['/c', 'npx', '-y', '@modelcontextprotocol/server-filesystem', 'C:\\Users\\me\\Desktop'] } } }))
    expect(it).toMatchObject({ name: 'fs', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', 'C:\\Users\\me\\Desktop'] })
    expect(one(JSON.stringify({ x: { command: 'cmd.exe', args: ['/s', '/c', 'npx -y @playwright/mcp'] } }))).toMatchObject({ command: 'npx', args: ['-y', '@playwright/mcp'] })
    expect(one(JSON.stringify({ x: { command: 'C:\\Windows\\System32\\cmd.exe', args: ['/C', 'uvx', 'mcp-server-time'] } }))).toMatchObject({ command: 'uvx' })
  })
  test('cmd.exe /c lines unwrap, quoted or not', () => {
    for (const l of ['cmd.exe /c npx -y @playwright/mcp', 'cmd /c "npx -y @playwright/mcp"', 'cmd /C npx.cmd -y @playwright/mcp'])
      expect(one(l, 'windows')).toMatchObject({ type: 'stdio', name: 'playwright', command: 'npx', args: ['-y', '@playwright/mcp'] })
    expect(one('cmd /c npx -y @playwright/mcp')).toMatchObject({ command: 'npx' })
    expect(refusedOnly('cmd /c')[0]!.reason).toBe('no-command')
    expect(refusedOnly('{"x":{"command":"cmd","args":["/c"]}}')[0]!.reason).toBe('no-command')
  })
  test('npx.cmd reads as npx; a full path stays as written; backslash paths kept in windows style', () => {
    expect(one('{"x":{"command":"npx.cmd","args":["-y","@playwright/mcp"]}}')).toMatchObject({ command: 'npx', name: 'x' })
    expect(one('npx.cmd -y @playwright/mcp', 'windows')).toMatchObject({ command: 'npx', name: 'playwright' })
    expect(one('"C:\\Program Files\\nodejs\\npx.cmd" -y @playwright/mcp', 'windows')).toMatchObject({ command: 'C:\\Program Files\\nodejs\\npx.cmd' })
    expect(one('C:\\Tools\\srv.exe --stdio', 'windows')).toMatchObject({ command: 'C:\\Tools\\srv.exe', name: 'srv', args: ['--stdio'] })
  })
  test('a %VAR% outside quotes is refused in windows style', () => {
    expect(refusedOnly('npx -y foo %APPDATA%', 'windows')[0]!.reason).toBe('shell')
  })
})

describe('refusals', () => {
  test('shell syntax, every kind', () => {
    for (const l of ['npx foo | sh', 'npx foo; rm -rf ~', 'npx foo && npx bar', 'npx foo || true', 'npx foo > out', 'npx foo < in', 'npx $(whoami)', 'npx `id`', 'npx "foo', 'npx foo &', 'npx "$(id)"'])
      expect([l, refusedOnly(l)[0]!.reason]).toEqual([l, 'shell'])
  })

  test('reserved env names in every form, any case', () => {
    for (const n of ['HOME', 'TMPDIR', 'HTTP_PROXY', 'https_proxy', 'ALL_PROXY', 'NO_PROXY', 'no_proxy', 'home']) {
      for (const text of [`${n}=x npx foo`, `claude mcp add s -e ${n}=x -- npx foo`, `codex mcp add s --env ${n}=x -- npx foo`, `docker run -i -e ${n}=x img`,
        JSON.stringify({ s: { command: 'npx', env: { [n]: 'x' } } }), `[mcp_servers.s]\ncommand = "npx"\nenv = { ${n} = "x" }`]) {
        const r = refusedOnly(text)
        expect([text, r[0]!.reason]).toEqual([text, 'reserved-env'])
      }
    }
    expect(reservedEnvName('PATH')).toBe(true)
    expect(reservedEnvName('MY_PROXY')).toBe(true)
    expect(reservedEnvName('PROXYMAN')).toBe(false)
    expect(reservedEnvName('HOMEPAGE')).toBe(false)
  })

  test('a refusal never holds a value from the paste', () => {
    const texts = [
      `HOME=${KEY} npx foo`, `npx foo | ${KEY}`, `{"x":{"command":"npx","env":{"${KEY}":"1"}}}`, `{"x":{"url":"http://${KEY}.example.com"}}`,
      `pip install --index-url=https://u:${KEY}@x.example.com foo`, `claude mcp add --${KEY} x npx y`, `codex mcp add x --${KEY} -- npx y`,
      `{"x":{"url":"https://a.example.com","headers":{"${KEY} x":"1"}}}`, `npm i -g ${KEY}/../x`,
    ]
    for (const t of texts) {
      const r = parsePasted(t)
      expect(r.refused.length).toBeGreaterThan(0)
      expect([t, JSON.stringify(r.refused)]).not.toContain(KEY)
      expect(JSON.stringify(r.refused)).not.toContain(KEY)
    }
  })

  test('PATH is left out with a note, not refused (nvm configs set it), in every form', () => {
    for (const text of [
      JSON.stringify({ mcpServers: { s: { command: 'npx', args: ['-y', 'x-mcp'], env: { PATH: '/Users/me/.nvm/versions/node/v22/bin:/usr/bin', K: 'v' } } } }),
      'PATH=/x npx -y x-mcp K=v', 'claude mcp add s -e Path=/x -- npx -y x-mcp', '[mcp_servers.s]\ncommand = "npx"\nenv = { PATH = "/x" }', 'docker run -i -e PATH=/x img',
    ]) {
      const r = parsePasted(text)
      expect([text, r.refused]).toEqual([text, []])
      expect(r.items).toHaveLength(1)
      const it = r.items[0]!
      if (it.type !== 'stdio') throw new Error()
      expect(it.env.map((n) => n.toUpperCase())).not.toContain('PATH')
      expect(JSON.stringify(it.args)).not.toContain('PATH')
      expect(r.notes.map((n) => n.reason)).toEqual(['dropped-env'])
    }
  })

  test('empty, too long, too many', () => {
    expect(refusedOnly('   \n ')[0]!.reason).toBe('empty')
    expect(refusedOnly('a'.repeat(PASTE_MAX_BYTES + 1))[0]!.reason).toBe('too-long')
    const many = Array.from({ length: PASTE_MAX_ITEMS + 5 }, (_, i) => `npx -y pkg${i}-mcp`).join('\n')
    const r = parsePasted(many)
    expect(r.items).toHaveLength(PASTE_MAX_ITEMS)
    expect(r.refused.map((x) => x.reason)).toEqual(['too-many'])
  })

  test('a program holds at most 100 arguments and 20 settings (what a stored program may hold)', () => {
    expect(refusedOnly(`npx ${'a '.repeat(101)}`)[0]!.reason).toBe('too-long')
    expect(one(`npx ${'a '.repeat(100)}`)).toMatchObject({ command: 'npx' })
    const env = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`K${i}`, 'v']))
    expect(refusedOnly(JSON.stringify({ x: { command: 'npx', env } }))[0]!.reason).toBe('too-long')
  })
})

describe('secrets', () => {
  test('arguments after a key flag, in --flag value and --flag=value forms', () => {
    const it = one(`npx -y @x/mcp --api-key ${KEY} --token=abc123 --client-secret s3cr3t --token-file /x --key-env-var K --password ""`)
    if (it.type !== 'stdio') throw new Error()
    expect(it.args).toEqual(['-y', '@x/mcp', '--api-key', { secret: 'API_KEY' }, { secret: 'TOKEN', prefix: '--token=' }, '--client-secret', { secret: 'CLIENT_SECRET' }, '--token-file', '/x', '--key-env-var', 'K', '--password', { secret: 'PASSWORD' }])
    expect(it.secrets).toEqual([
      { to: 'arg', name: 'API_KEY', value: KEY },
      { to: 'arg', name: 'TOKEN', value: 'abc123' },
      { to: 'arg', name: 'CLIENT_SECRET', value: 's3cr3t' },
      { to: 'arg', name: 'PASSWORD', value: null },
    ])
    expect(JSON.stringify(it.args)).not.toContain(KEY)
  })

  test('a key on its own (findSecrets) is lifted; an image digest and ordinary words are not', () => {
    const it = one(`npx -y some-mcp ${GHP} docker.io/x@sha256:${'a'.repeat(64)} --port 8080`)
    if (it.type !== 'stdio') throw new Error()
    expect(it.args).toEqual(['-y', 'some-mcp', { secret: 'SECRET' }, `docker.io/x@sha256:${'a'.repeat(64)}`, '--port', '8080'])
    expect(it.secrets).toEqual([{ to: 'arg', name: 'SECRET', value: GHP }])
  })

  test('an arg field never takes an env field\'s name', () => {
    const it = one(`API_KEY=1 npx x-mcp --api-key ${KEY}`)
    expect(it.secrets.map((s) => `${s.to}:${s.name}`)).toEqual(['env:API_KEY', 'arg:API_KEY_2'])
  })

  test('placeholders', () => {
    for (const v of ['', '  ', '<YOUR_KEY>', '<token>', '[API KEY]', '{{token}}', '${VAR}', '${env:GITHUB_TOKEN}', '${input:token}', '$TOKEN', '%TOKEN%', '$env:TOKEN',
      'your-api-key', 'YOUR_API_KEY', 'yourApiKey', 'YOUR_TOKEN_HERE', 'paste-key-here', 'xxx', 'XXXX-XXXX', '***', '...', 'sk-...', 'changeme', 'placeholder', 'api_key', 'token', 'TODO'])
      expect([v, isPlaceholder(v)]).toEqual([v, true])
    for (const v of [KEY, GHP, 'fast', '0', '1', 'debug', 'my-bucket', '/tmp', 'Asia/Seoul', 'none', 'acme', 'true'])
      expect([v, isPlaceholder(v)]).toEqual([v, false])
  })

  test('header values: Bearer, Basic and plain; a bare "Bearer" asks for the token', () => {
    const it = one(JSON.stringify({ x: { url: 'https://a.example.com/mcp', headers: { Authorization: 'Bearer', 'X-Basic': `Basic ${KEY}`, 'X-Key': KEY } } }))
    expect(it.secrets).toEqual([
      { to: 'header', name: 'Authorization', value: null, prefix: 'Bearer ' },
      { to: 'header', name: 'X-Basic', value: KEY, prefix: 'Basic ' },
      { to: 'header', name: 'X-Key', value: KEY },
    ])
  })

  test('no secret value is left anywhere but in its field', () => {
    const texts = [
      `claude mcp add s -e K=${KEY} -- npx -y x-mcp --token ${GHP}`,
      `docker run -i -e K=${KEY} img --api-key=${GHP}`,
      JSON.stringify({ s: { command: 'npx', args: ['x-mcp', '--secret', KEY, GHP], env: { K: KEY } }, r: { url: 'https://a.example.com', headers: { Authorization: `Bearer ${GHP}` } } }),
      `[mcp_servers.s]\ncommand = "npx"\nargs = ["--token", "${GHP}"]\nenv = { K = "${KEY}" }`,
    ]
    for (const t of texts) {
      const r = parsePasted(t)
      expect(r.refused).toEqual([])
      for (const it of r.items) {
        const { secrets, ...rest } = it
        expect(JSON.stringify(rest)).not.toContain(KEY)
        expect(JSON.stringify(rest)).not.toContain(GHP)
        expect(secrets.length).toBeGreaterThan(0)
      }
    }
  })
})

describe('review of #1153', () => {
  test('a name is never a key: secret-flag values and findSecrets words are skipped', () => {
    expect(one('npx --token supersecretvalue123 pkg-mcp')).toMatchObject({ name: 'pkg' })
    expect(one(`npx --api-key ${KEY} -y pkg-mcp`)).toMatchObject({ name: 'pkg' })
    expect(one('uvx --api-key abcdef123456 mcp-pkg')).toMatchObject({ name: 'pkg' })
    expect(one(`npx -y ${GHP}`)).toMatchObject({ name: 'server' })
    expect(one(`{"${GHP}":{"command":"npx","args":["x-mcp"]}}`)).toMatchObject({ name: 'server' })
    for (const t of ['npx --token supersecretvalue123 pkg', `npx --api-key ${KEY} -y pkg`, 'uvx --api-key abcdef123456 mcp-pkg', `npx -y ${GHP}`]) {
      const it = one(t)
      if (it.type === 'cli') throw new Error()
      for (const f of it.secrets) expect(it.name.toLowerCase()).not.toContain(f.value!.toLowerCase())
    }
  })

  test('a key flag\'s value that starts with - is still a key', () => {
    const it = one('npx -y x-mcp --token -abcd1234')
    expect(it).toMatchObject({ args: ['-y', 'x-mcp', '--token', { secret: 'TOKEN' }], secrets: [{ to: 'arg', name: 'TOKEN', value: '-abcd1234' }] })
    expect(one('npx -y x-mcp --token --verbose')).toMatchObject({ args: ['-y', 'x-mcp', '--token', '--verbose'], secrets: [] })
  })

  test('a key in an address query becomes a url field; the url keeps the parameter empty', () => {
    for (const text of [
      `https://mcp.example.com/mcp?api_key=${KEY}&team=acme`,
      `claude mcp add -t http x "https://mcp.example.com/mcp?api_key=${KEY}&team=acme"`,
      JSON.stringify({ x: { url: `https://mcp.example.com/mcp?api_key=${KEY}&team=acme` } }),
      `[mcp_servers.x]\nurl = "https://mcp.example.com/mcp?api_key=${KEY}&team=acme"`,
    ]) {
      const it = one(text)
      expect(it).toMatchObject({ type: 'remote', url: 'https://mcp.example.com/mcp?api_key=&team=acme', secrets: [{ to: 'url', name: 'api_key', value: KEY }] })
      expect(pastedKey(it)).not.toContain(KEY)
    }
    expect(one('https://a.example.com/mcp?apiKey=<YOUR_KEY>')).toMatchObject({ url: 'https://a.example.com/mcp?apiKey=', secrets: [{ to: 'url', name: 'apiKey', value: null }] })
    expect(one(`https://a.example.com/mcp?x=${GHP}`)).toMatchObject({ secrets: [{ to: 'url', name: 'x', value: GHP }] })
  })

  test('a user or password, or a key in a path, is refused with fixed words', () => {
    for (const text of ['https://user:pw@mcp.example.com/mcp', JSON.stringify({ x: { url: 'https://user:pw@mcp.example.com/mcp' } }), `[mcp_servers.x]\nurl = "https://u:${KEY}@h.example.com/mcp"`, `https://mcp.example.com/s/${GHP}/mcp`]) {
      const r = refusedOnly(text)
      expect(r[0]!.reason).toBe('bad-url')
      expect(JSON.stringify(r)).not.toContain('pw')
      expect(JSON.stringify(r)).not.toContain(KEY)
      expect(JSON.stringify(r)).not.toContain(GHP)
    }
  })

  test('a bare address with & is an address, not shell syntax', () => {
    expect(one('https://mcp.example.com/mcp?a=1&b=2')).toMatchObject({ type: 'remote', url: 'https://mcp.example.com/mcp?a=1&b=2', secrets: [] })
    expect(one('  https://mcp.example.com/sse?x=1&y=2  ')).toMatchObject({ transport: 'sse' })
  })

  test('docker options that take a value are skipped when naming the image', () => {
    expect(one('docker run -i --gpus all --pid host --ipc host --log-driver none --log-opt max-size=1m --cpus 1 img/srv-mcp:1')).toMatchObject({ name: 'srv' })
  })

  test('a key in the program, its folder, a setting name, a header name or a package is refused', () => {
    expect(refusedOnly(`{"x":{"command":"${GHP}"}}`)[0]!.reason).toBe('secret-in-command')
    expect(refusedOnly(`{"x":{"command":"npx","cwd":"/srv/${GHP}"}}`)[0]!.reason).toBe('secret-in-command')
    expect(refusedOnly(`{"x":{"command":"npx","env":{"${GHP}":"1"}}}`)[0]!.reason).toBe('bad-env-name')
    expect(refusedOnly(`{"x":{"url":"https://a.example.com","headers":{"${GHP}":"1"}}}`)[0]!.reason).toBe('bad-header')
    expect(refusedOnly(`pip install ${GHP}`)[0]!.reason).toBe('not-a-package')
  })
})

describe('exact compare', () => {
  test('the same connector in two forms is the same; values and names do not count', () => {
    const a = parsePasted(`claude mcp add gh -e GITHUB_TOKEN=${GHP} -- npx -y @modelcontextprotocol/server-github`)
    const b = parsePasted(JSON.stringify({ mcpServers: { github: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: { GITHUB_TOKEN: '<YOUR_TOKEN>' } } } }))
    expect(samePasted(a.items[0]!, b.items[0]!)).toBe(true)
    expect(samePasteResult(a, b)).toBe(true)
    expect(samePasted(one('https://mcp.notion.com/mcp'), one('claude mcp add -t http notion https://mcp.notion.com/mcp'))).toBe(true)
    expect(samePasted(one('npm i -g cowsay'), one('npm install --global cowsay'))).toBe(true)
  })
  test('a different command, argument, env name, address, header or package is different', () => {
    const base = one('A=1 npx -y pkg-mcp')
    for (const other of ['A=1 npx pkg-mcp', 'A=1 npx -y pkg-mcp extra', 'B=1 npx -y pkg-mcp', 'A=1 bunx -y pkg-mcp', 'npx -y pkg-mcp'])
      expect([other, samePasted(base, one(other))]).toEqual([other, false])
    expect(samePasted(one('https://a.example.com/mcp'), one('https://b.example.com/mcp'))).toBe(false)
    expect(samePasted(one('https://a.example.com/mcp'), one('https://a.example.com/sse'))).toBe(false)
    expect(samePasted(one('claude mcp add -t http a https://a.example.com/mcp -H "X: 1"'), one('https://a.example.com/mcp'))).toBe(false)
    expect(samePasted(one('npm i -g cowsay'), one('pip install cowsay'))).toBe(false)
    expect(samePasted(one('npx -y x-mcp --token abc'), one('npx -y x-mcp --token=abc'))).toBe(false)
    const r: PasteResult = { items: [], refused: [], notes: [] }
    expect(samePasteResult(r, parsePasted('npx -y x-mcp'))).toBe(false)
  })
})

describe('names', () => {
  test('from packages, images, scripts and hosts', () => {
    expect(nameFrom('@playwright/mcp@latest')).toBe('playwright')
    expect(nameFrom('@modelcontextprotocol/server-filesystem')).toBe('filesystem')
    expect(nameFrom('mcp-server-fetch')).toBe('fetch')
    expect(nameFrom('ghcr.io/github/github-mcp-server:latest')).toBe('github')
    expect(nameFrom('C:\\Tools\\srv.exe')).toBe('srv')
    expect(nameFrom('@upstash/context7-mcp')).toBe('upstash-context7')
    expect(nameFrom('!!!')).toBe('server')
  })
})

describe('fuzz: no input throws or reaches the last-resort catch', () => {
  // a small seeded PRNG: the same run every time
  let seed = 0x9e3779b9
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 2 ** 32 }
  const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!
  const samples = [
    'npx -y @playwright/mcp@latest', 'claude mcp add -t http x https://a.example.com/mcp -H "Authorization: Bearer t"', 'codex mcp add x --env K=V -- npx y',
    '{"mcpServers":{"a":{"command":"cmd","args":["/c","npx","-y","z"],"env":{"K":"<KEY>"}}}}', '[mcp_servers.a]\ncommand = "npx"\nargs = ["-y"]\nenv = { K = "v" }',
    'docker run -i --rm -e K=V img', 'https://mcp.example.com/sse', 'npm i -g cowsay', 'pip install --user x', 'brew install jq', 'claude mcp add-json n \'{"command":"x"}\'',
  ]
  const atoms = ['"', "'", '\\', '`', '$', '(', ')', '{', '}', '[', ']', ',', ':', '=', '-', '--', ' ', '\n', '\r\n', '\t', '|', '&', ';', '<', '>', '^', '%', '#', '/', '\0', '\u202e', '\uFEFF',
    'npx', 'cmd', '/c', 'claude', 'mcp', 'add', 'codex', '-e', '-H', '--env', 'K=V', 'https://', 'mcpServers', 'command', 'args', 'env', 'url', '[mcp_servers.', '"""', '//', '/*', '*/', '-g', 'install', 'docker', 'run', 'HOME=', '${X}', '<K>', '\uD800', '😀']
  const mutate = (s: string) => {
    const a = [...s]
    const n = 1 + Math.floor(rnd() * 6)
    for (let k = 0; k < n; k++) {
      const at = Math.floor(rnd() * (a.length + 1))
      const op = rnd()
      if (op < 0.4) a.splice(at, 0, pick(atoms))
      else if (op < 0.7) a.splice(at, 1 + Math.floor(rnd() * 4))
      else a.splice(at, 0, ...a.slice(0, Math.floor(rnd() * a.length)))
    }
    return a.join('')
  }
  const check = (t: string, style: 'posix' | 'windows') => {
    let r: PasteResult
    try { r = parsePasted(t, style) } catch (e) { throw new Error(`threw on ${JSON.stringify(t).slice(0, 200)}: ${e}`) }
    expect(r.refused.some((x) => x.message === 'The paste could not be read.')).toBe(false)
    expect(r.items.length).toBeLessThanOrEqual(PASTE_MAX_ITEMS)
    for (const it of r.items) {
      if (it.type === 'stdio') { expect(typeof it.command).toBe('string'); expect(it.command.length).toBeGreaterThan(0) }
      if (it.type === 'remote') expect(/^https:|^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(it.url)).toBe(true)
      // a field that holds a value never holds a placeholder
      for (const f of it.secrets) if (f.value !== null) expect(isPlaceholder(f.value)).toBe(false)
    }
  }
  test('random atoms', () => {
    for (let i = 0; i < 1500; i++) {
      const t = Array.from({ length: Math.floor(rnd() * 40) }, () => pick(atoms)).join(rnd() < 0.5 ? ' ' : '')
      check(t, rnd() < 0.5 ? 'posix' : 'windows')
    }
  })
  test('mutated samples', () => {
    for (let i = 0; i < 2500; i++) check(mutate(pick(samples)), rnd() < 0.5 ? 'posix' : 'windows')
  })
  // keys findSecrets reads as keys, put in every place a key can go; mutations move, cut and copy them around
  const KEYS = ['ghp_FUZZ0001notreal2222abcdEFGH3333ijkl', 'sk-ant-api03-FuZz9q8W7e6R5t4Y3u2I1oPaSdFgHjKl', ['xo', 'xb-1234567890-0987654321-FuZzAbCdEfGhIjKlMnOpQr'].join(''), 'AKIAFUZZ1234NOTREAL5']
  const templates = [
    (k: string) => `npx -y some-mcp --api-key ${k}`, (k: string) => `npx --token ${k} pkg-mcp`, (k: string) => `npx -y ${k}`, (k: string) => `uvx --api-key=${k} mcp-pkg`,
    (k: string) => `claude mcp add s -e K=${k} -- npx -y x-mcp`, (k: string) => `claude mcp add -t http s https://a.example.com/mcp -H "Authorization: Bearer ${k}"`,
    (k: string) => `codex mcp add s --env K=${k} -- npx y-mcp`, (k: string) => `docker run -i -e K=${k} img`, (k: string) => `https://a.example.com/mcp?api_key=${k}&b=2`,
    (k: string) => JSON.stringify({ mcpServers: { s: { command: 'npx', args: ['x-mcp', '--secret', k], env: { K: k } }, r: { url: `https://a.example.com/mcp?token=${k}`, headers: { 'X-Key': k } } } }),
    (k: string) => `[mcp_servers.s]\ncommand = "npx"\nargs = ["--token", "${k}"]\nenv = { K = "${k}" }\n[mcp_servers.r]\nurl = "https://a.example.com/mcp?key=${k}"`,
  ]
  test('no key appears in a name, a url, an argument or pastedKey; a lifted value is nowhere else', () => {
    for (let i = 0; i < 3000; i++) {
      const k = pick(KEYS)
      const t = rnd() < 0.3 ? pick(templates)(k) : mutate(pick(templates)(k))
      const style = rnd() < 0.5 ? 'posix' : 'windows'
      check(t, style)
      for (const it of parsePasted(t, style).items) {
        const plain = [it.type === 'cli' ? '' : it.name, it.type === 'remote' ? it.url : '', ...(it.type === 'stdio' ? it.args.filter((a): a is string => typeof a === 'string') : []), pastedKey(it)]
        // every string pastedKey is made of, one by one: none holds what findSecrets reads as a key (the url by its parts:
        // findSecrets reads "a=&b=c" as an assignment)
        const parts: string[] = it.type === 'stdio' ? [it.name, it.command, it.cwd ?? '', ...it.env, ...it.args.filter((a): a is string => typeof a === 'string'), ...it.args.flatMap((a) => (typeof a === 'string' ? [] : [a.secret, a.prefix ?? '']))]
          : it.type === 'remote' ? (() => { const u = new URL(it.url); return [it.name, `${u.protocol}//${u.host}${u.pathname}`, ...[...u.searchParams].flat(), ...it.headers] })()
          : it.packages
        for (const p of parts) if (findSecrets(p).length) throw new Error(`key left in ${JSON.stringify(p).slice(0, 120)} from ${JSON.stringify(t).slice(0, 200)}`)
        // and the values the parser did lift stay out of those places too
        for (const f of it.secrets) if (f.value && f.value.length >= 12) for (const p of plain) if (p.includes(f.value)) throw new Error(`lifted value left in ${JSON.stringify(p).slice(0, 160)} from ${JSON.stringify(t).slice(0, 300)}`)
      }
    }
  })

  test('large hostile input stays fast', () => {
    const t0 = performance.now()
    parsePasted('{'.repeat(30000))
    parsePasted('['.repeat(30000))
    parsePasted('[mcp_servers.a]\nx = { a = 1,\n'.repeat(3000))
    parsePasted('npx '.repeat(15000))
    parsePasted('"'.repeat(60000))
    parsePasted('/*'.repeat(30000))
    parsePasted(Array.from({ length: 5000 }, () => 'npx a').join('\n'))
    expect(performance.now() - t0).toBeLessThan(3000)
  })
})
