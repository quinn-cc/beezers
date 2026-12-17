import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { compileMod, MAX_MOD_BYTES, MAX_MOD_INDEX_BYTES, type ModRecord } from '../src/shared/mods.js'
import type { ModStatus } from '../src/shared/marketplace.js'
import { bankLimit, MAX_MOUNTED_BYTES } from '../src/server/mod-budget.js'
import { Marketplace, MAX_RETAINED_BYTES } from '../src/server/community/marketplace.js'
import { Accounts } from '../src/server/community/identity.js'
import { id, Store } from '../src/server/community/db.js'
import { catalog } from './fixture.js'

const day = 86400000
const now = day * 100
const writer = { id: id(), name: 'Writer', session: id() }
const reviewer = { id: id(), name: 'Reader', session: id() }

function record(slug: string, version = '1.0.0') {
  return compileMod({
    api: 1,
    id: slug,
    name: 'Balloon',
    version,
    author: writer.name,
    description: 'A faster tank',
    tuning: { speed: 19 },
  })
}
function fixture(t: TestContext) {
  const db = new Store(':memory:')
  t.after(() => db.close())
  for (const user of [writer, reviewer]) {
    db.run(
      'INSERT INTO accounts VALUES(?,?,?,?,?,?,?)',
      user.id,
      user.name,
      user.name.toLowerCase(),
      user.name + '@beezers.test',
      'salt',
      'hash',
      now,
    )
    db.run("INSERT INTO sessions VALUES(?,?,?,'web')", user.session, user.id, now + day)
  }
  const accounts = new Accounts(db, undefined, () => now, undefined, reviewer.id)
  const bank = new Map<string, ModRecord>()
  const open = () => new Marketplace(accounts, catalog, bank)
  function insert(mod: ModRecord, status: ModStatus, age = 0, author = writer.id) {
    const { info } = mod
    const key = { id: id(), sha256: info.sha256 }
    db.run(
      `INSERT INTO mod_submissions(id,author,slug,name,version,sha256,bytes,payload,status,created,updated)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      key.id,
      author,
      info.id,
      info.name,
      info.version,
      info.sha256,
      info.bytes,
      mod.payload,
      status,
      now - age,
      now - age,
    )
    return key
  }
  function body(key: { id: string }) {
    return db.one<{ payload: string | null }>('SELECT payload FROM mod_submissions WHERE id=?', key.id)!
      .payload
  }
  return { open, bank, insert, body, db }
}

// Only accounting uses the canonical byte counts. Stand in for filled slots
// without allocating hundreds of MiB of unrelated artwork in the test runner.
function filled(bytes: number) {
  const entries: ModRecord[] = []
  while (bytes > 0) {
    const mod = record('slot-' + entries.length)
    mod.info.bytes = Math.min(bytes, MAX_MOD_BYTES)
    bytes -= mod.info.bytes
    entries.push(mod)
  }
  return entries
}

test('the bank budget counts exact UTF-8 index bytes and canonical bytes from every source', () => {
  const index = record('letters')
  const bank = new Map([[index.info.sha256, index]])
  index.info.description = '界'
  const space = MAX_MOD_INDEX_BYTES - Buffer.byteLength(JSON.stringify([index.info]))
  index.info.description += 'x'.repeat(space)
  assert.equal(bankLimit(bank), undefined)
  index.info.description += 'x'
  assert.match(bankLimit(bank)!, /index/)
  bank.clear()
  for (const mod of filled(MAX_MOUNTED_BYTES)) bank.set(mod.info.sha256, mod)
  assert.equal(bankLimit(bank), undefined)
  const extra = record('extra')
  bank.set(extra.info.sha256, extra)
  assert.match(bankLimit(bank)!, /mounted package/)
})

test('inactive public releases expose a reason and revocation leaves the operator copy intact', (t) => {
  const { bank, insert, open } = fixture(t)
  const operator = record('crosswind')
  const release = insert(operator, 'approved')
  bank.set(operator.info.sha256, operator)
  const market = open()
  const published = market.read(reviewer, new URLSearchParams({ view: 'published' }), 0)
  assert.ok('items' in published)
  assert.match(published.items[0].inactive!, /built-in/)
  const mine = market.read(writer, new URLSearchParams({ submission: release.id }), 0)
  assert.ok('mine' in mine && mine.mine)
  assert.equal(mine.inactive, published.items[0].inactive)
  market.change(reviewer, { op: 'revoke', ...release, note: 'Now provided by the operator.' })
  assert.equal(bank.get(release.sha256), operator)
})

test('restore and approval share the mount budget and atomic replacement releases its old slot', (t) => {
  const { bank, insert, open, db } = fixture(t)
  const first = record('first')
  const prior = insert(first, 'approved', day)
  const next = insert(record('first', '1.0.1'), 'pending')
  const dormant = insert(record('later'), 'approved')
  const extra = insert(record('extra'), 'pending')
  for (const mod of filled(MAX_MOUNTED_BYTES - first.info.bytes)) bank.set(mod.info.sha256, mod)
  const market = open()
  assert.ok(bank.has(prior.sha256))
  assert.ok(!bank.has(dormant.sha256))
  const list = market.read(reviewer, new URLSearchParams({ view: 'published' }), 0)
  assert.ok('items' in list)
  assert.equal(list.items.find((s) => s.id === prior.id)?.inactive, undefined)
  assert.match(list.items.find((s) => s.id === dormant.id)!.inactive!, /mounted package/)
  assert.throws(() => market.change(reviewer, { op: 'approve', ...extra }), /mounted package/)
  assert.ok(db.one("SELECT 1 FROM mod_submissions WHERE id=? AND status='pending'", extra.id))
  market.change(reviewer, { op: 'approve', ...next })
  assert.ok(bank.has(next.sha256) && !bank.has(prior.sha256))
})

test('startup drops expired history, then admission frees the oldest body and preserves every decision', async (t) => {
  const { open, insert, body, db } = fixture(t)
  const stale = insert(record('stale'), 'rejected', 30 * day)
  const old = insert(record('oldie'), 'revoked', 8 * day)
  const newer = insert(record('newer'), 'withdrawn', 4 * day)
  const fresh = record('fresh')
  const free = Buffer.byteLength(body(old)!) + Buffer.byteLength(body(newer)!)
  const occupied = filled(MAX_RETAINED_BYTES - free)
  const pending = occupied.map((m) => insert(m, 'pending', 40 * day, reviewer.id))
  const market = open()
  assert.equal(body(stale), null)
  assert.ok(body(old) && body(newer))
  const accepted = await market.submit(writer, async () => Buffer.from(fresh.payload), false)
  assert.equal(body(accepted), fresh.payload)
  assert.equal(body(old), null)
  assert.ok(body(newer))
  assert.ok(pending.every((key) => body(key)))
  assert.ok(db.one("SELECT 1 FROM mod_submissions WHERE id=? AND status='revoked'", old.id))
  assert.ok(db.one("SELECT 1 FROM mod_audit WHERE target=? AND action='submit'", accepted.id))
})

test('a legacy store with too much live data opens, retains it and rejects uploads before reading', async (t) => {
  const { open, insert, body } = fixture(t)
  const pending = filled(MAX_RETAINED_BYTES).map((m) => insert(m, 'pending', 42 * day, reviewer.id))
  const live = insert(record('live'), 'approved', 42 * day)
  const obsolete = insert(record('history'), 'superseded', day)
  const market = open()
  assert.ok(pending.every((key) => body(key)) && body(live))
  assert.equal(body(obsolete), null)
  await assert.rejects(
    market.submit(writer, async () => assert.fail('read before admission'), false),
    { status: 429, message: /store is full/ },
  )
})

test('concurrent valid submissions compete for the last bytes inside the commit transaction', async (t) => {
  const { open, insert, db } = fixture(t)
  const submissions = [record('sunny'), record('windy')]
  for (const mod of filled(MAX_RETAINED_BYTES - submissions[0].info.bytes))
    insert(mod, 'pending', 2 * day, reviewer.id)
  const market = open()
  const results = await Promise.allSettled(
    submissions.map((mod) => market.submit(writer, async () => Buffer.from(mod.payload), false)),
  )
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  const denied = results.find((result) => result.status === 'rejected')
  assert.equal(denied?.reason.status, 429)
  assert.equal(
    db.one<{ n: number }>('SELECT sum(bytes) AS n FROM mod_submissions WHERE payload IS NOT NULL')!.n,
    MAX_RETAINED_BYTES,
  )
  assert.equal(db.one<{ n: number }>("SELECT count(*) AS n FROM mod_audit WHERE action='submit'")!.n, 1)
})

test('two in-flight body readers use both slots and errors free their reservations', async (t) => {
  const { open, db } = fixture(t)
  const market = open()
  const rejects: Array<(error: Error) => void> = []
  const hold = () => market.submit(writer, () => new Promise((_, reject) => rejects.push(reject)), false)
  const first = assert.rejects(hold(), /cancelled/)
  const second = assert.rejects(hold(), /cancelled/)
  await assert.rejects(
    market.submit(writer, async () => assert.fail('accepted a third reader'), false),
    { status: 429, message: /slots/ },
  )
  assert.equal(rejects.length, 2)
  for (const reject of rejects) reject(Error('cancelled'))
  await Promise.all([first, second])
  await assert.rejects(
    market.submit(
      writer,
      async () => {
        db.run('DELETE FROM sessions WHERE user=?', writer.id)
        return Buffer.from(record('cancelled').payload)
      },
      false,
    ),
    { status: 401 },
  )
  assert.equal(db.one('SELECT 1 FROM mod_submissions'), undefined)
})
