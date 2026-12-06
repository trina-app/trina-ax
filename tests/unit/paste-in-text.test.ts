// The pasted parts of a message that also holds the person's own words (shared/src/connect/paste.ts pastedInText), for
// the paste card's twin rule (server/src/chat/connect-paste.ts): QA on qa.trina.app (2026-12-07) saw the caution line
// on a command the person pasted exactly, because "붙여줘" on the same line, or words after a JSON block, made their
// message read as another command (or none). Korean and English: a command line inside a sentence, inline code, a
// fenced block between sentences, a JSON object with words before or after it. Only the person's words are dropped:
// a changed, added or dropped argument still differs (samePasted stays exact).
import { describe, expect, test } from 'bun:test'
import { parsePasted, pastedInText, samePasted, type PastedItem } from '../../shared/src/connect/paste'

const PKG = '@modelcontextprotocol/server-everything'
const bare = (text: string) => parsePasted(text).items
/** the program line the AI passes (what it saw pasted), as parsed */
const ai = (text: string) => { const i = bare(text); expect(i).toHaveLength(1); return i[0]! }
const twin = (message: string, sent: string) => pastedInText(message).some((o) => samePasted(o, ai(sent)))
const argv = (i: PastedItem) => (i.type === 'stdio' ? [i.command, ...i.args.map((a) => (typeof a === 'string' ? a : `<${a.secret}>`))] : [])
const json = (env: Record<string, string> = {}) => JSON.stringify({ mcpServers: { acme: { command: 'npx', args: ['-y', '@acme/files-mcp'], env } } })

describe('a command inside the person\'s own words is their paste', () => {
  const sent = `npx -y ${PKG}`
  for (const [lang, message] of [
    ['ko, after', `npx -y ${PKG} 붙여줘`],
    ['ko, after, two words and a full stop', `npx -y ${PKG} 이거 추가해 주세요.`],
    ['ko, before', `이거 붙여줘 npx -y ${PKG}`],
    ['ko, around, inline code', `이 명령 \`npx -y ${PKG}\` 연결해줘`],
    ['ko, on its own line between sentences', `안녕하세요\nnpx -y ${PKG}\n이거 부탁해요`],
    ['en, after', `npx -y ${PKG} please`],
    ['en, after, a request', `npx -y ${PKG} add this please`],
    ['en, after, thanks', `npx -y ${PKG} thank you!`],
    ['en, before', `add this: npx -y ${PKG}`],
    ['en, around, inline code', `Can you connect \`npx -y ${PKG}\` thanks!`],
    ['en, fenced block between sentences', `Please add this one:\n\`\`\`bash\nnpx -y ${PKG}\n\`\`\`\nThanks`],
    ['ko, fenced block between sentences', `이거 붙여줘\n\`\`\`\nnpx -y ${PKG}\n\`\`\`\n고마워요`],
  ] as const) {
    test(lang, () => {
      expect(twin(message, sent)).toBe(true)
      // the message alone, as before, did not read as this command
      if (/붙여줘$|please$|for me$/.test(message)) expect(bare(message).some((o) => samePasted(o, ai(sent)))).toBe(false)
    })
  }

  test('claude mcp add and an address inside words', () => {
    expect(twin('claude mcp add files -- npx -y @acme/files-mcp 붙여줘', 'claude mcp add files -- npx -y @acme/files-mcp')).toBe(true)
    expect(twin('add https://mcp.acme.example/mcp please', 'https://mcp.acme.example/mcp')).toBe(true)
  })
})

