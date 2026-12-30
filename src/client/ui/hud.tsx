import { tr, quantity } from '../i18n.js'
import { menuDismissed } from './menu-sounds.js'
import { awaitingSpawn, byScore, pilotScore } from '../../shared/pilots.js'
import { rogue } from '../../shared/teams.js'
import { keyName, type Action } from '../bindings.js'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import {
  ChevronLeft,
  ChevronRight,
  Menu,
  MessageSquare,
  ListOrdered,
  Shield,
  Zap,
  VolumeX,
} from 'lucide-preact'
import { flagUse } from '../../shared/flag-guide.js'
import { droppablePower, freeFlagSlot } from '../../shared/flag-pairs.js'
import {
  HZ,
  teamFlagCode,
  canCarryObjective,
  individual,
  modeInfo,
  paletteFor,
  type PowerState,
} from '../../shared/types.js'
import { dist } from '../../shared/geometry.js'
import { captureRecord, standings } from '../../shared/vision.js'
import type { Group } from '../match-console.js'
import { consoleParts } from '../console-text.js'
import type { MatchView as Session } from './contract.js'
import { wantsTouch, silenced, toggleAudio } from '../profile.js'
import { hudEdges, hudFont, panelLayout, scoreLayout } from '../render/instruments.js'
import { clock, goalText, PilotMark } from './common.js'
import { Chat, MatchPanels, type MatchProps } from './match-panels.js'
import { Touch } from './touch.js'
import { ReadyRoom } from './ready.js'
import { FlagArt } from './flag-art.js'

const edgeColor = hudEdges.color.join(', ')
const shading = `linear-gradient(180deg, rgba(${edgeColor}, ${hudEdges.top}),
  transparent ${hudEdges.topEnd * 100}%, transparent ${hudEdges.bottomStart * 100}%,
  rgba(${edgeColor}, ${hudEdges.bottom}))`

type Props = { s: Session }
function Scores({ s }: { s: Session }) {
  const { prefs } = s.engine
  const { compact, slots, font, top } = scoreLayout(
    innerWidth,
    innerHeight,
    prefs,
    s.watching,
    s.frame.pilots.length + (s.observers.length ? s.observers.length + 1 : 0),
    !!s.timings,
  )
  return (
    <div class="live-scores" style={{ '--board-font': font + 'px', '--board-top': top + 'px' }}>
      {(!compact || s.watching) && <Roster s={s} slots={slots} />}
      <Teams s={s} />
    </div>
  )
}

function Roster({ s, slots }: Props & { slots: number }) {
  const {
    frame: f,
    viewer: p,
    arena: { catalog: c },
  } = s
  const rows = f.pilots.slice().sort(byScore)
  const choosing = !!s.welcome.entry
  const observers = s.observers
  const capacity = s.watching
    ? rows.length
    : Math.max(1, slots - (observers.length ? observers.length + 1 : 0))
  const visible = rows.slice(0, capacity)
  if (p && !s.watching) {
    // The predicted driver and the last snapshot are distinct objects.
    const own = visible.findIndex((pilot) => pilot.id === p.id)
    visible[own >= 0 ? own : Math.min(visible.length, capacity - 1)] = p
  }
  return (
    <section class="field-roster" aria-label={tr('Live scoreboard')}>
      <div class="roster-line heading">
        <span>{tr('Score')}</span>
        <span>{tr('W / L')}</span>
        {!choosing && <span>{tr('Vs')}</span>}
        <span aria-label={tr('Account status')} />
        <span>{tr('Callsign')}</span>
      </div>
      {visible.map((v) => {
        const same = !choosing && v.id === p?.id
        const style = { color: paletteFor(c, v.team).hud }
        const code = c.flags[v.flag]?.code
        const flagColor = v.teamFlag && v.teamFlag !== '*' ? paletteFor(c, v.teamFlag).hud : undefined
        const line = 'roster-line' + (same ? ' mine' : '') + (!v.hp ? ' out' : '')
        const cells = (
          <>
            <b>{pilotScore(v)}</b>
            <span>
              {v.kills}/{v.losses}
              {v.teamKills > 0 ? ' [' + v.teamKills + ']' : ''}
            </span>
            {!choosing && (
              <span>
                {same ? v.versus[v.id] || '·' : (p?.versus[v.id] ?? 0) + '/' + (v.versus[p?.id] ?? 0)}
              </span>
            )}
            <PilotMark badge={v.badge} />
            <span class="callsign">
              <span>{v.name}</span>
              {v.teamFlag && <em style={{ color: flagColor }}>/{teamFlagCode(c, v.teamFlag)}</em>}
              {code && <em>/{code}</em>}
            </span>
          </>
        )
        return s.watching && !choosing ? (
          <button
            key={v.id}
            class={line}
            style={style}
            aria-label={tr('Observe ') + v.name}
            aria-pressed={same}
            title={tr('Observe ') + v.name + tr(' from their cockpit')}
            onClick={() => s.observe(v.id)}
          >
            {cells}
          </button>
        ) : (
          <div key={v.id} class={line} style={style}>
            {cells}
          </div>
        )
      })}
      {visible.length < rows.length && (
        <div class="roster-more">
          +{rows.length - visible.length} {tr('more')}
        </div>
      )}
      {!!observers.length && (
        <section class="observer-list" aria-label={tr('Observers')}>
          {observers.map((o, i) => (
            <div class="roster-line observer-line" key={o.id}>
              <span>{i === 0 ? tr('Observers') : ''}</span>
              <PilotMark badge={o.badge} />
              <span class="callsign">
                <span>{o.name}</span>
              </span>
            </div>
          ))}
        </section>
      )}
    </section>
  )
}

