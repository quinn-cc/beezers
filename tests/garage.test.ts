import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join as path } from 'node:path'
import { test, type TestContext } from 'node:test'
import { openGarageSite, signIn, type AccountEndpoint } from '../native/src/signin.js'
import { sessionEnded } from '../src/shared/community.js'
import {
  botTank,
  canDrive,
  checkoutSite,
  pilotModel,
  starterModel,
  supporterTanks,
  tankPrice,
  tankSite,
  type GarageState,
} from '../src/shared/garage.js'
import { applyMods, compileMod } from '../src/shared/mods.js'
import { accountFixture, password } from './account-fixture.js'
import { catalog, game, place, step } from './fixture.js'
import { pilot } from './network-fixture.js'
import { stripeFixture } from './stripe-fixture.js'

const starter = starterModel(catalog.models)
const model = 'monarch'
const checkout = { op: 'checkout', model }
const check = { op: 'check', model }
const receipt = 'community/tank-receipt'

async function garage(t: TestContext) {
  const stripe = stripeFixture()
  const f = await accountFixture(':memory:', undefined, stripe.support)
  t.after(() => f.host.close())
  const buyer = await f.register('Juniper')
  const state = async (cookie = buyer): Promise<GarageState> =>
    (await f.call('session', undefined, cookie)).data.garage
  const buy = async (cookie = buyer) => {
    const response = await f.call('garage', checkout, cookie)
    assert.equal(response.status, 200)
    assert.deepEqual(response.data, { status: 'checkout', url: stripe.latest().url })
    return stripe.latest()
  }
  return { ...f, buyer, stripe, state, buy }
}

test('every bot gets Sentry and neither players nor mods can claim it', () => {
  const { g, a } = game({ capacity: 8, fill: 6 })
  g.fill()
  const bots = g.frame.pilots.filter((p) => p.bot)
  assert.ok(bots.length >= 4)
  assert.ok(bots.every((p) => p.model === botTank.id && pilotModel(g.catalog, p, '') === botTank))
  const bot = g.addBot('auto', 'Auto')
  assert.equal(bot.model, botTank.id)
  assert.equal(Object.hasOwn(catalog.models, botTank.id), false)
  assert.equal(canDrive(botTank.id, [botTank.id]), false)
  assert.throws(() => g.add('human', 'Human', '', botTank.id), /valid model/)
  const { pack } = compileMod({
    api: 1,
    id: 'testbot',
    name: 'Test',
    author: 'Test',
    version: '1.0.0',
    description: 'Test',
    models: [botTank],
  })
  assert.throws(() => applyMods(catalog, [pack]), /reserved for bots/)
  const styled = {
    ...catalog,
    flags: {
      ...catalog.flags,
      style: { ...catalog.flags.wings, appearance: { ...catalog.flags.wings.appearance!, model: 'badger' } },
    },
  }
  assert.equal(pilotModel(styled, bot, 'style'), botTank)
  assert.equal(pilotModel(styled, a, 'style'), catalog.models.badger)
})

test('exactly one free chassis and four cosmetic offers share movement, shot origins and hit boundaries', () => {
  assert.equal(starter, 'comet')
  assert.deepEqual(
    Object.keys(catalog.models).filter((id) => canDrive(id)),
    [starter],
  )
  assert.deepEqual(supporterTanks.map(tankPrice), ['$5', '$10', '$20', '$100'])
  function drive(id: string) {
    const { a, g } = game()
    a.model = id
    step(g, 16, a, { drive: 1, turn: 0.4 })
    step(g, 1, a, { jump: true, fire: true })
    assert.equal(g.frame.shots.length, 1)
    return { pilot: { ...a, model: starter }, shot: g.frame.shots[0] }
  }
  function hits(id: string) {
    return [0, 3, 4, 4.3, 5].map((x) => {
      const { a, b, g } = game()
      b.model = id
      place(b, x, -12)
      g.combat.fire(a)
      step(g, 20)
      return b.hp === 0
    })
  }
  const free = drive(starter)
  const target = hits(starter)
  assert.deepEqual(drive(botTank.id), free)
  assert.deepEqual(hits(botTank.id), target)
  assert.ok(target.includes(true) && target.includes(false))
  for (const offer of supporterTanks) {
    assert.equal(catalog.models[offer.model].name, offer.name)
    assert.ok(canDrive(offer.model, [offer.model]))
    assert.deepEqual(drive(offer.model), free)
    assert.deepEqual(hits(offer.model), target)
  }
})

