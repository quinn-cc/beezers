import { debrisScale } from '../src/client/render/debris.js'
import { release } from '../src/client/render/shapes.js'
import { Rings } from '../src/client/render/gpu/rings.js'
import { PhantomHull } from '../src/client/render/gpu/phantom.js'
import { ShieldFlashes } from '../src/client/render/gpu/shield.js'
import { looseFlagOpacity } from '../src/client/render/markers.js'
import { PortalGlints } from '../src/client/render/flag-portal.js'
import { FlagPrints } from '../src/client/render/pennant.js'
import { printedCatalog, printedFlag } from '../scripts/graphics/flag-print.js'
import { blockSchema } from '../src/shared/content.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import {
  displayRatio,
  FrameBudget,
  renderPlan,
  type Adapter,
  type GraphicsPreferences,
} from '../src/client/render/gpu/profile.js'
import { sunVector, StableSun } from '../src/client/render/gpu/environment.js'
import { TriangleAtlas, SceneIndex } from '../src/client/render/gpu/bvh.js'
import type { Tank } from '../src/client/render/tank.js'
import { cloudCover } from '../src/client/render/gpu/clouds.js'
import { catalog, game, equip, step } from './fixture.js'
import { PhaseGlass } from '../src/client/render/gpu/phase.js'
import { EntryFlashes } from '../src/client/render/gpu/flight-art.js'
import { Waves, WaveOptics } from '../src/client/render/gpu/waves.js'
import { swatch } from '../src/client/render/gpu/finishes.js'
import { combustion, smokeMap } from '../src/client/render/gpu/soot.js'
import { Bolts } from '../src/client/render/gpu/bolts.js'
import { Lamps } from '../src/client/render/gpu/lamps.js'
import { DT, paletteFor } from '../src/shared/types.js'
import { defaultPrefs, readPrefs } from '../src/client/profile.js'
import { launchFullscreen } from '../native/src/preferences.js'

function config() {
  const gpu: Adapter = {
    name: 'Test',
    software: false,
    discrete: true,
    hdr: true,
    tracing: true,
    samples: 4,
    colorSamples: 4,
    pressure: 0,
    maxTexture: 8192,
  }
  const prefs: GraphicsPreferences = {
    quality: 'auto',
    tracing: 'auto',
    antialias: 'auto',
    raymarchedFire: true,
    bloom: true,
    shafts: true,
    ambient: true,
    lights: true,
    reduced: false,
  }
  const budget = new FrameBudget()
  const frames = (n: number, ms: number, workMs?: number) => {
    for (let i = 0; i < n; i++) budget.sample(ms, gpu, prefs, workMs)
  }
  return { gpu, prefs, frames, plan: () => renderPlan(gpu, prefs) }
}

test('desktop Auto excludes deliberate frame waits and drops to sprite fire under sustained load', () => {
  const { gpu, prefs, frames, plan } = config()
  frames(720, 1000 / 30, 6)
  assert.equal(gpu.pressure, 0)
  assert.ok(plan().tracing)
  frames(135, 90, 87)
  assert.ok(plan().low && plan().sparseParticles)
  assert.ok(!plan().volumes && !plan().samples && !plan().tracing)
  prefs.quality = 'high'
  frames(1, 80, 75)
  assert.equal(gpu.pressure, 0)
  assert.ok(plan().tracing && plan().volumes)
  prefs.quality = 'auto'
  frames(60, 16, 12)
  assert.ok(plan().high)
})

