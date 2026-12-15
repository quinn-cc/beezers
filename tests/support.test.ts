import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Support, supportOptions } from '../src/server/community/support.js'
import { supportValue, stripeDestination } from '../src/shared/support.js'
import { setup } from './network-fixture.js'
const origin = 'https://beezers.test'
const key = 'rk_test_' + 't'.repeat(24)
const id = 'cs_test_' + 'c'.repeat(34)
const checkoutUrl = 'https://checkout.stripe.com/c/pay/' + id
const baseSession = {
  id,
  object: 'checkout.session',
  amount_total: 1250,
  mode: 'payment',
  livemode: false,
  currency: 'usd',
  status: 'open',
  payment_status: 'unpaid',
  url: checkoutUrl,
  metadata: { purpose: 'beezers_support_v1', site: origin },
}
test('tips use integer cents, no currency injection, strict configuration and Stripe redirects', () => {
  assert.equal(supportValue('1'), 100)
  assert.equal(supportValue('12.50'), 1250)
  assert.equal(supportValue('5.1'), 510)
  assert.equal(supportValue('500.00'), 50000)
  for (const v of ['0.99', '0', '500.01', '5.211', '1e1', '-2', '1,00', '1.22usd'])
    assert.equal(supportValue(v), undefined)
  for (const dest of [
    'https://checkout.stripe.com.attacker.test/c/pay/012',
    'https://checkout.stripe.com@evil.test/c/pay/123',
    'javascript:alert(1)',
    'https://checkout.stripe.com/not-checkout',
  ])
    assert.ok(!stripeDestination(dest))
  const env = { BEEZERS_PUBLIC_ORIGIN: origin, BEEZERS_STRIPE_KEY: key }
  assert.equal(supportOptions(env), undefined)
  assert.throws(() => supportOptions({ ...env, BEEZERS_SUPPORT_MODE: 'live' }))
  assert.throws(() =>
    supportOptions({ ...env, BEEZERS_SUPPORT_MODE: 'test', BEEZERS_PUBLIC_ORIGIN: 'http://insecure.test' }),
  )
  assert.deepEqual(supportOptions({ ...env, BEEZERS_SUPPORT_MODE: 'test' })?.status, {
    enabled: true,
    test: true,
  })
})
test('guest checkout uses fixed return addresses, idempotency, validated price and confirms payment with Stripe', async (t) => {
  let paid = false,
    count = 0
  const k = randomUUID()
  const mock: typeof fetch = async (url, opts) => {
    const auth = new Headers(opts?.headers)
    assert.equal(auth.get('authorization'), 'Bearer ' + key)
    assert.equal(opts?.redirect, 'error')
    count++
    if (opts?.method === 'GET') {
      assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions/' + id)
      return Response.json({
        ...baseSession,
        status: paid ? 'complete' : 'open',
        payment_status: paid ? 'paid' : 'unpaid',
      })
    }
    assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions')
    assert.equal(auth.get('idempotency-key'), 'beezers-' + k)
    const data = opts?.body as URLSearchParams
    assert.equal(data.get('mode'), 'payment')
    assert.equal(data.get('line_items[0][price_data][unit_amount]'), '1250')
    assert.equal(data.get('line_items[0][price_data][currency]'), 'usd')
    assert.equal(data.get('success_url'), origin + '/community/#support/receipt/{CHECKOUT_SESSION_ID}')
    assert.equal(data.get('cancel_url'), origin + '/community/#support/cancel')
    assert.equal(data.get('payment_method_types[0]'), 'card')
    assert.equal(data.get('customer_email'), null)
    return Response.json(baseSession)
  }
  const support = new Support(origin, key, false, mock)
  const { host, base } = await setup({ community: { database: ':memory:', support } })
  t.after(() => host.close())
  const url = base + '/api/community/support'
  const call = (value: object, site = base) =>
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Beezers': 'account', Origin: site },
      body: JSON.stringify(value),
    })
  const data = { op: 'checkout', amount: 1250, key: k }
  for (const amount of [0, -10, 99, 22.2, 50001, '123', null])
    assert.equal((await call({ ...data, amount })).status, 400)
  assert.equal((await call({ ...data, return_url: 'https://other.test' })).status, 400)
  assert.equal((await call(data, 'https://other.test')).status, 403)
  assert.equal(count, 0)
  assert.deepEqual(await (await call(data)).json(), { url: checkoutUrl })
  assert.deepEqual(await (await call({ op: 'receipt', id })).json(), { amount: 1250, status: 'pending' })
  paid = true
  assert.deepEqual(await (await call({ op: 'receipt', id })).json(), { amount: 1250, status: 'paid' })
  assert.equal(count, 3)
})
test('invalid responses, cross-project sessions and redirects fail closed', async () => {
  for (const mix of [
    { livemode: true },
    { amount_total: 1200 },
    { currency: 'eur' },
    { mode: 'subscription' },
    { metadata: {} },
    { url: 'https://example.org/' },
  ]) {
    const gateway = new Support(origin, key, false, async () => Response.json({ ...baseSession, ...mix }))
    await assert.rejects(gateway.handle({ op: 'checkout', amount: 1250, key: randomUUID() }), /unavailable/)
  }
})
