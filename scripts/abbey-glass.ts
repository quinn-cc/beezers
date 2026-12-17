// Repeated camera regression for depth interference on Ashfall Abbey.
// GPU=1 node --import tsx scripts/abbey-glass.ts
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { launchBrowser } from './chromium.js'

const { outputFiles } = await build({
  entryPoints: ['scripts/graphics/abbey-glass.ts'],
  bundle: true,
  format: 'iife',
  globalName: 'abbey',
  write: false,
})
const browser = await launchBrowser()
try {
  const page = await browser.newPage()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.goto('http://abbey.test/')
  await page.addScriptTag({ content: outputFiles[0].text })
  const results = await page.evaluate(() => {
    const scope = window as unknown as { abbey: typeof import('./graphics/abbey-glass.js') }
    return scope.abbey.measure()
  })
  console.log(results.device)
  console.table(results.tests)
  assert.deepEqual(errors, [])
  for (const { distance, missing, samples, gaps } of results.tests) {
    assert.ok(samples > 200, 'No glass measured at distance ' + distance)
    assert.ok(missing < 0.01, 'Glazing covered by its own wall at distance ' + distance)
    assert.equal(gaps, 0, 'Sky visible through the facade at distance ' + distance)
  }
} finally {
  await browser.close()
}
