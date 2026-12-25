import { language, tr } from '../i18n.js'
import { menuDismissed } from './menu-sounds.js'
import {
  currentServer,
  publicArena,
  publicHost,
  directoryData,
  practiceSite,
  arenaData,
  singleTab,
  phoneApp,
  supportsMods,
} from '../transport.js'
import { communityOrigin, gameAddress } from '../../shared/lan.js'
import { HostLocation, localRoomOnly, openRoomServer, RoomHost, Servers } from './lan.js'
import { matches, publicLocation, roomFields, searchIndex } from '../directory-search.js'
import { DirectoryBrowser, DirectoryScreen } from './directory.js'
import { useAccount } from './account.js'
import { Map as WorldMap, Globe2, Network, Download, Server } from 'lucide-preact'
import { applyMods, type ModRecord } from '../../shared/mods.js'
import { installedWorld } from '../../shared/installed-worlds.js'
import { validateRules } from '../../shared/validate.js'
import { modSize } from '../mod-bank.js'
import { useMods, PrivateMods, ModLabel, DownloadGame } from './mods.js'
import {
  allowsRogues,
  designRules,
  matchSides,
  preferredSide,
  rogue,
  roguePalette,
  roomCatalog,
} from '../../shared/teams.js'
import { TeamEditor, TeamList } from './teams.js'
import { useEffect, useMemo, useState, useRef } from 'preact/hooks'
import { Bot, Eye, KeyRound, LockKeyhole, Plus, RotateCw, UsersRound } from 'lucide-preact'
import {
  MAX_BOTS,
  MAX_PLAYERS,
  type Catalog,
  type Mode,
  type Rules,
  type TeamDesign,
} from '../../shared/content.js'
import { botLevels, modeInfo, type RoomInfo } from '../../shared/types.js'
import { ordered } from '../profile.js'
import { clock, goalText, roundDuration, Picker, Switch, type PopupProps } from './common.js'
import { joinPrefs, newRules } from '../join.js'
import type { MenuProps } from './home.js'
import { Row } from './options.js'
import { BotPicker, MapArt, modes, symbols } from './quick.js'
import { extraSettings, WorldSettings } from './world-settings.js'

type RoomTab = 'browse' | 'code' | 'host' | 'servers'
function roomCode(value: string) {
  return value
    .toUpperCase()
    .replace(/[^A-Z2-9]/g, '')
    .slice(0, 6)
}
function ReloadCatalog() {
  return (
    <div class="empty-state">
      <RotateCw />
      <h3>{tr('New blueprints available')}</h3>
      <p>{tr('The host changed its content since you opened the game.')}</p>
      <button class="primary" onClick={() => location.reload()}>
        {tr('Reload game')}
      </button>
    </div>
  )
}

