import { spawnDriver } from './spawn.js'
import { addTeams, chooseTeam, localMultiplayer } from './host-teams.js'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { createHost } from '../src/server/host.js'
import { launchBrowser } from './chromium.js'
import { dist, wrap } from '../src/shared/geometry.js'

interface Pose {
  x: number
  z: number
  yaw: number
  speed: number
  spin: number
  time: number
  shutter: number
}
declare global {
  interface Window {
    driveSamples: Pose[]
    driveRelease: number
  }
}

const root = 'artifacts/.steering/web'
await build({
  logLevel: 'warn',
  build: { outDir: root },
  plugins: [
    {
      name: 'record-test-camera',
      enforce: 'pre',
      transform(src, id) {
        if (process.env.STAGGER === '1' && id.endsWith('/client/engine.ts')) {
          const start = 'if (now <= this.last) return'
          assert.ok(src.includes(start))
          return (
            'let step=0;\n' +
            src.replace(start, start + ';if(this.active && (++step%5===0||step%43<2))return')
          )
        }
        if (!id.endsWith('/client/render/arena.ts')) return
        const end = 'this.fleet.begin(plan.high)'
        assert.ok(src.includes(end))
        return src.replace(
          end,
          end +
            `
      ;(window.driveSamples??=[]).push({x:this.camera.position.x,z:this.camera.position.z,yaw:-this.camera.rotation.y,
          speed:Math.hypot(viewer.vx,viewer.vz),spin:viewer.spin,time:performance.now(),shutter:this.lighting.shutter.uniforms.shutter.value})
    `,
        )
      },
    },
  ],
})
const host = await createHost({ root })
const port = await host.listen(0)
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
const errs: string[] = []
page.on('pageerror', (e) => errs.push(String(e)))
try {
  await page.addInitScript(() =>
    window.addEventListener('keyup', (e) => {
      window.driveRelease = e.timeStamp
    }),
  )
  await page.goto('http://127.0.0.1:' + port, { waitUntil: 'networkidle' })
  await localMultiplayer(page)
  await click('Private server')
  await addTeams(page, 2)
  await page.getByLabel('Fill with bots to').selectOption('0')
  await click('Off')
  // Measure braking on a clear stretch of ground. A random roof can end
  // mid-turn, where the chassis should keep moving until it lands.
  const random = page.getByRole('switch', { name: 'Random spawns' })
  if ((await random.getAttribute('aria-checked')) === 'true') await random.click()
  await click('Create private room')
  await chooseTeam(page)
  await page.getByRole('button', { name: 'Match menu' }).waitFor()
  await spawnDriver(page)
  await page.locator('.countdown').waitFor({ state: 'hidden' })
  await page.waitForTimeout(450)
  const game = Array.from(host.rooms.rooms.values())[0].match
  const p = game.humans[0]
  assert.equal(game.rules.randomSpawn, false)
  assert.ok(p.grounded, 'grounded steering start')
  let distance = 0,
    heading = 0,
    worst = 0,
    after = 0,
    count = 0,
    reverse = 0,
    rewind = 0,
    exposures = 0
  for (const keys of ['i', 'k', 'j', 'l', 'ij', 'kl', 'il', 'kj', 'i', 'i', 'k', 'j', 'l']) {
    count++
    const before = { ...p }
    for (const key of keys) await page.keyboard.down(key)
    await page.waitForTimeout(count <= 8 ? 193 + count * 9 : 56)
    for (const key of keys) await page.keyboard.up(key)
    const start = await page.evaluate(() => window.driveRelease)
    assert.ok(p.grounded, 'steering route left the ground on ' + keys)
    await page.waitForTimeout(440)
    const {
      samples: data,
      prior,
      blurred,
    } = await page.evaluate((t) => {
      const i = window.driveSamples.findIndex((v) => v.time >= t)
      return {
        samples: window.driveSamples.slice(i),
        prior: window.driveSamples[i - 1],
        blurred: window.driveSamples.slice(0, i).filter((s) => s.shutter > 0).length,
      }
    }, start)
    exposures = blurred
    let last = prior
    for (const sample of data) {
      const forward = (sample.x - last.x) * Math.sin(sample.yaw) - (sample.z - last.z) * Math.cos(sample.yaw)
      const spin = wrap(sample.yaw - last.yaw)
      reverse = Math.max(reverse, (keys.includes('k') ? 1 : keys.includes('i') ? -1 : 0) * forward)
      rewind = Math.max(rewind, (keys.includes('j') ? 1 : keys.includes('l') ? -1 : 0) * spin)
      last = sample
    }
    assert.ok(data.length >= 3, 'missing rendered frames after releasing ' + keys)
    const settled = data.findIndex((s) => s.speed < 0.00001 && Math.abs(s.spin) < 0.00001)
    assert.ok(settled !== -1 && data.length - settled > 2, 'no rest for ' + keys)
    const first = data[settled]
    assert.ok(
      dist(p, before) > 0.001 || Math.abs(wrap(p.yaw - before.yaw)) > 0.0001,
      'missing movement for ' + keys,
    )
    for (const v of data.slice(settled)) {
      assert.equal(v.shutter, 0, 'the stopped view is sharp')
      distance = Math.max(distance, dist(v, first))
      heading = Math.max(heading, Math.abs(wrap(first.yaw - v.yaw)))
    }
    worst = Math.max(worst, first.time - start)
    after = Math.max(after, dist(first, p))
    console.log(
      keys +
        ' · ' +
        Math.round(first.time - start) +
        'ms · ' +
        dist(first, p).toFixed(5) +
        ' m · ' +
        Math.abs(wrap(first.yaw - p.yaw)).toFixed(6) +
        ' rad',
    )
  }
  console.log({ count, maxStopMs: Math.round(worst), distance, heading, after, reverse, rewind, exposures })
  assert.ok(reverse < 0.002 && rewind < 0.00005)
  if (process.env.GPU === '1') assert.ok(exposures > 0)
  assert.ok(distance < 0.002 && heading < 0.00004 && after < 0.002)
  assert.deepEqual(errs, [])
} finally {
  await browser.close()
  await host.close()
}
