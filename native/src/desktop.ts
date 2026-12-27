import { setImmediate as yieldIO, setTimeout as wait } from 'node:timers/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Screen } from '../../src/client/ui/home.js'
import type { JoinRequest, WaitingRoom } from '../../src/shared/types.js'
import { gpu, type GraphicsInfo } from './gpu.js'
import { currentDevice } from './failure.js'
import { DesktopUpdates } from './updates.js'
import { PanelHost } from './panel.js'
import { quitsGame } from './controls.js'
import { DisplayPacer } from './cadence.js'
import { AudioOutput } from './output.js'
import { Terrace } from './garage.js'
import { nativeAdapter, saveScreen } from './scene.js'
import { gameAddress } from '../../src/shared/lan.js'
import { validatePrefs } from '../../src/client/profile.js'
import { setLanguage, tr } from '../../src/client/i18n.js'
import { connect, endpoint as openServer, type Room, type Endpoint } from './network.js'
import type { Profile } from './preferences.js'
import type { FromView } from './ipc.js'

export const snapshotFile = () => join(homedir(), 'Beezers-' + Date.now() + '.png')

export class Desktop {
  readonly panel = new PanelHost()
  readonly updates: DesktopUpdates
  readonly output: AudioOutput
  screen: Screen = 'home'
  quit = false
  private meterAt = 0
  private meter = false
  private active = false
  private readonly languages = gpu.preferredLocales()
  constructor(
    readonly endpoint: Endpoint,
    readonly profile: Profile,
    readonly info: GraphicsInfo,
  ) {
    this.output = new AudioOutput(profile)
    this.updates = new DesktopUpdates(
      join(profile.directory, 'updates'),
      (state) => this.panel.send({ type: 'upgrade', state }),
      () => {
        this.quit = true
      },
    )
  }
  async open(headless: boolean) {
    await setLanguage(this.profile.prefs.language, this.languages)
    const clips = this.output.open()
    this.active = !headless
    if (this.active) await this.panel.open(this.endpoint, this.info)
    await clips
    if (!this.active) return
    const start = performance.now()
    while (!this.panel.painted && !this.quit) {
      this.poll(false)
      this.panel.frame()
      if (performance.now() - start > 15000) throw Error('Interface startup timed out')
      await wait(6)
    }
  }
  fullscreen = () => {
    const fullscreen = gpu.fullscreen()
    this.profile.patch({ fullscreen })
    this.panel.send({ type: 'full', value: fullscreen })
  }
  options = () => {
    void setLanguage(this.profile.prefs.language, this.languages)
    this.panel.send({ type: 'options', prefs: this.profile.prefs })
  }
  poll(match: boolean) {
    const { panel, output, profile, endpoint } = this
    const actions: FromView[] = []
    if (!this.active) return actions
    for (const msg of panel.messages.splice(0)) {
      switch (msg.type) {
        case 'ready':
          panel.send({
            type: 'hello',
            languages: this.languages,
            diagnostics: currentDevice(),
            prefs: profile.prefs,
            gpu: nativeAdapter(this.info),
            server: endpoint.url,
            alternate: endpoint.alternate,
            catalog: endpoint.catalog,
            audio: output.status,
            fullscreen: profile.prefs.fullscreen,
          })
          break
        case 'quit':
          this.quit = true
          break
        case 'screen':
          this.screen = msg.screen
          break
        case 'fullscreen':
          this.fullscreen()
          break
        case 'openHosting':
          if (!match && !gpu.openHosting(msg.guide))
            panel.send({ type: 'lobby', error: tr('Open beezers.io/downloads/ in your browser.') })
          break
        case 'openCreator':
          if (!match && !gpu.openCreator())
            panel.send({ type: 'lobby', error: tr('Open beezers.io/mods in your browser to submit a mod.') })
          break
        case 'preview':
          output.preview(msg.cue)
          break
        case 'meter':
          this.meter = msg.enabled
          break
        case 'options':
          if (msg.patch.language) void setLanguage(msg.patch.language, this.languages)
          if (match) actions.push(msg)
          else {
            profile.patch(msg.patch)
            if ('volume' in msg.patch || 'muted' in msg.patch) output.volume()
          }
          break
        default:
          actions.push(msg)
      }
    }
    if (this.meter && performance.now() > this.meterAt) {
      this.meterAt = performance.now() + 70
      panel.send({ type: 'audio', status: output.status })
    }
    return actions
  }
  // The HTML view and Vulkan present on different clocks. Before building
  // the arena, present a new menu surface after the loading view has painted.
  async loading(map: string, menu?: Terrace) {
    if (!this.active) return
    const { panel, info } = this
    const before = panel.frame().serial
    panel.painted = false
    panel.send({ type: 'loading', map })
    const terrace = menu ?? new Terrace(this.endpoint.catalog, this.profile.prefs)
    try {
      if (!menu) await terrace.ready()
      const start = performance.now()
      while (!this.quit) {
        const ui = panel.frame()
        if (panel.painted && ui.serial !== before) {
          const frame = terrace.draw(info.width, info.height, 0, this.screen === 'garage', ui, false, true)
          if (frame.drawn) return
        }
        if (performance.now() - start > 15000) throw Error('Loading view timed out')
        await wait(3)
      }
    } finally {
      if (!menu) terrace.dispose()
    }
  }
  async lobby(stopped: () => boolean, target: number, capture?: string) {
    if (!this.active)
      throw Error('The lobby needs a display. For headless rendering use --quick or --create.')
    const { panel, info } = this
    let terrace = new Terrace(this.endpoint.catalog, this.profile.prefs)
    this.output.volume(true)
    let waiting: WaitingRoom | undefined
    let joining: AbortController | undefined
    let joined: { room: Room; practice: string } | undefined
    let chosen: { service: Endpoint; code: string; job: AbortController } | undefined
    const selectServer = async (url: string, code: string) => {
      if (joining) return
      const job = (joining = new AbortController())
      try {
        const desired = gameAddress(url)
        const service = await openServer(desired.url)
        if (!job.signal.aborted) chosen = { service, code, job }
      } catch (e) {
        if (job.signal.aborted) return
        joining = undefined
        panel.send({
          type: 'lobby',
          error: e instanceof Error ? e.message : tr('Could not reach that server.'),
        })
      }
    }
    const launch = (request: JoinRequest) => {
      if (joining) return
      const job = (joining = new AbortController())
      void connect(this.endpoint, request, job.signal, (next) => {
        if (job.signal.aborted) return
        waiting = next
        panel.send({ type: 'waiting', state: next.state })
      }).then(
        (room) => {
          if (job.signal.aborted) {
            room.leave()
            return
          }
          joined = { room, practice: request.flag ?? '' }
        },
        (err) => {
          if (!job.signal.aborted) {
            joining = undefined
            waiting = undefined
            panel.send({
              type: 'lobby',
              error: err instanceof Error ? err.message : tr('Could not join that match.'),
            })
          }
        },
      )
    }
    try {
      await terrace.ready()
      const pacer = new DisplayPacer()
      let last = performance.now(),
        nextDraw = 0,
        rendered = 0,
        lastSurface = -1,
        minimized = false,
        snapshot = ''
      const start = last
      let drawnScreen = this.screen
      let activationUntil = 0
      while (!stopped() && !this.quit && !joined) {
        const now = performance.now()
        for (const msg of this.poll(false)) {
          if (msg.type === 'displayTank' && Object.hasOwn(this.endpoint.catalog.models, msg.model))
            terrace.displayTank = msg.model
          if (msg.type === 'shortcut' && msg.key === 'snapshot') snapshot = snapshotFile()
          if (msg.type === 'upgrade' && !joining && this.screen === 'home') {
            if (msg.action === 'dismiss') this.updates.dismiss()
            else if (msg.action === 'start') this.updates.start()
          }
          if (msg.type === 'server') void selectServer(msg.url, msg.code)
          if (msg.type === 'join') launch(msg.request)
          if (msg.type === 'client' && msg.packet.op === 'lobby') waiting?.send(msg.packet.action)
          if (msg.type === 'cancel') {
            waiting = undefined
            joining?.abort()
            joining = undefined
          }
        }
        if (chosen) {
          const { service, code, job } = chosen
          chosen = undefined
          if (!job.signal.aborted) {
            const { catalog, url } = service
            const { endpoint, profile } = this
            if (endpoint.catalog.revision !== catalog.revision) {
              const defaults = validatePrefs(catalog, profile.prefs)
              Object.assign(profile.prefs, defaults)
              terrace.dispose()
              terrace = new Terrace(catalog, profile.prefs)
              await terrace.ready()
            }
            // Retain ownership of any embedded server until the game closes.
            Object.assign(endpoint, { url, catalog, alternate: false })
            joining = undefined
            panel.send({ type: 'server', url, catalog, prefs: profile.prefs, code })
          }
        }
        const events = gpu.poll()
        for (const [index, ev] of events.entries()) {
          // Coalesce only adjacent absolute menu movements. Always deliver a
          // press or release at its own point, including during a drag.
          if (ev.type === 'move' && events[index + 1]?.type === 'move') continue
          if (quitsGame(ev)) {
            this.quit = true
            break
          }
          if (ev.type === 'minimize') minimized = true
          if (ev.type === 'resize' || ev.type === 'focus') {
            minimized = false
            lastSurface = -1
          }
          if (ev.type === 'blur' || ev.type === 'release') terrace.place.pointer('end', 0)
          if (
            (ev.type === 'move' || (ev.type === 'press' && panel.turntable)) &&
            (this.screen === 'garage' || this.screen === 'home')
          ) {
            terrace.place.pointer(ev.type === 'press' ? 'start' : 'move', ev.x * info.width)
          }
          panel.event(ev, true)
          // A click or keyboard activation can replace Home on the next
          // WebKit paint. Yield the presentation slot to that paint instead
          // of blocking the input pipe with another turntable frame.
          if (this.screen === 'home' && (ev.type === 'release' || ev.type === 'down'))
            activationUntil = now + 1000 / 30
        }
        if (this.quit || stopped()) break
        if (minimized) {
          await wait(40)
          continue
        }
        // Only Home and Garage animate the turntable. On return to either,
        // wait for the new controls before restarting it. Presenting the
        // old dialog again can block the update for a whole frame.
        const onDemand =
          !target &&
          (now < activationUntil ||
            drawnScreen !== this.screen ||
            (this.screen !== 'home' && this.screen !== 'garage'))
        // Process input between capped scene submissions. A newly painted
        // dialog can be composited over the retained terrace immediately.
        if (!onDemand && !snapshot && now < nextDraw) {
          await wait(Math.min(4, nextDraw - now))
          continue
        }
        const ui = panel.frame()
        if (
          onDemand &&
          !snapshot &&
          lastSurface === ui.serial &&
          now - last < 1000 &&
          (!gpu.cursorDirty() || now - last < 1000 / 120)
        ) {
          await wait(3)
          continue
        }
        const count = !target || now - start > 330
        const shot = snapshot || (count && rendered === target - 1 ? capture : '')
        const result = terrace.draw(
          info.width,
          info.height,
          Math.min(0.1, (now - last) * 0.001),
          this.screen === 'garage',
          ui,
          !!shot,
          onDemand,
        )
        last = now
        if (result.drawn) {
          drawnScreen = this.screen
          lastSurface = ui.serial
          info.width = result.width
          info.height = result.height
          info.displayScale = result.displayScale
          panel.resize(info)
          if (shot) {
            await saveScreen(shot, info.width, info.height)
            snapshot = ''
          }
          if (count) {
            if (!rendered)
              console.log(
                'LOBBY ' +
                  JSON.stringify({
                    server: this.endpoint.url,
                    width: info.width,
                    height: info.height,
                    displayScale: info.displayScale,
                    panelPixelRatio: panel.pixelRatio,
                  }),
              )
            if (++rendered === target) break
          }
        }
        const cap = Math.min(120, this.profile.prefs.frameCap || 120)
        nextDraw = onDemand ? 0 : pacer.deadline(now, 0, info.hz ?? 0, 'native', cap)
        await yieldIO()
      }
      if (joined) await this.loading(joined.room.arena.map.name, terrace)
      return joined
    } finally {
      if (!joined) joining?.abort()
      terrace.dispose()
    }
  }
  async close() {
    await this.updates.close()
    await Promise.all([this.profile.flush(), this.panel.close()])
  }
}
