// The synced folder's lines under "Where you run" on every main-AI turn (chat/prompt.ts folderSyncLines; reviews of
// batch 2026-12-05): what the team folder is, conflicts to combine first, GitHub mode, and the desktop app for heavy work
// from the web on a computer.
import { describe, expect, test } from 'bun:test'
import { environmentSection, folderSyncLines } from '../../server/src/chat/prompt'

const base = { place: null, github: false, waiting: 0, offerApp: false } as const

describe('the synced folder in the prompt', () => {
  test('nothing synced: no line', () => {
    expect(folderSyncLines(null)).toEqual([])
    expect(environmentSection('selfhost', false, false, false, null)).toBe(environmentSection())
  })

  test('a project folder or a chat folder: edits reach the synced computers at their next sync, without the terminal tools', () => {
    expect(environmentSection('selfhost', false, false, false, { ...base, place: 'project' })).toContain("This project's team folder is the project itself")
    expect(environmentSection('selfhost', false, false, false, { ...base, place: 'chat' })).toContain("This chat's folder in the team files is kept in step")
  })

  test('conflicts waiting: named on every turn, with chat:sync/ first and what happens to a change without the read', () => {
    const one = folderSyncLines({ ...base, place: 'project', waiting: 1 }).join('\n')
    expect(one).toContain('1 file of the synced folder waits to be combined')
    expect(one).toContain('list chat:sync/')
    expect(one).toContain('BEFORE you edit that file')
    expect(one).toContain('conflict copy')
    expect(folderSyncLines({ ...base, waiting: 3 }).join('\n')).toContain('3 files of the synced folder wait to be combined')
  })

  test('GitHub mode: the team folder is not the code', () => {
    const t = environmentSection('selfhost', false, false, false, { ...base, github: true })
    expect(t).toContain('GitHub repository')
    expect(t).toContain('Do not treat the team folder as the project')
  })

  test('the web on a computer: the desktop app for heavy work, in plain words (never "terminal"); not where the terminal tools are', () => {
    const f = { ...base, place: 'project' as const, offerApp: true }
    const line = folderSyncLines(f).find((l) => l.includes('heavy work'))!
    expect(line).toContain('desktop app')
    expect(line).not.toMatch(/terminal/i)
    expect(environmentSection('selfhost', false, false, false, f)).toContain(line)
    expect(environmentSection('selfhost', false, true, false, f)).not.toContain(line)
  })

  test('a sub-agent gets none of them', () => {
    expect(environmentSection('selfhost', true, false, false, { place: 'project', github: true, waiting: 2, offerApp: true })).toBe(environmentSection('selfhost', true))
  })
})
