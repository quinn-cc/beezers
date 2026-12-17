import { z } from 'zod'
import type { Catalog } from '../../shared/content.js'
import { applyMods, compileMod, MAX_MOD_BYTES, modHash, type ModRecord } from '../../shared/mods.js'
import {
  reviewPage,
  type Reviewers,
  type Submission,
  type SubmissionDetail,
  type Submissions,
} from '../../shared/marketplace.js'
import { bankLimit } from '../mod-budget.js'
import { id, Problem } from './db.js'
import type { Actor, Accounts } from './identity.js'
import { validateMod } from './validate-mod.js'

const key = z.string().regex(/^[a-f0-9]{24}$/)
const listing = z.enum(['mine', 'queue', 'published'])
const change = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('reviewer'), name: z.string().trim().min(1).max(16), grant: z.boolean() }),
  z.strictObject({
    op: z.enum(['approve', 'reject', 'revoke', 'withdraw']),
    id: key,
    sha256: modHash,
    note: z
      .string()
      .trim()
      .max(480)
      .regex(/^[^\p{Cf}\p{Cc}]*$/u)
      .default(''),
  }),
])
const summary = `SELECT s.id,s.slug,s.name,s.version,s.bytes,s.sha256,s.status,
  s.created,s.updated,s.note,a.name AS author,r.name AS reviewer`
const tables = ` FROM mod_submissions s JOIN accounts a ON a.id=s.author
  LEFT JOIN accounts r ON r.id=s.reviewer`
type Stored = Submission & { authorId: string; payload: string | null }
export const MAX_RETAINED_BYTES = 128 * 1024 * 1024
const archiveAge = 30 * 86400000
const archived = "status IN ('rejected','revoked','withdrawn','superseded') AND payload IS NOT NULL"

function newer(a: string, b: string) {
  const before = b.split('.').map(Number)
  const next = a.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (next[i] !== before[i]) return next[i] > before[i]
  return false
}

