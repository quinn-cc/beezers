import { practiceSite, arenaData, singleTab, phoneApp } from '../transport.js'
import { HostedLobby, onLocalHost, onPublicHost, Servers } from './lan.js'
import { Network } from 'lucide-preact'
import { designRules, roomCatalog } from '../../shared/teams.js'
import { TeamEditor, TeamList, MatchChoices } from './teams.js'
import { useEffect, useState } from 'preact/hooks'
import { Bot, Eye, KeyRound, LockKeyhole, Play, Plus, RotateCw, UsersRound } from 'lucide-preact'
import type { Catalog, Mode, Rules, TeamDesign } from '../../shared/content.js'
import { modeInfo, type RoomInfo } from '../../shared/types.js'
import { ordered } from '../profile.js'
import { clock, Picker, Popup, Switch, type PopupProps } from './common.js'
import { joinPrefs, newRules, type MenuProps } from './home.js'
import { Row } from './options.js'
import { BotPicker, MapArt, modes } from './quick.js'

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
      <h3>New blueprints available</h3>
      <p>The host changed its content since you opened the game.</p>
      <button class="primary" onClick={() => location.reload()}>
        Reload game
      </button>
    </div>
  )
}
function RoomCard({ room, catalog: c, prefs: p, launch }: MenuProps & { room: RoomInfo }) {
  const r = room.rules,
    full = room.humans >= r.capacity
  const enter = (watch: boolean) =>
    launch({ ...joinPrefs(p, c), action: watch ? 'watch' : 'join', code: room.code })
  const map = c.maps[r.map]
  return (
    <div class="room-card">
      <MapArt map={map} catalog={roomCatalog(c, r)} teams={r.teams} />
      <div class="room-title">
        <h3>
          {room.waiting ? room.waiting.leader + ' · ' : ''}
          {modeInfo[r.mode].name}
        </h3>
        <b>
          {map.name} · {room.code}
        </b>
        {room.membersOnly && <span class="small">Members only</span>}
        <div class="room-counts">
          <span title="Players">
            <UsersRound />
            {room.humans}/{r.capacity}
          </span>
          <span title="Bots">
            <Bot />
            {room.bots}
          </span>
          <span title="Spectators">
            <Eye />
            {room.viewers}
          </span>
          <span>
            {room.waiting
              ? 'Lobby · ' + room.waiting.ready + ' ready'
              : room.stage === 'play'
                ? clock(room.remaining)
                : room.stage === 'ready'
                  ? 'Starting'
                  : 'Results'}
          </span>
        </div>
      </div>
      <div class="join-pair">
        <button class="secondary compact" onClick={() => enter(true)}>
          <Eye />
          Watch
        </button>
        <button class="primary compact" disabled={full} onClick={() => enter(false)}>
          {full ? 'Full' : 'Join'}
        </button>
      </div>
    </div>
  )
}
function Browse(props: MenuProps) {
  const [rooms, list] = useState<RoomInfo[]>()
  const [revision, reload] = useState(0)
  const [failed, error] = useState(false)
  const { catalog: c, prefs: p, launch } = props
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
              ? 'beezers.io rooms'
              : onLocalHost()
                ? 'Local rooms'
                : 'Public rooms'}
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
          <h3>No open matches yet</h3>
          <p>
            {singleTab()
              ? 'This browser can run a match with bots in this tab. Shared rooms need a browser with SharedWorker support.'
              : practiceSite()
                ? 'Play with bots or join from another tab in this browser.'
                : 'Start a public match. Bots fill empty seats as players join.'}
          </p>
          <button
            class="primary"
            onClick={() => launch({ ...joinPrefs(p, c), action: 'public', rules: newRules(p, c) })}
          >
            <Play fill="currentColor" />
            {singleTab() ? 'Start bot match' : practiceSite() ? 'Start shared match' : 'Start public match'}
          </button>
        </div>
      ) : (
        <>
          {rooms.map((room) => (
            <RoomCard key={room.code} {...props} room={room} />
          ))}
          <button class="secondary" onClick={() => props.show('quick')}>
            Choose another map or mode
          </button>
        </>
      )}
    </div>
  )
}
function Code(props: MenuProps & { initial: string }) {
  const [code, change] = useState(roomCode(props.initial))
  const [preference, prefer] = useState(props.prefs.team)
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
  const { catalog: c, prefs: p } = props
  const team = room?.rules.teams.includes(preference) ? preference : (room?.rules.teams[0] ?? p.team)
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
              props.launch({ ...joinPrefs(p, c), team, action: 'join', code })
          }}
        />
      </div>
      {error ? (
        <p class="error-text">{error}</p>
      ) : room && room.revision !== c.revision ? (
        <ReloadCatalog />
      ) : room && room.code === code ? (
        <>
          <RoomCard {...props} prefs={{ ...p, team }} room={room} />
          <div class="stack tight">
            <h3>Preferred team</h3>
            <MatchChoices
              ids={room.rules.teams}
              catalog={roomCatalog(c, room.rules)}
              team={team}
              change={prefer}
            />
            <p class="small">Teams are balanced when you join. Watching uses a separate spectator slot.</p>
          </div>
        </>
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
function Host({ catalog: c, prefs: p, launch }: MenuProps) {
  const [r, set] = useState<Rules>(() => ({ ...newRules(p, c), ...designRules(c, []) }))
  const [editing, edit] = useState<number>()
  const [listed, list] = useState(false)
  const [lobby, wait] = useState(true)
  const [preference, prefer] = useState(p.team)
  const team = r.teams.includes(preference) ? preference : r.teams[0]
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
            if (team === r.teams[editing]) prefer(designRules(c, choices).teams[editing])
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
        if (eligible) launch({ ...joinPrefs(p, c), team, action: 'create', rules: r, listed, lobby })
      }}
    >
      <div class="tip">
        <LockKeyhole />
        {singleTab()
          ? 'Play against bots in this tab.'
          : practiceSite()
            ? listed
              ? 'Other tabs in this browser can find this room in Browse.'
              : 'Use the room code in another tab of this browser.'
            : listed
              ? 'This room will appear in the public list.'
              : 'Share the six-character room code with people you want to invite.'}
      </div>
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
          {!!r.teams.length && (
            <label class="form-label">
              Join as
              <select aria-label="Join as" value={team} onChange={(e) => prefer(e.currentTarget.value)}>
                {r.teams.map((id) => (
                  <option key={id} value={id}>
                    {roomTeams.teams[id].name}
                  </option>
                ))}
              </select>
            </label>
          )}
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
        {!singleTab() && (
          <Row
            title={practiceSite() ? 'Show in Browse' : 'Public listing'}
            description={
              practiceSite()
                ? 'List the room for other tabs in this browser.'
                : 'Let other players find the room in Browse.'
            }
          >
            <Switch label={practiceSite() ? 'Show in Browse' : 'Public listing'} on={listed} toggle={list} />
          </Row>
        )}
        <Row title="Wait in lobby" description="Chat and check who’s ready before the match begins.">
          <Switch label="Wait in lobby" on={lobby} toggle={wait} />
        </Row>
      </div>
      <button class="primary" type="submit" disabled={!eligible}>
        <Plus />
        {singleTab()
          ? 'Create bot match'
          : practiceSite()
            ? listed
              ? 'Create shared room'
              : 'Create code-only room'
            : listed
              ? 'Create public room'
              : 'Create private room'}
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
              ['browse', UsersRound, 'Browse'],
              ['code', KeyRound, 'Join by code'],
              ['host', Plus, 'Create'],
              ['servers', Network, 'Servers'],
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
        ) : tab === 'servers' ? (
          <Servers switchServer={props.switchServer} />
        ) : (
          <Host {...props} />
        )}
      </div>
    </Popup>
  )
}
