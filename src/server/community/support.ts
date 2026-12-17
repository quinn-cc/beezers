import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { Problem } from './db.js'
import type { TankOffer } from '../../shared/garage.js'
import {
  supportMin,
  supportMax,
  stripeDestination,
  type SupportCheckout,
  type SupportPayment,
  type SupportStatus,
} from '../../shared/support.js'

const amount = z.number().int().min(supportMin).max(supportMax)
export const sessionId = z.string().regex(/^cs_(test|live)_[a-zA-Z0-9]{16,170}$/)
const action = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('checkout'), amount, key: z.string().uuid() }),
  z.strictObject({ op: z.literal('receipt'), id: sessionId }),
])
const tipPurpose = 'beezers_support_v1'
const tankPurpose = 'beezers_tank_v1'
const unavailable = () => new Problem('Checkout is unavailable. Please try again later.', 503)
const session = z.object({
  id: sessionId,
  object: z.literal('checkout.session'),
  mode: z.literal('payment'),
  livemode: z.boolean(),
  currency: z.literal('usd'),
  amount_total: amount,
  metadata: z.record(z.string(), z.string()),
  status: z.enum(['open', 'complete', 'expired']),
  payment_status: z.string(),
  payment_intent: z.string().nullish(),
  url: z.string().nullish(),
})
export type CheckoutSession = z.infer<typeof session>

export function supportOptions(env: NodeJS.ProcessEnv) {
  const mode = env.BEEZERS_SUPPORT_MODE ?? 'off'
  if (!mode || mode === 'off') return
  const origin = env.BEEZERS_PUBLIC_ORIGIN
  const key = env.BEEZERS_STRIPE_KEY ?? ''
  const secret = env.BEEZERS_STRIPE_WEBHOOK_SECRET
  if (
    !origin ||
    !/^https:\/\//.test(origin) ||
    new URL(origin).origin !== origin ||
    !['test', 'live'].includes(mode) ||
    !new RegExp('^(?:sk|rk)_' + mode + '_[A-Za-z0-9]{16,}$').test(key)
  )
    throw Error('Support needs an HTTPS site origin and a matching server-side Stripe key.')
  if (secret && !/^whsec_[A-Za-z0-9_-]{16,}$/.test(secret))
    throw Error('Use the Stripe signing secret for the tank checkout webhook.')
  return new Support(origin, key, mode === 'live', fetch, secret)
}

export class Support {
  constructor(
    private readonly site: string,
    private readonly key: string,
    readonly live: boolean,
    private readonly request: typeof fetch = fetch,
    private readonly webhookSecret?: string,
  ) {}
  get status(): SupportStatus {
    return { enabled: true, test: !this.live }
  }
  get tanksEnabled() {
    return !!this.webhookSecret
  }
  private async stripe(purpose: string, path: string, body?: URLSearchParams, key?: string) {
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
      const s = session.parse(await r.json())
      if (
        s.livemode !== this.live ||
        s.metadata.purpose !== purpose ||
        s.metadata.site !== this.site ||
        !s.id.startsWith(this.live ? 'cs_live_' : 'cs_test_') ||
        (path && path !== '/' + s.id) ||
        (body && (s.status !== 'open' || !s.url || !stripeDestination(s.url)))
      )
        throw unavailable()
      return s
    } catch {
      throw unavailable()
    }
  }
  private form(purpose: string, cents: number, name: string, description: string) {
    return new URLSearchParams({
      mode: 'payment',
      'payment_method_types[0]': 'card',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(cents),
      'line_items[0][price_data][product_data][name]': name,
      'line_items[0][price_data][product_data][description]': description,
      'line_items[0][quantity]': '1',
      'metadata[purpose]': purpose,
      'metadata[site]': this.site,
      'adaptive_pricing[enabled]': 'false',
    })
  }
  // A guest tip has no associated account, order or entitlement.
  async handle(input: unknown): Promise<SupportCheckout | SupportPayment> {
    const item = action.parse(input)
    if (item.op === 'receipt') {
      const s = await this.stripe(tipPurpose, '/' + item.id)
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
    const form = this.form(
      tipPurpose,
      item.amount,
      'Support Beezers',
      'A one-time contribution to game development and server costs.',
    )
    form.set('success_url', url + 'receipt/{CHECKOUT_SESSION_ID}')
    form.set('cancel_url', url + 'cancel')
    const s = await this.stripe(tipPurpose, '', form, item.key)
    if (s.amount_total !== item.amount) throw unavailable()
    return { url: s.url! }
  }
  async createTank(offer: TankOffer, order: string) {
    if (!this.tanksEnabled) throw unavailable()
    const form = this.form(
      tankPurpose,
      offer.cents,
      'Beezers · ' + offer.name,
      'One cosmetic tank for your signed-in pilot. All tanks share the same hitbox and abilities.',
    )
    form.set('metadata[order]', order)
    form.set('metadata[model]', offer.model)
    form.set('payment_intent_data[metadata][order]', order)
    form.set('payment_intent_data[metadata][purpose]', tankPurpose)
    form.set('payment_intent_data[metadata][site]', this.site)
    form.set('success_url', this.site + '/community/#support/tank/{CHECKOUT_SESSION_ID}')
    form.set('cancel_url', this.site + '/community/#support/cancel-tank/' + offer.model)
    return this.stripe(tankPurpose, '', form, 'tank-' + order)
  }
  tankSession(id: string) {
    return this.stripe(tankPurpose, '/' + sessionId.parse(id))
  }

  // Stripe signs the exact bytes and timestamp. Multiple v1 signatures can
  // accompany the same event while the endpoint signing secret is rotating.
  tankEvent(raw: Buffer, signature: string, now: number) {
    if (!this.webhookSecret) throw unavailable()
    const fields = signature.split(',').map((s) => s.trim())
    const timestamp = fields.find((v) => /^t=\d+$/.test(v))?.slice(2)
    const invalid = () => new Problem('Invalid payment notification.', 400)
    if (!timestamp || Math.abs(now / 1000 - Number(timestamp)) > 300) throw invalid()
    const expected = createHmac('sha256', this.webhookSecret)
      .update(timestamp + '.')
      .update(raw)
      .digest()
    if (
      !fields.some(
        (v) => /^v1=[0-9a-f]{64}$/.test(v) && timingSafeEqual(expected, Buffer.from(v.slice(3), 'hex')),
      )
    )
      throw invalid()
    let event
    try {
      event = JSON.parse(raw.toString('utf8'))
    } catch {
      throw invalid()
    }
    const object = event?.data?.object
    if (
      event?.livemode !== this.live ||
      object?.livemode !== this.live ||
      object?.metadata?.purpose !== tankPurpose ||
      object.metadata.site !== this.site
    )
      return
    const order = z
      .string()
      .regex(/^[0-9a-f]{24}$/)
      .parse(object.metadata.order)
    if (event.type === 'charge.refunded' && object.object === 'charge' && object.refunded === true) {
      return {
        kind: 'refund' as const,
        order,
        intent: z
          .string()
          .regex(/^pi_[a-zA-Z0-9]+$/)
          .parse(object.payment_intent),
      }
    }
    if (
      [
        'checkout.session.completed',
        'checkout.session.async_payment_succeeded',
        'checkout.session.expired',
      ].includes(event.type)
    )
      return { kind: 'session' as const, order, session: session.parse(object) }
  }
}
