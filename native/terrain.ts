// Compare the exact same views to npm run test:graphics via SCENES.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { Scene, saveScreen } from './src/scene.js'
import { open, gpu } from './src/gpu.js'
import { loadCatalog } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { defaultPrefs } from '../src/client/profile.js'
import { lineupFor } from '../src/shared/layout.js'
import { randomSeed } from '../src/shared/geometry.js'
import {
  terrainView,
  wetViews,
  nightViews,
  abbeyViews,
  crossingViews,
  apocalypseViews,
} from '../scripts/graphics/terrain.js'

const env = process.env
const width = Number(env.WIDTH ?? 1366),
  height = Number(env.HEIGHT ?? Math.round((width * 9) / 16))
const out = resolve(env.VISUAL_OUT ?? 'artifacts/visuals/native-terrain')
await mkdir(out, { recursive: true })
const { catalog } = loadCatalog()
const map = env.MAP ?? 'estuary'
const game = new Match(
  catalog,
  { ...catalog.defaults, map, teams: lineupFor(catalog, catalog.maps[map]), fill: 0, capacity: 24 },
  253,
)
const me = game.add('me', 'Test', 'kites', 'comet')
game.add('rival', 'Rival', game.rules.teams[1], 'osprey')
game.add('friend', 'Friend', 'kites', 'badger')
game.add('other', 'Rook', 'finches', 'bubble')
const prefs = defaultPrefs(catalog)
prefs.quality = env.QUALITY === 'low' ? 'low' : 'ultra'
prefs.tracing = env.RAYS === '0' ? 'off' : 'on'
prefs.motionBlur = 0
const shadow = Number(env.SHADOW ?? 2048)
const info = open({
  width,
  height,
  offscreen: true,
  validate: env.VALIDATE !== '0',
  samples: Number(env.MSAA ?? 4),
  shadow,
  vsync: true,
  fullscreen: false,
  hidden: true,
  gpu: env.DEVICE ?? '',
  disableQueries: env.RAYS === '0',
})
console.log('Vulkan', JSON.stringify(info))
try {
  if (env.RAYS === '1') assert.ok(info.rayQuery)
  const blank = { width: 1, height: 1, pixels: new Uint8Array(4), serial: 1 }
  const scenes =
    env.SCENES?.split(',') ??
    (map === 'midnight'
      ? nightViews
      : map === 'ashfall'
        ? abbeyViews
        : map === 'highcross'
          ? crossingViews
          : map === 'apocalypse'
            ? apocalypseViews
            : wetViews)
  const costs: number[] = []
  for (const name of scenes) {
    Math.random = randomSeed(1937)
    const scene = new Scene(game, info, prefs, shadow)
    await scene.ready()
    const draw = (snap = false) => {
      const packet = scene.advance(game.frame, me, 1 / 60, height)
      const stats = scene.draw(packet, blank, snap)
      assert.ok(stats.drawn)
      if (stats.total > 0) costs.push(stats.total)
    }
    for (let i = -30; i <= 0; i++) {
      terrainView(name, game.frame, i / 60)
      if (i < -3) scene.field.advance(game.frame, me, prefs, 1 / 60, scene.plan, height)
      else draw()
    }
    for (let n = 0; n < Number(env.FRAMES ?? 0); n++) draw()
    draw(true)
    const pixels = await saveScreen(join(out, name + '.png'), width, height)
    assert.ok(
      pixels.some((p, i) => i % 4 !== 3 && p > 68),
      'missing ' + name,
    )
    const lamps = scene.field.headlights
    if (map === 'midnight' && nightViews.some((n) => n === name)) {
      const expected = !['moon', 'pass', 'roof'].includes(name)
      assert.equal(lamps?.driverActive, expected, 'driver lamps on ' + name)
    }
    console.log(
      name,
      'rays',
      gpu.info().rayTriangles,
      'lamp pairs',
      scene.field.headlights?.count,
      'wakes',
      scene.field.lighting.tide?.uniforms.uWakeCount.value,
      'spray',
      scene.field.lighting.tide?.mesh.count,
    )
    scene.dispose()
    assert.equal(gpu.info().rayTriangles, 0)
  }
  assert.equal(gpu.info().warnings, 0)
  assert.equal(gpu.info().errors, 0)
  if (costs.length)
    console.log('GPU median', costs.sort((a, b) => a - b)[Math.floor(costs.length / 2)].toFixed(3), 'ms')
} finally {
  gpu.close()
}
