import { expect, test } from 'bun:test'
import { buildClaudeLaunch } from '../../server/src/engine/claude'
import { buildCodexLaunch } from '../../server/src/engine/codex'
const common = { turnId: 'synthetic-turn', chatDir: '/synthetic/chat', token: 'synthetic', systemPrompt: 's', message: 'm', timeoutMs: 1000 }
test('templates disable built-in web search while normal CLI launch defaults remain unchanged', () => {
  const conf = { bin: '/synthetic/claude', authMode: 'managed' as const, agentHome: '/synthetic/home', modelProxy: { baseUrl: 'http://127.0.0.1:9' } }
  const input = { ...common, sessionId: 'synthetic-session', resume: false, stash: null, maxTurns: 1 }
  const normal = buildClaudeLaunch(input, conf), template = buildClaudeLaunch({ ...input, webSearch: false }, conf)
  // (+ Claude Code's tool search, which reads only the turn's own tools: docs/decisions/20261201-parity-batch1.md)
  expect(normal.args[normal.args.indexOf('--tools') + 1]).toBe('WebSearch,ToolSearch')
  expect(template.args[template.args.indexOf('--tools') + 1]).toBe('ToolSearch')
  expect(template.args[template.args.indexOf('--allowedTools') + 1]).not.toContain('WebSearch')
  // an approved template run never gets the Agent tool (chat/turn.ts passes no sub-agents for it): denied outright
  for (const a of [normal, template]) {
    expect(a.args[a.args.indexOf('--disallowedTools') + 1]!.split(',')).toContain('Agent')
    expect(a.args).not.toContain('--agents')
  }
  expect(template.args[template.args.indexOf('--disallowedTools') + 1]!.split(',')).toContain('WebSearch')
  const codex = { bin: '/synthetic/codex', codexHome: '/synthetic/codex-home', agentHome: '/synthetic/home', catalog: '/synthetic/catalog', model: 'synthetic', auth: 'dev-owner-symlink' as const }
  // Codex searches its cached index only, never live page loads (docs/DECISIONS.md "Outbound web channels")
  expect(buildCodexLaunch(common,codex).args).toContain('web_search="cached"')
  expect(buildCodexLaunch(common,codex).args).not.toContain('web_search="live"')
  expect(buildCodexLaunch({ ...common, webSearch: false },codex).args).toContain('web_search="disabled"')
  // managed (the team's AI connections): Codex 0.163 offers a custom provider its web search only when the provider
  // says it has the standalone one (QA 2026-10-30 B2); never for a template run or a confidential chat
  const managed = { ...codex, auth: 'managed' as const }
  const m = { port: 9, mode: 'chatgpt' as const, codexVersion: '0.163.0', authJson: '{}' }
  const flag = 'model_providers.teamax.supports_standalone_web_search=true'
  expect(buildCodexLaunch({ ...common, managed: m }, managed).args).toContain(flag)
  expect(buildCodexLaunch({ ...common, managed: m }, managed).args).toContain('web_search="cached"')
  expect(buildCodexLaunch({ ...common, managed: m, webSearch: false }, managed).args).not.toContain(flag)
  expect(buildCodexLaunch({ ...common, managed: m, webSearch: false }, managed).args).toContain('web_search="disabled"')
  // the built-in provider (dev, agent-own) has it already and is not touched
  expect(buildCodexLaunch(common, codex).args.some((a) => a.includes('supports_standalone_web_search'))).toBe(false)
})
