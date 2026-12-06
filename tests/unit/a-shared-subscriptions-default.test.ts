// New teams start with an API key; subscription sharing is an opt-in (docs/decisions/20261206-api-key-first-default.md).
// A fresh database has no saved `credentials.sharedSubscriptions` and so follows PRODUCT's default (off); migration 140
// saves "on" for a team that already existed (people, nothing saved: absent meant on before), and never touches a
// saved choice.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { WORK } from '../lib/env'
import { MIGRATIONS_DIR, migrate, openDb, readMigrations } from '../../server/src/db'
import { SHARED_SUBSCRIPTIONS_KEY, sharedSubscriptionsAllowed } from '../../server/src/credentials/policy'
import { PRODUCT } from '../../shared/src/product'

const saved = (db: ReturnType<typeof openDb>) => (db.query('SELECT value FROM settings WHERE key = ?').get(SHARED_SUBSCRIPTIONS_KEY) as { value: string } | null)?.value ?? null

/** a database as a build before migration 140 left it (every other migration applied), `seed` run on it, then the update */
function updated(name: string, seed: (db: ReturnType<typeof openDb>) => void) {
  const dir = path.join(WORK, `shared-subscriptions-${name}`), part = path.join(dir, 'before')
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(part, { recursive: true })
  for (const m of readMigrations().filter((m) => m.version !== 140)) fs.copyFileSync(path.join(MIGRATIONS_DIR, m.name), path.join(part, m.name))
  const db = openDb(path.join(dir, 'app.db'), { migrationsDir: part })
  seed(db)
  migrate(db, { backupDir: path.join(dir, 'backups') })
  return db
}

describe('the shared-subscription default', () => {
  test('the product default is off', () => {
    expect(PRODUCT.sharedSubscriptionsDefault).toBe(false)
  })

  test('a fresh database saves nothing and shares no subscription', () => {
    const dir = path.join(WORK, 'shared-subscriptions-fresh')
    fs.rmSync(dir, { recursive: true, force: true })
    const db = openDb(path.join(dir, 'app.db'))
    try {
      expect(saved(db)).toBeNull()
      expect(sharedSubscriptionsAllowed(db)).toBe(false)
      // the owner made at setup comes after the migrations: still off
      db.query("INSERT INTO users (id, username, name, role) VALUES ('olga','olga','Olga','owner')").run()
      expect(sharedSubscriptionsAllowed(db)).toBe(false)
    } finally { db.close() }
  })
})

describe('migration 140', () => {
  test('a team that already exists and saved nothing keeps sharing on', () => {
    const db = updated('existing', (d) => d.query("INSERT INTO users (id, username, name, role) VALUES ('olga','olga','Olga','owner')").run())
    try {
      expect(saved(db)).toBe('true')
      expect(sharedSubscriptionsAllowed(db)).toBe(true)
    } finally { db.close() }
  })

  test('a saved off stays off, a saved on stays on', () => {
    for (const value of ['false', 'true']) {
      const db = updated(`saved-${value}`, (d) => {
        d.query("INSERT INTO users (id, username, name, role) VALUES ('olga','olga','Olga','owner')").run()
        d.query('INSERT INTO settings (key, value) VALUES (?, ?)').run(SHARED_SUBSCRIPTIONS_KEY, value)
      })
      try {
        expect(saved(db)).toBe(value)
        expect(sharedSubscriptionsAllowed(db)).toBe(value === 'true')
      } finally { db.close() }
    }
  })

  test('a database nobody set up yet gets the new default', () => {
    const db = updated('empty', () => {})
    try {
      expect(saved(db)).toBeNull()
      expect(sharedSubscriptionsAllowed(db)).toBe(false)
    } finally { db.close() }
  })
})
