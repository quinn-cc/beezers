import { tr } from '../i18n.js'
import { roomVisibility, singleTab } from '../transport.js'
import { useEffect, useRef, useState } from 'preact/hooks'
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Crown,
  Eye,
  LogOut,
  Play,
  Send,
  UserMinus,
  UsersRound,
} from 'lucide-preact'
import { playableSides, rogue, roomCatalog, teamFull } from '../../shared/teams.js'
import {
  modeInfo,
  paletteFor,
  type LobbyState,
  type TeamRoster,
  type WaitingRoom,
} from '../../shared/types.js'
import type { Catalog } from '../../shared/content.js'
import { Popup, Emblem, roundDuration, type PopupProps } from './common.js'
import { RoomLink } from './match-panels.js'
import { MapArt } from './quick.js'
import './ready.css'

export function ReadyRoom({
  waiting,
  catalog,
  close,
  overField,
}: PopupProps & { waiting: WaitingRoom; catalog: Catalog; overField?: boolean }) {
  const { send, state } = waiting
  return 'players' in state ? (
    <TeamSelection catalog={catalog} state={state} send={send} close={close} overField={overField} />
  ) : (
    <PrivateLobby catalog={catalog} state={state} send={send} close={close} />
  )
}

type RoomProps<T> = PopupProps & { catalog: Catalog; state: T; send: WaitingRoom['send'] }

function TeamSelection({
  catalog,
  state,
  send,
  close,
  overField,
}: RoomProps<TeamRoster> & { overField?: boolean }) {
  const { rules, players, title, error } = state
  const c = roomCatalog(catalog, rules)
  const map = c.maps[rules.map]
  const full = players.filter((p) => !p.bot).length >= rules.capacity
  const [pending, select] = useState('')
  const [folded, fold] = useState(false)
  useEffect(() => {
    if (error) {
      select('')
      fold(false)
    }
  }, [state])
  return (
    <Popup
      title={tr('Choose a team')}
      close={close}
      wide
      extra={'team-choice' + (folded ? ' folded' : '')}
      overField={overField}
      actions={
        overField && (
          <>
            <span class="seat-count">
              <UsersRound /> {players.length} / {rules.capacity}
            </span>
            <button
              class="icon fold-teams"
              title={folded ? tr('Show teams') : tr('Hide teams')}
              aria-label={folded ? tr('Show teams') : tr('Hide teams')}
              aria-expanded={!folded}
              onClick={() => fold(!folded)}
            >
              {folded ? <ChevronUp /> : <ChevronDown />}
            </button>
          </>
        )
      }
    >
      <div class="stack">
        {!overField && (
          <div class="choice-map">
            <MapArt map={map} catalog={c} teams={rules.teams} />
            <div>
              <small>{title ?? tr('Private match')}</small>
              <h3>{map.name}</h3>
              <p>
                {tr(modeInfo[rules.mode].name)} · {roundDuration(rules.minutes)}
              </p>
            </div>
            <span aria-live="polite">
              <UsersRound /> {players.length} / {rules.capacity}
            </span>
          </div>
        )}
        {full && <p role="status">{tr('All seats are taken. You can join when a player leaves.')}</p>}
        {error && (
          <p role="alert" class="error-text">
            {error}
          </p>
        )}
        <div class="choice-grid">
          {playableSides(rules).map((id) => {
            const team = c.teams[id]
            const paint = paletteFor(c, id)
            const members = players.filter((p) => p.team === id)
            const taken = teamFull(rules, players, id)
            return (
              <button
                type="button"
                key={id}
                class="choice-team"
                data-team={id}
                style={{ '--paint': paint.body, '--ink': paint.hud }}
                aria-label={tr('Join ') + team.name}
                aria-describedby={'lineup-' + id}
                disabled={!!pending || full || taken}
                onClick={() => {
                  if (pending) return
                  select(id)
                  send({ kind: 'team', team: id })
                }}
              >
                <span class="choice-title">
                  <Emblem catalog={c} team={team} />
                  <b>{team.name}</b>
                  <small>{taken ? tr('Full') : members.length}</small>
                  {!taken && <ArrowRight />}
                </span>
                <span
                  class="choice-players"
                  id={'lineup-' + id}
                  title={members.map((p) => p.name).join(', ')}
                >
                  {id === rogue && (
                    <span class="choice-empty">
                      {overField ? tr('Fight everyone') : tr('Fight everyone, including other Rogues.')}
                    </span>
                  )}
                  {members.length
                    ? members.map((p) => (
                        <span key={p.id}>
                          {p.name}
                          {p.bot && <small> {tr('Bot')}</small>}
                        </span>
                      ))
                    : (!overField || id !== rogue) && (
                        <span class="choice-empty">{tr('No players yet')}</span>
                      )}
                </span>
              </button>
            )
          })}
          {state.canWatch && (
            <button
              type="button"
              class="secondary choose-observer"
              disabled={!!pending}
              onClick={() => {
                if (pending) return
                select('observer')
                send({ kind: 'watch' })
              }}
            >
              <Eye size={18} /> {tr('Join as observer')}
            </button>
          )}
        </div>
      </div>
    </Popup>
  )
}