test('new, saved and corrupt display preferences all have safe defaults', () => {
  const prefs = defaultPrefs(catalog)
  assert.equal(prefs.fullscreen, true)
  assert.equal(prefs.frameCap, 60)
  const load = (settings: object) => readPrefs(catalog, { getItem: () => JSON.stringify(settings) })
  assert.equal(load({ quality: 'high' }).frameCap, 60)
  assert.equal(load({ quality: 'high' }).fullscreen, true)
  assert.equal(load({ frameCap: -1 }).frameCap, 60)
  assert.equal(load({ frameCap: 0 }).frameCap, 0)
  const saved = load({ frameCap: 144, quality: 'medium', fullscreen: false, reflections: false })
  assert.equal(saved.frameCap, 144)
  assert.equal(saved.quality, 'medium')
  assert.equal(saved.fullscreen, false)
  assert.equal(saved.reflections, false)
  const windowed = JSON.stringify(saved)
  assert.equal(launchFullscreen({}, '{}'), true)
  assert.equal(launchFullscreen({}, 'invalid json'), true)
  assert.equal(launchFullscreen({}, windowed), false)
  assert.equal(launchFullscreen({ fullscreen: true }, windowed), true)
  assert.equal(launchFullscreen({ windowed: true }, '{}'), false)
  assert.equal(launchFullscreen({ width: '1024' }, '{}'), false)
  assert.equal(launchFullscreen({ hidden: true }, '{}'), false)
  assert.equal(launchFullscreen({ offscreen: true, fullscreen: true }, '{}'), false)
  assert.throws(() => launchFullscreen({ windowed: true, fullscreen: true }, '{}'), /Choose either/)
})
test('Medium retains lighting with lighter edges and automatic rays off unless explicitly enabled', () => {
  const { prefs, plan } = config()
  prefs.quality = 'low'
  assert.ok(!plan().hdr && !plan().lights && !plan().bloom && !plan().samples)
  prefs.quality = 'medium'
  assert.ok(plan().hdr && plan().lights && plan().fxaa && !plan().tracing && !plan().prelight)
  assert.equal(plan().shadowSize, 2048)
  prefs.quality = 'high'
  assert.ok(plan().tracing && plan().prelight && plan().samples)
  assert.equal(plan().shadowSize, 4096)
  prefs.quality = 'medium'
  prefs.tracing = 'on'
  prefs.antialias = 'msaa'
  assert.ok(plan().tracing && plan().samples && !plan().fxaa)
})
test('portal sparkles have depth, move continuously and share a bounded instance buffer', () => {
  const batch = new PortalGlints()
  const sample = (time: number, distance = 20) => {
    batch.count = 0
    batch.addBurst(0, 11, 0, 1, time, distance)
    return batch.instanceMatrix.array.slice(0, batch.count * 16)
  }
  const start = sample(0.57)
  assert.ok(batch.count > 30)
  const heights = start.filter((_, i) => i % 16 === 13)
  assert.ok(Math.min(...heights) < 9 && Math.max(...heights) > 12)
  assert.notDeepEqual(start, sample(0.77))
  assert.deepEqual(start, sample(0.57), 'seeking to the same flight time reproduces each glint')
  assert.ok(sample(0.57, 115).length < start.length)
  assert.equal(sample(0.57, 140).length, 0)
  batch.addBurst(0, 11, 0, 0, 0.57, 20)
  assert.equal(batch.count, 0)
  for (let i = 0; i < 128; i++) batch.addBurst(i, 11, i, 1, i / 60, 5)
  assert.equal(batch.count, batch.instanceMatrix.count)
  assert.equal(batch.count, batch.instanceColor!.count)
  assert.ok(batch.instanceMatrix.array.every(Number.isFinite))
})
test('flag prints stay local, recover from decode failure and stop loading when the match closes', async () => {
  const pack = printedCatalog(catalog)
  assert.equal(catalog.art?.[printedFlag], undefined)
  const png = pack.art![printedFlag]
  const seen: string[] = []
  const images = new FlagPrints(
    { ...pack, art: { ...pack.art, unknown: png, wings: 'https://example.invalid/image.png' } },
    async (image) => {
      seen.push(image)
      throw Error('Damaged pixels')
    },
  )
  await images.ready
  assert.deepEqual(seen, [png])
  assert.equal(images.get(printedFlag), undefined)
  images.dispose()

  const closed = new FlagPrints({ ...pack, art: { ...pack.art, wings: png } }, async (image) => {
    seen.push(image)
    return { width: 40, height: 24 } as HTMLImageElement
  })
  closed.dispose()
  await closed.ready
  assert.deepEqual(seen, [png, png])
  assert.equal(closed.get(printedFlag), undefined)
})
test('Low overrides volumetric fire and trims particles in explicit and automatic modes', () => {
  const { gpu, prefs, plan } = config()
  function basic() {
    const p = plan()
    assert.ok(p.low && p.sparseParticles && !p.high)
    assert.ok(!p.volumes && !p.prelight && !p.lights && !p.tracing)
    assert.equal(p.softFlash, false)
  }
  prefs.quality = 'low'
  basic()
  prefs.quality = 'auto'
  gpu.software = true
  basic()
  gpu.software = false
  gpu.pressure = 4
  basic()
  prefs.quality = 'medium'
  assert.ok(plan().volumes && !plan().low && !plan().sparseParticles)
  gpu.volumeReady = false
  assert.ok(!plan().volumes && !plan().prelight)
  gpu.volumeReady = true
  prefs.reduced = true
  assert.ok(plan().volumes && plan().softFlash && plan().sparseParticles)
  assert.equal(prefs.raymarchedFire, true)
})

