import { tr } from '../../src/client/i18n.js'
import { ClientCommands, type CommandSurface } from '../../src/client/commands.js'
import { FrameHistory, FrameRate } from '../../src/client/frame-rate.js'
import { MatchConsole, type Panel } from '../../src/client/match-console.js'
import type { Prefs } from '../../src/client/profile.js'
import { type ClientPacket, type ServerPacket, type CommandIndex } from '../../src/shared/types.js'
import type { GraphicsInfo, Stats } from './gpu.js'
import type { Room } from './network.js'
import type { Scene } from './scene.js'
import { exportText, type Profile } from './preferences.js'

export class ConsolePort extends MatchConsole implements CommandSurface {
  readonly engine
  readonly commands: ClientCommands
  readonly exportText = exportText
  private known?: CommandIndex
  timings?: { history: FrameHistory }
  practice = ''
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
  get watching() {
    return this.room.watching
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
    super(room.hello.frame.round)
    this.engine = {
      prefs: scene.prefs,
      counter: new FrameRate(),
      pacing: { hz: info.hz ?? 0, divisor: 1, budget: 0 },
      gpu: scene.adapter,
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
      this.log(tr('Could not save settings. Changes apply for this session.'), '#ffd086', 'server'),
    )
    if (this.timings && (!this.engine.prefs.showFps || !this.engine.prefs.showFrameTime)) this.diagnostics(0)
    // The settings view already applied its own edits. Echoing an older
    // profile while a slider is moving can rewind both its value and label.
    if (!fromView) this.options()
    this.change()
  }
  diagnostics(level: number) {
    this.timings = level > 1 ? (this.timings ?? { history: new FrameHistory() }) : undefined
    this.room.live.onCorrection = level === 4 ? this.timings?.history.corrected : undefined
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
  protected feedChanged() {
    this.change()
  }
  scroll = (amount: number) => {
    void amount
  }
  sync() {
    this.acceptReports(this.frame.round, this.room.reports)
    this.room.reports.length = 0
    if (this.known !== this.room.commands && this.room.commands) {
      this.commands.load((this.known = this.room.commands))
    }
  }
  receive(p: ServerPacket) {
    if (p.op === 'chat' || p.op === 'notice') return this.message(p)
    if (p.op === 'error') this.commands.print(p.message, true)
  }
}
