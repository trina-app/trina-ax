// The names people read for an AI model id (Settings › Usage, Admin › Usage, the composer's picker when the engine
// lists a dated id): "claude-opus-5-5-20261101" is "Claude Opus", "claude-haiku-4-5" "Claude Haiku". Codex and other
// ids keep their own name (the Codex catalog already gives display names). The admin CSV keeps the real id.

const CLAUDE_FAMILY: Record<string, string> = { opus: 'Claude Opus', sonnet: 'Claude Sonnet', haiku: 'Claude Haiku', fable: 'Claude Fable' }

/** "Claude Opus" for opus / claude-opus-* / anthropic/claude-opus-* / us.anthropic.claude-opus-*; GPT ids in their
 * usual spelling ("gpt-5.5-codex" → "GPT-5.5 Codex"); anything else as it is. */
export function modelDisplayName(id: string): string {
  const raw = id.trim()
  if (!raw) return raw
  const base = raw.toLowerCase().replace(/\[1m\]$/, '').split('/').pop()!.replace(/^(?:[a-z]{2}\.)?anthropic\./, '')
  if (CLAUDE_FAMILY[base]) return CLAUDE_FAMILY[base]
  const m = /^claude-(?:(\d+(?:[-.]\d+)?)-)?(opus|sonnet|haiku|fable)\b/.exec(base)
  if (m) return CLAUDE_FAMILY[m[2]!]!
  const g = /^gpt-(\d+(?:\.\d+)?)(?:-(.+))?$/.exec(base)
  if (g) return `GPT-${g[1]}${g[2] ? ' ' + g[2].split('-').map((w) => w ? w[0]!.toUpperCase() + w.slice(1) : w).join(' ') : ''}`
  return raw
}

/**
 * The same with the version the id names, where one id per row matters (Admin › Usage by model and its filter keep the
 * real ids apart): "claude-opus-4-5-20251101" → "Claude Opus 4.5", "claude-3-5-sonnet-20241022" → "Claude Sonnet 3.5".
 * An alias ("opus") or an id without a version keeps the plain name.
 */
export function modelVersionName(id: string): string {
  const name = modelDisplayName(id)
  const base = id.trim().toLowerCase().replace(/\[1m\]$/, '').split('/').pop()!.replace(/^(?:[a-z]{2}\.)?anthropic\./, '')
  const after = /^claude-(?:opus|sonnet|haiku|fable)-(\d+)(?:[-.](\d{1,2}))?(?![\d])/.exec(base)
  const before = /^claude-(\d+)(?:[-.](\d{1,2}))?-(?:opus|sonnet|haiku|fable)\b/.exec(base)
  const v = after ?? before
  return v ? `${name} ${v[1]}${v[2] !== undefined ? '.' + v[2] : ''}` : name
}

/** The family of a Claude model id (for the plain hint under it), or null for any other model. */
export function claudeFamily(id: string): 'opus' | 'sonnet' | 'haiku' | null {
  const base = id.toLowerCase().split('/').pop()!.replace(/^(?:[a-z]{2}\.)?anthropic\./, '')
  const m = /^(?:claude-(?:\d+(?:[-.]\d+)?-)?)?(opus|sonnet|haiku)\b/.exec(base)
  return (m?.[1] as 'opus' | 'sonnet' | 'haiku' | undefined) ?? null
}

/**
 * A Claude id that names no version ("haiku", "claude-haiku"): usage from before the real model was recorded (the
 * model asked for, migration 456). Admin › Usage marks it as an earlier row rather than merge it with "Claude Haiku
 * 5.5": which version answered then is not known.
 */
export function isUnversionedClaude(id: string): boolean {
  const name = modelDisplayName(id)
  return Object.values(CLAUDE_FAMILY).includes(name) && modelVersionName(id) === name
}

/**
 * The Claude models Local Claude Code offers (docs/decisions/20261208-engine-picker-t3-style.md): the current Opus,
 * Sonnet, Fable and Haiku first, then their earlier versions (the picker's "Show more"). Ids the dev proxy forwards to
 * the team's account (`claude-…`); a team on a gateway gets the gateway's own ids instead.
 */
export const LOCAL_CLAUDE_MODELS: readonly { id: string; label: string; older?: true }[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
  { id: 'claude-opus-5', label: 'Claude Opus 5', older: true },
  { id: 'claude-sonnet-5', label: 'Claude Sonnet 5', older: true },
  { id: 'claude-fable-5-1', label: 'Claude Fable 5.1', older: true },
  { id: 'claude-opus-4-8', label: 'Claude Opus 4.8', older: true },
  { id: 'claude-opus-4-7', label: 'Claude Opus 4.7', older: true },
  { id: 'claude-opus-4-6', label: 'Claude Opus 4.6', older: true },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', older: true },
  { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', older: true },
]

/**
 * The effort levels (`--effort`, the API's output_config.effort) a Claude model takes, lowest first, as the stored
 * words (Effort: quick = low, normal = medium, thorough = high): every current model all five; Opus and Sonnet 4.6 no
 * Extra high; Opus 4.5 Low to High; Haiku 4.5 and older none. An id this does not know (a gateway's, an alias) all five:
 * the CLI ignores a level a model does not take.
 */
export function claudeModelEfforts(id: string): ('quick' | 'normal' | 'thorough' | 'xhigh' | 'max')[] {
  const base = id.trim().toLowerCase().replace(/\[1m\]$/, '').split('/').pop()!.replace(/^(?:[a-z]{2}\.)?anthropic\./, '')
  const all: ('quick' | 'normal' | 'thorough' | 'xhigh' | 'max')[] = ['quick', 'normal', 'thorough', 'xhigh', 'max']
  if (/^claude-(?:opus|sonnet)-4-6\b/.test(base)) return ['quick', 'normal', 'thorough', 'max']
  if (/^claude-opus-4-5\b/.test(base)) return ['quick', 'normal', 'thorough']
  if (/^claude-(?:3|haiku-[34]|sonnet-4-5|(?:opus|sonnet)-4(?:-[01])?(?:-\d{8})?$)/.test(base)) return []
  return all
}
