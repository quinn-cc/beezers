import { spawnDriver } from './spawn.js'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { build } from 'vite'
import { firefox, webkit, type Browser, type Page } from 'playwright'
import { createHost } from '../src/server/host.js'
import { launchBrowser } from './chromium.js'

const engines = (process.env.ENGINES ?? 'chromium').split(',')
const root = 'artifacts/.switch/web'
const out = 'artifacts/visuals/compatibility'
await mkdir(out, { recursive: true })
await build({ logLevel: 'warn', build: { outDir: root } })
const host = await createHost({ root })
const port = await host.listen(0)
const forced = !!process.env.RESET
let failed = 0

async function simulateReset(page: Page) {
  const done = await page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-engine]')!
    const context = canvas.getContext('webgl2')!
    const ext = context.getExtension('WEBGL_lose_context')
    if (!ext) return false
    const stop = new Promise<void>((r) =>
      canvas.addEventListener('webglcontextlost', () => r(), { once: true }),
    )
    const resume = new Promise<void>((r) =>
      canvas.addEventListener('webglcontextrestored', () => r(), { once: true }),
    )
    ext.loseContext()
    await stop
    if (!document.querySelector('.graphics-lost')) throw new Error('Missing context status')
    await new Promise((r) => setTimeout(r, 260))
    ext.restoreContext()
    await resume
    for (let k = 0; k < 10; k++) await new Promise(requestAnimationFrame)
    return !document.querySelector('.graphics-lost') && !context.isContextLost()
  })
  assert.ok(done, 'WebGL context should be restored')
}