test('quality settings respect texture limits, HDR, motion reduction and tracing overrides', () => {
  const { gpu, prefs, plan } = config()
  assert.ok(plan().volumes && plan().bloom && plan().tracing && plan().shafts)
  prefs.raymarchedFire = false
  assert.ok(!plan().volumes && !plan().prelight && plan().tracing)
  prefs.raymarchedFire = true
  gpu.maxTexture = 2048
  assert.equal(plan().shadowSize, 2048)
  gpu.discrete = false
  assert.ok(!plan().tracing && plan().hdr && plan().lights)
  prefs.tracing = 'on'
  assert.ok(plan().tracing)
  prefs.quality = 'ultra'
  prefs.reduced = true
  prefs.tracing = 'off'
  assert.ok(plan().volumes && !plan().prelight && !plan().tracing)
  gpu.hdr = false
  assert.ok(!plan().bloom && !plan().shafts && !plan().ambient)
  prefs.quality = 'auto'
  gpu.software = true
  assert.ok(plan().low && !plan().lights)
})

test('context loss releases the joint texture of a live wreck and retains its skeleton for the next frame', () => {
  const root = new THREE.Group()
  const hull = new THREE.SkinnedMesh()
  const joint = new THREE.Bone()
  hull.add(joint)
  hull.bind(new THREE.Skeleton([joint]))
  root.add(hull)
  const skeleton = hull.skeleton
  skeleton.computeBoneTexture()
  const original = skeleton.boneTexture!
  let disposed = 0
  original.addEventListener('dispose', () => disposed++)
  release(root, true)
  assert.equal(disposed, 1)
  assert.equal(skeleton.boneTexture, null)
  assert.equal(hull.parent, root)
  assert.equal(hull.skeleton.bones[0], joint)
  skeleton.computeBoneTexture()
  assert.ok(skeleton.boneTexture && skeleton.boneTexture !== original)
  skeleton.dispose()
  assert.equal(disposed, 1)
})

test('browser scene keeps display density at all presets, including Low on large and HiDPI displays', () => {
  for (const quality of ['low', 'auto', 'medium', 'high', 'ultra'] as const) {
    for (const density of [1, 1.25, 2, 3]) {
      assert.ok(displayRatio(3840, 2160, density, quality, 16384) >= density)
    }
  }
  assert.equal(displayRatio(2560, 1440, 2, 'auto', 4096) * 2560, 4096)
  assert.equal(displayRatio(1280, 720, 3, 'low', 4096), 3)
})

test('Auto ignores spikes and hidden tabs, moderates sustained load and recovers slowly', () => {
  const { gpu, frames, plan } = config()
  for (let i = 0; i < 12; i++) {
    frames(97, 16.7)
    frames(1, 90)
    frames(1, 8600)
  }
  assert.equal(gpu.pressure, 0)
  frames(230, 33.3)
  assert.equal(gpu.pressure, 2)
  assert.ok(!plan().low && !plan().tracing && !plan().shafts)
  frames(270, 16.7)
  assert.equal(gpu.pressure, 2)
  frames(640, 16.7)
  assert.equal(gpu.pressure, 1)
  frames(3000, 16.6)
  assert.equal(gpu.pressure, 0)
  assert.ok(plan().tracing)
})
test('Auto can recover playability on slow hardware without overriding manual choices', () => {
  const { prefs, frames, plan } = config()
  frames(100, 94)
  assert.ok(plan().low)
  prefs.quality = 'ultra'
  frames(190, 115)
  assert.ok(plan().tracing && plan().volumes && !plan().low && plan().shafts)
  const forced = config()
  forced.prefs.tracing = 'on'
  forced.frames(810, 80)
  assert.ok(forced.plan().tracing)
})

