import { spawnDriver } from './spawn.js'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import type { Page } from 'playwright'
import { installedPhone } from './installed-phone.js'
import { launchBrowser } from './chromium.js'
import { addTeams, chooseTeam } from './host-teams.js'
import { createHost } from '../src/server/host.js'

const out = 'artifacts/checks/mods'
await mkdir(out, { recursive: true })
const host = await createHost()
const base = 'http://127.0.0.1:' + (await host.listen(0))
const browser = await launchBrowser()
const errors: string[] = []
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const click = (p: Page, name: string) => button(p, name).click()
const packReads = (p: Page) => p.evaluate(() => Reflect.get(window, 'packReads') as string[])
async function page(mobile = false, pack?: (body: Buffer, url: string) => void, blockStorage = false) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  p.setDefaultTimeout(12000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.addInitScript((blocked) => {
    localStorage.setItem('beezers.profile.v3', JSON.stringify({ quality: 'low', muted: true }))
    if (blocked) Object.defineProperty(window, 'indexedDB', { value: undefined })
    const reads: string[] = []
    Object.assign(window, { packReads: reads })
    const store = IDBObjectStore.prototype
    for (const method of ['get', 'getAll', 'openCursor'] as const) {
      Reflect.set(
        store,
        method,
        new Proxy(store[method], {
          apply(target, table, args) {
            if (table.name === 'packs') reads.push(method === 'get' ? String(args[0]) : method)
            return Reflect.apply(target, table, args)
          },
        }),
      )
    }
  }, blockStorage)
  if (mobile) await installedPhone(p, base, pack)
  else {
    await p.route('https://beezers.io/api/**', async (route) => {
      const url = new URL(route.request().url())
      const response = await p.request.get(base + url.pathname)
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'access-control-allow-origin': '*' },
      })
    })
    await p.goto(base, { waitUntil: 'networkidle' })
  }
  await click(p, 'Multiplayer')
  return p
}
async function snap(p: Page, name: string) {
  await p.waitForTimeout(200)
  await p.screenshot({ path: out + '/' + name + '.png' })
}
async function verifySize(p: Page, key: string) {
  const excess = await p.locator('.directory').evaluate((el) => {
    return Array.from(
      el.querySelectorAll(
        '.room-card,.directory-scroll,.server-tabs,.room-detail,.mod-entry,.world-editor,.world-fields',
      ),
    )
      .filter((e) => e.scrollWidth > e.clientWidth + 2)
      .map((e) => [e.className, e.scrollWidth - e.clientWidth])
  })
  assert.deepEqual(excess, [], key + ' overflow ' + JSON.stringify(excess))
}
async function writePack(p: Page, key: string, raw: string) {
  await p.evaluate(
    ({ key, raw }) =>
      new Promise<void>((ok, fail) => {
        const req = indexedDB.open('beezers-mods', 1)
        req.onupgradeneeded = () => req.result.createObjectStore('packs')
        req.onerror = () => fail(req.error)
        req.onsuccess = () => {
          const tx = req.result.transaction('packs', 'readwrite')
          tx.objectStore('packs').put(new TextEncoder().encode(raw), key)
          tx.oncomplete = () => {
            req.result.close()
            ok()
          }
        }
      }),
    { key, raw },
  )
}
try {
  const web = await page()
  const attempts: string[] = []
  web.on('request', (r) => {
    if (r.url().includes('/api/mods/')) attempts.push(r.url())
  })
  web.on('websocket', (s) => attempts.push(s.url()))
  // Seed an older browser's pack cache. It must not make a room playable.
  const cached = [...host.rooms.lobby.mods.values()].find((m) => m.info.id === 'moonrise')!
  await writePack(web, cached.info.sha256, cached.payload)
  await web.reload({ waitUntil: 'networkidle' })
  await click(web, 'Multiplayer')
  const webNight = web.locator('.server-card').filter({ hasText: 'Night Shift' })
  await webNight.getByText(/App required/).waitFor()
  assert.deepEqual(await packReads(web), [])
  await snap(web, 'browser-lobby')
  const prompt = web.getByRole('dialog', { name: 'Beezers app required' })
  const checkPrompt = async () => {
    await prompt.getByText(/full experience/).waitFor()
    const link = prompt.getByRole('link', { name: 'Download Beezers' })
    assert.equal(await link.getAttribute('href'), 'https://beezers.io/downloads/')
    assert.equal(await link.getAttribute('target'), '_blank')
    assert.equal(await web.getByRole('dialog', { name: 'Download required mods' }).count(), 0)
    assert.deepEqual(attempts, [])
    await prompt.getByRole('button', { name: 'Cancel' }).click()
  }
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
    [320, 640],
    [820, 375],
  ]) {
    await web.setViewportSize({ width, height })
    await webNight.getByRole('button', { name: 'Join', exact: true }).click()
    await prompt.scrollIntoViewIfNeeded()
    await snap(web, 'browser-required-' + width)
    await verifySize(web, 'browser-required-' + width)
    await checkPrompt()
  }
  await web.setViewportSize({ width: 1280, height: 720 })
  await webNight.getByRole('button', { name: 'Join as observer' }).click()
  await checkPrompt()
  await click(web, 'Join by code')
  await web.getByLabel('Room code').fill('LUNAR2')
  await click(web, 'Join')
  await checkPrompt()
  await click(web, 'Private server')
  assert.equal(await web.locator('.select-mods').count(), 0)
  assert.equal(await web.getByLabel('Time limit', { exact: true }).inputValue(), '0')
  assert.equal(await web.getByLabel(/Goal ·/).inputValue(), '0')
  await web.getByLabel('Player limit', { exact: true }).selectOption('40')
  await web.getByLabel('Limit per team').selectOption('20')
  assert.equal(await web.getByLabel('Limit per team').inputValue(), '20')
  await click(web, 'Back')
  await click(web, 'Mod Bank')
  await web.locator('.mod-entry').filter({ hasText: 'Mirage' }).click()
  const stats = web.locator('.mod-detail .mod-settings')
  await stats.getByText('Decoy lifetime', { exact: true }).waitFor()
  assert.match(await stats.innerText(), /Burst duration/)
  assert.equal(await stats.locator('dt').count(), 4)
  assert.equal(await web.locator('.mod-entry button').count(), 0)
  await snap(web, 'browser-bank')
  const requests: string[] = []
  let bad = true
  const p = await page(true, (bytes, url) => {
    requests.push(url)
    if (bad) bytes[bytes.length - 2] ^= 1
  })
  const night = p.locator('.server-card').filter({ hasText: 'Night Shift' })
  await night.waitFor()
  await snap(p, 'public')
  assert.equal(await p.locator('.server-card').count(), 4)
  assert.equal(await p.locator('.server-card').getByText('No bots', { exact: true }).count(), 4)
  assert.equal(await p.locator('.server-card').filter({ hasText: 'No time limit' }).count(), 4)
  await click(p, 'Preview Moonrise Pass')
  await night.getByText('6.5 m/s²').waitFor()
  await night.getByText('Required mods').waitFor()
  await night.locator('.room-settings div').filter({ hasText: 'Bots' }).getByText('Off').waitFor()
  await night.locator('.room-settings').getByText('No time limit').waitFor()
  await snap(p, 'world')
  await verifySize(p, 'preview')
  await night.getByRole('button', { name: 'Join', exact: true }).click()
  const dialog = p.getByRole('dialog', { name: 'Download required mods' })
  await dialog.waitFor()
  assert.equal(requests.length, 0)
  for (const [width, height] of [
    [390, 844],
    [320, 640],
    [820, 375],
  ]) {
    await p.setViewportSize({ width, height })
    await dialog.scrollIntoViewIfNeeded()
    await snap(p, 'confirm-' + width)
    await verifySize(p, 'confirm-' + width)
  }
  await p.setViewportSize({ width: 1280, height: 720 })
  await click(p, 'Cancel')
  assert.equal(requests.length, 0)
  await night.getByRole('button', { name: 'Join', exact: true }).click()
  const confirm = p.getByRole('button', { name: /Download & join/ })
  await confirm.click()
  await night.getByRole('alert').filter({ hasText: 'SHA-256' }).waitFor()
  assert.equal(host.rooms.rooms.size, 0)
  bad = false
  await confirm.click()
  const chooser = p.getByRole('dialog', { name: 'Choose a team' })
  await chooser.waitFor()
  assert.equal(await chooser.locator('.choice-team').count(), 2)
  assert.deepEqual(
    await chooser
      .locator('.choice-team')
      .evaluateAll((buttons) => buttons.map((b) => b.getAttribute('data-team'))),
    ['kites', 'finches'],
  )
  assert.equal(host.rooms.rooms.get('LUNAR2')!.match.frame.pilots.length, 0)
  await snap(p, 'teams')
  await chooseTeam(p, 'finches')
  await button(p, 'Match menu').waitFor()
  await spawnDriver(p)
  assert.equal(await p.locator('.countdown').count(), 0)
  assert.equal(await p.locator('.field-timer strong').count(), 0)
  const lunar = host.rooms.rooms.get('LUNAR2')!
  assert.equal(lunar.match.humans[0].team, 'finches')
  assert.equal(lunar.match.frame.stage, 'play')
  assert.equal(lunar.match.map.id, 'moonrise-pass')
  assert.equal(lunar.match.map.gravity, 6.5)
  assert.equal(requests.length, 2)
  await snap(p, 'moonrise')
  await click(p, 'Match menu')
  await click(p, 'Leave match')
  await button(p, 'Multiplayer').waitFor()
  await p.reload({ waitUntil: 'networkidle' })
  await click(p, 'Mod Bank')
  await p.locator('.mod-bank .mod-entry').filter({ hasText: 'Moonrise' }).click()
  await button(p, 'Uninstall').waitFor()
  assert.equal(requests.length, 2)
  assert.deepEqual(await packReads(p), [], 'Browsing the Mod Bank must not load package bodies')
  await click(p, 'Create world')
  await p.locator('.select-mods summary').filter({ hasText: 'Moonrise' }).waitFor()
  assert.equal(await p.getByLabel('Map', { exact: true }).inputValue(), 'moonrise-pass')
  assert.equal(requests.length, 2, 'Creating a world must reuse a verified installed release')
  assert.deepEqual(await packReads(p), [cached.info.sha256])
  await click(p, 'Back')
  // The index can be stale. A failed local check must not silently download
  // another copy, or let an observer join with a damaged mod.
  await writePack(p, cached.info.sha256, '{}')
  await click(p, 'Multiplayer')
  await night.locator('.mod-status').filter({ hasText: 'Installed' }).waitFor()
  assert.deepEqual(await packReads(p), [cached.info.sha256], 'Room listings only need cached keys')
  await night.getByRole('button', { name: 'Join as observer' }).click()
  await night.getByRole('alert').filter({ hasText: 'missing or damaged' }).waitFor()
  assert.deepEqual(await packReads(p), [cached.info.sha256, cached.info.sha256])
  assert.equal(requests.length, 2)
  await night.getByRole('button', { name: 'Join as observer' }).click()
  await dialog.getByRole('button', { name: /Download & observe/ }).click()
  await button(p, 'Match menu').waitFor()
  assert.equal(requests.length, 3)
  await click(p, 'Match menu')
  await click(p, 'Leave match')
  await button(p, 'Multiplayer').waitFor()
  await click(p, 'Mod Bank')
  await p.locator('.mod-bank .mod-entry').filter({ hasText: 'Moonrise' }).click()
  await click(p, 'Uninstall')
  await button(p, 'Download').waitFor()
  await click(web, 'Create mod')
  const src = web.getByLabel('Mod blueprint')
  const value = JSON.parse(await src.inputValue())
  await src.fill(JSON.stringify({ ...value, script: 'not supported' }))
  assert.equal(await button(web, 'Export JSON').isDisabled(), true)
  await src.fill(JSON.stringify(value, null, 2))
  await click(web, 'Save draft')
  await web.getByText(/Draft saved/).waitFor()
  const downloaded = web.waitForEvent('download')
  await click(web, 'Export JSON')
  assert.match((await downloaded).suggestedFilename(), /skyline.*\.json$/i)
  await snap(web, 'studio')
  await click(p, 'Back')
  await click(p, 'Multiplayer')
  await click(p, 'Private server')
  await p.locator('.select-mods summary').click()
  for (const name of ['Moonrise', 'Tremors', 'Mirage']) {
    const card = p.locator('.select-mods .mod-entry').filter({ hasText: name })
    await card.getByRole('button', { name: 'Download & enable' }).click()
    await card.getByRole('button', { name: 'Remove' }).waitFor()
  }
  await p.locator('.select-mods summary').click()
  await p.getByLabel('Map', { exact: true }).selectOption('moonrise-pass')
  await addTeams(p, 2, true)
  assert.equal(await p.getByLabel('Map', { exact: true }).inputValue(), 'moonrise-pass')
  await p.locator('.select-mods summary').filter({ hasText: 'Moonrise' }).waitFor()
  await p.locator('.world-editor summary').filter({ hasText: 'World settings' }).click()
  await p.getByLabel('Gravity', { exact: true }).fill('6.25')
  await p.getByLabel('Tank speed', { exact: true }).fill('19')
  await p.getByLabel('Limit per team').selectOption('6')
  await p.locator('.flag-editor summary').click()
  const flag = p.getByLabel('Power flag', { exact: true })
  await flag.selectOption('shield')
  await p.getByLabel(/Shield · Hits absorbed/).fill('3')
  await flag.selectOption('wings')
  await p.getByLabel(/Wings · Flaps per jump/).fill('2')
  await flag.selectOption('high-speed')
  await p.getByLabel(/High Speed · Speed multiplier/).fill('2.5')
  await p.locator('[data-pack=tremors] summary').click()
  await p.getByLabel('Tremors · Shockwave radius').fill('17')
  await p.locator('[data-pack=mirage] summary').click()
  await p.getByRole('switch', { name: 'Mirage · Speed burst' }).click()
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
    [320, 640],
    [820, 375],
  ]) {
    await p.setViewportSize({ width, height })
    await p.locator('[data-pack=mirage]').scrollIntoViewIfNeeded()
    await verifySize(p, 'world settings ' + width)
    await snap(p, 'settings-' + width)
  }
  await p.setViewportSize({ width: 1280, height: 720 })
  await click(p, 'Create private room')
  await chooseTeam(p)
  await button(p, 'Start match').waitFor()
  const code = await p.locator('.share .copy-row b').innerText()
  const created = host.rooms.rooms.get(code)!.match
  assert.equal(created.map.gravity, 6.25)
  assert.equal(created.catalog.physics.speed, 19)
  assert.equal(created.rules.maxPerTeam, 6)
  assert.equal(created.catalog.flags.shield.chassis.shield, 3)
  assert.equal(created.catalog.flags.wings.motion.jumps, 2)
  assert.equal(created.catalog.flags['high-speed'].motion.speed, 2.5)
  assert.equal(created.rules.modSettings?.tremors.radius, 17)
  assert.equal(created.rules.modSettings?.mirage.boost, false)
  await web.goto(base + '/?room=' + code, { waitUntil: 'networkidle' })
  await click(web, 'Join as observer')
  await checkPrompt()
  await click(web, 'Join')
  await checkPrompt()
  assert.deepEqual(attempts, [])
  const sessionDownloads: string[] = []
  const friend = await page(true, (_, url) => sessionDownloads.push(url), true)
  await friend.locator('.server-card').first().waitFor()
  assert.ok(!(await friend.locator('.server-card').allInnerTexts()).some((s) => s.includes(code)))
  await click(friend, 'Join by code')
  await friend.getByLabel('Room code').fill(code)
  await button(friend, 'Join').waitFor()
  await snap(friend, 'join-code')
  await click(friend, 'Join')
  await friend.getByRole('button', { name: /Download & join/ }).click()
  await chooseTeam(friend, 'rays')
  await click(friend, 'Ready up')
  await click(p, 'Start match')
  await button(p, 'Match menu').waitFor()
  await button(friend, 'Match menu').waitFor()
  await Promise.all([spawnDriver(p), spawnDriver(friend)])
  assert.equal(host.rooms.rooms.get(code)?.match.humans.length, 2)
  assert.equal(host.rooms.rooms.get(code)?.match.map.id, 'moonrise-pass')
  assert.equal(sessionDownloads.length, 3)
  await click(friend, 'Match menu')
  await click(friend, 'Leave match')
  await click(friend, 'Multiplayer')
  await friend.locator('.mod-status').filter({ hasText: 'Installed' }).waitFor()
  await friend
    .locator('.server-card')
    .filter({ hasText: 'Night Shift' })
    .getByRole('button', { name: 'Join as observer' })
    .click()
  await button(friend, 'Match menu').waitFor()
  assert.equal(
    sessionDownloads.length,
    3,
    'Blocked storage must still permit reuse within the current session',
  )
  // Directory handoff only happens after consent. Do not send credentials or
  // private invitation parameters to the external host.
  const visitor = await page()
  const remote = 'https://arena.example.org'
  const visits: string[] = []
  await visitor.route('**/api/rooms', async (route) => {
    const response = await visitor.request.get(base + '/api/rooms')
    const rooms = await response.json()
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'access-control-allow-origin': '*' },
      json: [...rooms, { ...rooms[0], remote, code: 'DEMX22', title: 'Sample Community' }],
    })
  })
  await visitor.route(remote + '/**', async (route) => {
    const req = route.request()
    const headers = await req.allHeaders()
    if (headers.cookie || headers.authorization) errors.push('Directory handed off credentials')
    visits.push(req.url())
    await route.fulfill({ contentType: 'text/html', body: '<title>Independent game</title>' })
  })
  await visitor.context().addCookies([{ name: 'session', value: 'stay-local', url: base }])
  await visitor.reload({ waitUntil: 'networkidle' })
  await click(visitor, 'Multiplayer')
  await click(visitor, 'Visit host')
  const warning = visitor.getByRole('dialog', { name: 'Open community server' })
  await warning.getByText(/arena.example.org/).waitFor()
  await warning.getByRole('button', { name: 'Cancel' }).click()
  assert.equal(visits.length, 0)
  await click(visitor, 'Visit host')
  await click(visitor, 'Open server')
  await visitor.waitForURL(remote + '/?room=DEMX22')
  assert.deepEqual(visits, [remote + '/?room=DEMX22'])
  assert.deepEqual(errors, [])
  console.log(
    'Browser app gate, code invites, observers, installed phone consent, hash rejection, reuse, uninstall, creator and private mod agreement passed.',
  )
} catch (e) {
  for (const [i, context] of browser.contexts().entries())
    for (const p of context.pages()) {
      await snap(p, 'failure' + i).catch(() => {})
    }
  console.error(errors)
  throw e
} finally {
  await browser.close()
  await host.close()
}
