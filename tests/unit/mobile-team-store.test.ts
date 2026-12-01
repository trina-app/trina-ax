// The phone app never forgets its team on a read that failed (docs/AGENTS/plan/20261201-1140-mobile-keeps-team.md).
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseTeamAddress } from '../../mobile/src/address'
import { moveKeychain, readTeam, teamFileText, writeTeam } from '../../mobile/src/team-store'
import { wasReinstalled } from '../../mobile/src/install'

const A = 'https://acme.example.com', B = 'https://other.example.com'
const valid = (raw: string) => parseTeamAddress(raw)?.origin ?? null // mobile/src/team.ts
const locked = () => Promise.reject(new Error('errSecInteractionNotAllowed'))
function store(initial: string | null, opts: { readFails?: boolean; writeFails?: boolean } = {}) {
  let value = initial, writes = 0
  return {
    slot: {
      get: () => opts.readFails ? locked() : Promise.resolve(value),
      set: async (v: string | null) => { if (opts.writeFails) throw new Error('write'); writes++; value = v },
    },
    value: () => value, writes: () => writes,
  }
}
const stores = (k: ReturnType<typeof store>, f: ReturnType<typeof store>) => ({ secure: k.slot, file: f.slot, valid })

test('a read that failed is never "no team"; "none" only when both copies answered empty', async () => {
  expect(await readTeam(stores(store(null), store(null)))).toEqual({ kind: 'none' })
  // iPhone started in the background while locked: the keychain throws, no file yet (a build before this one)
  expect(await readTeam(stores(store(A, { readFails: true }), store(null)))).toEqual({ kind: 'unreadable' })
  expect(await readTeam(stores(store(null, { readFails: true }), store(null, { readFails: true })))).toEqual({ kind: 'unreadable' })
  expect(await readTeam(stores(store(null), store(null, { readFails: true })))).toEqual({ kind: 'unreadable' })
  // the file answers while the keychain cannot
  expect(await readTeam(stores(store(A, { readFails: true }), store(teamFileText(A))))).toEqual({ kind: 'team', origin: A })
})

test('a copy found in one place is written back to the other; the keychain wins when they differ', async () => {
  // an update from a build without the file: the file is written
  const k1 = store(A), f1 = store(null)
  expect(await readTeam(stores(k1, f1))).toEqual({ kind: 'team', origin: A })
  expect(f1.value()).toBe(teamFileText(A))
  // the Keystore lost its item (Android BadPadding deletes it): the file brings it back
  const k2 = store(null), f2 = store(teamFileText(A))
  expect(await readTeam(stores(k2, f2))).toEqual({ kind: 'team', origin: A })
  expect(k2.value()).toBe(A)
  // stopped between the two writes of a switch: the keychain (written first) is the new team
  const k3 = store(B), f3 = store(teamFileText(A))
  expect(await readTeam(stores(k3, f3))).toEqual({ kind: 'team', origin: B })
  expect(f3.value()).toBe(teamFileText(B))
  // nothing written back to a store that could not be read
  const k4 = store(A, { readFails: true }), f4 = store(teamFileText(A))
  await readTeam(stores(k4, f4))
  expect(k4.writes()).toBe(0)
})

test('a half-written or foreign file is ignored, never trusted', async () => {
  for (const raw of ['{"origin":"https://acme.exa', 'not json', '{"origin":"http://acme.example.com"}', '{"origin":42}']) {
    expect(await readTeam(stores(store(null), store(raw)))).toEqual({ kind: 'none' })
    expect(await readTeam(stores(store(null, { readFails: true }), store(raw)))).toEqual({ kind: 'unreadable' })
  }
})

