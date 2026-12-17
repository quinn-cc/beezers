import {
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Heart,
  LockKeyhole,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
} from 'lucide-preact'
import { useState, useRef, useEffect } from 'preact/hooks'
import { request } from '../client/ui/account.js'
import {
  supportPresets,
  supportValue,
  stripeDestination,
  type SupportCheckout,
  type SupportPayment,
  type SupportStatus,
} from '../shared/support.js'
import { useCommunity } from './api.js'
import { tankOffer, type TankPayment } from '../shared/garage.js'

const money = (cents: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100)

function Receipt({ id, test }: { id: string; test: boolean }) {
  const [state, set] = useState<SupportPayment>()
  const [error, report] = useState(false)
  const [attempt, again] = useState(0)
  useEffect(() => {
    let disposed = false
    report(false)
    set(undefined)
    request<SupportPayment>('community/support', { op: 'receipt', id })
      .then((result) => {
        if (!disposed) set(result)
      })
      .catch(() => {
        if (!disposed) report(true)
      })
    return () => {
      disposed = true
    }
  }, [id, attempt])
  const paid = state?.status === 'paid'
  const retry = error || state?.status === 'pending'
  return (
    <div class="panel pad stack receipt" role="status">
      {paid ? <CheckCircle2 /> : <ShieldCheck />}
      <h2>
        {paid
          ? 'Thank you for supporting Beezers!'
          : error
            ? 'We couldn’t confirm the payment'
            : state?.status === 'expired'
              ? 'Checkout expired'
              : state
                ? 'Payment pending'
                : 'Checking with Stripe…'}
      </h2>
      {paid && (
        <p>
          Stripe confirmed your one-time {money(state.amount)} {test ? 'test payment' : 'tip'}.
        </p>
      )}
      {retry && (
        <>
          <p>Check your payment in Stripe before starting another checkout.</p>
          <button class="secondary" onClick={() => again(attempt + 1)}>
            <RefreshCw /> Check again
          </button>
        </>
      )}
      <a class="line-link" href="/">
        Back to Beezers <ChevronRight />
      </a>
    </div>
  )
}

