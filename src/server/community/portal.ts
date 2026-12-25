import build from '../../shared/build.json' with { type: 'json' }
import { z } from 'zod'
import { isIP } from 'node:net'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AdminList, AccountState } from '../../shared/community.js'
import { Problem, Store } from './db.js'
import { smtp, outbox, sesRelay, type Delivery } from './mail.js'
import { Accounts, sessionLife, type Actor, type Agent, type OwnerClaim } from './identity.js'
import { Groups } from './groups.js'
import { supportOptions, type Support } from './support.js'
import { Garage } from './garage.js'
import { Forum } from './forum.js'
import { Marketplace } from './marketplace.js'
import { MAX_SUBMISSION_BYTES, type ModRecord } from '../../shared/mods.js'
import type { Catalog } from '../../shared/content.js'
import { publicArena } from '../../shared/lan.js'
import { issuePath } from '../../shared/issues.js'
import { Issues } from './issues.js'

// Permit installed phone clients only on the official service. Local servers
// keep their existing origin checks.
export function phoneOrigin(req: IncomingMessage) {
  if (req.headers.host !== 'beezers.io') return
  const origin = req.headers.origin
  if (origin === 'https://app.beezers.io' || origin === 'beezers://app.beezers.io') return origin
}
// A locally hosted game may submit anonymous diagnostics to the official
// service. This exception applies only to the write-only intake.
export function reportOrigin(req: IncomingMessage) {
  const origin = req.headers.origin
  if (
    req.headers.host === 'beezers.io' &&
    origin &&
    /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin)
  )
    return origin
  return phoneOrigin(req)
}
export interface PortalOptions {
  database: string
  bundledWorker?: string
  support?: Support
  delivery?: Delivery
  origin?: string
  proxy?: string
  ownerId?: string
  ownerRegistration?: OwnerClaim
  now?: () => number
}
export function portalOptions(bind: string): PortalOptions | undefined {
  const env = process.env
  if (env.BEEZERS_ACCOUNTS === 'off') return
  const local = loopback(bind)
  // Local sessions and test mail stay in a separate trust domain. Never
  // promote a local inbox into a public identity directory.
  const platformRoot =
    process.platform === 'win32'
      ? env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support')
        : env.XDG_DATA_HOME || join(homedir(), '.local', 'share')
  const data = env.BEEZERS_DATA_DIR || join(platformRoot, build.appName)
  if (env.BEEZERS_SES_URL && env.BEEZERS_SMTP_HOST) throw Error('Select one email service.')
  const delivery =
    env.BEEZERS_SES_URL || env.BEEZERS_SES_PRIVATE_KEY
      ? sesRelay(env.BEEZERS_SES_URL ?? '', env.BEEZERS_SES_PRIVATE_KEY ?? '')
      : env.BEEZERS_SMTP_HOST
        ? smtp({
            host: env.BEEZERS_SMTP_HOST,
            port: Number(env.BEEZERS_SMTP_PORT || 587),
            from: env.BEEZERS_MAIL_FROM ?? '',
            user: env.BEEZERS_SMTP_USER,
            password: env.BEEZERS_SMTP_PASSWORD,
          })
        : local && !env.BEEZERS_PUBLIC_ORIGIN
          ? outbox(resolve(data, 'local-mail'))
          : undefined
  if (!local && !env.BEEZERS_PUBLIC_ORIGIN && !env.BEEZERS_DATA_DIR) return
  return {
    database: resolve(data, delivery?.kind === 'local' ? 'local.sqlite' : 'accounts.sqlite'),
    origin: env.BEEZERS_PUBLIC_ORIGIN,
    proxy: env.BEEZERS_PROXY_IP,
    support: supportOptions(env),
    delivery,
    ownerId: env.BEEZERS_OWNER_ID,
    ownerRegistration: env.BEEZERS_OWNER_EMAIL
      ? { name: env.BEEZERS_OWNER_NAME ?? '', email: env.BEEZERS_OWNER_EMAIL ?? '' }
      : undefined,
  }
}
const loopback = (host: string) => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)
const strip = (s?: string) => (s ?? '').replace(/^::ffff:/, '')
const send = (res: ServerResponse, status: number, data: unknown) => {
  res.writeHead(status, {
    'Cache-Control': 'private, no-store',
    'Content-Type': 'application/json; charset=utf-8',
  })
  res.end(JSON.stringify(data))
}
async function readBytes(req: IncomingMessage, limit: number) {
  // Keep the allocation bounded even for many tiny transfer chunks.
  const body = Buffer.alloc(Math.min(Number(req.headers['content-length'] ?? limit), limit))
  let size = 0
  for await (const chunk of req) {
    if (size + chunk.length > body.length) throw new Problem('Request is too long.', 413)
    body.set(chunk, size)
    size += chunk.length
  }
  return body.subarray(0, size)
}
async function readPackage(req: IncomingMessage) {
  const deadline = setTimeout(() => req.destroy(), 30000).unref()
  try {
    return await readBytes(req, MAX_SUBMISSION_BYTES)
  } finally {
    clearTimeout(deadline)
  }
}
export async function readForm(req: IncomingMessage, form = 'account') {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json' || req.headers['x-beezers'] !== form)
    throw new Problem('Use the Beezers form.', 403)
  const raw = await readBytes(req, 16384)
  try {
    return JSON.parse(raw.toString('utf8')) as unknown
  } catch {
    throw new Problem('Expected JSON.')
  }
}
type Context = { agent: Agent; ip: string; cookie: string; secure: boolean; https: boolean }
export class Portal {
  readonly accounts: Accounts
  readonly issues: Issues
  readonly groups: Groups
  readonly forum: Forum
  readonly garage: Garage
  readonly marketplace?: Marketplace
  private pending = new Set<Promise<void>>()
  get owner() {
    return this.accounts.owner
  }
  private admins(actor?: Actor, input?: unknown): AdminList {
    if (!actor || actor.id !== this.owner) throw new Problem('Only the site owner can manage admins.', 403)
    const { db } = this.accounts
    if (input !== undefined) {
      const action = z
        .strictObject({ name: z.string().trim().min(1).max(16), grant: z.boolean() })
        .parse(input)
      const target = this.accounts.find(action.name)
      if (!target) throw new Problem('No such verified pilot.', 404)
      if (target.id === actor.id) throw new Problem('The owner cannot be changed here.', 409)
      if (action.grant)
        db.run('INSERT OR IGNORE INTO site_admins(user,added) VALUES(?,?)', target.id, this.accounts.now())
      else db.run('DELETE FROM site_admins WHERE user=?', target.id)
      this.changed()
    }
    return {
      owner: actor.name,
      admins: db.all<{ name: string; added: number }>(
        'SELECT a.name,g.added FROM site_admins g JOIN accounts a ON a.id=g.user ORDER BY a.handle',
      ),
    }
  }
  changed = () => {}
  constructor(
    readonly config: PortalOptions,
    game?: { catalog: Catalog; mods: Map<string, ModRecord> },
  ) {
    if (config.proxy && !isIP(config.proxy)) throw Error('BEEZERS_PROXY_IP must be one exact IP address.')
    if (config.ownerId && !/^[a-f0-9]{24}$/.test(config.ownerId))
      throw Error('BEEZERS_OWNER_ID must be a verified account ID.')
    if (config.origin) {
      const url = new URL(config.origin)
      if (url.protocol !== 'https:' || url.origin !== config.origin || config.delivery?.kind === 'local')
        throw Error(
          'BEEZERS_PUBLIC_ORIGIN must be an HTTPS origin without a trailing slash and cannot use test mail.',
        )
    }
    const store = new Store(config.database)
    try {
      this.accounts = new Accounts(
        store,
        config.delivery,
        config.now,
        config.ownerRegistration,
        config.ownerId,
      )
      this.issues = new Issues(this.accounts)
    } catch (e) {
      store.close()
      throw e
    }
    this.groups = new Groups(this.accounts)
    this.forum = new Forum(this.accounts)
    this.garage = new Garage(this.accounts, config.support, game && new Set(Object.keys(game.catalog.models)))
    if (game) this.marketplace = new Marketplace(this.accounts, game.catalog, game.mods, config.bundledWorker)
  }
  private context(req: IncomingMessage): Context {
    const host = req.headers.host || ''
    const peer = strip(req.socket.remoteAddress)
    const trusted =
      !!this.config.origin && (this.config.proxy ? strip(this.config.proxy) === peer : loopback(peer))
    const https =
      ('encrypted' in req.socket && !!req.socket.encrypted) ||
      (trusted && req.headers['x-forwarded-proto'] === 'https')
    const origin = (https ? 'https://' : 'http://') + host
    const local = loopback(peer) && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?$/i.test(host)
    const secure = this.config.origin ? origin === this.config.origin && https : local
    const agent =
      req.headers['x-beezers-native'] === '1' && !req.headers.origin && !req.headers['sec-fetch-site']
        ? 'native'
        : 'web'
    const suffix = host.split(':').at(-1)
    const cookie = https ? '__Host-beezers' : 'beezers-' + (suffix?.match(/^\d+$/) ? suffix : 'local')
    const real = trusted ? req.headers['x-real-ip'] : undefined
    return { agent, secure, https, cookie, ip: typeof real === 'string' && isIP(real) ? strip(real) : peer }
  }
  identify(req: IncomingMessage, ctx = this.context(req)): Actor | undefined {
    if (!ctx.secure) return
    const token =
      ctx.agent === 'native'
        ? (req.headers.authorization ?? '').match(/^Bearer ([\w-]{43})$/)?.[1]
        : req.headers.cookie
            ?.split(';')
            .map((v) => v.trim())
            .find((v) => v.startsWith(ctx.cookie + '='))
            ?.slice(ctx.cookie.length + 1)
    return token ? this.accounts.describe(token, ctx.agent) : undefined
  }
  active(player: Actor) {
    return !!this.accounts.db.one(
      'SELECT 1 FROM sessions WHERE hash=? AND user=? AND expires>?',
      player.session,
      player.id,
      this.accounts.now(),
    )
  }
  private cookie(res: ServerResponse, ctx: Context, token: string) {
    const value =
      ctx.cookie +
      '=' +
      token +
      '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
      (token ? sessionLife / 1000 : 0) +
      (ctx.https ? '; Secure' : '')
    res.setHeader('Set-Cookie', value)
  }
  handle(req: IncomingMessage, res: ServerResponse, path: string) {
    const work = this.route(req, res, path)
      .catch((error: unknown) => {
        if (res.headersSent) return res.destroy()
        if (error instanceof Problem) return send(res, error.status, { error: error.message })
        if (error instanceof z.ZodError)
          return send(res, 400, { error: error.issues[0]?.message || 'Check the form.' })
        send(res, 500, { error: 'The account service could not complete this request.' })
      })
      .then(() => {})
    this.pending.add(work)
    void work.finally(() => this.pending.delete(work))
  }
  private async route(req: IncomingMessage, res: ServerResponse, path: string) {
    const ctx = this.context(req)
    const { agent, ip, secure } = ctx
    const origin = (ctx.https ? 'https://' : 'http://') + req.headers.host
    const method = req.method ?? ''
    const community = path.startsWith('/api/community/')
    // A write-only, credential-free endpoint. No account lookup, game host
    // forwarding or cross-origin permission on the private inbox.
    if (path === issuePath) {
      const allowed = reportOrigin(req)
      if (
        !secure ||
        (!allowed &&
          ((req.headers.origin && req.headers.origin !== origin) ||
            req.headers['sec-fetch-site'] === 'cross-site'))
      )
        throw new Problem('Use the Beezers report service.', 403)
      if (allowed) {
        res.setHeader('Access-Control-Allow-Origin', allowed)
        res.setHeader('Vary', 'Origin')
        if (method === 'OPTIONS') {
          res.setHeader('Access-Control-Allow-Methods', 'POST')
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Beezers')
          return res.writeHead(204).end()
        }
      }
      if (method !== 'POST') throw new Problem('Submit a report using POST.', 405)
      this.issues.limits.take('submit:' + ip, 6, 600000)
      this.issues.limits.take('submit-total', 120, 60000)
      if (Number(req.headers['content-length']) > 16384) throw new Problem('Request is too long.', 413)
      return send(res, 201, this.issues.submit(await readForm(req, 'issue')))
    }
    if (
      (req.headers.origin && req.headers.origin !== origin) ||
      req.headers['sec-fetch-site'] === 'cross-site'
    )
      throw new Problem('Open this server’s own sign-in page.', 403)
    if (community && agent === 'native')
      throw new Problem('Visit the Beezers website to use the community.', 403)
    if (secure && method === 'POST' && path === '/api/community/stripe') {
      const signature = req.headers['stripe-signature']
      if (typeof signature !== 'string') throw new Problem('Missing payment signature.')
      this.garage.webhook(await readBytes(req, 256 * 1024), signature)
      return send(res, 200, { received: true })
    }
    const me = this.identify(req, ctx)
    if (method === 'GET' && path === '/api/account/session') {
      const state: AccountState = {
        enabled: true,
        secure,
        delivery: secure ? (this.config.delivery?.kind ?? 'off') : 'off',
        player: me ? this.accounts.profile(me) : null,
        ...(me && this.marketplace?.canReview(me) ? { modReviewer: true } : {}),
        ...(secure ? { garage: this.garage.status(me) } : {}),
      }
      return send(res, 200, state)
    }
    if (!secure) throw new Problem('Sign in using this server’s HTTPS address or the local computer.', 403)
    const auth = this.accounts
    const report = /^\/api\/community\/issues(?:\/([a-f0-9]{24}))?$/.exec(path)
    const readers = path === '/api/community/issue-readers'
    if (req.headers.authorization && (readers || (report && method !== 'GET')))
      throw new Problem('Issue readers have read-only access.', 403)
    if (community && method === 'GET') {
      if (report) {
        this.issues.limits.take('read:' + ip, 240, 60000)
        return send(
          res,
          200,
          this.issues.read(me, req.headers.authorization, new URL(req.url ?? '/', origin), report[1]),
        )
      }
      if (readers) return send(res, 200, this.issues.readers(me))
      if (path === '/api/community/support')
        return send(res, 200, this.config.support?.status ?? { enabled: false, test: false })
      if (path === '/api/community/admins') return send(res, 200, this.admins(me))
      const u = new URL(req.url ?? '/', origin)
      const page = z.coerce
        .number()
        .int()
        .min(0)
        .max(10000)
        .parse(u.searchParams.get('page') ?? 0)
      if (path === '/api/community/mods' && this.marketplace) {
        if (!me) throw new Problem('Sign in to see submissions.', 401)
        auth.limits.take('mod-read:' + me.id, 120, 60000)
        return send(res, 200, this.marketplace.read(me, u.searchParams, page))
      }
      if (path === '/api/community/feedback')
        return send(res, 200, this.forum.feedback(me, page, Object.fromEntries(u.searchParams)))
      if (path === '/api/community/forum') {
        const topic = u.searchParams.get('topic')
        return send(res, 200, topic ? this.forum.read(topic, page, me) : this.forum.list(me, page))
      }
      if (path === '/api/community/groups') {
        if (!me) throw new Problem('Sign in to see your groups.', 401)
        return send(res, 200, this.groups.list(me))
      }
    }
    if (method !== 'POST') throw new Problem('Unknown account action.', 404)
    // An origin-checked JSON request with a custom header cannot come from a cross-site form.
    if (agent === 'web' && req.headers.origin !== origin)
      throw new Problem('Open the sign-in form on this server.', 403)
    auth.limits.take('post:' + ip, 150, 60000)
    if (path === '/api/community/mods/submit' && this.marketplace) {
      // Authenticate and reserve a rate-limit slot before accepting a
      // larger body. All other community routes retain their small limit.
      if (!me) throw new Problem('Sign in before submitting a mod.', 401)
      const format = req.headers['content-type']?.split(';')[0]
      if (
        req.headers['x-beezers'] !== 'account' ||
        req.headers['content-encoding'] ||
        (format !== 'application/json' && format !== 'application/zip')
      )
        throw new Problem('Submit a JSON blueprint or ZIP package from the Mod Bank.', 415)
      if (Number(req.headers['content-length']) > MAX_SUBMISSION_BYTES)
        throw new Problem('Packages must fit in 2 MiB.', 413)
      auth.limits.take('mod-submit:' + me.id, 6, 60000)
      auth.limits.take('mod-upload:' + ip, 18, 60000)
      auth.limits.take('mod-upload-total', 60, 60000)
      return send(
        res,
        201,
        await this.marketplace.submit(me, () => readPackage(req), format === 'application/zip'),
      )
    }
    const data = await readForm(req)
    if (me && !this.active(me)) throw new Problem('Please sign in again.', 401)
    if (path === '/api/account/garage') {
      // Only browser sessions on the official site can place an order.
      // With no configured public origin, secure requests are loopback fixtures.
      if (agent !== 'web' || (this.config.origin && this.config.origin !== publicArena))
        throw new Problem('Use the Garage on Beezers.io to buy a supporter tank.', 403)
      if (!me) throw new Problem('Sign in to buy a tank.', 401)
      auth.limits.take('garage:' + me.id, 15, 60000)
      auth.limits.take('support-total', 180, 60000)
      const result = await this.garage.handle(me, data)
      if (!this.active(me)) throw new Problem('Please sign in again.', 401)
      return send(res, 200, result)
    }
    if (community) {
      if (path === '/api/community/tank-receipt') {
        auth.limits.take('support:' + ip, 15, 60000)
        auth.limits.take('support-total', 180, 60000)
        return send(res, 200, await this.garage.receipt(data))
      }
      if (path === '/api/community/support') {
        if (!this.config.support) throw new Problem('Payments are not open yet.', 503)
        auth.limits.take('support:' + ip, 15, 60000)
        auth.limits.take('support-total', 180, 60000)
        return send(res, 200, await this.config.support.handle(data))
      }
      if (!me) throw new Problem('Sign in first.', 401)
      if (readers) {
        this.issues.limits.take('manage:' + me.id, 20, 60000)
        return send(res, 200, this.issues.readers(me, data))
      }
      if (report?.[1]) return send(res, 200, this.issues.change(me, report[1], data))
      if (path === '/api/community/mods' && this.marketplace) {
        auth.limits.take('mod-action:' + me.id, 45, 60000)
        return send(res, 200, this.marketplace.change(me, data))
      }
      if (path === '/api/community/admins') return send(res, 200, this.admins(me, data))
      if (path === '/api/community/groups') {
        auth.limits.take('groups:' + me.id, 50, 60000)
        const result = this.groups.change(me, data)
        this.changed()
        return send(res, 200, result)
      }
      if (path === '/api/community/forum') return send(res, 200, this.forum.change(me, data))
    }
    switch (path) {
      case '/api/account/logout':
        auth.logout(me)
        if (agent === 'web') this.cookie(res, ctx, '')
        this.changed()
        return send(res, 200, { player: null })
      case '/api/account/register':
        return send(res, 200, await auth.request(data, ip, 'register'))
      case '/api/account/forgot':
        return send(res, 200, await auth.request(data, ip, 'reset'))
      case '/api/account/resend':
        return send(res, 200, await auth.resend(data, ip))
      case '/api/account/verify-reset':
        return send(res, 200, auth.verifyReset(data, ip))
      case '/api/account/reset':
        await auth.resetPassword(data, ip)
        this.changed()
        return send(res, 200, { player: null })
      case '/api/account/verify':
      case '/api/account/login': {
        const result = path.endsWith('/login')
          ? await auth.signIn(data, ip, agent)
          : auth.finishRegistration(data, ip, agent)
        auth.logout(me)
        if (agent === 'web') this.cookie(res, ctx, result.token)
        this.changed()
        return send(res, 200, agent === 'web' ? { player: result.player } : result)
      }
      default:
        throw new Problem('Unknown account action.', 404)
    }
  }
  async close() {
    await Promise.allSettled(this.pending)
    this.issues.close()
    this.accounts.db.close()
  }
}