test('the packed BVH skips empty objects, keeps transformed bounds and has valid escape addresses', () => {
  const atlas = new TriangleAtlas()
  const group = new THREE.Group()
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 6), new THREE.MeshBasicMaterial())
  group.add(mesh)
  group.position.set(8, -1, 3)
  assert.equal(atlas.add(group).faces, 0)
  mesh.userData.trace = true
  const tree = atlas.add(group)
  assert.equal(tree.faces, 12)
  const n = atlas.numbers
  assert.equal(n[3], tree.end)
  assert.ok(n[0] < 7 && n[0] > 6.99 && n[2] < 0 && n[4] > 9 && n[6] > 6)
  let triangles = 0
  for (let key = 0; key < tree.end;) {
    const end = n[key * 4 + 3],
      count = n[key * 4 + 7]
    assert.ok(end > key && end <= tree.end)
    key += 2 + count * 3
    triangles += count
    if (count) assert.equal(key, end)
  }
  assert.equal(triangles, tree.faces)
  const tex = atlas.texture()
  assert.equal(tex.image.width, 1024)
  assert.ok(tex.image.data!.length >= tree.end * 4)
  tex.dispose()
  mesh.geometry.dispose()
  mesh.material.dispose()
})
test('hidden, very distant and repeated vehicles cost no extra visible instances or ray geometry', () => {
  const index = new SceneIndex(new THREE.Group())
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  mesh.userData.trace = true
  const tank = (x: number, visible: boolean) => {
    const root = new THREE.Group()
    root.position.x = x
    root.visible = visible
    root.add(mesh.clone())
    return {
      model: catalog.models.comet,
      root,
      rayVariant: 'comet',
      trace: <T>(draw: (o: THREE.Group) => T) => draw(root),
      palette: catalog.palettes.cobalt,
    } as Tank
  }
  const tanks = new Map([
    ['near', tank(18, true)],
    ['hidden', tank(6, false)],
    ['far', tank(160, true)],
  ])
  assert.equal(index.update(tanks, new THREE.Vector3()), 12)
  const texture = index.uniforms.triangles.value
  assert.equal(index.uniforms.instanceCount.value, 1)
  assert.equal(index.uniforms.inverseModel.value[0].elements[12], -18)
  const driver = tanks.get('hidden')!
  index.update(tanks, new THREE.Vector3(), driver)
  assert.equal(index.uniforms.instanceCount.value, 2)
  assert.equal(index.uniforms.inverseModel.value[0].elements[12], -6)
  assert.equal(driver.root.visible, false, 'Ray visibility must not reveal the driver in the cockpit')
  index.update(tanks, new THREE.Vector3())
  assert.equal(index.uniforms.instanceCount.value, 1, 'A cloaked driver must leave the ray scene')
  tanks.get('hidden')!.root.visible = true
  index.update(tanks, new THREE.Vector3())
  assert.equal(index.uniforms.instanceCount.value, 2)
  const atlas = texture!
  atlas.onUpdate?.(atlas)
  tanks.get('near')!.rayVariant = 'comet/fixture'
  assert.equal(index.update(tanks, new THREE.Vector3()), 24)
  assert.equal(index.uniforms.triangles.value, texture)
  assert.ok(atlas.updateRanges.length > 0)
  for (const region of atlas.updateRanges) {
    const stride = atlas.image.width * 4
    assert.equal(Math.floor(region.start / stride), Math.floor((region.start + region.count - 1) / stride))
  }
  assert.equal(index.update(tanks, new THREE.Vector3()), 24)
  assert.equal(index.uniforms.inverseModel.value[0].elements[12], -6)
  assert.equal(index.uniforms.triangles.value, texture)
  index.dispose()
  mesh.geometry.dispose()
  mesh.material.dispose()
})

