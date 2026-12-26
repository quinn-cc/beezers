import { spawnDriver } from '../spawn.js'
import { chooseTeam } from '../host-teams.js'
import { launchBrowser } from '../chromium.js'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const base = process.argv[2]
const dir = 'artifacts/checks/site'
await mkdir(dir, { recursive: true })
const browser = await launchBrowser()
const errors: string[] = []
try {
  const context = await browser.newContext({ viewport: { width: 960, height: 540 }, serviceWorkers: 'block' })
  const p = await context.newPage()
  p.setDefaultTimeout(40000)
  const accidental: string[] = []
  context.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (/^\/(?:api\/(?:account|community|catalog|rooms|lan)|health|arena)(?:\/|$)/.test(path))
      accidental.push(path)
  })
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log('page', e.message)
  })
  p.on('response', (r) => {
    if (r.status() >= 400) console.log('asset', r.status(), r.url().slice(0, 135))
  })
  p.on('console', (m) => {
    if (m.type() === 'error') console.log('console', m.text().slice(0, 290))
  })
  await p.goto(base + '/', { waitUntil: 'domcontentloaded' })
  const button = (name: string) => p.getByRole('button', { name, exact: true })
  await button('Quick Play').waitFor()
  const downloads = p.getByRole('link', { name: /^Download for desktop/ })
  await downloads.waitFor()
  assert.equal(await downloads.getAttribute('href'), '/downloads/')
  assert.match(await downloads.innerText(), /smoother play and richer graphics/)
  await p.waitForTimeout(500)
  await p.screenshot({ path: dir + '/intro.png' })
  console.log('Home loaded.')
  await button('Multiplayer').click()
  assert.equal(await button('LAN & hosts').count(), 0)
  assert.equal(await button('Sign in').count(), 0)
  assert.equal(await p.locator('a[href="/community/"]').count(), 0)
  await button('Private server').click()
  await button('Create team').click()
  const options = p.getByRole('group', { name: 'Team color' }).getByRole('button')
  assert.deepEqual(await options.allInnerTexts(), ['Red', 'Blue', 'Purple', 'Green'])
  await button('Purple').click()
  assert.equal(await p.getByLabel('Team name').getAttribute('placeholder'), 'Purple Team')
  assert.equal(await button('Country').count(), 0)
  await p.screenshot({ path: dir + '/teams.png' })
  await button('Add team').click()
  await button('Edit Purple Team').waitFor()
  await button('Back').click()
  await button('Quick Play').click()
  await p.locator('.hud').waitFor()
  await spawnDriver(p)
  await p.waitForTimeout(1200)
  console.log('Joined match.', (await p.locator('.hud').innerText()).slice(0, 135))
  await p.screenshot({ path: dir + '/play.png' })
  await p.keyboard.press('Escape')
  await p.getByText('Solo match with bots.', { exact: false }).waitFor()
  await button('Leave match').click()
  await button('Flag Guide').click()
  await p.getByLabel('Search flags').fill('Dimension Door')
  await button('Test drive Dimension Door').click()
  const status = p.locator('.flag-status')
  await status.getByText('Dimension Door', { exact: true }).waitFor()
  await p.locator('.countdown').waitFor({ state: 'hidden' })
  const fire = status.locator('.flag-use').filter({ hasText: 'Fire portal' })
  await fire.waitFor()
  await p.locator('.instruments').waitFor()
  await p.keyboard.press('d')
  await status.getByText(/Warp to portal/).waitFor({ timeout: 8000 })
  const time = await status.locator('small').first().innerText()
  assert.ok(parseFloat(time) > 0 && parseFloat(time) <= 3.5)
  await p.screenshot({ path: dir + '/door.png' })
  await p.keyboard.press('d')
  await fire.waitFor()
  await p.keyboard.press('Escape')
  await button('Leave match').click()
  console.log('Opened Dimension Door in practice and read its timer', time)
  await button('Multiplayer').click()
  await button('Preview Windward Isle XL').click()
  await p
    .locator('.server-card')
    .filter({ hasText: 'Windward Isle' })
    .getByRole('button', { name: 'Join', exact: true })
    .click()
  await chooseTeam(p)
  await p.locator('.hud').waitFor()
  await spawnDriver(p)
  const peer = await context.newPage()
  await peer.goto(base + '/', { waitUntil: 'domcontentloaded' })
  peer.setDefaultTimeout(45000)
  peer.on('pageerror', (e) => errors.push(e.message))
  await peer.getByRole('button', { name: 'Settings', exact: true }).click()
  await peer.getByRole('button', { name: 'Audio', exact: true }).click()
  await peer.getByRole('meter', { name: 'Output level' }).waitFor()
  assert.equal(await peer.getByText('Sound library').count(), 0)
  const result = await peer.evaluate(async () => {
    const mod = await fetch('/').then((r) => r.text())
    const link = /name="beezers-preview" content="(\/link-[a-f0-9]+\.js)"/.exec(mod)![1]
    const api = await import(link)
    // An offline join can be posted before the first worker response.
    // Canceling before the microtask must suppress the open callback.
    let opened = 0
    const before = (await (await api.arenaData('/health')).json()).clients
    const early = new api.ArenaSocket()
    early.onopen = () => opened++
    early.close()
    const live = new api.ArenaSocket()
    live.onopen = () => opened++
    await Promise.resolve()
    if (early.readyState !== 3 || live.readyState !== 1 || opened !== 1)
      throw Error('Local join was gated on the first worker event')
    const after = (await (await api.arenaData('/health')).json()).clients
    if (after !== before) throw Error('A seat was allocated before a join was sent')
    live.close()
    const rooms = await (await api.arenaData('/api/rooms')).json()
    const bank = await (await api.arenaData('/api/mods')).json()
    for (const info of bank) {
      const bytes = await (await api.arenaData('/api/mods/' + info.sha256)).arrayBuffer()
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
      if (hash !== info.sha256 || bytes.byteLength !== info.bytes)
        throw Error('Offline pack mismatch ' + info.id)
    }
    const catalog = await (await api.arenaData('/api/catalog')).json()
    return {
      rooms,
      cloaked: catalog.flags['cloaked-bullet'].shot.cloaked,
      maps: Object.keys(catalog.maps),
      door: catalog.flags['dimension-door'].use,
      revision: catalog.revision,
    }
  })
  assert.equal(result.cloaked, true)
  assert.ok(
    result.maps.includes('midnight') && result.maps.includes('estuary'),
    'Both new maps are available',
  )
  assert.equal(result.door.speedScale, 2.5)
  assert.equal(result.door.through, true)
  assert.equal(result.door.inheritVertical, true)
  assert.ok(result.door.radius < 1 && result.door.glow > 0)
  console.log('Verified Dimension Door in', result.revision)
  assert.ok(
    result.rooms[0]?.code && !result.rooms[0].idle && result.rooms[0].humans === 1,
    'Shared match visible',
  )
  const code = result.rooms[0].code
  await peer.addInitScript(() =>
    localStorage.setItem(
      'beezers.profile.v3',
      JSON.stringify({ name: 'Visitor', quality: 'low', muted: true }),
    ),
  )
  await peer.goto(base + '/?room=' + code, { waitUntil: 'domcontentloaded' })
  const second = (name: string) => peer.getByRole('button', { name, exact: true })
  await second('Join').last().click()
  await chooseTeam(peer, 'rays')
  await peer.locator('.hud').waitFor()
  await spawnDriver(peer)
  await peer.locator('.field-roster').getByText('Maverick', { exact: true }).waitFor()
  await p.bringToFront()
  await p.locator('.field-roster').getByText('Visitor', { exact: true }).waitFor()
  // Inputs and keepalives use a per-tab worker channel. Check both
  // directions so a seat can never silently become receive-only.
  for (const [sender, recipient, body] of [
    [p, peer, 'Ready at the arch'],
    [peer, p, 'On my way'],
  ] as const) {
    await sender.bringToFront()
    await sender.keyboard.press('n')
    const prompt = sender.getByLabel('Chat message')
    await prompt.fill(body)
    await prompt.press('Enter')
    await recipient.bringToFront()
    await recipient.locator('.field-log').getByText(body, { exact: false }).first().waitFor()
  }
  await p.screenshot({ path: dir + '/two-players.png' })
  console.log('Second tab joined', code, 'and both pilots saw each other.')
  await peer.bringToFront()
  await peer.keyboard.press('Escape')
  await second('Leave match').click()
  await second('Quick Play').waitFor()
  await peer.close()
  await p.bringToFront()
  await p.keyboard.press('Escape')
  await button('Leave match').click()
  await button('Quick Play').waitFor()
  await button('Settings').click()
  await button('Audio').click()
  await p.screenshot({ path: dir + '/audio.png' })
  await p.close()
  const alone = await context.newPage()
  alone.on('pageerror', (e) => errors.push(e.message))
  await alone.addInitScript(() => {
    Object.defineProperty(window, 'SharedWorker', { value: undefined })
    localStorage.setItem(
      'beezers.profile.v3',
      JSON.stringify({ name: 'Single', quality: 'low', muted: true }),
    )
  })
  await alone.goto(base + '/', { waitUntil: 'domcontentloaded' })
  const single = (name: string) => alone.getByRole('button', { name, exact: true })
  await single('Multiplayer').click()
  assert.equal(await single('Join by code').count(), 0)
  await single('Preview Moonrise Pass').click()
  await alone
    .locator('.server-card')
    .filter({ hasText: 'Moonrise Pass' })
    .getByRole('button', { name: 'Join', exact: true })
    .click()
  await alone
    .getByRole('dialog', { name: 'Download required mods' })
    .getByRole('button', { name: /Download & join/ })
    .click()
  await chooseTeam(alone)
  await alone.locator('.hud').waitFor()
  await spawnDriver(alone)
  await alone.keyboard.press('Escape')
  await single('Leave match').waitFor()
  assert.equal(await single('Copy tab link').count(), 0)
  await single('Leave match').click()
  await single('Quick Play').waitFor()
  console.log('Single-tab fallback downloaded Moonrise, joined the modded room and spawned offline.')
  assert.deepEqual(accidental, [])
  assert.equal(errors.length, 0)
  console.log('Browser smoke test passed.')
} finally {
  await browser.close()
}
