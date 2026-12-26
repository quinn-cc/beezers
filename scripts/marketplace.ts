import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { unzipSync, zipSync } from 'fflate'
import type { Page } from 'playwright'
import { gameVersion } from '../src/shared/version.mjs'
import { accountFixture } from '../tests/account-fixture.js'
import { stripeFixture } from '../tests/stripe-fixture.js'
import { launchBrowser } from './chromium.js'
import { installedPhone } from './installed-phone.js'
import { addTeams, chooseTeam } from './host-teams.js'
import { spawnDriver } from './spawn.js'

const dir = 'artifacts/checks/marketplace'
await mkdir(dir, { recursive: true })
const browser = await launchBrowser()
const stripe = stripeFixture()
const owner = { name: 'Kestrel', email: 'kestrel@beezers.test' }
const { host, base, register } = await accountFixture(':memory:', owner, stripe.support)
const errors: string[] = []
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const link = (p: Page, name: string) => p.getByRole('link', { name, exact: true })
const market = (p: Page, name: string) => p.locator('.market-nav').getByRole('link', { name, exact: true })
const status = (p: Page, text: string) => p.locator('.review-status').filter({ hasText: text }).waitFor()
const shot = async (p: Page, id: string) => {
  await p.evaluate(() => document.fonts.ready)
  await p.screenshot({ path: dir + '/' + id + '.png', fullPage: true })
}
async function open(user?: string, path = '/mods') {
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  p.setDefaultTimeout(9000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (line) => {
    if (line.type() === 'error')
      errors.push(line.location().url.slice(0, 120) + ' ' + line.text().slice(0, 180))
  })
  if (user) {
    const cookie = await register(user)
    await p.context().addCookies([
      {
        name: cookie.split('=')[0],
        value: cookie.slice(cookie.indexOf('=') + 1),
        url: base,
        httpOnly: true,
        sameSite: 'Lax',
      },
    ])
  }
  // Intercept all external destinations. No user sessions or payment details leave this test.
  await p.route(/^https:\/\//, async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === 'checkout.stripe.com' && url.pathname === '/c/pay/' + stripe.latest().id) {
      await route.fulfill({ contentType: 'text/html', body: 'Test checkout' })
    } else if (
      url.hostname === 'beezers.io' &&
      /^\/api\/(mods|mod-art\/[a-f0-9]{64}(?:\/[1-3])?|mod-notes\/[a-f0-9]{64})$/.test(url.pathname)
    ) {
      const response = await fetch(base + url.pathname)
      await route.fulfill({
        body: Buffer.from(await response.arrayBuffer()),
        contentType: response.headers.get('Content-Type')!,
        headers: { 'Access-Control-Allow-Origin': '*' },
      })
    } else {
      errors.push('Unexpected URL ' + url.origin + url.pathname)
      await route.abort()
    }
  })
  await p.goto(base + path, { waitUntil: 'networkidle' })
  return p
}

async function sizes(p: Page, name: string) {
  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [820, 375],
    [1280, 800],
  ]) {
    await p.setViewportSize({ width, height })
    const bad = await p.evaluate(() => {
      const elements = document.querySelectorAll<HTMLElement>(
        'body, .market, .market-card, .market-nav, .review-files, .market-submit, .garage-list, .tank-shop, .tank-order, .tank-choices, .home, .directory',
      )
      return Array.from(elements)
        .filter((el) => el.scrollWidth > el.clientWidth + 2)
        .map((el) => [el.className, el.scrollWidth, el.clientWidth])
    })
    assert.deepEqual(bad, [], name + ' at ' + width + 'px, ' + JSON.stringify(bad))
    if (width === 320 || width === 1280) await shot(p, name + '-' + width)
  }
}