test('sky and light directions agree and shadow texels remain fixed for a sub-pixel camera step', () => {
  const map = catalog.maps.windward
  const direction = sunVector(map)
  assert.ok(Math.abs(direction.length() - 1) < 1e-6)
  assert.ok(Math.abs((Math.asin(direction.y) * 180) / Math.PI - map.style.sunElevation) < 1e-6)
  const light = new THREE.DirectionalLight()
  const sun = new StableSun(light, direction)
  const camera = new THREE.PerspectiveCamera()
  const axis = new THREE.Vector3(0, 1, 0).cross(direction).normalize()
  sun.update(camera, 4096)
  const start = light.target.position.dot(axis)
  camera.position.addScaledVector(axis, 1e-7)
  sun.update(camera, 4096)
  assert.ok(Math.abs(light.target.position.dot(axis) - start) < 1e-6)
  const steps = (light.target.position.dot(axis) * 4096) / (light.shadow.camera.right * 2)
  assert.ok(Math.abs(steps - Math.round(steps)) < 1e-6)
})
test('the cloud transmission field has both bright gaps and dense cloud and repeats across sessions', () => {
  const a = cloudCover(),
    b = cloudCover()
  assert.deepEqual(a.image.data, b.image.data)
  assert.ok(a.image.data!.some((c) => c < 20) && a.image.data!.some((c) => c > 235))
  assert.equal(a.wrapT, THREE.RepeatWrapping)
  a.dispose()
  b.dispose()
})
test('the shock front follows its host id once and has a bounded afterglow inside and outside', () => {
  const { g, a } = game()
  equip(g, a, 'shock-wave')
  const waves = new Waves(g),
    late = new Waves(g),
    optics = new WaveOptics()
  const camera = new THREE.PerspectiveCamera()
  camera.position.set(a.x, a.y + 1.57, a.z)
  g.combat.fire(a)
  const event = g.frame.events.find((e) => e.kind === 'wave')!
  const q = g.frame.shots[0]
  assert.equal(q.id, event.shot)
  waves.event(event)
  waves.event(event)
  step(g, 7)
  waves.update(g.frame, DT)
  late.update(g.frame, DT)
  const seen = waves.visible(camera.position)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].radius, q.radius)
  assert.equal(late.visible(camera.position)[0].radius, q.radius)
  assert.ok(optics.bind(waves, camera, false))
  const u = optics.uniforms
  assert.equal(u.fronts.value[0].w, q.radius)
  assert.ok(u.ripples.value > 0)
  camera.position.z -= 31
  assert.ok(optics.bind(waves, camera, true))
  assert.equal(u.waveMotion.value, 0)
  assert.equal(u.ripples.value, 0)
  assert.equal(u.tints.value[0].w, 1)
  step(g, 32)
  waves.update(g.frame, 32 * DT)
  assert.ok(optics.bind(waves, camera, false))
  assert.ok(u.tints.value[0].w > 0 && u.tints.value[0].w < 1)
  step(g, 15)
  waves.update(g.frame, 0.25)
  assert.equal(optics.bind(waves, camera, false), false)
  assert.equal(u.frontCount.value, 0)
  for (let i = 0; i < 18; i++) waves.event({ ...event, shot: i + 50, x: 10 * i })
  waves.update(g.frame, 0.1)
  assert.ok(optics.bind(waves, camera, false))
  assert.equal(u.frontCount.value, 6)
  assert.ok(u.fronts.value.every((f) => f.x < 60))
})

test('ordinary, guided, penetrating and phased shots have distinct envelopes and only guided shots leave smoke', () => {
  const bolts = new Bolts()
  try {
    for (const [mode, flag] of ['', 'guided-missile', 'super-bullet', 'phantom-zone'].entries()) {
      const { g, a } = game()
      if (flag) equip(g, a, flag)
      a.zoned = mode === 3
      g.combat.fire(a)
      const q = g.frame.shots[0]
      a.zoned = false
      let puffs = 0
      q.id = mode + 1
      const draw = (reduced = false) => {
        bolts.begin(0.037)
        bolts.add(q, catalog.flags[flag]?.shot, '#ffaa33', reduced, () => puffs++)
        bolts.end()
        const matrix = new THREE.Matrix4()
        bolts.mesh.getMatrixAt(0, matrix)
        assert.equal(matrix.elements[5], mode)
        assert.ok(Math.abs(matrix.elements[14] - q.z) < 1e-5)
        return matrix.elements[6]
      }
      assert.equal(draw(), 0)
      step(g, 6)
      assert.ok(Math.abs(draw() - [1.97, 3.4, 5.3, 3.8][mode]) < 1e-5)
      if (mode === 1) assert.ok(puffs > 3 && puffs <= 18)
      else assert.equal(puffs, 0)
      assert.equal(bolts.darts.count, mode === 1 ? 1 : 0)
      const before = puffs
      draw(true)
      assert.equal(puffs, before)
    }
  } finally {
    bolts.mesh.dispose()
    bolts.mesh.geometry.dispose()
    bolts.mesh.material.dispose()
  }
})

test('lighting has a fixed budget, fades hot fragments, and respects geometry', () => {
  const { g, a } = game()
  const scene = new THREE.Scene(),
    lamps = new Lamps(scene, g)
  const camera = new THREE.PerspectiveCamera()
  camera.position.set(0, 1.57, 0)
  for (let i = 0; i < 19; i++) lamps.event({ kind: 'blast', who: a.id, x: i, y: 0, z: -6 })
  lamps.update(g.frame, camera, DT, true, false)
  assert.equal(scene.children.length, 4)
  assert.equal(lamps.bursts.length, 19)
  const lights = scene.children as THREE.PointLight[]
  assert.ok(lights.every((p) => p.intensity > 0 && p.position.x < 4))
  const wall = blockSchema.parse({ at: [0, -3], size: [40, 1], height: 10 })
  const other = new THREE.Scene()
  const behind = new Lamps(other, game({}, { blocks: [wall] }).g)
  behind.event({ kind: 'blast', who: a.id, x: 0, y: 0, z: -6 })
  behind.update(g.frame, camera, DT, true, false)
  assert.ok((other.children as THREE.PointLight[]).every((light) => light.intensity === 0))
  const strength = lights[0].intensity
  lamps.update(g.frame, camera, 1.1, true, false)
  assert.ok(lights[0].intensity < strength)
  lamps.update(g.frame, camera, 3, true, false)
  assert.equal(lamps.bursts.length, 0)
  assert.ok(lights.every((p) => p.intensity === 0))
  lamps.update(g.frame, camera, DT, false, false)
  assert.equal(scene.children.length, 0)
})