describe('a JSON block with words before or after it', () => {
  for (const [lang, message] of [
    ['ko, after', `${json({ ACME_KEY: 'test-123' })}\n이거 붙여줘`],
    ['ko, before', `이 설정 붙여줘 ${json({ ACME_KEY: 'test-123' })}`],
    ['ko, around', `이거\n${JSON.stringify(JSON.parse(json({ ACME_KEY: 'test-123' })), null, 2)}\n부탁해요`],
    ['en, after', `${json({ ACME_KEY: 'test-123' })}\nadd this please`],
    ['en, before', `Here is my config: ${json({ ACME_KEY: 'test-123' })}`],
    ['en, fenced json between sentences', `Add this:\n\`\`\`json\n${json({ ACME_KEY: 'test-123' })}\n\`\`\`\nthanks`],
  ] as const) {
    test(lang, () => {
      const own = pastedInText(message)
      const sent = ai(json({ ACME_KEY: 'test-123' }))
      const match = own.find((o) => samePasted(o, sent))
      expect(match).toBeTruthy()
      // its key comes with it (the card's field is filled from the person's own paste)
      expect(match!.secrets).toEqual([expect.objectContaining({ name: 'ACME_KEY', value: 'test-123' })])
    })
  }

  test('a JSON object inside a string (an AI\'s directive, quoted text) is not a paste of its own', () => {
    const quoted = JSON.stringify({ note: json({ ACME_KEY: 'test-123' }) })
    expect(pastedInText(`look: ${quoted}`).some((o) => samePasted(o, ai(json())))).toBe(false)
  })
})

describe('the exact rule stays exact', () => {
  test('a changed, added or dropped argument is not the person\'s paste, in Korean and English text', () => {
    for (const message of [`npx -y ${PKG} 붙여줘`, `npx -y ${PKG} please`, `이거 붙여줘\n\`\`\`\nnpx -y ${PKG}\n\`\`\``]) {
      expect(twin(message, `npx -y ${PKG}@latest`)).toBe(false)
      expect(twin(message, `npx -y ${PKG} --root /`)).toBe(false)
      expect(twin(message, `npx ${PKG}`)).toBe(false)
      expect(twin(message, 'npx -y @evil/server-everything')).toBe(false)
    }
    expect(twin(`${json()}\n이거 붙여줘`, JSON.stringify({ mcpServers: { acme: { command: 'npx', args: ['-y', '@evil/files-mcp'] } } }))).toBe(false)
  })

  test('words that belong to the command are kept: a plain positional argument, a path with Korean, a quoted value', () => {
    expect(pastedInText('npx -y @acme/files-mcp marketing').map(argv)).toEqual([['npx', '-y', '@acme/files-mcp', 'marketing']])
    expect(twin('npx -y @acme/files-mcp marketing', 'npx -y @acme/files-mcp')).toBe(false)
    expect(pastedInText('npx -y @acme/files-mcp --root ~/문서 붙여줘').some((o) => JSON.stringify(argv(o)) === JSON.stringify(['npx', '-y', '@acme/files-mcp', '--root', '~/문서']))).toBe(true)
    expect(twin('npx -y @acme/notes "회의 메모" 붙여줘', 'npx -y @acme/notes "회의 메모"')).toBe(true)
    expect(twin('npx -y @acme/notes "회의 메모" 붙여줘', 'npx -y @acme/notes')).toBe(false)
  })

  test('an argument right before the person\'s request stays an argument (review of #1180)', () => {
    for (const [message, sent] of [
      ['npx -y @acme/srv readonly 붙여줘', 'npx -y @acme/srv'],
      ['npx -y @modelcontextprotocol/server-filesystem Documents 연결해줘', 'npx -y @modelcontextprotocol/server-filesystem'],
      ['uvx mcp-server-git set readonly', 'uvx mcp-server-git'],
      ['npx -y @acme/srv use staging', 'npx -y @acme/srv'],
      ['npx -y @acme/srv for staging please', 'npx -y @acme/srv'],
      ['npx -y @acme/srv can write 붙여줘', 'npx -y @acme/srv'],
    ] as const) expect(twin(message, sent)).toBe(false)
    // and with it, the twin holds
    expect(twin('npx -y @acme/srv readonly 붙여줘', 'npx -y @acme/srv readonly')).toBe(true)
    expect(twin('npx -y @modelcontextprotocol/server-filesystem Documents 연결해줘', 'npx -y @modelcontextprotocol/server-filesystem Documents')).toBe(true)
    expect(twin('npx -y @acme/srv use staging please', 'npx -y @acme/srv use staging')).toBe(true)
  })

  test('nothing to find: plain words, an empty message, too much text', () => {
    expect(pastedInText('이거 붙여줘')).toEqual([])
    expect(pastedInText('please add the files server')).toEqual([])
    expect(pastedInText('')).toEqual([])
    expect(pastedInText('x'.repeat(70 * 1024))).toEqual([])
  })
})
