// Opt-in operator check. Creates one temporary private room on beezers.io.
// Only the installed app's asset loader is simulated. Keep CORS and WSS live.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { Page } from 'playwright'
import type { Frame, ServerPacket } from '../src/shared/types.js'
import { decode } from '../src/shared/wire.js'
import { launchBrowser } from './chromium.js'
import { addTeams, chooseTeam } from './host-teams.js'

const host = 'https://beezers.io'
const app = 'https://app.beezers.io'
const root = resolve('artifacts/phone/Game')
const out = 'artifacts/checks/phone-public'
await mkdir(out, { recursive: true })
const { hashes } = JSON.parse(await readFile('artifacts/phone/build.json', 'utf8'))
assert.ok(Object.hasOwn(hashes, 'index.html'))
for (const [file, expected] of Object.entries(hashes)) {
  const bytes = await readFile(resolve(root, file))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, file)
}
for (const origin of [app, 'beezers://app.beezers.io']) {
  for (const path of ['/api/rooms', '/api/mods']) {
    const r = await fetch(host + path, { headers: { Origin: origin }, signal: AbortSignal.timeout(10000) })
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('access-control-allow-origin'), origin)
    assert.equal(r.headers.get('access-control-allow-credentials'), null)
    assert.ok(Array.isArray(await r.json()))
  }
}
console.log(Object.keys(hashes).length, 'phone files verified. Both app origins can list rooms and mods.')

const run = 'QA' + randomBytes(3).toString('hex')
const errors: string[] = []
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
async function until(check: () => boolean, description: string) {
  const start = performance.now()
  while (!check()) {
    assert.ok(performance.now() - start < 12000, description)
    await wait(30)
  }
}
async function watch(p: Page, name: string) {
  const state: { welcome?: Extract<ServerPacket, { op: 'welcome' }>; frame?: Frame } = {}
  p.setDefaultTimeout(20000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url() + ' ' + r.status())
  })
  p.on('websocket', (ws) => {
    if (ws.url() !== 'wss://beezers.io/arena') return
    ws.on('framereceived', ({ payload }) => {
      const packet = decode(payload)
      if (packet.op === 'welcome') state.welcome = packet
      if (packet.op === 'frame') state.frame = packet.frame
      if (packet.op === 'error') errors.push(packet.message)
    })
  })
  await p.addInitScript(
    (name) =>
      localStorage.setItem('beezers.profile.v3', JSON.stringify({ name, quality: 'low', muted: true })),
    name,
  )
  return state
}

const browser = await launchBrowser()
try {
  const page = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 932, height: 430 },
  })
  const phone = await watch(page, run + 'Touch')
  await page.route(app + '/**', (route) => {
    const key = new URL(route.request().url()).pathname.slice(1)
    if (!Object.hasOwn(hashes, key)) return route.fulfill({ status: 404 })
    return route.fulfill({ path: resolve(root, key) })
  })
  const downloads: string[] = []
  page.on('request', (req) => {
    if (req.url().startsWith(host + '/api/mods/')) downloads.push(req.url())
  })
  await page.goto(app + '/index.html')
  await button(page, 'Multiplayer').tap()
  await button(page, 'Preview Moonrise Pass').tap()
  const card = page.locator('.server-card').filter({ hasText: 'Moonrise Pass' })
  await card.getByRole('button', { name: 'Join', exact: true }).tap()
  const prompt = page.getByRole('dialog', { name: 'Download required mods' })
  await prompt.waitFor()
  await page.screenshot({ path: out + '/consent.png' })
  await prompt.getByRole('button', { name: 'Cancel' }).tap()
  assert.deepEqual(downloads, [])
  assert.equal(Boolean(phone.welcome), false)
  await button(page, 'Private server').tap()
  await addTeams(page, 2, true)
  await page.getByLabel('Fill with bots to').selectOption('0')
  await button(page, 'Create private room').tap()
  await chooseTeam(page)
  await button(page, 'Start match').tap()
  await button(page, 'Spawn').tap()
  await page.locator('.touch-play .stick').waitFor()
  await until(() => phone.frame?.stage === 'play', 'Phone did not enter online play')
  const joined = phone.welcome
  assert.ok(joined?.private)
  const guest = await browser.newPage({ viewport: { width: 1220, height: 760 } })
  const web = await watch(guest, run + 'Web')
  await guest.goto(host + '/?room=' + joined.code)
  await button(guest, 'Join').click()
  await chooseTeam(guest, 'rays')
  await button(guest, 'Spawn').click()
  await until(() => web.frame?.stage === 'play' && phone.frame?.pilots.length === 2, 'Guest did not join')
  assert.equal(web.welcome?.code, joined.code)
  const avatar = () => web.frame?.pilots.find((p) => p.id === joined.id)
  assert.equal(avatar()?.name, run + 'Touch')
  await until(() => avatar()?.grounded === true, 'Phone player did not land')
  await button(page, 'Jump').tap()
  await until(() => avatar()?.grounded === false, 'Guest did not see the jump')
  await page.screenshot({ path: out + '/match.png' })
  await until(() => avatar()?.grounded === true, 'Guest did not see the landing')
  assert.deepEqual(errors, [])
  console.log('Mod consent, private room and a touch jump visible in the browser passed.')
} finally {
  await browser.close()
}
