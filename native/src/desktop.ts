import { setTimeout as wait } from 'node:timers/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Screen } from '../../src/client/ui/home.js'
import type { JoinRequest, WaitingRoom } from '../../src/shared/types.js'
import { gpu, type GraphicsInfo } from './gpu.js'
import { DesktopUpdates } from './updates.js'
import { PanelHost } from './panel.js'
import { Recordings } from './library.js'
import { Terrace } from './garage.js'
import { nativeAdapter, saveScreen } from './scene.js'
import { gameAddress } from '../../src/shared/lan.js'
import { readPrefs } from '../../src/client/profile.js'
import { connect, endpoint as openServer, type Room, type Endpoint } from './network.js'
import type { Profile } from './preferences.js'
import type { FromView } from './ipc.js'

export const snapshotFile = () => join(homedir(), 'Beezers-' + Date.now() + '.png')

export class Desktop {
  readonly panel = new PanelHost()
  readonly updates: DesktopUpdates
  readonly bank: Recordings
  screen: Screen = 'home'
  quit = false
  private jobs = Promise.resolve()
  private meterAt = 0
  private active = false
  constructor(
    readonly endpoint: Endpoint,
    readonly profile: Profile,
    readonly info: GraphicsInfo,
    private full: boolean,
  ) {
    this.bank = new Recordings(profile)
    this.updates = new DesktopUpdates(
      join(profile.directory, 'updates'),
      (state) => this.panel.send({ type: 'upgrade', state }),
      () => {
        this.quit = true
      },
    )
  }
  async open(headless: boolean) {
    const clips = this.bank.open()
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
    gpu.fullscreen()
    this.panel.send({ type: 'full', value: (this.full = !this.full) })
  }
  options = () => {
    this.panel.send({ type: 'options', prefs: this.profile.prefs, gpu: nativeAdapter(this.info) })
  }
  poll(match: boolean, showMeter = false) {
    const { panel, bank, profile, endpoint } = this
    const actions: FromView[] = []
    if (!this.active) return actions
    for (const msg of panel.messages.splice(0)) {
      switch (msg.type) {
        case 'ready':
          panel.send({
            type: 'hello',
            prefs: profile.prefs,
            gpu: nativeAdapter(this.info),
            server: endpoint.url,
            alternate: endpoint.alternate,
            catalog: endpoint.catalog,
            audio: bank.status,
            fullscreen: this.full,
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
        case 'preview':
          bank.preview(msg.cue)
          break
        case 'library':
          this.jobs = this.jobs.then(async () => {
            let error: string | undefined
            try {
              await bank.change(msg)
            } catch (err) {
              error = err instanceof Error ? err.message : 'Sound change failed.'
            }
            panel.send({ type: 'audio', id: msg.id, status: bank.status, error })
          })
          break
        case 'options':
          if (match) actions.push(msg)
          else {
            profile.patch(msg.patch)
            bank.volume()
          }
          break
        default:
          actions.push(msg)
      }
    }
    if ((match ? showMeter : this.screen === 'settings') && performance.now() > this.meterAt) {
      this.meterAt = performance.now() + 70
      panel.send({ type: 'audio', status: bank.status })
    }
    return actions
  }
  async lobby(stopped: () => boolean, target: number, capture?: string) {
    if (!this.active)
      throw Error('The lobby needs a display. For headless rendering use --quick or --create.')
    const { panel, info } = this
    let terrace = new Terrace(this.endpoint.catalog, this.profile.prefs)
    this.bank.volume(true)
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
        panel.send({ type: 'lobby', error: e instanceof Error ? e.message : 'Could not reach that server.' })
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
              error: err instanceof Error ? err.message : 'Could not join that match.',
            })
          }
        },
      )
    }
    try {
      await terrace.ready()
      let last = performance.now(),
        rendered = 0,
        lastSurface = -1,
        minimized = false,
        snapshot = ''
      const start = last
      while (!stopped() && !this.quit && !joined) {
        const now = performance.now()
        for (const msg of this.poll(false)) {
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
            if (endpoint.url !== url) delete endpoint.auth
            if (endpoint.catalog.revision !== catalog.revision) {
              const defaults = readPrefs(catalog, { getItem: () => JSON.stringify(profile.prefs) })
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
        for (const ev of gpu.poll()) {
          if (ev.type === 'quit') {
            this.quit = true
            break
          }
          if (ev.type === 'minimize') minimized = true
          if (ev.type === 'resize' || ev.type === 'focus') {
            minimized = false
            lastSurface = -1
          }
          if ('x' in ev && (this.screen === 'garage' || this.screen === 'home')) {
            terrace.place.pointer(
              ev.type === 'press' ? 'start' : ev.type === 'release' ? 'end' : 'move',
              ev.x,
            )
          }
          panel.event(ev, true)
        }
        if (this.quit || stopped()) break
        if (minimized) {
          await wait(40)
          continue
        }
        const ui = panel.frame()
        // Menu controls are the only moving part of these screens.
        // Home and the model viewer retain their animated turntable.
        const onDemand = !target && this.screen !== 'home' && this.screen !== 'garage'
        if (onDemand && !snapshot && lastSurface === ui.serial && now - last < 1000) {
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
          lastSurface = ui.serial
          info.width = result.width
          info.height = result.height
          panel.resize(info.width, info.height)
          if (shot) {
            await saveScreen(shot, info.width, info.height)
            snapshot = ''
          }
          if (count) {
            if (!rendered)
              console.log(
                'LOBBY ' +
                  JSON.stringify({ server: this.endpoint.url, width: info.width, height: info.height }),
              )
            if (++rendered === target) break
          }
        }
        await wait(
          onDemand ? 0 : Math.max(0, 1000 / Math.min(120, info.hz || 60) - (performance.now() - now)),
        )
      }
      return joined
    } finally {
      if (!joined) joining?.abort()
      terrace.dispose()
    }
  }
  async close() {
    await this.updates.close()
    await this.jobs
    await Promise.all([this.profile.flush(), this.panel.close()])
  }
}