test('PBR textures separate linear relief, pigment and ORM channels, and fire volumes tile', () => {
  for (const name of ['sandstone', 'bronze', 'wool', 'oak', 'pane', 'leaves'] as const) {
    const finish = swatch(name)
    const { normal, pigment, orm } = finish
    assert.equal(swatch(name), finish)
    assert.equal(pigment.colorSpace, THREE.SRGBColorSpace)
    assert.equal(normal.colorSpace, THREE.NoColorSpace)
    assert.equal(orm.colorSpace, THREE.NoColorSpace)
    assert.equal(normal.wrapS, THREE.RepeatWrapping)
    assert.equal(normal.image.width, 256)
    const n = normal.image.data!,
      o = orm.image.data!
    const kinds = new Set<number>()
    for (let i = 0; i < n.length; i += 4 * 13) {
      const length = Math.hypot(n[i] - 128, n[i + 1] - 128, n[i + 2] - 128)
      assert.ok(length > 125 && length < 129 && n[i + 2] > 128)
      assert.equal(o[i + 2] > 0, name === 'bronze')
      kinds.add(o[i + 1])
    }
    assert.ok(kinds.size > 8)
  }
  const volume = combustion()
  assert.equal(volume.image.depth, 64)
  assert.equal(volume.wrapR, THREE.RepeatWrapping)
  assert.equal(volume.format, THREE.RGBAFormat)
  assert.equal(volume.image.data!.length, 4 * 64 ** 3)
  assert.equal(volume, combustion())
  const smoke = smokeMap()
  assert.equal(smoke.image.data![3], 0)
  assert.ok(smoke.image.data!.some((a, i) => i % 4 === 3 && a > 150))
})

test('loose pennants fade just before crossing the eye, independently of the pickup type', () => {
  const foot = { x: 0, y: 0, z: 0 },
    eye = { x: 0, y: 1.57, z: 0 }
  const values = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 25, 120].map((z) =>
    looseFlagOpacity({ ...eye, z }, foot),
  )
  assert.deepEqual(values.slice(0, 4), [0, 0, 0, 0])
  assert.ok(values.slice(4, 8).every((a, i) => a > values[i + 3] && a < 1))
  assert.deepEqual(values.slice(8), [1, 1, 1, 1])
  assert.equal(looseFlagOpacity({ ...eye, y: 8 }, foot), 1)
})

test('pickup rings share one GPU allocation, follow ramp grade and reset after the last signal', () => {
  const ramp = blockSchema.parse({ at: [0, 0], size: [12, 20], kind: 'ramp', height: 6, yaw: 90 })
  const { g } = game({}, { blocks: [ramp] })
  const rings = new Rings(g.map)
  const { mesh } = rings
  const data = mesh.instanceMatrix.array
  const add = () => rings.add({ x: 0, y: 3, z: 0 }, '#ff0000', 3.6, 0.39)
  add()
  assert.equal(mesh.count, 1)
  assert.ok(Math.abs(data[8] - 0.3) < 1e-5)
  assert.ok(Math.abs(data[9]) < 1e-5)
  assert.ok(data[4] > 1 && data[5] === 0 && data[6] === 0)
  rings.update(0.26)
  for (let i = 0; i < 230; i++) add()
  assert.equal(mesh.count, mesh.instanceMatrix.count)
  rings.update(0.13)
  assert.ok(mesh.count > 0)
  rings.update(0.27)
  assert.equal(mesh.count, 0)
  add()
  assert.equal(mesh.count, 1)
  assert.equal(data, mesh.instanceMatrix.array)
  assert.equal(data[10], 0)
  assert.ok(mesh.material.forceSinglePass)
  mesh.geometry.dispose()
  mesh.material.dispose()
  mesh.dispose()
})

