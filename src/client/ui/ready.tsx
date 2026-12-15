import { roomVisibility, singleTab } from '../transport.js'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Check, Crown, Eye, LogOut, Play, Send, UserMinus } from 'lucide-preact'
import { roomCatalog } from '../../shared/teams.js'
import { modeInfo, type WaitingRoom } from '../../shared/types.js'
import type { Catalog } from '../../shared/content.js'
import { Popup, Emblem, type PopupProps } from './common.js'
import { RoomLink } from './match-panels.js'
import { MapArt } from './quick.js'
import './ready.css'

export function ReadyRoom({
  waiting,
  catalog,
  close,
}: PopupProps & { waiting: WaitingRoom; catalog: Catalog }) {
  const { send, state: s } = waiting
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
      title="Match lobby"
      close={close}
      tag={s.membersOnly ? 'Members only' : roomVisibility(s.listed)}
      wide
      extra="waiting"
    >
      <div class="stack">
        <div class="wait-summary">
          <MapArt map={map} catalog={c} teams={s.rules.teams} />
          <div>
            <h3>{map.name}</h3>
            <p>
              {modeInfo[s.rules.mode].name} · {s.rules.minutes} min
            </p>
            <span class="small">
              {drivers.length} of {s.rules.capacity} drivers
              {drivers.length < s.rules.fill
                ? ' · ' + (s.rules.fill - drivers.length) + ' bots at start'
                : ''}
            </span>
          </div>
          {!singleTab() && <RoomLink code={s.code} />}
        </div>
        <div class="wait-grid">
          <div class="wait-box">
            <h3>
              Players{' '}
              <small>
                {ready} / {drivers.length} ready
              </small>
            </h3>
            <div class="wait-roster">
              {s.members.map((p) => (
                <div class="wait-user" key={p.id}>
                  {p.watch ? <Eye /> : <Emblem catalog={c} team={c.teams[p.team]} />}
                  <div>
                    <strong>
                      {p.badge && (
                        <span aria-label={p.badge === '@' ? 'Admin' : 'Registered'}>{p.badge}</span>
                      )}
                      {p.name}
                      {p.id === s.id && <small> (you)</small>}
                    </strong>
                    <p class="small">
                      {p.watch ? 'Spectator' : c.teams[p.team].name + ' · ' + c.models[p.model].name}
                    </p>
                  </div>
                  {!p.watch &&
                    (p.id === s.leader ? (
                      <span class="leader">
                        <Crown />
                        Host
                      </span>
                    ) : p.ready ? (
                      <span class="checked">
                        <Check />
                        Ready
                      </span>
                    ) : (
                      <small>Waiting</small>
                    ))}
                  {lead && p.id !== s.id && (
                    <button
                      class="link"
                      aria-label={'Remove ' + p.name}
                      title="Remove from lobby"
                      onClick={() => {
                        if (remove === p.id) {
                          send({ kind: 'remove', id: p.id })
                          target('')
                        } else target(p.id)
                      }}
                    >
                      {remove === p.id ? 'Remove?' : <UserMinus />}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
          <div class="wait-box">
            <h3>Lobby chat</h3>
            <div ref={history} class="wait-history" role="log" aria-live="polite">
              {s.chat.length ? (
                s.chat.map((line) => (
                  <p key={line.id}>
                    <b>
                      {line.badge}
                      {line.name}
                    </b>{' '}
                    {line.text}
                  </p>
                ))
              ) : (
                <p class="small">Messages here are visible to everyone in the lobby.</p>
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
                aria-label="Lobby message"
                placeholder="Type a message…"
                value={message}
                onInput={(e) => compose(e.currentTarget.value)}
              />
              <button aria-label="Send message" disabled={!message.trim()} class="icon">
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
          <button class="secondary" onClick={close}>
            <LogOut />
            Leave lobby
          </button>
          <p class="small">
            {lead
              ? all
                ? 'Start now or wait for more players.'
                : 'Waiting for other drivers.'
              : me?.watch || me?.ready
                ? 'Waiting for the host to start.'
                : 'Ready up to start the match.'}
          </p>
          {lead ? (
            <button class="primary" disabled={!all} onClick={() => send({ kind: 'start' })}>
              <Play fill="currentColor" />
              Start match
            </button>
          ) : (
            !me?.watch && (
              <button
                class={me?.ready ? 'secondary' : 'primary'}
                onClick={() => send({ kind: 'ready', value: !me?.ready })}
              >
                <Check />
                {me?.ready ? 'Not ready' : 'Ready up'}
              </button>
            )
          )}
        </div>
      </div>
    </Popup>
  )
}
