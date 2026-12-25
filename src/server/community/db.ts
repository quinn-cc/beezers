import { mkdirSync, openSync, closeSync, chmodSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { DatabaseSync, SQLInputValue, StatementSync } from 'node:sqlite'
import { randomBytes, createHash } from 'node:crypto'

export class Problem extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}
export const secret = () => randomBytes(32).toString('base64url')
export const id = () => randomBytes(12).toString('hex')
export const digest = (value: string) => createHash('sha256').update(value).digest('hex')

export class Store {
  readonly db: DatabaseSync
  private queries = new Map<string, StatementSync>()
  constructor(path: string) {
    const sqlite = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite') | undefined
    if (!sqlite) throw Error('Accounts require a Node.js build with SQLite support.')
    if (path !== ':memory:') {
      path = resolve(path)
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      closeSync(openSync(path, 'a', 0o600))
      if (process.platform !== 'win32') chmodSync(path, 0o600)
    }
    this.db = new sqlite.DatabaseSync(path)
    this.db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=2500;
    PRAGMA journal_mode=WAL;
    PRAGMA trusted_schema=OFF;
    CREATE TABLE IF NOT EXISTS accounts(
      id TEXT PRIMARY KEY, name TEXT NOT NULL, handle TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE,
      salt TEXT NOT NULL, password TEXT NOT NULL, created INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions(
      hash TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL, client TEXT NOT NULL CHECK(client IN ('web','native'))
    ) STRICT;
    CREATE INDEX IF NOT EXISTS session_owner ON sessions(user);
    CREATE TABLE IF NOT EXISTS challenges(
      hash TEXT PRIMARY KEY, kind TEXT NOT NULL, code TEXT NOT NULL, email TEXT NOT NULL,
      name TEXT NOT NULL, salt TEXT NOT NULL, password TEXT NOT NULL,
      expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS mail_challenges ON challenges(email,kind);
    CREATE TABLE IF NOT EXISTS crews(
      id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts(id), name TEXT NOT NULL COLLATE NOCASE,
      role TEXT NOT NULL CHECK(role IN ('player','admin')), created INTEGER NOT NULL, UNIQUE(owner,name)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS affiliations(
      crew TEXT NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
      user TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      link TEXT NOT NULL CHECK(link IN ('member','operator')), accepted INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 0, restrict_join INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(crew,user,link)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS player_groups ON affiliations(user,accepted);
    CREATE TABLE IF NOT EXISTS topics(
      id TEXT PRIMARY KEY, author TEXT NOT NULL REFERENCES accounts(id),
      title TEXT NOT NULL, locked INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS topic_order ON topics(updated DESC);
    CREATE TABLE IF NOT EXISTS feedback(
      topic TEXT PRIMARY KEY REFERENCES topics(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('bug','feature')), status TEXT NOT NULL DEFAULT 'Open',
      platform TEXT, version TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS posts(
      id TEXT PRIMARY KEY, topic TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
      author TEXT NOT NULL REFERENCES accounts(id), body TEXT NOT NULL, created INTEGER NOT NULL,
      hidden INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX IF NOT EXISTS post_order ON posts(topic,created);
    CREATE TABLE IF NOT EXISTS site_owner(
      slot INTEGER PRIMARY KEY CHECK(slot=1),
      user TEXT NOT NULL UNIQUE REFERENCES accounts(id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS site_admins(
      user TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      added INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS tank_orders(
      id TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      model TEXT NOT NULL, live INTEGER NOT NULL CHECK(live IN (0,1)),
      cents INTEGER NOT NULL CHECK(cents>0), created INTEGER NOT NULL,
      session TEXT UNIQUE, intent TEXT UNIQUE,
      state TEXT NOT NULL CHECK(state IN ('pending','paid','expired','refunded'))
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS active_tank_order ON tank_orders(user,live,model)
      WHERE state IN ('pending','paid');
    CREATE TABLE IF NOT EXISTS mod_reviewers(
      user TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      added INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS mod_submissions(
      id TEXT PRIMARY KEY, author TEXT NOT NULL REFERENCES accounts(id),
      slug TEXT NOT NULL, name TEXT NOT NULL, version TEXT NOT NULL,
      sha256 TEXT NOT NULL UNIQUE, bytes INTEGER NOT NULL, payload TEXT,
      status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','withdrawn','superseded','revoked')),
      reviewer TEXT REFERENCES accounts(id), note TEXT NOT NULL DEFAULT '',
      created INTEGER NOT NULL, updated INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS mod_queue ON mod_submissions(status,created,id);
    CREATE INDEX IF NOT EXISTS mod_authored ON mod_submissions(author,created,id);
    CREATE INDEX IF NOT EXISTS mod_retained ON mod_submissions(updated,id,status,bytes)
      WHERE payload IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS mod_pending ON mod_submissions(slug,author) WHERE status='pending';
    CREATE UNIQUE INDEX IF NOT EXISTS mod_published ON mod_submissions(slug) WHERE status='approved';
    CREATE UNIQUE INDEX IF NOT EXISTS mod_releases ON mod_submissions(slug,version)
      WHERE status IN ('approved','superseded','revoked');
    CREATE TABLE IF NOT EXISTS mod_audit(
      id INTEGER PRIMARY KEY, actor TEXT NOT NULL REFERENCES accounts(id),
      target TEXT NOT NULL, action TEXT NOT NULL, note TEXT NOT NULL, created INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS issue_reports(
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      received INTEGER NOT NULL, resolved INTEGER, report TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS issue_age ON issue_reports(received);
    CREATE TABLE IF NOT EXISTS issue_readers(
      id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, hash TEXT NOT NULL UNIQUE,
      owner TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, created INTEGER NOT NULL,
      expires INTEGER NOT NULL, lastUsed INTEGER
    ) STRICT;
    PRAGMA user_version=5;
  `)
  }
  private stmt(sql: string) {
    let query = this.queries.get(sql)
    if (!query) {
      query = this.db.prepare(sql)
      this.queries.set(sql, query)
    }
    return query
  }
  run(sql: string, ...args: SQLInputValue[]) {
    return this.stmt(sql).run(...args)
  }
  one<T>(sql: string, ...args: SQLInputValue[]) {
    return this.stmt(sql).get(...args) as T | undefined
  }
  all<T>(sql: string, ...args: SQLInputValue[]) {
    return this.stmt(sql).all(...args) as T[]
  }
  atomic<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = work()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  close() {
    this.db.close()
  }
}

// Bound the number of buckets even if clients continually change input.
export class Limits {
  private windows = new Map<string, { until: number; count: number }>()
  constructor(private now: () => number) {}
  take(key: string, count: number, duration: number) {
    const at = this.now()
    let bucket = this.windows.get(key)
    if (!bucket || at >= bucket.until) {
      if (this.windows.size > 8192) {
        for (const [k, v] of this.windows) if (v.until <= at) this.windows.delete(k)
        if (this.windows.size > 8192) throw new Problem('Try again later.', 429)
      }
      bucket = { until: at + duration, count: 0 }
      this.windows.set(key, bucket)
    }
    if (++bucket.count > count) throw new Problem('Too many attempts. Wait a few minutes and try again.', 429)
  }
}
