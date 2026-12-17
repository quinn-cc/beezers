import { ArrowUpRight, BadgeCheck, Check, RefreshCw, ShieldCheck } from 'lucide-preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { AccountForm, request, useAccount } from '../client/ui/account.js'
import {
  checkoutSite,
  supporterTanks,
  tankOffer,
  tankPrice,
  tankSite,
  type TankOffer,
  type TankCheckout,
} from '../shared/garage.js'
import { stripeDestination } from '../shared/support.js'
import { summary as ospreyDetail } from '../../content/models/osprey.json'
import { summary as badgerDetail } from '../../content/models/badger.json'
import { summary as bubbleDetail } from '../../content/models/bubble.json'
import { summary as monarchDetail } from '../../content/models/monarch.json'
import osprey from './tanks/community-osprey.png'
import badger from './tanks/community-badger.png'
import bubble from './tanks/community-bubble.png'
import monarch from './tanks/community-monarch.png'
import './garage.css'

// These renders come from the same game models as the in-game preview.
const previews = {
  osprey: { image: osprey, detail: ospreyDetail },
  badger: { image: badger, detail: badgerDetail },
  bubble: { image: bubble, detail: bubbleDetail },
  monarch: { image: monarch, detail: monarchDetail },
}

function Checkout({ offer }: { offer: TankOffer }) {
  const { account, refresh } = useAccount()
  const [confirmed, confirm] = useState(false)
  const [switching, change] = useState(false)
  const [busy, working] = useState(false)
  const [message, report] = useState('')
  const [pending, wait] = useState(false)
  const active = useRef(true)
  const pilot = account?.player?.name
  const garage = account?.garage
  const owned = !!pilot && garage?.owned.includes(offer.model)
  useEffect(
    () => () => {
      active.current = false
    },
    [],
  )
  useEffect(() => {
    if (!pending || owned) return
    // The order can settle by webhook while this page is open. Poll only
    // local account state, with a bounded window and a manual Stripe check.
    const interval = setInterval(refresh, 5000)
    const until = setTimeout(() => clearInterval(interval), 180000)
    return () => {
      clearInterval(interval)
      clearTimeout(until)
    }
  }, [pending, owned, refresh])
  if (!account) return <p role="status">Checking your pilot account…</p>
  if (!checkoutSite(location.origin, garage?.test))
    return (
      <>
        <p>Supporter tanks unlock on your Beezers.io account. Sign in there to continue.</p>
        <a class="secondary" href={tankSite(offer)} rel="noreferrer">
          Open on Beezers.io <ArrowUpRight />
        </a>
      </>
    )
  if (!account.enabled || !account.secure)
    return (
      <>
        <p>The account service is unavailable.</p>
        <button class="secondary" onClick={refresh}>
          <RefreshCw /> Retry
        </button>
      </>
    )
  if (!pilot && !garage?.enabled)
    return <p role="status">Purchases are currently closed. You can still preview every tank.</p>
  if (!pilot || switching)
    return (
      <>
        <p>
          {pilot
            ? 'Sign out to use a different pilot.'
            : 'Use the same Beezers.io pilot in your browser and the game.'}
        </p>
        <AccountForm />
        {pilot && (
          <button class="link" onClick={() => change(false)}>
            Keep {pilot}
          </button>
        )}
      </>
    )
  async function submit(op: 'checkout' | 'check') {
    if (!pilot || busy || (op === 'checkout' && !confirmed)) return
    working(true)
    report('')
    try {
      const result = await request<TankCheckout>('account/garage', { op, model: offer.model, pilot })
      if (!active.current) return
      if (result.status === 'checkout') {
        if (op !== 'checkout' || !stripeDestination(result.url))
          throw Error('Could not open Stripe Checkout.')
        location.assign(result.url)
        return
      }
      wait(result.status === 'pending')
      if (result.status === 'paid') refresh()
      else if (result.status === 'pending') report('Payment pending. Your garage will refresh automatically.')
      else
        report(
          result.status === 'refunded' ? 'Payment refunded.' : 'No active purchase found for this pilot.',
        )
    } catch (e) {
      if (active.current) {
        confirm(false)
        report(e instanceof Error ? e.message : 'Could not check your purchase.')
        refresh()
      }
    } finally {
      if (active.current) working(false)
    }
  }
  return (
    <>
      <div class="tank-pilot">
        <strong>
          <BadgeCheck /> {pilot}
        </strong>
        <button
          class="link"
          disabled={busy}
          onClick={() => {
            confirm(false)
            change(true)
          }}
        >
          Switch pilot
        </button>
      </div>
      {owned ? (
        <>
          <p class="tank-owned" role="status">
            <Check /> {offer.name} is in your garage.
          </p>
          <a class="primary" href={'/?garage=' + offer.model}>
            Open Garage in browser <ArrowUpRight />
          </a>
          <small>On desktop, return to the game as {pilot} and refresh your garage.</small>
        </>
      ) : !garage?.enabled ? (
        <p role="status">Purchases are currently closed. You can still preview every tank.</p>
      ) : (
        <>
          <label class="tank-confirm">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy}
              onChange={(e) => confirm(e.currentTarget.checked)}
            />
            <span>
              Unlock {offer.name} for <strong>{pilot}</strong> on Beezers.io.
            </span>
          </label>
          <button class="primary" disabled={busy || !confirmed} onClick={() => submit('checkout')}>
            {pending ? 'Resume checkout' : 'Buy ' + offer.name + ' · ' + tankPrice(offer)} <ArrowUpRight />
          </button>
          <small class="tank-secure">
            <ShieldCheck /> Pay securely on Stripe. Beezers never sees your card details.
          </small>
          <button class="link" disabled={busy} onClick={() => submit('check')}>
            <RefreshCw /> Check purchase
          </button>
          {(message || busy) && <p role="status">{busy ? 'Checking your purchase…' : message}</p>}
        </>
      )}
    </>
  )
}

export function TankShop({ model }: { model: string }) {
  const { account } = useAccount()
  const offer = tankOffer(model) ?? supporterTanks[0]
  const item = previews[offer.model]
  return (
    <div class="tank-shop">
      <section class="stack">
        <div class="panel tank-portrait">
          <img src={item.image} width="960" height="720" alt={offer.name + '. ' + item.detail} />
        </div>
        <nav class="tank-choices" aria-label="Supporter tanks">
          {supporterTanks.map((choice) => (
            <a
              key={choice.model}
              href={'#garage/' + choice.model}
              aria-current={offer === choice ? 'page' : undefined}
            >
              <img src={previews[choice.model].image} width="960" height="720" alt="" />
              <span>{choice.name}</span>
              <small>{account?.garage?.owned.includes(choice.model) ? 'Owned' : tankPrice(choice)}</small>
            </a>
          ))}
        </nav>
        <p class="muted">
          Comet is free. Every tank has the same hitbox, speed and firepower. Your purchase supports the free,
          open-source game. Colors follow your team.
        </p>
      </section>
      <section class="panel pad stack tank-order">
        <div class="tank-name">
          <h2>{offer.name}</h2>
          <strong>{tankPrice(offer)} USD</strong>
        </div>
        <p>{item.detail}</p>
        <small>One-time purchase · Cosmetic only</small>
        {account?.garage?.test && (
          <b class="gold" role="status">
            Test mode · No real payments
          </b>
        )}
        <Checkout key={offer.model + '/' + account?.player?.name} offer={offer} />
      </section>
    </div>
  )
}
