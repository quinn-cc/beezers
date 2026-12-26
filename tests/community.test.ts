import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join as file } from 'node:path'
import { tmpdir } from 'node:os'
import { request } from 'node:http'
import { SMTPServer } from 'smtp-server'
import { setup, pilot } from './network-fixture.js'
import { catalog } from './fixture.js'
import { smtp, type Delivery } from '../src/server/community/mail.js'
import { Portal } from '../src/server/community/portal.js'
import { accountFixture as fixture, password } from './account-fixture.js'
const sender = 'no-reply@beezers.test'
test('email verification reserves names only after confirmation and rejects reuse, expired codes and cross-site requests', async (t) => {
  const { host, call, inbox, join, advance } = await fixture()
  t.after(() => host.close())
  const user = { name: 'Nimble', email: 'pilot@beezers.test', password }
  assert.equal((await call('register', user, '', { Origin: 'https://example.invalid' })).status, 403)
  assert.equal((await call('register', { ...user, password: 'short' })).status, 400)
  const a = await call('register', user)
  assert.equal(a.status, 200, JSON.stringify(a.data))
  assert.equal(a.data.digits, 6)
  const challenge = a.data.challenge
  assert(!JSON.stringify(a.data).includes(user.email))
  assert.equal((await call('login', { login: user.name, password })).status, 401)
  assert.equal((await call('resend', { challenge })).status, 429)
  const guest = await join({ ...pilot, name: user.name })
  await guest.next('welcome')
  const code = inbox.get(user.email)
  assert.match(code ?? '', /^\d{6}$/)
  assert.equal((await call('verify', { challenge, code: '12345678' })).status, 400)
  const accepted = await call('verify', { challenge, code })
  assert.match(accepted.key, /HttpOnly; SameSite=Strict/)
  assert.equal(accepted.status, 200)
  assert.equal((await call('verify', { challenge, code })).status, 400)
  assert.match((await guest.next('depart')).reason, /registered/)
  assert.equal((await call('register', { ...user, name: 'NIMBLE' })).status, 409)
  const attacker = await join({ ...pilot, name: 'ＮIMBLE' })
  assert.match((await attacker.next('error')).message, /registered/)
  const bearer = (
    await call('login', { login: 'nImBle', password }, '', { 'X-Beezers-Native': '1', Origin: '' })
  ).data.token
  assert.match(bearer, /^[\w-]{43}$/)
  const state = await call('session', undefined, '', {
    'X-Beezers-Native': '1',
    Authorization: 'Bearer ' + bearer,
  })
  assert.equal(state.data.player.name, user.name)
  assert.equal(
    (
      await call('community/groups', undefined, '', {
        'X-Beezers-Native': '1',
        Authorization: 'Bearer ' + bearer,
      })
    ).status,
    403,
  )
  const f = await call('forgot', { email: user.email })
  const pin = inbox.get(user.email)
  assert.match(pin ?? '', /^\d{6}$/)
  const bad = pin === '000000' ? '111111' : '000000'
  for (let i = 0; i < 5; i++)
    assert.equal((await call('verify-reset', { challenge: f.data.challenge, code: bad })).status, 400)
  assert.equal((await call('verify-reset', { challenge: f.data.challenge, code: pin })).status, 400)
  advance(61000)
  const next = await call('resend', { challenge: f.data.challenge })
  assert.equal(next.status, 200)
  const credentials = { challenge: next.data.challenge, code: inbox.get(user.email) }
  assert.match(credentials.code ?? '', /^\d{6}$/)
  assert.equal((await call('reset', { ...credentials, password })).status, 400)
  const verified = await call('verify-reset', credentials)
  assert.equal(verified.status, 200)
  assert.equal(verified.key, '')
  assert.equal(verified.data.validFor, 600)
  const { resetToken } = verified.data
  assert.match(resetToken, /^[\w-]{43}$/)
  assert.notEqual(resetToken, credentials.challenge)
  assert.equal((await call('verify-reset', credentials)).status, 400)
  assert.equal((await call('resend', { challenge: resetToken })).status, 400)
  const change = { resetToken, password: password + '!', confirmPassword: password + '!' }
  assert.equal((await call('reset', { ...change, resetToken: credentials.challenge })).status, 410)
  assert.equal((await call('reset', { resetToken, password })).status, 400)
  const mismatch = await call('reset', { ...change, confirmPassword: password })
  assert.equal(mismatch.status, 400)
  assert.match(mismatch.data.error, /do not match/)
  assert.equal((await call('reset', { resetToken, password: 'tiny', confirmPassword: 'tiny' })).status, 400)
  assert.equal((await call('session', undefined, accepted.cookie)).data.player.name, user.name)
  const updated = await call('reset', change)
  assert.equal(updated.status, 200)
  assert.equal(updated.key, '')
  assert.equal((await call('reset', change)).status, 410)
  assert.equal((await call('session', undefined, accepted.cookie)).data.player, null)
  assert.equal(
    (await call('session', undefined, '', { 'X-Beezers-Native': '1', Authorization: 'Bearer ' + bearer }))
      .data.player,
    null,
  )
  assert.equal((await call('login', { login: user.email, password })).status, 401)
  const login = await call('login', { login: user.email, password: password + '!' })
  assert.equal(login.status, 200)
  await call('logout', {}, login.cookie)
  assert.equal((await call('session', undefined, login.cookie)).data.player, null)
  const another = await call('register', { ...user, email: 'other@beezers.test', name: 'DriverTwo' })
  advance(11 * 60000)
  assert.equal(
    (await call('verify', { challenge: another.data.challenge, code: inbox.get('other@beezers.test') }))
      .status,
    400,
  )
})
test('shared admin groups require consent on both sides and revoke live match rights immediately', async (t) => {
  const { host, call, join, register } = await fixture()
  t.after(() => host.close())
  const owner = await register('Maker')
  const user = await register('Fractal')
  const hoster = await register('Rivers')
  const change = (cookie: string, body?: object) => call('community/groups', body, cookie)
  const group = (await change(owner, { action: 'create', name: 'Night Crew', role: 'admin' })).data[0].id
  assert.equal((await change(user, { action: 'invite', group, name: 'Maker', link: 'operator' })).status, 403)
  assert.equal(
    (await change(owner, { action: 'invite', group, name: 'Fractal', link: 'member' })).status,
    200,
  )
  assert.equal(
    (await change(owner, { action: 'invite', group, name: 'Rivers', link: 'operator' })).status,
    200,
  )
  assert.equal((await change(hoster, { action: 'use', group, enabled: true, restrict: false })).status, 403)
  assert.deepEqual((await change(user)).data[0].players, [])
  await change(hoster, { action: 'answer', group, link: 'operator', accept: true })
  const game = await join({ ...pilot, action: 'create', rules: { ...catalog.defaults, fill: 0 } }, hoster)
  const welcome = await game.next('welcome')
  const member = await join({ ...pilot, action: 'join', name: 'SomebodyElse', code: welcome.code }, user)
  const here = await member.next('welcome')
  assert.equal(here.console?.level, 'player')
  assert(here.frame.pilots.some((p) => p.name === 'Fractal'))
  assert(!JSON.stringify(here).includes('beezers.test'))
  await change(user, { action: 'answer', group, link: 'member', accept: true })
  const room = host.rooms.rooms.get(welcome.code)!
  const target = [...room.clients].find((p) => p.id === here.id)!
  assert.equal(room.control.rank(target), 'player')
  await change(hoster, { action: 'use', group, enabled: true, restrict: true })
  assert.equal((await member.next('commands', (p) => p.level === 'admin')).level, 'admin')
  assert.equal(room.control.rank(target), 'admin')
  const outside = await join({ ...pilot, action: 'join', code: welcome.code })
  assert.match((await outside.next('error')).message, /members/)
  assert.equal((await change(user, { action: 'delete', group })).status, 403)
  // The server must release the seat even when the departing client has
  // not yet read the close frame. Otherwise an immediate reconnect races
  // the old socket and can incorrectly report "already in this room".
  member.socket.pause()
  try {
    await change(owner, { action: 'remove', group, link: 'member', name: 'Fractal' })
    assert.equal(room.clients.has(target), false)
    assert.ok(!room.match.player(here.id))
  } finally {
    member.socket.resume()
  }
  assert.equal((await member.next('commands', (p) => p.level === 'player')).level, 'player')
  assert.equal(room.control.rank(target), 'player')
  assert.match((await member.next('depart')).reason, /group membership/)
  assert.equal(
    (await change(owner, { action: 'remove', group, link: 'operator', name: 'Rivers' })).status,
    200,
  )
  assert.equal(room.membersOnly, false)
  const again = await join({ ...pilot, action: 'join', code: welcome.code }, user)
  await again.next('welcome')
  await call('logout', {}, user)
  assert.match((await again.next('depart')).reason, /sign-in/)
})
test('forum boundaries, topic locks, password storage and persistent sign-in survive a host restart', async () => {
  const dir = mkdtempSync(file(tmpdir(), 'beezers-accounts-')),
    database = file(dir, 'community.sqlite')
  const f = await fixture(database)
  try {
    const user = await f.register('Raven')
    const reply = await f.register('Eagle')
    const write = (cookie: string, data: object) => f.call('community/forum', data, cookie)
    const body = { action: 'new', title: 'How to join?', body: 'Is the <example> group open?' }
    assert.equal((await write('', body)).status, 401)
    const topic = (await write(user, body)).data.topic
    await write(reply, { action: 'reply', topic, body: 'Yes, on Friday.' })
    const page = (await f.call('community/forum?topic=' + topic)).data
    assert.equal(page.topic.replies, 1)
    assert.equal(page.posts[0].body, body.body)
    assert.equal((await write(reply, { action: 'remove', post: page.posts[0].id })).status, 403)
    assert.equal((await write(reply, { action: 'lock', topic, locked: true })).status, 403)
    assert.equal((await write(user, { action: 'lock', topic, locked: true })).status, 200)
    assert.equal((await write(reply, { action: 'reply', topic, body: 'Later' })).status, 403)
    assert.equal((await write(reply, { action: 'remove', post: page.posts[1].id })).status, 200)
    assert.equal((await f.call('community/forum?topic=' + topic)).data.posts[1].body, '')
    const session = user.split('=')[1]
    const db = f.host.community!.accounts.db
    const row = db.one<{ password: string }>('SELECT password FROM accounts WHERE handle=?', 'raven')!
    assert.match(row.password, /^[0-9a-f]{128}$/)
    const moderator = f.host.community!.accounts.find('Eagle')!.id
    await f.host.close()
    const fileBytes = readFileSync(database)
    assert(!fileBytes.includes(password))
    assert(!fileBytes.includes(session))
    const reopened = new Portal({ database, ownerId: moderator })
    try {
      assert.equal(reopened.accounts.describe(session, 'web')?.name, 'Raven')
      assert.equal(reopened.forum.list(undefined, 0).topics[0].title, body.title)
      const controller = reopened.accounts.describe(reply.split('=')[1], 'web')!
      const poster = reopened.accounts.describe(session, 'web')!
      reopened.forum.change(controller, { action: 'lock', topic, locked: true })
      assert.equal(reopened.forum.read(topic, 0, controller).moderator, true)
      assert.throws(
        () => reopened.forum.change(poster, { action: 'lock', topic, locked: false }),
        /moderator/,
      )
      reopened.forum.change(controller, { action: 'lock', topic, locked: false })
      assert.equal(reopened.forum.read(topic, 0).topic.locked, 0)
    } finally {
      await reopened.close()
    }
  } finally {
    if (f.host.server.listening) await f.host.close()
    rmSync(dir, { force: true, recursive: true })
  }
})
test('verification is sent over real SMTP to a loopback test mailbox', async (t) => {
  let message = ''
  const mailbox = new SMTPServer({
    disabledCommands: ['AUTH', 'STARTTLS'],
    logger: false,
    onData(stream, _s, done) {
      stream.on('data', (b) => {
        message += b.toString()
      })
      stream.on('end', () => done())
    },
  })
  await new Promise<void>((resolve) => mailbox.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise<void>((resolve) => mailbox.close(resolve)))
  const address = (mailbox as unknown as { server: import('node:net').Server }).server.address()
  assert(address && typeof address === 'object')
  const delivery = smtp({ host: '127.0.0.1', port: address.port, from: sender, testLocal: true })
  const portal = new Portal({ database: ':memory:', delivery })
  t.after(() => portal.close())
  const request = await portal.accounts.request(
    { email: 'test@beezers.test', password, name: 'MailTest' },
    '127.0.0.1',
    'register',
  )
  const pin = message.match(/^Use (\d{6}) to /m)?.[1]
  assert(pin)
  assert(!message.includes(password))
  const result = portal.accounts.finishRegistration(
    { challenge: request.challenge, code: pin },
    '127.0.0.1',
    'web',
  )
  assert.equal(result.player.name, 'MailTest')
})
test('only a trusted proxy serving the configured HTTPS origin can create production sessions', async (t) => {
  const delivery: Delivery = { kind: 'smtp', send: async () => {} }
  const origin = 'https://play.example.test'
  assert.throws(
    () => new Portal({ database: ':memory:', origin, delivery: { kind: 'local', send: async () => {} } }),
    /test mail/,
  )
  assert.throws(
    () => new Portal({ database: ':memory:', origin: 'http://play.example.test', delivery }),
    /HTTPS/,
  )
  const site = await setup({ community: { database: ':memory:', origin, proxy: '127.0.0.1', delivery } })
  const other = await setup({ community: { database: ':memory:', origin, proxy: '192.0.2.4', delivery } })
  t.after(async () => {
    await site.host.close()
    await other.host.close()
  })
  const check = (base: string, host = 'play.example.test', proto = 'https') =>
    new Promise<boolean>((resolve, reject) => {
      const incoming = request(
        base + '/api/account/session',
        { headers: { Host: host, 'X-Forwarded-Proto': proto, 'X-Real-IP': '192.0.2.42' } },
        (res) => {
          let value = ''
          res.setEncoding('utf8').on('data', (chunk) => (value += chunk))
          res.on('end', () => resolve(JSON.parse(value).secure))
        },
      )
      incoming.on('error', reject)
      incoming.end()
    })
  assert.equal(await check(site.base), true)
  assert.equal(await check(other.base), false)
  assert.equal(await check(site.base, 'unrelated.example.test'), false)
  assert.equal(await check(site.base, 'play.example.test', 'http'), false)
})
test('a failed replacement message keeps the original code usable only until a new one is delivered', async (t) => {
  let now = 0,
    code = '',
    fail = false
  const portal = new Portal({
    database: ':memory:',
    now: () => now,
    delivery: {
      kind: 'smtp',
      async send(_address, _subject, text) {
        now += 2500
        if (fail) throw Error('Service unavailable')
        code = text.match(/\b\d{6}\b/)?.[0] ?? ''
      },
    },
  })
  t.after(() => portal.close())
  const auth = portal.accounts,
    ip = '127.0.0.1'
  const first = await auth.request({ name: 'Rowan', email: 'rowan@example.test', password }, ip, 'register')
  assert.equal(first.validFor, 597)
  const original = code
  now += 60000
  fail = true
  await assert.rejects(auth.resend({ challenge: first.challenge }, ip), /deliver/)
  const stillActive = auth.finishRegistration({ challenge: first.challenge, code: original }, ip, 'native')
  assert.equal(stillActive.player.name, 'Rowan')
  fail = false
  const reset = await auth.request({ email: 'rowan@example.test' }, ip, 'reset')
  const pin = code
  now += 60000
  const replacement = await auth.resend({ challenge: reset.challenge }, ip)
  assert.throws(() => auth.verifyReset({ challenge: reset.challenge, code: pin }, ip), /expired/)
  const { resetToken } = auth.verifyReset({ challenge: replacement.challenge, code }, ip)
  await auth.resetPassword({ resetToken, password, confirmPassword: password }, ip)
  assert.equal(auth.describe(stillActive.token, 'native'), undefined)
})
test('only the exact reserved name and verified address can claim ownership and grant live public admin rights', async (t) => {
  const dir = mkdtempSync(file(tmpdir(), 'beezers-owner-test-'))
  const db = file(dir, 'accounts.sqlite')
  const claim = { name: 'Captain', email: 'claimant@beezers.test' }
  const f = await fixture(db, claim)
  t.after(async () => {
    if (f.host.server.listening) await f.host.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const { join, call, register, host } = f
  const reserved = await join({ ...pilot, name: 'cAPTAIN' })
  assert.match((await reserved.next('error')).message, /registered|reserved/i)
  const extra = await register('Mariner')
  const state = await call('session', undefined, extra)
  assert.equal(state.data.player.role, undefined)
  for (const data of [
    { ...claim, email: 'fake@beezers.test' },
    { ...claim, name: 'Someone' },
  ]) {
    assert.equal((await call('register', { ...data, password })).status, 409)
  }
  assert.equal((await call('community/admins', undefined, extra)).status, 403)
  const pending = await call('register', { name: 'Captain', email: claim.email.toUpperCase(), password })
  assert.equal(pending.status, 200)
  const { challenge } = pending.data
  const code = f.inbox.get(claim.email)
  assert.ok(code)
  const wrong = (code[0] === '2' ? '1' : '2') + code.slice(1)
  assert.notEqual((await call('verify', { challenge, code: wrong })).status, 200)
  assert.ok(!host.community!.owner)
  const result = await call('verify', { challenge, code })
  assert.equal(result.status, 200)
  assert.equal(result.data.player.role, 'owner')
  const owner = result.cookie
  const admin = async (name: string, grant: boolean) => call('community/admins', { name, grant }, owner)
  assert.equal((await admin('Captain', false)).status, 409)
  assert.equal((await admin('Other', true)).status, 404)
  const j = await join(pilot, extra)
  const hello = await j.next('welcome')
  const room = host.rooms.rooms.get(hello.code)!
  const badge = () => room.match.player(hello.id)?.badge
  assert.equal(badge(), '+')
  assert.equal((await admin('mariner', true)).status, 200)
  await j.next('commands', (v) => v.level === 'admin')
  assert.equal(badge(), '@')
  assert.equal((await call('community/forum', undefined, extra)).data.moderator, true)
  assert.equal((await call('community/admins', { name: 'Captain', grant: false }, extra)).status, 403)
  const list = await call('community/admins', undefined, owner)
  assert.equal(list.data.admins[0].name, 'Mariner')
  assert.ok(!JSON.stringify(list).includes(claim.email))
  const creator = await join({
    ...pilot,
    action: 'create',
    name: 'PrivateGuest',
    rules: { ...catalog.defaults, fill: 0 },
  })
  const created = await creator.next('welcome')
  const guest = await join({ ...pilot, action: 'join', code: created.code }, extra)
  const privateUser = await guest.next('welcome')
  assert.equal(privateUser.console?.level, 'player')
  assert.equal(privateUser.frame.pilots.find((p) => p.id === privateUser.id)?.badge, '+')
  assert.equal((await admin('Mariner', false)).status, 200)
  await j.next('commands', (v) => v.level === 'player')
  assert.equal(badge(), '+')
  assert.equal((await call('community/forum', undefined, extra)).data.moderator, false)
  const id = host.community!.owner
  await host.close()
  // The Compose deployment sets an unconfigured owner override to an empty string.
  const reopened = new Portal({ database: db, ownerRegistration: claim, ownerId: '' })
  try {
    assert.equal(reopened.owner, id)
    assert.ok(reopened.accounts.isAdmin(id!))
  } finally {
    await reopened.close()
  }
  assert.throws(
    () => new Portal({ database: db, ownerRegistration: { name: 'Mariner', email: 'mariner@beezers.test' } }),
    /conflict|registered/i,
  )
})

test('status signs cannot be spoofed by a guest or an unverified account', async (t) => {
  const { host, join, call } = await fixture()
  t.after(() => host.close())
  for (const name of ['+Eva', '@Host']) {
    const player = await join({ ...pilot, name })
    assert.ok((await player.next('error')).message)
    const start = await call('register', { name, email: 'hello@beezers.test', password })
    assert.equal(start.status, 400)
  }
})

test('a site without Stripe keys never opens a checkout and rejects native requests', async (t) => {
  const { host, call } = await fixture()
  t.after(() => host.close())
  const opt = await call('community/support')
  assert.deepEqual(opt.data, { enabled: false, test: false })
  assert.equal((await call('community/support', { op: 'checkout', amount: 10 })).status, 503)
  assert.equal((await call('community/support', undefined, '', { 'X-Beezers-Native': '1' })).status, 403)
})
test('feedback distinguishes public bug reports and feature requests and reserves status changes for site admins', async (t) => {
  const { host, base, call, register } = await fixture(':memory:', {
    name: 'Robin',
    email: 'robin@beezers.test',
  })
  t.after(() => host.close())
  for (const [path, page] of [
    ['feedback', 'feedback'],
    ['bugs', 'feedback/bug'],
    ['suggest', 'feedback/feature'],
  ]) {
    const r = await fetch(base + '/' + path, { redirect: 'manual' })
    assert.equal(r.headers.get('location'), '/community/#' + page)
  }
  const admin = await register('Robin')
  const pilot = await register('Wren')
  const write = (body: object, cookie = pilot) => call('community/forum', body, cookie)
  const report = {
    action: 'new',
    title: 'Treads flicker at 100% zoom',
    body: 'Look down while turning <left>.',
    feedback: { kind: 'bug', platform: 'Linux', version: '2.4.1' },
  }
  assert.equal((await write(report, '')).status, 401)
  for (const feedback of [
    { kind: 'bug' },
    { ...report.feedback, status: 'Closed' },
    { kind: 'test' },
    { kind: 'feature', version: '5' },
    { ...report.feedback, platform: 'Unknown' },
  ]) {
    assert.equal((await write({ ...report, feedback })).status, 400)
  }
  const ticket = (await write(report)).data.topic
  const idea = (
    await write({
      action: 'new',
      title: 'Share team routes',
      body: 'Draw on the map',
      feedback: { kind: 'feature' },
    })
  ).data.topic
  const regular = (await write({ action: 'new', title: 'Normal topic', body: 'Message' })).data.topic
  assert.deepEqual(
    (await call('community/forum')).data.topics.map((t: { id: string }) => t.id),
    [regular],
  )
  const publicList = (await call('community/feedback')).data
  assert.equal(publicList.topics.length, 2)
  assert.equal(publicList.topics[0].id, idea)
  assert.equal(publicList.topics[1].status, 'Open')
  assert.equal(publicList.topics[1].platform, 'Linux')
  assert.doesNotMatch(JSON.stringify(publicList), /beezers.test|private|password/)
  assert.equal((await call('community/feedback?kind=bug&q=100%25%20ZOOM')).data.topics[0].id, ticket)
  assert.equal((await call('community/feedback?q=%25')).data.topics.length, 1)
  assert.equal((await call('community/feedback?kind=feature&q=treads')).data.topics.length, 0)
  assert.equal((await call('community/feedback?status=fake')).status, 400)
  assert.equal((await call('community/feedback?q=' + 'a'.repeat(91))).status, 400)
  assert.equal((await call('community/feedback?page=1')).data.topics.length, 0)
  const status = { action: 'status', topic: ticket, status: 'In progress' }
  assert.equal((await write(status)).status, 403)
  assert.equal((await write({ ...status, topic: regular }, admin)).status, 404)
  assert.equal((await write({ ...status, status: 'Invalid' }, admin)).status, 400)
  assert.equal((await write(status, admin)).status, 200)
  assert.equal((await write({ action: 'reply', topic: ticket, body: 'Same here.' })).status, 200)
  const thread = (await call('community/forum?topic=' + ticket)).data
  assert.equal(thread.topic.status, 'In progress')
  assert.equal(thread.topic.version, '2.4.1')
  assert.equal(thread.topic.replies, 1)
  assert.equal(thread.posts[0].body, report.body)
  assert.equal(thread.posts[1].body, 'Same here.')
  assert.equal((await call('community/feedback?status=Open')).data.topics.length, 1)
  assert.equal((await call('community/feedback?status=In%20progress')).data.topics[0].id, ticket)
})

test('verified resets expire, are superseded by fresh mail and cannot be used concurrently', async (t) => {
  const { host, call, inbox, register, advance } = await fixture()
  t.after(() => host.close())
  const old = await register('Gull')
  const email = 'gull@beezers.test'
  async function verified() {
    const request = await call('forgot', { email })
    assert.equal(request.status, 200)
    const result = await call('verify-reset', { challenge: request.data.challenge, code: inbox.get(email) })
    assert.equal(result.status, 200)
    return { resetToken: result.data.resetToken, password, confirmPassword: password }
  }
  const expired = await verified()
  advance(600000)
  assert.equal((await call('reset', expired)).status, 410)
  const replaced = await verified()
  advance(61000)
  const current = await verified()
  assert.equal((await call('reset', replaced)).status, 410)
  assert.equal((await call('session', undefined, old)).data.player.name, 'Gull')
  const results = await Promise.all([call('reset', current), call('reset', current)])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 410])
})
