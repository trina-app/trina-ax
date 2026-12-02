// Only the installed Mac app registers itself again for trina-ax:// links at start (desktop/src/common/link-handler.ts,
// main.ts `lsregister -f`): a test or development copy with its own data folder, a mounted installer or a build folder
// never does (audit 2026-12-02: a scratch copy took the links of the whole Mac).
import { expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { inApplications, macRegistersBundle } from '../../desktop/src/common/link-handler'

const home = '/Users/kim'
const app = (bundle: string, env: Record<string, string | undefined> = {}, packaged = true) => macRegistersBundle({ packaged, env, bundle, home })

test('the installed app in /Applications or ~/Applications registers', () => {
  expect(app('/Applications/Trina AX.app')).toBe(true)
  expect(app('/Users/kim/Applications/Trina AX.app')).toBe(true)
})

test('a copy with its own data folder, a mounted installer, a build folder or a development run does not', () => {
  expect(app('/Applications/Trina AX.app', { MYCEL_DESKTOP_USER_DATA: '/tmp/scratch/ud' })).toBe(false)
  expect(app('/private/tmp/scratch/dmg/Trina AX.app')).toBe(false)
  expect(app('/Volumes/Trina AX 0.33.1/Trina AX.app')).toBe(false)
  expect(app('/Users/kim/work/trina-ax/desktop/dist/mac-arm64/Trina AX.app')).toBe(false)
  expect(app('/Applications/Trina AX.app', {}, false)).toBe(false)
})

test('a path that only looks like the Applications folder is not it', () => {
  expect(inApplications('/ApplicationsEvil/Trina AX.app', home)).toBe(false)
  expect(inApplications('/Applications/../tmp/Trina AX.app', home)).toBe(false)
  expect(inApplications('/Applications/Trina AX', home)).toBe(false)
})

test('main.ts asks link-handler.ts before lsregister', () => {
  const main = fs.readFileSync(path.resolve(import.meta.dir, '../../desktop/src/main/main.ts'), 'utf8')
  expect(main).toMatch(/if \(macRegistersBundle\(\{ packaged: app\.isPackaged, env: process\.env, bundle, home: homedir\(\) \}\)\) execFile\(LSREGISTER, \['-f', bundle\]/)
  expect(main.match(/execFile\(LSREGISTER/g)).toHaveLength(1)
})
