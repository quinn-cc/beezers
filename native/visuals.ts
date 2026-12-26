// Deterministic offscreen captures using the real Vulkan frame graph.
// Run after a native build. No display, live room or player profile required.
import { mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { Scene, saveScreen } from './src/scene.js'
import { gpu, open } from './src/gpu.js'
import { loadCatalog } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { defaultPrefs } from '../src/client/profile.js'
import { lineupFor } from '../src/shared/layout.js'
import { initialMotion } from '../src/shared/motion.js'
import { pos } from '../src/shared/types.js'
import { flagPortalView } from '../scripts/graphics/flag-portal.js'
import { effectCounts } from '../scripts/graphics/effect-counts.js'
import { verifyIdentify } from '../scripts/graphics/identify.js'
import { flagPrintView, printedCatalog, printedFlag } from '../scripts/graphics/flag-print.js'

const env = process.env
const width = Number(env.WIDTH ?? 1280),
  height = Number(env.HEIGHT ?? 720)
const out = resolve(env.VISUAL_OUT ?? 'artifacts/checks/vulkan/visuals')
await mkdir(out, { recursive: true })
const cat = printedCatalog(loadCatalog().catalog)
const id = 'windward'
const g = new Match(cat, { ...cat.defaults, map: id, teams: lineupFor(cat, cat.maps[id]), fill: 0 }, 253)
const pilot = g.add('a', 'Pilot', 'kites', 'comet')
const target = g.add('b', 'Second', 'rays', 'osprey')
const pal = g.add('c', 'Third', 'kites', 'badger')
g.frame.stage = 'play'
g.frame.pickups = []
for (const unit of g.frame.pilots) unit.protected = 0
let seed = 18422
Math.random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
const prefs = defaultPrefs(cat)
prefs.quality = 'ultra'
prefs.tracing = 'on'
prefs.motionBlur = 0
const opts = {
  width,
  height,
  offscreen: true,
  validate: env.VALIDATE !== '0',
  samples: Number(env.MSAA ?? 4),
  shadow: Number(env.SHADOW ?? 2048),
  vsync: true,
  fullscreen: false,
  hidden: true,
  gpu: env.DEVICE ?? '',
  disableQueries: env.RAYS === '0',
}
const info = open(opts)
console.log('Vulkan', JSON.stringify(info))
try {
  if (env.RAYS === '1') assert.ok(info.rayQuery, 'Run hardware tests on a GPU with ray query support')
  const blank = { width: 1, height: 1, pixels: new Uint8Array(4), serial: 1 }
  // Start cold. A high-quality frame first would hide missing atlas bindings.
  const basic = { ...prefs, quality: 'low' as const, raymarchedFire: true }
  const low = new Scene(g, info, basic, opts.shadow)
  await low.ready()
  flagPrintView(g.frame, g.map)
  const blast = { x: pilot.x + 3, z: pilot.z - 14, y: 0, who: 'test', kind: 'blast' as const }
  g.frame.pickups = [{ id: 1, x: pilot.x - 3, y: 0, z: pilot.z - 12, cooldown: 0, flag: 'wings' }]
  assert.ok(low.draw(low.advance(g.frame, pilot, 0.01, height), blank, false).drawn)
  low.field.event({ ...blast, who: pal.id }, pilot, basic)
  assert.ok(low.field.fx.wreckage.hide(pal.id))
  const sample = low.advance(g.frame, pilot, 0.15, height)
  assert.ok(low.draw(sample, blank, true).drawn)
  await saveScreen(join(out, 'low.png'), width, height)
  const counts = effectCounts(low.field.scene)
  assert.equal(counts.simulatedCloth, 0)
  assert.ok(counts.fixedFlags > g.frame.pilots.length)
  assert.ok(counts.fireSheets >= 3 && counts.fireSheets <= 4)
  assert.ok(counts.sparks > 0 && counts.sparks <= 14)
  assert.equal(counts.wrecks, 0)
  assert.ok(counts.fragments > 0 && counts.fragments <= 6)
  assert.equal(low.volumeCount, 0)
  assert.equal(low.marchSteps, 0)
  const { waves } = low.field.lighting
  const eye = low.field.camera.position
  assert.equal(waves.visible(eye).length, 0)
  low.field.event({ ...blast, defeat: 'mushroom', value: 18 }, pilot, basic)
  low.field.event({ ...blast, kind: 'wave', info: 'shock-wave', shot: 3 }, pilot, basic)
  low.advance(g.frame, pilot, 0.1, height)
  assert.ok(waves.visible(eye).some((front) => front.cascade))
  assert.ok(waves.visible(eye).some((front) => front.id === 3 && !front.pressure))
  assert.equal(
    low.field.tanks.get(target.id)?.pennants[0].mesh.material.map,
    low.field.flagPrints.get(printedFlag),
  )
  console.log('Low', counts)
  low.dispose()
  target.flag = ''
  const scene = new Scene(g, info, prefs, opts.shadow)
  await scene.ready()
  const timings: number[] = [],
    prepare: number[] = [],
    transfer: number[] = []
  const draw = async (dt: number, shot?: string) => {
    const before = performance.now()
    const batch = scene.advance(g.frame, pilot, dt, height)
    if (scene.volumeCount) {
      prepare.push(performance.now() - before)
      transfer.push(batch.dynamic.byteLength + batch.instances.byteLength)
    }
    const stats = scene.draw(batch, blank, !!shot)
    assert.ok(stats.drawn)
    if (stats.total) timings.push(stats.total)
    if (shot) {
      const pixels = await saveScreen(join(out, shot + '.png'), width, height)
      const details = gpu.info()
      console.log(
        shot,
        'instances',
        details.rayInstances,
        'triangles',
        details.rayTriangles,
        'plumes',
        scene.volumeCount,
        'steps',
        scene.marchSteps,
      )
      return pixels
    }
  }
  const settle = async () => {
    for (let i = 0; i < 3; i++) await draw(0.016)
  }
  const entryTick = g.frame.tick
  flagPortalView(g.frame, g.map)
  await settle()
  await draw(0, 'flag-portal')
  const stars = scene.field.scene.getObjectByName('Flag portal glints') as import('three').InstancedMesh
  assert.ok(stars.count > 0)
  prefs.reduced = true
  await draw(0, 'flag-portal-reduced')
  assert.equal(stars.count, 0)
  prefs.reduced = false
  g.frame.tick = entryTick
  flagPrintView(g.frame, g.map)
  await settle()
  await draw(0, 'flag-print')
  assert.ok(effectCounts(scene.field.scene).simulatedCloth > 0)
  const print = scene.field.flagPrints.get(printedFlag)
  assert.ok(print)
  const cloth = () => scene.field.tanks.get(target.id)?.pennants[0]?.mesh.material.map
  assert.equal(cloth(), print)
  await verifyIdentify(scene.field, g.frame, (name) => draw(0, name))
  target.flag = 'high-speed'
  await draw(0)
  assert.ok(cloth() && cloth() !== print, 'A stock flag retained the custom image')
  target.flag = ''
  Object.assign(pilot, initialMotion(pos(170, 137, 2.9), 0.048), { pitch: -0.04 })
  Object.assign(target, initialMotion(pos(171, 131), Math.PI / 2 + 0.15))
  Object.assign(pal, initialMotion(pos(162, 136), -1.03))
  await settle()
  prefs.tracing = 'off'
  const plain = (await draw(0, 'environment'))!
  assert.equal(gpu.info().rayInstances, 0)
  prefs.tracing = 'on'
  const on = (await draw(0, 'windows'))!
  if (info.rayQuery) {
    // Arena, cockpit driver and both remote hulls.
    assert.equal(gpu.info().rayInstances, 4)
    assert.ok(gpu.info().rayTriangles > 1000)
    let changed = 0
    for (let i = 0; i < on.length; i += 4) {
      if (Math.max(...[0, 1, 2].map((c) => Math.abs(on[i + c] - plain[i + c]))) > 5) changed++
    }
    console.log(
      'Ray shading changed',
      ((100 * changed) / (width * height)).toFixed(2) + '% of pixels by more than 5 levels',
    )
    assert.ok(changed > 0.001 * width * height, 'Ray shading has no visible output')
  }
  if (info.maxSamples > 1) {
    prefs.antialias = 'off'
    await draw(0)
    assert.equal(gpu.info().samples, 1)
    prefs.antialias = 'fxaa'
    await draw(0)
    assert.equal(gpu.info().samples, 1)
    assert.equal(scene.plan.fxaa, true)
    prefs.antialias = 'msaa'
    await draw(0)
    assert.equal(gpu.info().samples, info.maxSamples)
  }
  const originalShafts = prefs.shafts
  prefs.shafts = false
  const unlit = (await draw(0, 'shaftsOff'))!
  prefs.shafts = true
  const lit = (await draw(0, 'shaftsOn'))!
  assert.ok(
    lit.some((v, i) => v > unlit[i]),
    'Light shafts did not affect the rendered scene',
  )
  prefs.shafts = originalShafts
  const base = g.map.bases[0][1]
  Object.assign(pilot, initialMotion(pos(0, base, 1.7), 0), { pitch: -0.108 })
  Object.assign(target, initialMotion(pos(-1.9, base - 12), 1.79))
  Object.assign(pal, initialMotion(pos(6.2, base - 12.5), -1.55))
  await settle()
  await draw(0.016, 'hulls')
  // Freeze the scene to isolate the cylindrical lens in the display pass.
  const source = { x: -8, y: 1.8, z: base - 6 }
  scene.field.event(
    {
      ...source,
      kind: 'beam',
      team: target.team,
      who: target.id,
      info: 'thief',
      end: { x: 8, y: 1.8, z: source.z },
    },
    pilot,
    prefs,
  )
  await draw(0.012)
  const segment = scene.field.fx.beams.segments.at(-1)!
  assert(segment.refraction > 0)
  const bent = (await draw(0, 'soft-ray'))!
  segment.refraction = 0
  const unbent = (await draw(0, 'soft-ray-still'))!
  let shifted = 0
  for (let i = 0; i < unbent.length; i += 4) {
    if (
      Math.abs(bent[i] - unbent[i]) > 2 ||
      Math.abs(bent[i + 1] - unbent[i + 1]) > 2 ||
      Math.abs(bent[i + 2] - unbent[i + 2]) > 2
    )
      shifted++
  }
  console.log('Thief refraction pixels', shifted)
  assert(shifted > width * 0.12 && shifted < width * height * 0.45, 'Refraction stays local to the ray')
  await draw(0.21)
  await settle()
  // Gate activation must invert even sky and specular highlights. With
  // motion reduction, UVs are unchanged and paired pixels are comparable.
  prefs.reduced = true
  pilot.flag = 'phantom-zone'
  const positive = (await draw(0, 'positive'))!
  pilot.zoned = true
  const inverted = (await draw(0, 'negativeStill'))!
  let error = 0
  for (let i = 0; i < positive.length; i++)
    if (i % 4 !== 3) error += Math.abs(255 - positive[i] - inverted[i])
  assert.ok(error / (width * height * 3) < 1, 'The entire view should be a photographic negative')
  // A known opaque HUD colour is composited after the inversion.
  const overlay = { width: 1, height: 1, pixels: new Uint8Array([29, 161, 216, 255]), serial: 2 }
  const hudColor = () => {
    scene.draw(scene.advance(g.frame, pilot, 0, height), overlay, true)
    return Array.from(gpu.capture().slice(0, 4))
  }
  const hudNegative = hudColor()
  pilot.zoned = false
  assert.deepEqual(hudColor(), hudNegative)
  pilot.zoned = true
  blank.serial = 3
  prefs.reduced = false
  await draw(0.016, 'negative')
  pilot.zoned = false
  pilot.flag = ''
  target.flag = 'phantom-zone'
  target.zoned = true
  g.combat.fire(target)
  const bolt = g.frame.shots.at(-1)!
  assert.ok(bolt.zoned)
  Object.assign(bolt, { x: 1.29, z: base - 6.1, y: 2.5, life: bolt.maxLife - 0.07 })
  g.drainEvents()
  await draw(0.016, 'ghost')
  g.frame.shots = []
  target.flag = ''
  target.zoned = false
  target.slots.fill(0)
  target.cooldown = 0
  Object.assign(pilot, initialMotion(pos(0, base), 0))
  Object.assign(target, initialMotion(pos(-0.6, base - 12), 2.19))
  await settle()
  for (const p of [target, pilot]) {
    scene.field.event(
      {
        kind: 'block',
        who: p.id,
        x: p.x,
        y: p.y,
        z: p.z,
        direction: { x: 0.6, y: 0, z: p === pilot ? -0.8 : 0.8 },
      },
      pilot,
      prefs,
    )
    for (let i = 0; i < 7; i++) await draw(0.017)
    await draw(0.017, p === pilot ? 'shield-cockpit' : 'shield')
    const shield = scene.field.scene.getObjectByName('Shield deflections') as import('three').InstancedMesh
    assert.equal(shield.count, 1)
    for (let i = 0; i < 11; i++) await draw(0.05)
    assert.equal(shield.count, 0)
  }
  // The same moving bolt drives a painted head, short timed sparks and
  // a local heat lens. Freeze its state before comparing the last pass.
  Object.assign(target, initialMotion(pos(-6, base - 16), 0))
  Object.assign(pal, initialMotion(pos(6, base - 16), -1.55))
  target.flag = 'super-bullet'
  g.combat.fire(target)
  const superShot = g.frame.shots.at(-1)!
  assert.ok(superShot, 'Expected a travelling Super Bullet')
  assert.equal(superShot.flag, target.flag)
  g.drainEvents()
  const style = g.catalog.flags[target.flag].shot.visual!
  const heat = style.refraction!
  assert(heat > 0)
  Object.assign(superShot, { yaw: -1.32, pitch: 0 })
  for (let i = 14; i >= 0; i--) {
    const t = i / 120
    Object.assign(superShot, {
      x: -1.28 - Math.sin(superShot.yaw) * superShot.speed * t,
      y: 1.91,
      z: base - 10 + Math.cos(superShot.yaw) * superShot.speed * t,
      life: superShot.maxLife - 0.27 + t,
    })
    scene.advance(g.frame, pilot, 1 / 120, height)
  }
  const sparks = scene.field.fx.root.getObjectByName('Cooling sparks') as import('three').InstancedMesh
  assert(sparks.count >= 6 && sparks.count <= 16)
  const bright = (await draw(0, 'super-side'))!
  style.refraction = 0
  const still = (await draw(0, 'super-still'))!
  style.refraction = heat
  let bentPixels = 0
  for (let j = 0; j < bright.length; j += 4) {
    if (
      Math.max(
        Math.abs(bright[j] - still[j]),
        Math.abs(bright[j + 1] - still[j + 1]),
        Math.abs(bright[j + 2] - still[j + 2]),
      ) > 2
    )
      bentPixels++
  }
  console.log('Super Bullet heat shimmer pixels', bentPixels, 'sparks', sparks.count)
  assert(
    bentPixels > width * 0.02 && bentPixels < width * height * 0.16,
    'Expected a localized bend around the bolt',
  )
  g.frame.shots = []
  target.flag = ''
  target.slots.fill(0)
  target.cooldown = 0
  // These poses advance only the renderer, so reset the interval timer
  // along with the reload slots before firing the next weapon.
  target.fired = 1
  await draw(0.22)
  assert.equal(sparks.count, 0)
  // Capture reflection and refraction outside and inside the same wave.
  target.flag = 'shock-wave'
  g.combat.fire(target)
  const front = g.frame.shots.at(-1)!
  assert.equal(front.kind, 'wave')
  Object.assign(front, { x: -2, y: 9.1, z: base - 35, radius: 8.2, life: 0.299 })
  pilot.pitch = 0.19
  await draw(0.016, 'wave-sky')
  Object.assign(front, { x: 6, y: 1.8, z: base - 4, radius: 16, life: 0.24 })
  await draw(0.016, 'wave-inside')
  pilot.pitch = 0
  target.flag = ''
  target.slots.fill(0)
  target.cooldown = 0
  target.fired = 1
  g.frame.shots = []
  g.drainEvents()
  await draw(0.45)
  // Keep the firing line clear past the muzzle and both parked tanks.
  Object.assign(target, initialMotion(pos(-6, base - 16), 1.79))
  Object.assign(pal, initialMotion(pos(6, base - 16), -1.55))
  g.flags.equip(pilot, cat.flags['dimension-door'])
  g.combat.use(pilot)
  assert.ok(pilot.door)
  g.frame.tick += 1
  await draw(0.016, 'aperture')
  assert.ok(scene.field.fx.root.getObjectByName('Dimensional apertures')?.visible)
  g.frame.tick += 5
  const ring = (await draw(0.016, 'portal'))!
  const held = pilot.door
  delete pilot.door
  const reference = (await draw(0, 'without-portal'))!
  pilot.door = held
  let glow = 0
  for (let i = 0; i < ring.length; i += 4) {
    if (ring[i + 1] > reference[i + 1] + 20 && ring[i + 2] > reference[i + 2] + 25) glow++
  }
  assert.ok(glow > width * height * 0.0002, 'Portal did not visibly light the frame')
  g.combat.use(pilot)
  const travel = g.frame.events.at(-1)!
  assert.equal(travel.kind, 'warp')
  scene.field.event(travel, pilot, prefs)
  await draw(0.058, 'door-warp')
  g.flags.clear(pilot)
  g.drainEvents()
  await draw(0.75)
  assert.ok(!scene.field.fx.root.getObjectByName('Dimensional apertures')?.visible)
  Object.assign(pilot, initialMotion(pos(0, base, 3.5), 0), { pitch: 0.14 })
  Object.assign(target, initialMotion(pos(-1.8, base - 46), 2.5))
  Object.assign(pal, initialMotion(pos(11, base - 30), -0.73))
  await settle()
  target.hp = 0
  scene.field.event(
    {
      ...target,
      who: target.id,
      kind: 'blast',
      defeat: 'mushroom',
      value: cat.flags['gruesome-killer'].shot.cascadeRadius,
    },
    pilot,
    prefs,
  )
  for (let i = 1; i <= 46; i++) {
    scene.advance(g.frame, pilot, 0.08, height)
    if (i === 4 || i === 13 || i === 25) {
      await draw(0, 'mushroom' + i)
      assert.equal(scene.volumeCount, 1)
    }
  }
  target.hp = 1
  const wall = g.map.blocks[0]
  Object.assign(pilot, initialMotion(pos(wall.at[0] - 4, wall.at[1]), -Math.PI / 2), { flag: 'overthruster' })
  for (let i = 0; i < 5; i++) scene.advance(g.frame, pilot, 0.04, height)
  const mono = (await draw(0.016, 'phase'))!
  assert.ok(scene.field.phase.mesh.count > 0)
  let chroma = 0
  for (let i = 0; i < mono.length; i += 4)
    chroma = Math.max(chroma, Math.abs(mono[i] - mono[i + 1]), Math.abs(mono[i] - mono[i + 2]))
  assert.ok(chroma <= 1, 'Interior must be monochrome')
  Object.assign(pilot, initialMotion(pos(0, base, 1.7), 0), { pitch: -0.108, flag: '' })
  await settle()
  assert.equal(scene.field.phase.mesh.count, 0)
  // The laser used to drop the whole effect beyond 155 units.
  Object.assign(target, initialMotion(pos(0, -base), 1.37))
  Object.assign(pilot, initialMotion(pos(0, base, 6.5), 0), { pitch: -0.019 })
  scene.field.zoom = 4
  Object.assign(pal, initialMotion(pos(65, base - 9), 0))
  await settle()
  target.hp = 0
  scene.field.event({ ...target, who: target.id, kind: 'blast', defeat: 'melt' }, pilot, prefs)
  const melt = () => scene.field.fx.root.children.find((mesh) => mesh.name.startsWith('Molten · '))
  assert.ok(melt())
  for (let i = 1; i <= 67; i++) {
    scene.advance(g.frame, pilot, 0.08, height)
    if (i === 5 || i === 26) {
      assert.ok(melt()?.children[i === 5 ? 0 : 1].visible)
      await draw(0, i === 5 ? 'long-heat' : 'long-pool')
    }
  }
  assert.ok(!melt())
  scene.field.zoom = 1
  target.hp = 1
  Object.assign(pilot, initialMotion(pos(0, base, 1.7), 0), { pitch: -0.108 })
  Object.assign(target, initialMotion(pos(-1.9, base - 12), 1.79))
  Object.assign(pal, initialMotion(pos(6.2, base - 12.5), -1.55))
  await settle()
  for (const [a, b] of [
    ['tiny', 'thief'],
    ['burrow', 'laser'],
    ['seer', 'shock-wave'],
    ['machine-gun', 'guided-missile'],
    ['wings', 'steamroller'],
  ]) {
    target.yaw = a === 'machine-gun' ? 0.91 : 1.79
    target.flag = a
    pal.flag = b
    if (a === 'wings') {
      await draw(0.016, 'wings-ground')
      const t = scene.field.tanks.get(target.id)!
      assert.equal(t.rayVariant, target.model)
      assert.equal(t.attachments.deployment, 0)
      Object.assign(target, { grounded: false, vy: 14, y: 2.72 })
      await draw(0.055)
      assert.ok(t.attachments.deployment > 0 && t.attachments.deployment < 1)
    }
    target.buried = cat.flags[a].motion.bury ?? 0
    for (let i = 0; i < 10; i++) scene.advance(g.frame, pilot, 0.055, height)
    await settle()
    if (a === 'machine-gun') {
      target.protected = 0
      g.drainEvents()
      g.combat.fire(target)
      for (const event of g.frame.events) scene.field.event(event, pilot, prefs)
      assert(g.frame.events.some((e) => e.kind === 'beam'))
      g.drainEvents()
    }
    await draw(0.016, 'pair-' + a)
    assert.equal(scene.field.tanks.get(target.id)!.rayVariant, target.model + '/' + a)
    assert.equal(scene.field.tanks.get(pal.id)!.rayVariant, pal.model + '/' + b)
    if (info.rayQuery) assert.equal(gpu.info().rayInstances, 4)
  }
  await draw(0.016, 'fitted')
  const fitted = (id: string) => scene.field.tanks.get(id)!.rayVariant
  assert.equal(fitted(target.id), target.model + '/wings')
  assert.equal(fitted(pal.id), pal.model + '/steamroller')
  prefs.attachments = false
  await draw(0.016)
  assert.equal(fitted(target.id), target.model)
  assert.equal(fitted(pal.id), pal.model)
  prefs.attachments = true
  await draw(0.016)
  assert.equal(fitted(target.id), target.model + '/wings')
  const gear = () => scene.field.tanks.get(target.id)!.attachments.deployment
  for (let i = 0; i < 6; i++) scene.advance(g.frame, pilot, 0.05, height)
  assert.equal(gear(), 1)
  Object.assign(target, { y: 1.34, vy: -12 })
  for (let i = 0; i < 3; i++) scene.advance(g.frame, pilot, 0.05, height)
  await draw(0.016, 'wings-return')
  assert.ok(gear() > 0 && gear() < 1)
  Object.assign(target, { vy: 14, jumps: 1 })
  for (let i = 0; i < 6; i++) scene.advance(g.frame, pilot, 0.05, height)
  await draw(0.016, 'wings-pump')
  assert.equal(gear(), 1)
  Object.assign(target, { y: 0, vy: 0, grounded: true, jumps: 0 })
  await draw(0.016, 'wings-down')
  assert.equal(gear(), 0)
  target.flag = pal.flag = ''
  for (let i = 0; i < 10; i++) scene.advance(g.frame, pilot, 0.055, height)
  await draw(0.016)
  assert.equal(fitted(target.id), target.model)
  assert.equal(fitted(pal.id), pal.model)
  target.hp = 0
  scene.field.event({ ...target, who: target.id, kind: 'blast', defeat: 'melt' }, pilot, prefs)
  for (let i = 1; i <= 55; i++) {
    const shot = (
      { 3: 'heat', 7: 'liquid', 12: 'collapse', 23: 'pool', 51: 'crust' } as Record<number, string>
    )[i]
    if (shot || i % 4 === 0) await draw(0.08, shot)
    else scene.advance(g.frame, pilot, 0.08, height)
    assert.equal(scene.volumeCount, 0)
    if (info.rayQuery) assert.equal(gpu.info().rayInstances, i < 3 ? 4 : 3)
  }
  scene.field.event({ x: pilot.x, y: 0, z: pilot.z - 90, who: 'far', kind: 'blast' }, pilot, prefs)
  await draw(0.04, 'far')
  assert.equal(scene.volumeCount, 1)
  Object.assign(pal, initialMotion(pos(0.2, base - 17), 1.35))
  await draw(0.03)
  pal.hp = 0
  scene.field.event({ ...pal, who: pal.id, kind: 'blast' }, pilot, prefs)
  const frames = Math.max(16, Number(env.FRAMES ?? 24))
  for (let i = 0; i < frames; i++) {
    const shot =
      i === 0
        ? 'ignition'
        : i === Math.floor(frames * 0.33)
          ? 'fire'
          : i === frames - 1
            ? 'embers'
            : undefined
    await draw(0.76 / frames, shot)
    assert.equal(scene.volumeCount, 2)
    assert.ok(scene.marchSteps >= 48)
    if (info.rayQuery) assert.equal(gpu.info().rayInstances, 2)
  }
  const body = scene.field.fx.root.children.find((o) => o.name.startsWith('Separated '))
    ?.children[0] as import('three').SkinnedMesh<
    import('three').BufferGeometry,
    import('three').MeshStandardMaterial
  >
  assert.ok(body?.isSkinnedMesh)
  const uniform = body.material.userData.wreckHeat
  assert(uniform.value > 0.8 && uniform.value < 1)
  const glints = scene.field.scene.getObjectByName('Jet and muzzle light') as import('three').InstancedMesh
  assert(glints.count > 4)
  const hot = (await draw(0, 'heated'))!
  // Exclude surface emission alone. Keep the bloom, halo instances,
  // cloud, light sources and fragment positions identical.
  body.material.userData.wreckHeat = { value: 0 }
  const cold = (await draw(0, 'unheated'))!
  body.material.userData.wreckHeat = uniform
  let heated = 0
  for (let j = 0; j < hot.length; j += 4) if (hot[j] > cold[j] + 16) heated++
  console.log('Glowing metal pixels', heated, 'halos', glints.count)
  assert(heated > width * height * 0.0002, 'Surface heat should be visible through the plume')
  prefs.reduced = true
  await draw(0.01, 'reduced')
  assert.equal(glints.count, 0)
  assert.equal(scene.volumeCount, 2)
  assert.equal(scene.marchSteps, 24)
  prefs.reduced = false
  for (let i = 0; i < 7; i++)
    scene.field.event(
      { x: pilot.x + (i - 3) * 6, y: 0, z: pilot.z - 31 - i * 5, who: 'multi' + i, kind: 'blast' },
      pilot,
      prefs,
    )
  await draw(0.12, 'pileup')
  assert.equal(scene.volumeCount, 9)
  const sheets = scene.field.fx.root.getObjectByName('Fire sheets') as import('three').InstancedMesh
  assert.equal(sheets.count, 0)
  prefs.raymarchedFire = false
  scene.field.event({ x: 0, y: 0, z: base - 17, who: 'sprites', kind: 'blast' }, pilot, prefs)
  await draw(0.12, 'classic')
  assert.ok(sheets.visible && sheets.count > 0)
  assert.equal(scene.volumeCount, 0)
  assert.equal(scene.marchSteps, 0)
  prefs.raymarchedFire = true
  await draw(0.05, 'volume-only')
  assert.ok(!sheets.visible && sheets.count === 0)
  assert.ok(scene.volumeCount > 0)
  prefs.quality = 'low'
  scene.field.event({ ...blast, who: 'quality-switch' }, pilot, prefs)
  await draw(0.02, 'switch-low')
  const cheaper = effectCounts(scene.field.scene)
  assert.equal(cheaper.simulatedCloth, 0)
  assert.ok(cheaper.fixedFlags && cheaper.fireSheets)
  assert.equal(scene.volumeCount, 0)
  assert.equal(scene.marchSteps, 0)
  assert.equal(gpu.info().rayInstances, 0)
  prefs.quality = 'ultra'
  await draw(0.02, 'switch-ultra')
  assert.ok(effectCounts(scene.field.scene).simulatedCloth > 0)
  assert.ok(scene.volumeCount > 0 && scene.marchSteps >= 48)
  prefs.tracing = 'off'
  await draw(0.02)
  assert.equal(gpu.info().rayInstances, 0)
  console.log(
    'Active plume median prepare',
    prepare.sort((a, b) => a - b)[Math.floor(prepare.length / 2)].toFixed(3),
    'ms, max streaming bytes',
    Math.max(...transfer),
  )
  if (timings.length)
    console.log(
      'Median GPU time',
      timings.sort((a, b) => a - b)[Math.floor(timings.length / 2)].toFixed(3),
      'ms',
    )
  scene.dispose()
  assert.equal(gpu.info().rayTriangles, 0)
  assert.equal(gpu.info().warnings, 0)
  assert.equal(gpu.info().errors, 0)
  console.log(
    'Validated live hulls, glass, molten defeat, near and far fire, reduced effects and resource cleanup.',
  )
} finally {
  gpu.close()
}
