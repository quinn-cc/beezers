import assert from 'node:assert/strict'
import { launchBrowser } from './chromium.js'
import { createHost } from '../src/server/host.js'
import { Support } from '../src/server/community/support.js'
import { donationUrl } from '../src/shared/support.js'

// Exercise the browser and real host together, replacing only the external
// payment provider. No keys, payment requests or network redirects leave this test.
const id = 'cs_test_' + 'A'.repeat(30)
const url = 'https://checkout.stripe.com/c/pay/' + id
const site = 'https://beezers.test'
const posts: { key: string | null; amount: string | null }[] = []
let paid = false
const support = new Support(site, 'test-only', false, async (_, opts) => {
  const session = {
    id,
    url,
    livemode: false,
    mode: 'payment',
    object: 'checkout.session',
    currency: 'usd',
    amount_total: 1234,
    metadata: { site, purpose: 'beezers_support_v1' },
  }
  if (opts?.method === 'POST') {
    posts.push({
      key: new Headers(opts.headers).get('Idempotency-Key'),
      amount: (opts.body as URLSearchParams).get('line_items[0][price_data][unit_amount]'),
    })
    if (posts.length === 1) return new Response(null, { status: 503 })
  }
  return Response.json({
    ...session,
    status: paid ? 'complete' : 'open',
    payment_status: paid ? 'paid' : 'unpaid',
  })
})
const browser = await launchBrowser()
try {
  for (const active of [false, true]) {
    const host = await createHost({
      community: { database: ':memory:', support: active ? support : undefined },
    })
    const base = 'http://127.0.0.1:' + (await host.listen(0))
    const p = await browser.newPage({ viewport: { width: 390, height: 844 } })
    const errors: string[] = []
    p.setDefaultTimeout(12000)
    p.on('pageerror', (err) => errors.push(err.message))
    await p.route('**/*', (r) => {
      const dest = r.request().url()
      if (dest === url) return r.fulfill({ body: 'Test Checkout', contentType: 'text/plain' })
      if (dest.startsWith(base + '/')) return r.continue()
      errors.push('Unexpected request ' + dest)
      return r.abort()
    })
    try {
      await p.goto(base + '/support')
      const checkout = p.locator('button.checkout')
      if (!active) {
        await p.getByText(/We suggest \$5/).waitFor()
        const donate = p.locator('a.checkout')
        assert.equal(await donate.getAttribute('href'), donationUrl)
        assert.equal(await donate.getAttribute('target'), '_blank')
        assert.equal(await donate.getAttribute('rel'), 'noopener noreferrer')
        assert.equal(await checkout.count(), 0)
        assert.equal(await p.locator('a[href="' + donationUrl + '"]').count(), 3)
        assert.deepEqual(errors, [])
        assert.equal(posts.length, 0)
        continue
      }
      await p.getByText(/Test mode/).waitFor()
      const choice = (name: string) => p.getByRole('button', { name, exact: true })
      await choice('$25').click()
      assert.match(await checkout.innerText(), /\$25/)
      await choice('Other').click()
      const amount = p.getByLabel(/Amount in USD/)
      await amount.fill('500.01')
      assert.ok(await checkout.isDisabled())
      await amount.fill('12.34')
      await checkout.click()
      await p.getByText(/Checkout is unavailable/).waitFor()
      await checkout.click()
      await p.waitForURL(url)
      assert.equal(posts.length, 2)
      assert.ok(posts[0].key?.startsWith('beezers-'))
      assert.equal(posts[0].amount, '1234')
      assert.deepEqual(posts[0], posts[1])
      await p.goto(base + '/community/#support/cancel')
      await p.getByText(/Checkout canceled/).waitFor()
      await p.goto(base + '/community/#support/receipt/' + id)
      await p.getByText('Payment pending').waitFor()
      paid = true
      await choice('Check again').click()
      await p.getByText(/confirmed your one-time \$12.34 test payment/).waitFor()
      assert.equal(posts.length, 2)
    } finally {
      await p.close()
      await host.close()
    }
    assert.deepEqual(errors, [])
  }
  console.log(
    'Support page passed with the public donation link and a local Stripe fixture, retry, cancel and verified receipt.',
  )
} finally {
  await browser.close()
}
