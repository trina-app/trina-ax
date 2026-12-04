// `claude mcp add/remove` and `codex mcp add/remove` for the Chrome installer's tests (chrome-local-install.test.ts): they
// change the same settings files the real commands do (Claude Code's .claude.json, Codex's config.toml), so the
// installer's checks of what is there under our name (install.ts claudeCodeEntry, codexEntry) read what a real app would
// have written. An add over a name already there fails, as the real commands do; `fail` makes chosen calls fail.
import fs from 'node:fs'
import path from 'node:path'

export function fakeMcpApps(files: () => { claude: string; codex: string }, record: (call: string[]) => void, fail?: (app: string, args: string[]) => boolean) {
  return (file: string, args: string[]): boolean => {
    const app = path.basename(file).replace(/\.cmd$/i, '')
    record([path.basename(file), ...args])
    if (fail?.(app, args)) return false
    if (args[0] !== 'mcp' || (app !== 'claude' && app !== 'codex')) return true
    const rest = args.slice(2).filter((a, i, all) => a !== '--scope' && all[i - 1] !== '--scope')
    const name = rest[0]!
    const dash = rest.indexOf('--')
    const command = dash >= 0 ? rest[dash + 1] : undefined
    const cargs = dash >= 0 ? rest.slice(dash + 2) : []
    const f = files()[app]
    fs.mkdirSync(path.dirname(f), { recursive: true })
    if (app === 'claude') {
      const cfg = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8') || '{}') : {}
      cfg.mcpServers ??= {}
      if (args[1] === 'add') {
        if (cfg.mcpServers[name]) return false
        cfg.mcpServers[name] = { type: 'stdio', command, args: cargs, env: {} }
      } else if (args[1] === 'remove') {
        if (!cfg.mcpServers[name]) return false
        delete cfg.mcpServers[name]
      }
      fs.writeFileSync(f, JSON.stringify(cfg, null, 2))
      return true
    }
    const text = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''
    const head = `[mcp_servers.${name}]`
    const has = text.split('\n').some((l) => l.trim() === head)
    if (args[1] === 'add') {
      if (has) return false
      fs.writeFileSync(f, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${head}\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(cargs)}\n`)
      return true
    }
    if (!has) return false
    const lines = text.split('\n'), at = lines.findIndex((l) => l.trim() === head)
    let end = at + 1
    while (end < lines.length && !lines[end]!.trim().startsWith('[')) end++
    fs.writeFileSync(f, [...lines.slice(0, at), ...lines.slice(end)].join('\n'))
    return true
  }
}
