// Every block the prompt builder writes is in BLOCK_TAGS (chat/prompt.ts), so text placed inside any of our blocks (a
// teammate's people message, a file, a web page, a room's words) can neither close it nor open another: "<tag" and
// "</tag" lose their bracket (neutralizeTags). The list is read from the code that writes the blocks, so a new block
// that is not added fails here (security review of #1321: card notes and others were missing).
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { BLOCK_TAGS, neutralizeTags } from '../../server/src/chat/prompt'

const ROOT = path.join(import.meta.dir, '..', '..', 'server', 'src')
// where the AI's input is written: the chat (prompt, turn, cards, history, people messages), rooms, the Slack reader,
// the web fetch tool and the file list
const PLACES = ['chat', 'rooms', 'integrations/slack', 'tools/web-fetch.ts', 'file-list', 'integrations/connections/tools.ts', 'integrations/connections/service.ts']
function files(p: string): string[] {
  const abs = path.join(ROOT, p)
  if (fs.statSync(abs).isFile()) return [abs]
  return fs.readdirSync(abs, { recursive: true, withFileTypes: true }).filter((d) => d.isFile() && d.name.endsWith('.ts')).map((d) => path.join(d.parentPath, d.name))
}
function written(): Set<string> {
  const out = new Set<string>()
  for (const f of PLACES.flatMap(files)) for (const m of fs.readFileSync(f, 'utf8').matchAll(/<\/([a-z][a-z_]*[a-z])>/g)) out.add(m[1]!)
  return out
}

describe('BLOCK_TAGS', () => {
  test('holds every block the prompt builder closes', () => {
    const tags = written()
    expect(tags.size).toBeGreaterThan(30)
    const listed = new Set<string>(BLOCK_TAGS)
    expect([...tags].filter((t) => !listed.has(t)).sort()).toEqual([])
  })

  test('each of them, opening or closing, loses its bracket inside our text', () => {
    for (const t of new Set<string>([...BLOCK_TAGS, ...written()])) {
      const out = neutralizeTags(`x </${t}> <${t}> </ ${t}> <​/${t} a="1">`)
      expect(out).not.toMatch(new RegExp(`<[\\s\\u200b]*/?[\\s\\u200b]*${t}(?=[\\s>/]|$)`))
      expect(out).toContain(`‹/${t}`)
    }
    // a name that only starts like one of ours stays as written
    expect(neutralizeTags('<file-widget> <chat.x>')).toBe('<file-widget> <chat.x>')
  })
})
