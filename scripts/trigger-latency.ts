import { spawnDriver } from './spawn.js'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { build } from 'vite'
import { createHost } from '../src/server/host.js'
import { initialMotion, relocate } from '../src/shared/motion.js'
import { launchBrowser } from './chromium.js'
import { addTeams, chooseTeam, localMultiplayer } from './host-teams.js'

interface Draw {
  at: number
  z: number
  vz: number
  flag: string
  portal?: number
  confirmed: number
  slots: number[]
  own: { id: number; z: number; request: number }[]
}
declare global {
  interface Window {
    draws: Draw[]
    presses: number[]
    played: number[]
  }
}

// Use the actual keyboard, WebSocket, session, cockpit, and draw path. The
// probe is inserted in a separate QA build and never appears in the game.
const root = 'artifacts/.latency/web'
const results = 'artifacts/checks/latency'
await mkdir(results, { recursive: true })
await build({
  logLevel: 'error',
  build: { outDir: root },
  plugins: [
    {
      name: 'observe-driver-frames',
      enforce: 'pre',
      transform(src, id) {
        if (!id.endsWith('/client/session.ts')) return
        const end = 'this.sceneTime = 0'
        const cue = 'const cue = this.present(e, f, viewer, now)'
        assert.ok(src.includes(end) && src.includes(cue))
        const probe = `import { apertureTick } from './presentation.js'
          import { aperture } from '../shared/door.js'
          `
        return (probe + src)
          .replace(
            cue,
            cue +
              "\n if(e.who === viewer.id && (e.kind === 'fire' || e.kind === 'door')) window.played.push(e.request)",
          )
          .replace(
            end,
            end +
              `
        ;window.draws.push({
          at:performance.now(),z:viewer.z,vz:viewer.vz,slots:[...viewer.slots],
          flag:viewer.flag,portal:viewer.door ? aperture(viewer.door,apertureTick(f)).z : undefined,
          confirmed:this.viewer?.seq??0,
          own:f.shots.filter(q=>q.owner===viewer.id).map(({id,z,request})=>({id,z,request})),
        })
        `,
          )
      },
    },
  ],
})
const host = await createHost({ root })
const port = await host.listen(0)
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errors: string[] = []
page.on('pageerror', (e) => errors.push(e.message))
const up = Number(process.env.UP_MS ?? 90),
  down = Number(process.env.DOWN_MS ?? 140)