test('the team file holds the team address only: no token, no cookie, no other field', async () => {
  expect(JSON.parse(teamFileText(A))).toEqual({ origin: A })
  const k = store(null), f = store(null)
  await writeTeam({ secure: k.slot, file: f.slot }, A)
  expect(Object.keys(JSON.parse(f.value()!))).toEqual(['origin'])
  // the native writer passes only teamFileText(origin) through the store (mobile/src/team.ts)
  const team = readFileSync(path.join(import.meta.dir, '../../mobile/src/team-store.ts'), 'utf8')
  expect([...(team.match(/s\.file\.set\(([^)]*)\)/g) ?? [])].sort()).toEqual(['s.file.set(null)', 's.file.set(null)', 's.file.set(teamFileText(fromKey)', 's.file.set(teamFileText(origin)'].sort())
})

test('saving: the keychain first (its failure is the failure); a file that could not be written is removed', async () => {
  const k = store(A, { writeFails: true }), f = store(teamFileText(A))
  await expect(writeTeam({ secure: k.slot, file: f.slot }, B)).rejects.toThrow()
  expect(f.value()).toBe(teamFileText(A))
  let fileValue: string | null = teamFileText(A)
  const k2 = store(A)
  const f2 = { get: async () => fileValue, set: async (v: string | null) => { if (v !== null) throw new Error('disk full'); fileValue = v } }
  await writeTeam({ secure: k2.slot, file: f2 }, B)
  expect(k2.value()).toBe(B)
  expect(fileValue).toBeNull() // never names the older team
  expect(await readTeam({ secure: k2.slot, file: f2, valid })).toEqual({ kind: 'team', origin: B })
})

test('the keychain move never loses a value: a failure halfway stops without the done mark and runs again', async () => {
  const items = new Map<string, string>([['a', '1'], ['b', '2'], ['c', '3']])
  const moved = new Set<string>()
  let failOn: string | null = 'b'
  let done = null as string | null
  const io = {
    keys: ['a', 'b', 'c', 'missing'],
    get: async (key: string) => items.get(key) ?? null,
    // an in-place update: the item keeps its value when the update fails
    move: async (key: string, value: string) => { if (key === failOn) throw new Error('errSecInteractionNotAllowed'); items.set(key, value); moved.add(key) },
    done: { get: async () => done, set: async (v: string | null) => { done = v } },
  }
  expect(await moveKeychain(io)).toBe(false)
  expect(done).toBeNull()
  expect([...items]).toEqual([['a', '1'], ['b', '2'], ['c', '3']])
  failOn = null
  expect(await moveKeychain(io)).toBe(true)
  expect(done).toBe('1')
  expect([...moved].sort()).toEqual(['a', 'b', 'c'])
  expect([...items]).toEqual([['a', '1'], ['b', '2'], ['c', '3']])
  // done: nothing is read or written again
  failOn = 'a'
  expect(await moveKeychain(io)).toBe(true)
  // a locked keychain at the first read: false, nothing written
  const none = { ...io, get: () => locked(), done: { get: () => locked(), set: async () => { throw new Error('no') } } }
  expect(await moveKeychain(none)).toBe(false)
})

test('the move only updates items in place (expo-secure-store set: add, else update with the new accessibility)', () => {
  const secure = readFileSync(path.join(import.meta.dir, '../../mobile/src/secure.ts'), 'utf8')
  expect(secure).toContain('keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK }')
  const move = secure.slice(secure.indexOf('export function moveSecureItems'))
  expect(move).not.toContain('deleteItemAsync')
})

test('every keychain item the app writes goes through secureSlot (readable after the first unlock), and the move covers it', () => {
  const dir = path.join(import.meta.dir, '../../mobile')
  const files = ['App.tsx', ...['team.ts', 'push.ts', 'files.ts', 'install.ts', 'device.ts', 'leave.ts', 'labels.ts', 'share-in-io.ts', 'photo-io.ts', 'badge.ts'].map(f => `src/${f}`)]
  for (const f of files) {
    const src = readFileSync(path.join(dir, f), 'utf8')
    for (const call of src.match(/SecureStore\.(setItemAsync|getItemAsync|deleteItemAsync)\([^)]*\)/g) ?? []) {
      // the one exception: the notification labels in the keychain group shared with the extension (src/push.ts)
      expect(call).toContain('LABEL_ITEM')
    }
  }
  const secure = readFileSync(path.join(dir, 'src/secure.ts'), 'utf8')
  const listed = [...secure.slice(secure.indexOf('SECURE_KEYS = ['), secure.indexOf('] as const')).matchAll(/'(team-ax\.[a-z-]+)'/g)].map(m => m[1])
  for (const f of files) for (const m of readFileSync(path.join(dir, f), 'utf8').matchAll(/secureSlot\('([^']+)'\)/g)) expect(listed).toContain(m[1])
})

