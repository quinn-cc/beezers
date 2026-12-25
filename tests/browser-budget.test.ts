import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { defaultPrefs, type Prefs } from '../src/client/profile.js'
import { BrowserBudget } from '../src/client/render/gpu/browser-budget.js'
import { limitedWebGL, renderPlan, type Adapter } from '../src/client/render/gpu/profile.js'
import { Scenery } from '../src/client/render/gpu/scenery.js'
import { catalog } from './fixture.js'

function fixture(quality: Prefs['quality'] = 'auto', partial: Partial<Adapter> = {}) {
  const gpu: Adapter = {
    name: 'test',
    software: false,
    discrete: false,
    hdr: true,
    tracing: true,
    samples: 4,
    colorSamples: 4,
    pressure: 0,
    maxTexture: 16384,
    ...partial,
  }
  const prefs = { ...defaultPrefs(catalog), quality }
  const budget = new BrowserBudget()
  const pixels = 1920 * 1080
  let now = 0
  const plan = () => renderPlan(gpu, prefs)
  const frames = (n: number, ms: number) => {
    let switches = 0
    for (let i = 0; i < n; i++) switches += Number(budget.drawn((now += ms), gpu, prefs, pixels))
    return switches
  }
  budget.resize(gpu, prefs, pixels)
  return { gpu, prefs, plan, budget, frames, pixels }
}

test('Auto recognizes low-end WebGL devices without classifying modern cards by vendor alone', () => {
  for (const name of [
    'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)',
    'Mesa Intel(R) HD Graphics 4000',
    'Adreno (TM) 530',
    'Mali-G52',
  ])
    assert.ok(limitedWebGL(name, true, 16384), name)
  for (const name of ['NVIDIA GeForce RTX 4070', 'Intel Arc A750', 'Apple M2', 'AMD Radeon RX 6800'])
    assert.equal(limitedWebGL(name, true, 16384), false, name)
  assert.ok(limitedWebGL('WebKit WebGL', false, 16384))
  assert.ok(limitedWebGL('WebKit WebGL', true, 4096))
  const { plan, pixels, prefs, gpu, budget } = fixture('auto', { limited: true })
  assert.ok(plan().low && !plan().hdr && !plan().fxaa)
  assert.equal(Math.round(pixels * plan().sceneScale ** 2), 1_200_000)
  prefs.antialias = 'fxaa'
  assert.ok(plan().fxaa)
  prefs.quality = 'high'
  budget.resize(gpu, prefs, pixels)
  assert.ok(plan().high && plan().hdr)
  assert.equal(plan().sceneScale, 1)
})

test('browser downshifts on sustained slow submissions and recovers gradually', () => {
  const { plan, frames, gpu } = fixture()
  assert.ok(!plan().low)
  frames(180, 16)
  for (let i = 0; i < 9; i++) {
    frames(1, 120)
    frames(1, 8200)
    frames(75, 16)
  }
  assert.equal(plan().sceneScale, 1)
  assert.equal(gpu.pressure, 0)
  assert.equal(frames(95, 55), 1)
  const low = plan()
  assert.ok(low.low && !low.tracing && !low.volumes && low.sceneScale < 0.9)
  assert.equal(gpu.pressure, 4)
  frames(400, 16)
  assert.equal(plan().sceneScale, low.sceneScale)
  frames(400, 16)
  assert.ok(plan().sceneScale > low.sceneScale)
  frames(1500, 16)
  assert.equal(plan().sceneScale, 1)
})

test('frame limits, application pauses and explicit quality controls are respected', () => {
  for (const cap of ['half', '30']) {
    const { frames, prefs, plan, budget } = fixture('low')
    if (cap === 'half') prefs.pacing = 'half'
    else prefs.frameCap = 30
    frames(150, 1000 / 30)
    assert.equal(plan().sceneScale, 1)
    budget.pause()
    frames(1, 800)
    frames(200, 1000 / 30)
    assert.equal(plan().sceneScale, 1)
    frames(72, 72)
    assert.ok(plan().sceneScale < 1)
  }
  for (const quality of ['medium', 'high', 'ultra', 'auto'] as const) {
    const { plan, prefs, frames } = fixture(quality)
    if (quality === 'auto') prefs.tracing = 'on'
    frames(120, 100)
    assert.ok(!plan().low)
    assert.equal(plan().sceneScale, 1)
  }
})

test('software rendering caps 3D pixels without shrinking small displays', () => {
  const { plan, budget, prefs, frames, gpu, pixels } = fixture('low', {
    software: true,
    hdr: false,
    tracing: false,
  })
  assert.equal(Math.round(pixels * plan().sceneScale ** 2), 360000)
  frames(160, 83)
  assert.equal(Math.round(pixels * plan().sceneScale ** 2), 640 * 360)
  budget.resize(gpu, prefs, 400 * 240)
  assert.equal(plan().sceneScale, 1)
  budget.reset()
  budget.resize(gpu, prefs, pixels)
  assert.equal(Math.round(pixels * plan().sceneScale ** 2), 360000)
})

test('scenery selects static triangles and instances independently for each view', () => {
  const scene = new T.Group()
  const camera = new T.PerspectiveCamera(55, 1, 0.05, 200)
  const geometry = new T.BufferGeometry()
  const coords: number[] = []
  for (const z of [-45, 45]) for (let j = 0; j < 600; j++) coords.push(-1, 0, z, 1, 0, z, 0, 1, z)
  geometry.setAttribute('position', new T.Float32BufferAttribute(coords, 3))
  const mesh = new T.Mesh(geometry)
  const sharedGeometry = geometry.clone()
  const shared = new T.Mesh(sharedGeometry)
  const posts = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial(), 2)
  posts.userData.staticInstances = true
  posts.setMatrixAt(0, new T.Matrix4().makeTranslation(0, 0, 45))
  posts.setMatrixAt(1, new T.Matrix4().makeTranslation(0, 0, -45))
  scene.add(mesh, shared, shared.clone(), posts)
  const selection = new Scenery(scene)
  const select = (direction: number) => {
    camera.lookAt(0, 0, direction)
    camera.updateMatrixWorld()
    selection.select(camera)
    assert.equal(geometry.drawRange.count, 1800)
    assert.equal(geometry.index!.getX(0), direction < 0 ? 0 : 1800)
    assert.equal(posts.count, 1)
    assert.equal(posts.instanceMatrix.array[14], 45 * direction)
    assert.equal(sharedGeometry.index, null)
    const version = geometry.index!.version
    selection.select(camera)
    assert.equal(geometry.index!.version, version)
  }
  select(-1)
  select(1)
  select(-1)
  camera.lookAt(1, 0, 0)
  camera.updateMatrixWorld()
  selection.select(camera)
  assert.equal(geometry.drawRange.count, 0)
  assert.equal(posts.count, 0)
})
