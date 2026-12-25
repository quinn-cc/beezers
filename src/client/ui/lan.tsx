import { tr } from '../i18n.js'
import { practiceSite, phoneApp, publicArena, currentServer, publicHost } from '../transport.js'
import { useState, useEffect } from 'preact/hooks'
import { ArrowRight, Check, Globe2, Network, Radio, Search, Server, WifiOff } from 'lucide-preact'
import {
  gameAddress,
  lanPath,
  localHost,
  type LanEntry,
  type LanRequest,
  type LanStatus,
} from '../../shared/lan.js'
import { PROTOCOL } from '../../shared/types.js'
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
  network,
}: Pick<MenuProps, 'switchServer'> & { local: () => void; network: () => void }) {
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
      <button class="secondary" onClick={network}>
        <Network /> {tr('Set up LAN sharing')}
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
export function Servers({ switchServer }: { switchServer: MenuProps['switchServer'] }) {
  const [status, set] = useState<LanStatus>()
  const [results, list] = useState<LanEntry[]>()
  const [address, edit] = useState('')
  const [interfaceIP, choose] = useState('')
  const [busy, mark] = useState('')
  const [error, warn] = useState('')
  const [confirm, ask] = useState(false)
  const available = canSearch()
  async function perform(action: LanRequest) {
    if (busy) return
    mark(action.kind)
    warn('')
    ask(false)
    try {
      const info = await lan(action)
      set(info)
      setInvite(info)
      if (info.servers) list(info.servers)
      if (!info.choices.includes(interfaceIP)) choose(info.choices[0] ?? '')
    } catch (e) {
      warn(e instanceof Error ? e.message : tr('Could not check the network.'))
    } finally {
      mark('')
    }
  }
  useEffect(() => {
    if (available) void perform({ kind: 'status' })
  }, [])
  const open = (input: string) => {
    try {
      const { url, code } = gameAddress(input)
      if (switchServer) switchServer(url, code)
      else location.assign(url + '/' + (code ? '?room=' + code : ''))
    } catch (e) {
      warn(e instanceof Error ? e.message : tr('Invalid game address.'))
    }
  }
  const remote = !localHost(new URL(currentServer()).hostname)
  return (
    <div class="stack server-panel">
      <div class="server-current">
        <Server />
        <div>
          <b>{tr('Current server')}</b>
          <p>{currentServer()}</p>
        </div>
        {nativeMenu() && remote && (
          <button class="link" onClick={() => open('127.0.0.1:4173')}>
            {tr('Local server')}
          </button>
        )}
      </div>
      <form
        class="server-input"
        onSubmit={(e) => {
          e.preventDefault()
          open(address)
        }}
      >
        <label class="form-label">
          {tr('Server address or invite')}
          <input
            value={address}
            required
            maxLength={1024}
            autoCapitalize="off"
            spellcheck={false}
            onInput={(e) => edit(e.currentTarget.value)}
            placeholder={tr('192.168.1.42:4173 or https://…')}
          />
        </label>
        <button class="primary compact" disabled={!address.trim()}>
          {tr('Connect')} <ArrowRight />
        </button>
      </form>
      {error && (
        <p class="error-text" role="alert">
          {error}
        </p>
      )}
      {available ? (
        <div class="stack tight network-area">
          <div class="subhead">
            <h3>{tr('Local network')}</h3>
            <button
              class="secondary compact"
              disabled={!!busy}
              onClick={() => void perform({ kind: 'scan' })}
            >
              <Search />
              {busy === 'scan' ? tr('Searching…') : tr('Find servers')}
            </button>
          </div>
          {results?.length ? (
            results.map((entry) => (
              <div key={entry.url} class="server-current">
                <Radio />
                <div>
                  <b>{entry.name}</b>
                  <p>
                    {entry.url} · {entry.players} {tr('playing ·')} {entry.rooms} {tr('public')}{' '}
                    {entry.rooms === 1 ? 'room' : 'rooms'}
                  </p>
                </div>
                {entry.protocol !== PROTOCOL ? (
                  <span class="small">{tr('Different version')}</span>
                ) : (
                  <button class="secondary compact" onClick={() => open(entry.url)}>
                    {tr('Connect')}
                  </button>
                )}
              </div>
            ))
          ) : (
            <p class="small">
              {results
                ? tr('No other games answered. Try the address from the host.')
                : tr('Find other Beezers servers on your Wi-Fi or Ethernet network.')}
            </p>
          )}
        </div>
      ) : (
        <p class="small">
          {tr(
            'Enter the address shown on the host computer. To search the LAN, use the desktop game or run the browser game locally.',
          )}
        </p>
      )}
      {status?.local && (status.sharing || !status.fixed) && (
        <div class="stack tight network-area">
          <div class="subhead">
            <h3>{tr('Host on this computer')}</h3>
            {status.sharing && (
              <span class="lan-enabled">
                <Check />
                {tr('Sharing')}
              </span>
            )}
          </div>
          {status.sharing ? (
            <>
              <p class="small">
                {tr(
                  'Choose Private server and create a room. Friends on this network can follow your invite or open this address and enter your room code.',
                )}
              </p>
              {status.addresses.map((url) => (
                <input
                  key={url}
                  readOnly
                  value={url}
                  aria-label={tr('LAN address')}
                  onFocus={(e) => e.currentTarget.select()}
                />
              ))}
              {status.note && <p class="small">{status.note}</p>}
              {status.fixed ? (
                <p class="small">{tr('Restart the server without LAN mode to stop sharing.')}</p>
              ) : (
                <div class="lan-row">
                  <button
                    class="secondary compact"
                    disabled={!!busy}
                    onClick={() => (confirm ? void perform({ kind: 'stop' }) : ask(true))}
                  >
                    <WifiOff />
                    {confirm ? tr('Disconnect LAN players') : tr('Stop sharing')}
                  </button>
                  {confirm && (
                    <button data-ui-sound="drop" class="link" onClick={() => ask(false)}>
                      {tr('Cancel')}
                    </button>
                  )}
                </div>
              )}
            </>
          ) : status.choices.length ? (
            <>
              <p class="small">
                {tr(
                  'Let people on a trusted network open this game as guests. Private rooms still need a code.',
                )}
              </p>
              <div class="lan-row">
                <select
                  aria-label={tr('Network address')}
                  value={interfaceIP}
                  onChange={(e) => choose(e.currentTarget.value)}
                >
                  {status.choices.map((address) => (
                    <option key={address}>{address}</option>
                  ))}
                </select>
                <button
                  class="secondary compact"
                  disabled={!!busy || !interfaceIP}
                  onClick={() => void perform({ kind: 'share', address: interfaceIP })}
                >
                  <Network />
                  {tr('Share on LAN')}
                </button>
              </div>
            </>
          ) : (
            <p class="small">{tr('No private IPv4 connection available for sharing.')}</p>
          )}
        </div>
      )}
    </div>
  )
}
