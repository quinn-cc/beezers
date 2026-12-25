import { z } from 'zod'
import {
  issueClients,
  issueKinds,
  issuePlatforms,
  issueStages,
  issueText,
  readerTokenPattern,
  type IssueDetail,
  type IssueList,
  type IssueReader,
  type IssueReport,
  type IssueSubmission,
  type ReaderList,
} from '../../shared/issues.js'
import { digest, id, Limits, Problem, secret } from './db.js'
import type { Accounts, Actor } from './identity.js'

const minute = 60_000
const day = 1440 * minute
const lifetime = 30 * day
const maxReports = 5000
const pageSize = 25
const identifier = z.string().regex(/^[a-f0-9]{24}$/)
const text = (n: number) =>
  z
    .string()
    .max(n)
    .transform((s) => issueText(s, n))
export const submission = z.strictObject({
  schema: z.literal(1),
  nonce: z.string().regex(/^[0-9a-f]{32}$/),
  version: z.string().regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}(?: · Nightly #\d{1,12}(?:\.\d{1,5})?)?$/),
  revision: z
    .string()
    .regex(/^[a-f0-9]{7,12}$/)
    .optional(),
  occurred: z.number().int().min(0).max(8640000000000000),
  client: z.enum(issueClients),
  platform: z.enum(issuePlatforms),
  kind: z.enum(issueKinds),
  stage: z.enum(issueStages),
  release: text(80).optional(),
  arch: text(24).optional(),
  runtime: text(80).optional(),
  renderer: z.enum(['Vulkan', 'WebGL 2']).optional(),
  gpu: text(240).optional(),
  graphics: text(1000).optional(),
  message: text(640).pipe(z.string().min(1)),
  code: z
    .string()
    .max(64)
    .regex(
      /^(?:VK_ERROR_[A-Z0-9_]+|VK_RESULT_-?\d+|(?:WIN32|EXIT)_\d+|0x[\da-f]{8}|SIG[A-Z0-9]+|ERR_[A-Z_]+|E[A-Z]+|MODULE_NOT_FOUND)$/,
    )
    .optional(),
  stack: z.array(text(180)).max(12).optional(),
  note: text(1000).optional(),
}) satisfies z.ZodType<IssueSubmission>

const readerAction = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('create'),
    name: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,39}$/),
  }),
  z.strictObject({ action: z.literal('revoke'), id: identifier }),
])
type RecordRow = Omit<IssueDetail, 'report'> & { report: string; seq: number }

