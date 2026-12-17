import { spawnDriver } from './spawn.js'
import { addTeams, chooseTeam, localMultiplayer } from './host-teams.js'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { build } from 'vite'
import { createHost } from '../src/server/host.js'
import { neutral } from '../src/shared/types.js'
import { initialMotion, relocate } from '../src/shared/motion.js'
import { launchBrowser } from './chromium.js'

type RecordFrame = {
  t: number
  now: number
  ms: number
  eye: number
  ground: number
  z: number
  vz: number
  other: number
  flag: string
  draws: number
  sky: number
}
declare global {
  interface Window {
    ride: RecordFrame[]
    firstUses: number[]
    newPrograms: () => string[][]
  }
}

// Observe the camera and a constant-speed remote tank at presentation time.
// No instrumentation or test-only commands are shipped in either build.
const root = 'artifacts/.cadence/web'
await build({
  logLevel: 'warn',
  build: { outDir: root },
  plugins: [
    {
      name: 'observe-rendered-frame',
      enforce: 'pre',
      transform(src, id) {
        if (!id.endsWith('/client/session.ts')) return
        const end = 'this.sceneTime = 0'
        assert(src.includes(end))
        return src.replace(
          end,
          end +
            `
    ;(window.ride??=[]).push({
      t:t*1000, now:performance.now(), ms:performance.now()-now,
      eye:this.field.camera.position.y,ground:viewer.y,z:viewer.z,vz:viewer.vz,
      other:f.pilots.find(v=>v.id==='pace')?.z,flag:viewer.flag,
      draws:renderer.info.render.calls,
      sky:this.field.sky.root.material.uniforms.sky.value.image?.width ?? 0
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
const width = Number(process.env.WIDTH ?? 1920)
const page = await browser.newPage({ viewport: { width, height: Math.round((width * 9) / 16) } })
const errors: string[] = []
const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
const sleep = (ms: number) => page.waitForTimeout(ms)
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text().slice(0, 700))
})
const lateSky = process.env.DELAY_SKY === '1'
let releaseSky!: () => void
const loadingSky = new Promise<void>((resolve) => {
  releaseSky = resolve
})
try {
  await page.addInitScript(
    ({ quality, uncapped }) =>
      localStorage.setItem(
        'beezers.profile.v3',
        JSON.stringify({ quality, frameCap: uncapped ? 0 : 60, steering: 'keys', muted: true }),
      ),
    { quality: process.env.QUALITY ?? 'auto', uncapped: process.env.UNCAPPED === '1' },
  )
  await page.goto('http://127.0.0.1:' + port, { waitUntil: 'networkidle' })
  if (lateSky)
    await page.route('**/art/sky/*-8k.webp', async (route) => {
      await loadingSky
      await route.continue().catch(() => {})
    })
  await localMultiplayer(page)
  await click('Private server')
  await addTeams(page, 2)
  await page.getByLabel('Fill with bots to').selectOption('0')
  await click('Off')
  await click('Create private room')
  await chooseTeam(page)
  await page.getByRole('button', { name: 'Match menu' }).waitFor()
  await spawnDriver(page)
  await page.locator('.countdown').waitFor({ state: 'hidden' })
  const game = Array.from(host.rooms.rooms.values())[0].match
  const me = game.humans[0]
  const pace = game.add('pace', 'Pace', game.rules.teams[1], me.model)
  relocate(me, initialMotion({ x: -197, y: 0, z: 133 }, 0))
  relocate(pace, initialMotion({ x: -211, y: 0, z: 121 }, 0))
  const advance = game.advance.bind(game)
  game.advance = () => {
    game.input(pace.id, { op: 'input', seq: game.frame.tick + 1, ...neutral(), drive: 0.8 })
    advance()
  }
  // Reading the adapter string forces a GPU sync. Do it before settling
  // and starting the timed sample, particularly on unlocked browsers.
  const adapter = await page.evaluate(() => {
    const gl = document.querySelector<HTMLCanvasElement>('canvas[data-engine]')!.getContext('webgl2')!
    const d = gl.getExtension('WEBGL_debug_renderer_info')
    return gl.getParameter(d?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
  })
  const stall = Number(process.env.STARTUP_STALL_MS ?? 0)
  assert(Number.isFinite(stall) && stall >= 0 && stall <= 2000)
  if (stall)
    await page.evaluate((ms) => {
      // Block just the test tab, as a slow shader compilation would.
      // The separate authoritative server keeps sending snapshots.
      const start = performance.now()
      while (performance.now() - start < ms) {}
    }, stall)
  await sleep(1150)
  await page.evaluate(() => {
    window.ride = []
    window.firstUses = []
    const gl = document.querySelector<HTMLCanvasElement>('canvas[data-engine]')!.getContext('webgl2')!
    const info = gl.getProgramInfoLog
    // Inspect a late program only after the drive. Reading GL state in the
    // hot path can itself cause a large apparent hitch.
    const programs: WebGLProgram[] = []
    window.newPrograms = () =>
      programs.map((p) =>
        gl.isProgram(p) ? (gl.getAttachedShaders(p) ?? []).map((s) => gl.getShaderSource(s) ?? '') : [],
      )
    gl.getProgramInfoLog = function (program) {
      programs.push(program)
      window.firstUses.push(window.ride.length)
      return info.call(gl, program)
    }
  })
  const give = (flag: string) => {
    game.frame.pickups = [{ x: me.x, y: me.y, z: me.z, flag, id: 10000, cooldown: 0, expires: 8 }]
  }
  await sleep(450)
  give('tiny')
  await sleep(580)
  await page.keyboard.press('q')
  releaseSky()
  await sleep(1850)
  const returned = me.flag
  if (returned) game.flags.clear(me)
  game.frame.pickups = []
  await sleep(460)
  await page.keyboard.down('i')
  await sleep(740)
  for (const flag of ['laser', 'tiny', 'thief', 'high-speed', 'shield']) {
    give(flag)
    await sleep(530)
    await page.keyboard.press('q')
    await sleep(535)
  }
  await sleep(500)
  await page.keyboard.up('i')
  await sleep(730)
  const { samples, firstUses, programs } = await page.evaluate(() => ({
    samples: window.ride,
    firstUses: window.firstUses,
    programs: window.newPrograms(),
  }))
  const times: number[] = [],
    work: number[] = [],
    remote: number[] = [],
    drive: number[] = [],
    rides: number[] = []
  for (let i = 1; i < samples.length; i++) {
    const p = samples[i - 1],
      v = samples[i],
      ms = v.t - p.t
    if (ms <= 0) continue
    times.push(ms)
    work.push(v.ms)
    if (v.other != null && p.other != null) remote.push(Math.abs(((p.other - v.other) * 1000) / ms - 20))
    if (v.vz === -25 && p.vz === -25 && v.flag === p.flag)
      drive.push(Math.abs(((p.z - v.z) * 1000) / ms - 25))
    rides.push((Math.abs(v.eye - p.eye) * 1000) / ms)
  }
  const summary = (v: number[]) => {
    v.sort((a, b) => a - b)
    return [0.5, 0.95, 0.99, 1].map((f) => Number(v[Math.floor(f * (v.length - 1))]?.toFixed(4)))
  }
  const report = {
    adapter,
    width,
    stall,
    frames: samples.length,
    returned,
    ground: Math.max(...samples.map((p) => Math.abs(p.ground))),
    maxEyeStep: Math.max(...samples.slice(1).map((p, i) => Math.abs(p.eye - samples[i].eye))),
    frameMs: summary(times),
    workMs: summary(work),
    eyeSpeed: summary(rides),
    remoteSpeedError: summary(remote),
    localSpeedError: summary(drive),
    remoteStalls: remote.filter((v) => v > 19.9).length,
    localHitches: drive.filter((v) => v > 1).length,
    firstUses,
    skyWidths: [...new Set(samples.map((s) => s.sky))],
    flags: [...new Set(samples.map((v) => v.flag))],
    errors,
  }
  const output = 'artifacts/visuals/matches'
  await mkdir(output, { recursive: true })
  await writeFile(output + '/cadence.json', JSON.stringify({ report, samples, programs }))
  console.log(report)
  assert.deepEqual(errors, [])
  if (lateSky) assert.deepEqual(report.skyWidths, [0, 8192])
  assert.deepEqual(firstUses, [], 'Power changes should never require first-time shader queries')
  assert.equal(returned, '')
  assert.equal(report.flags.length, 6)
  assert.equal(report.ground, 0)
  assert.ok(report.eyeSpeed[3] < 10)
  assert.ok(report.remoteSpeedError[1] < 1)
  assert.ok(report.localSpeedError[1] < 0.25)
} finally {
  releaseSky()
  await browser.close()
  await host.close()
}
