import { z } from 'zod'
import { tankOffer, type GarageState, type TankPayment, type TankCheckout } from '../../shared/garage.js'
import type { Actor, Accounts } from './identity.js'
import { id, Problem } from './db.js'
import { sessionId, type CheckoutSession, type Support } from './support.js'
import { stripeDestination } from '../../shared/support.js'

const action = z.strictObject({
  op: z.enum(['checkout', 'check']),
  model: z.string().max(32),
  pilot: z.string().min(1).max(16).optional(),
})
const receipt = z.strictObject({ id: sessionId })
type Order = {
  id: string
  model: string
  cents: number
  session: string | null
  state: TankPayment['status']
}
const mismatch = () => new Problem('Could not verify this tank purchase.', 409)

// The local order binds a random, single-use reference to the authenticated
// buyer. Neither Stripe metadata nor the browser can choose a recipient.
export class Garage {
  constructor(
    private readonly accounts: Accounts,
    private readonly support?: Support,
    private readonly models?: ReadonlySet<string>,
  ) {}
  private get live() {
    // Closing checkout must not remove real purchases or promote test ones.
    return Number(this.support?.live ?? true)
  }
  private get db() {
    return this.accounts.db
  }
  status(player?: Actor): GarageState {
    const rows = player
      ? this.db.all<{ model: string }>(
          "SELECT model FROM tank_orders WHERE user=? AND live=? AND state='paid' ORDER BY model",
          player.id,
          this.live,
        )
      : []
    return {
      enabled: !!this.support?.tanksEnabled,
      test: !this.live,
      owned: rows.map((row) => row.model),
    }
  }
  owns(player: Actor, model: string) {
    return !!this.db.one(
      "SELECT 1 FROM tank_orders WHERE user=? AND live=? AND model=? AND state='paid'",
      player.id,
      this.live,
      model,
    )
  }
  private active(user: string, model: string) {
    return this.db.one<Order>(
      "SELECT * FROM tank_orders WHERE user=? AND live=? AND model=? AND state IN ('pending','paid')",
      user,
      this.live,
      model,
    )
  }
  private verify(order: Order, s: CheckoutSession) {
    if (
      s.metadata.order !== order.id ||
      s.metadata.model !== order.model ||
      s.amount_total !== order.cents ||
      (order.session && s.id !== order.session) ||
      !s.id.startsWith(this.live ? 'cs_live_' : 'cs_test_')
    )
      throw mismatch()
  }
  private checkIntent(order: Order, intent: string) {
    if (this.db.one('SELECT 1 FROM tank_orders WHERE intent=? AND id<>?', intent, order.id)) throw mismatch()
  }
  // Both the signed webhook and the direct Stripe lookup converge here.
  // Late or duplicate notifications never resurrect refunded orders.
  private settle(order: Order, s: CheckoutSession): TankPayment {
    this.verify(order, s)
    const paid = s.status === 'complete' && s.payment_status === 'paid'
    if (paid) {
      if (!s.payment_intent || !/^pi_[A-Za-z0-9]+$/.test(s.payment_intent)) throw mismatch()
      this.checkIntent(order, s.payment_intent)
    }
    // A verified notification may arrive before the checkout POST resolves
    // or after its response was lost. Both paths can bind the order once.
    if (!order.session) {
      this.db.run('UPDATE OR IGNORE tank_orders SET session=? WHERE id=? AND session IS NULL', s.id, order.id)
    }
    if (paid) {
      this.db.run(
        "UPDATE tank_orders SET state='paid', intent=? WHERE id=? AND session=? AND state='pending'",
        s.payment_intent!,
        order.id,
        s.id,
      )
    } else if (s.status === 'expired') {
      this.db.run(
        "UPDATE tank_orders SET state='expired' WHERE id=? AND session=? AND state='pending'",
        order.id,
        s.id,
      )
    }
    const current = this.db.one<Order>('SELECT * FROM tank_orders WHERE id=? AND session=?', order.id, s.id)
    if (!current) throw mismatch()
    return { status: current.state, model: current.model }
  }
  async handle(player: Actor, input: unknown): Promise<TankCheckout> {
    const { op, model, pilot } = action.parse(input)
    // Another browser tab may have changed the session since confirmation.
    // Only the authenticated identity can own the order.
    if (pilot !== undefined && pilot !== player.name)
      throw new Problem('Your signed-in pilot changed. Confirm the new pilot before continuing.', 409)
    const offer = tankOffer(model)
    if (!offer || (this.models && !this.models.has(model))) throw new Problem('Choose a supporter tank.')
    const provider = this.support
    let order = this.active(player.id, model)
    if (order?.state === 'paid') return { model, status: 'paid' }
    if (!provider?.tanksEnabled) throw new Problem('Tank checkout is unavailable on this server.', 503)
    if (order?.session) {
      const s = await provider.tankSession(order.session)
      const result = this.settle(order, s)
      if (op === 'check' || result.status === 'paid' || result.status === 'refunded') return result
      if (result.status === 'pending') {
        if (s.status !== 'open' || !s.url || !stripeDestination(s.url)) return result
        return { status: 'checkout', url: s.url }
      }
    } else if (op === 'check') {
      return { model, status: order ? 'pending' : 'expired' }
    }
    // A retry, double click or purchase on a second device reuses the same
    // order and Stripe idempotency key until the session expires.
    this.db.run(
      "INSERT OR IGNORE INTO tank_orders(id,user,model,live,cents,created,state) VALUES(?,?,?,?,?,?,'pending')",
      id(),
      player.id,
      model,
      this.live,
      offer.cents,
      this.accounts.now(),
    )
    order = this.active(player.id, model)!
    if (order.state === 'paid') return { model, status: 'paid' }
    const s = await provider.createTank(offer, order.id)
    const payment = this.settle(order, s)
    if (payment.status !== 'pending') return payment
    return { status: 'checkout', url: s.url! }
  }
  async receipt(input: unknown): Promise<TankPayment> {
    const { id } = receipt.parse(input)
    const order = this.db.one<Order>('SELECT * FROM tank_orders WHERE session=? AND live=?', id, this.live)
    if (!order || !this.support) throw mismatch()
    // Checkout can finish in a signed-out browser. Only return the
    // product and its status, never the buyer, their login or their inventory.
    if (order.state !== 'pending') return { model: order.model, status: order.state }
    return this.settle(order, await this.support.tankSession(id))
  }
  webhook(raw: Buffer, signature: string) {
    if (!this.support?.tanksEnabled) throw new Problem('Tank checkout is unavailable.', 503)
    const event = this.support.tankEvent(raw, signature, this.accounts.now())
    if (!event) return
    const order = this.db.one<Order>(
      'SELECT * FROM tank_orders WHERE id=? AND live=?',
      event.order,
      this.live,
    )
    if (!order) return
    if (event.kind === 'refund') {
      this.checkIntent(order, event.intent)
      this.db.run(
        "UPDATE tank_orders SET state='refunded', intent=? WHERE id=? AND state IN ('pending','paid') AND (intent IS NULL OR intent=?)",
        event.intent,
        order.id,
        event.intent,
      )
    } else this.settle(order, event.session)
  }
}
