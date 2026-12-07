// The AI's command internet: all sites (dev-env Full internet) follows the team's "allow all sites" policy when it is
// read (docs/decisions/20261207-devenv-net-one-card.md). Migration 480 gives existing rows the team's current policy
// epoch, so nobody who had it on loses it by the update; the read-time check and the policy-off path are below.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { WORK } from '../lib/env'
import { MIGRATIONS_DIR, migrate, openDb, readMigrations } from '../../server/src/db'
import { FULL_DEFAULT_SETTING, devEnvFullPolicyOff, fullInternet, setFullInternet } from '../../server/src/devenv/sites'
import { WEB_ALL_EPOCH_SETTING, teamPolicyOff } from '../../server/src/tools/web-allow-all'
import { setSetting, updateTeamSettings } from '../../server/src/admin/settings'
import { parseDenyRecord } from '../../server/src/devenv/srt/config'

type Db = ReturnType<typeof openDb>
const addUser = (db: Db, id: string) => db.query("INSERT INTO users (id, username, name, role) VALUES (?, ?, ?, 'member')").run(id, id, id)

/** a database as the build before migration `skip` (480 by default) left it (every other migration applied), `seed`
 * run on it, then the update */
function updated(name: string, seed: (db: Db) => void, skip = 480) {
  const dir = path.join(WORK, `dev-env-full-epoch-${name}`), part = path.join(dir, 'before')
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(part, { recursive: true })
  for (const m of readMigrations().filter((m) => m.version !== skip)) fs.copyFileSync(path.join(MIGRATIONS_DIR, m.name), path.join(part, m.name))
  const db = openDb(path.join(dir, 'app.db'), { migrationsDir: part })
  seed(db)
  migrate(db, { backupDir: path.join(dir, 'backups') })
  return db
}
/** a fresh database; `existing`: as a team from before the new-team default (its default saved off, as 481 does) */
const fresh = (name: string, existing = true) => {
  const dir = path.join(WORK, `dev-env-full-epoch-${name}`)
  fs.rmSync(dir, { recursive: true, force: true })
  const db = openDb(path.join(dir, 'app.db'))
  if (existing) setSetting(db, FULL_DEFAULT_SETTING, false)
  return db
}

describe('migration 480', () => {
  test('a team with epoch 2 that had Full on keeps it after the migration', () => {
    const db = updated('epoch2', (d) => {
      addUser(d, 'alice'); addUser(d, 'bob')
      d.query('INSERT INTO settings (key, value) VALUES (?, ?)').run(WEB_ALL_EPOCH_SETTING, '2')
      d.query('INSERT INTO dev_env_user_net (user_id, full_internet, full_warning) VALUES (?, 1, 1), (?, 0, 0)').run('alice', 'bob')
    })
    try {
      expect(db.query('SELECT user_id, epoch FROM dev_env_user_net ORDER BY user_id').all()).toEqual([{ user_id: 'alice', epoch: 2 }, { user_id: 'bob', epoch: 2 }])
      expect(fullInternet(db, 'alice')).toBe(true)
      expect(fullInternet(db, 'bob')).toBe(false)
    } finally { db.close() }
  })
  test('a team whose policy is off now: Full on a row goes off (audited) and the policy turned on later gives no Full', () => {
    for (const key of ['webAllowAll', 'browserAllowAll']) {
      const db = updated(`policy-off-${key}`, (d) => {
        addUser(d, 'alice')
        d.query('INSERT INTO settings (key, value) VALUES (?, ?), (?, ?)').run(WEB_ALL_EPOCH_SETTING, '1', key, 'false')
        d.query('INSERT INTO dev_env_user_net (user_id, full_internet, full_warning) VALUES (?, 1, 1)').run('alice')
      })
      try {
        expect(fullInternet(db, 'alice')).toBe(false)
        expect((db.query("SELECT target FROM audit_log WHERE action = 'dev_env.full_off'").all() as { target: string }[]).map((r) => r.target)).toEqual(['alice'])
        updateTeamSettings(db, { [key]: true })
        expect(fullInternet(db, 'alice')).toBe(false)
      } finally { db.close() }
    }
  })
  test('a team that never turned the policy off: epoch 0, Full kept', () => {
    const db = updated('epoch0', (d) => {
      addUser(d, 'alice')
      d.query('INSERT INTO dev_env_user_net (user_id, full_internet, full_warning) VALUES (?, 1, 1)').run('alice')
    })
    try { expect(fullInternet(db, 'alice')).toBe(true) } finally { db.close() }
  })
})

