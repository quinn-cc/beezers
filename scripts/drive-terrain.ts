// Use the released page and server. Only the harness sets the starting
// position so crossing the ford is repeatable regardless of spawn policy.
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { createHost } from '../src/server/host.js'
import { initialMotion } from '../src/shared/motion.js'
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
  await page.locator('.countdown').waitFor({ state: 'hidden' })
  await page.locator('.instruments').waitFor()
  const room = Array.from(host.rooms.rooms.values())[0]
  assert.equal(room.match.map.id, 'estuary')
  const p = room.match.humans[0]
  Object.assign(p, initialMotion(pos(0, 109)), { protected: 18 })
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
  assert.deepEqual(issues, [])
  console.log(
    'Verified the map chooser at six sizes, entered the shallows, crossed, braked and stayed grounded.',
  )
} finally {
  await browser.close()
  await host.close()
}
