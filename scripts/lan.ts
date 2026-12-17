import { spawnDriver } from './spawn.js'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import type { Page } from 'playwright'
import { launchBrowser } from './chromium.js'
import { addTeams, chooseTeam, localMultiplayer } from './host-teams.js'
import { createHost } from '../src/server/host.js'

const dir = 'artifacts/checks/lan/'
await mkdir(dir, { recursive: true })
const server = await createHost({
  lan: { links: () => [{ address: '127.0.0.2', netmask: '255.0.0.0' }], multicastPort: 0 },
})
const base = 'http://127.0.0.1:' + (await server.listen(0))
const b = await launchBrowser()
const errors: string[] = []
async function page() {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } })
  p.setDefaultTimeout(12000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(base, { waitUntil: 'networkidle' })
  return p
}
const click = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).click()
const servers = async (p: Page) => {
  await localMultiplayer(p)
  await click(p, 'LAN & hosts')
}
async function snap(p: Page, file: string) {
  await p.waitForTimeout(280)
  await p.screenshot({ path: dir + file + '.png' })
}
try {
  const host = await page()
  await servers(host)
  await click(host, 'Share on LAN')
  const location = await host.getByLabel('LAN address').inputValue()
  assert.equal(new URL(location).hostname, '127.0.0.2')
  await snap(host, 'share')
  await click(host, 'Private server')
  await addTeams(host, 2, true)
  await click(host, 'Create private room')
  await chooseTeam(host)
  await host.getByRole('button', { name: 'Start match' }).waitFor()
  const game = [...server.rooms.rooms.values()][0]
  await host.evaluate(
    "Object.defineProperty(navigator,'clipboard',{value:{writeText:(url)=>document.body.dataset.link=url},configurable:true});true",
  )
  await click(host, 'Copy invite')
  const invite = await host.evaluate(() => document.body.dataset.link!)
  assert.equal(invite, location + '/?room=' + game.code)
  const guest = await page()
  await servers(guest)
  await guest.getByLabel('Server address or invite').fill(invite)
  await click(guest, 'Connect')
  await guest.waitForURL(invite)
  await click(guest, 'Join')
  await chooseTeam(guest, 'rays')
  await click(guest, 'Ready up')
  await click(host, 'Start match')
  await guest.getByRole('button', { name: 'Match menu' }).waitFor()
  await Promise.all([spawnDriver(host), spawnDriver(guest)])
  assert.equal(game.match.humans.length, 2)
  await snap(guest, 'connected')
  await click(host, 'Match menu')
  await click(host, 'Leave match')
  await servers(host)
  await click(host, 'Stop sharing')
  await click(host, 'Disconnect LAN players')
  await host.getByRole('button', { name: 'Share on LAN' }).waitFor()
  await guest
    .getByText(/connection closed|lost connection|connection lost|disconnected|closed/i)
    .first()
    .waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Verified optional LAN sharing, a LAN invite, connection, lobby handoff and independent shutdown.',
  )
} catch (e) {
  for (const [i, c] of b.contexts().entries())
    if (c.pages().length) await snap(c.pages()[0], 'failure' + i).catch(() => {})
  throw e
} finally {
  await b.close()
  await server.close()
}
