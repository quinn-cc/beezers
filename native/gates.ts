// Off-screen regressions for both the plain and ray-query pipelines.
import { mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { Mesh, MeshStandardMaterial, PlaneGeometry } from 'three'
import { Scene, saveScreen } from './src/scene.js'
import { gpu, open, emptySurface } from './src/gpu.js'
import { loadCatalog } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { defaultPrefs } from '../src/client/profile.js'
import { lineupFor } from '../src/shared/layout.js'
import { DEG, world } from '../src/shared/geometry.js'
import { initialMotion } from '../src/shared/motion.js'
import { gateView } from '../scripts/graphics/gate-view.js'

const env = process.env
const width = 1280,
  height = 720
function changedPixels(present: Buffer, empty: Buffer) {
  let changed = 0
  for (let y = height / 3; y < height * 0.83; y++)
    for (let x = (width * 0.37) | 0; x < width * 0.63; x++) {
      const k = 4 * (y * width + x)
      if (
        Math.abs(present[k] - empty[k]) +
          Math.abs(present[k + 1] - empty[k + 1]) +
          Math.abs(present[k + 2] - empty[k + 2]) >
        65
      )
        changed++
    }
  return changed
}
const out = resolve(env.VISUAL_OUT ?? 'artifacts/checks/vulkan/gates')
await mkdir(out, { recursive: true })
const cat = loadCatalog().catalog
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
  shadow: 2048,
  vsync: true,
  fullscreen: false,
  hidden: true,
  gpu: env.DEVICE ?? '',
  disableQueries: env.RAYS === '0',
}
const info = open(opts)
try {
  console.log('Running portal tests on', info.device, info.rayQuery ? '(ray queries)' : '(raster)')
  if (env.RAYS === '1') assert.ok(info.rayQuery, 'Run hardware tests on a GPU with ray query support')
  for (const map of ['windward', 'scarwall']) {
    const match = new Match(cat, { ...cat.defaults, map, teams: lineupFor(cat, cat.maps[map]), fill: 0 }, 253)
    const driver = match.add('me', 'Pilot', 'kites', 'comet')
    match.add('rival', 'Second', 'rays', 'osprey')
    const scene = new Scene(match, info, prefs, opts.shadow)
    await scene.ready()
    const capture = async (label: string, off = 0, away = false) => {
      gateView(match.frame, match.map, off, away)
      for (let i = 0; i < 3; i++) {
        const batch = scene.advance(match.frame, driver, 0, height)
        assert.ok(scene.field.gateways.active.length)
        const stats = scene.draw(batch, emptySurface, i === 2)
        assert.ok(stats.drawn)
      }
      return saveScreen(join(out, map + '-' + label + '.png'), width, height)
    }
    const present = await capture('live')
    const empty = await capture('empty', 0, true)
    const changed = changedPixels(present, empty)
    console.log(map, changed, 'changed pixels through the aperture')
    assert.ok(changed > 1200, 'Moving the distant vehicle must change the destination')
    await capture('side', 3)
    driver.yaw += Math.PI
    const batch = scene.advance(match.frame, driver, 0, height)
    scene.draw(batch, emptySurface)
    assert.equal(
      scene.field.gateways.active.some((v) => v.entry === match.map.gates[0][0]),
      false,
    )
    scene.dispose()
  }
  // Apocalypse has a gate that exits on its own front side. With the same
  // camera and no rivals, the hull should disappear only when cloaked.
  const map = cat.maps.apocalypse
  const match = new Match(cat, { ...cat.defaults, map: map.id, teams: lineupFor(cat, map), fill: 0 }, 253)
  const gate = match.map.gates.flat().find((g) => g.loop && g.exit === 'front')!
  const driver = match.add('me', 'Pilot', 'kites', 'comet')
  Object.assign(driver, initialMotion({ ...world(0, 10, gate), y: gate.floor ?? 0 }, gate.yaw * DEG))
  driver.protected = 0
  match.frame.pickups = []
  match.frame.stage = 'play'
  const scene = new Scene(match, info, prefs, opts.shadow)
  await scene.ready()
  const { field } = scene
  const capture = async (label: string, flag: string) => {
    driver.flag = flag
    const batch = scene.advance(match.frame, driver, 0, height)
    const view = field.gateways.active.find((v) => v.entry === gate)
    assert.ok(view?.frustum.containsPoint(field.camera.position))
    assert.equal(field.tanks.get(driver.id)!.root.visible, false, 'The cockpit must stay clear')
    assert.equal(field.reflectionOnly, flag === 'cloaking' ? undefined : field.tanks.get(driver.id))
    assert.ok(scene.draw(batch, emptySurface, true).drawn)
    if (info.rayQuery) assert.equal(gpu.info().rayInstances, flag === 'cloaking' ? 1 : 2)
    return saveScreen(join(out, 'apocalypse-' + label + '.png'), width, height)
  }
  const present = await capture('driver', '')
  const cloaked = await capture('cloaked', 'cloaking')
  const changed = changedPixels(present, cloaked)
  console.log('apocalypse', changed, 'changed driver pixels through the loop')
  assert.ok(changed > 1200, 'The loop must show the live driver and hide the cloaked one')
  driver.flag = 'laser'
  scene.advance(match.frame, driver, 0.25, height)
  assert.equal(field.reflectionOnly?.rayVariant, driver.model + '/laser')
  driver.hp = 0
  scene.advance(match.frame, driver, 0, height)
  assert.equal(field.reflectionOnly, undefined)
  driver.hp = 1
  field.roam = { x: driver.x, y: 12, z: driver.z, yaw: 0, pitch: -0.5, zoom: 1 }
  scene.advance(match.frame, driver, 0, height)
  assert.equal(field.reflectionOnly, undefined)
  assert.equal(field.tanks.get(driver.id)!.root.visible, true)
  scene.dispose()
  if (info.rayQuery) {
    // Isolate a real window reflection with just one moving instance and no
    // static ray geometry. Prime both Vulkan frame slots, then move parallel
    // to the glass. A stale instance tree leaves the reflection behind.
    const mirror = new Scene(match, info, prefs, opts.shadow)
    await mirror.ready()
    mirror.field.traceWorld.traverse((object) => {
      object.userData.trace = false
    })
    const glass = new Mesh(
      new PlaneGeometry(100, 20),
      new MeshStandardMaterial({ name: 'Hand-set glass', roughness: 0.05, metalness: 1 }),
    )
    glass.position.set(0, 152, -6)
    mirror.field.scene.add(glass)
    const windowView = async (x: number, flag: string, label?: string) => {
      Object.assign(driver, initialMotion({ x, y: 150, z: 0 }, 0), { flag })
      const batch = mirror.advance(match.frame, driver, 0, height)
      assert.ok(mirror.draw(batch, emptySurface, !!label).drawn)
      assert.equal(gpu.info().rayInstances, flag ? 0 : 1)
      if (label) return saveScreen(join(out, 'window-' + label + '.png'), width, height)
    }
    await windowView(-20, '')
    const left = (await windowView(-20, '', 'left'))!
    const right = (await windowView(20, '', 'right'))!
    const empty = (await windowView(20, 'cloaking', 'cloaked'))!
    const before = changedPixels(left, empty)
    const after = changedPixels(right, empty)
    console.log('window', before, after, 'reflected pixels before and after moving')
    assert.ok(before > 1200 && after > 0.9 * before, 'The mirror must track the moving driver')
    mirror.dispose()
  }
  assert.equal(gpu.info().warnings, 0)
  assert.equal(gpu.info().errors, 0)
} finally {
  gpu.close()
}