const packets: number[] = []
const uses: number[] = []
let closed = false
try {
  await page.addInitScript(() => {
    localStorage.setItem(
      'beezers.profile.v3',
      JSON.stringify({ quality: 'auto', steering: 'keys', muted: true }),
    )
    window.draws = []
    window.played = []
    window.presses = []
    addEventListener(
      'keydown',
      (e) => {
        if (!e.repeat && ['KeyF', 'KeyE', 'KeyD'].includes(e.code)) window.presses.push(performance.now())
      },
      true,
    )
  })
  await page.routeWebSocket(/.*/, (socket) => {
    const server = socket.connectToServer()
    socket.onMessage((data) => {
      if (typeof data === 'string') {
        const msg = JSON.parse(data)
        if (msg.op === 'input' && msg.fire && msg.launch && msg.pose) packets.push(msg.seq)
        if (msg.op === 'input' && msg.use && msg.launch && msg.pose) uses.push(msg.seq)
      }
      setTimeout(() => {
        if (!closed) server.send(data)
      }, up)
    })
    server.onMessage((data) =>
      setTimeout(() => {
        if (!closed) socket.send(data)
      }, down),
    )
  })
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await page.goto('http://127.0.0.1:' + port, { waitUntil: 'networkidle' })
  await localMultiplayer(page)
  await click('Private server')
  await addTeams(page, 2)
  await page.getByLabel('Fill with bots to').selectOption('0')
  await click('Off')
  await click('Create private room')
  await chooseTeam(page)
  await page.getByRole('button', { name: 'Match menu' }).waitFor()
  await spawnDriver(page)
  const g = [...host.rooms.rooms.values()][0].match
  const me = g.humans[0]
  relocate(me, initialMotion({ x: -197, y: 0, z: 133 }, 0))
  await page.waitForFunction(() => window.draws.at(-1)?.z === 133)
  await page.waitForTimeout(900)
  await page.keyboard.down('i')
  await page.waitForTimeout(200)
  await page.keyboard.press('f')
  await page.waitForFunction(() => window.draws.at(-1)?.own.length === 1)
  if (process.env.LATENCY_SCREENSHOT) await page.screenshot({ path: results + '/first.png' })
  await page.waitForTimeout(310)
  await page.keyboard.press('e')
  await page.waitForTimeout(100)
  await page.keyboard.up('i')
  await page.waitForTimeout(620 + up + down)
  const { draws, presses, played } = await page.evaluate(() => ({
    draws: window.draws,
    presses: window.presses,
    played: window.played,
  }))
  assert.deepEqual(errors, [])
  assert.equal(presses.length, 2)
  assert.equal(packets.length, 2)
  assert.deepEqual(played, packets)
  const timings = presses.map((at, i) => {
    const request = packets[i]
    const shown = draws.find((d) => d.at >= at && d.own.some((q) => q.request === request))!
    const ack = draws.find((d) => d.at >= at && d.confirmed >= request)!
    const first = draws.find((d) => d.at >= at)!
    assert.ok(ack && shown)
    assert.equal(first, shown, 'input must be visible on the first gameplay draw')
    assert.ok(shown.slots.filter((n) => n > 0).length >= i + 1)
    assert.ok(shown.at < ack.at || (!up && !down))
    const ids = new Set<number>()
    const early = draws.filter((d) => d.at >= shown.at && d.at <= Math.min(shown.at + 850, ack.at + 70))
    const positions = early.map((d) => d.own.find((q) => q.request === request)?.z)
    for (let i = 1; i < positions.length; i++) {
      const start = positions[i - 1],
        end = positions[i]
      if (start !== undefined && end !== undefined && start > 28 && end > 28)
        assert.ok(end < start, 'unexpected stop or reversal while awaiting confirmation')
    }
    for (const draw of draws) {
      const local = draw.own.filter((q) => q.request === request)
      assert.ok(local.length <= 1)
      for (const q of local) ids.add(q.id)
    }
    assert.equal(ids.size, 1)
    return { request, toDrawMs: +(shown.at - at).toFixed(2), toAckMs: +(ack.at - at).toFixed(2), draw: 1 }
  })
  const stopped = draws.filter((d) => d.at > presses[1] + 200)
  assert.ok(stopped.length > 3 && stopped.every((d) => d.vz === 0))
  const drift = Math.max(...stopped.map((d) => Math.abs(d.z - stopped[0].z)))
  assert.equal(drift, 0)
  assert.ok(Math.abs(me.z - stopped[0].z) < 0.0001)
  // Simulate a divergent endpoint without a warp or a fresh life. Require
  // the next launch to use the recovered cockpit over the real connection.
  const placement = me.placement
  assert.ok(Math.abs(me.z - 133) > 3)
  me.z = 133
  g.flags.equip(me, g.catalog.flags['dimension-door'])
  await page.waitForFunction(() => {
    const p = window.draws.at(-1)
    return p?.flag === 'dimension-door' && p.z === 133
  })
  await page.keyboard.press('d')
  await page.waitForTimeout(540 + up + down)
  const portal = await page.evaluate(() => {
    const press = window.presses.at(-1)!
    return { press, frames: window.draws.filter((d) => d.at >= press), played: window.played }
  })
  assert.deepEqual(errors, [])
  assert.equal(me.placement, placement)
  assert.equal(uses.length, 1)
  assert.deepEqual(portal.played, [...packets, ...uses])
  const first = portal.frames[0]
  const ack = portal.frames.find((d) => d.confirmed >= uses[0])
  assert.ok(me.door && ack && first.portal !== undefined && first.at < ack.at)
  assert.ok(Math.abs(first.portal - me.door.from.z) < 0.001)
  let last = Infinity
  for (const d of portal.frames) {
    assert.ok(d.portal !== undefined && d.portal < last, 'portal stalled or reversed on confirmation')
    last = d.portal
  }
  const door = {
    toDrawMs: +(first.at - portal.press).toFixed(2),
    toAckMs: +(ack.at - portal.press).toFixed(2),
  }
  const report = { up, down, draws: draws.length, drift, timings, door }
  await writeFile(results + '/timings.json', JSON.stringify({ ...report, frames: draws, portal }, null, 2))
  console.log(JSON.stringify(report))
} finally {
  closed = true
  await browser.close()
  await host.close()
}