test('checkout only accepts a signed-in buyer and the server sets every USD price, order and return URL', async (t) => {
  const { stripe, buyer, call, state } = await garage(t)
  assert.deepEqual(await state(''), { enabled: true, test: true, owned: [] })
  assert.equal((await call('garage', checkout)).status, 401)
  assert.equal((await call('garage', checkout, buyer, { Origin: 'https://elsewhere.test' })).status, 403)
  assert.equal((await call('garage', { ...checkout, pilot: 'DifferentPilot' }, buyer)).status, 409)
  for (const extra of [
    { model: starter },
    { model: 'fake' },
    { amount: 100 },
    { user: 'other' },
    { owned: true },
  ])
    assert.equal((await call('garage', { ...checkout, ...extra }, buyer)).status, 400)
  assert.equal(stripe.requests.length, 0)
  for (const offer of supporterTanks) {
    const result = await call('garage', { ...checkout, model: offer.model, pilot: 'Juniper' }, buyer)
    const session = stripe.latest()
    assert.deepEqual(result.data, { status: 'checkout', url: session.url })
    const { key, method, form } = stripe.requests.at(-1)!
    const order = session.metadata.order
    assert.equal(method, 'POST')
    assert.match(order, /^[a-f0-9]{24}$/)
    assert.equal(key, 'beezers-tank-' + order)
    assert.equal(form.get('line_items[0][price_data][unit_amount]'), String(offer.cents))
    assert.equal(form.get('line_items[0][price_data][currency]'), 'usd')
    assert.equal(form.get('line_items[0][quantity]'), '1')
    assert.equal(form.get('success_url'), stripe.site + '/community/#support/tank/{CHECKOUT_SESSION_ID}')
    assert.equal(form.get('cancel_url'), stripe.site + '/community/#support/cancel-tank/' + offer.model)
    assert.deepEqual(session.metadata, {
      purpose: 'beezers_tank_v1',
      model: offer.model,
      site: stripe.site,
      order,
    })
    for (const field of ['order', 'purpose', 'site'] as const)
      assert.equal(form.get('payment_intent_data[metadata][' + field + ']'), session.metadata[field])
    assert.doesNotMatch(form.toString(), /juniper|customer_email/i)
  }
  assert.deepEqual((await state()).owned, [])
  assert.equal(new Set(stripe.requests.map((r) => r.key)).size, 4)
})

test('lost responses, concurrent retries and a second login reuse one checkout until expiry', async (t) => {
  const { stripe, call, buyer, buy, state, base } = await garage(t)
  const device = (await call('login', { login: 'Juniper', password })).cookie
  assert.deepEqual((await call('garage', check, device)).data, { status: 'expired', model })
  stripe.loseNextResponse()
  assert.equal((await call('garage', checkout, buyer)).status, 503)
  const original = stripe.latest()
  const retries = await Promise.all([buy(), buy(device)])
  assert.ok(retries.every((s) => s.id === original.id))
  assert.equal(new Set(stripe.requests.filter((r) => r.method === 'POST').map((r) => r.key)).size, 1)
  assert.equal(stripe.sessions.size, 1)
  assert.deepEqual((await call('garage', check, device)).data, { status: 'pending', model })
  original.status = 'expired'
  assert.equal((await stripe.event(base, 'checkout.session.expired', original)).status, 200)
  assert.deepEqual((await call(receipt, { id: original.id })).data, { status: 'expired', model })
  const fresh = await buy()
  assert.notEqual(fresh.id, original.id)
  assert.notEqual(fresh.metadata.order, original.metadata.order)
  assert.deepEqual((await state()).owned, [])
})

test('a signed payment can recover a lost checkout response without creating a second order', async (t) => {
  const { stripe, call, buyer, state, base } = await garage(t)
  stripe.loseNextResponse()
  assert.equal((await call('garage', checkout, buyer)).status, 503)
  const paid = stripe.pay()
  assert.equal((await stripe.notify(base, { ...paid, amount_total: 500 })).status, 409)
  assert.deepEqual((await state()).owned, [])
  assert.equal((await stripe.notify(base, paid)).status, 200)
  assert.deepEqual((await state()).owned, [model])
  for (const res of [await call(receipt, { id: paid.id }), await call('garage', checkout, buyer)])
    assert.deepEqual(res.data, { status: 'paid', model })
  assert.equal(stripe.sessions.size, 1)
})