test('only a leave the person chose forgets the team: no other code clears it', () => {
  const app = readFileSync(path.join(import.meta.dir, '../../mobile/App.tsx'), 'utf8')
  expect(app).not.toContain('saveTeamUrl(null)')
  expect(app.match(/setTeam\(([^)]*)\)/g)).toEqual(["setTeam(t => t === undefined ? 'unreadable' : t)", "setTeam(t => origin === null ? null : t && t !== 'unreadable' && t.origin === origin ? t : { origin, entryPath: '/' })", 'setTeam(address)'])
  // null (the Join screen) only from launch(origin), which only a sure read calls
  // the launch decides from a sure read only; an unreadable store keeps the spinner or Try again; the Join box there
  // only when the person asked for it ("Use a different team")
  expect(app).toContain("team === undefined || team === 'unreadable' ? choosing")
  expect(app).toContain("await launch(saved.kind === 'team' ? saved.origin : null)")
})

test('a reinstall check whose keychain cannot be read writes nothing and says no', async () => {
  let exists = false, wrote = 0
  const deps = {
    keychain: { get: () => locked(), set: async () => { wrote++ } },
    tries: { get: async () => null, set: async () => { wrote++ } },
    marker: { exists: () => exists, create: () => { exists = true; wrote++ }, remove: () => { exists = false } },
    newId: () => 'id',
  }
  expect(await wasReinstalled(deps, { ios: true, hasTeam: true })).toBe(false)
  expect(wrote).toBe(0)
  expect(exists).toBe(false)
})

test('"Use a different team" on the Try again screen opens the Join box and deletes nothing until another team is connected', () => {
  const app = readFileSync(path.join(import.meta.dir, '../../mobile/App.tsx'), 'utf8')
  // the link only opens the box; its Back reads the saved team again
  expect(app).toContain('onOther={() => setChoosing(true)}')
  expect(app).toContain("<Setup current={null} onDone={connect} onBack={() => { setChoosing(false); readAgain.current() }} />")
  // the box saves through connect only, which saves the new team (replacing the old one) and then decides the launch
  const connect = app.slice(app.indexOf('function connect('), app.indexOf('// Android: the status bar icons'))
  expect(connect.indexOf('await saveTeamUrl(address.origin)')).toBeLessThan(connect.indexOf('decideWith.current(address.origin)'))
  // no delete of the stored team anywhere in the app or the storage glue but the explicit leave path
  expect(app).not.toContain('saveTeamUrl(null)')
  expect(app).not.toContain('writeTeam(')
  // a read that ends after the person connected another team does not override it
  expect(app).toContain('if (stopped || decided) return')
})

test('the Try again screen texts exist in all six languages', async () => {
  const { stringsFor } = await import('../../mobile/src/strings')
  const seen = new Set<string>()
  for (const lang of ['en', 'ko', 'zh', 'id', 'ja', 'es']) {
    const t = stringsFor(lang)
    for (const k of ['savedTeamTitle', 'savedTeamHint', 'savedTeamOther', 'savedTeamBack'] as const) expect(t[k].trim().length).toBeGreaterThan(0)
    seen.add(t.savedTeamOther)
  }
  expect(seen.size).toBe(6)
  expect(stringsFor('en').savedTeamOther).toBe('Use a different team')
})