// Exercise the same approved package and scripted power in a browser and,
// when the phone bundle is available, in the installed WebView as well.
async function playAfterglow(preview: (p: Page) => Promise<void>, phone = false) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  p.setDefaultTimeout(25000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.addInitScript(() => {
    localStorage.setItem('beezers.profile.v3', JSON.stringify({ quality: 'low', muted: true }))
  })
  const requests: string[] = []
  const client = phone ? 'installed' : 'browser'
  if (phone) {
    await installedPhone(p, base, (_, path) => requests.push(path))
    await button(p, 'Previous tank').click()
    await button(p, 'View Monarch in Garage, locked, $100').click()
    await p.getByText('Preview only · Guest play').waitFor()
    assert.equal(await p.locator('.tank-action button, .tank-action a').count(), 0)
    await button(p, 'Done').click()
  } else {
    p.on('request', (req) => {
      const url = new URL(req.url())
      if (url.origin === base && url.pathname.startsWith('/api/mods/')) requests.push(url.pathname)
    })
    await p.route(/^https:\/\//, (route) => route.abort())
    await p.goto(base + '/')
  }
  await button(p, 'Mod Bank').click()
  await p.locator('.mod-entry').filter({ hasText: 'Afterglow' }).click()
  await preview(p)
  assert.deepEqual(requests, [], 'No package download during preview')
  await button(p, 'Download').click()
  await button(p, 'Uninstall').waitFor()
  await button(p, 'Create world').click()
  await p.locator('.select-mods summary').filter({ hasText: 'Afterglow' }).waitFor()
  await addTeams(p)
  await p.locator('.flag-editor summary').click()
  await p.getByLabel('Power flag', { exact: true }).selectOption('aurora-prism')
  await p.getByLabel('Afterglow · Aurora Prism · Turn multiplier').fill('1.5')
  await p.locator('[data-pack=afterglow] summary').click()
  await p.getByLabel('Afterglow · Decoy lifetime').fill('5')
  await shot(p, client + '-settings')
  await button(p, 'Create private room').click()
  await chooseTeam(p)
  await spawnDriver(p)
  const mod = [...host.rooms.lobby.mods.values()].find((m) => m.info.id === 'afterglow')!
  assert.deepEqual(requests, ['/api/mods/' + mod.info.sha256])
  const game = [...host.rooms.rooms.values()].find((r) => r.match.catalog.flags['aurora-prism'])!.match
  const pilot = game.humans[0]
  const prism = game.catalog.flags['aurora-prism']
  assert.equal(prism.motion.turn, 1.5)
  assert.equal(game.rules.modSettings?.afterglow.duration, 5)
  assert.ok(game.catalog.sounds?.[prism.id]?.pickup && game.catalog.art?.[prism.id])
  // Give the spawned player this exact flag, independent of random spawn pools.
  game.flags.equip(pilot, prism)
  await p.locator('.flag-status').filter({ hasText: 'Aurora Prism' }).waitFor()
  await p.waitForFunction(() => document.querySelector<HTMLImageElement>('.flag-status img')?.naturalWidth)
  await p.keyboard.down('Space')
  try {
    for (let i = 0; i < 80 && !game.frame.echoes.some((e) => e.owner === pilot.id); i++)
      await p.waitForTimeout(25)
  } finally {
    await p.keyboard.up('Space')
  }
  const echo = game.frame.echoes.find((e) => e.owner === pilot.id)
  assert.ok(echo && echo.life > 4 && echo.life <= 5, 'The reviewed jump script uses the configured duration')
  await p.waitForTimeout(240)
  await shot(p, client + '-afterglow')
  await button(p, 'Match menu').click()
  await button(p, 'Leave match').click()
  await button(p, 'Mod Bank').waitFor()
  await p.close()
  console.log(
    client,
    'downloaded the reviewed release and triggered Afterglow with the custom room settings.',
  )
}

try {
  const admin = await open(owner.name, '/community/#mods/reviewers')
  const author = await open('Clover', '/community/#mods/submit')
  const reader = await open('Orchid')
  const guest = await open()
  await guest.getByText('Beezers ' + gameVersion, { exact: true }).waitFor()
  const search = guest.getByLabel('Search mods')
  await search.fill('minimum impact speed')
  const tremors = guest.locator('.market-card').filter({ hasText: 'Tremors' })
  await tremors.waitFor()
  assert.equal(await guest.locator('.market-card').count(), 1)
  assert.match(await tremors.innerText(), /3 world settings/)
  await tremors.click()
  await guest.getByRole('heading', { name: 'How to play' }).waitFor()
  assert.match(await guest.locator('.market-detail .mod-settings').innerText(), /Default 12 m\s*Range 3–24 m/)
  await sizes(guest, 'mod-guide')
  await link(guest, 'All mods').click()
  assert.equal(await market(guest, 'My submissions').count(), 0)
  assert.equal(await market(reader, 'Review queue').count(), 0)
  await market(guest, 'Submit a mod').click()
  await guest.getByText('Sign in to submit a mod').waitFor()
  assert.equal(await guest.locator('input[type=file]').count(), 0)
  await admin.getByLabel('Verified pilot name').fill('Orchid')
  await button(admin, 'Add reviewer').click()
  await button(admin, 'Grant access').click()
  await button(admin, 'Remove reviewer').waitFor()
  await reader.reload({ waitUntil: 'networkidle' })
  await market(reader, 'Review queue').click()
  await reader.getByText('No submissions here yet.').waitFor()
  await sizes(author, 'submit')
  const [reference] = await Promise.all([
    guest.waitForEvent('download'),
    link(guest, 'Download creator reference').click(),
  ])
  assert.equal(reference.suggestedFilename(), 'beezers-mod-reference.zip')
  const guide = dir + '/' + reference.suggestedFilename()
  await reference.saveAs(guide)
  const files = unzipSync(await readFile(guide))
  assert.ok(files['docs/MOD-SCRIPTS.md'] && files['docs/schemas/mod-manifest.json'])
  await market(guest, 'Browse').click()
  const [example] = await Promise.all([
    author.waitForEvent('download'),
    link(author, 'Download example ZIP').click(),
  ])
  assert.equal(example.suggestedFilename(), 'afterglow-starter.zip')
  const starter = unzipSync(await readFile((await example.path())!))
  const bootstrap = await author.request.get(base + '/examples/AGENTS.md')
  assert.deepEqual(Buffer.from(starter['AGENTS.md']), await bootstrap.body())
  const prefix = 'examples/afterglow/'
  const project = Object.fromEntries(
    Object.entries(starter)
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, bytes]) => [name.slice(prefix.length), bytes]),
  )
  assert.ok(project['manifest.json'])
  await author.locator('input[type=file]').setInputFiles({
    name: 'afterglow.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(zipSync(project)),
  })
  await author.getByRole('checkbox').check()
  await button(author, 'Submit for review').click()
  await status(author, 'pending')
  assert.equal(await button(author, 'Approve').count(), 0)
  await button(author, 'Withdraw').waitFor()
  await button(guest, 'Refresh').click()
  assert.equal(await guest.getByText('Afterglow').count(), 0)
  await reader.reload()
  await reader.locator('.review-item').filter({ hasText: 'Afterglow' }).click()
  await reader.getByText('Gameplay script', { exact: true }).waitFor()
  assert.ok((await reader.locator('.review-files').innerText()).includes('decoy'))
  await reader.waitForFunction(
    () =>
      Array.from(document.querySelectorAll<HTMLImageElement>('.review-art img')).filter((i) => i.naturalWidth)
        .length === 3,
  )
  const clip = reader.locator('.review-files audio')
  assert.equal(
    await clip.evaluate((a: HTMLAudioElement) => a.paused && !a.autoplay && a.preload === 'none'),
    true,
  )
  const duration = await clip.evaluate(async (a: HTMLAudioElement) => {
    a.muted = true
    await a.play()
    a.pause()
    return a.duration
  })
  assert.ok(duration > 0.57 && duration < 0.59)
  await sizes(reader, 'inspect')
  await button(reader, 'Approve').click()
  await button(reader, 'Confirm approve').click()
  await status(reader, 'approved')
  await button(author, 'Refresh').click()
  await status(author, 'approved')
  await button(guest, 'Refresh').click()
  const card = guest.locator('.market-card').filter({ hasText: 'Afterglow' })
  await card.waitFor()
  assert.match(await guest.locator('.market-tools h2').innerText(), /^Mods\s+\d+$/)
  assert.equal(await card.getByText('Free', { exact: true }).count(), 0)
  await sizes(guest, 'browse')
  await guest.getByLabel('Search mods').fill('clover')
  assert.equal(await guest.locator('.market-card').count(), 1)
  await card.click()
  await guest.locator('.market-detail').waitFor()
  assert.equal(await guest.locator('.market-detail').getByText('Free', { exact: true }).count(), 0)
  await guest.getByText('Decoy lifetime').waitFor()
  await guest.waitForFunction(
    () => document.querySelector<HTMLImageElement>('.market-detail img')?.naturalWidth,
  )
  const preview = async (p: Page) => {
    await button(p, 'Next image').click()
    await p.waitForFunction(() => {
      const shot = document.querySelector<HTMLImageElement>('.mod-gallery img')
      return shot?.src.endsWith('/1') && shot.naturalWidth && shot.complete
    })
    await p.getByText('Creator notes and license', { exact: true }).click()
    await p.locator('.mod-notes pre').filter({ hasText: 'original pickup chime' }).waitFor()
    await p.getByText('Creator notes and license', { exact: true }).click()
    await button(p, 'Previous image').click()
    await p.waitForFunction(() => {
      const shot = document.querySelector<HTMLImageElement>('.mod-gallery img')
      return shot && !shot.src.endsWith('/1') && shot.naturalWidth && shot.complete
    })
  }
  await preview(guest)
  await sizes(guest, 'details')
  await link(guest, 'View in game').click()
  await guest.getByRole('article', { name: 'Afterglow details' }).waitFor()
  await guest.waitForFunction(() => document.querySelector<HTMLImageElement>('.mod-hero img')?.naturalWidth)
  await preview(guest)
  await sizes(guest, 'in-game')
  await playAfterglow(preview)
  if (process.argv.includes('--play')) await playAfterglow(preview, true)
  await market(reader, 'Published').click()
  await reader.locator('.review-item').filter({ hasText: 'Afterglow' }).click()
  await button(reader, 'Revoke').click()
  assert.equal(await button(reader, 'Confirm revoke').isDisabled(), true)
  await reader.getByLabel('Note to the author').fill('Change the cover art.')
  await button(reader, 'Confirm revoke').click()
  await status(reader, 'revoked')
  await button(author, 'Refresh').click()
  await author.getByText('Change the cover art.').waitFor()
  await guest.goto(base + '/community/#mods/view/afterglow')
  await guest.getByText('This mod is no longer available.').waitFor()
  await button(admin, 'Remove reviewer').click()
  await button(admin, 'Confirm removal').click()
  await button(admin, 'Remove reviewer').waitFor({ state: 'hidden' })
  await reader.goto(base + '/mods', { waitUntil: 'networkidle' })
  assert.equal(await market(reader, 'Review queue').count(), 0)
  console.log(
    'Verified author package, owner grant, reviewer inspection, publication, public browsing, revocation and reviewer removal passed.',
  )
  await guest.goto(base + '/community/#garage/monarch')
  await guest.getByText('Use the same Beezers.io pilot in your browser and the game.').waitFor()
  assert.equal(await button(guest, 'Buy Monarch · $100').count(), 0)
  await sizes(guest, 'shop-guest')
  await author.goto(base + '/?garage=monarch')
  await author.getByText('1 / 5 unlocked').waitFor()
  await sizes(author, 'garage')
  await button(author, 'Buy Monarch on Beezers.io').click()
  await author.waitForURL(base + '/community/#garage/monarch')
  await author.getByText('Test mode · No real payments').waitFor()
  const unlock = author.getByRole('checkbox', { name: 'Unlock Monarch for Clover on Beezers.io.' })
  await unlock.waitFor()
  assert.equal(await button(author, 'Buy Monarch · $100').isDisabled(), true)
  await author.waitForFunction(() =>
    [...document.querySelectorAll<HTMLImageElement>('.tank-shop img')].every((img) => img.naturalWidth > 0),
  )
  assert.equal(await author.locator('.tank-choices img').count(), 4)
  await sizes(author, 'shop')
  await button(author, 'Check purchase').click()
  await author.getByText('No active purchase found for this pilot.').waitFor()
  await unlock.check()
  await link(author, 'Osprey $5').click()
  await author.getByRole('checkbox', { name: 'Unlock Osprey for Clover on Beezers.io.' }).waitFor()
  assert.equal(await button(author, 'Buy Osprey · $5').isDisabled(), true)
  await link(author, 'Monarch $100').click()
  await unlock.check()
  assert.equal(stripe.sessions.size, 0)
  await button(author, 'Buy Monarch · $100').click()
  await author.getByText('Test checkout').waitFor()
  const session = stripe.pay()
  assert.equal(session.amount_total, 10000)
  await author.goto(base + '/community/#support/tank/' + session.id)
  await author.getByText('Monarch unlocked').waitFor()
  assert.equal((await stripe.notify(base)).status, 200)
  await author.goto(base + '/community/#garage/monarch')
  await author.getByText('Monarch is in your garage.').waitFor()
  assert.equal(await button(author, 'Buy Monarch · $100').count(), 0)
  await guest.goto(base + '/community/#support/tank/' + session.id)
  await guest.getByText('Monarch unlocked').waitFor()
  await link(guest, 'Open Garage in browser').click()
  await button(guest, 'Buy Monarch on Beezers.io').waitFor()
  // An independent game host can advertise local payments. Leave the game
  // for the official preview with only a stock model in the URL.
  await guest.route(base + '/api/account/session', (route) =>
    route.fulfill({
      json: {
        enabled: true,
        secure: true,
        player: { name: 'OtherPilot' },
        garage: { enabled: true, test: false, owned: [] },
      },
    }),
  )
  await guest.route(base + '/api/account/garage', (route) => {
    errors.push('The in-game Garage tried to start checkout.')
    return route.abort()
  })
  await guest.route('https://beezers.io/community/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: 'Official tank preview' }),
  )
  await guest.reload({ waitUntil: 'networkidle' })
  await button(guest, 'Buy Monarch on Beezers.io').click()
  await guest.waitForURL('https://beezers.io/community/#garage/monarch')
  await guest.getByText('Official tank preview').waitFor()
  assert.equal(stripe.sessions.size, 1)
  await author.goto(base + '/?garage=monarch')
  await author.getByText('2 / 5 unlocked').waitFor()
  await button(author, 'Equip Monarch').click()
  await author.locator('.vehicle-grid .chosen [aria-label="Equipped"]').waitFor()
  await button(author, 'Done').click()
  await author.locator('.model-name strong').filter({ hasText: 'Monarch' }).waitFor()
  const equipped = () => author.evaluate(() => JSON.parse(localStorage.getItem('beezers.profile.v3')!).model)
  assert.equal(await author.locator('.tank-price').count(), 0)
  await button(author, 'Next tank').click()
  assert.equal(await equipped(), 'comet')
  await button(author, 'Previous tank').click()
  assert.equal(await equipped(), 'monarch')
  assert.equal((await stripe.refund(base)).status, 200)
  await author.evaluate(() => window.dispatchEvent(new Event('focus')))
  await author.locator('.model-name strong').filter({ hasText: 'Comet' }).waitFor()
  await button(author, 'Previous tank').click()
  await button(author, 'View Monarch in Garage, locked, $100').waitFor()
  assert.equal(await equipped(), 'monarch', 'Preview and ownership checks must not rewrite the saved model')
  await author.reload()
  await author.locator('.vehicle-grid').getByText('Free').waitFor()
  await author.getByText('1 / 5 unlocked').waitFor()
  await button(author, 'Done').click()
  await author.locator('.model-name strong').filter({ hasText: 'Comet' }).waitFor()
  console.log('Mock checkout, anonymous receipt, account-specific equip, refund and fallback passed.')
  assert.deepEqual(errors, [])
} catch (error) {
  for (const [i, ctx] of browser.contexts().entries()) {
    const p = ctx.pages()[0]
    if (p && !p.isClosed()) {
      console.error(i, p.url().split('#')[0], (await p.locator('body').innerText()).slice(0, 420))
      await shot(p, 'error-' + i).catch(() => {})
    }
  }
  throw error
} finally {
  await browser.close()
  await host.close()
}
