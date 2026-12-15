import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import type { Page } from 'playwright'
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
async function page() {
  const p = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  p.setDefaultTimeout(12000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.addInitScript(() =>
    localStorage.setItem('skytreads.profile.v3', JSON.stringify({ quality: 'low', muted: true })),
  )
  await p.goto(base, { waitUntil: 'networkidle' })
  await click(p, 'Multiplayer')
  return p
}
async function snap(p: Page, name: string) {
  await p.waitForTimeout(200)
  await p.screenshot({ path: out + '/' + name + '.png' })
}
async function verifySize(p: Page, key: string) {
  const excess = await p.locator('.room-popup').evaluate((el) => {
    return Array.from(el.querySelectorAll('.room-card,.pop-body,.server-tabs,.room-detail,.mod-entry'))
      .filter((e) => e.scrollWidth > e.clientWidth + 2)
      .map((e) => [e.className, e.scrollWidth - e.clientWidth])
  })
  assert.deepEqual(excess, [], key + ' overflow ' + JSON.stringify(excess))
}
try {
  const p = await page()
  const requests: string[] = []
  let bad = true
  await p.route('**/api/mods/*', async (route) => {
    requests.push(route.request().url())
    if (!bad) return route.continue()
    const incoming = await route.fetch()
    const bytes = await incoming.body()
    bytes[bytes.length - 2] ^= 1
    await route.fulfill({ response: incoming, body: bytes })
  })
  const night = p.locator('.server-card').filter({ hasText: 'Night Shift' })
  await night.waitFor()
  await snap(p, 'public')
  assert.equal(await p.locator('.server-card').count(), 2)
  assert.equal(await p.locator('.server-card').getByText('No bots', { exact: true }).count(), 2)
  assert.equal(await p.locator('.server-card').filter({ hasText: 'No time limit' }).count(), 2)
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
  assert.equal(await chooser.locator('.choice-team').count(), 4)
  assert.equal(host.rooms.rooms.get('LUNAR2')!.match.frame.pilots.length, 0)
  await snap(p, 'teams')
  await chooseTeam(p, 'finches')
  await button(p, 'Match menu').waitFor()
  assert.equal(await p.locator('.countdown').count(), 0)
  await p.locator('.field-timer strong[aria-label="No time limit"]').waitFor()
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
  await click(p, 'Multiplayer')
  await click(p, 'Mod bank')
  await button(p, 'Uninstall').waitFor()
  assert.equal(requests.length, 2)
  await click(p, 'Uninstall')
  await button(p, 'Download').waitFor()
  await click(p, 'Create mod')
  const src = p.getByLabel('Mod blueprint')
  const value = JSON.parse(await src.inputValue())
  await src.fill(JSON.stringify({ ...value, script: 'not supported' }))
  assert.equal(await button(p, 'Export JSON').isDisabled(), true)
  await src.fill(JSON.stringify(value, null, 2))
  await click(p, 'Save draft')
  await p.getByText(/Draft saved/).waitFor()
  const downloaded = p.waitForEvent('download')
  await click(p, 'Export JSON')
  assert.match((await downloaded).suggestedFilename(), /skyline.*\.json$/i)
  await snap(p, 'studio')
  await click(p, 'Private server')
  await p.locator('.select-mods summary').click()
  await click(p, 'Download & enable')
  await button(p, 'Remove').waitFor()
  await p.getByLabel('Map', { exact: true }).selectOption('moonrise-pass')
  await addTeams(p, 2, true)
  assert.equal(await p.getByLabel('Map', { exact: true }).inputValue(), 'moonrise-pass')
  await p.locator('.select-mods summary').filter({ hasText: 'Moonrise' }).waitFor()
  await click(p, 'Create private room')
  await chooseTeam(p)
  await button(p, 'Start match').waitFor()
  const code = await p.locator('.share .copy-row b').innerText()
  const friend = await page()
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
  assert.equal(host.rooms.rooms.get(code)?.match.humans.length, 2)
  assert.equal(host.rooms.rooms.get(code)?.match.map.id, 'moonrise-pass')
  // Directory handoff only happens after consent. Do not send credentials or
  // private invitation parameters to the external host.
  const visitor = await page()
  const remote = 'https://arena.example.org'
  const visits: string[] = []
  await visitor.route('**/api/rooms', async (route) => {
    const response = await route.fetch()
    const rooms = await response.json()
    await route.fulfill({
      response,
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
    'Two operator rooms, opt-in download, cancellation, bad hash, reuse, uninstall, creator, code-only multiplayer and mod agreement passed.',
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
