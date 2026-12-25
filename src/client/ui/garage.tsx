import { tr } from '../i18n.js'
import { Check, LockKeyhole, RefreshCw, ArrowUpRight } from 'lucide-preact'
import { useEffect, useState } from 'preact/hooks'
import {
  canDrive,
  checkoutSite,
  tankOffer,
  tankPrice,
  tankSite,
  type TankOffer,
} from '../../shared/garage.js'
import { phoneApp, publicHost } from '../transport.js'
import { ordered } from '../profile.js'
import { AccountForm, nativeMenu, useAccount } from './account.js'
import { Carousel, Popup, TeamPick } from './common.js'
import { HostedGarage } from './lan.js'
import type { MenuProps } from './home.js'

function Purchase({
  offer,
  sign,
  switchServer,
}: Pick<MenuProps, 'switchServer'> & { offer: TankOffer; sign: () => void }) {
  const { account, refresh } = useAccount()
  const [opening, working] = useState(false)
  const [pending, wait] = useState(false)
  const [error, report] = useState(false)
  const webShop = !nativeMenu() && checkoutSite(location.origin, account?.garage?.test)
  const connected = publicHost() || webShop
  useEffect(() => {
    // Only refresh this game's account. Stripe payment checks stay on the website.
    if (!pending || !connected || !account?.player) return
    const interval = setInterval(refresh, 4500)
    const timeout = setTimeout(() => clearInterval(interval), 180000)
    return () => {
      clearInterval(interval)
      clearTimeout(timeout)
    }
  }, [pending, connected, account?.player?.name, refresh])

  async function visit() {
    if (opening) return
    if (!nativeMenu()) {
      // The website can keep its own signed-in pilot. Never forward the
      // current server address, pilot name, credentials or an order.
      location.assign(webShop ? '/community/#garage/' + offer.model : tankSite(offer))
      return
    }
    working(true)
    report(false)
    try {
      const response = await fetch('/api/garage-site/' + offer.model, {
        method: 'POST',
        headers: { 'X-Beezers-View': location.pathname, 'X-Beezers': 'garage' },
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      })
      if (!response.ok) throw Error()
      wait(true)
    } catch {
      report(true)
    } finally {
      working(false)
    }
  }

  // Packaged guest apps have no account or payment flow.
  if (phoneApp()) return <div class="tank-action">{tr('Preview only · Guest play')}</div>
  return (
    <div class="tank-action">
      <button class="secondary" disabled={opening} onClick={visit}>
        {tr('Buy')} {offer.name} {tr('on Beezers.io')} <ArrowUpRight />
      </button>
      {error ? (
        <span role="status">
          {tr('Open beezers.io/community/#garage/')}
          {offer.model} {tr('in your browser.')}
        </span>
      ) : connected && account?.player ? (
        <div class="tank-buttons">
          <span>
            {pending ? tr('Use pilot ') : tr('Pilot · ')}
            <b>{account.player.name}</b>
            {pending ? tr(' on the website.') : ''}
          </span>
          <button class="link" onClick={refresh}>
            <RefreshCw /> {tr('Refresh garage')}
          </button>
        </div>
      ) : connected && account?.secure ? (
        <button class="link" onClick={sign}>
          {tr('Sign in to sync tanks')}
        </button>
      ) : nativeMenu() && !connected ? (
        <>
          <span>{tr('Use the same pilot on Beezers.io to equip your tank.')}</span>
          <HostedGarage switchServer={switchServer} model={offer.model} />
        </>
      ) : (
        <span>{tr('Unlocks on your Beezers.io pilot account.')}</span>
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
          <h2>{tr('Garage')}</h2>
          <span>
            {models.filter((m) => canDrive(m.id, owned)).length} / {models.length} {tr('unlocked')}
          </span>
        </div>
        <p class="tank-terms">{tr('Supporter tanks are cosmetic. Same hitbox, speed and firepower.')}</p>
        <div class="vehicle-grid" role="group" aria-label={tr('Tank model')}>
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
                    <Check aria-label={tr('Equipped')} />
                  ) : (
                    !available && <LockKeyhole aria-label={tr('Locked')} />
                  )}
                  {!item
                    ? tr('Free')
                    : available
                      ? tr('Owned')
                      : phoneApp()
                        ? tr('Preview')
                        : tankPrice(item)}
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
                {tr('Equip')} {current.name}
              </button>
            )
          )}
        </div>
        <h3>
          {tr('Preferred team ·')} {c.teams[p.team].name}
        </h3>
        <TeamPick
          team={p.team}
          catalog={c}
          ids={ordered(c.teams).map((t) => t.id)}
          change={(team) => update({ team })}
        />
        {styles.length > 0 && (
          <label class="flag-fit">
            <span>{tr('Flag preview')}</span>
            <select
              aria-label={tr('Flag preview')}
              value={p.previewFlag}
              onChange={(e) => update({ previewFlag: e.currentTarget.value })}
            >
              <option value="">{tr('Standard')}</option>
              {styles.map((f) => (
                <option key={f.id} value={f.id}>
                  {tr(f.name)} · {f.code}
                </option>
              ))}
            </select>
          </label>
        )}
        <button data-ui-sound="drop" class="primary" onClick={() => show('home')}>
          {tr('Done')}
        </button>
      </div>
      <div class="model-nav">
        <Carousel models={models} model={current} choose={choose} />
      </div>
      <div class="corner-right">
        <span class="quiet">
          {locked ? tr('Preview · ') : ''}
          {tr('Drag to rotate')}
        </span>
      </div>
      {signing && (
        <Popup title={tr('Player account')} close={() => sign(false)} extra="account">
          <AccountForm initialName={p.name} done={() => sign(false)} />
        </Popup>
      )}
    </main>
  )
}
