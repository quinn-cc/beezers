import type { ClientCommands } from './commands.js'
import { guidedThreat, isFlagAlert, worldCue } from './cues.js'
import { combatReport } from './combat-report.js'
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
  text: string
  color: string
  time: number
  id: number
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
      this.flagAlertUntil = 0
      this.lastKnockout = ''
      this.zoom = 1
      this.log('Round ' + round, '#f7df9a', 'server')
    }
    if (reports)
      for (const line of reports) this.log(line.text, paletteFor(this.arena.catalog, line.team).hud)
    return changed
  }
  log(text: string, color = '#f2eddd', group: Group = 'game', prefix?: string) {
    if (this.commands.matches((prefix ?? '') + ' ' + text)) color = '#ffe06b'
    this.feed.push({ text, color, group, prefix, time: performance.now(), id: ++this.serial })
    if (this.feed.length > 300) this.feed.splice(0, 50)
    this.feedChanged()
  }

  note(text: string, color = '#ffe599', duration = 1750, now = performance.now()) {
    this.notice = { text, color, time: now + duration, id: ++this.serial }
    this.feedChanged()
  }
  message(p: Extract<ServerPacket, { op: 'chat' | 'notice' }>, now = performance.now()) {
    const sender = p.op === 'notice' ? p.sender : p.name
    if (sender && (!this.engine.prefs.chat || this.commands.blocked.has(sender.toLowerCase()))) return
    if (p.op === 'notice') {
      this.commands.print(p.lines, p.kind === 'error')
      return
    }
    const mine = p.id === this.welcome.id
    // Only the server echo confirms that a whisper was sent.
    if (mine && p.to) this.lastTo = p.to
    this.chat.push({ ...p, time: now })
    if (this.chat.length > 60) this.chat.shift()
    const actor = this.frame.pilots.find((pilot) => pilot.id === p.id)
    const recipient = p.to && mine ? this.frame.pilots.find((pilot) => pilot.id === p.to) : undefined
    const prefix = p.to
      ? mine
        ? 'To ' + (recipient?.name ?? 'player')
        : 'From ' + p.name
      : (p.team ? '[Team] ' : '') + p.name
    const color = p.to
      ? '#fcb9fb'
      : p.team
        ? '#85ffe4'
        : actor
          ? paletteFor(this.arena.catalog, actor.team).hud
          : '#e5f2ff'
    this.log(p.action ? '* ' + prefix + ' ' + p.text : p.text, color, 'chat', p.action ? undefined : prefix)
    if (!mine) return p.to ? ('privatechat' as const) : p.team ? ('teamchat' as const) : ('chat' as const)
  }
  present(e: GameEvent, frame: Frame, self: Pilot, now: number) {
    const { catalog } = this.arena
    const actor = frame.pilots.find((p) => p.id === e.who)
    const other = e.other ? frame.pilots.find((p) => p.id === e.other) : undefined
    const mine = e.who === self.id
    const global = e.kind === 'take' || e.kind === 'score' || e.kind === 'charge'
    let cue
    const distance = dist(e, self)
    if (distance < 240 || global || e.kind === 'beam' || e.kind === 'blast' || e.kind === 'wave') {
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
    if (mine && e.kind === 'hit' && self.hp > 0) announce(combatReport(e, this.arena, other), '#ffca8b')
    if (mine && e.kind === 'blast') {
      this.nemesis = e.other ?? ''
      this.lastKnockout = combatReport(e, this.arena, other)
    } else if (e.kind === 'blast' && actor && e.other === self.id) {
      notice('Defeated ' + actor.name, '#ffde47', 1240)
    }
    if (mine && e.kind === 'spawn') {
      this.lastKnockout = ''
      this.zoom = 1
    }
    if (mine && e.kind === 'door' && e.info === 'blocked') announce('Portal blocked', '#ffca8b', 1150)
    if (mine && e.kind === 'identify') {
      const team = e.source?.team ?? other?.team
      announce(combatReport(e, this.arena, other), team ? paletteFor(catalog, team).hud : '#e4f5ee')
    }
    if (mine && e.kind === 'drop') notice('Flag dropped', '#e0f2ff', 1250)
    if (mine && e.kind === 'clean' && e.info && catalog.flags[e.info]?.sticky)
      announce('Sticky flag cleared', '#7bf9ca')
    if (e.kind === 'score' && actor)
      announce((catalog.teams[actor.team]?.name ?? actor.name) + ' scored!', color, 2650)
    if (e.kind === 'take' && actor) {
      if (mine)
        notice(
          e.team === '*'
            ? this.arena.rules.mode === 'relay'
              ? 'Baton secured'
              : 'Crown secured'
            : 'Banner secured',
          '#ffdb44',
        )
      else if (isFlagAlert(e, self, actor)) {
        if (this.watching) return
        // Use a separate slot so a hit or a drop in this frame cannot erase it.
        this.flagAlertUntil = now + 3000
        this.feedChanged()
      }
    }
    if (e.kind === 'charge' && actor) announce(actor.name + ' charged the baton!', '#ffdd57')
    if (e.kind === 'return' && e.team === self.team) this.log('Your banner is back home', color)
    if ((e.kind === 'join' || e.kind === 'leave') && e.info && !mine && !(actor?.bot ?? /^b\d+$/.test(e.who)))
      this.log(e.info + (e.kind === 'join' ? ' joined' : ' left'), color)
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
      if (!this.incoming) this.log('Guided shot locked on you', '#ffb268')
    }
    this.incoming = !!threat
    return pan
  }
}