test('a cockpit stays clear of moving debris of every size without moving the camera or the pieces', () => {
  const eye = { x: 5, y: 1.57, z: -9 }
  for (const radius of [0.05, 0.4, 1.35, 2.7, 4.1]) {
    const min = radius + 0.76
    let last = 0
    for (let i = 0; i < 200; i++) {
      const d = i * 0.05
      const center = { x: 5 + 0.6 * d, y: 1.57 + 0.8 * d, z: -9 }
      const k = debrisScale(eye, center, radius)
      assert(k >= last && k <= 1)
      assert(k - last < 0.06)
      if (d < min - 1e-6) assert.equal(k, 0)
      if (k) assert.ok(d - k * radius > 0.75)
      if (d > radius + 2.05) assert.equal(k, 1)
      assert.equal(debrisScale(undefined, center, radius), 1)
      last = k
    }
  }
  assert.deepEqual(eye, { x: 5, y: 1.57, z: -9 })
})
test('AA fallback preserves explicit opt out, with increased ray count and reach on Ultra', () => {
  const { prefs, plan, gpu } = config()
  assert.equal(plan().aaLabel, '4× MSAA')
  prefs.antialias = 'fxaa'
  assert.ok(plan().fxaa && !plan().samples)
  prefs.antialias = 'msaa'
  gpu.samples = 0
  assert.ok(plan().fxaa)
  gpu.hdr = false
  assert.equal(plan().colorSamples, 4)
  prefs.antialias = 'off'
  assert.ok(!plan().fxaa && !plan().colorSamples && !plan().samples)
  gpu.hdr = true
  const baseline = plan()
  prefs.quality = 'ultra'
  assert.ok(plan().specularRays > baseline.specularRays && plan().diffuseRays > baseline.diffuseRays)
  assert.ok(plan().rayReach > baseline.rayReach)
})
test('a through-shot generates a single wall entry even when both samples are outside', () => {
  const { g, a } = game({}, { blocks: [blockSchema.parse({ at: [0, 0], size: [12, 1], height: 4 })] })
  equip(g, a, 'super-bullet')
  g.combat.fire(a)
  const q = g.frame.shots[0],
    glint = new EntryFlashes()
  const track = (z: number, gate = 0) => {
    q.z = z
    q.gateCd = gate
    q.life -= 0.04
    glint.begin(0.04)
    glint.track(g.map, q, new THREE.Vector3(0, 0, -1), false)
    glint.end()
    return glint.mesh.count
  }
  assert.equal(track(3), 0)
  assert.equal(track(-1), 1)
  assert.equal(track(-5), 1)
  glint.begin(0.5)
  glint.end()
  assert.equal(glint.mesh.count, 0)
  assert.equal(track(3), 0)
  assert.equal(track(-1, 0.25), 0)
})

test('the phase lens follows the drive restriction and honours reduced motion, exit, observer and release', () => {
  const { g, a } = game({}, { blocks: [blockSchema.parse({ at: [0, 0], size: [15, 15], height: 8 })] })
  const phase = new PhaseGlass(g)
  equip(g, a, 'overthruster')
  const update = (reduced = false, roam = false) => {
    phase.update(a, 0.23, reduced, roam)
    return phase.lens.x
  }
  assert.equal(update(), 0)
  a.z = 0
  assert.equal(update(), 1)
  assert.equal(phase.lens.w, 0)
  assert.ok(phase.lens.y > 0)
  assert.ok(phase.mesh.count > 0)
  const v = phase.mesh.instanceMatrix.version
  for (let i = 0; i < phase.mesh.count; i++) {
    const matrix = new THREE.Matrix4()
    phase.mesh.getMatrixAt(i, matrix)
    const { x, y, z } = new THREE.Vector3().setFromMatrixPosition(matrix)
    assert.ok(Math.abs(x) <= 7.5 && Math.abs(z) <= 7.5 && y >= 0 && y <= 8)
  }
  assert.equal(update(), 1)
  assert.ok(phase.mesh.instanceMatrix.version > v)
  assert.equal(update(true), 1)
  assert.equal(phase.mesh.count, 0)
  assert.equal(phase.lens.z, 0)
  assert.equal(phase.lens.w, 0)
  assert.equal(update(false, true), 0)
  assert.equal(phase.mesh.count, 0)
  a.z = -10
  assert.equal(update(), 1)
  a.z = -10.51
  assert.equal(update(), 0)
  a.z = 0
  assert.equal(update(), 1)
  g.flags.clear(a)
  assert.equal(update(), 0)
  assert.equal(phase.mesh.count, 0)
  assert.equal(phase.lens.w, 0)
  phase.mesh.dispose()
  phase.mesh.geometry.dispose()
  phase.mesh.material.dispose()
})