function Teams({ s }: Props) {
  const { frame: f, arena: a } = s,
    { catalog: c, rules: r } = a
  const solo = individual(r.mode)
  const viewer = s.watching || s.viewer?.team === rogue ? undefined : s.viewer?.team
  return (
    <section
      class={'field-teams' + (solo ? ' individual' : '')}
      aria-label={solo ? tr('Individual scores') : tr('Team scores')}
    >
      <div class="team-line heading">
        <span>{solo ? tr('Leaders') : tr('Team')}</span>
        <span>{r.mode === 'capture' ? tr('Captures') : tr('Points')}</span>
      </div>
      {standings(f, a)
        .slice(0, solo ? 4 : 6)
        .map((entry) => {
          const record = r.mode === 'capture' && captureRecord(f, entry.team, viewer)
          return (
            <div class="team-line" key={entry.id} style={{ color: paletteFor(c, entry.team).hud }}>
              <span>{entry.name}</span>
              {record ? (
                <b
                  title={
                    viewer && viewer !== entry.team
                      ? tr('Your captures against {team} – their captures against you', { team: entry.name })
                      : tr('Total captures for and against')
                  }
                >
                  {record.join('–')}
                </b>
              ) : (
                <b>{entry.score}</b>
              )}
            </div>
          )
        })}
    </section>
  )
}

function Actions({ s }: Props) {
  return (
    <div class="hud-buttons">
      {(silenced(s.engine.prefs) || s.engine.sound.state === 'Audio paused') && (
        <button
          aria-label={tr('Resume sound')}
          title={tr('Resume sound · ') + keyName(s.engine.prefs.bindings, 'mute')}
          onClick={() => {
            if (silenced(s.engine.prefs)) s.update(toggleAudio(s.engine.prefs))
            s.engine.sound.unlock()
          }}
        >
          <VolumeX />
        </button>
      )}
      {(!s.engine.prefs.worldFlags || !s.engine.prefs.radarFlags) && (
        <button
          class="restore-flags"
          title={tr('Show world and radar flags')}
          aria-label={tr('Show flags')}
          onClick={() => s.update({ worldFlags: true, radarFlags: true })}
        >
          {tr('Show flags')}
        </button>
      )}
      {!s.watching && s.engine.prefs.chat && !s.practice && (
        <button
          onClick={() => s.shortcut('chat')}
          aria-label={tr('Chat')}
          title={tr('Chat · ') + keyName(s.engine.prefs.bindings, 'chat')}
        >
          <MessageSquare />
        </button>
      )}
      <button
        onClick={() => s.shortcut('scores')}
        aria-label={tr('Scoreboard')}
        title={tr('Detailed scores')}
      >
        <ListOrdered />
      </button>
      <button onClick={() => s.show('menu')} aria-label={tr('Match menu')} title={tr('Menu · Esc')}>
        <Menu />
      </button>
    </div>
  )
}

