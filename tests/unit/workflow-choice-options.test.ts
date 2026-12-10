// A workflow_dispatch `choice` input's options must stay strings the way GitHub reads the file. GitHub reads workflow
// YAML with YAML 1.1 rules, where a bare yes/no/on/off/y/n/true/false is a boolean: release.yml's
// `options: [tag, yes, no]` became tag/true/false, so a manual run with `windows: no` was refused (422 "not in the list
// of allowed values") and `false` reached windows-cadence.ts, which takes only tag, yes or no (v0.37.0, 2026-12-04).
// Bun.YAML (YAML 1.2) reads those words as strings, so it cannot see the problem: this test reads each option's raw
// token in the file and refuses a bare YAML 1.1 boolean word (quote it: 'yes').
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'

const DIR = path.resolve(import.meta.dir, '..', '..', '.github', 'workflows')
const files = fs.readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f))
/** YAML 1.1 booleans (https://yaml.org/type/bool.html) */
const BOOL_11 = /^(y|Y|yes|Yes|YES|n|N|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF)$/

/** every raw option token of the file: `options: [a, b]` and block lists under `options:` */
function rawOptions(text: string): string[] {
  const out: string[] = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)options:\s*(.*)$/.exec(lines[i]!)
    if (!m) continue
    const rest = m[2]!.replace(/\s+#.*$/, '').trim()
    if (rest.startsWith('[')) out.push(...rest.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim()).filter(Boolean))
    else for (let j = i + 1; j < lines.length; j++) {
      const b = /^\s*-\s*(.*?)\s*(#.*)?$/.exec(lines[j]!)
      if (!b || lines[j]!.search(/\S/) <= m[1]!.length) break
      out.push(b[1]!)
    }
  }
  return out
}

describe('workflow_dispatch choice options are not YAML 1.1 booleans (as GitHub reads them)', () => {
  test('the workflows have options to check', () => {
    expect(files.flatMap((f) => rawOptions(fs.readFileSync(path.join(DIR, f), 'utf8'))).length).toBeGreaterThan(0)
  })
  for (const f of files) {
    test(f, () => {
      for (const o of rawOptions(fs.readFileSync(path.join(DIR, f), 'utf8'))) expect(BOOL_11.test(o), `${f}: option ${o} is a boolean on GitHub (quote it)`).toBe(false)
    })
  }
  test('the check sees a bare yes and no, and takes quoted ones', () => {
    expect(rawOptions('        options: [tag, yes, no]').filter((o) => BOOL_11.test(o))).toEqual(['yes', 'no'])
    expect(rawOptions("        options: [tag, 'yes', \"no\"]").filter((o) => BOOL_11.test(o))).toEqual([])
    expect(rawOptions('      options:\n        - tag\n        - off\n      x: 1').filter((o) => BOOL_11.test(o))).toEqual(['off'])
  })
  test("release.yml's windows input reads tag, yes, no", () => {
    const doc = Bun.YAML.parse(fs.readFileSync(path.join(DIR, 'release.yml'), 'utf8')) as { on: { workflow_dispatch: { inputs: Record<string, { options?: unknown[] }> } } }
    expect(doc.on.workflow_dispatch.inputs.windows?.options).toEqual(['tag', 'yes', 'no'])
  })
})
