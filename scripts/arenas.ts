import { spawnDriver } from './spawn.js'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createHost } from '../src/server/host.js'
import { initialMotion, relocate } from '../src/shared/motion.js'
import { neutral, pos } from '../src/shared/types.js'
import { launchBrowser } from './chromium.js'

// Drive the real map chooser, renderer and server using an isolated profile.
// The stationary roster keeps the three elevations visible for comparison.
const out = 'artifacts/checks/arenas'
await mkdir(out, { recursive: true })
const host = await createHost({ root: 'dist/web' })
const address = 'http://127.0.0.1:' + (await host.listen(0))
const browser = await launchBrowser()
const errors: string[] = []
try {
  const names = { apocalypse: 'Apocalypse', ashfall: 'Ashfall Abbey', highcross: 'Highcross' }
  for (const [id, name] of Object.entries(names)) {
    if (process.env.ARENA && process.env.ARENA !== id) continue
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(16000)
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await page.addInitScript(() =>
      localStorage.setItem(
        'beezers.profile.v3',
        JSON.stringify({ muted: true, radarSize: 23, radar: 0, quality: 'high', touch: 'never' }),
      ),
    )
    await page.goto(address, { waitUntil: 'networkidle' })
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    const capture = async (name: string) => {
      await page.waitForTimeout(550)
      await page.screenshot({ path: out + '/' + name + '.png' })
    }
    await click('Choose mode and map')
    await click(name)
    await capture(id + '-menu')
    await click('Play now')
    await page.getByRole('button', { name: 'Match menu' }).waitFor()
    await spawnDriver(page)
    const match = [...host.rooms.rooms.values()].at(-1)!.match
    assert.equal(match.map.id, id)
    assert.equal(match.rules.teams.length, id === 'highcross' ? 4 : 2)
    assert.equal(match.frame.stage, 'play')
    assert.equal(
      new Set(match.frame.pickups.map((q) => q.flag)).size,
      Object.keys(match.catalog.flags).length,
    )
    match.bots.think = () => neutral()
    const me = match.humans[0],
      others = match.frame.pilots.filter((p) => p !== me)
    for (const unit of match.frame.pilots) Object.assign(unit, { protected: 600 })
    me.protected = 0
    const lights = async (on: boolean) =>
      page
        .locator('[data-driver-lights="' + (on ? 'on' : 'off') + '"]')
        .first()
        .waitFor({ state: 'attached' })
    if (id === 'apocalypse') {
      assert.deepEqual(match.rules.teams, ['kites', 'finches'])
      await lights(false)
      await capture('apocalypse-spawn')
      for (const [scene, x, z, y, yaw] of [
        ['base', -103.5, 0, 30, 1.57],
        ['yard', 4, 110, 0, 0.65],
        ['gate', -237, -232, 0, -0.79],
        ['approach', 325, 116, 0, -1.06],
      ] as const) {
        relocate(me, initialMotion(pos(x, z, y), yaw))
        await capture('apocalypse-' + scene)
        await lights(false)
      }
    } else if (id === 'ashfall') {
      relocate(me, initialMotion(pos(-14, 150), Math.PI - 0.19))
      await lights(false)
      await capture('ashfall')
      relocate(me, initialMotion(pos(220, 141), 0))
      await lights(true)
      await capture('crypt')
      await page.keyboard.press('z')
      await lights(false)
      await capture('manual-off')
      assert.equal(me.headlights, 'off')
      await page.keyboard.press('z')
      await lights(true)
      await page.waitForTimeout(190)
      assert.equal(me.headlights, 'on')
    } else {
      relocate(me, initialMotion(pos(0, 165, 14), 0))
      const [upper, lower, peer] = others
      relocate(upper, initialMotion(pos(96, 96, 28), -Math.PI / 4))
      relocate(lower, initialMotion(pos(-81, 97), 0))
      relocate(peer, initialMotion(pos(55, 128, 14), 0))
      const captured = match.frame.teamFlags.find((b) => b.team !== peer.team)!
      captured.owner = peer.id
      peer.teamFlag = captured.team
      await capture('three-levels')
      assert.ok(upper.y > me.y && lower.y < me.y && peer.y === me.y)
      assert.equal(captured.owner, peer.id)
      await page.keyboard.press('z')
      await lights(true)
      await page.keyboard.press('z')
      await lights(false)
      await capture('highcross')
    }
    console.log(id, match.frame.pilots.length, 'pilots', match.frame.pickups.length, 'flags')
    await page.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await host.close()
}
