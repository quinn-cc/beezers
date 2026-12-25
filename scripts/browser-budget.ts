// Run an actual four-tank match in Chromium with SwiftShader (default) or
// GPU=1. Count WebGL submissions, not animation callbacks skipped by pacing.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createHost } from '../src/server/host.js'
import { initialMotion, relocate } from '../src/shared/motion.js'
import { launchBrowser } from './chromium.js'
import { spawnDriver } from './spawn.js'

type Sample = { t: number; calls: number; vertices: number; pixels: number }
declare global {
  interface Window {
    budgetSamples: Sample[]
  }
}

const root = process.env.WEB_ROOT || 'dist/web'
const out = process.env.CHECKS || 'artifacts/checks/browser-budget'
const width = Number(process.env.WIDTH || 1280),
  height = Number(process.env.HEIGHT || 720)
const density = Number(process.env.DENSITY || 1)
const map = process.env.MAP || 'windward'
const quality = process.env.QUALITY || 'default'
const duration = Number(process.env.SAMPLE_MS || 9000)
await mkdir(out, { recursive: true })
const host = await createHost({ root })
const browser = await launchBrowser()
let ready = false,
  actualMap = ''
const arrange = setInterval(() => {
  if (ready) return
  for (const { match } of host.rooms.rooms.values()) {
    const me = match.humans[0]
    if (!me?.hp) continue
    actualMap = match.rules.map
    for (const bot of match.frame.pilots.filter((p) => p.bot)) match.remove(bot.id)
    match.frame.stage = 'play'
    match.frame.remaining = 600
    for (const [i, [x, z, yaw]] of [
      [0, 180, 0],
      [-8, 162, 2],
      [9, 158, Math.PI],
      [0, 142, 1],
    ].entries()) {
      const pilot = i ? match.add('view' + i, 'Lookout ' + i, match.rules.teams[i % 2], me.model) : me
      relocate(pilot, initialMotion({ x, y: 0, z }, yaw))
    }
    ready = true
    break
  }
}, 10)
try {
  const url = 'http://127.0.0.1:' + (await host.listen(0))
  const errors: string[] = []
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: density })
  page.setDefaultTimeout(60000)
  page.on('pageerror', (e) => {
    if (!errors.length) console.error(e.message)
    errors.push(e.message)
  })
  await page.addInitScript(
    ({ quality, map }) => {
      localStorage.setItem(
        'beezers.profile.v3',
        JSON.stringify({
          name: 'Meter',
          map,
          muted: true,
          steering: 'keys',
          ...(quality === 'default' ? {} : { quality }),
        }),
      )
      window.budgetSamples = []
      let calls = 0,
        vertices = 0,
        pixels = 0
      const gl = WebGL2RenderingContext.prototype as unknown as Record<string, (...args: number[]) => void>
      for (const op of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
        const raw = gl[op]
        gl[op] = function (this: WebGL2RenderingContext, ...args: number[]) {
          if ((this.canvas as HTMLCanvasElement).id === 'world') {
            if (!calls) pixels = this.canvas.width * this.canvas.height
            calls++
            vertices +=
              (op.startsWith('drawElements') ? args[1] : args[2]) *
              (op.endsWith('Instanced') ? args.at(-1)! : 1)
          }
          return raw.apply(this, args)
        }
      }
      const sample = {
        record() {
          if (calls) window.budgetSamples.push({ t: performance.now(), calls, vertices, pixels })
          calls = vertices = 0
          requestAnimationFrame(sample.record)
        },
      }
      requestAnimationFrame(sample.record)
    },
    { quality, map },
  )
  await page.goto(url)
  await page.getByRole('button', { name: 'Quick Play', exact: true }).click()
  await page.getByRole('button', { name: 'Match menu' }).waitFor()
  await spawnDriver(page)
  await page.waitForTimeout(4500)
  const device = await page.evaluate(() => {
    const gl = document.querySelector<HTMLCanvasElement>('#world')!.getContext('webgl2')!
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
  })
  await page.waitForTimeout(1200)
  const start = await page.evaluate(() => window.budgetSamples.length)
  await page.waitForTimeout(duration)
  const { samples, stats } = await page.evaluate(
    (start) => ({
      samples: window.budgetSamples.slice(start),
      stats: { ...document.getElementById('world')!.dataset },
    }),
    start,
  )
  assert.equal(ready, true)
  assert.equal(actualMap, map)
  const pilots = Array.from(host.rooms.rooms.values()).find((r) => r.match.humans.length)?.match.frame.pilots
  assert.equal(pilots?.filter((p) => p.hp > 0).length, 4)
  assert.ok(
    samples.length >= 3,
    'Too few rendered frames ' + JSON.stringify({ start, stats, errors: errors.slice(0, 2) }),
  )
  const intervals = samples
    .slice(1)
    .map((v, i) => v.t - samples[i].t)
    .sort((a, b) => a - b)
  const elapsed = samples.at(-1)!.t - samples[0].t
  const mean = (key: keyof Sample) => Math.round(samples.reduce((n, s) => n + s[key], 0) / samples.length)
  const percentile = (p: number) => +intervals[Math.floor(p * (intervals.length - 1))].toFixed(1)
  console.log(
    JSON.stringify({
      map,
      quality,
      device,
      width,
      height,
      density,
      frames: samples.length,
      seconds: +(elapsed / 1000).toFixed(2),
      fps: +((1000 * intervals.length) / elapsed).toFixed(2),
      medianMs: percentile(0.5),
      p95Ms: percentile(0.95),
      draws: mean('calls'),
      vertices: mean('vertices'),
      pixels: mean('pixels'),
      stats,
    }),
  )
  await page.screenshot({ path: join(out, map + '-' + quality + '.png') })
  assert.deepEqual(errors, [])
} finally {
  clearInterval(arrange)
  await browser.close()
  await host.close()
}
