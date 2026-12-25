import { tr } from './i18n.js'
import type { ClientCommands } from './commands.js'
import { guidedThreat, worldCue } from './cues.js'
import { combatLine, combatReport } from './combat-report.js'
import { reportLine, type DriverName } from './console-text.js'
import { dist } from '../shared/geometry.js'
import {
  paletteFor,
  type Arena,
  type Frame,
  type GameEvent,
  type Pilot,
  type ServerPacket,
} from '../shared/types.js'
import type { Prefs } from './profile.js'
import type { Field } from './render/arena.js'

export type Panel = 'race' | 'scores' | 'menu' | 'controls' | 'settings' | 'chat'
export interface Message {
  text: string
  name: string
  team: boolean
  time: number
  id: string
  to?: string
}
export type Group = 'all' | 'chat' | 'server' | 'game'
export interface Feed {
  group?: Group
  prefix?: string
  names?: DriverName[]
  text: string
  color: string
  time: number
  id: number
}
export interface FlagNotice {
  text: string
  detail?: string
  warning: boolean
  time: number
}

function speaker({ team, name }: Pick<Pilot, 'name' | 'team'>, start = 0) {
  return [{ start, length: name.length, team }]
}

// Delivery, filtering and feedback belong to the match. Ports supply the
// current view and play the returned cues on their own audio devices.
export abstract class MatchConsole {
  abstract readonly commands: Pick<ClientCommands, 'matches' | 'blocked' | 'print'>
  abstract readonly arena: Arena
  abstract readonly field: Pick<Field, 'event'>
  abstract readonly engine: { prefs: Prefs }
  abstract readonly frame: Frame
  abstract readonly welcome: { id: string }
  abstract readonly watching: boolean
  abstract zoom: number
  panel: Panel = 'race'
  lastKnockout = ''
  chatStart = ''
  menuCommands = false
  teamChat = false
  group: Group = 'all'
  to = ''
  nemesis = ''
  lastTo = ''
  chat: Message[] = []
  feed: Feed[] = []
  notice?: Feed
  messageAlert?: Feed
  flagNotice?: FlagNotice
  flagAlertUntil = 0
  private serial = 0
  private warningAt = -Infinity
  private incoming = false
  change: () => void = () => {}

  // The browser already refreshes its feed on a cadence. Native draws
  // only dirty overlays, so it schedules a repaint when a line arrives.
  protected feedChanged() {}

  constructor(private round: number) {}

  // Consume a report once when its snapshot arrives. Rendering, interpolation
  // and spatial culling are independent of the console's event history.
  acceptReports(round: number, reports: Frame['reports']) {
    const changed = round !== this.round
    if (changed) {
      this.round = round
      this.incoming = false
      this.warningAt = -Infinity
      this.notice = undefined
      this.messageAlert = undefined
      this.flagNotice = undefined
      this.flagAlertUntil = 0
      this.lastKnockout = ''
      this.zoom = 1
      this.log(tr('Round ') + round, '#f7df9a', 'server')
    }
    if (reports) for (const line of reports) this.record(reportLine(line))
    return changed
  }
  log(text: string, color?: string, group?: Group, prefix?: string) {
    this.record({ text, prefix }, color, group)
  }
  private record(
    { text, prefix, names }: Pick<Feed, 'text' | 'prefix' | 'names'>,
    color = '#f2eddd',
    group: Group = 'game',
  ) {
    if (this.commands.matches((prefix ?? '') + ' ' + text)) color = '#ffe06b'
    const line = { text, color, group, prefix, names, time: performance.now(), id: ++this.serial }
    this.feed.push(line)
    if (this.feed.length > 300) this.feed.splice(0, 50)
    this.feedChanged()
    return line
  }

