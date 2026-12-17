import { Check, Heart, LockKeyhole, RefreshCw, ArrowUpRight } from 'lucide-preact'
import { useEffect, useState } from 'preact/hooks'
import { canDrive, tankOffer, tankPrice, type TankCheckout, type TankOffer } from '../../shared/garage.js'
import { stripeDestination } from '../../shared/support.js'
import { ordered } from '../profile.js'
import { AccountForm, nativeMenu, request, useAccount } from './account.js'
import { Carousel, Popup, TeamPick } from './common.js'
import { HostedGarage } from './lan.js'
import type { MenuProps } from './home.js'

function Purchase({
  offer,
  sign,
  switchServer,
}: Pick<MenuProps, 'switchServer'> & { offer: TankOffer; sign: () => void }) {
  const { account, refresh } = useAccount()
  const [busy, working] = useState(false)
  const [pending, wait] = useState(false)
  const [message, report] = useState('')
  const { name, model } = offer
  const player = account?.player
  const enabled = account?.garage?.enabled
  const test = account?.garage?.test
  useEffect(() => {
    if (!pending) return
    // A native webview does not necessarily receive focus events when the
    // system browser closes. Check the local entitlement, never poll Stripe.
    const interval = setInterval(refresh, 4500)
    const timeout = setTimeout(() => clearInterval(interval), 180000)
    return () => {
      clearInterval(interval)
      clearTimeout(timeout)
    }
  }, [pending, refresh])
  const buy = async (op: 'checkout' | 'check') => {
    if (busy) return
    working(true)
    report('')
    try {
      const payment = await request<TankCheckout>('account/garage', { op, model })
      if (payment.status === 'checkout') {
        if (nativeMenu()) {
          wait(true)
          report('Finish checkout in your browser.')
        } else {
          if (!stripeDestination(payment.url)) throw Error('Couldn’t open Stripe Checkout.')
          location.assign(payment.url)
        }
      } else if (payment.status === 'paid') {
        refresh()
      } else if (payment.status === 'pending') {
        wait(true)
        report('Waiting for confirmation from Stripe.')
      } else {
        wait(false)
        report(payment.status === 'refunded' ? 'Payment refunded.' : 'Checkout expired.')
      }
    } catch (error) {
      report(error instanceof Error ? error.message : 'Could not open checkout.')
      refresh()
    } finally {
      working(false)
    }
  }
  if (!account)
    return (
      <div class="tank-action" role="status">
        Checking your garage…
      </div>
    )
  if (!enabled)
    return (
      <div class="tank-action">
        <span>Preview only · Purchases are off on this server.</span>
        <HostedGarage switchServer={switchServer} model={model} />
      </div>
    )
  return (
    <div class="tank-action">
      {test && <b>Test mode · No real payments</b>}
      {player ? (
        <>
          <span>
            One-time purchase for <b>{player.name}</b> · USD
          </span>
          <div class="tank-buttons">
            <button class="secondary" disabled={busy} onClick={() => buy('checkout')}>
              <Heart />
              {pending ? 'Resume checkout' : 'Buy ' + name + ' · ' + tankPrice(offer)}
              <ArrowUpRight />
            </button>
            {pending && (
              <button class="secondary" disabled={busy} onClick={() => buy('check')}>
                <RefreshCw /> Check
              </button>
            )}
          </div>
          {busy ? (
            <span role="status">Checking with Stripe…</span>
          ) : (
            message && <span role="status">{message}</span>
          )}
        </>
      ) : (
        <button class="secondary" onClick={sign}>
          <LockKeyhole />
          Sign in to buy {name}
        </button>
      )}
    </div>
  )
}

export function GarageMenu({
  show,
  catalog: c,
  prefs: p,
  update,
  shown,
  inspect,
  switchServer,
}: MenuProps & { shown: string; inspect: (id: string) => void }) {
  const { account } = useAccount()
  const [signing, sign] = useState(false)
  const models = ordered(c.models)
  const current = c.models[shown]
  const offer = tankOffer(shown)
  const owned = account?.player ? account.garage?.owned : undefined
  const locked = !canDrive(shown, owned)
  const styles = Object.values(c.flags)
    .filter((f) => f.appearance)
    .sort((a, b) => a.name.localeCompare(b.name))
  const choose = (model: string) => {
    inspect(model)
    if (canDrive(model, owned)) update({ model })
  }
  return (
    <main class="garage-menu">
      <div class="garage-list">
        <div class="garage-heading">
          <h2>Garage</h2>
          <span>
            {models.filter((m) => canDrive(m.id, owned)).length} / {models.length} unlocked
          </span>
        </div>
        <p class="tank-terms">Supporter tanks are cosmetic. Same hitbox, speed and firepower.</p>
        <div class="vehicle-grid" role="group" aria-label="Tank model">
          {models.map((m) => {
            const item = tankOffer(m.id)
            const available = canDrive(m.id, owned)
            return (
              <button
                key={m.id}
                onClick={() => choose(m.id)}
                aria-pressed={m.id === shown}
                class={m.id === shown ? 'chosen' : ''}
              >
                <span>{m.number}</span>
                {m.name}
                <small>
                  {m.id === p.model ? (
                    <Check aria-label="Equipped" />
                  ) : (
                    !available && <LockKeyhole aria-label="Locked" />
                  )}
                  {!item ? 'Free' : available ? 'Owned' : tankPrice(item)}
                </small>
              </button>
            )
          })}
        </div>
        <div class="tank-info" aria-live="polite">
          <p>{current.summary}</p>
          {locked && offer ? (
            <Purchase
              key={shown + '/' + (account?.player?.name ?? '')}
              offer={offer}
              sign={() => sign(true)}
              switchServer={switchServer}
            />
          ) : (
            shown !== p.model && (
              <button class="secondary equip-tank" onClick={() => choose(shown)}>
                Equip {current.name}
              </button>
            )
          )}
        </div>
        <h3>Preferred team · {c.teams[p.team].name}</h3>
        <TeamPick
          team={p.team}
          catalog={c}
          ids={ordered(c.teams).map((t) => t.id)}
          change={(team) => update({ team })}
        />
        {styles.length > 0 && (
          <label class="flag-fit">
            <span>Flag preview</span>
            <select
              aria-label="Flag preview"
              value={p.previewFlag}
              onChange={(e) => update({ previewFlag: e.currentTarget.value })}
            >
              <option value="">Standard</option>
              {styles.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} · {f.code}
                </option>
              ))}
            </select>
          </label>
        )}
        <button class="primary" onClick={() => show('home')}>
          Done
        </button>
      </div>
      <div class="model-nav">
        <Carousel models={models} model={current} choose={choose} />
      </div>
      <div class="corner-right">
        <span class="quiet">{locked ? 'Preview · ' : ''}Drag to rotate</span>
      </div>
      {signing && (
        <Popup title="Player account" close={() => sign(false)} extra="account">
          <AccountForm initialName={p.name} done={() => sign(false)} />
        </Popup>
      )}
    </main>
  )
}