function Preview({ room, catalog: c }: { room: RoomInfo; catalog: Catalog }) {
  const r = room.rules,
    world = room.world
  const map = c.maps[r.map]
  if (map && r.teams.every((id) => Object.hasOwn(c.teams, id)))
    return <MapArt map={map} catalog={roomCatalog(c, r)} teams={r.teams} />
  const sketch = world.sketch
  if (!sketch) return <Globe2 />
  const [width, depth] = world.size
  const scale = 185 / Math.max(width, depth)
  return (
    <svg
      class="map-art"
      viewBox="-140 -84 280 168"
      aria-hidden="true"
      style={{ background: 'linear-gradient(150deg,' + sketch.sky + ',' + sketch.horizon + ')' }}
    >
      <g transform={'scale(' + scale + ' ' + scale * 0.54 + ') rotate(-25)'}>
        <rect
          x={-width / 2}
          y={-depth / 2}
          width={width}
          height={depth}
          stroke={sketch.trim}
          stroke-width={4}
          fill={sketch.tile}
        />
        {sketch.blocks.map(([x, z, w, h, yaw], i) => (
          <rect
            key={i}
            x={-w / 2}
            y={-h / 2}
            transform={'translate(' + x + ' ' + z + ') rotate(' + yaw + ')'}
            width={w}
            height={h}
            fill={sketch.trim}
            stroke="#0d1f26"
            stroke-width="1.3"
          />
        ))}
        {world.bases.slice(0, r.teams.length).map(([x, y], i) => (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={width * 0.041}
            stroke="#fff"
            stroke-width="2"
            fill={world.teams[i].color}
          />
        ))}
      </g>
    </svg>
  )
}
function Requirements({ room, local }: { room: RoomInfo; local: ReadonlySet<string> }) {
  return (
    <div class="stack tight requirements mod-status">
      {room.mods.length > 0 && <h3>{tr('Required mods')}</h3>}
      {room.mods.length ? (
        room.mods.map((m) => <ModLabel key={m.sha256} info={m} ready={local.has(m.sha256)} />)
      ) : (
        <p>{tr('No mods required.')}</p>
      )}
    </div>
  )
}
function WorldDetails({
  room,
  local,
  catalog,
}: {
  room: RoomInfo
  local: ReadonlySet<string>
  catalog: Catalog
}) {
  const r = room.rules,
    w = room.world,
    mode = modeInfo[r.mode]
  const settings = [
    [tr('Mode'), tr(mode.name)],
    [tr('Goal'), goalText(r)],
    [tr('Round'), roundDuration(r.minutes)],
    [tr('Players'), tr('Up to ') + r.capacity],
    ...(r.maxPerTeam ? [[tr('Per team'), tr('Up to ') + r.maxPerTeam]] : []),
    [tr('Bots'), r.fill ? tr('Fill to ') + r.fill + ' · ' + tr(botLevels[r.difficulty]) : tr('Off')],
    [tr('Flags'), r.flags === 'none' ? tr('Off') : r.flags === 'all' ? tr('All') : tr('Positive')],
    [tr('Jumping'), r.jump ? tr('On') : tr('Off')],
    [tr('Ricochets'), r.ricochet ? tr('On') : tr('Off')],
    ...(r.mode === 'capture'
      ? [[tr('Defenders explode on capture'), r.captureWipe === false ? tr('Off') : tr('On')]]
      : []),
    ...(r.mode !== 'solo' && r.mode !== 'crown'
      ? [[tr('Friendly fire'), r.friendlyFire ? tr('On') : tr('Off')]]
      : []),
    [tr('Spawn'), r.randomSpawn || r.mode === 'solo' ? tr('Anywhere') : tr('Bases')],
    [tr('Gravity'), w.gravity + ' m/s²'],
    [tr('World'), w.size.join(' × ') + ' m'],
    ...extraSettings(r, catalog, room.mods),
  ]
  return (
    <div class="stack room-detail">
      <p>{tr(w.description)}</p>
      <Requirements room={room} local={local} />
      <dl class="room-settings">
        {settings.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div class="team-tags">
        {w.teams.map((t) => (
          <span key={t.name}>
            <i style={{ background: t.color }} />
            {t.name}
          </span>
        ))}
        {allowsRogues(r) && (
          <span>
            <i style={{ background: roguePalette.body }} />
            {tr('Rogue')}
          </span>
        )}
      </div>
      <p class="small">
        {w.buildings} {tr('structures ·')} {w.gates} {tr('gate pairs ·')} {r.flags === 'none' ? 0 : w.pickups}{' '}
        {tr('flag sites')}
      </p>
    </div>
  )
}
function RoomCard({
  room,
  catalog: c,
  prefs: p,
  launch,
  switchServer,
  directory = false,
  publicAction,
  revealRoom,
}: MenuProps & { room: RoomInfo; directory?: boolean; publicAction?: 'join' | 'watch' }) {
  const r = room.rules,
    full = room.humans >= r.capacity
  const [visit, ask] = useState(false)
  const [intent, confirm] = useState<'join' | 'watch'>()
  const [issue, warn] = useState('')
  const prompt = useRef<HTMLDivElement>(null)
  const needsApp = room.mods.length > 0 && !supportsMods()
  const library = useMods(room.mods, directory)
  const { account } = useAccount()
  const acted = useRef(false)
  useEffect(() => {
    if (publicAction && (room.private || room.remote || issue || library.error || intent)) revealRoom?.()
  }, [publicAction, room.private, room.remote, issue, library.error, intent])
  useEffect(() => {
    if (
      !publicAction ||
      !publicHost() ||
      room.private ||
      room.remote ||
      !account ||
      library.busy ||
      acted.current
    )
      return
    acted.current = true
    enter(publicAction)
  }, [publicAction, library.busy, account])
  const missing = room.mods.filter((m) => !library.saved.has(m.sha256))
  const total = missing.reduce((n, m) => n + m.bytes, 0)
  useEffect(() => {
    if (!intent && !visit) return
    prompt.current?.focus({ preventScroll: true })
    prompt.current?.scrollIntoView({ block: 'nearest' })
  }, [intent, visit])
  async function enter(action: 'join' | 'watch', downloadMissing = false) {
    warn('')
    if (needsApp) return confirm(action)
    if (room.remote) return
    if (directory && !publicHost()) {
      if (!/^[A-Z2-9]{6}$/.test(room.code)) return warn(tr('Invalid public room code.'))
      if (switchServer)
        switchServer(publicArena, room.code, { screen: 'code', action, worldName: room.world.name })
      else location.assign(publicArena + '/?room=' + room.code + '&play=' + action)
      return
    }
    if (missing.length && !downloadMissing) {
      confirm(action)
      return
    }
    try {
      let catalog = c
      if (room.mods.length) {
        const records = await library.acquire(room.mods, downloadMissing)
        if (!records) return
        catalog = applyMods(
          c,
          room.mods.map((m) => records.get(m.sha256)!.pack),
        )
      }
      confirm(undefined)
      const rules = validateRules(catalog, r)
      const team = preferredSide(rules, p.team)
      launch(
        {
          ...joinPrefs(p, c),
          team,
          action,
          ...(action === 'join' && rules.mode !== 'solo' ? { chooseTeam: true } : {}),
          code: room.code,
          mods: room.mods.map((m) => m.sha256),
        },
        catalog,
        room.world.name,
      )
    } catch (e) {
      warn(e instanceof Error ? e.message : tr('Incompatible mod set.'))
    }
  }
  const version = room.mods.map((m) => m.name + ' v' + m.version).join(', ')
  const { origin, ips } = publicLocation(room, directory)
  const address = [origin && new URL(origin).host, ...ips].filter(Boolean).join(' · ')
  const preview = useMemo(() => <Preview room={room} catalog={c} />, [room, c])
  return (
    <article class="server-card" aria-label={room.world.name + ' details'}>
      <div class="directory-body">
        {visit && room.remote && communityOrigin(room.remote) ? (
          <div
            class="room-detail stack"
            role="dialog"
            ref={prompt}
            tabIndex={-1}
            aria-label={tr('Open community server')}
          >
            <h3>
              {tr('Visit')} {new URL(room.remote).host}?
            </h3>
            <p class="small">
              {tr(
                'This server is run independently. Your Beezers sign-in stays here. Check the server and its required mods before joining.',
              )}
            </p>
            <div class="mod-actions">
              <button data-ui-sound="drop" class="secondary compact" onClick={() => ask(false)}>
                {tr('Cancel')}
              </button>
              <button
                class="primary compact"
                onClick={() => {
                  const origin = room.remote
                  if (!origin || !communityOrigin(origin) || !/^[A-Z2-9]{6}$/.test(room.code)) return
                  if (switchServer) switchServer(origin, room.code)
                  else location.assign(origin + '/?room=' + room.code)
                }}
              >
                {tr('Open server')}
              </button>
            </div>
          </div>
        ) : intent && needsApp ? (
          <div
            class="room-detail stack app-required"
            ref={prompt}
            role="dialog"
            tabIndex={-1}
            aria-label={tr('Beezers app required')}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.repeat && !e.isComposing) {
                e.stopPropagation()
                menuDismissed()
                confirm(undefined)
              }
            }}
          >
            <h3>
              {room.world.name} {tr('requires')} {version}
            </h3>
            <p>
              {tr(
                'Mods are only available in the installed game. Download Beezers for the full experience and',
              )}{' '}
              {intent === 'watch' ? tr('to join this world as an observer') : tr('to join this world')}.
            </p>
            <div class="mod-actions">
              <button data-ui-sound="drop" class="secondary compact" onClick={() => confirm(undefined)}>
                {tr('Cancel')}
              </button>
              <DownloadGame />
            </div>
          </div>
        ) : intent ? (
          <div
            class="room-detail stack"
            ref={prompt}
            tabIndex={-1}
            role="dialog"
            aria-label={tr('Download required mods')}
          >
            <h3>
              {tr('Download ') +
                missing.length +
                ' ' +
                (missing.length === 1 ? 'mod' : 'mods') +
                ' to ' +
                (intent === 'join' ? 'join' : 'observe') +
                ' ' +
                room.world.name +
                '?'}
            </h3>
            <Requirements room={room} local={library.saved} />
            <p class="small">
              {tr(
                'This server provides the blueprints. Beezers checks each file before using it and keeps a copy for later visits.',
              )}
            </p>
            <div class="mod-actions">
              <button
                class="secondary compact"
                data-ui-sound="drop"
                onClick={() => {
                  library.cancel()
                  confirm(undefined)
                }}
              >
                {tr('Cancel')}
              </button>
              <button
                class="primary compact"
                disabled={library.busy || (full && intent === 'join')}
                onClick={() => void enter(intent, true)}
              >
                <Download />
                {library.busy
                  ? tr('Checking files…')
                  : (intent === 'join' ? tr('Download & join') : tr('Download & observe')) +
                    ' · ' +
                    modSize(total)}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div class="room-preview">{preview}</div>
            <div class="room-title">
              <div class="server-name">
                {room.title ??
                  (room.waiting
                    ? tr('{host}’s room', { host: room.waiting.leader })
                    : tr('Private room'))}{' '}
                · {room.code}
              </div>
              <h3>{room.world.name}</h3>
              {room.author && (
                <span class="server-author">
                  {tr('By')} {room.author}
                </span>
              )}
              {address && <span class="server-address">{address}</span>}
              <b>
                {r.maxPerTeam ? r.teams.length + tr(' teams of ') + r.maxPerTeam + ' · ' : ''}
                {allowsRogues(r) && (r.mode === 'solo' ? tr('Rogue · ') : tr('Rogue allowed · '))}
                {tr(modeInfo[r.mode].name)} · {roundDuration(r.minutes)}
              </b>
              {room.membersOnly && <span class="small">{tr('Members only')}</span>}
              <div class="room-counts">
                <span title={tr('Players')}>
                  <UsersRound />
                  {room.humans}/{r.capacity}
                </span>
                {!r.fill && !room.bots ? (
                  <span>{tr('No bots')}</span>
                ) : (
                  <span title={tr('Bots')}>
                    <Bot />
                    {room.bots}
                  </span>
                )}
                <span title={tr('Observers')}>
                  <Eye />
                  {room.viewers}
                </span>
                <span>
                  {room.idle
                    ? tr('Open')
                    : room.waiting
                      ? tr('Lobby · {count} ready', { count: room.waiting.ready })
                      : room.stage === 'play'
                        ? r.minutes === 0
                          ? tr('In play')
                          : clock(room.remaining)
                        : room.stage === 'ready'
                          ? tr('Starting')
                          : tr('Results')}
                </span>
              </div>
            </div>
            <WorldDetails room={room} local={library.saved} catalog={c} />
          </>
        )}
        {(issue || library.error) && (
          <p role="alert" class="error-text">
            {issue || library.error}
          </p>
        )}
      </div>
      {!visit && !intent && (
        <div class="directory-controls">
          {room.remote && !needsApp ? (
            <button class="secondary compact" onClick={() => ask(true)}>
              {tr('Visit host')}
            </button>
          ) : (
            <>
              <button class="secondary compact" disabled={library.busy} onClick={() => enter('watch')}>
                <Eye />
                {tr('Join as observer')}
              </button>
              <button
                class="primary compact join-server"
                disabled={full || library.busy}
                onClick={() => enter('join')}
              >
                {full ? tr('Full') : tr('Join')}
              </button>
            </>
          )}
        </div>
      )}
    </article>
  )
}
function Browse({ directory = false, ...props }: MenuProps & { directory?: boolean }) {
  const [rooms, list] = useState<RoomInfo[]>()
  const [revision, reload] = useState(0)
  const [failed, error] = useState(false)
  const { catalog: c } = props
  useEffect(() => {
    const ctrl = new AbortController()
    const load = async () => {
      try {
        const get = directory ? directoryData : arenaData
        const r = await get('/api/rooms', { signal: ctrl.signal })
        if (!r.ok) throw new Error()
        const result = await r.json()
        if (!ctrl.signal.aborted) {
          list(result)
          error(false)
        }
      } catch {
        if (!ctrl.signal.aborted) error(true)
      }
    }
    void load()
    const id = setInterval(load, 4500)
    return () => {
      ctrl.abort()
      clearInterval(id)
    }
  }, [revision, directory])
  const [query, filter] = useState('')
  const [selected, select] = useState('')
  const index = useMemo(
    () =>
      searchIndex(
        (rooms ?? []).filter(
          (room) => !room.private && (!room.remote || (!phoneApp() && communityOrigin(room.remote))),
        ),
        (room) => roomFields(room, directory),
      ),
    [rooms, directory, language],
  )
  const visible = matches(index, query)
  const key = (room: RoomInfo) => (room.remote ?? '') + '/' + room.code
  const outdated = (!directory || publicHost()) && rooms?.some((room) => room.revision !== c.revision)
  const active = !failed && !outdated ? visible.find((room) => key(room) === selected) : undefined
  const row = (room: RoomInfo) => {
    const Icon = symbols[room.rules.mode]
    return (
      <button
        class="directory-row server-row"
        key={key(room)}
        aria-label={tr('Preview ') + room.world.name}
        aria-description={[
          room.title,
          tr(modeInfo[room.rules.mode].name),
          tr('{players} of {capacity} players', { players: room.humans, capacity: room.rules.capacity }),
        ].join(', ')}
        aria-controls="directory-detail"
        aria-pressed={active === room}
        onClick={() => select(key(room))}
      >
        <span class={'directory-symbol ' + room.rules.mode} title={tr(modeInfo[room.rules.mode].name)}>
          <Icon aria-hidden="true" />
        </span>
        <span class="directory-name">
          <b>{room.world.name}</b>
          {room.title && room.title !== room.world.name && <small>{room.title}</small>}
        </span>
        <span class="directory-count">
          <UsersRound />
          {room.humans}/{room.rules.capacity}
        </span>
      </button>
    )
  }
  const partners = visible.filter((room) => room.remote)
  return (
    <DirectoryBrowser
      source={
        practiceSite()
          ? tr('Rooms in this browser')
          : directory
            ? tr('Public servers · beezers.io')
            : tr('Rooms on ') + new URL(currentServer()).host
      }
      label={'servers'}
      placeholder={tr('Name, IP, author, mode or mod')}
      query={query}
      change={filter}
      refresh={() => reload((n) => n + 1)}
      count={visible.length}
      icon={WorldMap}
      hint={tr('See the map, teams and rules before joining.')}
      selected={active ? key(active) : undefined}
      detail={
        active && (
          <RoomCard key={key(active)} {...props} directory={directory && !active.remote} room={active} />
        )
      }
      footer={phoneApp() && <p>{tr('Play online as a guest. Quick Play and flag practice work offline.')}</p>}
    >
      {failed ? (
        <p class="error-text" role="alert">
          {tr('Couldn’t load the room list. Check the connection and refresh.')}
        </p>
      ) : !rooms ? (
        <div class="loader" />
      ) : outdated ? (
        <ReloadCatalog />
      ) : !index.length ? (
        <div class="empty-state">
          <UsersRound />
          <h3>{tr('No public servers configured')}</h3>
          <p>{tr('Join a private server with a code or host one for friends.')}</p>
        </div>
      ) : !visible.length ? (
        <p class="directory-empty">{tr('No matching servers')}</p>
      ) : (
        <>
          {visible.filter((room) => !room.remote).map(row)}
          {partners.length > 0 && <h3>{tr('Community servers')}</h3>}
          {partners.map(row)}
        </>
      )}
    </DirectoryBrowser>
  )
}
function Code(props: MenuProps & { initial: string }) {
  const [action] = useState<'join' | 'watch' | undefined>(() => {
    if (!publicHost() || !props.initial) return
    const url = new URL(location.href)
    const intent =
      (props.serverView?.screen === 'code' && props.serverView.action) || url.searchParams.get('play')
    if (url.searchParams.has('play')) {
      url.searchParams.delete('play')
      history.replaceState(null, '', url)
    }
    return intent === 'join' || intent === 'watch' ? intent : undefined
  })
  const [code, change] = useState(roomCode(props.initial))
  const [destination, setDestination] = useState('')
  const [invalid, setInvalid] = useState(false)
  const canSwitch = !practiceSite() && !phoneApp()
  const local = localRoomOnly()
  const [missingLocal, markMissing] = useState('')
  const online = () => openRoomServer(publicArena, code, props.switchServer)
  const input = useRef<HTMLInputElement>(null)
  function editRoom(value: string) {
    const raw = value.trim()
    let next = roomCode(raw)
    let server = ''
    const link = raw.includes('?') || raw.includes('://')
    if (link) {
      try {
        const invite = gameAddress(raw)
        next = invite.code
        if (next && invite.url !== currentServer()) server = invite.url
      } catch {
        next = ''
      }
    }
    setInvalid(link && !next)
    setDestination(server)
    change(next)
    return next
  }
  useEffect(() => {
    if (!props.initial) input.current?.focus({ preventScroll: true })
  }, [])
  const [room, setRoom] = useState<RoomInfo>()
  const [error, warn] = useState('')
  useEffect(() => {
    setRoom(undefined)
    markMissing('')
    warn('')
    if (code.length !== 6 || destination) return
    const ctrl = new AbortController()
    let poll: ReturnType<typeof setTimeout>
    const query = async () => {
      try {
        const rx = await arenaData(`/api/rooms/${code}`, { signal: ctrl.signal })
        if (ctrl.signal.aborted) return
        if (rx.status === 404 && local) {
          setRoom(undefined)
          markMissing(code)
          warn('')
          return
        }
        if (rx.status === 404)
          throw new Error(tr('Room not found. Check the code and server with your host.'))
        if (!rx.ok) throw new Error(tr('Could not check the room. Try again.'))
        const result = await rx.json()
        if (!ctrl.signal.aborted) {
          setRoom(result)
          warn('')
        }
      } catch (e) {
        if (!ctrl.signal.aborted) {
          setRoom(undefined)
          warn(e instanceof Error ? e.message : tr('Could not reach that room.'))
        }
      }
      if (!ctrl.signal.aborted) poll = setTimeout(query, 4400)
    }
    void query()
    return () => {
      ctrl.abort()
      clearTimeout(poll)
    }
  }, [code, destination, local])
  const { catalog: c } = props
  useEffect(() => {
    if (action && (error || missingLocal || (room && room.revision !== c.revision))) props.revealRoom?.()
  }, [action, error, missingLocal, room, c.revision])
  return (
    <div class="stack">
      {!destination && !local && <RoomHost switchServer={props.switchServer} screen="code" code={code} />}
      <div class="code-entry">
        <h3>{tr('Room code')}</h3>
        <p>
          {practiceSite()
            ? tr('Use a room code from another tab of this browser.')
            : local
              ? tr(
                  'Enter a six-character code for Beezers.io or this computer. For LAN games, paste the full invite link.',
                )
              : tr('Enter the six-character room code or paste an invite link.')}
        </p>
        <input
          type="text"
          ref={input}
          placeholder="ABC234"
          value={code}
          autoComplete="off"
          spellcheck={false}
          aria-label={tr('Room code')}
          onPaste={(e) => {
            // Replace a previous code when pasting an entire invitation.
            const text = e.clipboardData?.getData('text/plain')
            if (text && (text.includes('?') || text.includes('://') || roomCode(text).length === 6)) {
              e.preventDefault()
              e.currentTarget.value = editRoom(text)
            }
          }}
          onInput={(e) => {
            e.currentTarget.value = editRoom(e.currentTarget.value)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || destination) return
            if (local && code.length === 6 && missingLocal === code) online()
            else if (room?.code === code && room.revision === c.revision)
              e.currentTarget.closest('.stack')?.querySelector<HTMLButtonElement>('.join-server')?.click()
          }}
        />
        {local && !destination && !invalid && (
          <button
            type="button"
            class={room?.code === code ? 'link' : 'primary compact'}
            disabled={code.length !== 6}
            onClick={online}
          >
            <Globe2 /> {tr('Find room on Beezers.io')}
          </button>
        )}
      </div>
      {invalid ? (
        <p role="alert" class="error-text">
          {tr('Paste a full invite link or enter the six-character code.')}
        </p>
      ) : destination ? (
        canSwitch ? (
          <div class="server-current invite-destination">
            <Server />
            <div>
              <b>
                {tr('Room')} {code}
              </b>
              <p>{destination}</p>
            </div>
            <button
              class="primary compact"
              onClick={() => openRoomServer(destination, code, props.switchServer)}
            >
              {tr('Connect')}
            </button>
          </div>
        ) : (
          <p role="alert" class="error-text">
            {tr('This invite belongs to a different server. Open the link in a browser.')}
          </p>
        )
      ) : error ? (
        <p role="alert" class="error-text">
          {error}
        </p>
      ) : room && room.revision !== c.revision ? (
        <ReloadCatalog />
      ) : room && room.code === code ? (
        <RoomCard {...props} room={room} publicAction={code === props.initial ? action : undefined} />
      ) : (
        code.length === 6 && missingLocal !== code && <div class="loader" />
      )}
    </div>
  )
}

