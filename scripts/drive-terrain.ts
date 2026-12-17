// Use the released page and server. Only the harness sets the starting
// position so crossing the ford is repeatable regardless of spawn policy.
import { spawnDriver } from './spawn.js'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { createHost } from '../src/server/host.js'
import { initialMotion, relocate } from '../src/shared/motion.js'
import { pos } from '../src/shared/types.js'
import { launchBrowser } from './chromium.js'

const dir = 'artifacts/checks/terrain'
await mkdir(dir, { recursive: true })
const host = await createHost({ root: 'dist/web' })
const browser = await launchBrowser()
const url = 'http://127.0.0.1:' + (await host.listen(0))
const issues: string[] = []
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  page.on('pageerror', (e) => issues.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') issues.push(m.text())
  })
  await page.goto(url, { waitUntil: 'networkidle' })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Choose mode and map').click()
  await button('Tidal Basin').click()
  const target = button('Play now')
  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [844, 390],
    [1024, 768],
    [1366, 768],
    [1280, 720],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => document.fonts.ready)
    const bounds = await target.boundingBox()
    assert.ok(
      bounds &&
        bounds.x >= 0 &&
        bounds.y >= 0 &&
        bounds.x + bounds.width <= width &&
        bounds.y + bounds.height <= height,
    )
    const stack = page.locator('.quick .stack')
    assert.ok(await stack.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    const layout = await page.locator('.map-cards button').evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect()
        return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]
      }),
    )
    console.log(width, height, layout.flat(), bounds)
    await page.screenshot({ path: dir + '/chooser-' + width + '.png' })
  }
  await target.click()
  await button('Match menu').waitFor()
  await spawnDriver(page)
  await page.locator('.countdown').waitFor({ state: 'hidden' })
  await page.locator('.instruments').waitFor()
  const room = Array.from(host.rooms.rooms.values())[0]
  assert.equal(room.match.map.id, 'estuary')
  const p = room.match.humans[0]
  relocate(p, initialMotion(pos(0, 109)), { protected: 18 })
  await page.waitForTimeout(480)
  await page.keyboard.down('i')
  const until = async (pred: () => boolean) => {
    const end = Date.now() + 5000
    while (!pred()) {
      assert.ok(Date.now() < end, 'driver stopped at ' + p.z)
      await page.waitForTimeout(12)
    }
  }
  await until(() => p.z < 88)
  const rate = room.match.catalog.physics.speed
  assert.ok(Math.abs(p.vz + rate * 0.895) < 0.001)
  await page.screenshot({ path: dir + '/crossing.png' })
  await until(() => p.z < 56)
  await page.keyboard.up('i')
  await until(() => p.vz === 0)
  assert.equal(p.y, 0)
  assert.ok(p.grounded)
  assert.equal(p.pitch, 0)
  await button('Match menu').click()
  await button('Leave match').click()
  await button('Choose mode and map').click()
  await button('Midnight Pass').click()
  await target.click()
  await button('Match menu').waitFor()
  await spawnDriver(page)
  await page.locator('.countdown').waitFor({ state: 'hidden' })
  await page.locator('.instruments').waitFor()
  const night = Array.from(host.rooms.rooms.values()).find((r) => r.match.map.id === 'midnight')!
  assert.ok(night)
  const driver = night.match.humans[0]
  const lamps = async (expected: boolean) => {
    await page
      .locator('canvas[data-driver-lights="' + (expected ? 'on' : 'off') + '"]')
      .waitFor({ state: 'attached', timeout: 8000 })
  }
  // Put the test pilot on the open approach. Use real keyboard input for
  // the entrance and exit so this exercises prediction and rendering too.
  relocate(driver, initialMotion(pos(0, 151)), { protected: 35 })
  await page.waitForTimeout(540)
  await lamps(false)
  await page.keyboard.down('i')
  await until(() => driver.z < 112)
  await page.keyboard.up('i')
  await until(() => driver.vz === 0)
  await lamps(true)
  assert.equal(driver.y, 0)
  await page.screenshot({ path: dir + '/underground.png' })
  if (driver.flag) night.match.flags.clear(driver)
  relocate(driver, initialMotion(pos(22, 53)), { protected: 30 })
  await page.waitForTimeout(480)
  await lamps(true)
  await page.keyboard.down('i')
  await until(() => driver.z < 20)
  await page.keyboard.up('i')
  await until(() => driver.vz === 0)
  await lamps(false)
  await page.screenshot({ path: dir + '/emerge.png' })
  if (driver.flag) night.match.flags.clear(driver)
  relocate(driver, initialMotion(pos(22, 109, 9.5)))
  await page.waitForTimeout(450)
  assert.equal(driver.y, 9.5)
  await lamps(false)
  await page.screenshot({ path: dir + '/overpass.png' })
  console.log(
    'Verified the driver’s lights engage on approach, stay lit under the deck and turn off outside and on top.',
  )
  assert.deepEqual(issues, [])
  console.log(
    'Verified the map chooser at six sizes, entered the shallows, crossed, braked and stayed grounded.',
  )
} finally {
  await browser.close()
  await host.close()
}