async function test(engine: string, browser: Browser) {
  const page = await browser.newPage({
    viewport: { width: 1040, height: 584 },
    deviceScaleFactor: Number(process.env.DENSITY ?? 1.25),
  })
  const errors: string[] = []
  page.setDefaultTimeout(45000)
  page.on('pageerror', (e) => {
    errors.push(String(e))
    console.error(engine, e)
  })
  page.on('console', (m) => {
    if (m.type() === 'warning' && m.text().includes('WebGL')) console.log(m.text().slice(0, 270))
    if (m.type() === 'error' && !m.text().includes('favicon')) {
      errors.push(m.text().slice(0, 1900))
      console.error(engine, errors.at(-1))
    }
  })
  const click = async (name: string) => page.getByRole('button', { name, exact: true }).click()
  const choose = (group: string, name: string) =>
    page.getByRole('group', { name: group, exact: true }).getByRole('button', { name, exact: true }).click()
  const waitFrames = async () =>
    page.evaluate(async () => {
      for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame)
    })
  async function fullResolution(menu = false) {
    const { expected, scene, hud } = await page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-engine]')!
      const gl = canvas.getContext('webgl2')!
      const hud = document.querySelector<HTMLCanvasElement>('canvas.instruments')
      return {
        expected: [innerWidth, innerHeight].map((n) => Math.floor(n * devicePixelRatio)),
        scene: [gl.drawingBufferWidth, gl.drawingBufferHeight],
        hud: hud && [hud.width, hud.height],
      }
    })
    assert.ok(
      scene.every((value, i) => value >= expected[i]),
      `Expected at least ${expected}, got ${scene}`,
    )
    if (!menu) assert.deepEqual(hud, expected)
    console.log(engine, menu ? 'Garage' : 'Match', 'display', expected, 'scene', scene, 'HUD', hud)
  }
  const snap = async (label: string) => {
    await waitFrames()
    const file = out + '/' + engine + '-' + label + '.png'
    const size = (await page.screenshot({ path: file })).byteLength
    assert.ok(size > 65000, label + ' rendered frame should contain the scene')
  }
  const fireMode = async (mode: 'volume' | 'particles') =>
    page.waitForFunction(
      (mode) => document.querySelector<HTMLCanvasElement>('canvas[data-engine]')?.dataset.fire === mode,
      mode,
    )
  const rays = async (on: boolean) =>
    page.waitForFunction((on) => {
      const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-engine]')!
      return canvas.dataset.rayTriangles !== undefined && +canvas.dataset.rayTriangles > 0 === on
    }, on)
  await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Quick Play', exact: true }).waitFor()
  console.log(engine, browser.version(), 'started')
  if (forced && engine === 'chromium') await simulateReset(page)
  await snap('garage')
  await fullResolution(true)
  await click('Settings')
  await click('Graphics')
  const quality = page.getByRole('group', { name: 'Quality', exact: true })
  assert.equal(
    await quality.getByRole('button', { name: 'Low', exact: true }).getAttribute('aria-pressed'),
    'true',
  )
  await choose('Quality', 'Auto')
  await click('Advanced')
  const gpu = await page.getByLabel('Graphics device').innerText()
  const capable = (await page.getByRole('group', { name: 'Ray tracing' }).count()) > 0
  console.log(engine, gpu.replaceAll('\n', ' · '), capable ? 'can trace' : 'raster')
  await click('Done')
  await click('Quick Play')
  await page.getByRole('button', { name: 'Match menu' }).waitFor()
  await spawnDriver(page)
  await page.locator('.countdown').waitFor({ state: 'hidden' })
  const match = Array.from(host.rooms.rooms.values()).find((g) => g.match.humans.length)!.match
  const pilot = match.humans[0]
  await snap('auto')
  await fullResolution()
  await click('Match menu')
  await click('Settings')
  await click('Graphics')
  await click('Advanced')
  await choose('Quality', 'Low')
  await rays(false)
  await fireMode('particles')
  await fullResolution()
  if (engine === 'chromium') {
    // Move to a different pixel density without changing CSS width or height.
    const session = await page.context().newCDPSession(page)
    const size = page.viewportSize()!
    const original = await page.evaluate(() => devicePixelRatio)
    for (const density of [original === 3 ? 1.25 : 3, original]) {
      await session.send('Emulation.setDeviceMetricsOverride', {
        ...size,
        deviceScaleFactor: density,
        mobile: false,
      })
      await waitFrames()
      await fullResolution()
    }
    await session.detach()
  }
  const effect = page.getByRole('switch', { name: 'Raymarched explosions' })
  assert.equal(await effect.count(), 0)
  match.emit('blast', { x: pilot.x, y: pilot.y, z: pilot.z - 12 }, 'test', { team: pilot.team })
  await waitFrames()
  const lowFire = await page.locator('canvas[data-engine]').evaluate((canvas) => {
    const { plumes, fireMarch } = (canvas as HTMLCanvasElement).dataset
    return { plumes, fireMarch }
  })
  assert.deepEqual(lowFire, { plumes: '0', fireMarch: 'off' })
  await choose('Quality', 'Medium')
  await fullResolution()
  await rays(false)
  await fireMode('volume')
  await effect.click()
  await fireMode('particles')
  await waitFrames()
  await effect.click()
  await fireMode('volume')
  await waitFrames()
  await choose('Quality', 'High')
  await waitFrames()
  await fullResolution()
  await choose('Quality', 'Ultra')
  const volume = gpu.includes('HDR lighting')
  if (volume) {
    await fireMode('volume')
    const blur = page.getByRole('slider', { name: 'Motion blur' })
    await blur.press('Home')
    assert.equal(await blur.inputValue(), '0')
    await blur.press('ArrowRight')
    assert.equal(await blur.inputValue(), '0.01')
    const reduced = page.getByRole('switch', { name: 'Reduce motion' })
    await reduced.click()
    await fireMode('volume')
    assert.ok(await page.getByText('Disabled by Reduce motion.').isVisible())
    await reduced.click()
    await fireMode('volume')
  }
  if (capable) {
    await choose('Ray tracing', 'Off')
    await rays(false)
    await choose('Ray tracing', 'On')
    await rays(true)
    await page.getByRole('switch', { name: 'Sun shafts' }).click()
    await page.getByRole('switch', { name: 'Sun shafts' }).click()
  }
  await click('Done')
  await click('Resume')
  if (forced && engine === 'chromium') {
    // Leave a disassembled hull in view while its joint texture is resident.
    const wreck = match.frame.pilots.find((p) => p.id !== pilot.id && p.hp) ?? pilot
    match.emit(
      'blast',
      {
        x: pilot.x + Math.sin(pilot.yaw) * 15,
        y: pilot.y,
        z: pilot.z - Math.cos(pilot.yaw) * 15,
      },
      wreck.id,
      { team: wreck.team, defeat: 'blast' },
    )
    await page.waitForTimeout(220)
    await simulateReset(page)
    await rays(capable)
    console.log(engine, 'garage and match context restored')
  }
  await snap('ultra')
  await fullResolution()
  assert.equal(match.humans[0], pilot, 'preserve the live room and pilot')
  const status = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('canvas[data-engine]')!
    return {
      w: c.width,
      h: c.height,
      rays: c.dataset.rayTriangles,
      fire: c.dataset.fire,
      error: c.getContext('webgl2')!.getError(),
    }
  })
  assert.equal(status.error, 0)
  if (volume) assert.equal(status.fire, 'volume')
  assert.deepEqual(errors, [])
  await click('Match menu')
  await click('Leave match')
  await page.getByRole('button', { name: 'Quick Play', exact: true }).waitFor()
  await waitFrames()
  const finalError = await page.evaluate(() =>
    document.querySelector<HTMLCanvasElement>('canvas[data-engine]')!.getContext('webgl2')!.getError(),
  )
  assert.equal(finalError, 0, 'dispose without errors after switching settings')
  if (engine === 'chromium' && volume) {
    // A partial deployment must fall back gracefully even if the adapter
    // supports the full path. Supply a truncated atlas to the same client.
    let reads = 0
    await page.route('**/art/plume.bin', async (r) => {
      reads++
      await r.fulfill({
        status: 200,
        contentType: 'application/octet-stream',
        body: Buffer.from([31, 139, 8, 0]),
      })
    })
    await page.reload({ waitUntil: 'networkidle' })
    await click('Quick Play')
    await page.getByRole('button', { name: 'Match menu' }).waitFor()
    await spawnDriver(page)
    await page.locator('.countdown').waitFor({ state: 'hidden' })
    await fireMode('volume')
    await rays(capable)
    const room = Array.from(host.rooms.rooms.values()).find((g) => g.match.humans.length)!.match
    const driver = room.humans[0]
    room.emit(
      'blast',
      { x: driver.x + Math.sin(driver.yaw) * 25, y: driver.y, z: driver.z - Math.cos(driver.yaw) * 25 },
      'test',
      { team: driver.team },
    )
    await snap('fallback')
    assert.equal(reads, 1)
    assert.deepEqual(errors, [])
    await click('Match menu')
    await click('Leave match')
    await page.getByRole('button', { name: 'Quick Play', exact: true }).waitFor()
    console.log(engine, 'checked fallback with a truncated volume atlas')
  }
  console.log(engine, 'verified', status)
}
try {
  for (const engine of engines) {
    let browser: Browser | undefined
    try {
      if (engine === 'firefox')
        browser = await firefox.launch({
          headless: true,
          firefoxUserPrefs: { 'webgl.force-enabled': true, 'gfx.webrender.all': true },
          env: { ...process.env, MOZ_WEBRENDER: '1', MOZ_X11_EGL: '1' },
        })
      else if (engine === 'webkit')
        browser = await webkit.launch({
          executablePath: process.env.WEBKIT_BIN,
          headless: true,
          env: { ...process.env, WEBKIT_DISABLE_DMABUF_RENDERER: '1' },
        })
      else if (engine === 'chromium') browser = await launchBrowser()
      else throw Error('Unknown engine ' + engine)
      await test(engine, browser)
    } catch (e) {
      failed++
      console.error(engine, e)
    } finally {
      await browser?.close()
    }
  }
} finally {
  await host.close()
}
assert.equal(failed, 0, 'All requested rendering engines should pass')
