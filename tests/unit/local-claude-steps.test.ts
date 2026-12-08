// Local Claude Code's steps and cards (docs/decisions/20261208-dev-mode-local-claude.md, plan step 4): Claude Code's own
// tools (Read, Edit, Write, Bash, Grep, Glob, LS, WebFetch) read as our verbs with the path or the command, in the
// language on screen; the approval card's longer look (askDetail: a diff, a new file's first lines, a command of several
// lines, another tool's input); TodoWrite becomes the answer's checklist (cliTodos).
import { describe, expect, test } from 'bun:test'
import { localizeStep, stepLabel } from '@mycel/shared'
import { askDetail } from '../../server/src/chat/dev-agent'
import { cliTodos } from '../../server/src/chat/turn'

const none = new Set<string>()

describe("Claude Code's own tools as step lines", () => {
  test('our verbs, the path or the command', () => {
    expect(stepLabel('Read', { file_path: '/Users/x/shop/src/a.ts' }, 'en', none)).toBe('Read · /Users/x/shop/src/a.ts')
    expect(stepLabel('Read', { file_path: '/Users/x/shop/src/a.ts' }, 'ko', none)).toBe('파일 읽기 · /Users/x/shop/src/a.ts')
    expect(stepLabel('Edit', { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' }, 'en', none)).toBe('Edit · /p/a.ts')
    expect(stepLabel('MultiEdit', { file_path: '/p/a.ts', edits: [] }, 'en', none)).toBe('Edit · /p/a.ts')
    expect(stepLabel('Write', { file_path: '/p/a.ts', content: 'x' }, 'en', none)).toBe('Save · /p/a.ts')
    expect(stepLabel('Bash', { command: 'bun test tests/a.test.ts\necho done', description: 'Run tests' }, 'en', none)).toBe('Run · bun test tests/a.test.ts')
    expect(stepLabel('Bash', { command: 'ls' }, 'ko', none)).toBe('명령 실행 · ls')
    expect(stepLabel('Grep', { pattern: 'TODO', path: 'src' }, 'en', none)).toBe('Search "TODO" · src')
    expect(stepLabel('Glob', { pattern: '**/*.ts' }, 'en', none)).toBe('Find files · **/*.ts')
    expect(stepLabel('LS', { path: '/p' }, 'en', none)).toBe('List · /p')
    expect(stepLabel('WebFetch', { url: 'https://example.com/a' }, 'en', none)).toBe('Fetch page · https://example.com/a')
  })
  test("a long path keeps its end (the file's name)", () => {
    const long = `/Users/x/${'deep/'.repeat(30)}checkout.ts`
    const l = stepLabel('Read', { file_path: long }, 'en', none)
    expect(l.startsWith('Read · …')).toBe(true)
    expect(l.endsWith('/checkout.ts')).toBe(true)
  })
  test('a line written in one language reads in the language on screen', () => {
    expect(localizeStep({ kind: 'tool', tool: 'Read', label: '파일 읽기 · /p/a.ts' }, 'en').label).toBe('Read · /p/a.ts')
    expect(localizeStep({ kind: 'tool', tool: 'Bash', label: 'Run · ls -la' }, 'ko').label).toBe('명령 실행 · ls -la')
    expect(localizeStep({ kind: 'tool', tool: 'Edit', label: 'Edit · /p/a.ts' }, 'ja').label).toBe('編集 · /p/a.ts')
  })
})

describe("the card's longer look (askDetail)", () => {
  test('an edit: the lines out and in', () => {
    expect(askDetail('Edit', { file_path: '/p/a.ts', old_string: 'const a = 1\nconst b = 2', new_string: 'const a = 3' })).toBe('- const a = 1\n- const b = 2\n+ const a = 3')
    const multi = askDetail('MultiEdit', { file_path: '/p/a.ts', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd' }] })
    expect(multi).toBe('- a\n+ b\n@@\n- c\n+ d')
  })
  test("a new file's first lines; a long one cut", () => {
    expect(askDetail('Write', { file_path: '/p/a.md', content: '# A\ntext' })).toBe('# A\ntext')
    const many = askDetail('Write', { file_path: '/p/a.md', content: Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n') })
    expect(many.split('\n').length).toBe(31)
    expect(many.endsWith('…')).toBe(true)
  })
  test('a command: only one of several lines needs more than its one line; another tool: its input as JSON', () => {
    expect(askDetail('Bash', { command: 'bun test' })).toBe('')
    expect(askDetail('Bash', { command: 'cd web &&\nbun test' })).toBe('cd web &&\nbun test')
    expect(askDetail('WebFetch', { url: 'https://example.com', prompt: 'read it' })).toBe('{\n  "url": "https://example.com",\n  "prompt": "read it"\n}')
    expect(askDetail('Other', {})).toBe('')
    expect(askDetail('Write', { content: 'x'.repeat(10_000) }).length).toBeLessThanOrEqual(4000)
  })
})

describe('TodoWrite as the checklist (cliTodos)', () => {
  test("the items' words and states; other keys left out", () => {
    expect(cliTodos({ todos: [{ content: 'Read the tests', status: 'completed', activeForm: 'Reading the tests', id: '1' }, { content: 'Fix it', status: 'in_progress' }] }))
      .toEqual([{ content: 'Read the tests', status: 'completed', activeForm: 'Reading the tests' }, { content: 'Fix it', status: 'in_progress' }])
  })
  test('not such a list: null (the call stays a step)', () => {
    expect(cliTodos({ todos: [] })).toBeNull()
    expect(cliTodos({ todos: [{ content: 'x', status: 'later' }] })).toBeNull()
    expect(cliTodos(null)).toBeNull()
    expect(cliTodos({ todos: 'x' })).toBeNull()
  })
})