describe('the team policy is checked when Full is read', () => {
  test('policy off with no epoch change (a direct settings write): Full does not count; back on: it counts again', () => {
    const db = fresh('read-time')
    try {
      addUser(db, 'alice')
      expect(setFullInternet(db, 'alice', true)).toBe(true)
      updateTeamSettings(db, { webAllowAll: false })
      expect(fullInternet(db, 'alice')).toBe(false)
      // turning it on while the team says no: refused
      expect(setFullInternet(db, 'alice', true)).toBe(false)
      updateTeamSettings(db, { webAllowAll: true })
      expect(fullInternet(db, 'alice')).toBe(true)
      // a row of an older epoch never counts
      setSetting(db, WEB_ALL_EPOCH_SETTING, 5)
      expect(fullInternet(db, 'alice')).toBe(false)
      expect(setFullInternet(db, 'alice', true)).toBe(true)
    } finally { db.close() }
  })
  test('the admin turns the policy off: every Full goes off, audited once, and an old row never counts again', () => {
    const db = fresh('policy-off')
    try {
      addUser(db, 'alice'); addUser(db, 'bob')
      setFullInternet(db, 'alice', true)
      const off = db.transaction(() => { const d = devEnvFullPolicyOff(db, 'carol'); teamPolicyOff(db, 'carol'); return d })()
      expect(off).toEqual(['alice'])
      expect(fullInternet(db, 'alice')).toBe(false)
      expect((db.query("SELECT target FROM audit_log WHERE action = 'dev_env.full_off'").all() as { target: string }[]).map((r) => r.target)).toEqual(['alice'])
      // the policy allowed again: the old row (an older epoch, turned off) stays off until she turns it on herself
      expect(fullInternet(db, 'alice')).toBe(false)
      expect(setFullInternet(db, 'alice', true)).toBe(true)
    } finally { db.close() }
  })
})

describe('the deny record (srt-full.mjs)', () => {
  test('hosts, each once, junk dropped; a killed run has no count line', () => {
    expect(parseDenyRecord('reddit.com\nhn.algolia.com\nreddit.com\n#count 3\n')).toEqual({ hosts: ['reddit.com', 'hn.algolia.com'], total: 3 })
    expect(parseDenyRecord('a.example.org\nb.example.org\n')).toEqual({ hosts: ['a.example.org', 'b.example.org'], total: 2 })
    expect(parseDenyRecord('bad host\n<script>\nok.example.org\n#count 900\n')).toEqual({ hosts: ['ok.example.org'], total: 900 })
    const many = Array.from({ length: 250 }, (_, i) => `h${i}.example.org`).join('\n')
    expect(parseDenyRecord(many).hosts).toHaveLength(200)
  })
})

// New teams start with "AI command internet: all sites" on (docs/decisions/20261207-devenv-full-default-new-teams.md)
describe('the new-team default', () => {
  const saved = (db: Db) => (db.query('SELECT value FROM settings WHERE key = ?').get(FULL_DEFAULT_SETTING) as { value: string } | null)?.value ?? null
  test('a new team (a fresh database): a person who never chose has it on; her own off wins', () => {
    const db = fresh('new-team', false)
    try {
      expect(saved(db)).toBeNull()
      addUser(db, 'alice'); addUser(db, 'bob')
      expect(fullInternet(db, 'alice')).toBe(true)
      expect(setFullInternet(db, 'bob', false)).toBe(false)
      expect(fullInternet(db, 'bob')).toBe(false)
      expect(fullInternet(db, 'alice')).toBe(true)
    } finally { db.close() }
  })
  test('migration 481: an existing team keeps it off for everyone who never chose; a saved on stays on', () => {
    const db = updated('existing-team-481', (d) => {
      addUser(d, 'alice'); addUser(d, 'bob')
      d.query('INSERT INTO dev_env_user_net (user_id, full_internet, full_warning, epoch) VALUES (?, 1, 1, 0)').run('bob')
    }, 481)
    try {
      expect(saved(db)).toBe('false')
      expect(fullInternet(db, 'alice')).toBe(false)
      expect(fullInternet(db, 'bob')).toBe(true)
      // someone who joins later is off too: the team existed before the update
      addUser(db, 'carol')
      expect(fullInternet(db, 'carol')).toBe(false)
    } finally { db.close() }
  })
  test('migration 481 on a team with nobody yet (made after the update, set up later): it is new', () => {
    const db = updated('empty-team-481', () => {}, 481)
    try {
      expect(saved(db)).toBeNull()
      addUser(db, 'olga')
      expect(fullInternet(db, 'olga')).toBe(true)
    } finally { db.close() }
  })
  test('the policy decides: off at read time; turned off by the admin, the default stays off when it comes back', () => {
    const db = fresh('new-team-policy', false)
    try {
      addUser(db, 'alice')
      updateTeamSettings(db, { webAllowAll: false })
      expect(fullInternet(db, 'alice')).toBe(false)
      updateTeamSettings(db, { webAllowAll: true })
      expect(fullInternet(db, 'alice')).toBe(true)
      db.transaction(() => { devEnvFullPolicyOff(db, 'carol'); teamPolicyOff(db, 'carol') })()
      expect(saved(db)).toBe('false')
      expect(fullInternet(db, 'alice')).toBe(false)
      expect(db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'dev_env.full_off' AND target IS NULL").get()).toEqual({ n: 1 })
    } finally { db.close() }
  })
})