/** Peak submitted frame intervals. Use one SVG path per severity so the
 * diagnostics themselves need very few DOM updates. */
function TimingGraph({ s }: Props) {
  const history = s.timings?.history
  if (!history) return null
  const stats = history.summary()
  const { pacing } = s.engine
  const scale = pacing.budget || Math.max(4, s.engine.counter.p95 || 16)
  const last = history.columns.at(-1)?.stamp ?? 0
  const paths = ['', '', '']
  for (const c of history.columns) {
    if (!c.peak) continue
    const height = Math.min(27, Math.max(1, Math.round((8 * c.peak) / scale)))
    const x = 198 - (last - c.stamp) * 4
    const severity = c.ratio > 2.48 ? 2 : c.ratio > 1.48 ? 1 : 0
    paths[severity] += 'M' + x + ' 28v-' + height
  }
  return (
    <span class="field-trace" aria-label={tr('Frame timing history')}>
      <span>
        {pacing.hz ? pacing.hz + ' Hz · ' + scale.toFixed(1) + tr(' ms budget') : tr('Variable cadence')}
      </span>
      <svg aria-hidden="true" viewBox="0 0 200 28" preserveAspectRatio="none">
        <path stroke="#fff7" d="M0 20H200" />
        {paths.map((d, i) => (
          <path key={i} stroke={['#94ebd1', '#ffca6a', '#ff826f'][i]} d={d} strokeWidth="3" />
        ))}
      </svg>
      <span>
        {stats.frames ? stats.misses + ' late' : '5 s'} · {stats.peak.toFixed(1)} {tr('ms peak')}
      </span>
      <span class="gpu-sample">
        GPU {stats.gpu ? stats.gpu.toFixed(1) + ' ms' : '–'} · {s.ping} {tr('ms ping')}
      </span>
      {s.commands.debug === 4 && (
        <>
          <span>
            {tr('Draw peak')} {stats.submit.toFixed(1)} ms
          </span>
          <span>
            {tr('Rays')} {s.engine.canvas.dataset.rayBudget === 'off' ? 'off' : 'on'} ·{' '}
            {s.engine.canvas.dataset.fire === 'volume'
              ? tr('Volumes ') + (s.engine.canvas.dataset.plumes ?? 0)
              : tr('Particles')}
          </span>
          {!s.watching && (
            <span>
              {tr('Correction')} {(stats.correction * 100).toFixed(1)} cm · {stats.turn.toFixed(2)}°
            </span>
          )}
        </>
      )}
    </span>
  )
}
function PowerLabel({ s, power }: Props & { power: PowerState }) {
  const c = s.arena.catalog
  const flag = c.flags[power.flag]
  const p = s.viewer
  if (!p || !flag) return null
  const image = c.art?.[flag.id]
  const name = p.zoned && flag.motion.traverse === 'gate' ? tr('Out of phase') : tr(flag.name)
  return (
    <>
      {image && <FlagArt image={image} />}
      <span style={{ color: flag.color }} title={name}>
        {name}
      </span>{' '}
      <b>{flag.code}</b>
      {p.door && flag.use?.kind === 'door' ? (
        <small>{(Math.max(0, p.door.expires - s.frame.tick) / HZ).toFixed(1)}s</small>
      ) : (
        power.duration > 0 && <small>{Math.ceil(power.duration)}s</small>
      )}
      {power.shield > 0 && (
        <small
          class="flag-hits"
          aria-label={quantity(power.shield, '{count} shield hit left', '{count} shield hits left')}
        >
          <Shield aria-hidden="true" />
          {power.shield}
        </small>
      )}
      {power.charges > 0 && (
        <small
          class="flag-uses"
          aria-label={quantity(power.charges, '{count} use left', '{count} uses left')}
        >
          <Zap aria-hidden="true" />
          {power.charges}
        </small>
      )}
    </>
  )
}

