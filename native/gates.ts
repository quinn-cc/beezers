// Off-screen regressions for both the plain and ray-query pipelines.
import { mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { Scene, saveScreen } from './src/scene.js'
import { gpu, open, emptySurface } from './src/gpu.js'
import { loadCatalog } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { defaultPrefs } from '../src/client/profile.js'
import { lineupFor } from '../src/shared/layout.js'
import { gateView } from '../scripts/graphics/gate-view.js'

const env = process.env
const width = 1280,
  height = 720
const out = resolve(env.VISUAL_OUT ?? 'artifacts/checks/vulkan/gates')
await mkdir(out, { recursive: true })
const cat = loadCatalog().catalog
const prefs = defaultPrefs(cat)
prefs.quality = 'ultra'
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
  assert.equal(gpu.info().warnings, 0)
  assert.equal(gpu.info().errors, 0)
} finally {
  gpu.close()
}