// Reports are private, untrusted input. They carry no foreign key to a pilot,
// session or match. Only the separate service credentials refer to an owner.
export class Issues {
  readonly limits: Limits
  private readonly cleanup: NodeJS.Timeout
  constructor(private readonly auth: Accounts) {
    // A burst of failed uploads must not consume account or password-reset quotas.
    this.limits = new Limits(auth.now)
    this.prune()
    this.cleanup = setInterval(() => {
      try {
        this.prune()
      } catch {
        // Queries independently enforce expiry even if the database is busy.
        console.warn(
          'Could not prune expired issue reports. Will retry on the next submission or hourly cleanup.',
        )
      }
    }, 60 * minute).unref()
  }
  close() {
    clearInterval(this.cleanup)
  }
  private prune() {
    const { db, now } = this.auth
    db.run('DELETE FROM issue_reports WHERE received<=?', now() - lifetime)
    db.run('DELETE FROM issue_readers WHERE expires<=? OR owner<>?', now(), this.auth.owner ?? '')
  }
  submit(input: unknown) {
    const parsed = submission.safeParse(input)
    if (!parsed.success) throw new Problem('Invalid diagnostic report.')
    const { nonce, ...report } = parsed.data
    const body = JSON.stringify(report)
    // The same click can be retried after a lost response. Do not store the
    // client nonce, accept a caller-chosen receipt or reveal existing content.
    const receipt = digest(nonce + body).slice(0, 24)
    const { db, now } = this.auth
    db.atomic(() => {
      this.prune()
      db.run('INSERT OR IGNORE INTO issue_reports(id,received,report) VALUES (?,?,?)', receipt, now(), body)
      db.run(
        'DELETE FROM issue_reports WHERE seq<=(SELECT seq FROM issue_reports ORDER BY seq DESC LIMIT 1 OFFSET ?)',
        maxReports,
      )
    })
    return { id: receipt }
  }
  private admin(actor?: Actor) {
    if (!actor) throw new Problem('Sign in to view issue reports.', 401)
    if (!this.auth.isAdmin(actor.id)) throw new Problem('Only site admins can access issue reports.', 403)
  }
  private reader(actor: Actor | undefined, authorization?: string) {
    if (authorization === undefined) return this.admin(actor)
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : ''
    const { db, now, owner } = this.auth
    const row =
      owner &&
      readerTokenPattern.test(token) &&
      db.one<IssueReader>(
        'SELECT id, lastUsed FROM issue_readers WHERE hash=? AND expires>? AND owner=?',
        digest(token),
        now(),
        owner,
      )
    if (!row) throw new Problem('Invalid or expired issue reader.', 401)
    this.limits.take('key:' + row.id, 120, minute)
    if (!row.lastUsed || row.lastUsed < now() - minute)
      db.run('UPDATE issue_readers SET lastUsed=? WHERE id=?', now(), row.id)
  }
  read(
    actor: Actor | undefined,
    authorization: string | undefined,
    url: URL,
    reportId?: string,
  ): IssueList | IssueDetail {
    this.reader(actor, authorization)
    if (reportId) return this.detail(identifier.parse(reportId))
    const state = z.enum(['all', 'open', 'resolved']).parse(url.searchParams.get('state') ?? 'open')
    const before = z.coerce
      .number()
      .int()
      .positive()
      .parse(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER)
    const query = z
      .string()
      .trim()
      .max(96)
      .parse(url.searchParams.get('q') ?? '')
    const rows = this.auth.db.all<RecordRow>(
      `SELECT * FROM issue_reports WHERE received>? AND seq<?
       AND (?='all' OR (resolved IS NULL)=(?='open'))
       AND (?='' OR instr(lower(id||' '||report),lower(?))>0)
       ORDER BY seq DESC LIMIT ?`,
      this.auth.now() - lifetime,
      before,
      state,
      state,
      query,
      query,
      pageSize + 1,
    )
    const items = rows.slice(0, pageSize).map((row) => {
      const { client, platform, version, kind, stage, message } = JSON.parse(row.report) as IssueReport
      return {
        id: row.id,
        received: row.received,
        resolved: row.resolved,
        client,
        platform,
        version,
        kind,
        stage,
        message,
      }
    })
    return { items, next: rows.length > pageSize ? rows[pageSize - 1].seq : undefined }
  }
  private detail(reportId: string): IssueDetail {
    const row = this.auth.db.one<RecordRow>(
      'SELECT * FROM issue_reports WHERE id=? AND received>?',
      reportId,
      this.auth.now() - lifetime,
    )
    if (!row) throw new Problem('Report not found.', 404)
    return { id: row.id, received: row.received, resolved: row.resolved, report: JSON.parse(row.report) }
  }
  change(actor: Actor, reportId: string, input: unknown) {
    this.admin(actor)
    const { action } = z.strictObject({ action: z.enum(['resolve', 'reopen', 'delete']) }).parse(input)
    const { db, now } = this.auth
    this.detail(identifier.parse(reportId))
    if (action === 'delete') {
      db.run('DELETE FROM issue_reports WHERE id=?', reportId)
      return { deleted: true }
    }
    db.run('UPDATE issue_reports SET resolved=? WHERE id=?', action === 'resolve' ? now() : null, reportId)
    return this.detail(reportId)
  }
  readers(actor?: Actor, input?: unknown): ReaderList {
    const { db, now, owner } = this.auth
    if (!actor || owner !== actor.id) throw new Problem('Only the site owner can manage issue readers.', 403)
    this.prune()
    let token: string | undefined
    if (input !== undefined) {
      const action = readerAction.parse(input)
      if (action.action === 'revoke') {
        db.run('DELETE FROM issue_readers WHERE id=? AND owner=?', action.id, owner)
      } else {
        if (db.one('SELECT 1 FROM issue_readers WHERE name=?', action.name))
          throw new Problem('Choose a different reader name.', 409)
        if (db.one('SELECT 1 FROM issue_readers LIMIT 1 OFFSET 7'))
          throw new Problem('Revoke an unused reader first.', 409)
        token = 'bz_reports_' + secret()
        db.run(
          'INSERT INTO issue_readers(id, name, hash, owner, created, expires) VALUES (?,?,?,?,?,?)',
          id(),
          action.name,
          digest(token),
          owner,
          now(),
          now() + 90 * day,
        )
      }
    }
    return {
      readers: db.all<IssueReader>(
        'SELECT id,name,created,expires,lastUsed FROM issue_readers WHERE owner=? ORDER BY created DESC',
        owner,
      ),
      token,
    }
  }
}
