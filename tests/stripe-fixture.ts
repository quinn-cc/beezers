import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { Support, type CheckoutSession } from '../src/server/community/support.js'

type Options = { live?: boolean; webhook?: boolean; site?: string }
type Signature = { timestamp?: number; secret?: string; live?: boolean; extra?: string }

// All provider calls terminate in memory, including the simulated live mode.
// Only signed callbacks to the local test server use a socket.
export function stripeFixture({ live = false, webhook = true, site = 'https://beezers.test' }: Options = {}) {
  const key = 'rk_' + (live ? 'live_' : 'test_') + 'fixture'.repeat(4)
  const secret = 'whsec_' + randomBytes(16).toString('hex')
  const path = 'https://api.stripe.com/v1/checkout/sessions'
  const requests: { method: string; key: string; form: URLSearchParams }[] = []
  const sessions = new Map<string, CheckoutSession>()
  const orders = new Map<string, { id: string; form: string }>()
  let loseResponse = false
  let beforeResponse: ((session: CheckoutSession) => Promise<void>) | undefined
  const mock: typeof fetch = async (url, options) => {
    const headers = new Headers(options?.headers)
    assert.equal(headers.get('authorization'), 'Bearer ' + key)
    assert.equal(options?.redirect, 'error')
    const idempotency = headers.get('idempotency-key') ?? ''
    const method = options?.method ?? 'GET'
    const form = new URLSearchParams(options?.body as URLSearchParams)
    requests.push({ method, key: idempotency, form })
    if (method === 'GET') {
      assert.ok(String(url).startsWith(path + '/'))
      const session = sessions.get(String(url).slice(path.length + 1))
      return session ? Response.json(session) : new Response(null, { status: 404 })
    }
    assert.equal(url, path)
    assert.equal(method, 'POST')
    assert.ok(idempotency)
    const prior = orders.get(idempotency)
    if (prior) {
      assert.equal(prior.form, form.toString())
      return Response.json(sessions.get(prior.id))
    }
    const id = (live ? 'cs_live_' : 'cs_test_') + randomBytes(16).toString('hex')
    const metadata: Record<string, string> = {}
    for (const [name, value] of form) {
      const field = /^metadata\[(\w+)\]$/.exec(name)
      if (field) metadata[field[1]] = value
    }
    const session: CheckoutSession = {
      id,
      object: 'checkout.session',
      mode: 'payment',
      livemode: live,
      currency: 'usd',
      amount_total: Number(form.get('line_items[0][price_data][unit_amount]')),
      metadata,
      status: 'open',
      payment_status: 'unpaid',
      payment_intent: null,
      url: 'https://checkout.stripe.com/c/pay/' + id,
    }
    orders.set(idempotency, { id, form: form.toString() })
    sessions.set(id, session)
    // Snapshot the creation response so an event can reach the host first.
    const response = Response.json(session)
    if (beforeResponse) {
      const run = beforeResponse
      beforeResponse = undefined
      await run(session)
    }
    if (loseResponse) {
      loseResponse = false
      throw Error('Simulated lost checkout response.')
    }
    return response
  }
  const support = new Support(site, key, live, mock, webhook ? secret : undefined)
  function latest() {
    const session = [...sessions.values()].at(-1)
    assert.ok(session, 'Expected a checkout session.')
    return session
  }
  function pay(session = latest()) {
    session.status = 'complete'
    session.payment_status = 'paid'
    session.payment_intent ??= 'pi_' + randomBytes(12).toString('hex')
    session.url = null
    return session
  }
  function event(base: string, type: string, object: object, options: Signature = {}) {
    const url = new URL('/api/community/stripe', base)
    assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))
    const body = JSON.stringify({ type, livemode: options.live ?? live, data: { object } })
    const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000)
    const hash = createHmac('sha256', options.secret ?? secret)
      .update(timestamp + '.' + body)
      .digest('hex')
    return fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': 't=' + timestamp + ',' + (options.extra ?? '') + 'v1=' + hash,
      },
      body,
    })
  }
  const notify = (base: string, session = latest(), options?: Signature) =>
    event(base, 'checkout.session.completed', session, options)
  function refund(base: string, session = latest(), overrides: object = {}) {
    const { order, purpose, site } = session.metadata
    return event(base, 'charge.refunded', {
      object: 'charge',
      refunded: true,
      payment_intent: session.payment_intent,
      metadata: { order, purpose, site },
      livemode: live,
      ...overrides,
    })
  }
  return {
    support,
    site,
    sessions,
    requests,
    latest,
    pay,
    event,
    notify,
    refund,
    loseNextResponse() {
      loseResponse = true
    },
    beforeNextResponse(run: (session: CheckoutSession) => Promise<void>) {
      beforeResponse = run
    },
  }
}
