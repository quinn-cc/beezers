import { practiceSite, arenaData, singleTab, phoneApp, supportsMods } from '../transport.js'
import { communityOrigin } from '../../shared/lan.js'
import { HostedLobby, onLocalHost, onPublicHost, Servers } from './lan.js'
import { Check, ChevronDown, Globe2, Network, PackageOpen, Download } from 'lucide-preact'
import { applyMods, type ModRecord } from '../../shared/mods.js'
import { validateRules } from '../../shared/validate.js'
import { modSize } from '../mod-bank.js'
import { useMods, ModBank, PrivateMods, ModLabel, DownloadGame } from './mods.js'
import { designRules, roomCatalog } from '../../shared/teams.js'
import { TeamEditor, TeamList } from './teams.js'
import { useEffect, useState, useRef } from 'preact/hooks'
import { Bot, Eye, KeyRound, LockKeyhole, Plus, RotateCw, UsersRound } from 'lucide-preact'
import type { Catalog, Mode, Rules, TeamDesign } from '../../shared/content.js'
import { botLevels, modeInfo, type RoomInfo } from '../../shared/types.js'
import { ordered } from '../profile.js'
import { clock, roundDuration, Picker, Popup, Switch, type PopupProps } from './common.js'
import { joinPrefs, newRules, type MenuProps } from './home.js'
import { Row } from './options.js'
import { BotPicker, MapArt, modes } from './quick.js'

