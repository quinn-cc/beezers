import { desktopStage, failure } from './failure.js'
import { loadLocal } from './platform.js'
import { SavedSession } from './account-session.js'
import { parseArgs } from 'node:util'
import { setImmediate as nextFrame, setTimeout as sleep } from 'node:timers/promises'
import { DisplayPacer, submissionMs } from './cadence.js'
import { Desktop } from './desktop.js'
import { MatchView } from './match-view.js'
import { gpu, open, type Stats } from './gpu.js'
import { endpoint, connect, requestFor, type Room, type Endpoint } from './network.js'
import { Scene, saveScreen } from './scene.js'
import { Audio } from './audio.js'
import { Controls, quitsGame } from './controls.js'
import { Hud } from './hud.js'
import { Profile, profileSnapshot, launchFullscreen } from './preferences.js'
import { FrameBudget } from '../../src/client/render/gpu/profile.js'
import { frameCaps, qualities } from '../../src/client/profile.js'
import { tr } from '../../src/client/i18n.js'
import { botLevels, modeInfo } from '../../src/shared/types.js'
import { clamp } from '../../src/shared/geometry.js'
import { gameTitle } from '../../src/shared/version.mjs'

const str = { type: 'string' } as const,
  yes = { type: 'boolean' } as const
const { values: o } = parseArgs({
  options: {
    server: str,
    name: str,
    map: str,
    mode: str,
    team: str,
    model: str,
    join: str,
    watch: str,
    create: yes,
    quick: yes,
    practice: str,
    bots: str,
    difficulty: str,
    quality: str,
    tracing: str,
    width: str,
    height: str,
    shadow: str,
    msaa: str,
    gpu: str,
    fullscreen: yes,
    windowed: yes,
    'frame-cap': str,
    validate: yes,
    'no-vsync': yes,
    'no-update-check': yes,
    offscreen: yes,
    hidden: yes,
    frames: str,
    capture: str,
    benchmark: yes,
    info: yes,
    help: yes,
    muted: yes,
  },
})
const usage = `${gameTitle} · Vulkan · ${process.platform} ${process.arch}
  Run without options to open the main menu and garage.
  --no-update-check            Skip checking for a desktop update this time
  --quick                      Quick Play
  --difficulty LEVEL           rookie, pilot, ace or neural (Quick Play or Create)
  --create [--bots 0]          Create a private room, print the invite code
  --join CODE | --watch CODE   Join or observe the same host as a browser
  --server http://127.0.0.1:4173   Use a running server (auto-start locally if omitted)
  --map ID --mode MODE --team ID --model ID --name CALLSIGN
  --practice FLAG              Test-drive a flag by ID or code
  --fullscreen | --windowed     Override saved display mode this session
  --frame-cap ${frameCaps.join('|')} (0 removes the limit)
  --quality ${qualities.join('|')} --msaa 1|2|4 --shadow 3072
  --width 1600 --height 900 --gpu NVIDIA --tracing auto|on|off --no-vsync --muted
  --benchmark --frames 360 --offscreen --capture shot.png --validate --info
  IJKL / arrows drive, F or E fires, D uses a flag, R identifies, Q drops, Space jumps, U spawns or restarts, H toggles radar flags
  S scores, C console, Shift+R radar, B zoom, F1 fullscreen, Esc menu
  N chat, M team, . direct message, / command, O command browser, F5 screenshot
`
if (o.help) {
  console.log(usage)
  process.exit(0)
}
const positive = (s: string | undefined, fallback: number, min = 1, max = 1000000) => {
  if (s === undefined) return fallback
  if (!Number.isInteger(Number(s)) || Number(s) < min || Number(s) > max)
    throw Error('Expected ' + min + ' to ' + max + ', got ' + s)
  return Number(s)
}
const stats = (v: number[], q: number) =>
  +([...v].sort((a, b) => a - b)[Math.floor(v.length * q)] ?? 0).toFixed(3)
