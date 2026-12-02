// The connector's input words (server/src/connectors/remote-mcp/input.ts): the other tools' names for an argument are
// taken, a refused input says which field is wrong and what the tool takes.
import { expect, test } from 'bun:test'
import { z } from 'zod'
import { invalidInput, takes, withAliases } from '../../server/src/connectors/remote-mcp/input'

test('aliases: path ↔ file_path, room_id → room; only when the real name is not sent', () => {
  expect(withAliases('read', { path: 'a', offset: 2 })).toEqual({ file_path: 'a', offset: 2 })
  expect(withAliases('create_download_link', { file_path: 'a' })).toEqual({ path: 'a' })
  expect(withAliases('upload_file', { file_path: 'a', content_base64: 'eA==' })).toEqual({ path: 'a', content_base64: 'eA==' })
  for (const t of ['rooms', 'room_read', 'room_file', 'room_send']) expect(withAliases(t, { room_id: 'r' })).toEqual({ room: 'r' })
  expect(withAliases('read', { path: 'a', file_path: 'b' })).toEqual({ path: 'a', file_path: 'b' })
  expect(withAliases('list', { file_path: 'a' })).toEqual({ file_path: 'a' })
  expect(withAliases('read', null)).toBeNull()
  expect(withAliases('read', ['x'])).toEqual(['x'])
  expect(withAliases('read', { path: 'a', constructor: 1, toString: 2 })).toEqual({ file_path: 'a', constructor: 1, toString: 2 })
  expect(withAliases('constructor', { path: 'a' })).toEqual({ path: 'a' })
})

test('the answer names the field, never the value', () => {
  const s = z.strictObject({ room: z.string().min(1), text: z.string(), thread: z.string().optional() })
  const r = s.safeParse({ text: 'secret words', other: 1 })
  expect(r.success).toBe(false)
  const msg = invalidInput(r.error!, takes(s))
  expect(msg).toContain('room is required')
  expect(msg).toContain('"other" is not a field of this tool')
  expect(msg).toContain('It takes room and text, and optionally thread.')
  expect(msg).not.toContain('secret words')
  expect(takes(z.strictObject({}))).toBe('It takes no fields: send {}.')
})