function TankReceipt({ id, canceled, test }: { id: string; canceled: boolean; test: boolean }) {
  const [payment, set] = useState<TankPayment>()
  const [error, fail] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (canceled) return
    let active = true
    fail(false)
    set(undefined)
    request<TankPayment>('community/tank-receipt', { id })
      .then((result) => {
        if (active) set(result)
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [id, canceled, attempt])
  const item = tankOffer(canceled ? id : (payment?.model ?? ''))
  const paid = payment?.status === 'paid' && item
  const pending = error || payment?.status === 'pending'
  return (
    <section class="panel pad stack receipt" role="status">
      {paid ? <CheckCircle2 /> : <ShieldCheck />}
      <h2>
        {canceled
          ? 'Checkout canceled'
          : paid
            ? item.name + ' unlocked'
            : error
              ? 'We couldn’t verify the purchase'
              : pending
                ? 'Payment pending'
                : payment?.status === 'refunded'
                  ? 'Payment refunded'
                  : payment
                    ? 'Checkout expired'
                    : 'Checking your purchase…'}
      </h2>
      {test && <p>Test mode · No real payments</p>}
      {paid && (
        <p>
          Thank you for supporting Beezers. Equip {item.name} in the Garage with the pilot account you used at
          checkout.
        </p>
      )}
      {pending && (
        <button class="secondary" onClick={() => retry(attempt + 1)}>
          <RefreshCw /> Check again
        </button>
      )}
      <p>Playing on desktop? Switch back to the game to continue.</p>
      <a class="line-link" href={'/?garage=' + (item?.model ?? '')}>
        Open Garage in browser <ChevronRight />
      </a>
    </section>
  )
}

export function SupportPage({ step, id }: { step: string; id: string }) {
  const { data, busy, state, run } = useCommunity<SupportStatus>('support')
  const [chosen, choose] = useState<number | 'custom'>(1000)
  const [other, edit] = useState('')
  const cents = chosen === 'custom' ? supportValue(other) : chosen
  const retry = useRef<{ cents: number; key: string } | undefined>(undefined)
  const start = () => {
    if (!cents || !data?.enabled || busy) return
    if (retry.current?.cents !== cents) retry.current = { cents, key: crypto.randomUUID() }
    const key = retry.current.key
    void run(
      async () => {
        const { url } = await request<SupportCheckout>('community/support', {
          op: 'checkout',
          key,
          amount: cents,
        })
        if (!stripeDestination(url)) throw Error('Couldn’t open Stripe Checkout.')
        return url
      },
      (url) => location.assign(url),
    )
  }
  if (step === 'tank' || step === 'cancel-tank')
    return <TankReceipt id={id} canceled={step === 'cancel-tank'} test={!!data?.test} />
  return (
    <section class="support-page">
      <div class="support-copy">
        <Heart class="support-heart" aria-hidden="true" />
        <h2>Support Beezers</h2>
        <p>
          If you enjoyed a match, you can leave a one-time tip. It helps me keep the public servers online and
          spend more time building maps and improving the game.
        </p>
        <p>
          Beezers stays free and open source. Tips don’t unlock tanks. You can also support the game with a
          one-time cosmetic purchase in the <a href="/?garage">Garage</a>. Everyone gets the same hitbox,
          speed, firepower and access to matches.
        </p>
        <a class="line-link" href="#forum">
          <MessageSquare /> Share a suggestion instead
        </a>
      </div>
      {data?.enabled && step === 'receipt' ? (
        <Receipt id={id} test={data.test} />
      ) : (
        <section class="panel pad stack contribution">
          <div class="title">
            <h3>One-time tip</h3>
            <span>USD</span>
          </div>
          {step === 'cancel' && <p role="status">Checkout canceled. You can choose another amount.</p>}
          {data?.test && (
            <p role="status" class="soft-message">
              Test mode · No real payments
            </p>
          )}
          <div role="group" aria-label="Tip amount" class="tip-options">
            {([...supportPresets, 'custom'] as const).map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={chosen === n}
                disabled={busy}
                onClick={() => {
                  choose(n)
                  retry.current = undefined
                }}
              >
                {n === 'custom' ? 'Other' : money(n)}
              </button>
            ))}
          </div>
          {chosen === 'custom' && (
            <label class="tip-edit">
              Amount in USD
              <input
                autoFocus
                inputMode="decimal"
                placeholder="1.00"
                maxLength={6}
                value={other}
                aria-invalid={!!other && !cents}
                onInput={(e) => {
                  edit(e.currentTarget.value)
                  retry.current = undefined
                }}
              />
              <small>Enter $1 to $500, with up to two decimal places.</small>
            </label>
          )}
          {state}
          {data && !data.enabled && (
            <p class="soft-message" role="status">
              Tips aren’t open yet. You’ll be able to pay by card or Google Pay on eligible devices.
            </p>
          )}
          <button
            type="button"
            class="primary checkout"
            disabled={!data?.enabled || busy || !cents}
            onClick={start}
          >
            {data?.enabled ? (
              <>
                <LockKeyhole />
                {busy
                  ? 'Opening checkout…'
                  : 'Continue' + (cents ? ' with ' + money(cents) : '') + ' on Stripe'}
                <ArrowUpRight />
              </>
            ) : (
              <>
                <Heart />
                Checkout coming soon
              </>
            )}
          </button>
          <p class="muted">
            <ShieldCheck />
            {data?.enabled
              ? 'Pay by card or Google Pay where available. Stripe handles your payment details.'
              : 'Stripe will handle payments. No account is required to leave a tip.'}
          </p>
        </section>
      )}
    </section>
  )
}
