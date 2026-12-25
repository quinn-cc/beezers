import type { Frame, Pilot, WaitingRoom } from '../../src/shared/types.js'
import { executeShortcut } from '../../src/client/shortcuts.js'
import type { Shortcut } from '../../src/client/input.js'
import type { Panel } from '../../src/client/match-console.js'
import type { Live } from './ipc.js'
import { codeOf, type InputEvent } from './controls.js'
import type { Hud } from './hud.js'
import { snapshotFile, type Desktop } from './desktop.js'

export class MatchView {
  private next = 0
  private feedId = -1
  private sentCommands = false
  private started = false
  private entry?: WaitingRoom['state']
  private index
  private readyAt = Infinity
  private switchTime = -Infinity
  private panelTarget: 'field' | 'dialog' | number = 'field'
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
    }
    hud.room.onReviewReset = () => {
      hud.controls.reset()
      s.field.roam = undefined
      s.change()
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
  private expectPanel(panel: Panel) {
    this.switchTime = performance.now()
    this.panelTarget = panel === 'race' ? 'field' : 'dialog'
  }
  private enter(panel: Panel) {
    const { controls, console: s } = this.hud
    if (s.panel !== panel) {
      controls.reset()
      if (s.panel === 'race' || panel === 'race') this.expectPanel(panel)
    }
    s.panel = panel
    s.change()
  }
  // A slow display can hold up the main loop for longer than a menu takes
  // to paint. In that case let the pending UI catch up before presenting.
  // Fast displays and ordinary gameplay continue without waiting.
  waitingForPanel(present: number) {
    if (!(present > 1000 / 45 && performance.now() - this.switchTime < Math.min(1000 / 30, present)))
      return false
    const { panel } = this.desktop
    if (typeof this.panelTarget === 'number') return panel.paintId === this.panelTarget
    const { console: s } = this.hud
    return panel.showingField !== (this.panelTarget === 'field' && s.frame.stage !== 'over' && !s.watching)
  }
  action(key: Shortcut) {
    executeShortcut(this.hud.console, key)
    this.hud.console.change()
  }
  event(e: InputEvent) {
    const { console: s } = this.hud
    if (s.welcome.entry) {
      this.desktop.panel.event(e, true)
      return true
    }
    const menu = s.panel !== 'race'
    // WebKit handles Escape inside the pause menu. Reserve its next paint
    // now, while leaving the actual panel and input change to its reply.
    if (s.panel === 'settings' || s.panel === 'menu' || s.panel === 'controls') {
      const key = e.type === 'down' && !e.repeat ? codeOf(e.code) : ''
      if (s.panel === 'menu' && key === 'Escape') this.expectPanel('race')
      else if (key === 'Escape' || key === 'Enter' || (e.type === 'release' && e.button === 1)) {
        // A Settings tab changes the contents, but stays on the same panel.
        this.switchTime = performance.now()
        this.panelTarget = this.desktop.panel.paintId
      }
    }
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
      if (room.hello.entry) {
        if (msg.type === 'leave') this.leave = true
        if (msg.type === 'client' && msg.packet.op === 'lobby') room.send(msg.packet)
        if (msg.type === 'shortcut' && msg.key === 'snapshot') this.action(msg.key)
        continue
      }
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
    // Fast instruments render with the world. Text panels, the scoring table
    // and settings are composited only when WebKit reports damage.
    this.next = now + (s.panel === 'race' ? 50 : 110)
    const { counter, pacing, canvas } = s.engine
    const { history } = s.timings ?? {}
    const live: Live = {
      usingGamepad: hud.controls.usingGamepad,
      frame: { ...frame, shots: [], echoes: [], events: [], reports: undefined },
      watching: s.watching,
      review: room.review,
      selected: viewer.id,
      observers: room.observers,
      followingLeader: room.observer.followingLeader,
      ping: s.ping,
      group: s.group,
      notice: s.notice && now < s.notice.time ? { ...s.notice, time: s.notice.time - now } : undefined,
      messageAlert:
        s.messageAlert && now < s.messageAlert.time
          ? { ...s.messageAlert, time: s.messageAlert.time - now }
          : undefined,
      flagAlertMs: s.flagAlertUntil > now ? s.flagAlertUntil - now : undefined,
      flagNotice:
        s.flagNotice && now < s.flagNotice.time
          ? { ...s.flagNotice, time: s.flagNotice.time - now }
          : undefined,
      lastKnockout: s.lastKnockout,
      delayed: room.delayed(now),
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
    const entry = room.hello.entry
    if (!this.started || (this.entry && !entry)) {
      this.started = true
      this.sentCommands = false
      this.readyAt = now + 225
      live.feed = s.feed
      live.chat = s.chat
      panel.send({ type: 'begin', welcome: room.hello, rules: s.arena.rules, practice: s.practice, live })
    } else {
      if (entry && entry !== this.entry) panel.send({ type: 'waiting', state: entry })
      panel.send({ type: 'live', live })
    }
    this.entry = entry
    if (entry) return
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
