import { addTeams, chooseTeam, localMultiplayer } from './host-teams.js'
import { mkdir } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { launchBrowser } from './chromium.js'
import { createHost } from '../src/server/host.js'
import { aperture } from '../src/shared/door.js'
import { initialMotion, relocate } from '../src/shared/motion.js'
import { pos } from '../src/shared/types.js'

const root = 'artifacts/.duel/web'
await mkdir('artifacts/checks', { recursive: true })
await build({ logLevel: 'warn', build: { outDir: root } })
const server = await createHost({ root })
const url = 'http://127.0.0.1:' + (await server.listen(0))
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const guest = await browser.newPage({ viewport: { width: 1040, height: 650 } })
const errors: string[] = []
for (const client of [page, guest]) {
  client.on('pageerror', (err) => errors.push(err.message))
  client.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 600))
  })
}
const press = (name: string) => page.getByRole('button', { name, exact: true }).click()
const snap = (name: string) => page.screenshot({ path: 'artifacts/checks/' + name + '.png' })
async function until(check: () => boolean, label: string) {
  const end = Date.now() + 16000
  while (!check()) {
    assert.ok(Date.now() < end, 'Timeout waiting for ' + label)
    await delay(10)
  }
}
try {
  await page.goto(url, { waitUntil: 'networkidle' })
  await localMultiplayer(page)
  await press('Private server')
  await addTeams(page, 2, true)
  await page.getByLabel('Fill with bots to').selectOption('0')
  await press('Off')
  await page.getByRole('switch', { name: 'Random spawns' }).click()
  await press('Create private room')
  await chooseTeam(page)
  await page.getByRole('button', { name: 'Start match' }).waitFor()
  const room = Array.from(server.rooms.rooms.values())[0]
  const { match: g, code } = room
  assert.equal(g.rules.flags, 'none')
  await guest.addInitScript(() =>
    localStorage.setItem(
      'beezers.profile.v3',
      JSON.stringify({
        name: 'Azure',
        team: 'rays',
        model: 'osprey',
        quality: 'low',
        steering: 'keys',
      }),
    ),
  )
  await guest.goto(url + '/?room=' + code, { waitUntil: 'networkidle' })
  await guest.getByRole('button', { name: 'Join', exact: true }).click()
  await chooseTeam(guest, 'rays')
  await guest.getByRole('button', { name: 'Ready up' }).waitFor()
  const before = g.frame.tick
  assert.equal(await page.getByRole('button', { name: 'Start match' }).isEnabled(), false)
  await guest.getByLabel('Lobby message').fill('Ready for Windward?')
  await guest.getByLabel('Lobby message').press('Enter')
  await page.getByText('Ready for Windward?', { exact: false }).waitFor()
  await snap('duel-lobby')
  await guest.screenshot({ path: 'artifacts/checks/duel-guest.png' })
  assert.equal(g.frame.tick, before)
  await guest.getByRole('button', { name: 'Ready up' }).click()
  await press('Start match')
  await page.getByRole('button', { name: 'Match menu' }).waitFor()
  await guest.getByRole('button', { name: 'Match menu' }).waitFor()
  assert.ok(g.humans.every((p) => !p.hp && !p.losses))
  const spawn = (client: typeof page) => client.getByRole('button', { name: 'Spawn', exact: true })
  await Promise.all([spawn(page).waitFor(), spawn(guest).waitFor()])
  await page.keyboard.press('u')
  await guest.mouse.click(670, 340, { button: 'right' })
  await Promise.all([spawn(page).waitFor({ state: 'hidden' }), spawn(guest).waitFor({ state: 'hidden' })])
  await until(() => g.humans.length === 2 && g.frame.stage === 'play', 'two drivers')
  const [a, b] = g.humans
  assert.equal(b.team, 'rays')
  const approach = async (client: typeof page, reached: () => boolean) => {
    await client.keyboard.down('i')
    await until(reached, 'approach')
    await client.keyboard.up('i')
  }
  await Promise.all([approach(page, () => a.z < 20), approach(guest, () => b.z > -20)])
  await until(() => Math.abs(a.vz) + Math.abs(b.vz) < 0.01, 'both stopped')
  assert.ok(a.z - b.z > 18 && a.z - b.z < 80, 'unexpected distance ' + (a.z - b.z))
  await page.keyboard.press('c')
  await page.locator('.field-log').waitFor({ state: 'hidden' })
  await snap('duel-ready')
  await page.keyboard.press('f')
  await until(() => !b.hp, 'F fires down the sight')
  const fall = g.frame.tick
  assert.equal(a.kills, 1)
  await delay(300)
  await snap('duel-flash')
  await delay(490)
  await snap('duel-flames')
  await delay(550)
  await snap('duel-smoke')
  const guestRestart = guest.getByRole('button', { name: 'Restart', exact: true })
  await guestRestart.waitFor()
  await guest.keyboard.press('u')
  await until(() => b.queued || !!b.hp, 'guest U queues restart')
  await until(() => !!b.hp, 'guest restart')
  assert.ok(g.frame.tick >= fall + 120)
  await guestRestart.waitFor({ state: 'hidden' })
  await guest.keyboard.press('f')
  await until(() => !a.hp, 'knockout')
  await page.getByRole('button', { name: 'Restart' }).waitFor()
  await snap('duel-restart')
  await page.keyboard.press('d')
  await page.keyboard.press('r')
  await delay(160)
  assert.ok(!a.queued)
  await page.keyboard.press('u')
  await until(() => a.queued || !!a.hp, 'U queues restart')
  await until(() => !!a.hp, 'return to cockpit')
  // A controlled stretch of the real room exercises the live snapshot and
  // HUD path. Only the host knows the next pickup until it is collected.
  if (process.env.FITTINGS === '1') {
    relocate(a, initialMotion(pos(0, 24), 0), { protected: 0 })
    relocate(b, initialMotion(pos(-1, 8), 2.38), { protected: 0 })
    await delay(2400)
    const original = b.model
    const first = JSON.stringify([b.x, b.y, b.z])
    for (const flag of Object.values(g.catalog.flags).filter((f) => f.appearance)) {
      g.frame.pickups.length = 0
      const item = {
        flag: flag.id,
        id: 1234 + g.frame.tick,
        cooldown: 0,
        expires: 22,
        x: b.x,
        y: b.y,
        z: b.z,
      }
      g.frame.pickups.push(item)
      await until(() => b.flag === flag.id, flag.code + ' collection')
      await delay(760)
      assert.ok(b.hp, 'Driver stayed alive with ' + flag.code)
      assert.equal(b.flag, flag.id)
      await snap('pickup-' + flag.id)
      assert.equal(b.model, original)
      if (flag.shot.visual?.core === 'tracer') {
        relocate(b, { yaw: Math.PI, x: 0 })
        b.protected = a.protected = 0
        await guest.keyboard.press('f')
        await until(() => !a.hp, 'instant shot in the browser room')
        assert(!g.frame.shots.some((q) => q.flag === flag.id))
        await page.getByRole('button', { name: 'Restart' }).waitFor()
        await page.keyboard.press('u')
        await until(() => !!a.hp, 'respawn after tracer hit')
        relocate(a, initialMotion(pos(0, 24), 0), { protected: 0 })
        relocate(b, initialMotion(pos(-1, 8), 2.38), { protected: 0 })
      }
      await guest.keyboard.press('q')
      await until(() => b.flag === '', flag.code + ' release')
      assert.equal(JSON.stringify([b.x, b.y, b.z]), first)
      await delay(607)
      console.log(flag.code, 'picked up, seen by peer and dropped with Q')
    }
  }
  // Drive the real D-key binding through both stages and retain a
  // normal full reload. On this lane the aperture reaches the perimeter.
  const house = g.map.blocks.find((b) => !b.floor && b.kind === 'hangar' && b.height > 8)!
  relocate(a, initialMotion(pos(...house.at, house.height), 0), { protected: 0 })
  g.flags.equip(a, g.catalog.flags.overthruster)
  await delay(450)
  const roof = a.y
  await page.keyboard.down('d')
  await until(() => a.y < roof - 0.1, 'Overthruster descent')
  await page.keyboard.up('d')
  await until(() => a.grounded && a.y === 0, 'Overthruster ground')
  assert.equal(a.flag, 'overthruster')
  await page.keyboard.press('q')
  await delay(270)
  assert.equal(a.flag, 'overthruster')
  relocate(a, initialMotion(pos(0, 120), 0))
  relocate(b, initialMotion(pos(30, 120), 0))
  g.flags.equip(a, g.catalog.flags['dimension-door'])
  await delay(460)
  await page.keyboard.press('d')
  await until(() => !!a.door, 'launch portal')
  const marker = a.door!
  await until(() => aperture(marker, g.frame.tick).z < -g.map.size[1] / 2, 'portal beyond map')
  await page
    .locator('.flag-status')
    .getByText(/Warp to portal/)
    .waitFor()
  // This flight continues outside the default radar range. Its solid cyan
  // marker must remain visible at the edge, without a hollow center.
  const dot = await page.locator('canvas.instruments').evaluate((canvas: HTMLCanvasElement) => {
    const w = canvas.width,
      h = canvas.height
    const data = canvas.getContext('2d')!.getImageData(0, 0, w, h).data
    const pixels: number[][] = []
    for (let y = Math.floor(h / 2); y < h; y++) {
      for (let x = 0; x < w / 3; x++) {
        const i = (y * w + x) * 4
        if (data[i] === 118 && data[i + 1] === 255 && data[i + 2] === 247 && data[i + 3] === 255)
          pixels.push([x, y])
      }
    }
    if (!pixels.length) return null
    const xs = pixels.map(([x]) => x),
      ys = pixels.map(([, y]) => y)
    const left = Math.min(...xs),
      top = Math.min(...ys)
    const width = Math.max(...xs) - left + 1,
      height = Math.max(...ys) - top + 1
    return {
      width,
      height,
      filled: pixels.some(([x, y]) => x === left + (width >> 1) && y === top + (height >> 1)),
    }
  })
  assert.ok(dot?.filled && dot.width <= 6 && dot.height <= 6, JSON.stringify(dot))
  await snap('duel-portal')
  await page.keyboard.press('d')
  await until(() => !a.door, 'consume blocked portal')
  assert.equal(a.z, 120)
  await page.locator('.notice', { hasText: 'Portal blocked' }).waitFor()
  await page.keyboard.press('d')
  await until(() => !!a.door && aperture(a.door, g.frame.tick).z < -100, 'new portal in flight')
  await page.keyboard.press('d')
  await until(() => !a.door && a.z < -100, 'enter portal')
  assert.ok(a.slots.every((t) => t === 0))
  assert(a.hp && b.hp)
  // Use a solid hangar wall for the ricochet. Shots cross the open map edge.
  const x = house.at[0] - house.size[0] / 2 - 12
  relocate(a, initialMotion(pos(x, house.at[1]), Math.PI / 2), { protected: 0 })
  relocate(b, initialMotion(pos(x, house.at[1] + 17), -Math.PI / 2), { protected: 0 })
  g.flags.equip(a, g.catalog.flags['gruesome-killer'])
  const kills = a.kills,
    losses = a.losses
  await delay(680)
  await page.keyboard.press('f')
  await until(() => !a.hp, 'reflected self-hit')
  await until(() => !b.hp, 'self-hit proximity blast')
  assert.equal(a.losses, losses + 1)
  assert.equal(a.kills, kills + 1)
  console.log('Overthruster one-floor drop, Dimension Door, reflected Gruesome Killer chain passed.')
  assert.deepEqual(errors, [])
  console.log(
    'I, F, C, separate Use, Identify and U, two browser drivers, two knockouts and two restarts passed.',
  )
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
  await server.close()
}