function Tools({ s, action }: Props & { action?: string }) {
  const p = s.viewer
  const { catalog: c, rules } = s.arena
  const paired = !!p?.pair || !!(p?.flag && p.teamFlag)
  const { prefs } = s.engine
  const docked =
    (prefs.showConsole || s.panel === 'chat') &&
    !panelLayout(innerWidth, innerHeight, prefs, s.watching).compact
  const objective = p?.teamFlag
    ? p.teamFlag === '*'
      ? rules.mode === 'relay'
        ? tr('Baton')
        : tr('Crown')
      : tr('{team} flag', { team: c.teams[p.teamFlag].name })
    : undefined
  const hasFlag = objective || p?.flag
  return (
    <>
      {prefs.showFps && (
        <span class="field-fps" aria-label={tr('Frames per second')}>
          {s.engine.counter.fps || '–'} FPS
          {prefs.showFrameTime && s.timings ? (
            <TimingGraph s={s} />
          ) : (
            prefs.showFrameTime &&
            s.engine.counter.p95 > 0 && (
              <>
                {' · '}
                {s.engine.counter.p95.toFixed(1)} ms p95 · {s.engine.counter.peak.toFixed(1)} {tr('max')}
                {s.engine.pacing.divisor > 1 ? ' · 1/' + s.engine.pacing.divisor : ''}
              </>
            )
          )}
        </span>
      )}
      <div class="hud-title">
        <span class="field-name" style={{ color: p ? paletteFor(c, p.team).hud : '#ffffff' }}>
          <span>
            {p?.name ?? tr('Observer')}
            {p?.team === rogue && tr(' (Rogue)')}
          </span>
          {p && <b>{pilotScore(p)}</b>}
        </span>
        <span
          class={'flag-status' + (paired ? ' paired' : '')}
          aria-label={
            p?.teamFlag === '*' ? tr('Current objective') : hasFlag ? tr('Current flag') : undefined
          }
        >
          {hasFlag && p ? (
            <>
              {objective && (
                <>
                  <span style={{ color: paletteFor(c, p.teamFlag).hud }} title={objective}>
                    {objective}
                  </span>
                  <b>{teamFlagCode(c, p.teamFlag)}</b>
                </>
              )}
              {p.pair && <PowerLabel s={s} power={p.pair[0]} />}
              {paired && <i aria-hidden="true">+</i>}
              {p.flag && <PowerLabel s={s} power={p.pair?.[1] ?? p} />}
              {action && (
                <strong class="flag-use">
                  <kbd>
                    {s.usingGamepad ? 'RB' : wantsTouch(prefs) ? '◇' : keyName(prefs.bindings, 'use')}
                  </kbd>
                  {action}
                </strong>
              )}
            </>
          ) : (
            <time>{new Date().toTimeString().slice(0, 5)}</time>
          )}
        </span>
        {!docked && <Actions s={s} />}
      </div>
      {p && (
        <div class="field-timer">
          {rules.minutes > 0 && (
            <strong>{clock(s.frame.stage === 'ready' ? rules.minutes * 60 : s.frame.remaining)}</strong>
          )}
          <span class={s.delayed ? 'late' : ''}>
            {s.delayed
              ? tr('Connecting')
              : awaitingSpawn(p)
                ? tr('Ready')
                : !p.hp
                  ? tr('Out')
                  : p.protected > 0
                    ? tr('Protected')
                    : p.cooldown > 0
                      ? tr('Loading ') + p.cooldown.toFixed(1)
                      : p.lock
                        ? tr('Locked')
                        : tr('Ready')}
          </span>
        </div>
      )}
    </>
  )
}
const sections: [Group, string][] = [
  ['all', 'All'],
  ['chat', 'Chat'],
  ['server', 'Server'],
  ['game', 'Match'],
]
function Console({ s, retained }: Props & { retained: boolean }) {
  const element = useRef<HTMLDivElement>(null)
  const scrolled = useRef(false)
  const {
    arena: { catalog: c, rules: r },
    viewer: p,
  } = s
  const key = (a: Action) => keyName(s.engine.prefs.bindings, a)
  const composing = s.panel === 'chat'
  const group = s.group
  const touch = wantsTouch(s.engine.prefs)
  const docked = !panelLayout(innerWidth, innerHeight, s.engine.prefs, s.watching).compact
  const chat = s.engine.prefs.chat
  const end = s.feed.at(-1)?.id
  const lines = useMemo(
    () =>
      s.feed
        .filter((e) => (e.group !== 'chat' || chat) && (group === 'all' || e.group === group))
        .map((e) => (
          <div key={e.id} style={{ color: e.color }}>
            {consoleParts(e).map((part) =>
              typeof part === 'string' ? (
                part
              ) : (
                <b style={{ color: paletteFor(c, part.team).hud }}>{part.name}</b>
              ),
            )}
          </div>
        )),
    [s.feed, end, group, chat, c],
  )
  useLayoutEffect(() => {
    const node = element.current!
    node.scrollTop = node.scrollHeight
    scrolled.current = false
    const follow = new ResizeObserver(() => {
      if (!scrolled.current) node.scrollTop = node.scrollHeight
    })
    follow.observe(node)
    s.scroll = (n) => {
      node.scrollTop = Number.isFinite(n)
        ? node.scrollTop + parseFloat(getComputedStyle(node).lineHeight) * n
        : node.scrollHeight
      scrolled.current = node.scrollTop + node.clientHeight < node.scrollHeight - 3
    }
    return () => {
      follow.disconnect()
      s.scroll = () => {}
    }
  }, [s, group])
  useLayoutEffect(() => {
    const node = element.current!
    if (!scrolled.current) node.scrollTop = node.scrollHeight
  }, [end])
  const flag = p && c.flags[p.flag]
  const hint = () => {
    if (!p) return tr('Waiting for players')
    if (s.watching)
      return tr('Observer   /   Click a player or use {previous} and {next} to switch', {
        previous: key('previous'),
        next: key('next'),
      })
    if (awaitingSpawn(p))
      return touch ? tr('Tap to spawn') : tr('Spawn with {key} or right click', { key: key('restart') })
    if (!p.hp)
      return p.queued
        ? tr('Restart queued')
        : touch
          ? tr('Tap to restart')
          : tr('Restart with {key} or right click', { key: key('restart') })
    if (
      p.flag &&
      !p.teamFlag &&
      !freeFlagSlot(p, s.arena) &&
      canCarryObjective(p.team, r.mode) &&
      s.frame.teamFlags.some((b) => !b.owner && dist(b, p) < 10)
    )
      return flag.sticky
        ? tr('Sticky flag blocks pickup.')
        : tr('Drop {flag} with {key} to take the objective.', {
            flag: c.flags[droppablePower(p, c) ?? p.flag].code,
            key: touch ? '×' : key('drop'),
          })
    if (flag && !p.teamFlag && s.engine.prefs.help)
      return (
        (flag.components?.map((f) => tr(f.description)).join(' ') ?? tr(flag.description)) +
        '   ' +
        (flag.sticky ? tr('Sticky') : touch ? tr('Tap × to drop') : tr('{key} to drop', { key: key('drop') }))
      )
    if (p.teamFlag) {
      if (p.teamFlag === p.team) return tr('Carrying your team flag. Bring it home to return it.')
      if (r.mode === 'crown') return tr('Keep possession to score.')
      if (r.mode === 'relay' && !s.frame.teamFlags[0]?.charged)
        return touch
          ? tr('Visit a beacon. Tap the arrow to pass.')
          : tr('Visit a beacon. Use {key} to pass.', { key: key('pass') })
      return tr('Return to your base and touch down.')
    }
    if (p.team === rogue && (r.mode === 'capture' || r.mode === 'relay'))
      return tr('Rogue   /   Fight every tank. Only teams can carry the objective.')
    return s.practice
      ? touch
        ? tr('Tap Refill to restore your flag.')
        : tr('Use {key} to restore your practice flag.', { key: key('refill') })
      : tr(modeInfo[r.mode].name) + '   /   ' + goalText(r)
  }
  return (
    <section
      class={'field-log' + (composing ? ' composing' : '')}
      aria-label={tr('Console')}
      aria-hidden={retained || undefined}
      inert={retained}
    >
      <div class="console-tabs">
        {sections.map(([g, label]) => (
          <button
            key={g}
            title={key(({ all: 'allLog', chat: 'chatLog', server: 'hostLog', game: 'gameLog' } as const)[g])}
            aria-pressed={g === group}
            onClick={() => {
              s.group = g
              s.change()
            }}
          >
            {tr(label)}
          </button>
        ))}
        <span>
          {s.practice ? tr('Practice') : s.welcome.quick ? tr('Quick Play') : s.welcome.code} · {s.ping} ms
        </span>
        {docked && <Actions s={s} />}
      </div>
      <div ref={element} class="console-lines" role="log" aria-live="polite">
        {lines.length ? lines : <div class="no-log">{tr('No messages yet.')}</div>}
      </div>
      {composing ? (
        <Chat session={s} />
      ) : (
        <div class="console-status">
          <span>{hint()}</span>
          {p && (
            <b>
              {Math.round(Math.hypot(p.vx, p.vz))} m/s · {Math.round(p.y)} m
            </b>
          )}
        </div>
      )}
    </section>
  )
}
function HudUpdates({ s }: Props) {
  const now = performance.now()
  const live = !s.watching && s.frame.stage !== 'over'
  const alert = live && s.flagAlertUntil > now
  const note = live && s.flagNotice && s.flagNotice.time > now ? s.flagNotice : undefined
  const message =
    s.messageAlert && s.messageAlert.time > now && (s.messageAlert.group !== 'chat' || s.engine.prefs.chat)
      ? s.messageAlert
      : undefined
  if (!alert && !note && !message) return null
  return (
    <div class="flag-updates">
      {message && (
        <div class="hud-message" role="status" key={message.id} style={{ color: message.color }}>
          {consoleParts(message).map((part) =>
            typeof part === 'string' ? (
              part
            ) : (
              <b style={{ color: paletteFor(s.arena.catalog, part.team).hud }}>{part.name}</b>
            ),
          )}
        </div>
      )}
      {alert && (
        <div class="flag-alert" role="alert">
          {tr('Flag alert!')}
        </div>
      )}
      {note && (
        <div class={note.warning ? 'flag-alert' : 'flag-message'} role={note.warning ? 'alert' : 'status'}>
          {note.text}
          {note.detail && <small>{note.detail}</small>}
        </div>
      )}
    </div>
  )
}
function Intro({ s }: Props) {
  const {
    viewer: p,
    frame: f,
    arena: { catalog: c, rules },
  } = s
  if (f.stage === 'ready')
    return (
      <div class="center-title countdown">
        <span>{tr(s.practice ? c.flags[s.practice].name : modeInfo[rules.mode].name)}</span>
        <b key={Math.ceil(f.remaining)}>{Math.max(1, Math.ceil(f.remaining))}</b>
      </div>
    )
  if (!p.hp) {
    const first = awaitingSpawn(p)
    return (
      <div class={'center-title ' + (first ? 'spawn' : 'knockout')}>
        <span>{first ? s.arena.map.name : s.lastKnockout || tr('Knocked out')}</span>
        {s.watching ? (
          <strong>{first ? tr('Waiting for spawn') : tr('Waiting for restart')}</strong>
        ) : (first || c.physics.manualRestart) && !p.queued ? (
          <button
            onClick={() => s.controls.tap('restart')}
            onContextMenu={(e) => {
              e.preventDefault()
              s.controls.tap('restart')
            }}
            class="respawn"
            data-ui-sound="none"
            aria-label={first ? tr('Spawn') : tr('Restart')}
          >
            {wantsTouch(s.engine.prefs)
              ? first
                ? tr('Tap to spawn')
                : tr('Tap to restart')
              : tr(first ? 'Press {key} or right click to spawn' : 'Press {key} or right click to restart', {
                  key: keyName(s.engine.prefs.bindings, 'restart'),
                })}
          </button>
        ) : (
          <strong>{first ? tr('Spawning…') : tr('Restarting in ') + Math.ceil(p.respawn) + 's'}</strong>
        )}
      </div>
    )
  }
  if (s.notice && s.notice.time > performance.now())
    return (
      <div key={s.notice.id} class="notice" style={{ color: s.notice.color }}>
        {s.notice.text}
      </div>
    )
  return null
}
function ObserverControls({ s }: Props) {
  return (
    <div class="spectate">
      <button onClick={() => s.shortcut('previous')} aria-label={tr('Previous driver')}>
        <ChevronLeft />
      </button>
      <div>
        <button
          class="leader-switch"
          aria-pressed={s.followingLeader}
          aria-label={tr('Follow leader')}
          title={tr('Automatically follow the highest score')}
          onClick={() => s.observe()}
        >
          {s.followingLeader ? tr('Following leader') : tr('Follow leader')}
        </button>
        <b>
          {s.review
            ? tr('Replay · ') + s.review.name + ' · ' + s.review.status
            : (s.viewer?.name ?? tr('Waiting for drivers'))}
        </b>
      </div>
      <button onClick={() => s.shortcut('next')} aria-label={tr('Next driver')}>
        <ChevronRight />
      </button>
    </div>
  )
}
export function Hud(props: MatchProps & { keepConsole?: boolean }) {
  const { session: s, leave } = props
  const [, tick] = useState(0)
  useEffect(() => {
    s.left = leave
    s.change = () => tick((t) => (t + 1) % 1000)
    const escape = (e: KeyboardEvent) => {
      if (
        e.key !== 'Escape' ||
        e.repeat ||
        e.defaultPrevented ||
        e.isComposing ||
        (s.panel === 'race' && !s.welcome.entry)
      )
        return
      e.preventDefault()
      e.stopPropagation()
      if (s.error || s.welcome.entry) leave()
      else s.show(s.panel === 'settings' ? 'menu' : 'race')
      menuDismissed()
    }
    document.addEventListener('keydown', escape)
    return () => {
      s.left = () => {}
      s.change = () => {}
      document.removeEventListener('keydown', escape)
    }
  }, [s])
  const prefs = s.engine.prefs,
    watch = s.watching
  const { x, gap, height, compact, touch, side } = panelLayout(innerWidth, innerHeight, prefs, watch)
  const racing = s.panel === 'race' && s.frame.stage !== 'over'
  const showLog = prefs.showConsole || s.panel === 'chat'
  const retained = !!(props.keepConsole && racing && !watch && !compact && !showLog)
  const me = s.viewer
  const active =
    !watch && !s.error && s.panel === 'race' && s.frame.stage === 'play' && me?.hp
      ? s.arena.catalog.flags[me.flag]
      : undefined
  const action =
    active &&
    (active.components ?? [active])
      .map((f) => flagUse(f, !!me?.door))
      .filter((hint): hint is string => !!hint)
      .map((hint) => tr(hint))
      .join(' + ')
  const style = {
    '--edge-shade': shading,
    '--gap': gap + 'px',
    '--log-left': x + 'px',
    '--size': side + 'px',
    '--log-height': height + 'px',
    '--opacity': prefs.opacity,
    '--hud-font': hudFont(innerWidth, innerHeight, prefs) + 'px',
  }
  const entry = s.welcome.entry
  if (entry && !s.error) {
    const { map, rules, catalog } = s.arena
    return (
      <>
        {'players' in entry && (
          <main class="hud entry-hud" style={style}>
            <div class="entry-world">
              <b>{map.name}</b>
              <span>
                {entry.title ?? tr('Private match')} · {tr(modeInfo[rules.mode].name)}
              </span>
              {s.frame.stage === 'over' ? (
                <span>{tr('Round over')}</span>
              ) : (
                rules.minutes > 0 && <time>{clock(s.frame.remaining)}</time>
              )}
            </div>
            <Scores s={s} />
          </main>
        )}
        <ReadyRoom
          overField
          catalog={catalog}
          close={leave}
          waiting={{ state: entry, send: (action) => s.send({ op: 'lobby', action }) }}
        />
      </>
    )
  }
  return (
    <>
      <main
        class={
          'hud ' +
          (touch ? 'mobile ' : '') +
          (watch ? 'observer ' : '') +
          (compact ? 'compact-hud ' : '') +
          (action ? 'has-use ' : '') +
          (prefs.showRadar ? 'has-radar ' : '') +
          (showLog ? 'has-log' : '')
        }
        style={style}
      >
        <Tools s={s} action={action} />
        {prefs.scores && <Scores s={s} />}
        {(showLog || retained) && <Console s={s} retained={retained} />}
        <HudUpdates s={s} />
        {me && s.frame.stage !== 'over' && (
          <>
            <Intro s={s} />
            {touch && racing && !watch && !!me.hp && <Touch session={s} action={action} />}
            {s.practice && (
              <button
                class="refill"
                data-ui-sound="none"
                onClick={() => s.shortcut('refill')}
                disabled={!me.hp || s.frame.stage !== 'play'}
              >
                {!touch && <kbd>{keyName(prefs.bindings, 'refill')}</kbd>}
                {tr('Refill')} {tr(s.arena.catalog.flags[s.practice].name)}
              </button>
            )}
          </>
        )}
        {watch && <ObserverControls s={s} />}
      </main>
      <MatchPanels {...props} />
    </>
  )
}
