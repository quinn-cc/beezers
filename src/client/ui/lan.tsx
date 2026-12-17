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
  if (!reply.ok) throw Error(data.error ?? 'Could not check network sharing.')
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
  useEffect(() => {
    let active = true
    setInvite()
    if (canSearch() && !practiceSite()) {
      void lan({ kind: 'status' })
        .then((value) => {
          if (active) setInvite(value)
        })
        .catch(() => {})
    }
    return () => {
      active = false
    }
  }, [])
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
      <Globe2 /> Connect game to Beezers.io <ArrowRight />
    </button>
  )
}
export function RoomHost({
  switchServer,
  screen,
}: Pick<MenuProps, 'switchServer'> & { screen: 'host' | 'code' }) {
  if (practiceSite() || phoneApp()) return null
  const official = publicHost()
  return (
    <div class="subhead room-sources">
      <span class="small">
        {screen === 'code' ? 'Looking up rooms on ' : 'Hosting on '}
        <b>{official ? 'Beezers.io' : new URL(currentServer()).host}</b>
      </span>
      {!official && (
        <button
          class="link"
          type="button"
          onClick={() => {
            if (switchServer) switchServer(publicArena, '', { screen })
            else location.assign(publicArena + '/?multiplayer=' + screen)
          }}
        >
          <Globe2 />
          Use Beezers.io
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
      warn(e instanceof Error ? e.message : 'Could not check the network.')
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
      warn(e instanceof Error ? e.message : 'Invalid game address.')
    }
  }
  const remote = !localHost(new URL(currentServer()).hostname)
  return (
    <div class="stack server-panel">
      <div class="server-current">
        <Server />
        <div>
          <b>Current server</b>
          <p>{currentServer()}</p>
        </div>
        {nativeMenu() && remote && (
          <button class="link" onClick={() => open('127.0.0.1:4173')}>
            Local server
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
          Server address or invite
          <input
            value={address}
            required
            maxLength={1024}
            autoCapitalize="off"
            spellcheck={false}
            onInput={(e) => edit(e.currentTarget.value)}
            placeholder="192.168.1.42:4173 or https://…"
          />
        </label>
        <button class="primary compact" disabled={!address.trim()}>
          Connect <ArrowRight />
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
            <h3>Local network</h3>
            <button
              class="secondary compact"
              disabled={!!busy}
              onClick={() => void perform({ kind: 'scan' })}
            >
              <Search />
              {busy === 'scan' ? 'Searching…' : 'Find servers'}
            </button>
          </div>
          {results?.length ? (
            results.map((entry) => (
              <div key={entry.url} class="server-current">
                <Radio />
                <div>
                  <b>{entry.name}</b>
                  <p>
                    {entry.url} · {entry.players} playing · {entry.rooms} public{' '}
                    {entry.rooms === 1 ? 'room' : 'rooms'}
                  </p>
                </div>
                {entry.protocol !== PROTOCOL ? (
                  <span class="small">Different version</span>
                ) : (
                  <button class="secondary compact" onClick={() => open(entry.url)}>
                    Connect
                  </button>
                )}
              </div>
            ))
          ) : (
            <p class="small">
              {results
                ? 'No other games answered. Try the address from the host.'
                : 'Find other Beezers servers on your Wi-Fi or Ethernet network.'}
            </p>
          )}
        </div>
      ) : (
        <p class="small">
          Enter the address shown on the host computer. To search the LAN, use the desktop game or run the
          browser game locally.
        </p>
      )}
      {status?.local && (status.sharing || !status.fixed) && (
        <div class="stack tight network-area">
          <div class="subhead">
            <h3>Host on this computer</h3>
            {status.sharing && (
              <span class="lan-enabled">
                <Check />
                Sharing
              </span>
            )}
          </div>
          {status.sharing ? (
            <>
              <p class="small">
                Share this address with friends, then choose Create. They can join from Browse or use your
                room code.
              </p>
              {status.addresses.map((url) => (
                <input
                  key={url}
                  readOnly
                  value={url}
                  aria-label="LAN address"
                  onFocus={(e) => e.currentTarget.select()}
                />
              ))}
              {status.note && <p class="small">{status.note}</p>}
              {status.fixed ? (
                <p class="small">Restart the server without LAN mode to stop sharing.</p>
              ) : (
                <div class="lan-row">
                  <button
                    class="secondary compact"
                    disabled={!!busy}
                    onClick={() => (confirm ? void perform({ kind: 'stop' }) : ask(true))}
                  >
                    <WifiOff />
                    {confirm ? 'Disconnect LAN players' : 'Stop sharing'}
                  </button>
                  {confirm && (
                    <button data-ui-sound="drop" class="link" onClick={() => ask(false)}>
                      Cancel
                    </button>
                  )}
                </div>
              )}
            </>
          ) : status.choices.length ? (
            <>
              <p class="small">
                Let people on a trusted network open this game as guests. Private rooms still need a code.
              </p>
              <div class="lan-row">
                <select
                  aria-label="Network address"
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
                  Share on LAN
                </button>
              </div>
            </>
          ) : (
            <p class="small">No private IPv4 connection available for sharing.</p>
          )}
        </div>
      )}
    </div>
  )
}