test('a paid webhook arriving before the checkout response wins over the stale open session', async (t) => {
  const { stripe, call, buyer, state, base } = await garage(t)
  let callback = 0
  stripe.beforeNextResponse(async (session) => {
    callback = (await stripe.notify(base, stripe.pay(session))).status
  })
  const result = await call('garage', checkout, buyer)
  assert.equal(callback, 200)
  assert.equal(result.status, 200)
  assert.deepEqual(result.data, { status: 'paid', model })
  assert.deepEqual((await state()).owned, [model])
})

test('signing out during checkout withholds the link until the buyer signs back in', async (t) => {
  const { stripe, call, buyer, buy } = await garage(t)
  stripe.beforeNextResponse(async () => {
    await call('logout', {}, buyer)
  })
  const result = await call('garage', checkout, buyer)
  assert.equal(result.status, 401)
  assert.ok(!('url' in result.data))
  const restored = await call('login', { login: 'Juniper', password })
  await buy(restored.cookie)
  assert.equal(stripe.sessions.size, 1)
})

test('one payment intent cannot be credited or refunded against another order', async (t) => {
  const { stripe, call, buyer, state, base, buy } = await garage(t)
  const first = stripe.pay(await buy())
  assert.equal((await stripe.notify(base)).status, 200)
  assert.equal((await call('garage', { ...checkout, model: 'osprey' }, buyer)).status, 200)
  const second = stripe.pay()
  const conflict = { ...second, payment_intent: first.payment_intent }
  assert.equal((await stripe.notify(base, conflict)).status, 409)
  assert.equal((await stripe.refund(base, conflict)).status, 409)
  assert.deepEqual((await state()).owned, [model])
  assert.equal((await stripe.notify(base, second)).status, 200)
  assert.deepEqual((await state()).owned, [model, 'osprey'])
})

test('a receipt is safe in a different browser and always credits the account that placed the order', async (t) => {
  const { stripe, call, buyer, buy, state, register } = await garage(t)
  const other = await register('Sycamore')
  const { id } = await buy()
  assert.deepEqual((await call(receipt, { id })).data, { status: 'pending', model })
  assert.equal((await call('community/support', { op: 'receipt', id })).status, 503)
  assert.equal((await call(receipt, { id, model: 'osprey' })).status, 400)
  assert.equal((await call(receipt, { id: 'cs_test_' + 'a'.repeat(32) })).status, 409)
  stripe.pay()
  assert.deepEqual((await call(receipt, { id }, other)).data, { status: 'paid', model })
  assert.deepEqual((await state(other)).owned, [])
  assert.deepEqual((await state()).owned, [model])
  assert.deepEqual((await state('')).owned, [])
  assert.deepEqual((await call('garage', checkout, buyer)).data, { status: 'paid', model })
  assert.equal(stripe.sessions.size, 1)
})

test('signed callbacks must match the mode, purpose, site, local session, price, tank and payment', async (t) => {
  const { stripe, buy, state, call, base, buyer } = await garage(t)
  const session = stripe.pay(await buy())
  const { metadata } = session
  assert.equal((await call('community/stripe', {})).status, 400)
  assert.equal((await stripe.notify(base, session, { secret: 'incorrect' })).status, 400)
  assert.equal((await stripe.notify(base, session, { timestamp: 1 })).status, 400)
  assert.equal((await stripe.notify(base, session, { live: true })).status, 200)
  for (const fields of [
    { livemode: true },
    { metadata: { ...metadata, site: 'https://another.test' } },
    { metadata: { ...metadata, purpose: 'beezers_support_v1' } },
    { metadata: { ...metadata, order: 'b'.repeat(24) } },
    { payment_status: 'unpaid' },
    { status: 'open' as const },
  ])
    assert.equal((await stripe.notify(base, { ...session, ...fields })).status, 200)
  for (const fields of [
    { id: 'cs_test_' + 'a'.repeat(32) },
    { id: session.id.replace('test', 'live') },
    { amount_total: 500 },
    { metadata: { ...metadata, model: 'osprey' } },
    { payment_intent: null },
  ])
    assert.equal((await stripe.notify(base, { ...session, ...fields })).status, 409)
  const original = session.amount_total
  session.amount_total = 500
  assert.equal((await call('garage', check, buyer)).status, 409)
  session.amount_total = original
  assert.deepEqual((await state()).owned, [])
  // A rotating signing secret can leave two signatures on a genuine event.
  assert.equal((await stripe.notify(base, session, { extra: 'v1=' + '0'.repeat(64) + ',' })).status, 200)
  assert.equal((await stripe.notify(base)).status, 200)
  assert.deepEqual((await state()).owned, [model])
})

