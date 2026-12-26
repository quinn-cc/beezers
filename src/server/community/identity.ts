import { randomInt, createHmac, scrypt, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import {
  accountNamePattern,
  accountNameHelp,
  minPasswordLength,
  registrationCodeLength,
  resetCodeLength,
  sessionLife,
  normalizeCallsign,
  type CodeRequest,
  type PlayerAccount,
  type VerifiedReset,
} from '../../shared/community.js'
import { digest, id, Limits, Problem, secret, Store } from './db.js'
import type { Delivery } from './mail.js'

const minute = 60000
const challengeLife = 10 * minute
export { sessionLife }
type Account = { id: string; name: string; handle: string; salt: string; password: string }
type Challenge = {
  hash: string
  kind: 'register' | 'reset'
  email: string
  name: string
  salt: string
  password: string
  code: string
  expires: number
  attempts: number
  created: number
}
export type Actor = { id: string; name: string; session: string }
export type Agent = 'web' | 'native'
const email = z
  .string()
  .trim()
  .max(254)
  .email()
  .transform((s) => s.toLowerCase())
const name = z
  .string()
  .trim()
  .regex(accountNamePattern, accountNameHelp)
  .refine((n) => !n.includes('  '), 'Use one space between words.')
const password = z
  .string()
  .min(minPasswordLength, 'Use at least ' + minPasswordLength + ' characters.')
  .max(128, 'Use up to 128 characters.')
const challenge = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const code = (digits: number) =>
  z
    .string()
    .trim()
    .regex(new RegExp('^[0-9]{' + digits + '}$'), 'Enter the ' + digits + ' digits in your email.')
const join = z.strictObject({ email, name, password })
const beginReset = z.strictObject({ email })
const verify = z.strictObject({ challenge, code: code(registrationCodeLength) })
const verifyReset = z.strictObject({ challenge, code: code(resetCodeLength) })
const reset = z
  .strictObject({ resetToken: challenge, password, confirmPassword: z.string().max(128) })
  .refine((data) => data.password === data.confirmPassword, 'The passwords do not match.')
const signin = z.strictObject({
  login: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(128),
})
const checkCode = (key: string, value: string) => createHmac('sha256', key).update(value).digest('hex')
const latestChallenge =
  'SELECT hash, created FROM challenges WHERE email=? AND kind=? ORDER BY created DESC LIMIT 1'
const reserved = /^(?:server|admin|moderator|owner|everyone|console|beezers|system)$/i

export interface OwnerClaim {
  name: string
  email: string
}
export class Accounts {
  private readonly claim?: OwnerClaim
  // Ownership is bound to one immutable account ID, never to the first signup.
  get owner() {
    // Compose supplies an empty string when no ID override was configured.
    return this.fixedOwner || this.db.one<{ user: string }>('SELECT user FROM site_owner WHERE slot=1')?.user
  }
  isAdmin(user: string) {
    return user === this.owner || !!this.db.one('SELECT 1 FROM site_admins WHERE user=?', user)
  }
  profile(user: { id: string; name: string }): PlayerAccount {
    const role = user.id === this.owner ? 'owner' : this.isAdmin(user.id) ? 'admin' : undefined
    return { name: user.name, ...(role ? { role } : {}) }
  }
  unavailable(name: string) {
    return (
      !!this.find(name) || (!!this.claim && normalizeCallsign(name) === normalizeCallsign(this.claim.name))
    )
  }
  private checkClaim(attempt: string, address: string) {
    if (!this.claim) return false
    const sameName = normalizeCallsign(attempt) === normalizeCallsign(this.claim.name)
    const sameMail = address === this.claim.email
    if (sameName !== sameMail || (sameName && this.owner))
      throw new Problem('That name or email is reserved. Try another or sign in.', 409)
    return sameName && sameMail
  }
  private pending = 0
  readonly limits: Limits
  private dummy = secret()
  constructor(
    readonly db: Store,
    readonly mail: Delivery | undefined,
    readonly now = Date.now,
    claim?: OwnerClaim,
    private readonly fixedOwner?: string,
  ) {
    this.limits = new Limits(now)
    if (claim) {
      if (this.fixedOwner) throw Error('Use either the owner ID or an owner registration, never both.')
      const pair = z.strictObject({ name, email }).safeParse(claim)
      if (!pair.success || reserved.test(pair.data.name))
        throw Error('Configure both a valid owner name and email.')
      this.claim = pair.data
      const prior = db.all<{ id: string; email: string; handle: string }>(
        'SELECT id,email,handle FROM accounts WHERE handle=? OR email=?',
        normalizeCallsign(pair.data.name),
        pair.data.email,
      )
      if (
        prior.length &&
        (prior.length !== 1 ||
          this.owner !== prior[0].id ||
          prior[0].email !== pair.data.email ||
          prior[0].handle !== normalizeCallsign(pair.data.name))
      )
        throw Error('Owner reservation conflicts with an existing account. Check the verified owner ID.')
      if (!prior.length && this.owner) throw Error('An owner was already registered.')
    }
  }
  private async hash(password: string, salt: string) {
    // At most two expensive memory-hard jobs can run against a game host.
    if (this.pending >= 2) throw new Problem('The sign-in service is busy. Try again shortly.', 503)
    this.pending++
    try {
      const key = await new Promise<Buffer>((resolve, reject) => {
        scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }, (err, data) =>
          err ? reject(err) : resolve(data),
        )
      })
      return key.toString('hex')
    } finally {
      this.pending--
    }
  }
  describe(key: string, agent: Agent): Actor | undefined {
    if (!/^[A-Za-z0-9_-]{43}$/.test(key)) return
    return this.bySession(digest(key), agent)
  }
  bySession(hash: string, agent: Agent) {
    return this.db.one<Actor>(
      'SELECT a.id,a.name,s.hash AS session FROM sessions s JOIN accounts a ON s.user=a.id WHERE s.hash=? AND s.expires>? AND s.client=?',
      hash,
      this.now(),
      agent,
    )
  }
  displayName(id: string) {
    return this.db.one<{ name: string }>('SELECT name FROM accounts WHERE id=?', id)?.name
  }
  find(name: string) {
    return this.db.one<{ id: string; name: string }>(
      'SELECT id,name FROM accounts WHERE handle=?',
      normalizeCallsign(name),
    )
  }
  private login(user: { id: string; name: string }, agent: Agent) {
    const token = secret()
    this.db.run('DELETE FROM sessions WHERE expires<=?', this.now())
    this.db.run(
      'INSERT INTO sessions VALUES(?,?,?,?)',
      digest(token),
      user.id,
      this.now() + sessionLife,
      agent,
    )
    this.db.run(
      'DELETE FROM sessions WHERE user=? AND hash NOT IN (SELECT hash FROM sessions WHERE user=? ORDER BY expires DESC,rowid DESC LIMIT 16)',
      user.id,
      user.id,
    )
    return { token, player: this.profile(user) }
  }
  logout(actor: Actor | undefined) {
    if (actor) this.db.run('DELETE FROM sessions WHERE hash=?', actor.session)
  }
  async signIn(input: unknown, ip: string, agent: Agent) {
    const { login, password } = signin.parse(input)
    const handle = normalizeCallsign(login)
    this.limits.take('access:' + ip, 25, 5 * minute)
    this.limits.take('name:' + digest(handle), 10, 5 * minute)
    const lookup = 'SELECT id,name,salt,password FROM accounts WHERE handle=? OR email=?'
    const account = this.db.one<Account>(lookup, handle, handle)
    // Use the same work factor and response for unknown and mistyped accounts.
    const value = await this.hash(password, account?.salt ?? this.dummy)
    if (
      !account ||
      !timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(account.password, 'hex')) ||
      this.db.one<Account>(lookup, handle, handle)?.password !== account.password
    )
      throw new Problem('Incorrect name, email or password.', 401)
    return this.login(account, agent)
  }
  private async send(
    key: string,
    address: string,
    kind: Challenge['kind'],
    name: string,
    salt: string,
    hash: string,
  ): Promise<CodeRequest> {
    if (!this.mail) throw new Problem('The server owner needs to set up email delivery first.', 503)
    const now = this.now()
    const previous = this.db.one<Pick<Challenge, 'hash' | 'created'>>(latestChallenge, address, kind)
    if (previous && now - previous.created < minute)
      throw new Problem('Wait a minute before requesting another code.', 429)
    const exists = !!this.db.one('SELECT id FROM accounts WHERE email=?', address)
    const digits = kind === 'reset' ? resetCodeLength : registrationCodeLength
    const pin = String(randomInt(10 ** digits)).padStart(digits, '0')
    const deliver = kind === 'register' ? !exists : exists
    const codeDigest = deliver ? checkCode(key, pin) : secret()
    this.db.atomic(() => {
      // Leave a delivered challenge usable while the SMTP request is in flight.
      // On failure, only the new hash is withdrawn. A successful verification
      // consumes every outstanding challenge for the address.
      this.db.run('DELETE FROM challenges WHERE expires<=?', now)
      this.db.run(
        'INSERT INTO challenges(hash,kind,email,name,salt,password,code,created,expires) VALUES(?,?,?,?,?,?,?,?,?)',
        digest(key),
        kind,
        address,
        name,
        salt,
        hash,
        codeDigest,
        now,
        now + challengeLife,
      )
    })
    const action =
      kind === 'register' ? 'finish creating your Beezers account' : 'reset your Beezers password'
    const text = deliver
      ? 'Use ' + pin + ' to ' + action + '. It expires in 10 minutes. Never share this code.'
      : exists
        ? 'This email is already registered with Beezers. Sign in or request a password reset.'
        : 'There is no Beezers account for this email address. You can create one on the sign-in screen.'
    try {
      await this.mail.send(
        address,
        deliver ? 'Your Beezers verification code' : 'Beezers account request',
        text + '\n\nIf you did not request this, you can ignore this email.',
        deliver ? { mode: kind, code: pin } : { mode: exists ? 'exists' : 'missing' },
      )
    } catch {
      this.db.run('DELETE FROM challenges WHERE hash=?', digest(key))
      throw new Problem('Could not deliver a code. Try again later.', 503)
    }
    const active = this.db.atomic(() => {
      const elapsed = Math.max(0, this.now() - now)
      const latest = this.db.one<Pick<Challenge, 'hash'>>(latestChallenge, address, kind)
      if (elapsed >= challengeLife || latest?.hash !== digest(key)) {
        this.db.run('DELETE FROM challenges WHERE hash=?', digest(key))
        return null
      }
      this.db.run('DELETE FROM challenges WHERE email=? AND kind=? AND hash<>?', address, kind, latest.hash)
      if (kind === 'reset')
        this.db.run("DELETE FROM challenges WHERE email=? AND kind='reset-ready'", address)
      return {
        challenge: key,
        validFor: Math.floor((challengeLife - elapsed) / 1000),
        resendIn: Math.max(0, Math.ceil((minute - elapsed) / 1000)),
      }
    })
    if (!active)
      throw new Problem('This verification request has ended. Check your account or request a new code.', 409)
    return active
  }
  async request(input: unknown, ip: string, kind: Challenge['kind']) {
    const data = kind === 'register' ? { ...join.parse(input), kind } : { ...beginReset.parse(input), kind }
    this.limits.take('mail:' + ip, 12, 15 * minute)
    this.limits.take('address:' + digest(data.email), 5, 30 * minute)
    if (data.kind === 'register') {
      const claiming = this.checkClaim(data.name, data.email)
      if (claiming) data.name = this.claim!.name
      if (this.find(data.name) || reserved.test(data.name))
        throw new Problem('That name is reserved. Try another name or sign in.', 409)
      const salt = secret()
      const hash = await this.hash(data.password, salt)
      return this.send(secret(), data.email, kind, data.name, salt, hash)
    }
    return this.send(secret(), data.email, 'reset', '', '', '')
  }
  resend(input: unknown, ip: string) {
    const key = z.strictObject({ challenge }).parse(input).challenge
    this.limits.take('mail:' + ip, 12, 15 * minute)
    const row = this.db.one<Challenge>(
      "SELECT * FROM challenges WHERE hash=? AND kind IN ('register','reset') AND expires>?",
      digest(key),
      this.now(),
    )
    if (!row) throw new Problem('Request another code. This one has expired.')
    this.limits.take('address:' + digest(row.email), 5, 30 * minute)
    return this.send(secret(), row.email, row.kind, row.name, row.salt, row.password)
  }
  private validated(key: string, value: string, kind: Challenge['kind']) {
    const row = this.db.one<Challenge>(
      'SELECT * FROM challenges WHERE hash=? AND kind=? AND expires>? AND attempts<5',
      digest(key),
      kind,
      this.now(),
    )
    const actual = checkCode(key, value)
    if (
      !row ||
      actual.length !== row.code.length ||
      !timingSafeEqual(Buffer.from(actual), Buffer.from(row.code))
    ) {
      if (row) this.db.run('UPDATE challenges SET attempts=attempts+1 WHERE hash=?', row.hash)
      throw new Problem('Invalid or expired code. Request another after five attempts.')
    }
    return row
  }
  finishRegistration(input: unknown, ip: string, agent: Agent) {
    this.limits.take('verify:' + ip, 30, 10 * minute)
    const data = verify.parse(input)
    const entry = this.validated(data.challenge, data.code, 'register')
    return this.db.atomic(() => {
      const used = this.db.run(
        "DELETE FROM challenges WHERE hash=? AND kind='register' AND expires>? AND attempts<5",
        entry.hash,
        this.now(),
      )
      if (!used.changes) throw new Problem('That code is no longer valid.')
      const owner = this.checkClaim(entry.name, entry.email)
      if (this.db.one('SELECT 1 FROM accounts WHERE email=?', entry.email) || this.find(entry.name))
        throw new Problem('That name or email was just registered. Sign in or try another.', 409)
      const user = { name: owner ? this.claim!.name : entry.name, id: id() }
      this.db.run(
        'INSERT INTO accounts VALUES(?,?,?,?,?,?,?)',
        user.id,
        user.name,
        normalizeCallsign(user.name),
        entry.email,
        entry.salt,
        entry.password,
        this.now(),
      )
      if (owner) this.db.run('INSERT INTO site_owner(slot,user) VALUES (1,?)', user.id)
      this.db.run('DELETE FROM challenges WHERE email=?', entry.email)
      return this.login(user, agent)
    })
  }
  verifyReset(input: unknown, ip: string): VerifiedReset {
    this.limits.take('verify:' + ip, 30, 10 * minute)
    const data = verifyReset.parse(input)
    const entry = this.validated(data.challenge, data.code, 'reset')
    // Exchange the code for a one-use password change. Neither the original
    // challenge nor the reset token can be reused to verify or resend mail.
    const resetToken = secret()
    const now = this.now()
    const changed = this.db.run(
      "UPDATE challenges SET kind='reset-ready',hash=?,code='',expires=? WHERE hash=? AND kind='reset' AND expires>? AND attempts<5",
      digest(resetToken),
      now + challengeLife,
      entry.hash,
      now,
    )
    if (!changed.changes) throw new Problem('That code is no longer valid. Request another code.')
    return { resetToken, validFor: challengeLife / 1000 }
  }
  async resetPassword(input: unknown, ip: string) {
    this.limits.take('verify:' + ip, 30, 10 * minute)
    const { resetToken, password } = reset.parse(input)
    const hash = digest(resetToken)
    const entry = this.db.one<{ id: string; email: string }>(
      "SELECT a.id,a.email FROM challenges c JOIN accounts a ON a.email=c.email WHERE c.hash=? AND c.kind='reset-ready' AND c.expires>?",
      hash,
      this.now(),
    )
    const expired = new Problem('This password reset has expired. Request a new code.', 410)
    if (!entry) throw expired
    const salt = secret()
    const replacement = await this.hash(password, salt)
    this.db.atomic(() => {
      // Recheck after hashing. Another reset or a newly delivered code may
      // have consumed the grant while this request was awaiting scrypt.
      const used = this.db.run(
        "DELETE FROM challenges WHERE hash=? AND kind='reset-ready' AND expires>?",
        hash,
        this.now(),
      )
      if (!used.changes) throw expired
      this.db.run('UPDATE accounts SET password=?,salt=? WHERE id=?', replacement, salt, entry.id)
      this.db.run('DELETE FROM sessions WHERE user=?', entry.id)
      this.db.run('DELETE FROM challenges WHERE email=?', entry.email)
    })
  }
}
