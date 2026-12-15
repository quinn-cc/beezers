// GPU regression for the real offscreen menu composite. Check both
// frame slots, a stream of changed panels, and invalidation on resume.
import './src/platform.js'
import assert from 'node:assert/strict'
import { loadCatalog } from '../src/server/catalog.js'
import { defaultPrefs } from '../src/client/profile.js'
import { gpu, open, emptySurface } from './src/gpu.js'
import { Terrace } from './src/garage.js'
const width = Number(process.env.WIDTH ?? 1280),
  height = Number(process.env.HEIGHT ?? 720)
const info = open({
  width,
  height,
  offscreen: true,
  hidden: true,
  fullscreen: false,
  vsync: true,
  shadow: Number(process.env.SHADOW ?? 1536),
  samples: 4,
  gpu: process.env.DEVICE ?? '',
  validate: process.env.VALIDATE !== '0',
  disableQueries: process.env.RAYS === '0',
})
const { catalog } = loadCatalog()
const prefs = defaultPrefs(catalog)
const deck = new Terrace(catalog, prefs)
try {
  await deck.ready()
  const overlay = { width, height, pixels: new Uint8Array(width * height * 4), serial: 1 }
  const draw = (still: boolean, capture = true, menu: typeof emptySurface = overlay) =>
    deck.draw(width, height, 1 / 60, false, menu, capture, still)
  const snap = () => Buffer.from(gpu.capture())
  const first = draw(false)
  assert.ok(first.drawn && first.calls > 1)
  const start = snap()
  for (let k = 0; k < 4; k++) {
    assert.equal(draw(true).calls, 1)
    assert.ok(start.equals(snap()), 'the static scene must match pixel for pixel, frame ' + k)
  }
  for (let j = 0; j < 8; j++) {
    overlay.pixels.fill(0)
    const row = 32 + j * 18
    overlay.pixels.fill(255, row * width * 4, (row + 6) * width * 4)
    overlay.serial++
    assert.equal(draw(true).calls, 1)
    const changed = snap()
    assert.ok(!changed.equals(start))
    const a = width * row * 4,
      b = a + 6 * width * 4
    assert.ok(changed.subarray(a, b).every((v) => v === 255))
    assert.ok(changed.subarray(0, a).equals(start.subarray(0, a)))
    assert.ok(changed.subarray(b).equals(start.subarray(b)))
  }
  assert.equal(draw(true, true, emptySurface).calls, 1)
  assert.ok(start.equals(snap()), 'removing the overlay restores the frozen frame')
  prefs.team = Object.keys(catalog.teams).find((t) => t !== prefs.team)!
  assert.ok(draw(true, true, emptySurface).calls > 1)
  const repaint = snap()
  assert.ok(!start.equals(repaint), 'team paint invalidates the background')
  assert.equal(draw(true, true, emptySurface).calls, 1)
  assert.ok(repaint.equals(snap()))
  assert.ok(draw(false, true, emptySurface).calls > 1, 'animation resumes immediately')
  const frames = Number(process.env.FRAMES ?? 80)
  for (const still of [false, true]) {
    const values = [],
      costs = []
    for (let i = -12; i < frames; i++) {
      const tick = performance.now()
      if (i >= 0) {
        overlay.pixels[((i * width + 27) % (width * height)) * 4 + 3] ^= 255
        overlay.serial++
      }
      const result = draw(still, false)
      if (i >= 0) {
        assert.ok(still ? result.calls === 1 : result.calls > 1)
        values.push(result.total)
        costs.push(performance.now() - tick)
      }
    }
    const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length * 0.5)].toFixed(3)
    console.log(
      still ? 'Frozen backdrop' : 'Animated terrace',
      info.device,
      width,
      height,
      frames,
      'GPU ms',
      median(values),
      'submit cycle ms',
      median(costs),
    )
  }
  assert.equal(gpu.info().warnings, 0)
  assert.equal(gpu.info().errors, 0)
  console.log('Both frame slots match the original background and apply changing overlays exactly.')
} finally {
  deck.dispose()
  gpu.close()
}
