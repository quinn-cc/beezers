import { spawnDriver } from './spawn.js'
import { addTeams, chooseTeam, localMultiplayer } from './host-teams.js'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { build } from 'vite'
import { launchBrowser } from './chromium.js'
import { createHost } from '../src/server/host.js'
const root = 'artifacts/.command-test/web'
await build({ logLevel: 'warn', build: { outDir: root } })
const browser = await launchBrowser()
const host = await createHost({ root, commands: { ownerPassword: 'testSecret' } })
const url = 'http://127.0.0.1:' + (await host.listen(0))
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const input = page.getByLabel('Chat message')
const errors: string[] = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => {
  if (m.type() === 'error' || /WebGL.*(INVALID|ERROR)/.test(m.text())) errors.push(m.text())
})
page.setDefaultTimeout(process.env.GPU === '1' ? 6500 : 24000)
const button = (name: string) => page.getByRole('button', { name, exact: true })
async function command(line: string, answer?: RegExp) {
  await page.keyboard.press('/')
  await input.waitFor()
  await input.fill(line)
  await input.press('Enter')
  await input.waitFor({ state: 'hidden' })
  if (answer) await page.locator('.console-lines').getByText(answer).last().waitFor()
}
async function snap(name: string) {
  await page.screenshot({ path: 'artifacts/checks/' + name + '.png' })
}
try {
  await page.goto(url, { waitUntil: 'networkidle' })
  await localMultiplayer(page)
  await button('Private server').click()
  await addTeams(page, 4)
  await page.getByLabel('Fill with bots to').selectOption('0')
  await button('Create private room').click()
  await chooseTeam(page)
  await button('Match menu').waitFor()
  await spawnDriver(page)
  const room = [...host.rooms.rooms.values()][0]
  assert.ok(room)
  await page.keyboard.press('o')
  await input.waitFor()
  assert.equal(await input.inputValue(), '/')
  const commandSize = await input.evaluate((node) => getComputedStyle(node).fontSize)
  const suggestionSize = await page
    .locator('.command-items button')
    .first()
    .evaluate((node) => getComputedStyle(node).fontSize)
  const options = page.locator('.command-items button')
  assert.equal(await options.first().getAttribute('aria-setsize'), '84')
  assert.ok((await options.count()) < 20, 'Opening the console rendered all offscreen commands')
  const list = page.locator('.command-items')
  await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await options.nth(83).waitFor({ state: 'attached' })
  assert.ok(await list.evaluate((el) => el.scrollTop > 0))
  await list.evaluate((el) => {
    el.scrollTop = 0
  })
  await page.keyboard.press('ArrowUp')
  await page.locator('.command-items [aria-posinset="84"][aria-selected="true"]').waitFor()
  assert.equal(await options.count(), 84)
  await page.keyboard.press('ArrowDown')
  await page.locator('.command-items [aria-posinset="1"][aria-selected="true"]').waitFor()
  await page.keyboard.press('ArrowDown')
  await snap('commands')
  await input.fill('/lag')
  await input.press('Tab')
  const first = await input.inputValue()
  await input.press('Tab')
  assert.notEqual(await input.inputValue(), first)
  await input.press('Shift+Tab')
  assert.equal(await input.inputValue(), first)
  await input.fill('/lagst')
  await input.press('Tab')
  assert.equal(await input.inputValue(), '/lagstats ')
  await input.press('Enter')
  await page
    .locator('.console-lines')
    .getByText(/ms RTT|timing sample/)
    .last()
    .waitFor()
  const log = page.locator('.console-lines')
  const last = log.getByText(/ms RTT|timing sample/).last()
  await page.keyboard.press('n')
  await input.waitFor()
  await last.waitFor()
  const chatSize = await input.evaluate((node) => getComputedStyle(node).fontSize)
  assert.equal(commandSize, chatSize)
  assert.equal(suggestionSize, chatSize)
  await input.fill('/lag')
  await page.locator('.command-items button').first().waitFor()
  assert.ok(await last.isVisible(), 'typing must keep the existing log visible')
  await snap('commands-and-scroll')
  await input.press('Escape')
  if (await input.isVisible()) await input.press('Escape')
  await input.waitFor({ state: 'hidden' })
  await command('/debug 2', /callbacks|calibrating/)
  await command('/debug 3', /Diagnostics 3/)
  const trace = page.getByLabel('Frame timing history')
  await trace.waitFor()
  if (
    await page.evaluate(
      () =>
        !!document
          .querySelector<HTMLCanvasElement>('[data-engine]')!
          .getContext('webgl2')
          ?.getExtension('EXT_disjoint_timer_query_webgl2'),
    )
  ) {
    await trace.getByText(/GPU [0-9.]+ ms/).waitFor()
  }
  await command('/debug 4', /Diagnostics 4/)
  await trace.getByText(/Correction/).waitFor()
  await trace.getByText(/Rays (on|off) · (Volumes \d|Particles)/).waitFor()
  await page.waitForTimeout(1750)
  await snap('frame-timing')
  await command('/debug 1', /Diagnostics 1/)
  await trace.waitFor({ state: 'hidden' })
  await command('/debug 0', /Diagnostics 0/)
  await page.locator('.field-fps').waitFor({ state: 'hidden' })
  await command('/debug 2', /callbacks|calibrating/)
  await command('/localset showRadar off', /showRadar = false/)
  await command('/diff showRadar', /default true/)
  await command('/localset showRadar on', /showRadar = true/)
  await command('/localset radarSize 30', /radarSize = 30/)
  await snap('radar-full')
  await command('/localset radarSize 0', /radarSize = 0/)
  await snap('radar-min')
  await command('/localset radarSize 8', /radarSize = 8/)
  await command('/bind V up radar', /V · up/)
  await page.keyboard.down('v')
  assert.equal(await page.locator('.has-radar').count(), 1)
  await page.keyboard.up('v')
  await page.locator('.has-radar').waitFor({ state: 'hidden' })
  await page.keyboard.press('v')
  await page.locator('.has-radar').waitFor()
  await command('/set _tankSpeed 23', /_tankSpeed = 23/)
  assert.equal(room.match.catalog.physics.speed, 23)
  await command('/reset _tankSpeed')
  await command('/highlight ready', /Highlighting/)
  await command('/silence Nobody', /Silenced/)
  await command('/unsilence Nobody', /Restored/)
  await command('/retexture', /scene textures/)
  await command('/roampos', /observers only/)
  await command('/forceradar', /observers only/)
  await page.keyboard.press('n')
  await input.fill('/password testSecret')
  assert.equal(await input.getAttribute('type'), 'password')
  await input.press('Enter')
  await page
    .locator('.console-lines')
    .getByText(/Authenticated/)
    .waitFor()
  await page.keyboard.press('n')
  await input.press('ArrowUp')
  assert.notEqual(await input.inputValue(), '/password testSecret')
  await input.press('Escape')
  const me = room.match.humans[0]
  const before = { x: me.x, z: me.z, yaw: me.yaw }
  await page.keyboard.press('/')
  await input.pressSequentially('flaghistory', { delay: 22 })
  assert.equal(await input.inputValue(), '/flaghistory')
  assert.equal(room.match.frame.shots.length, 0)
  assert.deepEqual({ x: me.x, z: me.z, yaw: me.yaw }, before)
  await input.press('Enter')
  for (const [line, file] of [
    ['/savemsgs -s -t timeline', 'timeline.txt'],
    ['/saveworld -o layout', 'layout.obj'],
    ['/saveworld map', 'map.json'],
  ]) {
    const downloaded = page.waitForEvent('download')
    await command(line)
    const item = await downloaded
    assert.equal(item.suggestedFilename(), file)
    const data = await readFile(await item.path(), 'utf8')
    assert.ok(data.length > 100 && !data.includes('testSecret'))
    if (file.endsWith('.json')) assert.ok(!JSON.parse(data).pickups.some((p: object) => 'pool' in p))
    if (file.endsWith('.obj')) assert.match(data, /\nf \d+ \d+ \d+\n/)
  }
  await command('/record file sprint', /Recording started/)
  await page.keyboard.down('i')
  await page.waitForTimeout(500)
  await page.keyboard.up('i')
  await command('/record stop', /Saved sprint/)
  await command('/replay load sprint', /Loaded sprint/)
  await command('/replay loop')
  await page
    .locator('.spectate')
    .getByText(/sprint · loop/)
    .waitFor()
  await command('/roampos 0 -12 10 0 -25 1', /camera moved/)
  await command('/forceradar', /Observer radar/)
  await command('/replay pause')
  await command('/replay stop', /Resumed live/)
  await page.locator('.spectate').waitFor({ state: 'hidden' })
  assert.ok(me.x !== before.x || me.z !== before.z)
  await button('Match menu').click()
  await button('Commands').click()
  await input.waitFor()
  await input.fill('/flag')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 844, height: 390 })
  await page.keyboard.press('o')
  await input.waitFor()
  await snap('commands-mobile')
  assert.ok(
    await page.locator('.command-line').evaluate((e) => {
      const r = e.getBoundingClientRect()
      return r.x >= 0 && r.y >= 0 && r.bottom <= innerHeight && r.right <= innerWidth
    }),
  )
  await page.keyboard.press('Escape')
  await command('/part')
  await button('Quick Play').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Browser command discovery, completion, keyboard isolation, authentication, settings, key-up binding, file exports, replay, mobile layout and return passed.',
  )
} catch (e) {
  await snap('command-error').catch(() => {})
  console.error((await page.locator('body').innerText()).slice(-1300), errors)
  throw e
} finally {
  await browser.close()
  await host.close()
}
