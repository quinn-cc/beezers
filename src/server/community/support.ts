import { z } from 'zod'
import { Problem } from './db.js'
import {
  supportMin,
  supportMax,
  stripeDestination,
  type SupportCheckout,
  type SupportPayment,
  type SupportStatus,
} from '../../shared/support.js'

const amount = z.number().int().min(supportMin).max(supportMax)
const sessionId = z.string().regex(/^cs_(test|live)_[a-zA-Z0-9]{16,170}$/)
const action = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('checkout'), amount, key: z.string().uuid() }),
  z.strictObject({ op: z.literal('receipt'), id: sessionId }),
])
const purpose = 'beezers_support_v1'
const unavailable = () => new Problem('Checkout is unavailable. Please try again later.', 503)

export function supportOptions(env: NodeJS.ProcessEnv) {
  const mode = env.BEEZERS_SUPPORT_MODE ?? 'off'
  if (!mode || mode === 'off') return
  const origin = env.BEEZERS_PUBLIC_ORIGIN
  const key = env.BEEZERS_STRIPE_KEY ?? ''
  if (
    !origin ||
    !/^https:\/\//.test(origin) ||
    new URL(origin).origin !== origin ||
    !['test', 'live'].includes(mode) ||
    !new RegExp('^(?:sk|rk)_' + mode + '_[A-Za-z0-9]{16,}$').test(key)
  )
    throw Error('Support needs an HTTPS site origin and a matching server-side Stripe key.')
  return new Support(origin, key, mode === 'live')
}

// This is a voluntary contribution. Stripe holds the ledger and receipts.
// No profile fields, card data or donor email are stored in the game.
export class Support {
  constructor(
    private readonly site: string,
    private readonly key: string,
    private readonly live: boolean,
    private readonly request: typeof fetch = fetch,
  ) {}
  get status(): SupportStatus {
    return { enabled: true, test: !this.live }
  }
  private async stripe(path: string, body?: URLSearchParams, key?: string) {
    try {
      const r = await this.request('https://api.stripe.com/v1/checkout/sessions' + path, {
        method: body ? 'POST' : 'GET',
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(9000),
        headers: {
          Authorization: 'Bearer ' + this.key,
          'Stripe-Version': '2026-11-18.endive',
          ...(key ? { 'Idempotency-Key': 'beezers-' + key } : {}),
        },
      })
      if (!r.ok) throw unavailable()
      const session = await r.json()
      if (
        session.object !== 'checkout.session' ||
        session.livemode !== this.live ||
        session.mode !== 'payment' ||
        session.currency !== 'usd' ||
        !amount.safeParse(session.amount_total).success ||
        session.metadata?.purpose !== purpose ||
        session.metadata?.site !== this.site ||
        !sessionId.safeParse(session.id).success ||
        !session.id.startsWith(this.live ? 'cs_live_' : 'cs_test_')
      )
        throw unavailable()
      return session
    } catch {
      throw unavailable()
    }
  }
  async handle(input: unknown): Promise<SupportCheckout | SupportPayment> {
    const item = action.parse(input)
    if (item.op === 'receipt') {
      // The redirect alone proves nothing. Check the completed session server-side.
      const s = await this.stripe('/' + item.id)
      if (s.id !== item.id) throw unavailable()
      return {
        status:
          s.payment_status === 'paid' && s.status === 'complete'
            ? 'paid'
            : s.status === 'expired'
              ? 'expired'
              : 'pending',
        amount: s.amount_total,
      }
    }
    const url = this.site + '/community/#support/'
    const form = new URLSearchParams({
      mode: 'payment',
      'payment_method_types[0]': 'card',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(item.amount),
      'line_items[0][price_data][product_data][name]': 'Support Beezers',
      'line_items[0][price_data][product_data][description]':
        'A one-time contribution to game development and server costs.',
      'line_items[0][quantity]': '1',
      'metadata[purpose]': purpose,
      'metadata[site]': this.site,
      success_url: url + 'receipt/{CHECKOUT_SESSION_ID}',
      cancel_url: url + 'cancel',
      'adaptive_pricing[enabled]': 'false',
    })
    const s = await this.stripe('', form, item.key)
    if (
      s.status !== 'open' ||
      s.amount_total !== item.amount ||
      typeof s.url !== 'string' ||
      !stripeDestination(s.url)
    )
      throw unavailable()
    return { url: s.url }
  }
}
