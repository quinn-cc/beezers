import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { loadCatalog } from '../src/server/catalog.js'
import { supporterTanks, starterModel } from '../src/shared/garage.js'
import { ordered } from '../src/client/profile.js'
import { launchBrowser } from './chromium.js'
import type { preview } from './studio/view.js'
import { showroom } from './studio/page.js'
import type { DisplayModel } from './studio/showroom.js'

type Report = { issues: { numErrors: number; numWarnings: number; messages: unknown[] } }
const validator = createRequire(import.meta.url)('gltf-validator') as {
  validateBytes: (bytes: Uint8Array) => Promise<Report>
}
const { catalog } = loadCatalog()
const models = ordered(catalog.models),
  teams = ordered(catalog.teams)
const dir = 'artifacts/models'
const requested = process.argv[2]
if (requested && !Object.hasOwn(catalog.teams, requested))
  throw new Error('Choose a team ID from content/teams.')
await mkdir(dir, { recursive: true })
const vite = await createServer({
  cacheDir: 'artifacts/.studio-cache',
  server: { host: '127.0.0.1', port: 0, hmr: false },
  appType: 'mpa',
  logLevel: 'error',
  optimizeDeps: {
    include: ['three', 'three/addons/exporters/GLTFExporter.js', 'three/addons/loaders/GLTFLoader.js'],
  },
})
await vite.listen()
try {
  const browser = await launchBrowser()
  try {
    const fleet: Omit<DisplayModel, 'payload'>[] = []
    const dimensions = new Map<string, number[]>()
    const studio = await browser.newPage()
    const base = vite.resolvedUrls!.local[0]
    await studio.route('**/studio.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Studio</title><body></body>' }),
    )
    await studio.goto(base + 'studio.html')
    for (const [i, model] of models.entries()) {
      const team = requested ?? teams[i % teams.length].id
      const filename = model.id + '-' + team
      const path = join(dir, filename + '.glb')
      const [download] = await Promise.all([
        studio.waitForEvent('download'),
        studio.evaluate(
          async ({ catalog, id, team }) => {
            const url = '/scripts/studio/bake.ts'
            const { bake } = await import(url)
            await bake(catalog, id, team)
          },
          { catalog, id: model.id, team },
        ),
      ])
      await download.saveAs(path)
      const bytes = await readFile(path)
      const { issues } = await validator.validateBytes(bytes)
      assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages.slice(0, 6)))
      const view = await browser.newPage({ viewport: { width: 960, height: 720 } })
      const errors: string[] = []
      view.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text().slice(0, 600))
      })
      view.on('pageerror', (err) => errors.push(err.message.slice(0, 600)))
      await view.route('**/studio.html', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><title>Preview</title><body></body>',
        }),
      )
      await view.route('**/preview.glb', (route) => route.fulfill({ contentType: 'model/gltf-binary', path }))
      await view.goto(base + 'studio.html')
      const info: Awaited<ReturnType<typeof preview>> = await view.evaluate(async () => {
        const url = '/scripts/studio/view.ts'
        return (await import(url)).preview('/preview.glb')
      })
      assert.ok(info.count > 0 && info.triangles > 0 && Number.isFinite(info.radius))
      dimensions.set(model.id, info.dimensions)
      assert.deepEqual(
        info.clips.map((clip) => clip.name),
        ['Idle', 'Drive'],
      )
      for (const clip of info.clips) {
        assert.ok(clip.moving > 0 && clip.maxSeam < 0.00001 && clip.seconds === 4, JSON.stringify(clip))
        if (model.parts.some((p) => p.shape === 'mast')) assert.ok(clip.cloth > 0, 'Missing cloth animation')
        if (clip.name === 'Drive' && model.parts.some((p) => p.shape === 'tracks'))
          assert.ok(clip.translated >= 34, 'Missing tread animation')
      }
      assert.deepEqual(errors, [])
      const fullHull =
        model.parts.length > 30 &&
        model.parts.some((p) => p.shape === 'loft') &&
        model.parts.some((p) => p.shape === 'tracks')
      assert.ok(
        info.coverage > (fullHull ? 0.08 : 0.0001),
        filename + ' incomplete preview, coverage ' + info.coverage,
      )
      await writeFile(join(dir, filename + '.png'), Buffer.from(info.png, 'base64'))
      await view.close()
      const livery = catalog.teams[team]
      fleet.push({
        model: model.name,
        number: model.number,
        team: livery.name,
        color: catalog.palettes[livery.palette].body,
        summary: model.summary,
        file: filename + '.glb',
        triangles: info.triangles,
      })
      console.log(
        path,
        Math.round(bytes.length / 1024) + ' KiB',
        info.count + ' meshes',
        info.triangles + ' triangles',
        info.dimensions.map((n) => n.toFixed(3)).join(' × ') + ' m',
        (100 * info.coverage).toFixed(1) + '% preview coverage',
        info.clips.map((c) => c.name + ' ' + c.moving + ' animated nodes').join(' · '),
        issues.numErrors + ' errors',
        issues.numWarnings + ' warnings',
      )
    }
    // Check the actual exported silhouettes as well as the collision tests
    // for the shared chassis. An independent host may omit supporter models.
    const baseline = dimensions.get(starterModel(catalog.models))!
    for (const offer of supporterTanks) {
      const size = dimensions.get(offer.model)
      if (!size) continue
      assert.ok(
        size.every((n, i) => Math.abs(n / baseline[i] - 1) <= 0.1),
        offer.name + ' must stay within 10% of the starter tank on each axis.',
      )
    }
    await mkdir('artifacts/checks', { recursive: true })
    await showroom(fleet, browser)
  } finally {
    await browser.close()
  }
} finally {
  await vite.close()
}
