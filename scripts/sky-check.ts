import assert from 'node:assert/strict'
import { mkdir, cp, writeFile, readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { createHost } from '../src/server/host.js'
import { loadCatalog } from '../src/server/catalog.js'
import { launchBrowser } from './chromium.js'
import type {} from './graphics/skies.js'

const { catalog } = loadCatalog()
const root = 'artifacts/.sky-check/web'
const directory = 'artifacts/visuals/' + (process.env.LABEL ?? 'skies')
await mkdir(directory, { recursive: true })
await mkdir(root, { recursive: true })
await cp('public/art/sky', root + '/art/sky', { recursive: true })
await cp('public/sky-worker.js', root + '/sky-worker.js')
await build({
  entryPoints: ['scripts/graphics/skies.ts'],
  bundle: true,
  format: 'esm',
  outfile: root + '/sky.js',
})
await writeFile(
  root + '/index.html',
  '<!doctype html><head><link rel="icon" href="data:,"></head><body><script type="module" src="/sky.js"></script>',
)
const host = await createHost({ root })
const browser = await launchBrowser()
const errors: string[] = []
try {
  const page = await browser.newPage()
  let workerCount = 0
  page.on('worker', (worker) => {
    if (new URL(worker.url()).pathname === '/sky-worker.js') workerCount++
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 380))
  })
  const port = await host.listen(0)
  await page.goto('http://127.0.0.1:' + port)
  const rows = []
  const sample = (map: (typeof catalog.maps)[string], full: boolean, collect = false) =>
    page.evaluate(({ map, full, collect }) => window.skyTest(map, full, collect), { map, full, collect })
  for (const full of [true, false]) {
    for (const map of Object.values(catalog.maps)) {
      const { shots, ...row } = await sample(map, full, full)
      for (const [name, bytes] of Object.entries(shots))
        await writeFile(directory + '/' + row.map + '-' + name + '.png', Buffer.from(bytes, 'base64'))
      rows.push(row)
      console.log(
        row.map,
        row.width,
        'worst mean',
        Math.max(...row.measured.map((r) => r.mean)),
        'peak',
        Math.max(...row.measured.map((r) => r.peak)),
        'implicit control',
        row.control.mean,
        'textures retained',
        row.leaked,
      )
    }
  }
  await writeFile(directory + '/measurements.json', JSON.stringify(rows, null, 2))
  assert.deepEqual(errors, [])
  for (const [i, row] of rows.entries()) {
    assert.equal(row.width, i < rows.length / 2 ? 8192 : 4096)
    assert.equal(row.error, 0)
    assert.equal(row.leaked, 0)
    assert.ok(row.poles.every((n) => n > 80))
    assert.ok(row.measured.every((r) => r.zero === 0 && r.mean < 1.5))
  }
  // The implicit shader should fail this test on drivers evaluating
  // derivative pairs across the meridian. Some use a different tile order.
  if (process.env.GPU === '1') assert.ok(rows.some((row) => row.control.mean > 3))
  const missing = Object.values(catalog.maps)[0]
  // Simulate a late image, including an interrupted upload. The last
  // partial texture must never become a visible sky or leak on disposal.
  const streamed = await page.evaluate((map) => window.skyTest(map, true, true, true), missing)
  assert.equal(streamed.width, 8192)
  assert.equal(streamed.error, 0)
  assert.equal(streamed.leaked, 0)
  assert.ok(streamed.uploads > 2)
  for (const [name, bytes] of Object.entries(streamed.shots)) {
    const path = directory + '/' + missing.id + '-' + name + '.png'
    assert.ok(
      (await readFile(path)).equals(Buffer.from(bytes, 'base64')),
      'Different pixels after staged upload ' + name,
    )
  }
  console.log('Interrupted, resumed and direct panorama uploads agree.')
  assert.equal(workerCount, 1, 'Reuse the image decoder when switching scenes')
  // Check the alternative loader using the same artwork, including Y
  // orientation. A missing Worker or OffscreenCanvas must still show the sky.
  const bitmap = await page.evaluate(async (map) => {
    const prev = Object.getOwnPropertyDescriptor(window, 'OffscreenCanvas')!
    try {
      Object.defineProperty(window, 'OffscreenCanvas', { value: undefined, configurable: true })
      return await window.skyTest(map, true, true)
    } finally {
      Object.defineProperty(window, 'OffscreenCanvas', prev)
    }
  }, missing)
  assert.equal(bitmap.width, 8192)
  assert.equal(bitmap.error, 0)
  assert.equal(bitmap.leaked, 0)
  assert.ok(bitmap.shots.south === streamed.shots.south, 'Sky without offscreen decoding changed')
  console.log('One decoder worker for all scenes. Direct bitmap fallback matches.')

  await page.route('**/*-8k.webp', async (r) =>
    r.fulfill({ status: 200, contentType: 'image/webp', body: 'broken image' }),
  )
  const backup = await sample(missing, true)
  assert.equal(backup.width, 4096)
  assert.equal(backup.error, 0)
  assert.equal(backup.leaked, 0)
  await page.route('**/*-4k.webp', async (r) =>
    r.fulfill({ status: 200, contentType: 'image/webp', body: 'broken image' }),
  )
  const fallback = await sample(
    { ...missing, style: { ...missing.style, panorama: { texture: 'unavailable-test' } } },
    true,
  )
  assert.equal(fallback.width, 0)
  assert.equal(fallback.error, 0)
  assert.equal(fallback.leaked, 0)
  assert.ok(fallback.measured.every((m) => !m.zero))
  assert.deepEqual(errors, [])
  console.log('4K and atmosphere fallbacks verified.')
} finally {
  await browser.close()
  await host.close()
}
