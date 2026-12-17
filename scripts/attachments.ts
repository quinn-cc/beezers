import { spawnDriver } from './spawn.js'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { launchBrowser } from './chromium.js'
import { createHost } from '../src/server/host.js'
import { loadCatalog } from '../src/server/catalog.js'
const { catalog } = loadCatalog()
const styles = Object.values(catalog.flags).filter((f) => f.appearance)
const out = 'artifacts/checks/attachments'
await mkdir(out, { recursive: true })
const host = await createHost({ root: 'dist/web' })
const url = 'http://127.0.0.1:' + (await host.listen(0))
const browser = await launchBrowser()
const errors: string[] = []
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (err) => errors.push(err.message))
  page.setDefaultTimeout(21000)
  await page.goto(url)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Garage').click()
  const choose = page.getByRole('combobox', { name: 'Flag preview' })
  await choose.waitFor()
  assert.equal(await choose.locator('option').count(), styles.length + 1)
  const frames = async (count = 3) =>
    page.evaluate(async (n) => {
      while (n-- > 0) await new Promise(requestAnimationFrame)
    }, count)
  await frames(22)
  const { MODEL, STYLE } = process.env
  for (const model of Object.values(catalog.models)) {
    if (MODEL && !MODEL.split(',').includes(model.id)) continue
    await page.locator('.vehicle-grid button').filter({ hasText: model.name }).click()
    await frames(21)
    for (const flag of styles) {
      if (STYLE && !STYLE.split(',').includes(flag.id)) continue
      await choose.selectOption(flag.id)
      await page.waitForTimeout(Math.max(570, 1000 * (flag.appearance?.transition ?? 0) + 122))
      await frames(process.env.GPU === '1' ? 6 : 14)
      await page.screenshot({ path: out + '/' + model.id + '-' + flag.id + '.png' })
    }
    await choose.selectOption('')
    await page.waitForTimeout(525)
    await frames()
    await page.screenshot({ path: out + '/' + model.id + '-base.png' })
    console.log('Fitted', model.name, styles.map((f) => f.code).join(' '))
  }
  const first = styles[0]
  await choose.selectOption(first.id)
  await page.waitForTimeout(580)
  await page.setViewportSize({ width: 390, height: 844 })
  await frames(8)
  await choose.scrollIntoViewIfNeeded()
  await page.screenshot({ path: out + '/phone.png' })
  await button('Done').click()
  await page.setViewportSize({ width: 1280, height: 720 })
  await button('Settings').click()
  const toggle = page.getByLabel('Flag attachments', { exact: true })
  await toggle.click()
  await page.keyboard.press('Escape')
  await button('Quick Play').click()
  await page.locator('.hud').waitFor()
  await spawnDriver(page)
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem('beezers.profile.v3') ?? '{}'))
  assert.equal(state.attachments, false)
  assert.equal(state.previewFlag, first.id)
  const game = Array.from(host.rooms.rooms.values())[0].match
  assert.equal(game.humans[0].flag, '', 'Preview must never equip a live power')
  assert.equal(game.humans[0].model, state.model)
  assert.deepEqual(errors, [])
  console.log('Garage preview, mobile layout, user toggle and separation from the live match passed.')
} finally {
  await browser.close()
  await host.close()
}
