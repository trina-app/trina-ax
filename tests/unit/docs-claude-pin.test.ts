// The install guides name the pinned Claude Code (versions.json "claude-code") in their install commands: a pin that
// moves without them sent people to an engine the lockdown tests no longer ran with (review of #901: the office guide
// still said 2.1.305). Plans and decisions are history and keep the version they were written for.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.join(import.meta.dir, '..', '..')
const PIN: string = JSON.parse(fs.readFileSync(path.join(ROOT, 'versions.json'), 'utf8'))['claude-code']
const GUIDES = ['docs/INSTALL.md', 'docs/OFFICE.md', 'docs/OFFICE.en.md', 'docs/install/guide.html', 'docs/office/guide.html', 'scripts/office/README.txt']

describe('install guides name the pinned Claude Code', () => {
  test('every `install.sh | bash -s <version>` and `claude install <version>` is the pin', () => {
    const found: string[] = []
    for (const f of GUIDES) {
      const text = fs.readFileSync(path.join(ROOT, f), 'utf8')
      for (const m of text.matchAll(/install\.sh \| bash -s (\d+\.\d+\.\d+)|claude install (\d+\.\d+\.\d+)/g)) found.push(`${f}: ${m[1] ?? m[2]}`)
    }
    expect(found.length).toBeGreaterThan(0)
    expect(found.filter((x) => !x.endsWith(`: ${PIN}`))).toEqual([])
  })
})
