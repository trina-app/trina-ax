import type { z } from 'zod'

/**
 * Other names an AI app sends for an argument, per tool: the file tools keep Claude Code's `file_path` while the
 * connector's own tools say `path`, and rooms lists a room as "room_id". A model that guesses the other one is taken
 * at its word (the advertised schema keeps one name). Only when the real name is not sent too: both is a mistake the
 * schema answers.
 */
const ALIASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  read: { path: 'file_path' }, write: { path: 'file_path' }, edit: { path: 'file_path' },
  create_download_link: { file_path: 'path' }, create_upload_link: { file_path: 'path' }, upload_file: { file_path: 'path' },
  rooms: { room_id: 'room' }, room_read: { room_id: 'room' }, room_file: { room_id: 'room' }, room_send: { room_id: 'room' },
}

/** `args` with a tool's other argument names (ALIASES) renamed to the ones its schema takes; anything else as sent. */
export function withAliases(tool: string, args: unknown): unknown {
  // own keys only: "constructor" or "__proto__" as a tool or field name is never an alias
  const names = Object.hasOwn(ALIASES, tool) ? ALIASES[tool]! : null
  if (!names || !args || typeof args !== 'object' || Array.isArray(args)) return args
  const a = args as Record<string, unknown>
  const to = (k: string) => (Object.hasOwn(names, k) && !Object.hasOwn(a, names[k]!) ? names[k]! : null)
  if (!Object.keys(a).some((k) => to(k))) return args
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(a)) out[to(k) ?? k] = v
  return out
}

/** What is wrong with the input, by field: the field a value is missing for, a field the tool does not take, or the
 * schema's own complaint. Never the values sent (they may hold anything). At most 8. */
export function inputProblems(e: z.ZodError): string {
  return e.issues.slice(0, 8).map((i) => {
    const at = i.path.map(String).join('.')
    if (i.code === 'unrecognized_keys') return `${i.keys.map((k) => `"${k}"`).join(', ')} ${i.keys.length > 1 ? 'are not fields' : 'is not a field'} of this tool${at ? ` (in ${at})` : ''}`
    if (i.code === 'invalid_type' && /received undefined$/.test(i.message)) return `${at || '(input)'} is required`
    return `${at || '(input)'}: ${i.message}`
  }).join('; ')
}

/** The answer to an input the schema refused: what is wrong by field, then `hint` (what the tool takes). */
export const invalidInput = (e: z.ZodError, hint?: string) => `Invalid tool input: ${inputProblems(e)}.${hint ? ` ${hint}` : ''}`

/** "It takes a, b (required) and c, d": the fields of an object schema, for the hint of an invalid input. */
export function takes(schema: z.ZodType): string {
  const shape = (schema as unknown as { shape?: Record<string, z.ZodType> }).shape
  if (!shape) return ''
  const names = Object.keys(shape), required = names.filter((k) => !shape[k]!.safeParse(undefined).success), optional = names.filter((k) => !required.includes(k))
  const list = (xs: string[]) => xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] ?? ''
  if (!names.length) return 'It takes no fields: send {}.'
  return `It takes ${required.length ? `${list(required)}${optional.length ? ', and optionally ' + list(optional) : ''}` : 'optionally ' + list(optional)}.`
}
