import type { Frame, Pilot } from '../../src/shared/types.js'
import { executeShortcut } from '../../src/client/shortcuts.js'
import type { Shortcut } from '../../src/client/input.js'
import type { Panel } from '../../src/client/match-console.js'
import type { Live } from './ipc.js'
import type { InputEvent } from './controls.js'
import type { Hud } from './hud.js'
import { snapshotFile, type Desktop } from './desktop.js'

export class MatchView {
  private next = 0
  private feedId = -1
  private sentCommands = false
  private started = false
  private index
  private readyAt = Infinity
  leave = false
  snapshot = ''
  constructor(
    private desktop: Desktop,
    private hud: Hud,
  ) {
    const s = hud.console
    this.index = hud.room.commands
    s.change = () => {
      this.next = 0
      hud.invalidate()
    }
    s.options = desktop.options
    s.takeSnapshot = () => {
      this.snapshot = snapshotFile()
    }
    s.fullscreen = desktop.fullscreen
    s.scroll = (n) => desktop.panel.send({ type: 'scroll', lines: Number.isFinite(n) ? n : 100000 })
    s.show = (panel) => {
      this.enter(panel)
      desktop.panel.send({
        type: 'panel',
        panel,
        initial: s.chatStart,
        commands: s.menuCommands,
        team: s.teamChat,
        to: s.to,
      })
    }
  }
  private enter(panel: Panel) {
    const { controls, console: s } = this.hud
    if (s.panel !== panel) controls.reset()
    s.panel = panel
    s.change()
  }
  action(key: Shortcut) {
    executeShortcut(this.hud.console, key)
    this.hud.console.change()
  }
  event(e: InputEvent) {
    const { console: s } = this.hud
    const menu = s.panel !== 'race'
    const { controls } = this.hud
    if (e.type === 'blur' || e.type === 'minimize') controls.reset()
    if (e.type === 'pad') {
      const shortcut = controls.gamepad(e, menu)
      if (shortcut) this.action(shortcut)
      return true
    }
    if (controls.locked && ('x' in e || e.type === 'wheel')) return false
    // Observers use the pointer exclusively for the HUD. In particular,
    // clicking the field must not capture it in mouse-lock mode.
    return this.desktop.panel.event(e, menu) || (s.watching && ('x' in e || e.type === 'wheel'))
  }
  poll() {
    const { desktop, hud } = this,
      { console: s, controls, room } = hud
    s.sync()
    if (this.index !== room.commands) {
      this.index = room.commands
      this.sentCommands = false
    }
    for (const msg of desktop.poll(true)) {
      switch (msg.type) {
        case 'leave':
          this.leave = true
          break
        case 'observe':
          s.observe(msg.id)
          break
        case 'shortcut':
          this.action(msg.key)
          break
        case 'tap':
          controls.tap(msg.key)
          break
        case 'touch':
          controls.touch = { drive: msg.drive, turn: msg.turn, fire: msg.fire, jump: msg.jump }
          break
        case 'panel':
          this.enter(msg.panel)
          break
        case 'tab':
          s.group = msg.group
          s.change()
          break
        case 'options':
          s.update(msg.patch, true)
          break
        case 'command':
          s.commands.run(msg.text)
          this.sentCommands = false
          break
        case 'client':
          if (msg.packet.op === 'chat') s.send(msg.packet)
          break
      }
    }
  }
  settled(now: number) {
    return !this.desktop.panel.ready || now > this.readyAt
  }
  update(now: number, frame: Frame, viewer: Pilot) {
    const { hud, desktop } = this,
      { panel } = desktop,
      { console: s, room } = hud
    if (!panel.ready || panel.busy || now < this.next) return
    // Fast instruments use their own worker. Text panels, the scoring table
    // and settings are composited only when WebKit reports damage.
    this.next = now + (s.panel === 'race' ? 50 : 110)
    const { counter, pacing, canvas } = s.engine
    const { history } = s.timings ?? {}
    const live: Live = {
      frame: { ...frame, shots: [], echoes: [], events: [], reports: undefined },
      selected: viewer.id,
      observers: room.observers,
      followingLeader: room.observer.followingLeader,
      ping: s.ping,
      group: s.group,
      notice: s.notice && now < s.notice.time ? { ...s.notice, time: s.notice.time - now } : undefined,
      lastKnockout: s.lastKnockout,
      delayed: now - room.lastFrame > 1600,
      pressure: s.scene.adapter.pressure,
      fps: counter.fps,
      peak: counter.peak,
      p95: counter.p95,
      hz: pacing.hz,
      budget: pacing.budget,
      divisor: pacing.divisor,
      debug: s.commands.debug,
      rays: canvas.dataset.rayBudget ?? 'off',
      fire: canvas.dataset.fire ?? 'particles',
      plumes: hud.scene.volumeCount,
      timings: history ? { stats: history.summary(), columns: history.columns } : undefined,
    }
    const id = s.feed.at(-1)?.id ?? 0
    if (this.feedId !== id) {
      this.feedId = id
      live.feed = s.feed
      live.chat = s.chat
    }
    if (!this.started) {
      this.started = true
      this.readyAt = now + 225
      panel.send({ type: 'begin', welcome: room.hello, rules: s.arena.rules, practice: s.practice, live })
    } else panel.send({ type: 'live', live })
    if (!this.sentCommands) {
      const { commands } = s
      this.sentCommands = true
      panel.send({
        type: 'commands',
        list: commands.visible(),
        rank: commands.rank,
        history: commands.history,
      })
    }
  }
}