test('a negative lens requires the gate shift and resets immediately on exit, spectating or death', () => {
  const { a, g } = game()
  equip(g, a, 'phantom-zone')
  const phase = new PhaseGlass(g)
  const sample = (reduced = false, roam = false) => {
    phase.update(a, 0.05, reduced, roam)
    return phase.lens.w
  }
  assert.equal(sample(), 0)
  a.zoned = true
  assert.equal(sample(), 1)
  assert.equal(phase.lens.x, 0)
  assert.equal(sample(true), 1)
  assert.equal(phase.lens.z, 0)
  assert.equal(sample(false, true), 0)
  a.hp = 0
  assert.equal(sample(), 0)
  a.hp = 1
  assert.equal(sample(), 1)
  a.zoned = false
  assert.equal(sample(), 0)
})
test('wave event, late snapshot and shell shader all use the shooting tank paint', () => {
  for (const team of Object.keys(catalog.teams)) {
    const { g, a } = game()
    a.team = team
    equip(g, a, 'shock-wave')
    g.combat.fire(a)
    const early = new Waves(g),
      late = new Waves(g)
    early.event(g.frame.events.find((e) => e.kind === 'wave')!)
    step(g, 5)
    const paint = new THREE.Color(paletteFor(catalog, team).body)
    for (const w of [early, late]) {
      w.update(g.frame, DT)
      const lens = new WaveOptics()
      assert.ok(lens.bind(w, new THREE.PerspectiveCamera(), false))
      const { x, y, z } = lens.uniforms.tints.value[0]
      assert.deepEqual([x, y, z], paint.toArray())
    }
  }
})

test('Phantom Zone shimmers coherently across detail changes, keeps the pennant and restores normal hulls', () => {
  const hull = new THREE.Group(),
    cloth = new THREE.Group()
  const shell = new THREE.Mesh(),
    pennant = new THREE.Mesh()
  hull.add(shell, cloth)
  cloth.add(pennant)
  shell.castShadow = true
  const original = shell.material,
    flag = pennant.material
  const fx = new PhantomHull('#7755ee', 'rival')
  fx.show(hull, [{ root: cloth }], 3, 0.4, false)
  const ghost = shell.material as THREE.ShaderMaterial
  assert.equal(ghost.transparent, true)
  assert.equal(ghost.depthWrite, false)
  assert.equal(shell.castShadow, false)
  assert.equal(pennant.material, flag)
  const phase = ghost.uniforms.uPhase.value.clone()
  assert.deepEqual(phase.toArray().slice(0, 3), [3, 0.4, 1])
  fx.show(hull, [{ root: cloth }], 5, 0.8, true)
  assert.deepEqual(ghost.uniforms.uPhase.value.toArray(), [5, 0, 0, phase.w])
  fx.hide()
  assert.equal(shell.material, original)
  assert.equal(shell.castShadow, true)
  const other = new PhantomHull('#7755ee', 'rival')
  const detail = new THREE.Group()
  detail.add(shell)
  other.show(detail, [], 2, 0.7, false)
  assert.equal((shell.material as THREE.ShaderMaterial).uniforms.uPhase.value.w, phase.w)
  other.dispose()
  assert.equal(shell.material, original)
  fx.dispose()
})

test('a blue shield pulse follows one tank, respects reduced flash, expires and never follows a respawn', () => {
  const { g, b } = game()
  const pulses = new ShieldFlashes(g)
  const e = {
    kind: 'block' as const,
    who: b.id,
    x: b.x,
    y: b.y,
    z: b.z,
    direction: { x: 0.8, y: 0, z: -0.6 },
  }
  pulses.add(e, false)
  pulses.update(g.frame, 0.04)
  assert.equal(pulses.mesh.count, 1)
  const data = pulses.mesh.instanceMatrix.array
  assert.ok(Math.abs(data[8] - 0.8) < 1e-6)
  assert.equal(data[11], 1)
  b.x += 12
  pulses.update(g.frame, 0.05)
  assert.equal(data[0], b.x)
  pulses.add(e, true)
  pulses.update(g.frame, 0.05)
  assert.equal(pulses.mesh.count, 1)
  assert.ok(data[11] > 0 && data[11] < 0.5)
  b.placement = (b.placement ?? 0) + 1
  pulses.update(g.frame, 0.03)
  assert.equal(pulses.mesh.count, 0)
  pulses.add(e, false)
  pulses.update(g.frame, 0.65)
  assert.equal(pulses.mesh.count, 0)
  release(pulses.mesh)
})