test('full refunds cannot be undone by duplicate, delayed or out-of-order payment events', async (t) => {
  const { stripe, buy, state, call, base } = await garage(t)
  const first = stripe.pay(await buy())
  await stripe.notify(base)
  await stripe.refund(base, first, { refunded: false })
  await stripe.refund(base, first, { payment_intent: 'pi_different' })
  assert.deepEqual((await state()).owned, [model])
  assert.equal((await stripe.refund(base)).status, 200)
  assert.equal((await stripe.refund(base)).status, 200)
  await stripe.notify(base)
  assert.deepEqual((await call(receipt, { id: first.id })).data, { status: 'refunded', model })
  assert.deepEqual((await state()).owned, [])
  const second = stripe.pay(await buy())
  await stripe.refund(base, second)
  await stripe.event(base, 'checkout.session.async_payment_succeeded', second)
  assert.deepEqual((await state()).owned, [])
  const third = stripe.pay(await buy())
  await stripe.event(base, 'checkout.session.async_payment_succeeded', third)
  await stripe.refund(base, first)
  assert.deepEqual((await state()).owned, [model])
  assert.equal(stripe.sessions.size, 3)
})

test('test and live ownership stay separate over restarts and disabling checkout preserves real unlocks', async (t) => {
  const dir = mkdtempSync(path(tmpdir(), 'beezers-garage-'))
  const database = path(dir, 'garage.sqlite')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const login = 'Aspen'
  async function visit(
    stripe: ReturnType<typeof stripeFixture> | undefined,
    initial: GarageState,
    purchase?: string,
  ) {
    const firstVisit = !existsSync(database)
    const { host, call, register, base } = await accountFixture(database, undefined, stripe?.support)
    try {
      const cookie = firstVisit ? await register(login) : (await call('login', { login, password })).cookie
      const state = async () => (await call('session', undefined, cookie)).data.garage
      assert.ok(cookie)
      assert.deepEqual(await state(), initial)
      if (stripe && purchase) {
        assert.equal((await call('garage', { ...checkout, model: purchase }, cookie)).status, 200)
        stripe.pay()
        assert.equal((await stripe.notify(base)).status, 200)
        assert.deepEqual((await state()).owned, [purchase])
      } else if (!initial.enabled) {
        assert.equal((await call('garage', { ...checkout, model: 'badger' }, cookie)).status, 503)
      }
    } finally {
      await host.close()
    }
  }
  await visit(stripeFixture(), { enabled: true, test: true, owned: [] }, 'osprey')
  await visit(stripeFixture({ live: true }), { enabled: true, test: false, owned: [] }, model)
  await visit(stripeFixture({ webhook: false }), { enabled: false, test: true, owned: ['osprey'] })
  await visit(undefined, { enabled: false, test: false, owned: [model] })
})

test('arena verifies model ownership on admission, including guests, altered packets and stale logins', async (t) => {
  const { buyer, call, join, register, stripe, buy, base } = await garage(t)
  const other = await register('Linden')
  stripe.pay(await buy())
  await stripe.notify(base)
  const connect = async (cookie: string, expected: string, requested = model) => {
    const client = await join({ ...pilot, model: requested }, cookie)
    const hello = await client.next('welcome')
    assert.equal(hello.frame.pilots.find((p) => p.id === hello.id)?.model, expected)
    if (expected !== requested) assert.match((await client.next('notice')).lines.join(' '), /locked/i)
    assert.equal((await client.spawn(hello.id)).model, expected)
    return client
  }
  await connect('', starter)
  await connect(other, starter)
  const unknown = await join({ ...pilot, model: 'invented' }, buyer)
  assert.match((await unknown.next('error')).message, /model is unavailable/)
  const spoofed = { ...pilot, model, owned: [model] }
  const malformed = await join(spoofed, other)
  assert.match((await malformed.next('error')).message, /Invalid request/)
  const client = await connect(buyer, model)
  await call('logout', {}, buyer)
  assert.equal((await client.next('depart')).reason, sessionEnded)
  assert.equal((await call('garage', check, buyer)).status, 401)
  await connect(buyer, starter)
  const signedInAgain = (await call('login', { login: 'Juniper', password })).cookie
  await connect(signedInAgain, starter, 'osprey')
})

