import { roomVisibility, practiceSite, singleTab } from '../transport.js'
import { useEffect, useRef, useState } from 'preact/hooks'
import {
  Check,
  Bug,
  Copy,
  Flag,
  Crown,
  Route,
  Keyboard,
  LogOut,
  Play,
  Terminal,
  Settings as Cog,
} from 'lucide-preact'
import { membershipEnded } from '../../shared/community.js'
import { nativeMenu } from './account.js'
import { goalLabel, individual, modeInfo, paletteFor, teamFlagCode } from '../../shared/types.js'
import { byScore, pilotScore } from '../../shared/pilots.js'
import { rogue } from '../../shared/teams.js'
import { standings } from '../../shared/vision.js'
import { invite } from '../profile.js'
import { localRoomOnly } from './lan.js'
import type { MatchView as Session } from './contract.js'
import { Emblem, PilotMark, Popup } from './common.js'
import { ControlsHelp, Settings } from './options.js'
import { ManualReport, ReportAction } from './issues.js'

export { Chat } from './chat.js'
export interface MatchProps {
  session: Session
  leave: () => void
}

export function RoomLink({ code }: { code: string }) {
  const [state, set] = useState<'link' | 'copied' | 'manual'>('link')
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (state === 'copied') {
      const id = setTimeout(() => set('link'), 2300)
      return () => clearTimeout(id)
    }
    if (state === 'manual') {
      field.current?.focus()
      field.current?.select()
    }
  }, [state])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(invite(code))
      set('copied')
    } catch {
      set('manual')
    }
  }
  return (
    <div class="share">
      <div class="copy-row">
        <span>
          Room <b>{code}</b>
        </span>
        <button class="secondary compact" onClick={copy}>
          {state === 'copied' ? (
            <>
              <Check />
              Copied
            </>
          ) : (
            <>
              <Copy />
              {practiceSite() ? 'Copy tab link' : localRoomOnly() ? 'Copy local link' : 'Copy invite'}
            </>
          )}
        </button>
      </div>
      {state === 'manual' && (
        <input
          title="Select and copy this invite"
          readOnly
          ref={field}
          value={invite(code)}
          onClick={(e) => e.currentTarget.select()}
        />
      )}
    </div>
  )
}
function Menu({ session: s, leave }: MatchProps) {
  const [reporting, setReporting] = useState(false)
  if (reporting) return <ManualReport close={() => setReporting(false)} />
  const {
    welcome: w,
    arena: { rules, map },
  } = s
  const resume = () => s.show('race')
  return (
    <Popup
      title={s.practice ? 'Practice' : map.name}
      tag={s.practice ? undefined : w.quick ? 'Quick Play' : roomVisibility(!w.private)}
      close={resume}
      extra="match-menu"
    >
      <div class="stack">
        <div class="stack tight">
          <h3>{modeInfo[rules.mode].name}</h3>
          <p>{modeInfo[rules.mode].description}</p>
          {w.quick && <p class="small">Solo match with bots. You have all room commands.</p>}
          <p class="small">The match continues while this menu is open.</p>
        </div>
        {!s.practice && !w.quick && !singleTab() && <RoomLink code={w.code} />}
        <div class="stack tight">
          <button data-ui-sound="drop" class="primary" onClick={resume}>
            <Play fill="currentColor" />
            Resume
          </button>
          <div class="menu-pair">
            <button class="secondary" onClick={() => s.show('settings')}>
              <Cog />
              Settings
            </button>
            <button class="secondary" onClick={() => s.show('controls')}>
              <Keyboard />
              Controls
            </button>
          </div>
          <div class="menu-pair">
            <button class="secondary" onClick={() => s.shortcut('commands')}>
              <Terminal /> Commands
            </button>
            <button class="secondary" onClick={() => setReporting(true)}>
              <Bug /> Report issue
            </button>
          </div>
          <button data-ui-sound="drop" class="exit-match" onClick={leave}>
            <LogOut />
            Leave match
          </button>
        </div>
      </div>
    </Popup>
  )
}
function Scoreboard({ session: s, leave, over }: { over: boolean } & MatchProps) {
  const { frame: f, arena: a, welcome: w } = s
  const { catalog: c, rules: r } = a
  const sorted = standings(f, a)
  const winner = sorted.find((t) => t.id === f.winner)
  const pilots = f.pilots.slice().sort(byScore)
  const selecting = s.watching && !over
  const observe = (id: string) => {
    if (!selecting) return
    s.observe(id)
    s.show('race')
  }
  const close = () => s.show(over ? 'menu' : 'race')
  return (
    <Popup
      title={
        over ? (winner ? winner.name + (individual(r.mode) ? ' wins!' : ' win!') : 'Draw') : 'Scoreboard'
      }
      tag={'Round ' + f.round}
      close={close}
      wide
      extra="score-popup"
    >
      <div class="stack">
        <div class="score-context">
          <span>
            {a.map.name} · {modeInfo[r.mode].name}
          </span>
          <span>{r.goal > 0 ? 'First to ' + goalLabel(r) : r.minutes > 0 ? 'Timed round' : 'Open play'}</span>
        </div>
        {!individual(r.mode) && (
          <div class="score-teams">
            {sorted.map(({ team, name, score }) => (
              <div key={team}>
                <Emblem team={c.teams[team]} catalog={c} />
                <span>{name}</span>
                <b>{score}</b>
              </div>
            ))}
          </div>
        )}
        <table>
          <thead>
            <tr>
              <th class="status-col" aria-label="Account status" />
              <th>Pilot</th>
              <th class="held-col">Flag</th>
              <th aria-sort="descending" title="Knockouts minus losses and team kills, plus point transfers">
                Score
              </th>
              <th>Pts</th>
              <th title="Knockouts">KOs</th>
              <th title="Times knocked out">Out</th>
              <th class="assist-col">Assists</th>
            </tr>
          </thead>
          <tbody>
            {pilots.map((p) => (
              <tr
                key={p.id}
                class={selecting ? 'observer-pick' : p.id === w.id ? 'me' : ''}
                onClick={selecting ? () => observe(p.id) : undefined}
              >
                <td class="status-col">
                  <PilotMark badge={p.badge} />
                </td>
                <td>
                  <div class="roster-name">
                    <Emblem team={c.teams[p.team]} catalog={c} />
                    {selecting ? (
                      <button
                        type="button"
                        class="pick-pilot"
                        aria-pressed={p.id === s.viewer?.id}
                        aria-label={'Observe ' + p.name}
                      >
                        {p.name}
                      </button>
                    ) : (
                      <strong>{p.name}</strong>
                    )}
                    {p.id === w.id && <i>You</i>}
                    {p.bot && <i>Bot</i>}
                    {p.team === rogue && <i class="rogue">Rogue</i>}
                    {p.teamFlag === '*' ? (
                      r.mode === 'crown' ? (
                        <Crown size={16} color="#ffdc7a" />
                      ) : (
                        <Route size={16} color="#ffdc7a" />
                      )
                    ) : (
                      p.teamFlag && <Flag size={16} fill={paletteFor(c, p.teamFlag).hud} />
                    )}
                  </div>
                </td>
                <td class="held-col">
                  {p.teamFlag && p.teamFlag !== '*' ? (
                    <b style={{ color: paletteFor(c, p.teamFlag).hud }}>{teamFlagCode(c, p.teamFlag)}</b>
                  ) : p.flag ? (
                    <b style={{ color: c.flags[p.flag].color }}>{c.flags[p.flag].code}</b>
                  ) : (
                    '–'
                  )}
                </td>
                <td>
                  <b>{pilotScore(p)}</b>
                </td>
                <td>{p.points}</td>
                <td>{p.kills}</td>
                <td>{p.losses}</td>
                <td class="assist-col">{p.assists}</td>
              </tr>
            ))}
          </tbody>
          {!!s.observers.length && (
            <tbody class="score-observers">
              <tr>
                <th scope="rowgroup" colSpan={8}>
                  Observers
                </th>
              </tr>
              {s.observers.map((o) => (
                <tr key={o.id}>
                  <td class="status-col">
                    <PilotMark badge={o.badge} />
                  </td>
                  <td colSpan={7}>
                    <div class="roster-name">
                      <strong>{o.name}</strong>
                      {o.id === w.id && <i>You</i>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          )}
        </table>
        <div class="result-foot">
          <span>
            {over
              ? 'Next round in ' + Math.ceil(f.remaining) + 's'
              : s.ping + ' ms · ' + pilots.length + (pilots.length === 1 ? ' driver' : ' drivers')}
          </span>
          {over ? (
            <button data-ui-sound="drop" class="secondary compact" onClick={leave}>
              Leave match
            </button>
          ) : (
            <button data-ui-sound="drop" class="primary compact" onClick={close}>
              Back to match
            </button>
          )}
        </div>
      </div>
    </Popup>
  )
}

export function MatchPanels(props: MatchProps) {
  const s = props.session
  if (s.error)
    return (
      <Popup title="Disconnected" close={props.leave}>
        <div class="stack">
          <p>{s.error}</p>
          <ReportAction key={s.error} kind="connection" where="match" reason={s.error} />
          {s.error === membershipEnded && !nativeMenu() && (
            <a class="secondary" href="/community/#groups">
              View group invitations
            </a>
          )}
          <button data-ui-sound="drop" class="primary" onClick={props.leave}>
            Main menu
          </button>
        </div>
      </Popup>
    )
  const back = () => s.show('menu')
  if (s.panel === 'controls') return <ControlsHelp close={back} prefs={s.engine.prefs} update={s.update} />
  if (s.panel === 'settings')
    return (
      <Settings
        gpu={s.engine.gpu}
        sound={s.engine.sound}
        prefs={s.engine.prefs}
        update={s.update}
        close={back}
      />
    )
  if (s.panel === 'menu') return <Menu {...props} />
  if (s.panel === 'scores' || (s.frame.stage === 'over' && s.panel !== 'chat'))
    return <Scoreboard {...props} over={s.frame.stage === 'over'} />
  return null
}