let closing = false
process.on('SIGINT', () => (closing = true))
process.on('SIGTERM', () => (closing = true))
async function run() {
  let e: Endpoint | undefined,
    room: Room | undefined,
    scene: Scene | undefined,
    hud: Hud | undefined,
    desktop: Desktop | undefined
  const target = positive(o.frames, o.benchmark ? 360 : o.capture ? 12 : 0)
  if ((o.offscreen || o.hidden) && !target && !o.info)
    throw Error('Headless rendering requires --frames, --benchmark or --capture')
  const shadow = positive(o.shadow, 3072, 512, 8192)
  let width = positive(o.width, 1600, 320, 8192),
    height = positive(o.height, 900, 200, 8192)
  if (o.tracing && !['auto', 'on', 'off'].includes(o.tracing)) throw Error('Unknown tracing mode')
  const snapshot = profileSnapshot()
  const fullscreen = launchFullscreen(o, snapshot)
  desktopStage('graphics')
  const info = open({
    fitWindow: !o.width && !o.height,
    disableQueries: o.tracing === 'off',
    width,
    height,
    samples: positive(o.msaa, 4, 1, 4),
    shadow,
    validate: !!o.validate,
    fullscreen,
    hidden: !!o.hidden,
    offscreen: !!o.offscreen || !!o.info,
    vsync: !o['no-vsync'],
    gpu: o.gpu ?? '',
  })
  width = info.width
  height = info.height
  try {
    console.log('VULKAN ' + JSON.stringify(info))
    if (o.info) return
    desktopStage('server', info)
    e = await endpoint(o.server)
    // The lobby can switch to a public host while the embedded one stays open.
    const embeddedHost = e.local ? e.url : undefined
    const cat = e.catalog,
      profile = new Profile(cat, snapshot),
      p = profile.prefs
    e.session = new SavedSession(profile.directory, (id) => {
      const { AsyncEntry } = loadLocal('@napi-rs/keyring') as typeof import('@napi-rs/keyring')
      return new AsyncEntry('Beezers · beezers.io', id)
    })
    e.auth = await e.session.restore()
    p.fullscreen = fullscreen
    if (o['frame-cap'] !== undefined) {
      if (!frameCaps.some((cap) => String(cap) === o['frame-cap']))
        throw Error('Choose a frame cap from ' + frameCaps.join(', '))
      p.frameCap = +o['frame-cap']
    }
    for (const [arg, field, definitions] of [
      ['team', 'team', cat.teams],
      ['model', 'model', cat.models],
      ['map', 'map', cat.maps],
      ['mode', 'mode', modeInfo],
      ['difficulty', 'difficulty', botLevels],
    ] as const) {
      const requested = o[arg]
      if (!requested) continue
      if (!Object.hasOwn(definitions, requested))
        throw Error('Choose ' + arg + ' from ' + Object.keys(definitions).join(', '))
      Object.assign(p, { [field]: requested })
    }
    if (o.quality) {
      if (!qualities.some((quality) => quality === o.quality)) throw Error('Unknown quality')
      p.quality = o.quality as typeof p.quality
    }
    if (o.tracing) p.tracing = o.tracing as typeof p.tracing
    if (p.tracing === 'on' && !info.rayQuery)
      console.log('Ray queries unavailable. Using environment reflections.')
    p.name = o.name?.trim() || p.name
    if (o.muted) p.muted = true
    if (o.msaa === '1') p.antialias = 'off'
    const action = o.join
      ? 'join'
      : o.watch
        ? 'watch'
        : o.create || o.benchmark
          ? 'create'
          : o.practice
            ? 'practice'
            : 'quick'
    const flag = Object.values(cat.flags).find(
      (f) => f.code.toLowerCase() === o.practice?.toLowerCase() || f.id === o.practice,
    )?.id
    if (o.practice && !flag) throw Error('Unknown flag')
    const request = requestFor(
      cat,
      p,
      action,
      o.join ?? o.watch ?? '',
      flag ?? '',
      positive(o.bots, cat.defaults.fill, 0, cat.defaults.capacity),
    )
    const auto = o.join || o.watch || o.create || o.quick || o.benchmark || o.practice || o.offscreen
    desktopStage('interface')
    desktop = new Desktop(e, profile, info)
    await desktop.open(!!o.offscreen && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)
    let practice = flag ?? ''
    if (auto) {
      desktopStage('join')
      room = await connect(e, request)
      if (!target) await desktop.loading(room.arena.map.name)
    } else if (!o['no-update-check'] && !o.hidden && !target) void desktop.updates.check()
    while (!closing && !desktop.quit) {
      if (!room) {
        desktopStage('lobby')
        const chosen = await desktop.lobby(() => closing, target, o.capture)
        if (!chosen) break
        room = chosen.room
        practice = chosen.practice
        width = info.width
        height = info.height
      }
      desktopStage('match')
      gpu.input(false)
      console.log(
        'ROOM ' +
          JSON.stringify({
            server: e.url,
            code: room.hello.code,
            id: room.hello.id,
            map: room.arena.map.id,
            localHost: e.url === embeddedHost,
          }),
      )
      const audio = new Audio(p, room)
      const loaded = audio.open(desktop.output.connected)
      scene = new Scene(room.arena, info, p, shadow)
      await scene.ready()
      const controls = new Controls(p, gpu.relative)
      // Non-interactive captures and benchmarks have no driver at the keyboard.
      if (target && !practice && !room.hello.watch) controls.tap('restart')
      hud = new Hud(room, scene, controls, profile, info, practice)
      const port = hud.console
      const ui = new MatchView(desktop, hud)
      const sendLights = room.send.bind(room)
      if (e.alternate) hud.log(tr('Local match server {url} · Port 4173 is busy.', { url: e.url }), '#ffdc97')
      if (!loaded && !o.muted)
        hud.log(tr('Sound unavailable. Check the game files and system output.'), '#ffc381')
      let last = performance.now(),
        rendered = 0,
        minimized = false
      const pacer = new DisplayPacer()
      const budget = new FrameBudget()
      let monitorAt = 0
      const pace = !o.offscreen && !o.benchmark && !o['no-vsync']
      const timing: number[] = [],
        frames: Stats[] = []
      let previousPresent = 0
      let lastSample = last
      let drawn = false,
        checkpoint = last
      const input = () => {
        ui.poll()
        for (const ev of gpu.poll()) {
          if (quitsGame(ev)) {
            closing = true
            break
          }
          if (ev.type === 'minimize') {
            minimized = true
            audio.suspend(true)
          }
          if (ev.type === 'focus' || ev.type === 'resize') audio.suspend(false)
          if (ev.type === 'resize' || ev.type === 'focus') {
            minimized = false
            monitorAt = 0
            pacer.reset()
          }
          if (ui.event(ev)) continue
          const key = controls.event(ev, width, height)
          if (!key) continue
          ui.action(key)
        }
      }
      while (!closing && !room.ended) {
        const time = performance.now()
        input()
        if (desktop.quit || closing || ui.leave) break
        if (time >= monitorAt) {
          info.hz = gpu.info().hz
          monitorAt = time + 1500
          port.engine.pacing.hz = info.hz ?? 0
        }
        const elapsed = time - last
        const sampled = pacer.sample(time)
        const dt = clamp((sampled - lastSample) * 0.001, 0.00001, 0.1)
        last = time
        lastSample = sampled
        const { f, viewer } = room.sample(
          sampled,
          dt,
          (t, down, grounded) => controls.sample(t, down, width, height, grounded, port.zoom),
          controls.firePending,
          controls.usePending,
        )
        if (!viewer || minimized) {
          await sleep(30)
          continue
        }
        audio.update(f, viewer)
        for (const pack of room.notices.splice(0)) {
          const cue = port.receive(pack)
          if (cue) audio.play(cue, 0.8)
        }
        for (const event of room.events.splice(0)) {
          const cue = port.present(event, f, viewer, time)
          if (cue) audio.event(cue)
        }
        const warning = port.warning(f, viewer, time)
        if (warning !== undefined) audio.play('lock', 0.94, warning)
        scene.field.headlights.configure(port.watching ? undefined : p.headlights, sendLights)
        const batch = scene.advance(f, viewer, dt, height)
        const click = scene.field.headlights.takeClick()
        if (click !== undefined) audio.play('land', 0.74, 0, -1, click ? 1.95 : 1.55)
        ui.update(time, f, viewer)
        const waitForUi = o.capture && target && rendered === target - 1 && !ui.settled(time)
        const shot = ui.snapshot || (!waitForUi && rendered === target - 1 ? o.capture : '')
        const overlay = hud.draw(sampled, f, viewer, width, height)
        // Drain completed panel paints that arrived during simulation and
        // scene setup before committing the overlay for this frame.
        if (desktop.panel.ready) await nextFrame()
        let panel = desktop.panel.frame()
        while (!target && ui.waitingForPanel(previousPresent)) {
          await sleep(1)
          panel = desktop.panel.frame()
        }
        const prepared = performance.now() - time
        const result = scene.draw(batch, overlay, !!shot, panel, desktop.panel.showingField && !p.showConsole)
        previousPresent = result.present
        if (o.benchmark && time - checkpoint >= 1000) {
          checkpoint = time
          console.log(
            'SAMPLE ' +
              JSON.stringify({
                rendered,
                prepared: +prepared.toFixed(3),
                interval: +elapsed.toFixed(3),
                instances: batch.instances.length / 24,
                stream: batch.dynamic.byteLength,
                volumes: scene.volumeCount,
                march: scene.marchSteps,
                alive: !!viewer.hp,
                calls: result.calls,
                ...Object.fromEntries(
                  (
                    ['fence', 'acquire', 'submit', 'present', 'total', 'scene', 'shadow', 'post'] as const
                  ).map((key) => [key, +result[key].toFixed(3)]),
                ),
              }),
          )
        }
        if (result.drawn) {
          if (!drawn) {
            console.log(
              'READY ' +
                JSON.stringify({ code: room.hello.code, pilots: f.pilots.length, draws: result.calls }),
            )
            drawn = true
          }
          width = info.width = result.width
          height = info.height = result.height
          info.displayScale = result.displayScale
          desktop.panel.resize(info)
          if (shot) {
            await saveScreen(shot, width, height)
            ui.snapshot = ''
            port.note(tr('Screenshot saved'))
          }
          const submit = submissionMs(performance.now() - time, result)
          // Initial pipeline compilation is loading time, not network delay.
          if (rendered >= 2) {
            room.pingNow()
            port.measure(time, submit, result)
          }
          if (waitForUi) {
            await sleep(10)
            continue
          }
          const workMs = Math.max(submit, result.total)
          if (!target) budget.sample(elapsed, scene.adapter, p, workMs)
          rendered++
          if (rendered > Math.min(60, target ? target * 0.25 : 60)) {
            if (frames.length >= 2048 && !target) {
              frames.splice(0, 1024)
              timing.splice(0, 1024)
            }
            timing.push(elapsed)
            frames.push(result)
          }
          if (target && rendered >= target) break
          if (pace) {
            const deadline = pacer.deadline(time, workMs, info.hz ?? 0, p.pacing, p.frameCap)
            port.engine.pacing.divisor = pacer.divisor
            port.engine.pacing.budget = pacer.budget
            // SDL events and the offscreen browser run on separate clocks.
            // Hand input to the UI while the capped renderer waits, giving
            // it a chance to paint in time for the next game frame.
            let left = deadline - performance.now()
            while (left > 5) {
              await sleep(4)
              input()
              if (closing || ui.leave || desktop.quit) break
              left = deadline - performance.now()
            }
            if (desktop.quit || closing || ui.leave) break
            if (left > 1.65) await sleep(Math.floor(left - 0.6))
            await nextFrame()
            const tail = deadline - performance.now()
            if (tail > 0.06) gpu.waitRemaining(tail - 0.052)
          } else await nextFrame()
        } else await sleep(25)
      }
      if (room.ended && target && !closing) throw Error(room.ended)
      const report = gpu.info()
      console.log(
        'RESULT ' +
          JSON.stringify({
            rendered,
            ...report,
            audio: audio.status(),
            frameMs: { median: stats(timing, 0.5), p95: stats(timing, 0.95), p99: stats(timing, 0.99) },
            interfaceBytes: frames.reduce(
              (sum, f) => ({
                source: sum.source + f.overlaySource,
                uploaded: sum.uploaded + f.overlayUpload,
              }),
              { source: 0, uploaded: 0 },
            ),
            cpuWaitMs: Object.fromEntries(
              (['fence', 'acquire', 'submit', 'present'] as const).map((k) => {
                const samples = frames.map((f) => f[k])
                return [k, { median: stats(samples, 0.5), p95: stats(samples, 0.95) }]
              }),
            ),
            gpuMs: Object.fromEntries(
              (['total', 'shadow', 'scene', 'post'] as const).map((k) => [
                k,
                stats(
                  frames.map((f) => f[k]),
                  0.5,
                ),
              ]),
            ),
          }),
      )
      if (report.errors) throw Error('Vulkan validation failed')
      if (closing || desktop.quit || target) break
      const reason = ui.leave ? undefined : room.ended || undefined
      room.leave()
      audio.close()
      hud.dispose()
      hud = undefined
      scene.dispose()
      scene = undefined
      desktop.screen = 'home'
      desktop.panel.send({ type: 'lobby', error: reason })
      room = undefined
    }
    desktopStage('shutdown')
  } finally {
    room?.leave()
    hud?.dispose()
    scene?.dispose()
    await desktop?.close()
    gpu.close()
    await e?.close()
  }
  await desktop?.updates.relaunch()
}
run().catch((err) => {
  failure(err)
  process.exitCode = 1
})
