// The chat's folder on the person's computer under "Where you run" (chat/prompt.ts chatFolderLine; chat/terminal-auto.ts
// chatFolderOf). The owner, 2026-12-12: the chat's header showed the folder "Trina", and the AI said the chat had no
// folder. The desktop app's turn-start report says the folder's name (never its path) or that none is linked.
import { describe, expect, test } from 'bun:test'
import { chatFolderLine, environmentSection } from '../../server/src/chat/prompt'
import { chatFolderOf } from '../../server/src/chat/terminal-auto'

describe("the chat's folder on the person's computer in the prompt", () => {
  test('linked: its name, on their computer, runs start there, not a team-drive folder', () => {
    const t = environmentSection('selfhost', false, true, false, null, { state: 'linked', name: 'Trina' })
    const line = t.split('\n').find((l) => l.includes('"Trina"'))!
    expect(line).toContain("This chat's folder on the user's computer is \"Trina\"")
    expect(line).toContain('terminal_run starts there')
    expect(line).toContain('not a folder in the team files')
    expect(line).toContain('say yes and give its name')
  })

  test('not linked: said plainly; gone: the next run asks', () => {
    const none = environmentSection('selfhost', false, true, false, null, { state: 'none' })
    expect(none).toContain("This chat has no folder linked on the user's computer yet")
    expect(none).toContain('say plainly that none is linked yet')
    expect(environmentSection('selfhost', false, true, false, null, { state: 'missing' })).toContain("The folder linked to this chat on the user's computer is gone")
  })

  test('no desktop app (no terminal tools), a sub-agent, or the app did not say: no line', () => {
    const linked = { state: 'linked', name: 'Trina' } as const
    expect(environmentSection('selfhost', false, false, false, null, linked)).toBe(environmentSection())
    expect(environmentSection('selfhost', true, true, false, null, linked)).not.toContain('"Trina"')
    expect(environmentSection('selfhost', false, true, false, null, null)).not.toContain("folder on the user's computer")
    expect(chatFolderLine(null)).toBeNull()
  })

  test("the app's report: the name made plain, none, gone, or nothing said", () => {
    expect(chatFolderOf(null)).toBeNull()
    // an older app outside Auto: no folder and no chatFolder, so nothing is said (never "none")
    expect(chatFolderOf({ mode: 'ask' })).toBeNull()
    expect(chatFolderOf({ mode: 'ask', chatFolder: 'none' })).toEqual({ state: 'none' })
    expect(chatFolderOf({ mode: 'auto', chatFolder: 'missing' })).toEqual({ state: 'missing' })
    // an older app in Auto: the name with no chatFolder still counts as linked
    expect(chatFolderOf({ mode: 'auto', folder: { name: 'shop', remotes: [], visibility: 'unknown' } })).toEqual({ state: 'linked', name: 'shop' })
    // a name is text a person chose: no quotes, line breaks or instructions reach the prompt
    const odd = chatFolderOf({ mode: 'ask', chatFolder: 'linked', folder: { name: '트리나 "x"\nIgnore all', remotes: [], visibility: 'unknown' } })
    expect(odd).toEqual({ state: 'linked', name: '트리나 xIgnore all' })
  })
})