  note(text: string, color = '#ffe599', duration = 1750, now = performance.now()) {
    this.notice = { text, color, time: now + duration, id: ++this.serial }
    this.feedChanged()
  }
  message(p: Extract<ServerPacket, { op: 'chat' | 'notice' }>, now = performance.now()) {
    const sender = p.op === 'notice' ? p.sender : p.name
    if (sender) {
      const { blocked } = this.commands
      if (
        !this.engine.prefs.chat ||
        blocked.has('*') ||
        (blocked.has('-') && !p.registered) ||
        blocked.has(sender.toLowerCase())
      )
        return
    }
    if (p.op === 'notice') {
      // Like chat, the last incoming line owns the top slot for three
      // seconds. Keep multi-line command output in the scrollback.
      const text = p.lines.findLast((line) => line.trim())
      if (text) {
        const color =
          p.kind === 'error'
            ? '#ff9879'
            : p.kind === 'highlight' || this.commands.matches(text)
              ? '#ffe06b'
              : '#b5f5ff'
        this.messageAlert = {
          text,
          color,
          group: sender ? 'chat' : 'server',
          time: now + 3000,
          id: ++this.serial,
        }
      }
      // Unsolicited game announcements, including personal shot results,
      // should preserve the player's console visibility, filter and scroll.
      if (p.kind === 'highlight') {
        for (const line of p.lines) if (line.trim()) this.log(line, '#ffe06b', 'server')
      } else this.commands.print(p.lines, p.kind === 'error')
      return
    }
    const mine = p.id === this.welcome.id
    // Only the server echo confirms that a whisper was sent.
    if (mine && p.to) this.lastTo = p.to
    this.chat.push({ ...p, time: now })
    if (this.chat.length > 60) this.chat.shift()
    const actor = this.frame.pilots.find((pilot) => pilot.id === p.id)
    const recipient = p.to && mine ? this.frame.pilots.find((pilot) => pilot.id === p.to) : undefined
    const label = p.to ? (mine ? tr('To ') : tr('From ')) : p.team ? tr('[Team] ') : ''
    const named = p.to && mine ? recipient : actor
    const name = p.to && mine ? (recipient?.name ?? tr('player')) : p.name
    const prefix = label + name
    const names = named && speaker({ name, team: named.team }, label.length + (p.action ? 2 : 0))
    const line = this.record(
      p.action ? { text: '* ' + prefix + ' ' + p.text, names } : { text: p.text, prefix, names },
      '#fffaef',
      'chat',
    )
    if (!mine) {
      this.messageAlert = {
        ...line,
        time: now + 3000,
        prefix: line.prefix && line.prefix + ':',
        color: line.color === '#fffaef' ? '#b5f5ff' : line.color,
      }
      return p.to ? ('privatechat' as const) : p.team ? ('teamchat' as const) : ('chat' as const)
    }
  }
  present(e: GameEvent, frame: Frame, self: Pilot, now: number) {
    const { catalog } = this.arena
    const actor = frame.pilots.find((p) => p.id === e.who)
    const other = e.other ? frame.pilots.find((p) => p.id === e.other) : undefined
    const mine = e.who === self.id
    const global = e.kind === 'take' || e.kind === 'score' || e.kind === 'charge'
    let cue
    const distance = dist(e, self)
    const visible = distance < 240 || global || e.kind === 'beam' || e.kind === 'blast' || e.kind === 'wave'
    if (visible) {
      cue = worldCue(e, self, actor, this.arena, this.engine.prefs.reflections)
      this.field.event(e, self, this.engine.prefs)
    }
    const color = paletteFor(catalog, e.team ?? self.team).hud
    const notice = (text: string, hue = color, duration = 2150) => {
      this.note(text, hue, duration, now)
    }
    const announce = (text: string, hue = color, duration = 2150) => {
      this.log(text, hue)
      notice(text, hue, duration)
    }
    if (mine && (e.kind === 'identify' || (e.kind === 'hit' && self.hp > 0))) {
      const { text, names } = combatLine(e, this.arena, other)
      this.record({ text, names })
      const team = e.source?.team ?? other?.team
      notice(text, e.kind === 'hit' ? '#ffca8b' : team ? paletteFor(catalog, team).hud : '#e4f5ee')
    }
    if (mine && e.kind === 'blast') {
      this.nemesis = e.other ?? ''
      this.lastKnockout = combatReport(e, this.arena, other)
    } else if (e.kind === 'blast' && actor && e.other === self.id) {
      notice(tr('Defeated {pilot}', { pilot: actor.name }), '#ffde47', 1240)
    }
    if (mine && e.kind === 'spawn') {
      this.lastKnockout = ''
      this.zoom = 1
    }
    if (mine && e.kind === 'door' && e.info === 'blocked') announce(tr('Portal blocked'), '#ffca8b', 1150)
    if (mine && e.kind === 'clean' && e.info && catalog.flags[e.info]?.sticky)
      announce(tr('Sticky flag cleared'), '#7bf9ca')
    if (e.kind === 'score') {
      const captured = e.info && catalog.teams[e.info]
      if (captured) {
        const side = e.team && catalog.teams[e.team]?.name
        this.record({
          text:
            (actor?.name ?? side ?? tr('A driver')) +
            tr(' captured the {team} flag', { team: captured.name }),
          names: actor && speaker(actor),
        })
        if (this.watching) return
        const lost = e.info === self.team
        if (lost || e.team === self.team) {
          if (lost) this.flagAlertUntil = 0
          this.flagNotice = {
            text: lost ? tr('Your flag was captured!') : tr('Flag captured!'),
            detail: actor ? actor.name + (side ? ' (' + side + ')' : '') : side,
            warning: lost,
            time: now + (lost ? 4000 : 3000),
          }
          this.change()
        }
      } else if (actor) {
        const text = actor.name + tr(' scored!')
        this.record({ text, names: speaker(actor) })
        notice(text, color, 2650)
      }
    }
    if (e.kind === 'take' && actor) {
      if (e.team === '*') {
        if (mine)
          notice(this.arena.rules.mode === 'relay' ? tr('Baton secured') : tr('Crown secured'), '#ffdb44')
      } else if (this.watching) return
      else {
        // A hit, drop or knockout in this snapshot cannot erase a team alert.
        if (cue?.cue === 'alert') this.flagAlertUntil = now + 3000
        else if (e.team === self.team) this.flagAlertUntil = 0
        if (cue?.cue === 'take' || (mine && e.team !== self.team))
          this.flagNotice = {
            text: tr('Team flag grab!'),
            warning: false,
            time: now + 3000,
          }
        if (cue) this.change()
      }
    }
    if (e.kind === 'charge' && actor) {
      const text = actor.name + tr(' charged the baton!')
      this.record({ text, names: speaker(actor) })
      notice(text, '#ffdd57')
    }
    if (e.kind === 'return' && e.team === self.team) {
      this.flagAlertUntil = 0
      this.log(tr('Your team flag is back home'))
    }
    if ((e.kind === 'join' || e.kind === 'leave') && e.info && !mine && !(actor?.bot ?? /^b\d+$/.test(e.who)))
      this.record({
        text: e.info + (e.kind === 'join' ? tr(' joined') : tr(' left')),
        names: e.team ? speaker({ name: e.info, team: e.team }) : undefined,
      })
    return cue
  }
  // An ID request alone is silent for a rival. Play the warning only while
  // a guided shot is in flight against the local pilot. Rate-limit volleys.
  warning(f: Frame, viewer: Pilot, now: number) {
    if (this.watching || !viewer.hp) {
      this.incoming = false
      return
    }
    const threat = guidedThreat(viewer, f, this.arena)
    let pan
    if (threat && now - this.warningAt >= 800) {
      this.warningAt = now
      pan = ((threat.x - viewer.x) * Math.cos(viewer.yaw) + (threat.z - viewer.z) * Math.sin(viewer.yaw)) / 36
      if (!this.incoming) this.log(tr('Guided shot locked on you'), '#ffb268')
    }
    this.incoming = !!threat
    return pan
  }
}