type RoomTab = 'browse' | 'code' | 'host' | 'servers' | 'mods'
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
      <h3>New blueprints available</h3>
      <p>The host changed its content since you opened the game.</p>
      <button class="primary" onClick={() => location.reload()}>
        Reload game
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
function Requirements({ room, local }: { room: RoomInfo; local: Map<string, ModRecord> }) {
  return (
    <div class="stack tight requirements">
      <h3>Required mods</h3>
      {room.mods.length ? (
        room.mods.map((m) => <ModLabel key={m.sha256} info={m} ready={local.has(m.sha256)} />)
      ) : (
        <p>No mods required.</p>
      )}
    </div>
  )
}
function WorldDetails({ room, local }: { room: RoomInfo; local: Map<string, ModRecord> }) {
  const r = room.rules,
    w = room.world,
    mode = modeInfo[r.mode]
  const settings = [
    ['Mode', mode.name],
    ['Goal', r.goal + ' ' + mode.unit],
    ['Round', roundDuration(r.minutes)],
    ['Players', 'Up to ' + r.capacity],
    ['Bots', r.fill ? 'Fill to ' + r.fill + ' · ' + botLevels[r.difficulty] : 'Off'],
    ['Flags', r.flags === 'none' ? 'Off' : r.flags === 'all' ? 'All' : 'Positive'],
    ['Jumping', r.jump ? 'On' : 'Off'],
    ['Ricochets', r.ricochet ? 'On' : 'Off'],
    ['Friendly fire', r.friendlyFire ? 'On' : 'Off'],
    ['Spawn', r.randomSpawn ? 'Anywhere' : 'Bases'],
    ['Gravity', w.gravity + ' m/s²'],
    ['World', w.size.join(' × ') + ' m'],
  ]
  return (
    <div class="stack room-detail">
      <p>{w.description}</p>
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
      </div>
      <p class="small">
        {w.buildings} structures · {w.gates} gate pairs · {r.flags === 'none' ? 0 : w.pickups} flag sites
      </p>
    </div>
  )
}
function RoomCard({ room, catalog: c, prefs: p, launch, switchServer }: MenuProps & { room: RoomInfo }) {
  const r = room.rules,
    full = room.humans >= r.capacity
  const [open, expand] = useState(false)
  const [visit, ask] = useState(false)
  const [intent, confirm] = useState<'join' | 'watch'>()
  const [issue, warn] = useState('')
  const prompt = useRef<HTMLDivElement>(null)
  const needsApp = room.mods.length > 0 && !supportsMods()
  const library = useMods(room.mods)
  const missing = room.mods.filter((m) => !library.saved.has(m.sha256))
  const total = missing.reduce((n, m) => n + m.bytes, 0)
  useEffect(() => {
    if (!intent) return
    prompt.current?.focus({ preventScroll: true })
    prompt.current?.scrollIntoView({ block: 'nearest' })
  }, [intent])
  function enter(action: 'join' | 'watch', cache = library.saved) {
    warn('')
    if (needsApp) return confirm(action)
    if (room.remote) return
    if (room.mods.some((m) => !cache.has(m.sha256))) {
      confirm(action)
      return
    }
    try {
      const catalog = applyMods(
        c,
        room.mods.map((m) => cache.get(m.sha256)!.pack),
      )
      const rules = validateRules(catalog, r)
      const team = rules.teams.includes(p.team) ? p.team : rules.teams[0]
      launch(
        {
          ...joinPrefs(p, c),
          team,
          action,
          ...(action === 'join' ? { chooseTeam: true } : {}),
          code: room.code,
          mods: room.mods.map((m) => m.sha256),
        },
        catalog,
      )
    } catch (e) {
      warn(e instanceof Error ? e.message : 'Incompatible mod set.')
    }
  }
  async function accept() {
    if (!intent || needsApp) return
    const next = await library.acquire(missing)
    if (next) {
      confirm(undefined)
      enter(intent, next)
    }
  }
  const version = room.mods.map((m) => m.name + ' v' + m.version).join(', ')
  return (
    <article class={'server-card' + (open ? ' expanded' : '')}>
      <div class="room-card">
        <button
          class="room-preview"
          aria-label={'Preview ' + room.world.name}
          aria-expanded={open}
          onClick={() => expand(!open)}
        >
          <Preview room={room} catalog={c} />
          <span>
            {open ? 'Hide details' : 'World details'}
            <ChevronDown />
          </span>
        </button>
        <div class="room-title">
          <div class="server-name">
            {room.title ?? (room.waiting ? room.waiting.leader + '’s room' : 'Private room')} ·{' '}
            {room.remote && communityOrigin(room.remote) ? new URL(room.remote).host : room.code}
          </div>
          <h3>{room.world.name}</h3>
          <b>
            {r.maxPerTeam === 1 ? r.teams.map(() => '1').join('v') + ' · ' : ''}
            {modeInfo[r.mode].name} · {roundDuration(r.minutes)}
          </b>
          {room.membersOnly && <span class="small">Members only</span>}
          <div class="room-counts">
            <span title="Players">
              <UsersRound />
              {room.humans}/{r.capacity}
            </span>
            {!r.fill && !room.bots ? (
              <span>No bots</span>
            ) : (
              <span title="Bots">
                <Bot />
                {room.bots}
              </span>
            )}
            <span title="Observers">
              <Eye />
              {room.viewers}
            </span>
            <span>
              {room.idle
                ? 'Open'
                : room.waiting
                  ? 'Lobby · ' + room.waiting.ready + ' ready'
                  : room.stage === 'play'
                    ? r.minutes === 0
                      ? 'In play'
                      : clock(room.remaining)
                    : room.stage === 'ready'
                      ? 'Starting'
                      : 'Results'}
            </span>
          </div>
          <button
            type="button"
            class={'mod-status' + (missing.length ? ' missing' : '')}
            onClick={() => expand(!open)}
          >
            {room.mods.length ? (
              <>
                <PackageOpen />
                {needsApp ? 'App required' : 'Required'} · {version}
                {!missing.length ? ' · Installed' : ''}
              </>
            ) : (
              <>
                <Check />
                No mods required
              </>
            )}
          </button>
        </div>
        {room.remote && !needsApp ? (
          <div class="join-pair">
            <button
              class="secondary compact"
              onClick={() => {
                expand(true)
                ask(!visit)
              }}
            >
              {visit ? 'Cancel' : 'Visit host'}
            </button>
          </div>
        ) : (
          <div class="join-pair">
            <button
              class="secondary compact"
              disabled={!!intent || library.busy}
              onClick={() => enter('watch')}
            >
              <Eye />
              Join as observer
            </button>
            <button
              class="primary compact join-server"
              disabled={full || !!intent || library.busy}
              onClick={() => enter('join')}
            >
              {full ? 'Full' : 'Join'}
            </button>
          </div>
        )}
      </div>
      {visit && room.remote && communityOrigin(room.remote) && (
        <div class="room-detail stack" role="dialog" aria-label="Open community server">
          <h3>Visit {new URL(room.remote).host}?</h3>
          <p class="small">
            This server is run independently. Your Beezers sign-in stays here. Check the server and its
            required mods before joining.
          </p>
          <div class="mod-actions">
            <button class="secondary compact" onClick={() => ask(false)}>
              Cancel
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
              Open server
            </button>
          </div>
        </div>
      )}
      {intent && needsApp ? (
        <div
          class="room-detail stack app-required"
          ref={prompt}
          role="dialog"
          tabIndex={-1}
          aria-label="Beezers app required"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              confirm(undefined)
            }
          }}
        >
          <h3>
            {room.world.name} requires {version}
          </h3>
          <p>
            Mods are only available in the installed game. Download Beezers for the full experience and{' '}
            {intent === 'watch' ? 'to join this world as an observer' : 'to join this world'}.
          </p>
          <div class="mod-actions">
            <button class="secondary compact" onClick={() => confirm(undefined)}>
              Cancel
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
          aria-label="Download required mods"
        >
          <h3>
            {'Download ' +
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
            This server provides the blueprints. Beezers checks each file before using it and keeps a copy for
            later visits.
          </p>
          <div class="mod-actions">
            <button
              class="secondary compact"
              onClick={() => {
                library.cancel()
                confirm(undefined)
              }}
            >
              Cancel
            </button>
            <button
              class="primary compact"
              disabled={library.busy || (full && intent === 'join')}
              onClick={() => void accept()}
            >
              <Download />
              {library.busy
                ? 'Checking files…'
                : 'Download & ' + (intent === 'join' ? 'join' : 'observe') + ' · ' + modSize(total)}
            </button>
          </div>
        </div>
      ) : open ? (
        <WorldDetails room={room} local={library.saved} />
      ) : null}
      {(issue || library.error) && (
        <p role="alert" class="room-detail error-text">
          {issue || library.error}
        </p>
      )}
    </article>
  )
}
function Browse(props: MenuProps) {
  const [rooms, list] = useState<RoomInfo[]>()
  const [revision, reload] = useState(0)
  const [failed, error] = useState(false)
  const { catalog: c } = props
  useEffect(() => {
    const ctrl = new AbortController()
    const load = async () => {
      try {
        const r = await arenaData('/api/rooms', { signal: ctrl.signal })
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
  }, [revision])
  return (
    <div class="stack">
      <div class="subhead room-sources">
        <h3>
          {practiceSite()
            ? 'Rooms in this browser'
            : (props.switchServer || phoneApp()) && onPublicHost()
              ? 'Public servers · beezers.io'
              : onLocalHost()
                ? 'Local servers'
                : 'Public servers'}
        </h3>
        <HostedLobby switchServer={props.switchServer} />
        <button class="link" onClick={() => reload((n) => n + 1)}>
          <RotateCw />
          Refresh
        </button>
      </div>
      {phoneApp() && <p class="small">Play online as a guest. Quick Play and flag practice work offline.</p>}
      {failed ? (
        <p class="error-text">Couldn’t load the room list. Check the connection and refresh.</p>
      ) : !rooms ? (
        <div class="loader" />
      ) : rooms.some((room) => room.revision !== c.revision) ? (
        <ReloadCatalog />
      ) : !rooms.length ? (
        <div class="empty-state">
          <UsersRound />
          <h3>No public servers configured</h3>
          <p>Join a private server with a code or host one for friends.</p>
        </div>
      ) : (
        <>
          {rooms
            .filter((room) => !room.remote)
            .map((room) => (
              <RoomCard key={room.code} {...props} room={room} />
            ))}
          {!phoneApp() && rooms.some((room) => room.remote && communityOrigin(room.remote)) && (
            <>
              <h3>Community servers</h3>
              {rooms
                .filter((room) => room.remote && communityOrigin(room.remote))
                .map((room) => (
                  <RoomCard key={room.remote + '/' + room.code} {...props} room={room} />
                ))}
            </>
          )}
        </>
      )}
    </div>
  )
}
function Code(props: MenuProps & { initial: string }) {
  const [code, change] = useState(roomCode(props.initial))
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!props.initial) input.current?.focus({ preventScroll: true })
  }, [])
  const [room, setRoom] = useState<RoomInfo>()
  const [error, warn] = useState('')
  useEffect(() => {
    setRoom(undefined)
    warn('')
    if (code.length !== 6) return
    const ctrl = new AbortController()
    const query = async () => {
      try {
        const rx = await arenaData(`/api/rooms/${code}`, { signal: ctrl.signal })
        if (rx.status === 404) throw new Error('Room not found. Check the code with your host.')
        if (!rx.ok) throw new Error('Could not check the room. Try again.')
        const result = await rx.json()
        if (!ctrl.signal.aborted) {
          setRoom(result)
          warn('')
        }
      } catch (e) {
        if (!ctrl.signal.aborted) {
          setRoom(undefined)
          warn(e instanceof Error ? e.message : 'Could not reach that room.')
        }
      }
    }
    void query()
    const poll = setInterval(query, 4400)
    return () => {
      ctrl.abort()
      clearInterval(poll)
    }
  }, [code])
  const { catalog: c } = props
  return (
    <div class="stack">
      <div class="code-entry">
        <h3>Room code</h3>
        <p>
          {practiceSite()
            ? 'Use a room code from another tab of this browser.'
            : 'Enter the six characters from your host’s match menu.'}
        </p>
        <input
          type="text"
          ref={input}
          placeholder="ABC234"
          value={code}
          autoComplete="off"
          spellcheck={false}
          aria-label="Room code"
          onInput={(e) => {
            let raw = e.currentTarget.value
            if (raw.includes('?room=')) raw = raw.split('?room=')[1]
            const next = roomCode(raw)
            e.currentTarget.value = next
            change(next)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && room?.code === code && room.revision === c.revision)
              e.currentTarget.closest('.stack')?.querySelector<HTMLButtonElement>('.join-server')?.click()
          }}
        />
      </div>
      {error ? (
        <p class="error-text">{error}</p>
      ) : room && room.revision !== c.revision ? (
        <ReloadCatalog />
      ) : room && room.code === code ? (
        <RoomCard {...props} room={room} />
      ) : (
        code.length === 6 && <div class="loader" />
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
  if (patch.mode) result.goal = patch.mode === c.defaults.mode ? c.defaults.goal : modeInfo[patch.mode].goal
  result.capacity = Math.max(result.capacity, result.teams.length)
  result.fill = Math.min(result.fill, result.capacity)
  return result
}
function Host({ catalog: base, prefs: p, launch }: MenuProps) {
  const [mods, load] = useState<ModRecord[]>([])
  const [c, select] = useState(base)
  const [r, set] = useState<Rules>(() => ({ ...newRules(p, c), ...designRules(c, []) }))
  const [editing, edit] = useState<number>()
  const [lobby, wait] = useState(true)
  const update = (patch: Partial<Rules>) => set((old) => adjust(c, old, patch))
  const map = c.maps[r.map]
  const info = modeInfo[r.mode]
  const teamLimit = Math.min(
    map.bases.length,
    new Set(Object.values(c.teams).map((t) => c.palettes[t.palette].body.toLowerCase())).size,
  )
  const eligible = r.teams.length >= 2 && r.teams.length <= teamLimit
  const roomTeams = roomCatalog(c, r)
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
        if (eligible)
          launch(
            {
              ...joinPrefs(p, c),
              action: 'create',
              chooseTeam: true,
              rules: r,
              lobby,
              mods: mods.map((m) => m.info.sha256),
            },
            c,
          )
      }}
    >
      <div class="tip">
        <LockKeyhole />
        {singleTab()
          ? 'Play against bots in this tab.'
          : practiceSite()
            ? 'Use the room code in another tab of this browser.'
            : 'Private server · Invite friends with your six-character code.'}
      </div>
      {supportsMods() && (
        <PrivateMods
          catalog={base}
          picked={mods}
          change={(next) => {
            const catalog = applyMods(
              base,
              next.map((m) => m.pack),
            )
            const teams = (r.teamDesigns ?? []).filter((d) => Object.hasOwn(catalog.palettes, d.palette))
            const mapId = Object.hasOwn(catalog.maps, r.map) ? r.map : base.defaults.map
            set(adjust(catalog, r, { map: mapId, ...designRules(catalog, teams) }))
            load(next)
            select(catalog)
          }}
        />
      )}
      <div class="host-grid">
        <div class="map-config">
          <MapArt map={map} catalog={roomTeams} teams={r.teams} />
          <div class="stack tight">
            <label class="form-label">
              Map
              <select aria-label="Map" value={r.map} onChange={(e) => update({ map: e.currentTarget.value })}>
                {ordered(c.maps).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label class="form-label">
              Mode
              <select
                aria-label="Mode"
                value={r.mode}
                onChange={(e) => update({ mode: e.currentTarget.value as Mode })}
              >
                {modes.map((id) => (
                  <option key={id} value={id}>
                    {modeInfo[id].name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <div class="stack tight">
          <div class="numeric-grid">
            <NumberField
              label="Player limit"
              items={numberRange(Math.max(2, r.teams.length), 24)}
              value={r.capacity}
              change={(capacity) => update({ capacity })}
            />
            <NumberField
              label="Fill with bots to"
              items={numberRange(0, r.capacity)}
              value={r.fill}
              zero="Off"
              change={(fill) => update({ fill })}
            />
            <NumberField
              label="Time limit"
              items={numberRange(1, 30)}
              unit=" min"
              value={r.minutes}
              change={(minutes) => update({ minutes })}
            />
            <NumberField
              label={'Goal · ' + info.unit}
              items={numberRange(1, 200)}
              value={r.goal}
              change={(goal) => update({ goal })}
            />
          </div>

          <TeamList
            catalog={c}
            teams={r.teamDesigns ?? []}
            limit={teamLimit}
            change={changeTeams}
            edit={edit}
          />
        </div>
      </div>
      <div class="form-list">
        {r.fill > 0 && <BotPicker value={r.difficulty} change={(difficulty) => update({ difficulty })} />}
        <Row title="Power flags">
          <Picker
            label="Power flags"
            value={r.flags}
            change={(flags) => update({ flags })}
            options={
              Object.values(c.flags).some((f) => f.sticky)
                ? [
                    ['all', 'All'],
                    ['boosts', 'Boosts only'],
                    ['none', 'Off'],
                  ]
                : [
                    ['boosts', 'Boosts only'],
                    ['none', 'Off'],
                  ]
            }
          />
        </Row>
        <Row title="Random spawns" description="Start anywhere with open space. Turn off for team bases.">
          <Switch
            label="Random spawns"
            on={r.randomSpawn}
            toggle={(randomSpawn) => update({ randomSpawn })}
          />
        </Row>
        <Row title="Jumping">
          <Switch label="Jumping" on={r.jump} toggle={(jump) => update({ jump })} />
        </Row>
        <Row title="Ricochets" description="Ordinary bolts can bounce twice.">
          <Switch label="Ricochets" on={r.ricochet} toggle={(ricochet) => update({ ricochet })} />
        </Row>
        {r.mode !== 'solo' && r.mode !== 'crown' && (
          <Row title="Friendly fire">
            <Switch
              label="Friendly fire"
              on={r.friendlyFire}
              toggle={(friendlyFire) => update({ friendlyFire })}
            />
          </Row>
        )}
      </div>
      <div class="stack tight room-access">
        <Row title="Wait in lobby" description="Chat and check who’s ready before the match begins.">
          <Switch label="Wait in lobby" on={lobby} toggle={wait} />
        </Row>
      </div>
      <button class="primary" type="submit" disabled={!eligible}>
        <Plus />
        {singleTab() ? 'Create bot match' : practiceSite() ? 'Create code-only room' : 'Create private room'}
      </button>
    </form>
  )
}
export function Rooms(props: MenuProps & PopupProps) {
  const initial = props.inviteCode ?? new URLSearchParams(location.search).get('room') ?? ''
  const [tab, select] = useState<RoomTab>(initial && !singleTab() ? 'code' : 'browse')
  return (
    <Popup title="Multiplayer" close={props.close} wide extra="room-popup">
      <div class="stack">
        <div class="selector server-tabs">
          {(
            [
              ['browse', UsersRound, practiceSite() ? 'Browse' : 'Public lobby'],
              ['code', KeyRound, 'Join by code'],
              ['host', Plus, 'Private server'],
              ['mods', PackageOpen, 'Mod bank'],
              ['servers', Network, 'LAN & hosts'],
            ] as const
          )
            .filter(
              ([tab]) =>
                (tab !== 'servers' || (!practiceSite() && !phoneApp())) && (tab !== 'code' || !singleTab()),
            )
            .map(([id, Icon, label]) => (
              <button
                key={id}
                class={tab === id ? 'chosen' : ''}
                aria-pressed={tab === id}
                onClick={(e) => {
                  select(id)
                  e.currentTarget.closest('.pop-body')?.scrollTo(0, 0)
                }}
              >
                <Icon />
                {label}
              </button>
            ))}
        </div>
        {tab === 'browse' ? (
          <Browse {...props} />
        ) : tab === 'code' ? (
          <Code {...props} initial={initial} />
        ) : tab === 'mods' ? (
          <ModBank catalog={props.catalog} />
        ) : tab === 'servers' ? (
          <Servers switchServer={props.switchServer} />
        ) : (
          <Host {...props} />
        )}
      </div>
    </Popup>
  )
}
