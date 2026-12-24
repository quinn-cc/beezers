import { gateView } from './graphics/gate-view.js'
import { flagPortalView } from './graphics/flag-portal.js'
import { flagPrintView, printPack } from './graphics/flag-print.js'
import { modScene, modScenes, poseMod } from './graphics/mods.js'
import { applyMods } from '../src/shared/mods.js'
import { botTank } from '../src/shared/garage.js'
import { lineupFor } from '../src/shared/layout.js'
import { build } from 'esbuild'
import { cp, mkdir, writeFile } from 'node:fs/promises'
import { createHost } from '../src/server/host.js'
import { loadCatalog } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { launchBrowser } from './chromium.js'
import type { Sample } from './graphics/view.js'
import {
  wetViews,
  nightViews,
  abbeyViews,
  crossingViews,
  apocalypseViews,
  terrainView,
} from './graphics/terrain.js'
import { initialMotion } from '../src/shared/motion.js'
import { pos } from '../src/shared/types.js'
import type { Prefs } from '../src/client/profile.js'

const { catalog } = loadCatalog()
// GPU=1 npm run test:graphics -- --mod-previews
const previews = process.argv.includes('--mod-previews')
const root = 'artifacts/.graphics/web'
const out = 'artifacts/visuals/' + (process.env.LABEL ?? 'latest')
await mkdir(out, { recursive: true })
await mkdir(root, { recursive: true })
await cp('public', root, { recursive: true })
await build({
  entryPoints: ['scripts/graphics/view.ts'],
  format: 'esm',
  bundle: true,
  outfile: root + '/render.js',
})
await writeFile(
  root + '/index.html',
  '<!doctype html><html><head><link rel="icon" href="data:,"></head><body><script type="module" src="/render.js"></script></body></html>',
)
const server = await createHost({ root })
const port = await server.listen(0)
const browser = await launchBrowser()
const width = Number(process.env.WIDTH ?? 1440)
const page = await browser.newPage({
  viewport: { width, height: Number(process.env.HEIGHT ?? Math.round((width * 9) / 16)) },
})
const errors: string[] = []
const clip = Number(process.env.CLIP_EVERY ?? 0)
let directory = ''
if (clip) {
  if (!Number.isInteger(clip) || clip <= 0 || 60 % clip) throw new Error('CLIP_EVERY must divide 60')
  await page.exposeFunction('storeFrame', async (index: number, jpeg: string) => {
    await writeFile(directory + '/' + String(index).padStart(4, '0') + '.jpg', Buffer.from(jpeg, 'base64'))
  })
}
page.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e)
})
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().includes('favicon')) errors.push(m.text())
  if (m.type() === 'error' || m.type() === 'warning') console.log(m.type(), m.text().slice(0, 1800))
})
const scenes = previews
  ? modScenes
  : (process.env.SCENES?.split(',') ?? [
      'garage',
      'brass',
      'road',
      'ridge',
      'gate',
      'frost',
      'petal',
      'dune',
      'fire',
      'smoke',
    ])
