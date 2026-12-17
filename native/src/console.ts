import { ClientCommands, type CommandSurface } from '../../src/client/commands.js'
import { FrameHistory, FrameRate } from '../../src/client/frame-rate.js'
import type { Group, Feed, Message, Panel } from '../../src/client/session.js'
import type { Prefs } from '../../src/client/profile.js'
import {
  paletteFor,
  type ClientPacket,
  type ServerPacket,
  type CommandIndex,
} from '../../src/shared/types.js'
import type { GraphicsInfo, Stats } from './gpu.js'
import type { Room } from './network.js'
import type { Scene } from './scene.js'
import { exportText, type Profile } from './preferences.js'

export class ConsolePort implements CommandSurface {
  readonly engine
  readonly commands: ClientCommands
  readonly exportText = exportText
  private serial = 0
  private known?: CommandIndex
  readonly feed: Feed[] = []
  timings?: { history: FrameHistory }
  group: Group = 'all'
  teamChat = false
  to = ''
  lastTo = ''
  nemesis = ''
  chat: Message[] = []
  chatStart = ''
  menuCommands = false
  practice = ''
  panel: Panel = 'race'
  fullscreen = () => {}
  takeSnapshot = () => {}
  show = (panel: Panel) => {
    this.panel = panel
  }
  get selected() {
    return this.room.selected
  }
  observe(id?: string) {
    if (!this.watching) return
    this.field.roam = undefined
    this.room.observer.select(id)
    this.change()
  }
  get frame() {
    return this.room.prediction.latest
  }
  get zoom() {
    return this.field.zoom
  }
  set zoom(v: number) {
    this.field.zoom = v
  }
  options = () => {}
  change = () => {}
  get watching() {
    return this.room.hello.watch
  }
  get welcome() {
    return this.room.hello
  }
  get ping() {
    return this.room.ping
  }
  get field() {
    return this.scene.field
  }
  get arena() {
    return this.room.arena
  }
  constructor(
    readonly room: Room,
    readonly scene: Scene,
    readonly profile: Profile,
    info: GraphicsInfo,
  ) {
    this.engine = {
      prefs: scene.prefs,
      counter: new FrameRate(),
      pacing: { hz: info.hz ?? 0, divisor: 1, budget: 0 },
      gpu: { name: info.device },
      canvas: {
        width: info.width,
        height: info.height,
        dataset: {
          renderer: 'Vulkan',
          antialias: info.samples > 1 ? info.samples + '× MSAA' : '1×',
          fire: scene.volumetric ? 'volume' : 'particles',
          rayBudget: 'off',
        } as DOMStringMap,
      },
    }
    this.known = room.commands
    this.commands = new ClientCommands(this, this.known)
  }
  update = (patch: Partial<Prefs>, fromView = false) => {
    this.profile.patch(patch, () =>
      this.log('Could not save settings. Changes apply for this session.', '#ffd086', 'server'),
    )
    if (this.timings && (!this.engine.prefs.showFps || !this.engine.prefs.showFrameTime)) this.diagnostics(0)
    // The settings view already applied its own edits. Echoing an older
    // profile while a slider is moving can rewind both its value and label.
    if (!fromView) this.options()
    this.change()
  }
  diagnostics(level: number) {
    this.timings = level > 1 ? (this.timings ?? { history: new FrameHistory() }) : undefined
    this.room.prediction.onCorrection = level === 4 ? this.timings?.history.corrected : undefined
  }
  measure(time: number, submit: number, result: Stats) {
    const { canvas, counter, pacing } = this.engine
    canvas.width = result.width
    canvas.height = result.height
    const plan = this.scene.plan
    canvas.dataset.antialias = plan.aaLabel
    canvas.dataset.rayBudget = plan.tracing ? 'Vulkan ×' + plan.specularRays : 'off'
    canvas.dataset.fire = plan.volumes ? 'volume' : 'particles'
    canvas.dataset.plumes = String(this.scene.volumeCount)
    canvas.dataset.fireMarch = this.scene.marchSteps ? this.scene.marchSteps + ' steps' : 'ready'
    counter.drawn(time)
    this.timings?.history.drawn(time, pacing.budget, submit, result.total || undefined, pacing.divisor)
  }
  send(packet: ClientPacket) {
    this.room.send(packet)
  }
  log(text: string, color = '#f2eddd', group: Group = 'game', prefix?: string) {
    if (this.commands.matches((prefix ?? '') + ' ' + text)) color = '#ffe06b'
    this.feed.push({ text, color, group, prefix, time: performance.now(), id: ++this.serial })
    if (this.feed.length > 300) this.feed.splice(0, 50)
    this.change()
  }
  scroll = (amount: number) => {
    void amount
  }
  sync() {
    for (const line of this.room.reports) this.log(line.text, paletteFor(this.arena.catalog, line.team).hud)
    this.room.reports.length = 0
    if (this.known !== this.room.commands && this.room.commands) {
      this.commands.load((this.known = this.room.commands))
    }
  }
  receive(p: ServerPacket) {
    const block = this.commands.blocked,
      chat = this.engine.prefs.chat
    if (p.op === 'chat') {
      if (!chat || block.has(p.name.toLowerCase())) return
      if (p.to && p.id === this.welcome.id) this.lastTo = p.to
      this.chat.push({ ...p, time: performance.now() })
      if (this.chat.length > 60) this.chat.shift()
      const recipient = p.to ? this.frame.pilots.find((q) => q.id === p.to) : undefined
      const sender = p.name
      const prefix = p.to
        ? p.id === this.welcome.id
          ? 'To ' + (recipient?.name ?? 'player')
          : 'From ' + sender
        : (p.team ? '[Team] ' : '') + sender
      this.log(p.text, p.to ? '#fcb9fb' : p.team ? '#85ffe4' : '#e5f2ff', 'chat', prefix)
      return p.to ? 'privatechat' : p.team ? 'teamchat' : 'chat'
    }
    if (p.op === 'error') this.commands.print(p.message, true)
    if (p.op === 'notice' && (!p.sender || (chat && !block.has(p.sender.toLowerCase()))))
      this.commands.print(p.lines, p.kind === 'error')
  }
}