function numberRange(low: number, high: number) {
  return Array.from({ length: high - low + 1 }, (_, i) => i + low)
}
function NumberField({
  value,
  label,
  items,
  unit = '',
  zero = '',
  change,
}: {
  value: number
  label: string
  items: number[]
  unit?: string
  zero?: string
  change: (v: number) => void
}) {
  return (
    <label class="form-label">
      {label}
      <select aria-label={label} value={value} onChange={(e) => change(+e.currentTarget.value)}>
        {items.map((i) => (
          <option key={i} value={i}>
            {i === 0 && zero ? zero : i + unit}
          </option>
        ))}
      </select>
    </label>
  )
}
function adjust(c: Catalog, old: Rules, patch: Partial<Rules>): Rules {
  const result = { ...old, ...patch }
  if (patch.mode && old.goal)
    result.goal = (patch.mode === c.defaults.mode && c.defaults.goal) || modeInfo[patch.mode].goal
  if (result.mode !== 'solo') result.capacity = Math.max(result.capacity, result.teams.length)
  if (result.mode !== 'solo' && result.maxPerTeam)
    result.maxPerTeam = Math.min(result.capacity, Math.max(result.maxPerTeam, seatsPerTeam(result)))
  result.fill = Math.min(result.fill, result.capacity)
  return result
}
function seatsPerTeam(rules: Rules) {
  if (allowsRogues(rules)) return 1
  return Math.ceil(rules.capacity / Math.max(2, rules.teams.length))
}
function Host({ catalog: base, prefs: p, launch, switchServer, serverView }: MenuProps) {
  const [initial, started] = useState(serverView?.screen === 'host' ? serverView.mod : undefined)
  const [mods, load] = useState<ModRecord[]>([])
  const [c, select] = useState(base)
  const initialMap = (map: string) => {
    const preset = installedWorld(c.maps[map].surface)?.preset
    const rules = newRules({ ...p, map, mode: preset?.mode ?? p.mode }, c)
    const teams = preset
      ? rules.teams.map((id) => ({ palette: c.teams[id].palette, name: c.teams[id].name }))
      : []
    return { ...rules, ...designRules(c, teams) }
  }
  const [r, set] = useState<Rules>(() => initialMap(p.map))
  const [editing, edit] = useState<number>()
  const [lobby, wait] = useState(true)
  const [issue, warn] = useState('')
  const update = (patch: Partial<Rules>) => set((old) => adjust(c, old, patch))
  const map = c.maps[r.map]
  const changeMap = (id: string) => {
    if (!installedWorld(map.surface) && !installedWorld(c.maps[id].surface)) return update({ map: id })
    set({ ...initialMap(id), difficulty: r.difficulty, modSettings: r.modSettings })
  }
  const info = modeInfo[r.mode]
  const teamLimit = Math.min(
    map.bases.length,
    new Set(Object.values(c.teams).map((t) => c.palettes[t.palette].body.toLowerCase())).size,
  )
  const solo = r.mode === 'solo'
  const eligible = solo || (r.teams.length >= 2 && r.teams.length <= teamLimit)
  // Keep custom designs in the draft if the host switches back from FFA.
  // Only send the sides that are active in the selected mode.
  const rules = matchSides(r)
  const roomTeams = roomCatalog(c, rules)
  const changeTeams = (teams: TeamDesign[]) => update(designRules(c, teams))
  if (editing !== undefined)
    return (
      <TeamEditor
        catalog={c}
        teams={r.teamDesigns ?? []}
        index={editing}
        done={(value) => {
          if (value) {
            const choices = [...(r.teamDesigns ?? [])]
            choices[editing] = value
            changeTeams(choices)
          }
          edit(undefined)
        }}
      />
    )
  return (
    <form
      class="stack host-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (!eligible || initial) return
        try {
          validateRules(c, rules)
          warn('')
          launch(
            {
              ...joinPrefs(p, c),
              action: 'create',
              ...(solo ? { team: rogue } : { chooseTeam: true }),
              rules,
              lobby,
              mods: mods.map((m) => m.info.sha256),
            },
            c,
          )
        } catch (error) {
          warn(error instanceof Error ? error.message : tr('Check your room settings.'))
        }
      }}
    >
      <RoomHost switchServer={switchServer} screen="host" />
      <div class="tip">
        <LockKeyhole />
        {singleTab()
          ? tr('Play against bots in this tab.')
          : practiceSite()
            ? tr('Use the room code in another tab of this browser.')
            : localRoomOnly()
              ? tr('Only players on this computer can join this room.')
              : publicHost()
                ? tr('Private server · Friends can join on Beezers.io with your six-character code.')
                : tr('Share the invite link so friends connect to this server.')}
      </div>
      {supportsMods() && (
        <PrivateMods
          picked={mods}
          initial={initial}
          started={() => started(undefined)}
          change={(next) => {
            const catalog = applyMods(
              base,
              next.map((m) => m.pack),
            )
            const teams = (r.teamDesigns ?? []).filter((d) => Object.hasOwn(catalog.palettes, d.palette))
            const preset = initial ? next[0]?.pack : undefined
            const mapId =
              preset?.maps?.[0]?.id ??
              preset?.variants?.[0]?.id ??
              (Object.hasOwn(catalog.maps, r.map) ? r.map : base.defaults.map)
            const modSettings = Object.fromEntries(
              Object.entries(r.modSettings ?? {}).filter(([id]) => next.some((m) => m.info.id === id)),
            )
            const flagSettings = Object.fromEntries(
              Object.entries(r.flagSettings ?? {}).filter(([id]) => Object.hasOwn(catalog.flags, id)),
            )
            set(
              adjust(catalog, r, {
                map: mapId,
                ...designRules(catalog, teams),
                modSettings: Object.keys(modSettings).length ? modSettings : undefined,
                flagSettings: Object.keys(flagSettings).length ? flagSettings : undefined,
              }),
            )
            load(next)
            select(catalog)
          }}
        />
      )}
      <div class="host-grid">
        <div class="map-config">
          <MapArt map={map} catalog={roomTeams} teams={rules.teams} />
          <div class="stack tight">
            <label class="form-label">
              {tr('Map')}
              <select aria-label={tr('Map')} value={r.map} onChange={(e) => changeMap(e.currentTarget.value)}>
                {ordered(c.maps).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label class="form-label">
              {tr('Mode')}
              <select
                aria-label={tr('Mode')}
                value={r.mode}
                onChange={(e) => update({ mode: e.currentTarget.value as Mode })}
              >
                {modes.map((id) => (
                  <option key={id} value={id}>
                    {tr(modeInfo[id].name)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <div class="stack tight">
          <div class="numeric-grid">
            <NumberField
              label={tr('Player limit')}
              items={numberRange(Math.max(2, rules.teams.length), MAX_PLAYERS)}
              value={r.capacity}
              change={(capacity) => update({ capacity })}
            />
            <NumberField
              label={tr('Fill with bots to')}
              items={numberRange(0, Math.min(MAX_BOTS, r.capacity))}
              value={r.fill}
              zero="Off"
              change={(fill) => update({ fill })}
            />
            <NumberField
              label={tr('Time limit')}
              items={numberRange(0, 30)}
              zero="No time limit"
              unit=" min"
              value={r.minutes}
              change={(minutes) => update({ minutes })}
            />
            <NumberField
              label={tr('Goal · ') + tr(info.unit)}
              items={numberRange(0, 200)}
              zero="No score limit"
              value={r.goal}
              change={(goal) => update({ goal })}
            />
            {!solo && (
              <NumberField
                label={tr('Limit per team')}
                items={[0, ...numberRange(seatsPerTeam(r), r.capacity)]}
                zero="No team limit"
                value={r.maxPerTeam ?? 0}
                change={(value) => update({ maxPerTeam: value || undefined })}
              />
            )}
          </div>

          {solo ? (
            <div class="team-tags">
              <span>
                <i style={{ background: roguePalette.body }} />
                {tr('Rogue')}
              </span>
              <p>{tr('Everyone plays for themselves.')}</p>
            </div>
          ) : (
            <TeamList
              catalog={c}
              teams={r.teamDesigns ?? []}
              limit={teamLimit}
              change={changeTeams}
              edit={edit}
            />
          )}
        </div>
      </div>
      <div class="form-list">
        {r.fill > 0 && <BotPicker value={r.difficulty} change={(difficulty) => update({ difficulty })} />}
        <Row title={tr('Power flags')}>
          <Picker
            label={tr('Power flags')}
            value={r.flags}
            change={(flags) => update({ flags })}
            options={
              Object.values(c.flags).some((f) => f.sticky)
                ? [
                    ['all', tr('All')],
                    ['boosts', tr('Boosts only')],
                    ['none', tr('Off')],
                  ]
                : [
                    ['boosts', tr('Boosts only')],
                    ['none', tr('Off')],
                  ]
            }
          />
        </Row>
        {!solo && (
          <Row
            title={tr('Allow Rogues')}
            description={tr('Independent gray tanks can fight anyone, including each other.')}
          >
            <Switch label={tr('Allow Rogues')} on={!!r.rogues} toggle={(rogues) => update({ rogues })} />
          </Row>
        )}
        {r.mode === 'capture' && (
          <Row
            title={tr('Defenders explode on capture')}
            description={tr('Destroy every surviving tank on the team that lost its flag.')}
          >
            <Switch
              label={tr('Defenders explode on capture')}
              on={r.captureWipe !== false}
              toggle={(captureWipe) => update({ captureWipe })}
            />
          </Row>
        )}
        {!solo && (
          <Row
            title={tr('Random spawns')}
            description={tr('Start anywhere with open space. Turn off for team bases.')}
          >
            <Switch
              label={tr('Random spawns')}
              on={r.randomSpawn}
              toggle={(randomSpawn) => update({ randomSpawn })}
            />
          </Row>
        )}
        <Row title={tr('Jumping')}>
          <Switch label={tr('Jumping')} on={r.jump} toggle={(jump) => update({ jump })} />
        </Row>
        <Row title={tr('Ricochets')} description={tr('Shots bounce off walls while they have range left.')}>
          <Switch label={tr('Ricochets')} on={r.ricochet} toggle={(ricochet) => update({ ricochet })} />
        </Row>
        {r.mode !== 'solo' && r.mode !== 'crown' && (
          <Row title={tr('Friendly fire')}>
            <Switch
              label={tr('Friendly fire')}
              on={r.friendlyFire}
              toggle={(friendlyFire) => update({ friendlyFire })}
            />
          </Row>
        )}
      </div>
      <WorldSettings catalog={c} rules={r} mods={mods} change={update} />
      <div class="stack tight room-access">
        <Row
          title={tr('Wait in lobby')}
          description={tr('Chat and check who’s ready before the match begins.')}
        >
          <Switch label={tr('Wait in lobby')} on={lobby} toggle={wait} />
        </Row>
      </div>
      {issue && (
        <p class="error-text" role="alert">
          {issue}
        </p>
      )}
      <button class="primary" type="submit" disabled={!eligible || !!initial}>
        <Plus />
        {singleTab()
          ? tr('Create bot match')
          : practiceSite()
            ? tr('Create code-only room')
            : tr('Create private room')}
      </button>
    </form>
  )
}
export function Rooms(props: MenuProps & PopupProps) {
  const [local, chooseLocal] = useState(false)
  const initial = props.inviteCode ?? new URLSearchParams(location.search).get('room') ?? ''
  const [tab, select] = useState<RoomTab>(() => {
    if (initial && !singleTab()) return 'code'
    const view = props.serverView?.screen ?? new URLSearchParams(location.search).get('multiplayer')
    return view === 'host' || (view === 'code' && !singleTab()) ? view : 'browse'
  })
  const tabs = [
    ['browse', UsersRound, practiceSite() ? tr('Browse') : tr('Public lobby')],
    ['code', KeyRound, tr('Join by code')],
    ['host', Plus, tr('Private server')],
    ['servers', Network, tr('LAN & hosts')],
  ] as const
  return (
    <DirectoryScreen
      title={tr('Multiplayer')}
      close={props.close}
      extra="rooms"
      section={tab}
      split={tab === 'browse'}
      sidebar={
        <nav class="directory-sidebar server-tabs" aria-label={tr('Multiplayer')}>
          {tabs
            .filter(
              ([id]) =>
                (id !== 'servers' || (!practiceSite() && !phoneApp())) && (id !== 'code' || !singleTab()),
            )
            .map(([id, Icon, label]) => (
              <button
                key={id}
                class={tab === id ? 'chosen' : ''}
                aria-pressed={tab === id}
                onClick={() => {
                  if (id !== 'host') chooseLocal(false)
                  select(id)
                }}
              >
                <Icon />
                {label}
              </button>
            ))}
        </nav>
      }
    >
      {tab === 'browse' ? (
        <Browse {...props} directory={!practiceSite()} />
      ) : tab === 'code' ? (
        <Code {...props} initial={initial} />
      ) : tab === 'servers' ? (
        <>
          <Servers switchServer={props.switchServer} />
          {!publicHost() && <Browse {...props} />}
        </>
      ) : !local && localRoomOnly() && !(props.serverView?.screen === 'host' && props.serverView.mod) ? (
        <HostLocation
          switchServer={props.switchServer}
          local={() => chooseLocal(true)}
          network={() => select('servers')}
        />
      ) : (
        <Host {...props} />
      )}
    </DirectoryScreen>
  )
}
