// Every macOS runner label a workflow asks for must be one GitHub still offers. GitHub retires macOS images
// ("The configuration 'macos-14-arm64-us-default' is not supported"): a job on a retired label is cancelled with no
// runner and no step, so the release it belongs to stops (release.yml on 2026-11-06, chrome-v0.12.4 on 2026-12-04).
// When GitHub retires another image, take it off this list and move the workflows; when one is added, add it here.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'

const DIR = path.resolve(import.meta.dir, '..', '..', '.github', 'workflows')
const files = fs.readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f))
/** GitHub-hosted macOS labels that exist (https://github.com/actions/runner-images) */
const ALLOWED = new Set(['macos-15', 'macos-15-intel', 'macos-15-large', 'macos-15-xlarge', 'macos-26', 'macos-26-intel', 'macos-26-xlarge', 'macos-latest'])

/** the macos-… labels of a workflow file, comments left out */
function macLabels(text: string): string[] {
  const out: string[] = []
  for (const line of text.split('\n')) {
    if (/^\s*#/.test(line)) continue
    const code = line.replace(/\s#\s.*$/, '')
    for (const m of code.matchAll(/\bmacos-[a-z0-9][a-z0-9.-]*[a-z0-9]/g)) out.push(m[0])
  }
  return out
}

describe('workflows ask only for macOS runner labels GitHub still offers', () => {
  test('the workflows have macOS labels to check', () => {
    expect(files.flatMap((f) => macLabels(fs.readFileSync(path.join(DIR, f), 'utf8'))).length).toBeGreaterThan(0)
  })
  test('a retired label is caught', () => {
    expect(macLabels('    runs-on: macos-14\n    # runs-on: macos-13\n').filter((l) => !ALLOWED.has(l))).toEqual(['macos-14'])
  })
  for (const f of files) {
    test(f, () => {
      for (const l of macLabels(fs.readFileSync(path.join(DIR, f), 'utf8'))) expect(ALLOWED.has(l), `${f}: ${l} is not a macOS runner GitHub offers (see the list in this test)`).toBe(true)
    })
  }
})
