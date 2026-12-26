import { chooseTeam } from './host-teams.js'
import { spawnDriver } from './spawn.js'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import type { Page } from 'playwright'
import { build } from 'vite'
import { createHost } from '../src/server/host.js'
import { steeringBox } from '../src/client/input.js'
import { supporterTanks, tankPrice } from '../src/shared/garage.js'
import { launchBrowser } from './chromium.js'
import { defineFlag, defineTeam } from '../src/shared/blueprints.js'
import { initialMotion, relocate } from '../src/shared/motion.js'
import { rebounds } from '../src/shared/shots.js'
import { pos } from '../src/shared/types.js'
import { loadCatalog } from '../src/server/catalog.js'
import { expansion } from '../tests/expansion.js'

// Run against the production assets and the real HTTP/WebSocket host. The
// assertions use the authoritative room state for gameplay, and the DOM for
// visible interactions. No test-only endpoints or browser hooks are needed.
const dir = 'artifacts/checks'
await mkdir(dir, { recursive: true })
// Keep page reloads on a live local match independent of the test build.
const root = 'artifacts/.browser/web'
await build({ logLevel: 'warn', build: { outDir: root } })
const browser = await launchBrowser()
const host = await createHost({ root })
const errors: string[] = []
const base = 'http://127.0.0.1:' + (await host.listen(0))
async function until(check: () => boolean, label: string, limit = 12000) {
  const end = Date.now() + limit
  while (!check()) {
    assert.ok(Date.now() < end, 'Timed out waiting for ' + label)
    await new Promise((r) => setTimeout(r, 25))
  }
}
async function open(path = '', width = 1280, height = 720, mobile = false, url = base) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile })
  page.setDefaultTimeout(process.env.GPU === '1' ? 11000 : 35000)
  page.on('pageerror', (err) => errors.push(err.stack ?? err.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /WebGL.*(INVALID|ERROR)/.test(m.text())) errors.push(m.text())
  })
  await page.route('https://beezers.io/api/rooms', async (route) => {
    assert.equal(route.request().headers()['cookie'], undefined)
    await route.fulfill({ json: host.rooms.list(), headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await page.goto(url + '/' + path, { waitUntil: 'networkidle' })
  if (path.includes('?room=')) await page.getByLabel('Room code').waitFor()
  else await page.getByRole('button', { name: 'Quick Play', exact: true }).waitFor()
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  return page
}
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
async function press(p: Page, name: string) {
  await button(p, name).click()
}
// Observe mutations, including transient screens shorter than one video frame.
async function joinScreens(p: Page) {
  const monitor = await p.evaluateHandle(() => {
    const loaders = new Set<Element>()
    const labels = new Set<string>()
    let popup = false
    const observer = new MutationObserver(() => {
      for (const loader of document.querySelectorAll('.arena-loading')) {
        loaders.add(loader)
        labels.add(loader.querySelector('h2')?.textContent ?? '')
      }
      if (document.querySelector('[role="dialog"]')?.textContent?.includes('Joining arena')) popup = true
    })
    observer.observe(document.getElementById('ui')!, { subtree: true, childList: true, characterData: true })
    return () => {
      observer.disconnect()
      return { count: loaders.size, labels: [...labels], popup }
    }
  })
  return async (map: string) => {
    assert.deepEqual(await monitor.evaluate((read) => read()), { count: 1, labels: [map], popup: false })
    await monitor.dispose()
  }
}
async function snap(p: Page, name: string) {
  await p.waitForTimeout(275)
  await p.screenshot({ path: dir + '/' + name + '.png', timeout: 24000 })
}
async function panel(p: Page, title: string) {
  await p.getByRole('dialog', { name: title, exact: true }).waitFor()
}
async function checkFit(p: Page) {
  const overflow = await p
    .locator(
      '.popup, .pop-body, .popup.options .form-list, .key-editor, .guide-list, .garage-list, .hud, .home, .carousel, .tank-caption strong',
    )
    .evaluateAll((nodes) =>
      nodes
        .filter(
          (n) =>
            n.scrollWidth > n.clientWidth + 2 ||
            n.getBoundingClientRect().right > innerWidth + 1 ||
            n.getBoundingClientRect().left < -1,
        )
        .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
    )
  assert.deepEqual(overflow, [])
}
async function leave(p: Page) {
  if (!(await button(p, 'Leave match').isVisible())) await press(p, 'Match menu')
  await press(p, 'Leave match')
  await button(p, 'Quick Play').waitFor()
  await p.locator('.instruments').waitFor({ state: 'detached' })
}
async function play(p: Page, seat: 'driver' | 'observer' | 'practice' = 'driver') {
  await button(p, 'Match menu').waitFor()
  await p.locator('.countdown').waitFor({ state: 'hidden' })
  await p.locator('.instruments').waitFor()
  if (seat === 'driver') await spawnDriver(p)
  else assert.equal(await button(p, 'Spawn').count(), 0)
}
function roomOf(code?: string) {
  const room = code ? host.rooms.rooms.get(code) : Array.from(host.rooms.rooms.values())[0]
  assert.ok(room)
  return room
}
async function noRooms() {
  await until(() => !host.rooms.rooms.size, 'empty roster')
}
async function audio(p: Page) {
  await press(p, 'Settings')
  await press(p, 'Audio')
  await p.getByRole('meter', { name: 'Output level' }).waitFor()
  await p.getByRole('group', { name: 'Sound mode' }).waitFor()
  assert.equal(await p.locator('.custom-sounds, input[type="file"]').count(), 0)
  assert.equal(await p.getByText('Sound library').count(), 0)
  await press(p, 'Done')
}
async function previewTanks(p: Page) {
  const stored = () => p.evaluate(() => localStorage.getItem('beezers.profile.v3'))
  const before = await stored()
  const label = p.locator('.model-name strong')
  assert.equal(await label.textContent(), 'Comet')
  assert.equal(await p.locator('.dots button').count(), supporterTanks.length + 1)
  assert.equal(await p.locator('.tank-price').count(), 0)
  for (const offer of supporterTanks) {
    await press(p, 'Next tank')
    assert.equal(await label.textContent(), offer.name)
    assert.equal(await p.locator('.tank-price').textContent(), tankPrice(offer))
    assert.equal(await p.locator('.tank-price svg').count(), 1)
    assert.equal(await stored(), before)
  }
  await snap(p, 'home-monarch')
  await press(p, 'View Monarch in Garage, locked, $100')
  await p.locator('.vehicle-grid .chosen').filter({ hasText: 'Monarch' }).waitFor()
  await p.locator('.vehicle-grid button').filter({ hasText: 'Comet' }).getByLabel('Equipped').waitFor()
  await press(p, 'Done')
  assert.equal(await label.textContent(), 'Comet')
  assert.equal(await stored(), before)
}
async function lobby(p: Page) {
  await snap(p, 'home')
  const playButton = button(p, 'Quick Play')
  await p.setViewportSize({ width: 1367, height: 769 })
  const label = () =>
    playButton.evaluate((button) => {
      const style = getComputedStyle(button)
      const bounds = button.getBoundingClientRect()
      return {
        size: style.fontSize,
        x: bounds.x,
        width: bounds.width,
        transform: style.transform,
        menu: getComputedStyle(button.closest('.menu')!).transform,
      }
    })
  const rest = await label()
  assert.equal(rest.menu, 'none')
  assert.equal(rest.transform, 'none')
  await playButton.hover()
  await p.waitForTimeout(180)
  assert.deepEqual(await label(), rest, 'Hover must leave the text at its native size and position')
  await p.mouse.down()
  await p.waitForTimeout(180)
  assert.deepEqual(await label(), rest, 'Pressing a menu button must not scale its text')
  await p.mouse.move(1, 1)
  await p.mouse.up()
  await p.setViewportSize({ width: 1280, height: 720 })
  await audio(p)
  await press(p, 'Pilot profile')
  const callsign = p.getByLabel('Guest name')
  await callsign.fill('Cloud Nine')
  await p.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
  assert.equal(await callsign.inputValue(), 'Cloud Nine')
  assert.ok(
    await callsign.evaluate((input) => input === document.activeElement),
    'The dialog must leave focus on the name after typing',
  )
  assert.equal(await button(p, 'Save profile').count(), 0)
  await p.keyboard.press('Escape')
  await previewTanks(p)
  await press(p, 'Garage')
  await press(p, 'Next tank')
  assert.equal(await p.locator('.model-name strong').textContent(), 'Osprey')
  await snap(p, 'garage')
  await press(p, 'Done')
  await press(p, 'Settings')
  await press(p, 'Controls')
  await snap(p, 'keyboard')
  assert.equal(await button(p, 'Jump primary').textContent(), 'Space')
  await press(p, 'Jump primary')
  await p.keyboard.press('Escape')
  await button(p, 'Jump primary').waitFor()
  await press(p, 'Fire primary')
  await p.keyboard.press('t')
  assert.equal(await button(p, 'Fire primary').textContent(), 'T')
  await press(p, 'Spawn / restart primary')
  await p.keyboard.press('q')
  assert.equal(await button(p, 'Drop flag primary').textContent(), 'U')
  await press(p, 'Touch')
  await press(p, 'Gamepad')
  await press(p, 'Graphics')
  await p.getByLabel('Graphics device').waitFor()
  await snap(p, 'graphics')
  const cap = p.getByRole('combobox', { name: 'Frame cap' })
  assert.equal(await cap.inputValue(), '60')
  await cap.selectOption('90')
  await press(p, 'Advanced')
  await p.getByRole('group', { name: 'Frame pacing' }).waitFor()
  await p.getByRole('group', { name: 'Sound mode' }).getByRole('button', { name: 'Regular' }).click()
  const quality = p.getByRole('group', { name: 'Quality' })
  await quality.getByRole('button', { name: 'Medium', exact: true }).click()
  assert.match(await p.getByLabel('Graphics device').innerText(), /Raster lighting/i)
  await quality.getByRole('button', { name: 'Low', exact: true }).click()
  assert.equal(await p.getByRole('switch', { name: 'Bloom' }).count(), 0)
  await quality.getByRole('button', { name: 'Auto', exact: true }).click()
  const rays = p.getByRole('group', { name: 'Ray tracing' })
  if (await rays.count()) {
    await rays.getByRole('button', { name: 'Off' }).click()
    assert.match(await p.getByLabel('Graphics device').innerText(), /Raster lighting/i)
    await rays.getByRole('button', { name: 'Auto' }).click()
    for (const name of ['Bloom', 'Sun shafts', 'Ambient occlusion', 'Dynamic lights']) {
      const item = p.getByRole('switch', { name, exact: true })
      await item.click()
      assert.equal(await item.getAttribute('aria-checked'), 'false')
      await item.click()
    }
  }
  await p.getByRole('switch', { name: 'Reduce motion' }).click()
  assert.equal(await cap.inputValue(), '90')
  await cap.selectOption('60')
  await press(p, 'Audio')
  const soundMode = p.getByRole('group', { name: 'Sound mode' })
  assert.equal(await soundMode.getByRole('button', { name: 'Regular' }).getAttribute('aria-pressed'), 'true')
  await soundMode.getByRole('button', { name: 'Ray-traced' }).click()
  await p.getByRole('switch', { name: 'Sound', exact: true }).click()
  await p.getByRole('switch', { name: 'Sound', exact: true }).click()
  await press(p, 'Gameplay')
  await press(p, 'Far')
  await press(p, 'Done')
  await p.reload({ waitUntil: 'networkidle' })
  await press(p, 'Settings')
  await press(p, 'Controls')
  assert.equal(await button(p, 'Fire primary').textContent(), 'T')
  assert.equal(await button(p, 'Spawn / restart primary').textContent(), 'Q')
  await press(p, 'Defaults')
  await press(p, 'Reset all')
  assert.equal(await button(p, 'Spawn / restart primary').textContent(), 'U')
  await press(p, 'Close')
  assert.match(await button(p, 'Pilot profile').innerText(), /Cloud Nine/)
  assert.equal(await p.locator('.model-name strong').textContent(), 'Comet')
  await press(p, 'Choose mode and map')
  const quick = p.locator('.popup.quick .stack')
  const apoc = button(p, 'Apocalypse')
  await apoc.click()
  assert.equal(await apoc.locator('image').getAttribute('href'), '/art/apocalypse.webp')
  await p.setViewportSize({ width: 1440, height: 900 })
  assert.ok(await quick.evaluate((el) => el.scrollHeight <= el.clientHeight + 1))
  assert.equal(
    await apoc.locator('span').evaluate((label) => {
      const text = document.createRange()
      text.selectNodeContents(label.firstChild!)
      return text.getClientRects().length
    }),
    1,
    'Apocalypse should fit on one line',
  )
  await p.setViewportSize({ width: 1280, height: 720 })
  await press(p, 'Crown Run')
  await press(p, 'Frostfall')
  await press(p, 'Neural')
  assert.ok(
    await quick.evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
    'Quick Play should fit at 720p',
  )
  await snap(p, 'maps')
  await checkFit(p)
  await press(p, 'Save choice')
  assert.match(await button(p, 'Choose mode and map').innerText(), /Frostfall/)
  // Check the outgoing request too. Server-side fallback alone would mask
  // an accidental attempt to equip the locked preview on the client.
  const joinModels: string[] = []
  p.once('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string' || !payload.startsWith('{')) return
      const packet = JSON.parse(payload)
      if (packet.op === 'join') joinModels.push(packet.model)
    })
  })
  await press(p, 'Preview Badger, locked, $10')
  await press(p, 'Quick Play')
  await play(p)
  assert.deepEqual(joinModels, ['comet'])
  const { match: m } = roomOf()
  assert.equal(m.rules.mode, 'crown')
  assert.equal(m.rules.difficulty, 'neural')
  assert.equal(m.rules.ricochet, true)
  assert.equal(m.rules.map, 'frostfall')
  const a = m.humans[0]
  assert.equal(a.name, 'Cloud Nine')
  assert.equal(a.team, 'kites')
  assert.equal(a.model, 'comet')
  const z = a.z,
    firstX = a.x
  assert.equal(roomOf().quick, true)
  await p.keyboard.down('i')
  await p.keyboard.press('e')
  await until(
    () => Math.hypot(a.z - z, a.x - firstX) > 1 && a.fired < 1,
    'keyboard movement and alternate fire',
  )
  await p.keyboard.press('Space')
  await until(() => !a.grounded, 'jump')
  await p.keyboard.up('i')
  await snap(p, 'frostfall')
  assert.equal(await button(p, 'Change view').count(), 0)
  await p.keyboard.press('s')
  await p.locator('.field-roster').waitFor({ state: 'hidden' })
  await p.keyboard.press('s')
  await p.locator('.field-roster').waitFor()
  await p.keyboard.press('c')
  await p.locator('.field-log').waitFor({ state: 'hidden' })
  await p.keyboard.press('c')
  await p.locator('.field-log').waitFor()
  await p.keyboard.press('Shift+r')
  assert.equal(await p.locator('.has-radar').count(), 0)
  await p.keyboard.press('2')
  await p.locator('.has-radar').waitFor()
  await p.keyboard.press('Shift+F2')
  assert.equal(await p.locator('.console-tabs button[aria-pressed=true]').innerText(), 'Chat')
  await p.keyboard.press('Shift+F1')
  await p.keyboard.press('b')
  await snap(p, 'binoculars')
  await p.keyboard.press('b')
  await p.keyboard.press('w')
  assert.equal(await button(p, 'Show flags').count(), 0)
  await p.keyboard.press('Shift+v')
  await press(p, 'Show flags')
  await p.keyboard.press('h')
  await press(p, 'Show flags')
  for (const key of ['y', 'd', 'a', 'a', 'd', 'y']) await p.keyboard.press(key)
  await press(p, 'Scoreboard')
  await panel(p, 'Scoreboard')
  await snap(p, 'scoreboard')
  await p.keyboard.press('Escape')
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  await p.keyboard.press('Escape')
  await panel(p, 'Frostfall')
  await press(p, 'Settings')
  await panel(p, 'Settings')
  const settings = p.locator('.popup.options')
  const positions = async () =>
    Promise.all([
      settings.boundingBox(),
      button(p, 'Gameplay').boundingBox(),
      button(p, 'Done').boundingBox(),
    ])
  const initial = await positions()
  const { width, height } = initial[0]!
  assert.ok(
    width >= 670 && width <= 700 && height >= 580 && height <= 600,
    'Settings at 720p: ' + width + ' × ' + height,
  )
  for (const name of ['Graphics', 'HUD', 'Audio', 'Gameplay']) {
    const tab = button(p, name)
    await tab.click()
    assert.equal(await tab.getAttribute('aria-pressed'), 'true')
    assert.deepEqual(await positions(), initial, 'Settings shifted on ' + name)
    await checkFit(p)
  }
  await snap(p, 'match-settings')
  await press(p, 'Controls')
  await button(p, 'Jump primary').waitFor()
  await checkFit(p)
  await panel(p, 'Settings')
  await p.keyboard.press('Escape')
  await panel(p, 'Frostfall')
  await press(p, 'Resume')
  await leave(p)
  await noRooms()
  console.log('Profile, garage, preferences, map choice, keyboard, match HUD and return passed.')
}
async function multi(p: Page) {
  await press(p, 'Multiplayer')
  const directory = p.getByRole('main', { name: 'Multiplayer' })
  await directory.getByText('Public servers · beezers.io').waitFor()
  await directory.getByText('Windward Isle XL').first().waitFor()
  await press(p, 'Preview Apocalypse')
  await directory.locator('.room-preview image').waitFor()
  assert.equal(await button(p, 'Play online at beezers.io').count(), 0)
  const area = await directory.boundingBox()
  await press(p, 'Join by code')
  await p.getByLabel('Room code').waitFor()
  assert.deepEqual(await directory.boundingBox(), area)
  assert.equal(await button(p, 'LAN & hosts').count(), 0)
  await press(p, 'Host public server')
  await directory.getByText('Get a public IP address').waitFor()
  await press(p, 'Private server')
  await press(p, 'This computer only')
  await p.getByLabel('Map', { exact: true }).selectOption('red-rock')
  const mode = p.getByLabel('Mode', { exact: true })
  await mode.selectOption('capture')
  const allowRogues = p.getByRole('switch', { name: 'Allow Rogues' })
  const wipe = p.getByRole('switch', { name: 'Defenders explode on capture' })
  assert.equal(await allowRogues.isChecked(), false)
  assert.equal(await wipe.isChecked(), true)
  await wipe.click()
  assert.equal(await wipe.isChecked(), false)
  await wipe.click()
  await mode.selectOption('solo')
  assert.equal(await allowRogues.count(), 0)
  assert.equal(await wipe.count(), 0)
  assert.equal(await button(p, 'Create team').count(), 0)
  assert.equal(await p.getByLabel('Limit per team').count(), 0)
  assert.equal(await button(p, 'Create private room').isEnabled(), true)
  assert.equal(await p.locator('.host-form .team-tags span').innerText(), 'Rogue')
  await p.getByLabel('Mode', { exact: true }).selectOption('relay')
  assert.equal(await button(p, 'Create private room').isEnabled(), false)
  await press(p, 'Create team')
  assert.equal(await p.getByLabel('Team name').getAttribute('placeholder'), 'Red Team')
  const colors = p.getByRole('group', { name: 'Team color' }).getByRole('button')
  assert.deepEqual(await colors.allInnerTexts(), ['Red', 'Blue', 'Purple', 'Green'])
  assert.equal(await p.getByLabel('Custom tank color').count(), 0)
  assert.equal(await button(p, 'Country').count(), 0)
  await press(p, 'Add team')
  assert.equal(await button(p, 'Create private room').isEnabled(), false)
  await press(p, 'Create team')
  await p.getByLabel('Team name').fill('Pacific')
  assert.equal(await button(p, 'Red').isEnabled(), false)
  assert.equal(await button(p, 'Blue').getAttribute('aria-pressed'), 'true')
  await checkFit(p)
  await snap(p, 'create-team')
  await press(p, 'Add team')
  await press(p, 'Edit Pacific')
  assert.equal(await button(p, 'Blue').getAttribute('aria-pressed'), 'true')
  await p.getByLabel('Team name').fill('red Team')
  assert.equal(await button(p, 'Save team').isEnabled(), false)
  await p.getByLabel('Team name').fill('Rogue')
  assert.equal(await button(p, 'Save team').isEnabled(), false)
  await p.getByLabel('Team name').fill('Pacific')
  await press(p, 'Save team')
  await mode.selectOption('solo')
  await mode.selectOption('relay')
  assert.ok(await button(p, 'Edit Pacific').isVisible())
  await allowRogues.click()
  await p.getByLabel('Fill with bots to').selectOption('0')
  await p.getByLabel('Player limit').selectOption('4')
  const ricochet = p.getByRole('switch', { name: 'Ricochets' })
  assert.equal(await ricochet.getAttribute('aria-checked'), 'true')
  await ricochet.click()
  assert.equal(await ricochet.getAttribute('aria-checked'), 'false')
  await press(p, 'Boosts only')
  await snap(p, 'private')
  await press(p, 'Create private room')
  await button(p, 'Join Pacific').waitFor()
  await p.locator('.entry-hud .field-teams').waitFor()
  assert.equal(await p.locator('.home, .directory, .hud-buttons').count(), 0)
  await press(p, 'Hide teams')
  assert.ok(await button(p, 'Join Pacific').isHidden())
  await press(p, 'Show teams')
  assert.ok(await button(p, 'Join Rogue').isEnabled())
  await chooseTeam(p)
  await press(p, 'Start match')
  await play(p)
  const room = roomOf(),
    code = room.code,
    m = room.match
  assert.ok(
    room.unlisted &&
      !m.rules.ricochet &&
      m.rules.mode === 'relay' &&
      m.rules.flags === 'boosts' &&
      !m.rules.fill,
  )
  assert.deepEqual(m.rules.teams, ['kites', 'rays'])
  assert.equal(m.rules.rogues, true)
  assert.equal(m.catalog.teams.kites.name, 'Red Team')
  assert.equal(m.catalog.teams.kites.palette, 'coral')
  assert.equal(m.catalog.teams.rays.palette, 'cobalt')
  assert.equal(m.catalog.teams.rays.name, 'Pacific')
  assert.ok(host.rooms.list().every((r) => r.idle))
  await press(p, 'Match menu')
  assert.match(await p.locator('.share').innerText(), new RegExp(code))
  await press(p, 'Resume')
  const friend = await open('?room=' + code, 980, 640)
  const joining = await joinScreens(friend)
  await press(friend, 'Join')
  await friend
    .locator('.entry-hud .field-roster')
    .getByText(m.humans[0].name, { exact: true })
    .first()
    .waitFor()
  assert.equal(m.humans.length, 1)
  await joining(m.map.name)
  await snap(friend, 'choose-team')
  await chooseTeam(friend, 'rays')
  await play(friend)
  const viewer = await open('', 980, 640)
  await press(viewer, 'Multiplayer')
  await press(viewer, 'Join by code')
  await viewer.getByLabel('Room code').fill(code.toLowerCase())
  const watchingEntry = await joinScreens(viewer)
  await press(viewer, 'Join')
  await press(viewer, 'Join as observer')
  await play(viewer, 'observer')
  await watchingEntry(m.map.name)
  assert.equal(room.info().humans, 2)
  assert.equal(room.info().viewers, 1)
  const [left, right] = m.humans
  const watching = (name: string) => viewer.locator('.spectate b').filter({ hasText: name }).waitFor()
  const hud = viewer.getByRole('region', { name: 'Live scoreboard' })
  const rowFor = (name: string) => hud.getByRole('button', { name: 'Observe ' + name, exact: true })
  left.kills = 2
  right.kills = 8
  await watching(right.name)
  assert.equal(await button(viewer, 'Follow leader').getAttribute('aria-pressed'), 'true')
  assert.equal(
    await hud.locator('button.roster-line').first().getAttribute('aria-label'),
    'Observe ' + right.name,
  )
  const observer = hud.locator('.observer-line .callsign')
  await observer.waitFor()
  assert.equal(await observer.innerText(), room.observers()[0].name)
  assert.equal(await observer.evaluate((el) => getComputedStyle(el).color), 'rgb(255, 255, 255)')
  await rowFor(right.name).click()
  left.kills = 11
  await viewer.waitForFunction(
    (name) =>
      document.querySelector('.field-roster button.roster-line')?.getAttribute('aria-label') ===
      'Observe ' + name,
    left.name,
  )
  assert.equal(await viewer.locator('.spectate b').innerText(), right.name)
  await snap(viewer, 'observer-pinned')
  await press(viewer, 'Follow leader')
  await watching(left.name)
  await rowFor(right.name).click()
  await watching(right.name)
  await press(viewer, 'Scoreboard')
  await panel(viewer, 'Scoreboard')
  const sheet = viewer.getByRole('dialog', { name: 'Scoreboard' })
  await sheet.locator('.score-observers').getByText(room.observers()[0].name, { exact: true }).waitFor()
  await snap(viewer, 'observer-table')
  await sheet.getByRole('button', { name: 'Observe ' + left.name, exact: true }).click()
  await watching(left.name)
  await sheet.waitFor({ state: 'hidden' })
  await press(viewer, 'Follow leader')
  const first = await viewer.locator('.spectate b').innerText()
  await press(viewer, 'Next driver')
  assert.notEqual(await viewer.locator('.spectate b').innerText(), first)
  m.flags.equip(left, m.catalog.flags['high-speed'])
  m.flags.clear(left, true)
  for (const page of [p, friend, viewer]) {
    for (const verb of ['grabbed', 'dropped']) {
      const line = page
        .locator('.console-lines')
        .getByText(left.name + ' ' + verb + ' High Speed flag', { exact: true })
      await line.waitFor()
      assert.equal(await line.count(), 1)
    }
  }
  await p.keyboard.press('n')
  const composer = p.getByLabel('Chat message')
  await composer.waitFor()
  assert(
    await composer.evaluate((input) => {
      const box = input.closest('.field-log')?.getBoundingClientRect(),
        rect = input.getBoundingClientRect()
      return !!box && rect.y > box.y && rect.bottom <= box.bottom && rect.bottom > box.bottom - 18
    }),
  )
  await snap(p, 'chat-room')
  const message = 'Blue sky <b>everyone</b>'
  await p.getByLabel('Chat message').fill(message)
  await p.getByLabel('Chat message').press('Enter')
  await Promise.all(
    [friend, viewer].flatMap((page) => [
      page.locator('.console-lines').getByText(message).waitFor(),
      page.locator('.hud-message').filter({ hasText: message }).waitFor(),
    ]),
  )
  assert.equal(await p.locator('.hud-message').filter({ hasText: message }).count(), 0)
  assert.equal(await viewer.locator('.console-lines b b').count(), 0)
  await friend.keyboard.press('.')
  await friend.getByLabel('Message recipient').waitFor()
  const chat = friend.getByLabel('Chat message')
  await chat.fill('/msg Clo')
  await chat.press('Tab')
  assert.equal(await chat.inputValue(), '/msg "Cloud Nine" ')
  await chat.fill('Private reply')
  await friend.getByLabel('Chat message').press('Enter')
  await p
    .locator('.console-lines')
    .getByText(/Private reply/)
    .waitFor()
  await friend
    .locator('.console-lines')
    .getByText(/Private reply/)
    .waitFor()
  assert.equal(await viewer.getByText(/Private reply/).count(), 0)
  await viewer.keyboard.press('F7')
  await viewer.locator('.spectate b').filter({ hasText: first }).waitFor()
  await snap(friend, 'relay')
  const guest = await open('?room=' + code, 900, 620)
  await press(guest, 'Join')
  await chooseTeam(guest)
  await play(guest)
  const input = friend.getByLabel('Chat message')
  const target = friend.getByLabel('Message recipient')
  await friend.keyboard.press('m')
  await input.waitFor()
  assert.equal(await friend.locator('.chat-channel').innerText(), 'Team')
  await input.fill('Just our team')
  await input.press('Enter')
  await friend
    .locator('.console-lines')
    .getByText(/Just our team/)
    .waitFor()
  assert.equal(await p.getByText(/Just our team/).count(), 0)
  assert.equal(await viewer.getByText(/Just our team/).count(), 0)
  await friend.keyboard.press('c')
  await friend.locator('.field-log').waitFor({ state: 'detached' })
  await friend.keyboard.press('.')
  await target.waitFor()
  const previous = await target.inputValue()
  await input.fill('Second private reply')
  await input.press('ArrowRight')
  const next = await target.inputValue()
  assert.notEqual(previous, next)
  await input.press('ArrowLeft')
  assert.equal(await target.inputValue(), previous)
  await input.press('ArrowLeft')
  assert.equal(await target.inputValue(), next)
  assert.equal(await input.inputValue(), 'Second private reply')
  await friend.waitForTimeout(675)
  await input.press('Enter')
  await friend.locator('.field-log').waitFor({ state: 'detached' })
  await guest
    .locator('.console-lines')
    .getByText(/Second private reply/)
    .waitFor()
  assert.equal(await p.getByText(/Second private reply/).count(), 0)
  assert.equal(await viewer.getByText(/Second private reply/).count(), 0)
  // A different browser's delivery can precede the sender's confirmation.
  // This shortcut remembers acknowledged recipients, even with C toggled off.
  await friend.keyboard.press('c')
  await friend
    .locator('.console-lines')
    .getByText(/Second private reply/)
    .waitFor()
  await friend.keyboard.press('c')
  await friend.locator('.field-log').waitFor({ state: 'detached' })
  await friend.keyboard.press('.')
  assert.equal(await target.inputValue(), next)
  await input.press('ArrowRight')
  await input.press('Escape')
  await friend.keyboard.press('.')
  assert.equal(await target.inputValue(), next)
  await input.fill('Abandoned draft')
  await leave(guest)
  await guest.close()
  await friend.locator('option:disabled', { hasText: 'Player left' }).waitFor({ state: 'attached' })
  await input.press('Enter')
  assert.equal(await input.inputValue(), 'Abandoned draft')
  await input.press('ArrowRight')
  assert.equal(await target.inputValue(), previous)
  await input.press('Escape')
  await friend.keyboard.press('c')
  await friend.locator('.field-log').waitFor()
  assert.equal(await p.getByText(/Abandoned draft/).count(), 0)
  await leave(p)
  await leave(friend)
  await viewer.locator('.spectate b').filter({ hasText: 'Waiting for drivers' }).waitFor()
  await leave(viewer)
  await Promise.all([friend.close(), viewer.close()])
  await noRooms()
  console.log('Private relay, invited driver, room code, public chat, observer controls and cleanup passed.')
}
async function practice(p: Page) {
  await press(p, 'Flag Guide')
  assert.equal(await p.locator('.guide-list article').count(), Object.keys(host.rooms.catalog.flags).length)
  await snap(p, 'flags')
  assert.equal(await p.getByRole('button', { name: 'Sticky', exact: true }).count(), 0)
  assert.equal(Object.values(host.rooms.catalog.flags).filter((f) => f.sticky).length, 0)
  await p.getByLabel('Search flags').fill('beam')
  assert.equal(await p.locator('.guide-list article').count(), 3)
  await press(p, 'Clear search')
  await press(p, 'Drive')
  await p.getByLabel('Search flags').fill('High Speed')
  assert.equal(await p.locator('.guide-list article').count(), 1)
  await press(p, 'Test drive High Speed')
  await play(p, 'practice')
  const room = roomOf()
  assert.equal(room.practice, 'high-speed')
  const me = room.match.humans[0]
  assert.equal(me.flag, 'high-speed')
  await p.locator('.flag-status b').filter({ hasText: /^V$/ }).waitFor()
  room.match.tell?.(me.id, 'Practice notice')
  const result = await p.locator('.hud-message').filter({ hasText: 'Practice notice' }).boundingBox()
  const refill = await p.locator('.refill').boundingBox()
  assert.ok(result && refill && result.y + result.height <= refill.y, 'Refill obscures the private message')
  const size = p.viewportSize()!
  const box = steeringBox(size.width, size.height, 1)
  assert.ok(refill.x > box.x + box.radius, 'Refill overlaps the steering box')
  await p.keyboard.press('q')
  await until(() => !me.flag, 'flag drop')
  await p
    .locator('.console-lines')
    .getByText(me.name + ' dropped High Speed flag', { exact: true })
    .waitFor()
  assert.equal(
    await p
      .locator('.notice')
      .filter({ hasText: /^Flag dropped$/i })
      .count(),
    0,
  )
  await p.keyboard.press('g')
  await until(() => me.flag === 'high-speed', 'practice refill')
  await snap(p, 'high-speed')
  assert.match(await p.locator('.field-roster .mine').innerText(), /\/V/)
  const cx = size.width / 2,
    cy = size.height / 2
  await p.mouse.move(cx, cy - 146)
  await until(() => Math.hypot(me.vx, me.vz) > 36, 'pointer forward')
  await p.mouse.move(cx, cy)
  await until(() => Math.hypot(me.vx, me.vz) < 0.1, 'pointer dead zone')
  await p.mouse.click(cx, cy, { button: 'left' })
  await until(() => me.fired < 1, 'pointer shot')
  await p.mouse.click(cx, cy, { button: 'right' })
  await p.locator('.notice').waitFor()
  await p.mouse.click(cx, cy, { button: 'middle' })
  await until(() => !me.flag, 'middle button drops flag')
  await p.keyboard.press('a')
  await p.keyboard.down('ArrowUp')
  await until(() => Math.abs(Math.hypot(me.vx, me.vz) - 12.5) < 0.01, 'half speed')
  await p.keyboard.up('ArrowUp')
  await p.keyboard.press('a')
  await leave(p)
  await noRooms()
  console.log('Guide search, practice, drop and refill passed.')
}
async function rayPractice() {
  const p = await open('', 1440, 810)
  for (const id of ['laser', 'thief']) {
    const power = host.rooms.catalog.flags[id]
    await press(p, 'Flag Guide')
    await p.getByLabel('Search flags').fill('beam')
    await press(p, 'Test drive ' + power.name)
    await play(p, 'practice')
    await p.mouse.move(720, 405)
    const { match: g } = roomOf()
    const me = g.humans[0]
    const partner = g.frame.pilots.find((q) => g.lesson?.resting(q))
    assert.ok(partner?.bot)
    assert.equal(partner.flag, power.practice?.carry ?? '')
    const charges = partner.shield
    await p
      .locator('.console-lines')
      .getByText(/waits ahead/)
      .waitFor()
    await p.keyboard.press('f')
    if (id === 'laser') {
      await until(() => !partner.hp && me.kills === 1, 'practice laser')
      assert.equal(me.hp, 1)
      const line = p
        .locator('.console-lines')
        .getByText(partner.name + ' got shot by ' + me.name, { exact: true })
      await line.waitFor()
      assert.equal(await line.count(), 1)
    } else {
      assert.equal(charges, 3)
      await until(() => me.shield === charges && !partner.flag, 'practice transfer')
      await p.locator('.flag-hits[aria-label="3 shield hits left"]').waitFor()
      assert.equal(partner.hp, 1)
    }
    await snap(p, 'ray-' + id)
    const yaw = me.yaw
    await p.keyboard.press('q')
    await until(() => !me.flag, 'practice drop')
    await p.keyboard.press('g')
    await until(
      () => me.flag === id && g.frame.pilots.some((q) => g.lesson?.resting(q)),
      'practice partner refill',
    )
    assert.equal(me.yaw, yaw)
    await leave(p)
    await noRooms()
  }
  await p.close()
  console.log('Practice rays, visible transfers, knockouts, drop and partner refill passed.')
}
async function phone() {
  const p = await open('', 390, 844, true)
  await snap(p, 'phone-home')
  await p.setViewportSize({ width: 320, height: 568 })
  await button(p, 'Previous tank').tap()
  await checkFit(p)
  await snap(p, 'phone-home-monarch')
  await button(p, 'View Monarch in Garage, locked, $100').tap()
  await p.locator('.vehicle-grid .chosen').filter({ hasText: 'Monarch' }).waitFor()
  await press(p, 'Done')
  assert.equal(await p.locator('.model-name strong').textContent(), 'Comet')
  await p.setViewportSize({ width: 390, height: 844 })
  for (const name of ['Settings', 'Garage', 'Flag Guide', 'Choose mode and map', 'Multiplayer']) {
    await press(p, name)
    await checkFit(p)
    if (name === 'Garage') {
      await snap(p, 'phone-garage')
      await press(p, 'Done')
    } else {
      if (name === 'Flag Guide') {
        assert.match(await p.locator('.guide-top p').innerText(), /tap refill/i)
        await snap(p, 'phone-guide')
      }
      if (name === 'Choose mode and map') {
        await button(p, 'Apocalypse').tap()
        assert.equal(await button(p, 'Apocalypse').getAttribute('aria-pressed'), 'true')
        await checkFit(p)
      }
      if (name === 'Multiplayer') {
        await button(p, 'Preview Apocalypse').tap()
        await p.locator('.room-preview image').waitFor()
        await press(p, 'Private server')
        await press(p, 'This computer only')
        await checkFit(p)
        await press(p, 'Create team')
        await press(p, 'Green')
        await checkFit(p)
        assert.equal(await button(p, 'Green').getAttribute('aria-pressed'), 'true')
        assert.equal(await p.getByLabel('Team name').getAttribute('placeholder'), 'Green Team')
        await snap(p, 'phone-create-team')
        await press(p, 'Add team')
        await checkFit(p)
      }
      await press(p, name === 'Multiplayer' ? 'Back' : 'Close')
    }
  }
  await press(p, 'Quick Play')
  await play(p)
  // Isolate the input sequence from random respawns during a viewport rotation.
  const training = roomOf().match
  assert.ok(training.frame.pilots.some((p) => p.bot))
  training.rules.fill = 0
  for (const bot of training.frame.pilots.filter((p) => p.bot)) training.remove(bot.id)
  // Face open ground at Windward's north edge. A random spawn can face a
  // reflecting building and kill the driver between the fire and jump taps.
  const me = training.humans[0]
  const edge = -training.map.size[1] / 2
  training.flags.clear(me)
  relocate(me, initialMotion(pos(15, edge + 24), 0))
  await checkFit(p)
  await snap(p, 'phone-match')
  await p.setViewportSize({ width: 844, height: 390 })
  await p.waitForTimeout(300)
  const stick = await p.locator('.stick').boundingBox()
  assert.ok(stick)
  const x = stick.x + stick.width / 2,
    y = stick.y + stick.height / 2,
    z = me.z,
    startX = me.x
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x, y - stick.height * 0.4)
  await until(() => Math.hypot(me.z - z, me.x - startX) > 1.5, 'touch stick')
  await p.mouse.up()
  await button(p, 'Fire').tap()
  await until(() => me.fired < 1, 'touch fire')
  await until(
    () =>
      training.frame.shots.some(
        (q) =>
          q.owner === me.id && q.z < edge - 5 && q.bounces === rebounds(undefined, training.rules.ricochet),
      ),
    'touch shot beyond the north boundary',
  )
  await button(p, 'Jump').tap()
  await until(() => !me.grounded, 'touch jump')
  await button(p, 'Identify').tap()
  await p.locator('.notice').waitFor()
  await snap(p, 'phone-landscape')
  await leave(p)
  await p.close()
  await noRooms()
  console.log('Phone layouts, garage, stick, touch fire, identify and jump passed.')
}
async function guideExpansion() {
  const pack = expansion()
  const server = await createHost({ root, content: pack.root })
  try {
    const url = 'http://127.0.0.1:' + (await server.listen(0))
    const p = await open('', 1320, 880, false, url)
    await press(p, 'Choose Glider')
    assert.equal(await p.locator('.model-name strong').textContent(), 'Glider')
    await press(p, 'Multiplayer')
    await press(p, 'Private server')
    await press(p, 'This computer only')
    await p.getByLabel('Map', { exact: true }).selectOption('sundial')
    await press(p, 'Create team')
    await press(p, 'Blue')
    await press(p, 'Add team')
    assert.equal(await button(p, 'Create private room').isEnabled(), false)
    await press(p, 'Create team')
    await press(p, 'Dusk')
    await p.getByLabel('Team name').fill('Dusk Owls')
    await press(p, 'Add team')
    await p.getByRole('switch', { name: 'Random spawns' }).click()
    await p.getByLabel('Fill with bots to').selectOption('0')
    await checkFit(p)
    await snap(p, 'sundial-config')
    await press(p, 'Create private room')
    await chooseTeam(p, 'owls')
    await press(p, 'Start match')
    await play(p)
    const room = Array.from(server.rooms.rooms.values())[0]
    assert.deepEqual(room.match.rules.teams, ['rays', 'owls'])
    const me = room.match.humans[0]
    assert.equal(me.team, 'owls')
    assert.equal(me.model, 'glider')

    // Deliver a standard controller mapping in a hardware-free browser.
    const control = async (drive = 0, held: number[] = []) =>
      p.evaluate(
        ({ drive, held }) => {
          const pad = {
            mapping: 'standard',
            axes: [0, -drive, 0, 0],
            buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: held.includes(i) })),
          }
          Object.defineProperty(navigator, 'getGamepads', {
            configurable: true,
            value: Array.prototype.slice.bind([pad]),
          })
        },
        { drive, held },
      )
    await control(1)
    await until(() => me.flag === 'high-speed', 'controller driving through a custom pickup')
    assert.equal(room.match.catalog.flags['high-speed'].motion.speed, 1.2)
    await control(0, [7])
    await until(() => me.fired < 1, 'controller fire')
    await control(0, [9])
    await panel(p, 'Sundial')
    await control()
    const before = me.seq
    await until(() => me.seq > before + 4, 'release controller Start')
    await control(0, [9])
    await p.getByRole('dialog').waitFor({ state: 'hidden' })
    await control()
    await snap(p, 'sundial')
    await leave(p)
    await p.close()
    await until(() => server.rooms.rooms.size === 0, 'custom host cleanup')
    console.log(
      'Published pack, two-team swaps, custom model, team, palette, flag, map and controller passed.',
    )
  } finally {
    await server.close()
    pack.close()
  }
}
// Launch an isolated host with no shipped IDs. Its one test-only flag draws
// a hollow, warm-colored mark ray, independent of the usual transfer effect.
async function replacementPack() {
  const path = await mkdtemp(join(tmpdir(), 'beezers-pack-'))
  const save = (name: string, value: unknown) => writeFile(join(path, name + '.json'), JSON.stringify(value))
  try {
    const { catalog: c, limits } = loadCatalog()
    const flag = defineFlag(
      {
        id: 'lift',
        code: 'Z9',
        name: 'Test light',
        description: 'Disposable browser fixture.',
        family: 'signal',
        color: '#ff9245',
        duration: 90,
        charges: 2,
      },
      {
        chassis: { shield: 3 },
        shot: { kind: 'beam', effect: 'mark', damage: 0, visual: { core: 'hollow', tint: 'flag' } },
      },
      { shot: { visual: { width: 1.12, seconds: 0.72 } }, audio: { fire: 'hunt', jump: 'flap' } },
    )
    const teams = ['spring', 'autumn']
    await Promise.all(['palettes', 'teams', 'models', 'maps', 'flags'].map((name) => mkdir(join(path, name))))
    for (const [order, id] of teams.entries()) {
      const { team, palette } = defineTeam(
        { id, name: 'Club ' + id, order, code: order ? 'AU' : 'SP', symbol: order ? 'sun' : 'moon' },
        { ...Object.values(c.palettes)[order], id: 'color-' + id, name: id },
      )
      await save('palettes/' + palette.id, palette)
      await save('teams/' + id, team)
    }
    await save('models/probe', { ...Object.values(c.models)[0], id: 'probe', name: 'Test driver' })
    const map = c.maps[c.defaults.map]
    await save('maps/test', {
      ...map,
      id: 'test',
      name: 'Test course',
      pickups: map.pickups.map((p) => ({ ...p, pool: [flag.id] })),
    })
    await save('flags/' + flag.id, flag)
    await save('server', {
      version: 1,
      limits,
      physics: c.physics,
      defaults: { ...c.defaults, teams, map: 'test', fill: 2 },
    })
    const custom = await createHost({ root, content: path })
    try {
      const p = await open('', 1280, 720, false, 'http://127.0.0.1:' + (await custom.listen(0)))
      assert.equal(await p.locator('.model-name strong').textContent(), 'Test driver')
      await press(p, 'Flag Guide')
      assert.equal(await p.locator('.guide-list article').count(), 1)
      assert.equal(await p.locator('.guide .pill').textContent(), '1 power')
      assert.equal(await p.locator('.power-header strong').textContent(), '90s')
      assert.deepEqual(await p.locator('.guide-list .family span').allTextContents(), [
        'Signal',
        '3 hits · 2 uses',
      ])
      await p.setViewportSize({ width: 320, height: 568 })
      await checkFit(p)
      await snap(p, 'custom-guide-phone')
      await p.setViewportSize({ width: 1280, height: 720 })
      await press(p, 'Test drive Test light')
      await play(p, 'practice')
      const { match } = Array.from(custom.rooms.rooms.values())[0]
      const [me] = match.humans
      assert.equal(me.model, 'probe')
      assert.equal(me.flag, 'lift')
      assert.equal(me.team, 'rogue')
      assert.equal(match.map.id, 'test')
      await p.locator('.flag-status b').filter({ hasText: /^Z9$/ }).waitFor()
      await p.locator('.flag-hits[aria-label="3 shield hits left"]').waitFor()
      await p.locator('.flag-uses[aria-label="2 uses left"]').waitFor()
      await p.keyboard.press('f')
      await until(() => me.slots.some((t) => t > 0), 'custom beam')
      await p.locator('.flag-uses[aria-label="1 use left"]').waitFor()
      assert.equal(me.charges, 1)
      assert.equal(match.frame.shots.filter((s) => s.owner === me.id).length, 0)
      assert.match(await p.locator('.field-roster .mine').innerText(), /\/Z9/)
      await snap(p, 'custom-beam')
      await p.setViewportSize({ width: 320, height: 568 })
      await p.locator('.hud.compact-hud').waitFor()
      await checkFit(p)
      await snap(p, 'custom-beam-phone')
      assert.ok(
        await p.locator('.flag-status').evaluate((el) => {
          const timer = document.querySelector('.field-timer')!.getBoundingClientRect()
          return el.getBoundingClientRect().left >= timer.right && el.scrollWidth <= el.clientWidth + 1
        }),
      )
      await p.setViewportSize({ width: 1280, height: 720 })
      await p.locator('.hud:not(.compact-hud)').waitFor()
      await p.keyboard.press('q')
      await until(() => !me.flag, 'custom drop')
      await p.locator('.flag-uses, .flag-hits').first().waitFor({ state: 'detached' })
      await leave(p)
      await p.close()
      console.log(
        'Replaced all flag, team, model, map and palette IDs. Custom beam, HUD, guide and drop passed.',
      )
    } finally {
      await custom.close()
    }
  } finally {
    await rm(path, { recursive: true, force: true })
  }
}
async function hostedGarage() {
  if (!existsSync(root + '/garage.html')) return
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.location().url.slice(0, 130) + ' ' + m.text())
  })
  await page.goto(base + '/garage.html', { waitUntil: 'networkidle' })
  await page.locator('#viewport[data-model]').waitFor()
  await press(page, 'Drive')
  assert.equal(await button(page, 'Drive').getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(350)
  await snap(page, 'hosted-garage')
  await page.close()
  console.log('Optional hosted model gallery loaded under production content policy.')
}
try {
  const main = await open()
  await lobby(main)
  await multi(main)
  await practice(main)
  // Discovery is automatic. Joining is the first navigation to the public host.
  await main.goto(base + '/?multiplayer', { waitUntil: 'networkidle' })
  await main.getByRole('main', { name: 'Multiplayer' }).waitFor()
  await main.route('https://beezers.io/?room=**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<b>Public lobby</b>' }),
  )
  await main.locator('.server-row').filter({ hasText: 'Windward Isle XL' }).click()
  await button(main, 'Join').click()
  await main.waitForURL('https://beezers.io/?room=WINDCT&play=join')
  await main.close()
  await rayPractice()
  await phone()
  await guideExpansion()
  await replacementPack()
  await hostedGarage()
  assert.deepEqual(errors, [])
  console.log('No browser errors. Screenshots in ' + dir)
} catch (e) {
  for (const [i, ctx] of browser.contexts().entries()) {
    const p = ctx.pages()[0]
    if (p && !p.isClosed()) {
      console.error((await p.locator('body').innerText()).slice(0, 600))
      await snap(p, 'failure-' + i).catch(() => {})
    }
  }
  if (errors.length) console.error(errors)
  throw e
} finally {
  await browser.close()
  await host.close()
}