// Only the reviewed, canonical document is kept. Neither a ZIP nor a
// user-supplied file path is ever written to the content directory.
export class Marketplace {
  private readonly builtin = new Set<string>()
  private readonly mounted = new Map<string, ModRecord>()
  private readonly inactive = new Map<string, string>()
  private validating = 0
  private get db() {
    return this.accounts.db
  }
  constructor(
    private accounts: Accounts,
    private base: Catalog,
    private bank: Map<string, ModRecord>,
    private bundledWorker?: string,
  ) {
    const over = bankLimit(bank)
    if (over) throw Error(over)
    for (const record of bank.values()) this.builtin.add(record.info.id)
    this.db.atomic(() => this.prune(this.accounts.now()))
    const rows = this.db.all<{ id: string }>(
      "SELECT id FROM mod_submissions WHERE status='approved' ORDER BY updated,id",
    )
    for (const row of rows) {
      try {
        const record = this.restore(this.row(row.id))
        this.checkMount(record)
        this.mount(record)
      } catch (e) {
        // A changed base catalog or damaged release cannot bypass review.
        const reason = e instanceof Problem ? e.message : 'The host could not load this release.'
        this.inactive.set(row.id, reason)
        console.warn('Beezers skipped a reviewed mod', row.id, reason)
      }
    }
  }
  private owns(hash: string) {
    return this.mounted.has(hash) && this.mounted.get(hash) === this.bank.get(hash)
  }
  private checkMount(record: ModRecord, replace?: string) {
    const projected = new Map(this.bank)
    if (replace && this.owns(replace)) projected.delete(replace)
    if (projected.has(record.info.sha256)) throw new Problem('The host already serves this package.', 409)
    projected.set(record.info.sha256, record)
    const over = bankLimit(projected)
    if (over) throw new Problem(over, 409)
  }
  private mount(record: ModRecord) {
    this.mounted.set(record.info.sha256, record)
    this.bank.set(record.info.sha256, record)
  }
  private availability<T extends Submission>(item: T) {
    if (item.status === 'approved' && !this.owns(item.sha256))
      item.inactive = this.inactive.get(item.id) ?? 'The host is not serving this release.'
    return item
  }
  private audit(me: Actor, target: string, action: string, note = '') {
    this.db.run(
      'INSERT INTO mod_audit(actor,target,action,note,created) VALUES(?,?,?,?,?)',
      me.id,
      target,
      action,
      note,
      this.accounts.now(),
    )
  }
  canReview(me: Actor) {
    return me.id === this.accounts.owner || !!this.db.one('SELECT 1 FROM mod_reviewers WHERE user=?', me.id)
  }
  private requireReviewer(me: Actor) {
    if (!this.canReview(me)) throw new Problem('Only a designated reviewer can do that.', 403)
  }
  private reviewers(me: Actor): Reviewers {
    if (me.id !== this.accounts.owner) throw new Problem('Only the site owner can manage reviewers.', 403)
    return {
      reviewers: this.db.all(`SELECT a.name,r.added FROM mod_reviewers r
      JOIN accounts a ON a.id=r.user ORDER BY a.handle`),
    }
  }
  private row(id: string, { onlyAuthor, withBody = true }: { onlyAuthor?: string; withBody?: boolean } = {}) {
    // Restrict ordinary readers before materializing a multi-megabyte package.
    const item = this.db.one<Stored>(
      summary +
        ', s.author AS authorId, CASE WHEN ? AND octet_length(s.payload)<=? THEN s.payload END AS payload' +
        tables +
        ' WHERE s.id=? AND (? IS NULL OR s.author=?)',
      Number(withBody),
      MAX_MOD_BYTES,
      id,
      onlyAuthor ?? null,
      onlyAuthor ?? null,
    )
    if (!item) throw new Problem('Submission not found.', 404)
    return item
  }
  private restore(row: Stored) {
    if (this.builtin.has(row.slug)) throw new Problem('The host provides a built-in mod with this ID.', 409)
    if (!row.payload) throw new Problem('The reviewed file is missing or too large.', 409)
    try {
      const record = compileMod(JSON.parse(row.payload))
      const { info } = record
      if (
        info.sha256 !== row.sha256 ||
        info.author !== row.author ||
        info.id !== row.slug ||
        info.name !== row.name ||
        info.version !== row.version ||
        info.bytes !== row.bytes ||
        record.payload !== row.payload
      )
        throw Error()
      applyMods(this.base, [record.pack])
      return record
    } catch {
      throw new Problem('The reviewed file changed or is no longer compatible. Submit a new version.', 409)
    }
  }
  private checkRelease(author: string, slug: string, version: string) {
    if (this.builtin.has(slug)) throw new Problem('That ID belongs to a built-in mod.', 409)
    const last = this.db.one<{ author: string; version: string; sha256: string; status: string }>(
      `SELECT author,version,sha256,status FROM mod_submissions WHERE slug=? AND
      status IN ('approved','superseded','revoked') ORDER BY created DESC,rowid DESC LIMIT 1`,
      slug,
    )
    if (last) {
      if (last.author !== author) throw new Problem('That mod belongs to another author.', 409)
      if (!newer(version, last.version))
        throw new Problem('Use a version newer than ' + last.version + '.', 409)
    }
    return last?.status === 'approved' ? last.sha256 : undefined
  }
  // The byte count is computed from canonical UTF-8 by the host at submission.
  // Only terminal history can lose a body. Audit and decision records remain.
  private prune(now: number, incoming = 0) {
    this.db.run(
      'UPDATE mod_submissions SET payload=NULL WHERE ' + archived + ' AND updated<=?',
      now - archiveAge,
    )
    const { total, live } = this.db.one<{ total: number; live: number }>(
      `SELECT coalesce(sum(bytes),0) AS total,
        coalesce(sum(bytes) FILTER (WHERE status IN ('approved','pending')),0) AS live
        FROM mod_submissions WHERE payload IS NOT NULL`,
    )!
    const excess = total + incoming - MAX_RETAINED_BYTES
    if (excess > 0) {
      this.db.run(
        `WITH oldest AS (
          SELECT id, sum(bytes) OVER (ORDER BY updated,id) - bytes AS prior
          FROM mod_submissions WHERE ${archived}
        )
        UPDATE mod_submissions SET payload=NULL WHERE id IN (SELECT id FROM oldest WHERE prior<?)`,
        excess,
      )
    }
    // Opening a previous database may find more live data than today's limit.
    // Keep those submissions readable and wait for a reviewer to free space.
    return live + Math.max(incoming, 1) <= MAX_RETAINED_BYTES
  }
  private checkLimits(me: Actor, incoming = 0) {
    if (!this.prune(this.accounts.now(), incoming))
      throw new Problem('The review store is full. Try again after a reviewer frees space.', 429)
    const count = (where: string, ...args: (number | string)[]) =>
      this.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM mod_submissions WHERE ' + where, ...args)!.n
    if (count("status='pending'") >= 96) throw new Problem('The review queue is full. Try again later.', 429)
    if (count("status='pending' AND author=?", me.id) >= 4)
      throw new Problem('You can have four submissions in review at once.', 429)
    if (count('author=? AND created>?', me.id, this.accounts.now() - 86400000) >= 12)
      throw new Problem('You can submit twelve versions per day.', 429)
  }
  private checkSession(me: Actor, now: number) {
    if (
      !this.db.one(
        "SELECT 1 FROM sessions WHERE hash=? AND user=? AND expires>? AND client='web'",
        me.session,
        me.id,
        now,
      )
    )
      throw new Problem('Please sign in again.', 401)
  }
  async submit(me: Actor, read: () => Promise<Uint8Array>, zip: boolean) {
    if (this.validating >= 2) throw new Problem('Both submission slots are busy. Try again shortly.', 429)
    this.checkSession(me, this.accounts.now())
    this.checkLimits(me)
    this.validating++
    let record: ModRecord
    try {
      const bytes = await read()
      this.checkSession(me, this.accounts.now())
      record = await validateMod(bytes, zip, me.name, this.base, this.bundledWorker)
    } finally {
      this.validating--
    }
    const { info, payload } = record
    const now = this.accounts.now()
    const submission = id()
    this.db.atomic(() => {
      this.checkSession(me, now)
      this.checkLimits(me, info.bytes)
      this.checkRelease(me.id, info.id, info.version)
      if (
        this.db.one(
          "SELECT 1 FROM mod_submissions WHERE sha256=? OR (author=? AND slug=? AND status='pending')",
          info.sha256,
          me.id,
          info.id,
        )
      )
        throw new Problem('This package was already submitted or has a pending version.', 409)
      this.db.run(
        `INSERT INTO mod_submissions(id,author,slug,name,version,sha256,bytes,payload,status,created,updated)
        VALUES(?,?,?,?,?,?,?,?,'pending',?,?)`,
        submission,
        me.id,
        info.id,
        info.name,
        info.version,
        info.sha256,
        info.bytes,
        payload,
        now,
        now,
      )
      this.audit(me, submission, 'submit')
    })
    return { id: submission, sha256: info.sha256 }
  }
  read(me: Actor, query: URLSearchParams, page: number): SubmissionDetail | Submissions | Reviewers {
    const request = query.get('submission')
    if (request !== null) {
      const { authorId, ...result } = this.row(key.parse(request), {
        onlyAuthor: this.canReview(me) ? undefined : me.id,
      })
      return { ...this.availability(result), mine: authorId === me.id }
    }
    const section = query.get('view') ?? 'mine'
    if (section === 'reviewers') return this.reviewers(me)
    const list = listing.parse(section)
    const own = list === 'mine'
    if (!own) this.requireReviewer(me)
    const items = this.db.all<Submission>(
      summary +
        tables +
        (own ? ' WHERE s.author=?' : ' WHERE s.status=?') +
        (list === 'queue' ? ' ORDER BY s.created,s.id' : ' ORDER BY s.created DESC,s.id DESC') +
        ' LIMIT ? OFFSET ?',
      own ? me.id : list === 'queue' ? 'pending' : 'approved',
      reviewPage + 1,
      page * reviewPage,
    )
    return {
      items: items.slice(0, reviewPage).map((item) => this.availability(item)),
      more: items.length > reviewPage,
    }
  }
  change(me: Actor, input: unknown) {
    const action = change.parse(input)
    if (action.op === 'reviewer') {
      if (me.id !== this.accounts.owner) throw new Problem('Only the site owner can manage reviewers.', 403)
      const target = this.accounts.find(action.name)
      if (!target || target.id === me.id) throw new Problem('Choose another verified pilot.', 404)
      this.db.atomic(() => {
        if (action.grant)
          this.db.run(
            'INSERT OR IGNORE INTO mod_reviewers(user,added) VALUES(?,?)',
            target.id,
            this.accounts.now(),
          )
        else this.db.run('DELETE FROM mod_reviewers WHERE user=?', target.id)
        this.audit(me, target.id, action.grant ? 'add-reviewer' : 'remove-reviewer')
      })
      return this.reviewers(me)
    }
    const { op, id, sha256, note } = action
    if (op !== 'withdraw') this.requireReviewer(me)
    if ((op === 'reject' || op === 'revoke') && !note)
      throw new Problem('Explain the decision for the author.')
    const next = (
      { approve: 'approved', reject: 'rejected', revoke: 'revoked', withdraw: 'withdrawn' } as const
    )[op]
    const prior = op === 'revoke' ? 'approved' : 'pending'
    let publish: ModRecord | undefined, remove: string | undefined
    this.db.atomic(() => {
      const row = this.row(id, { withBody: op === 'approve' })
      if (op === 'withdraw' ? row.authorId !== me.id : row.authorId === me.id)
        throw new Problem(
          op === 'withdraw'
            ? 'Only the author can withdraw a submission.'
            : 'Another reviewer must decide your submission.',
          403,
        )
      if (row.sha256 !== sha256 || row.status !== prior)
        throw new Problem('This version is no longer awaiting that action. Refresh the list.', 409)
      const now = this.accounts.now()
      if (op === 'approve') {
        publish = this.restore(row)
        remove = this.checkRelease(row.authorId, row.slug, row.version)
        this.checkMount(publish, remove)
        if (remove)
          this.db.run("UPDATE mod_submissions SET status='superseded',updated=? WHERE sha256=?", now, remove)
      } else if (op === 'revoke') remove = row.sha256
      const result = this.db.run(
        `UPDATE mod_submissions SET status=?,reviewer=?,note=?,updated=?
        WHERE id=? AND status=? AND sha256=?`,
        next,
        op === 'withdraw' ? null : me.id,
        note,
        now,
        id,
        prior,
        sha256,
      )
      if (!result.changes) throw new Problem('The review state changed.', 409)
      this.audit(me, id, op, note)
    })
    if (remove) {
      if (this.owns(remove)) this.bank.delete(remove)
      this.mounted.delete(remove)
    }
    if (publish) this.mount(publish)
    return { id, status: next }
  }
}
