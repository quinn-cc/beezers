import { tr } from '../i18n.js'
import { practiceSite, phoneApp, publicArena, currentServer, publicHost } from '../transport.js'
import { useState, useEffect } from 'preact/hooks'
import { ArrowRight, Globe2 } from 'lucide-preact'
import { lanPath, localHost, type LanRequest, type LanStatus } from '../../shared/lan.js'
import { nativeMenu } from './account.js'
import type { MenuProps } from './home.js'
import './lan.css'

const canSearch = () => !phoneApp() && (nativeMenu() || localHost(location.hostname))
async function lan(action: LanRequest): Promise<LanStatus> {
  const reply = await fetch(lanPath, {
    method: 'POST',
    redirect: 'error',
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(6500),
    headers: {
      'X-Beezers': 'lan',
      'Content-Type': 'application/json',
      ...(nativeMenu() ? { 'X-Beezers-View': location.pathname } : {}),
    },
    body: JSON.stringify(action),
  })
  const data = await reply.json()
  if (!reply.ok) throw Error(data.error ?? tr('Could not check network sharing.'))
  return data
}
// The host may be listening on loopback and a second, LAN-only address.
// Never offer a loopback URL to guests when sharing is enabled.
function setInvite(value?: LanStatus) {
  const target = value?.addresses?.[0]
  if (target) document.documentElement.dataset.beezersLan = target
  else delete document.documentElement.dataset.beezersLan
}
export function useInviteAddress() {
  // A direct link can open the host form before the LAN status arrives.
  // Refresh the form when the host's reachable address becomes available.
  const [, updateAddress] = useState('')
  useEffect(() => {
    let active = true
    setInvite()
    if (canSearch() && !practiceSite()) {
      void lan({ kind: 'status' })
        .then((value) => {
          if (active) {
            setInvite(value)
            updateAddress(value.addresses[0] ?? '')
          }
        })
        .catch(() => {})
    }
    return () => {
      active = false
    }
  }, [])
}
export function localRoomOnly() {
  return (
    !practiceSite() &&
    localHost(new URL(currentServer()).hostname) &&
    !document.documentElement.dataset.beezersLan
  )
}
export function openRoomServer(url: string, code: string, switchServer: MenuProps['switchServer']) {
  if (switchServer) switchServer(url, code, { screen: 'code' })
  else location.assign(url + (code ? '/?room=' + code : '/?multiplayer=code'))
}
function hostOnline(switchServer: MenuProps['switchServer']) {
  if (switchServer) switchServer(publicArena, '', { screen: 'host' })
  else location.assign(publicArena + '/?multiplayer=host')
}
export function HostLocation({
  switchServer,
  local,
}: Pick<MenuProps, 'switchServer'> & { local: () => void }) {
  return (
    <div class="empty-state host-location">
      <Globe2 />
      <h3>{tr('Where will you play?')}</h3>
      <p>
        {tr(
          'For friends on other networks, create a private room on Beezers.io. Your friends can enter your code there or follow your invite link.',
        )}
      </p>
      <button class="primary" onClick={() => hostOnline(switchServer)}>
        {tr('Host on Beezers.io')} <ArrowRight />
      </button>
      <button class="link" onClick={local}>
        {tr('This computer only')}
      </button>
    </div>
  )
}
export function HostedGarage({ switchServer, model }: Pick<MenuProps, 'switchServer'> & { model: string }) {
  if (practiceSite() || publicHost() || !canSearch()) return null
  return (
    <button
      class="secondary compact hosted-lobby"
      onClick={() => {
        if (switchServer) switchServer(publicArena, '', { screen: 'garage', model })
        else location.assign(publicArena + '/?garage=' + encodeURIComponent(model))
      }}
    >
      <Globe2 /> {tr('Connect game to Beezers.io')} <ArrowRight />
    </button>
  )
}
export function RoomHost({
  switchServer,
  screen,
  code = '',
}: Pick<MenuProps, 'switchServer'> & { screen: 'host' | 'code'; code?: string }) {
  if (practiceSite() || phoneApp()) return null
  const official = publicHost()
  const local = localRoomOnly()
  const address = document.documentElement.dataset.beezersLan || currentServer()
  const complete = code.length === 6
  return (
    <div class="subhead room-sources">
      <span class="small">
        {screen === 'code' ? tr('Looking up rooms on ') : tr('Hosting on ')}
        <b>{official ? 'Beezers.io' : local ? tr('this computer only') : new URL(address).host}</b>
      </span>
      {!official && screen === 'host' && (
        <button class="link" type="button" onClick={() => hostOnline(switchServer)}>
          <Globe2 />
          {tr('Use Beezers.io')}
        </button>
      )}
      {!official && screen === 'code' && (
        <button
          class="link"
          type="button"
          onClick={() => openRoomServer(publicArena, complete ? code : '', switchServer)}
        >
          <Globe2 /> {complete ? tr('Find room on Beezers.io') : tr('Use Beezers.io')}
        </button>
      )}
    </div>
  )
}
