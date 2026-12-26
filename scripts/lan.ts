import { spawnDriver } from './spawn.js'
import { relayArena } from './installed-phone.js'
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
async function page(url = base) {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } })
  p.setDefaultTimeout(25000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url, { waitUntil: 'networkidle' })
  return p
}
const click = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).click()
// Operator-side sharing remains available independently of the player menu.
const sharing = (p: Page, kind: 'share' | 'stop') =>
  p.evaluate(async (kind) => {
    const response = await fetch('/api/lan', {
      method: 'POST',
      headers: { 'X-Beezers': 'lan', 'Content-Type': 'application/json' },
      body: JSON.stringify(kind === 'share' ? { kind, address: '127.0.0.2' } : { kind }),
    })
    if (!response.ok) throw Error(await response.text())
    return response.json()
  }, kind)
async function snap(p: Page, file: string) {
  await p.waitForTimeout(280)
  await p.screenshot({ path: dir + file + '.png' })
}
// Start each desktop browser on its own local server. Both must hand off to
// the same third server for an internet invite without contacting production.
async function onlineRoom() {
  const other = await createHost()
  const online = await createHost()
  try {
    const guestBase = 'http://127.0.0.1:' + (await other.listen(0))
    const arena = 'http://127.0.0.1:' + (await online.listen(0))
    const host = await page(base + '/?multiplayer=host')
    const guest = await page(guestBase + '/?multiplayer=code')
    for (const p of [host, guest]) {
      await p.route('https://beezers.io/**', async (route) => {
        const url = new URL(route.request().url())
        const response = await route.fetch({ url: arena + url.pathname + url.search })
        await route.fulfill({ response })
      })
      await relayArena(p, arena, 'https://beezers.io')
    }
    await click(host, 'Host on Beezers.io')
    await host.waitForURL('https://beezers.io/?multiplayer=host')
    await addTeams(host, 2, true)
    await click(host, 'Create private room')
    await chooseTeam(host)
    const code = await host.locator('.share .copy-row b').innerText()
    assert.match(code, /^[A-Z2-9]{6}$/)
    const room = online.rooms.rooms.get(code)!
    assert.ok(room.unlisted && !online.rooms.list().some((r) => r.code === code))
    await guest.getByLabel('Room code').fill(code.toLowerCase())
    await guest.locator('.loader').waitFor({ state: 'hidden' })
    assert.equal(await guest.getByRole('alert').count(), 0)
    await snap(guest, 'online-code')
    await click(guest, 'Find room on Beezers.io')
    await guest.waitForURL('https://beezers.io/?room=' + code)
    await click(guest, 'Join')
    await chooseTeam(guest, 'rays')
    await click(guest, 'Ready up')
    await click(host, 'Start match')
    for (const p of [host, guest]) await p.getByRole('button', { name: 'Match menu' }).waitFor()
    assert.equal(room.match.humans.length, 2)
    assert.equal(server.rooms.rooms.size + other.rooms.rooms.size, 0)
    await guest.keyboard.press('F12')
    await guest.getByRole('button', { name: 'Quick Play', exact: true }).waitFor()
    await host.close()
    await guest.close()
    console.log('Two independent local games joined an unlisted online room by code. F12 returned home.')
  } finally {
    await other.close()
    await online.close()
  }
}
try {
  await onlineRoom()
  const host = await page()
  await localMultiplayer(host)
  await click(host, 'Private server')
  await host.getByRole('button', { name: 'Host on Beezers.io' }).waitFor()
  assert.equal(await host.getByText('LAN & hosts').count(), 0)
  const location = (await sharing(host, 'share')).addresses[0]
  await host.reload({ waitUntil: 'networkidle' })
  await localMultiplayer(host)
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
  await localMultiplayer(guest)
  await click(guest, 'Join by code')
  const input = guest.getByLabel('Room code')
  await input.fill('https://example.test/?room=bad')
  await guest.getByText(/Paste a full invite link/).waitFor()
  assert.equal(await guest.getByRole('button', { name: 'Connect', exact: true }).count(), 0)
  await input.fill('ABC')
  await input.evaluate((field, text) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  }, invite)
  assert.equal(await input.inputValue(), game.code)
  await guest.getByText(location, { exact: true }).waitFor()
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
  await sharing(host, 'stop')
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
