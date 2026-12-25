import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { deflateRawSync } from 'node:zlib'
import { build } from 'esbuild'
import assert from 'node:assert/strict'
import type { Browser } from 'playwright'
import type { DisplayModel } from './showroom.js'

function safeJSON(data: unknown) {
  return JSON.stringify(data).replaceAll('<', '\\u003c')
}
export async function showroom(models: Omit<DisplayModel, 'payload'>[], browser: Browser) {
  const js = (
    await build({
      entryPoints: ['scripts/studio/showroom.ts'],
      bundle: true,
      minify: true,
      target: 'es2022',
      format: 'iife',
      write: false,
    })
  ).outputFiles[0].text
  const css = (await build({ entryPoints: ['scripts/studio/showroom.css'], minify: true, write: false }))
    .outputFiles[0].text
  const data = models.map((model) => ({
    ...model,
    payload: deflateRawSync(readFileSync('artifacts/models/' + model.file), { level: 9 }).toString('base64'),
  }))
  const file = 'artifacts/Beezers-garage.html'
  const resources: Record<string, string> = {
    LOGO_B64: readFileSync('public/beezers.svg', 'base64'),
    CREST_B64: readFileSync('public/crest.svg', 'base64'),
    DISPLAY_B64: readFileSync(
      'node_modules/@fontsource/cinzel/files/cinzel-latin-700-normal.woff2',
      'base64',
    ),
    BODY_B64: readFileSync('node_modules/@fontsource/barlow/files/barlow-latin-600-normal.woff2', 'base64'),
    SHOWROOM_CSS: css,
    FLEET_JSON: safeJSON(data),
    SHOWROOM_JS: js.replace(/<\/script/gi, '<\\/script'),
    NOTICES_JSON: safeJSON([
      'Beezers\n' + readFileSync('LICENSE', 'utf8'),
      ...['three', 'fflate', '@fontsource/barlow', '@fontsource/barlow-condensed', '@fontsource/cinzel'].map(
        (dep) => dep + '\n' + readFileSync('node_modules/' + dep + '/LICENSE', 'utf8'),
      ),
    ]),
  }
  const html = readFileSync('scripts/studio/showroom.html', 'utf8').replace(
    new RegExp(Object.keys(resources).join('|'), 'g'),
    (k) => resources[k],
  )
  writeFileSync(file, html)
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('request', (r) => {
    if (r.url().startsWith('http')) errors.push('External resource ' + r.url())
  })
  try {
    await page.context().setOffline(true)
    await page.goto(pathToFileURL(file).href)
    await page.locator('#viewport[data-model]').waitFor({ timeout: 18000 })
    await page.evaluate(async () => {
      await document.fonts.ready
    })
    await page.waitForTimeout(300)
    await page.screenshot({ path: 'artifacts/checks/garage-desktop.png' })
    const click = async (name: string) => page.getByRole('button', { name, exact: true }).click()
    await click('Drive')
    await click('Pause')
    await click('Play')
    for (const [index, model] of models.entries()) {
      await page.locator('#fleet button').nth(index).click()
      await page.locator('#viewport[data-model="' + model.file + '"]').waitFor({ timeout: 18000 })
      assert.equal(await page.locator('h1').textContent(), model.model)
    }
    await click('Reset camera')
    await click('Idle')
    const pending = page.waitForEvent('download')
    await click('Download GLB')
    const download = await pending
    const selected = models.at(-1)!
    assert.equal(download.suggestedFilename(), selected.file)
    const source = readFileSync('artifacts/models/' + selected.file)
    assert.ok(source.equals(readFileSync(await download.path())), 'Model file changed on download')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(300)
    await page.screenshot({ path: 'artifacts/checks/garage-phone.png' })
    assert.equal(await page.locator('#error').isVisible(), false)
    assert.deepEqual(errors, [])
    console.log(
      file,
      (Buffer.byteLength(html) / 1048576).toFixed(2) +
        ' MiB · Offline navigation, clips and byte-identical GLB download passed.',
    )
  } finally {
    if (errors.length) console.error(errors)
    await page.close()
  }
}