const reports = []
try {
  await page.goto('http://127.0.0.1:' + port)
  if (!previews && !process.env.SKIP_PARTS) {
    const parts = await page.evaluate((pack) => window.checkParts(pack), catalog)
    await writeFile(out + '/parts.json', JSON.stringify(parts, null, 2))
    console.log(
      'Checked intact poses, separated assemblies, paint, smoke, lifetimes and disposal for',
      parts.length,
      'models and detail levels.',
    )
  }
  if (process.env.GPU === '1')
    console.log('GPU intersection distances', await page.evaluate(() => window.verifyTracing()))
  for (const scene of scenes) {
    const mod = modScene(scene)
    const pack = mod?.pack ?? (scene === 'flagPrint' ? printPack(catalog).pack : undefined)
    const active = pack ? applyMods(catalog, [pack]) : catalog
    const tidal = wetViews.some((s) => s === scene)
    const dark = nightViews.some((s) => s === scene)
    const abbey = abbeyViews.some((s) => s === scene)
    const crossing = crossingViews.some((s) => s === scene)
    const citadel = apocalypseViews.some((s) => s === scene)
    const standard = citadel
      ? 'apocalypse'
      : abbey
        ? 'ashfall'
        : crossing
          ? 'highcross'
          : dark
            ? 'midnight'
            : tidal
              ? 'estuary'
              : scene.startsWith('scar')
                ? 'scarwall'
                : scene === 'frost' || scene === 'snowflags' || scene === 'ice' || scene === 'snowtracks'
                  ? 'frostfall'
                  : scene === 'petal' || scene === 'patio'
                    ? 'petal'
                    : scene === 'dune' ||
                        scene === 'sandtracks' ||
                        scene.startsWith('rays') ||
                        scene.startsWith('arch')
                      ? 'red-rock'
                      : 'windward'
    const map =
      mod?.map ?? (scene === 'waveNight' ? 'midnight' : scene === 'waveEclipse' ? 'apocalypse' : standard)
    const g = new Match(
      active,
      {
        ...active.defaults,
        map,
        mode: mod?.mode ?? active.defaults.mode,
        teams: lineupFor(active, active.maps[map]),
        fill: 0,
        capacity: 24,
      },
      253,
    )
    const me = g.add('me', 'Test', 'kites', 'comet')
    const rival = scene.startsWith('plate-' + botTank.id)
      ? g.addBot('rival', 'Rival', g.rules.teams[1])
      : g.add('rival', 'Rival', g.rules.teams[1], 'osprey')
    const pal = g.add('friend', 'Friend', 'kites', 'badger')
    const far = g.add('other', 'Rook', 'finches', 'bubble')
    const [, base] = g.map.bases[0]
    Object.assign(me, initialMotion(pos(0, base), 0))
    Object.assign(rival, initialMotion(pos(-3, base - 28), 2.32))
    Object.assign(pal, initialMotion(pos(6.8, base - 16), -0.46))
    Object.assign(far, initialMotion(pos(9.8, base - 46), 0.67))
    for (const p of g.frame.pilots) p.protected = 0
    let eventAge: number | undefined
    if (mod) eventAge = poseMod(scene, g)
    else if (tidal || dark || abbey || crossing || citadel) terrainView(scene, g.frame)
    else if (scene.startsWith('plate-') || scene === 'teamcolors') {
      g.frame.pilots = scene === 'teamcolors' ? [me] : [me, rival]
      g.frame.stage = 'play'
      g.frame.pickups = []
      Object.assign(me, initialMotion(pos(0, base, 0.34), 0), { pitch: -0.074 })
      if (scene === 'teamcolors') {
        for (const [i, item] of g.frame.teamFlags.entries())
          Object.assign(item, { x: (i - 1.5) * 1.85 - 0.54, y: 0, z: base - 6.73 })
      } else {
        const [, model, view] = scene.split('-')
        rival.model = model
        rival.team = 'rays'
        const air = view === 'air'
        const compact = view === 'tiny' || view === 'thief'
        const angle =
          view === 'showcase' ? 2.31 : view === 'front' ? Math.PI - 0.27 : view === 'left' ? -1.89 : 2.08
        const distance =
          view === 'showcase' ? 9.4 : compact ? 4.85 : view === 'front' ? 5.91 : air ? 7.8 : 6.78
        Object.assign(rival, initialMotion(pos(0, base - distance, air ? 2.42 : 0), angle), {
          grounded: !air,
          vy: air ? 14 : 0,
        })
        if (air) me.pitch = 0.162
        if (compact) {
          me.y = 0
          me.pitch = -0.165
        }
        if (view === 'ground' || air) rival.flag = 'wings'
        else if (view && view !== 'front' && view !== 'left') rival.flag = view
        if (view === 'burrow') rival.buried = g.catalog.flags[view].motion.bury!
      }
    } else if (scene === 'flagPortal') {
      flagPortalView(g.frame, g.map)
    } else if (scene === 'flagPrint') {
      flagPrintView(g.frame, g.map)
    } else if (scene === 'snowflags' || scene === 'white') {
      g.frame.pilots = [me]
      g.frame.pickups = g.frame.pickups.slice(0, 4)
      for (const [i, item] of g.frame.pickups.entries()) {
        const d = [7.6, 16, 31, 63][i]
        Object.assign(item, { x: d * (i - 1.6) * 0.254, y: 0, z: base - d, cooldown: 0 })
      }
    } else if (scene === 'rubber' || scene === 'carriage' || scene.endsWith('tracks')) {
      g.frame.pilots = [me, rival]
      g.frame.pickups = []
      const x = scene === 'pavedtracks' ? 0 : -15.6
      Object.assign(rival, initialMotion(pos(x, base - 20), 0))
      if (scene === 'rubber')
        Object.assign(me, initialMotion(pos(x + 1.95, base - 15.53, -0.933), -0.414), { pitch: -0.023 })
      else if (scene === 'carriage')
        Object.assign(me, initialMotion(pos(x + 4.79, base - 15.4, -0.412), -0.82), { pitch: -0.066 })
      else Object.assign(me, initialMotion(pos(x + 2.41, base - 5, 0.21), -0.22), { pitch: -0.244 })
    } else if (scene === 'lane') {
      Object.assign(me, { x: -3, z: 167, yaw: -1.32, pitch: 0.18 })
    } else if (scene === 'walk') {
      Object.assign(me, { x: -21.5, z: 166, yaw: -1.44, pitch: 0.13 })
    } else if (scene === 'candle' || scene === 'doorway') {
      g.frame.pilots = [me, rival]
      Object.assign(me, initialMotion(pos(-28.84, 161.43, 0.64), -1.75), { pitch: 0.018 })
      Object.assign(rival, initialMotion(pos(-29.6, 157.8), 0))
      if (scene === 'doorway')
        Object.assign(me, initialMotion(pos(-23, 165, 1.21), -1.034), { pitch: -0.109 })
    } else if (scene === 'shop') {
      Object.assign(me, { x: -23.5, z: 160, yaw: -1.48, pitch: 0.065 })
    } else if (scene === 'pane' || scene === 'mirrors' || scene === 'paneWalk' || scene === 'vault') {
      g.frame.pilots = [me, rival, pal]
      g.frame.pickups = []
      const x = scene === 'paneWalk' ? 172.72 : 171
      Object.assign(
        me,
        initialMotion(pos(x, 125.4, scene === 'vault' ? 2.6 : 1.41), scene === 'paneWalk' ? -0.235 : 0),
        { pitch: 0.126 },
      )
      Object.assign(rival, initialMotion(pos(171, 131), Math.PI / 2 + 0.15))
      Object.assign(pal, initialMotion(pos(162, 136), -1.03))
      if (scene === 'mirrors') Object.assign(me, initialMotion(pos(170, 137, 2.9), 0.048), { pitch: -0.04 })
    } else if (scene === 'fabric') {
      Object.assign(me, { x: -22.5, z: 163, yaw: -1.23, y: 7.64, pitch: 0.17 })
    } else if (scene === 'arcade') {
      Object.assign(me, { x: 125, z: 143, yaw: -0.266, pitch: 0.094 })
    } else if (scene === 'farLamps' || scene === 'lampRow') {
      g.frame.pilots = [me]
      g.frame.pickups = []
      Object.assign(
        me,
        scene === 'farLamps'
          ? { x: 48, z: 159, y: 4, yaw: -Math.PI / 2, pitch: -0.007 }
          : { x: -19, z: 178, y: 2.1, yaw: -0.72, pitch: 0.064 },
      )
    } else if (scene === 'facade' || scene === 'tower') {
      Object.assign(
        me,
        scene === 'facade'
          ? { x: -12, z: 159, yaw: -Math.PI / 2, pitch: 0.28 }
          : { x: -12, z: 150, yaw: -0.97, pitch: 0.25 },
      )
    } else if (scene.startsWith('tracer')) {
      g.frame.stage = 'play'
      g.frame.pickups = []
      g.rules.ricochet = false
      g.drainEvents()
      const cockpit = scene.startsWith('tracerSight')
      g.frame.pilots = cockpit ? [me] : [me, rival]
      Object.assign(me, initialMotion(pos(0, base, cockpit ? 0 : 1.55), 0), { pitch: cockpit ? 0 : -0.106 })
      Object.assign(rival, initialMotion(pos(-6.6, base - 16), 1.385))
      const shooter = cockpit ? me : rival
      g.flags.equip(shooter, g.catalog.flags['machine-gun'])
      g.combat.fire(shooter)
      if (!g.frame.events.some((e) => e.kind === 'beam')) throw Error('Missing tracer')
    } else if (scene === 'beams' || scene === 'hollow' || scene === 'solid') {
      g.frame.pickups = []
      g.rules.ricochet = false
      g.drainEvents()
      if (scene === 'beams') {
        g.frame.pilots = [me, rival, pal]
        Object.assign(me, { y: 2.17, pitch: -0.164 })
        Object.assign(rival, initialMotion(pos(-9.4, 158), Math.PI * 0.5 + 0.082))
        Object.assign(pal, initialMotion(pos(5.54, 165), -Math.PI * 0.5 - 0.193))
        rival.flag = 'laser'
        pal.flag = 'thief'
        g.combat.fire(rival)
        g.combat.fire(pal)
      } else {
        g.frame.pilots = [me]
        me.flag = scene === 'hollow' ? 'thief' : 'laser'
        g.combat.fire(me)
      }
    } else if (scene === 'shield' || scene === 'shield-cockpit') {
      g.frame.stage = 'play'
      g.frame.pilots = [me, rival]
      g.frame.pickups = []
      Object.assign(me, initialMotion(pos(0, base), 0))
      Object.assign(rival, initialMotion(pos(-0.6, base - 12), 2.19))
      g.drainEvents()
      const p = scene === 'shield' ? rival : me
      g.frame.events.push({
        kind: 'block',
        who: p.id,
        x: p.x,
        y: p.y,
        z: p.z,
        direction: { x: 0.6, y: 0, z: p === me ? -0.8 : 0.8 },
      })
      eventAge = 0.136
    } else if (['negative', 'positive', 'ghost', 'ordinary'].includes(scene)) {
      g.frame.stage = 'play'
      g.frame.pilots = [me, rival]
      g.frame.pickups = []
      Object.assign(me, initialMotion(pos(0, base), 0))
      Object.assign(rival, initialMotion(pos(-1.9, base - 13), 2.19))
      me.flag = 'phantom-zone'
      me.zoned = scene === 'negative'
      if (scene === 'ghost' || scene === 'ordinary') {
        rival.flag = 'phantom-zone'
        rival.zoned = scene === 'ghost'
        g.combat.fire(rival)
        const q = g.frame.shots.at(-1)!
        Object.assign(q, { x: 1.29, z: base - 6.1, y: 1.64, life: q.maxLife - 0.07 })
        g.drainEvents()
      }
    } else if (['phase', 'phaseEntry', 'phaseExit', 'crossing', 'airtrail', 'profiles'].includes(scene)) {
      if (scene === 'profiles') {
        g.frame.pilots = [me, rival, pal, far]
        Object.assign(me, initialMotion(pos(0, 159), 0))
        Object.assign(rival, initialMotion(pos(-6.3, 138), 1.86), { flag: 'tiny' })
        Object.assign(pal, initialMotion(pos(0.6, 138), Math.PI), { flag: 'narrow' })
        Object.assign(far, initialMotion(pos(6.8, 138), 2.16), { flag: 'narrow' })
      } else {
        g.frame.pilots = [me]
        g.frame.pickups = []
        const wall = g.map.blocks[0]
        const [x, z] = wall.at
        const side = x - wall.size[0] / 2
        const forward = scene === 'phaseExit' || scene === 'crossing'
        const point = forward ? side - 12 : scene === 'phaseEntry' ? side + 0.63 : x - 4
        Object.assign(me, initialMotion(pos(point, z), scene === 'crossing' ? Math.PI / 2 : -Math.PI / 2))
        me.flag = 'overthruster'
        if (scene === 'crossing' || scene === 'airtrail') {
          if (scene === 'airtrail') Object.assign(me, initialMotion(pos(0, 170), 0.04))
          me.flag = scene === 'crossing' ? 'super-bullet' : 'guided-missile'
          g.combat.fire(me)
          const q = g.frame.shots.at(-1)!
          if (scene === 'crossing')
            Object.assign(q, { x: side - 2, y: 1.57, z, yaw: Math.PI / 2, life: q.maxLife - 0.2 })
          else {
            Object.assign(q, { x: -2.3, y: 2.6, z: 157, yaw: -1.15, pitch: 0.07, life: q.maxLife - 0.4 })
            me.pitch = 0.071
          }
          me.flag = ''
        }
      }
    } else if (['superSide', 'superSky', 'superSight', 'superWall', 'superOccluded'].includes(scene)) {
      g.frame.pilots = [me]
      g.frame.pickups = []
      g.frame.stage = 'play'
      g.flags.equip(me, g.catalog.flags['super-bullet'])
      g.combat.fire(me)
      const q = g.frame.shots.at(-1)!
      Object.assign(q, {
        x: -2.25,
        y: 1.97,
        z: base - 11.8,
        yaw: -1.32,
        pitch: 0.026,
        life: q.maxLife - 0.28,
      })
      if (scene === 'superSky') {
        me.pitch = 0.33
        q.y = 5.68
      } else if (scene === 'superSight') {
        Object.assign(q, { x: 0, y: 1.57, z: base - 11, yaw: 0, pitch: 0 })
      } else if (scene === 'superWall' || scene === 'superOccluded') {
        const wall = g.map.blocks[0]
        const side = wall.at[0] - wall.size[0] / 2
        Object.assign(me, initialMotion(pos(side - 16, wall.at[1]), Math.PI / 2))
        Object.assign(q, {
          x: scene === 'superWall' ? side - 5 : side + 1.4,
          y: 2.16,
          z: wall.at[1] - 1.9,
          yaw: Math.PI,
          pitch: 0,
        })
      }
      me.flag = ''
    } else if (scene === 'superpaint') {
      g.frame.pilots = [me]
      g.frame.pickups = []
      g.frame.stage = 'play'
      for (const [i, id] of g.rules.teams.entries()) {
        me.cooldown = 0
        me.slots.fill(0)
        g.flags.equip(me, g.catalog.flags['super-bullet'])
        g.combat.fire(me)
        const shot = g.frame.shots.at(-1)!
        Object.assign(shot, {
          team: id,
          x: (i - 1.5) * 3.4,
          y: 2.27,
          z: base - 12.9,
          yaw: -0.74,
          life: shot.maxLife - 0.2,
        })
      }
      me.flag = ''
    } else if (scene === 'shots' || scene === 'headon' || scene === 'firing') {
      g.frame.pilots = [me]
      for (const [i, flag] of ['', 'guided-missile', 'super-bullet'].entries()) {
        me.cooldown = 0
        me.slots.fill(0)
        me.flag = flag
        g.combat.fire(me)
        const shot = g.frame.shots.at(-1)!
        Object.assign(shot, {
          x: scene === 'firing' ? 0 : [-7.3, -1.63, 3.74][i],
          y: 2.53,
          z: base - (scene === 'firing' ? 7 : 17),
          yaw: scene === 'headon' ? Math.PI + Math.atan2((i - 1) * 7.3, 17) : scene === 'firing' ? 0 : -1.32,
          pitch: 0,
          life: shot.maxLife - 0.29,
        })
        if (scene === 'headon') Object.assign(shot, { x: (i - 1) * 7.3, pitch: -0.051 })
        if (scene === 'firing') {
          shot.y = 1.57
          break
        }
      }
      me.flag = ''
      me.pitch = 0.05
    } else if (scene.startsWith('wave')) {
      if (scene.startsWith('wave-')) me.team = scene.slice(5)
      me.flag = 'shock-wave'
      g.combat.fire(me)
      const shot = g.frame.shots.at(-1)!
      Object.assign(shot, {
        x: scene === 'waveInside' ? 6 : -2,
        y: 1.8,
        z: base - (scene === 'waveInside' ? 4 : scene === 'waveEdge' ? 15 : 35),
        radius: 16,
        life: 0.24,
      })
      me.flag = ''
      if (scene === 'waveSky') Object.assign(shot, { radius: 8.2, y: 9.1, life: 0.299 })
      if (scene === 'waveNight' || scene === 'waveEclipse') {
        Object.assign(me, { x: 0, y: 61, z: 50 })
        Object.assign(shot, { x: 0, y: 69, z: 15, radius: 11 })
      }
      if (scene === 'waveWall') {
        Object.assign(shot, { x: -36, y: 4, z: 159, radius: 3, life: 0.337 })
        Object.assign(me, { x: -12, z: 159, yaw: -Math.PI / 2 })
      }
      me.pitch = scene === 'waveSky' ? 0.19 : 0.14
    } else if (scene === 'brass') {
      me.z = base - 5
      me.yaw = 0.09
      rival.x = -2.1
      rival.z = base - 14
      pal.x = 5.1
      pal.z = base - 19
      pal.flag = 'high-speed'
    } else if (['reflections', 'patio', 'ice'].includes(scene)) {
      me.pitch = -0.118
      if (scene === 'patio' || scene === 'ice') {
        me.z = base - 13
        rival.z = base - 24
        rival.x = -1.43
        rival.yaw = 1.87
        pal.z = base - 32
        pal.x = 3.7
        pal.yaw = -1.02
      } else {
        rival.x = -1.77
        rival.z = base - 10
        rival.yaw = 1.87
        pal.z = base - 17
        pal.x = 2.88
        pal.yaw = -1.02
      }
    } else if (scene === 'ridge') {
      me.y = 16
      me.pitch = -0.087
      me.yaw = -0.33
    } else if (scene === 'gate') {
      me.z = 78
      me.x = -3
      me.yaw = -0.27
    } else if (scene.startsWith('arch')) {
      const [x, z, yaw, pitch] = [
        [-36, 148, -0.42, 0.16],
        [-51, 146, -0.22, 0.115],
        [-56, 132, -0.39, 0.19],
        [-14, 172, -0.956, 0.175],
        [-35, 162, -0.85, 0.13],
        [-6, 151, -0.15, 0.163],
        [-4, 146, -1.07, 0.138],
        [12, 125, -0.19, 0.153],
        [23, 140, -0.08, 0.15],
        [-17, 118, -1.075, 0.23],
        [51, 159, -0.795, 0.28],
        [-69, 170, -0.47, 0.257],
      ][Number(scene.slice(4)) || 0]
      Object.assign(me, { x, z, yaw, pitch })
      rival.z = 100
      rival.x = -51
      rival.yaw = 2.08
      pal.x = -33
      pal.z = 125
      pal.yaw = -0.18
    } else if (scene.startsWith('rays')) {
      me.z = Number(scene.slice(4)) || 155
      me.x = -2
      me.yaw = -0.47
      me.pitch = 0.145
      rival.z = 124
      rival.x = -11
      rival.yaw = 2.08
      pal.x = -24
      pal.z = 132
      pal.yaw = -0.18
    } else if (scene === 'sun') {
      me.z = 116
      me.yaw = -0.57
      me.pitch = 0.195
    } else if (scene === 'formation') {
      g.frame.pickups = []
      for (const [i, p] of [rival, pal, far].entries()) {
        Object.assign(
          p,
          initialMotion(pos((i - 1) * 8.8, base - 35 + (i === 1 ? 3 : -1)), [2.4, 3.42, -2.11][i]),
        )
      }
    } else if (scene.startsWith('stress')) {
      const town = ['stressPlaza', 'stressCrowd', 'stressBlank', 'stressPile'].includes(scene)
      const busy = ['stressCrowd', 'stressPile'].includes(scene)
      if (!town) {
        g.frame.pickups = []
        g.frame.pilots = [me, rival]
      } else Object.assign(me, initialMotion(pos(-23, 165, 1.21), -1.034), { pitch: -0.05 })
      const meters = Number(
        process.env.BURST_METERS ??
          (town || scene === 'stressNear'
            ? 9
            : scene === 'stressFar'
              ? 110
              : scene === 'stressSelf'
                ? 0.04
                : 31),
      )
      rival.z = me.z - meters * Math.cos(me.yaw)
      rival.x = me.x + meters * Math.sin(me.yaw) - (town || scene === 'stressSelf' ? 0 : 1.3)
      if (!town) me.pitch = scene === 'stressNear' ? 0.16 : 0.064
      if (busy) {
        for (let i = 0; i < 20; i++) {
          const driver = g.add(
            'driver' + i,
            'Pilot' + i,
            i % 2 ? 'kites' : 'rays',
            i % 2 ? 'comet' : 'badger',
          )
          const angle = me.yaw + ((i % 5) - 2) * 0.228
          const span = 14 + Math.floor(i / 5) * 8.2
          Object.assign(
            driver,
            initialMotion(pos(me.x + Math.sin(angle) * span, me.z - Math.cos(angle) * span), angle + 1),
            { protected: 0 },
          )
        }
      }
    } else if (scene === 'aperture' || scene === 'portal' || scene === 'doorEdge' || scene === 'doorflight') {
      g.frame.pilots = [me, rival]
      g.frame.stage = 'play'
      g.frame.pickups = []
      Object.assign(me, initialMotion(pos(0, base), 0))
      Object.assign(rival, initialMotion(pos(6, base - 19), 2.53))
      g.flags.equip(me, g.catalog.flags['dimension-door'])
      g.combat.use(me)
      if (!me.door) throw Error('Expected an active aperture')
      if (scene === 'doorEdge') {
        const { from, to, start, expires } = me.door
        const edge = -g.map.size[1] / 2 + 4
        g.frame.tick = start + Math.floor(((edge - from.z) / (to.z - from.z)) * (expires - start))
      } else g.frame.tick += scene === 'aperture' ? 1 : scene === 'portal' ? 6 : 16
    } else if (scene.startsWith('mushroom')) {
      g.frame.pilots = [me, rival, pal]
      g.frame.stage = 'play'
      g.frame.pickups = []
      Object.assign(me, initialMotion(pos(0, base, 3.5), 0), { pitch: 0.14 })
      Object.assign(rival, initialMotion(pos(-1.8, base - 46), 2.5))
      Object.assign(pal, initialMotion(pos(11, base - 30), -0.73))
    } else if (/^(breakup|metal|crush)\d+$/.test(scene)) {
      g.frame.pilots = [me, rival]
      g.frame.pickups = []
      Object.assign(me, initialMotion(pos(0, base, 1.6), 0), { pitch: 0.003 })
      Object.assign(rival, initialMotion(pos(-0.5, base - 20), 1.12))
    } else if (scene.startsWith('distantMelt')) {
      g.frame.pilots = [me, rival]
      g.frame.pickups = []
      Object.assign(me, initialMotion(pos(0, base, 6.5), 0), { pitch: -0.019 })
      Object.assign(rival, initialMotion(pos(0, -base), 1.37))
    } else if (
      ['fire', 'smoke', 'impact'].includes(scene) ||
      scene.startsWith('plume') ||
      /^(incinerate|fracture|melt|intact)/.test(scene)
    ) {
      rival.z = base - (/^(incinerate|fracture|melt|intact)/.test(scene) ? 14 : 31)
      rival.x = -1.8
      pal.x = 6
      pal.z = rival.z + 2
      me.pitch = 0.045
    }
    if (scene === 'cockpitBreak') g.frame.stage = 'play'
    if (scene === 'flagWarp' || scene === 'flagDrop') {
      g.frame.pilots = [me, rival]
      g.frame.stage = 'play'
      Object.assign(me, initialMotion(pos(0, 150, 1.3), 0), { pitch: 0.206 })
      Object.assign(rival, initialMotion(pos(-2, 119), -1.24))
      g.frame.tick = scene === 'flagWarp' ? 45 : 76
      g.frame.pickups = [
        {
          id: 0,
          flag: 'quick-turn',
          x: 0,
          z: 119,
          y: 0,
          cooldown: 2.25,
          flight: {
            path: scene === 'flagWarp' ? 'arrive' : 'drop',
            altitude: 11,
            launch: 2.05,
            landing: 0,
            start: 0,
          },
        },
      ]
    }
    if (scene.startsWith('portal') || scene === 'scarPortal') {
      gateView(g.frame, g.map, scene === 'portalSide' ? 3 : 0, scene === 'portalEmpty')
    } else if (scene.startsWith('scar')) {
      const poses: Record<string, number[]> = {
        scar: [0, 25, 56, 0, 0],
        scarOverview: [189, 215, 400, -0.46, -0.47],
        scarCastle: [89, 71, 152, -0.4, -0.19],
        scarSpire: [44, 45, 227, -2.88, -0.027],
        scarGate: [211, 3, 22, 1.27, 0.083],
        scarRoof: [411, 25, 8, -1.38, 0.21],
        scarPass: [31, 25, 23, -0.18, 0.025],
        scarFlank: [203, 66, 185, 0.88, -0.24],
        scarRamp: [64, 3, 181, -0.35, 0.15],
      }
      const [x, y, z, yaw, pitch] = poses[scene]
      Object.assign(me, initialMotion(pos(x, z, y), yaw), { pitch })
      Object.assign(rival, initialMotion(pos(7, -32, 25), Math.PI))
      Object.assign(pal, initialMotion(pos(-7, 35, 25), -0.82))
      Object.assign(far, initialMotion(pos(32, 8, 25), 0.16))
    }
    if (process.env.BASELINE === '1') {
      if (scene.startsWith('wave')) g.frame.shots = []
      if (scene === 'shots') for (const q of g.frame.shots) q.flag = ''
    }
    const settings: Partial<Prefs> = {
      quality: process.env.QUALITY ?? (mod ? 'ultra' : 'high'),
      ...mod?.settings,
      ...JSON.parse(process.env.PREFS ?? '{}'),
    }
    if (clip) {
      directory = out + '/' + scene
      await mkdir(directory, { recursive: true })
    }
    const input: Sample = {
      pack,
      mode: mod?.mode,
      eventAge,
      webp: previews,
      clip,
      measure: process.env.SHIMMER === '1',
      passes: process.env.PASSES === '1',
      scene,
      frame: g.frame,
      map,
      settings,
      frames: scene === scenes[0] || process.env.PROFILE_ALL === '1' ? Number(process.env.FRAMES ?? 0) : 0,
    }
    const { image, info, trace } = await page.evaluate((data) => window.sample(data), input)
    if (trace) await writeFile(out + '/' + scene + '-gpu.json', JSON.stringify(trace))
    if (errors.length) throw Error('Rendering failed in ' + scene)
    const bytes = Buffer.from(image.split(',')[1], 'base64')
    if (previews) {
      if (!mod || !image.startsWith('data:image/webp;')) throw Error('Missing WebP preview')
      await mkdir('public/art/mods', { recursive: true })
      await writeFile('public/art/mods/' + scene + '.webp', bytes)
    } else await writeFile(out + '/' + scene + '.png', bytes)
    reports.push(info)
    console.log(
      reports.length === 1 || process.env.PROFILE_ALL === '1'
        ? JSON.stringify(info)
        : scene + ' · ' + info.cold + ' ms · ' + info.triangles + ' triangles',
    )
  }
  await writeFile(out + '/measurements.json', JSON.stringify(reports, null, 2))
} finally {
  await browser.close()
  await server.close()
}