test('a refund while choosing a team or already in play switches both drivers to the free chassis', async (t) => {
  const { buyer, join, stripe, buy, base } = await garage(t)
  stripe.pay(await buy())
  await stripe.notify(base)
  const driver = await join({ ...pilot, model }, buyer)
  const { id } = await driver.next('welcome')
  assert.equal((await driver.spawn(id)).model, model)
  const waiting = await join(
    { ...pilot, action: 'create', chooseTeam: true, model, rules: { ...catalog.defaults, fill: 0 } },
    buyer,
  )
  const { state } = await waiting.next('teams')
  assert.equal((await stripe.refund(base)).status, 200)
  waiting.send({ op: 'lobby', action: { kind: 'team', team: state.rules.teams[0] } })
  const hello = await waiting.next('welcome')
  assert.equal(hello.frame.pilots.find((p) => p.id === hello.id)?.model, starter)
  assert.match((await driver.next('notice')).lines.join(' '), /no longer unlocked/)
  await driver.next('frame', ({ frame }) =>
    frame.pilots.some((p) => p.id === id && p.model === starter && p.hp > 0),
  )
})

test('the website shop is pinned to Beezers.io with a local test-mode exception', () => {
  assert.equal(checkoutSite('https://beezers.io'), true)
  assert.equal(checkoutSite('http://127.0.0.1:4173', true), true)
  for (const origin of [
    'https://beezers.io.test',
    'http://beezers.io',
    'https://beezers.io@other.test',
    'https://example.org',
    'null',
  ])
    assert.equal(checkoutSite(origin, true), false)
  assert.equal(checkoutSite('http://127.0.0.1:4173'), false)
})

test('desktop only opens a fixed website preview and syncs the website purchase via its session', async (t) => {
  const { base, stripe, buy } = await garage(t)
  const endpoint: AccountEndpoint = { url: base }
  const opened: string[] = []
  let browserAvailable = false
  const nonce = '/panel/garage-test'
  const server = createServer((req, res) => {
    if (req.url?.startsWith('/api/garage-site/')) {
      openGarageSite(req, res, address, nonce, (url) => {
        if (!browserAvailable) return false
        opened.push(url)
        return true
      })
    } else
      void signIn(req, res, endpoint, address, nonce, (input, options) => {
        const url = new URL(String(input))
        assert.equal(url.origin, 'https://beezers.io')
        return fetch(base + url.pathname, options)
      })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const info = server.address()
  assert.ok(info && typeof info === 'object')
  const address = '127.0.0.1:' + info.port
  const local = 'http://' + address
  const request = async (route: string, body: object, tag = nonce) => {
    const response = await fetch(local + '/api/account/' + route, {
      method: 'POST',
      headers: { origin: local, 'x-beezers': 'account', 'x-beezers-view': tag },
      body: JSON.stringify(body),
    })
    const data = await response.json()
    assert.ok(!('token' in data) && !('url' in data))
    return { status: response.status, data }
  }
  const open = (id: string, tag = nonce, origin = local) =>
    fetch(local + '/api/garage-site/' + id, {
      method: 'POST',
      headers: { origin, 'x-beezers': 'garage', 'x-beezers-view': tag },
    })
  assert.equal((await open(model)).status, 503)
  browserAvailable = true
  assert.equal((await open(model, 'wrong-view')).status, 403)
  assert.equal((await open(model, nonce, 'https://other.test')).status, 403)
  for (const id of ['unknown', 'comet', 'osprey?ref=abc', 'bubble/extra'])
    assert.equal((await open(id)).status, 403)
  for (const offer of supporterTanks) assert.equal((await open(offer.model)).status, 204)
  assert.deepEqual(opened, supporterTanks.map(tankSite))
  assert.equal((await request('garage', checkout)).status, 403)
  assert.equal((await request('login', { login: 'Juniper', password })).status, 200)
  assert.ok(endpoint.auth)
  assert.equal((await request('garage', checkout)).status, 403)
  assert.equal((await request('garage', check)).status, 403)
  assert.equal((await open(model)).status, 204)
  assert.equal(opened.at(-1), 'https://beezers.io/community/#garage/monarch')
  const nativeOrder = await fetch(base + '/api/account/garage', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-beezers': 'account',
      'x-beezers-native': '1',
      authorization: 'Bearer ' + endpoint.auth,
    },
    body: JSON.stringify(checkout),
  })
  assert.equal(nativeOrder.status, 403)
  assert.equal(stripe.requests.length, 0)
  stripe.pay(await buy())
  await stripe.notify(base)
  const response = await fetch(local + '/api/account/session', {
    headers: { 'x-beezers': 'account', 'x-beezers-view': nonce },
  })
  const session = await response.json()
  assert.deepEqual(session.garage.owned, [model])
  assert.ok(!('token' in session))
})