function PrivateLobby({ catalog, state: s, send, close }: RoomProps<LobbyState>) {
  const [message, compose] = useState('')
  const [remove, target] = useState('')
  const history = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = history.current
    if (el) el.scrollTop = el.scrollHeight
  }, [s.chat.at(-1)?.id])
  const me = s.members.find((c) => c.id === s.id)
  const lead = s.id === s.leader
  const drivers = s.members.filter((c) => !c.watch)
  const ready = drivers.filter((c) => c.ready).length
  const all = ready === drivers.length
  const c = roomCatalog(catalog, s.rules)
  const map = c.maps[s.rules.map]
  return (
    <Popup
      title={tr('Match lobby')}
      close={close}
      tag={s.membersOnly ? tr('Members only') : tr(roomVisibility(s.listed))}
      wide
      extra="waiting"
    >
      <div class="stack">
        <div class="wait-summary">
          <MapArt map={map} catalog={c} teams={s.rules.teams} />
          <div>
            <h3>{map.name}</h3>
            <p>
              {tr(modeInfo[s.rules.mode].name)} · {roundDuration(s.rules.minutes)}
            </p>
            <span class="small">
              {drivers.length} {tr('of')} {s.rules.capacity} {tr('drivers')}
              {drivers.length < s.rules.fill
                ? ' · ' + (s.rules.fill - drivers.length) + tr(' bots at start')
                : ''}
            </span>
          </div>
          {!singleTab() && <RoomLink code={s.code} />}
        </div>
        <div class="wait-grid">
          <div class="wait-box">
            <h3>
              {tr('Players')}{' '}
              <small>
                {ready} / {drivers.length} {tr('ready')}
              </small>
            </h3>
            <div class="wait-roster">
              {s.members.map((p) => (
                <div class="wait-user" key={p.id}>
                  {p.watch ? <Eye /> : <Emblem catalog={c} team={c.teams[p.team]} />}
                  <div>
                    <strong>
                      {p.name}
                      {p.id === s.id && <small> {tr('(you)')}</small>}
                    </strong>
                    <p class="small">
                      {p.watch ? tr('Observer') : c.teams[p.team].name + ' · ' + c.models[p.model].name}
                    </p>
                  </div>
                  {!p.watch &&
                    (p.id === s.leader ? (
                      <span class="leader">
                        <Crown />
                        {tr('Host')}
                      </span>
                    ) : p.ready ? (
                      <span class="checked">
                        <Check />
                        {tr('Ready')}
                      </span>
                    ) : (
                      <small>{tr('Waiting')}</small>
                    ))}
                  {lead && p.id !== s.id && (
                    <button
                      class="link"
                      aria-label={tr('Remove ') + p.name}
                      title={tr('Remove from lobby')}
                      onClick={() => {
                        if (remove === p.id) {
                          send({ kind: 'remove', id: p.id })
                          target('')
                        } else target(p.id)
                      }}
                    >
                      {remove === p.id ? tr('Remove?') : <UserMinus />}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
          <div class="wait-box">
            <h3>{tr('Lobby chat')}</h3>
            <div ref={history} class="wait-history" role="log" aria-live="polite">
              {s.chat.length ? (
                s.chat.map((line) => (
                  <p key={line.id}>
                    <b>{line.name}</b> {line.text}
                  </p>
                ))
              ) : (
                <p class="small">{tr('Messages here are visible to everyone in the lobby.')}</p>
              )}
            </div>
            <form
              class="wait-write"
              onSubmit={(e) => {
                e.preventDefault()
                if (message.trim()) {
                  send({ kind: 'chat', text: message.trim() })
                  compose('')
                }
              }}
            >
              <input
                maxLength={180}
                aria-label={tr('Lobby message')}
                placeholder={tr('Type a message…')}
                value={message}
                onInput={(e) => compose(e.currentTarget.value)}
              />
              <button
                data-ui-sound="none"
                aria-label={tr('Send message')}
                disabled={!message.trim()}
                class="icon"
              >
                <Send />
              </button>
            </form>
          </div>
        </div>
        {s.error && (
          <p role="alert" class="error-text">
            {s.error}
          </p>
        )}
        <div class="wait-actions">
          <button data-ui-sound="drop" class="secondary" onClick={close}>
            <LogOut />
            {tr('Leave lobby')}
          </button>
          <p class="small">
            {lead
              ? all
                ? tr('Start now or wait for more players.')
                : tr('Waiting for other drivers.')
              : me?.watch || me?.ready
                ? tr('Waiting for the host to start.')
                : tr('Ready up to start the match.')}
          </p>
          {lead ? (
            <button class="primary" disabled={!all} onClick={() => send({ kind: 'start' })}>
              <Play fill="currentColor" />
              {tr('Start match')}
            </button>
          ) : (
            !me?.watch && (
              <button
                class={me?.ready ? 'secondary' : 'primary'}
                onClick={() => send({ kind: 'ready', value: !me?.ready })}
              >
                <Check />
                {me?.ready ? tr('Not ready') : tr('Ready up')}
              </button>
            )
          )}
        </div>
      </div>
    </Popup>
  )
}
