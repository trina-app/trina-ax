// The office-network check's lookup can be replaced only in tests (server/src/realtime/private-net.ts
// setHostLookupForTests): it throws outside `bun test`, and no server module calls it.
import { describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { isPrivateHost, setHostLookupForTests } from '../../server/src/realtime/private-net'

const ROOT = join(import.meta.dir, '../..')

describe('setHostLookupForTests', () => {
  test('nothing under server/src names it except its own module', () => {
    const hits = execFileSync('git', ['grep', '-l', 'setHostLookupForTests', '--', 'server/src', 'shared/src', 'desktop/src', 'web/src'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n').filter(Boolean)
    expect(hits).toEqual(['server/src/realtime/private-net.ts'])
  })

  test('refuses outside the test runner', () => {
    const was = process.env.NODE_ENV
    try {
      process.env.NODE_ENV = 'production'
      expect(() => setHostLookupForTests(async () => ['93.184.215.14'])).toThrow(/tests only/)
    } finally { process.env.NODE_ENV = was }
  })

  test('a name the lookup cannot answer asks (the rule itself is unchanged under a test lookup)', async () => {
    setHostLookupForTests(async () => { throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' }) })
    // put back what the test harness sets (tests/lib/b-harness.ts), for the files after this one in the same process
    try { expect(await isPrivateHost('wiki.acme.com')).toBe(true) } finally { setHostLookupForTests(async () => ['93.184.215.14']) }
  })
})
