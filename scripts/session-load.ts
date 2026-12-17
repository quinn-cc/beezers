import { spawnDriver } from './spawn.js'
import { addTeams, chooseTeam, localMultiplayer } from './host-teams.js'
import { strict as assert } from 'node:assert'
import { mkdir, writeFile } from 'node:fs/promises'
import { build } from 'vite'
import { initialMotion, relocate } from '../src/shared/motion.js'
import { createHost } from '../src/server/host.js'
import { launchBrowser } from './chromium.js'

type Submission = [time: number, volumes: number, pressure: number, drawMs: number, delayMs: number]

// Long animation frame timing is optional. Capture the duration and source
// of slow callbacks without recording URLs or page contents.
type SlowFrame = PerformanceEntry & {
  renderStart?: number
  styleAndLayoutStart?: number
  scripts?: { invoker: string; duration: number; executionStart: number }[]
}
declare global {
  interface Window {
    matchDraws?: Submission[]
  }
}

// Measure scene submissions separately from animation callbacks. Auto pacing,
// half rate and the software fence can all skip draws. The observer only
// exists in this test build. It never forces a graphics readback.
function drawStats(rows: Submission[]) {
  const bins = { all: [] as number[], quiet: [] as number[], one: [] as number[], several: [] as number[] }
  let maxVolumes = 0,
    maxPressure = 0
  for (let i = 0; i < rows.length; i++) {
    const [at, count, pressure] = rows[i]
    maxVolumes = Math.max(count, maxVolumes)
    maxPressure = Math.max(pressure, maxPressure)
    if (i + 1 >= rows.length) continue
    const gap = rows[i + 1][0] - at
    if (gap <= 0) continue
    bins.all.push(gap)
    // The next draw can be delayed by the one just submitted. Asynchronous
    // GPU queues can spread that work over more than one callback.
    bins[count > 1 ? 'several' : count === 1 ? 'one' : 'quiet'].push(gap)
  }
  const summarize = (times: number[]) => {
    if (!times.length) return
    times.sort((a, b) => a - b)
    const percentile = (p: number) => +times[Math.floor((times.length - 1) * p)].toFixed(2)
    return {
      intervals: times.length,
      fps: +((1000 * times.length) / times.reduce((a, b) => a + b, 0)).toFixed(2),
      p95: percentile(0.95),
      p99: percentile(0.99),
      peak: percentile(1),
      over25ms: times.filter((t) => t > 25).length,
    }
  }
  return {
    maxVolumes,
    maxPressure,
    all: summarize(bins.all),
    quiet: summarize(bins.quiet),
    one: summarize(bins.one),
    several: summarize(bins.several),
  }
}

const web = 'artifacts/.load/web'
const out = 'artifacts/visuals/matches' + (process.env.CHROMIUM_BIN ? '/installed' : '')
await mkdir(out, { recursive: true })
await build({
  logLevel: 'warn',
  build: { outDir: web },
  plugins: [
    {
      name: 'observe-draw-cadence',
      enforce: 'pre',
      transform(code, id) {
        if (!id.endsWith('/client/engine.ts')) return
        const mark = 'this.counter.drawn(now)'
        const before = 'if (this.active) this.active.draw(this.renderer, now / 1000, dt, true)'
        assert.ok(code.includes(mark) && code.includes(before))
        return code
          .replace(before, 'const drawStartMs = performance.now()\n    ' + before)
          .replace(
            mark,
            mark +
              '\n    window.matchDraws?.push([now, Number(this.canvas.dataset.plumes || 0), this.gpu.pressure, performance.now()-drawStartMs, drawStartMs-now])',
          )
      },
    },
  ],
})
const host = await createHost({ root: web })
const port = await host.listen(0)
const browser = await launchBrowser()
const width = Number(process.env.WIDTH || 1920)
const height = Number(process.env.HEIGHT ?? Math.round((width * 9) / 16))
const seconds = Number(process.env.SECONDS_IN_MATCH || 20)
const capture = process.env.CAPTURE === '1'
const tour = process.env.TOUR === '1'
const blasts = process.env.BLASTS === '1'
const pacing = process.env.PACING ?? 'auto'
assert.ok(['auto', 'native', 'half'].includes(pacing))
if (capture) assert.equal(process.env.GPU, '1', 'Capture checks require hardware rendering. Use GPU=1.')
const errors: string[] = []
try {
  for (const quality of (process.env.QUALITY ?? 'auto,ultra,low').split(',')) {
    const viewport = { width, height }
    const page = await browser.newPage({
      viewport,
      ...(capture ? { recordVideo: { dir: 'artifacts/.load/captures', size: viewport } } : {}),
    })
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 1000))
    })
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.addInitScript(
      ({ quality, pacing, uncapped }) =>
        localStorage.setItem(
          'beezers.profile.v3',
          JSON.stringify({ quality, pacing, frameCap: uncapped ? 0 : 60, steering: 'keys', muted: true }),
        ),
      { quality, pacing, uncapped: process.env.UNCAPPED === '1' },
    )
    await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle' })
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await localMultiplayer(page)
    await click('Private server')
    await addTeams(page, 4)
    await page.getByLabel('Player limit', { exact: true }).selectOption('24')
    await page.getByLabel('Fill with bots to', { exact: true }).selectOption('24')
    await click('Create private room')
    await chooseTeam(page)
    await page.getByRole('button', { name: 'Match menu' }).waitFor()
    await spawnDriver(page)
    await page.locator('.countdown').waitFor({ state: 'hidden' })
    const game = Array.from(host.rooms.rooms.values()).find((g) => g.match.humans.length)?.match
    assert.ok(game)
    assert.equal(game.frame.pilots.length, 24)
    const [driver] = game.humans
    const startTick = game.frame.tick
    let shots = 0,
      maxShots = 0,
      seenId = 0,
      lastDeath = 0
    // Optional artificial test. Force changes in materials and views in
    // a private in-process arena to find shader variants that compile late.
    const powers = Object.values(game.catalog.flags)
    const visits = [
      [0, 194, 0, 0],
      [-23, 165, 1.21, -1.034],
      [-12, 159, 2, -Math.PI / 2],
      [-1, 166, 0, Math.PI],
      [171, 137, 2.9, 0.048],
      [48, 159, 4, -Math.PI / 2],
      [0, 0, 6, Math.PI / 2],
      [0, -186, 1, Math.PI],
    ]
    let section = 0,
      burstCount = 0
    const track = setInterval(() => {
      const f = game.frame
      if (blasts && f.tick - startTick > 60 + 206 * burstCount) {
        const stage = burstCount++ % 4
        const [x, z, y, yaw] = visits[stage === 1 || stage === 3 ? 1 : 0]
        relocate(driver, initialMotion({ x, z, y }, yaw), { protected: 2.4 })
        const count = stage === 3 ? 7 : 1
        for (let i = 0; i < count; i++) {
          const span = stage === 2 ? 0.4 : 7 + i * 3
          const a = yaw + i * 0.11 * Math.cos(i * 2)
          game.emit('blast', { x: x + Math.sin(a) * span, y, z: z - Math.cos(a) * span }, 'lab' + i, {
            defeat: 'blast',
            team: driver.team,
          })
        }
      }
      if (tour && f.tick - startTick > section * 30 + 55) {
        const [x, z, y, yaw] = visits[Math.floor(section / 3) % visits.length]
        const ally = f.pilots[1]
        relocate(driver, initialMotion({ x, z, y }, yaw), { protected: 1.5 })
        relocate(ally, initialMotion({ x: x + Math.sin(yaw) * 12, z: z - Math.cos(yaw) * 12, y }, yaw), {
          protected: 1.5,
        })
        const power = powers[section % powers.length]
        game.flags.equip(ally, power)
        game.flags.equip(driver, power)
        if (section % 4 === 2)
          game.emit('blast', ally, ally.id, {
            defeat: section % 12 === 2 ? 'incinerate' : section % 12 === 6 ? 'fracture' : 'blast',
            team: ally.team,
          })
        section++
      }
      maxShots = Math.max(maxShots, f.shots.length)
      for (const q of f.shots)
        if (q.id > seenId) {
          shots++
          seenId = q.id
        }
      if (!driver.hp && !driver.queued && f.tick > lastDeath + 50) {
        void page.keyboard.press('u').catch(() => {})
        lastDeath = f.tick
      }
    }, 25)
    if (!tour && !blasts) await page.keyboard.down('i')
    await page.keyboard.down('f')
    const perf = await page
      .evaluate(
        async ({ duration, capture, trace, timeline }) => {
          const draw = document.querySelector<HTMLCanvasElement>('canvas[data-engine]')!
          const frames: number[] = []
          const traces: number[] = []
          // Capture can exercise a different path in the browser compositor.
          // Observe alpha in the game's own framebuffer before presentation.
          // A ring of small transfer buffers avoids blocking for the current draw.
          const gl = draw.getContext('webgl2')!
          const reads = Array.from({ length: capture ? 6 : 0 }, () => {
            const buffer = gl.createBuffer()!
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer)
            gl.bufferData(gl.PIXEL_PACK_BUFFER, 4, gl.STREAM_READ)
            return buffer
          })
          if (capture) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
          let checked = 0,
            blank = 0
          const pixel = new Uint8Array(4)
          const hitches: {
            at: number
            delta: number
            work: number
            previousWork: number
            windows: number
            previousDraw?: number
            previousDelay?: number
            previousVolumes?: number
          }[] = []
          const shaders: number[] = []
          const firstUses: { at: number; duration: number; shader?: string }[] = []
          const sources = new WeakMap<WebGLShader, string>()
          const labels = new WeakMap<WebGLProgram, string>()
          const source = gl.shaderSource,
            attach = gl.attachShader
          const info = gl.getProgramInfoLog
          const tasks: {
            at: number
            duration: number
            beforeRender?: number
            beforeLayout?: number
            callbacks?: { name: string; duration: number; start: number }[]
          }[] = []
          const link = gl.linkProgram
          // Use the same clock for every interval including the first.
          const initial = await new Promise<number>((done) => requestAnimationFrame(done))
          window.matchDraws = []
          let previous = initial,
            previousWork = 0
          const observe = new PerformanceObserver((entries) => {
            for (const e of entries.getEntries() as SlowFrame[]) {
              if (e.startTime + e.duration < initial) continue
              tasks.push({
                at: Math.round(e.startTime - initial),
                duration: Math.round(e.duration),
                beforeRender: e.renderStart ? Math.round(e.renderStart - e.startTime) : undefined,
                beforeLayout: e.styleAndLayoutStart
                  ? Math.round(e.styleAndLayoutStart - e.startTime)
                  : undefined,
                callbacks: e.scripts?.map(({ invoker, duration, executionStart }) => ({
                  name: invoker,
                  duration: Math.round(duration),
                  start: Math.round(executionStart - initial),
                })),
              })
            }
          })
          if (trace) {
            if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame'))
              observe.observe({ type: 'long-animation-frame' })
            // Identify a new program from the source the game already
            // submitted. Reading back GPU state here would alter the trace.
            gl.shaderSource = function (shader, code) {
              const key =
                code.match(/#define SHADER_NAME (.*)/)?.[1] ||
                code.match(/#define SHADER_TYPE (.*)/)?.[1] ||
                'pass'
              const extra = Array.from(
                code.matchAll(
                  /#define (USE_(?:SKINNING|INSTANCING\w*|MAP|NORMALMAP|ENVMAP|COLOR|SHADOWMAP|UV\d+|ROUGHNESSMAP|MORPHTARGETS|ALPHATEST))\b/g,
                ),
                (m) => m[1].slice(4),
              )
              sources.set(
                shader,
                key +
                  ' ' +
                  code.length +
                  ' ' +
                  extra.join('/') +
                  (code.includes('fixtureAtlas') ? ' grid' : ''),
              )
              source.call(gl, shader, code)
            }
            gl.attachShader = function (program, shader) {
              labels.set(program, (labels.get(program) ?? '') + ' ' + (sources.get(shader) ?? 'cached'))
              attach.call(gl, program, shader)
            }
            gl.linkProgram = function (program) {
              shaders.push(Math.round(performance.now() - initial))
              link.call(gl, program)
            }
            // Three also requests the info log on the first actual draw,
            // which can block even when linkProgram ran during the countdown.
            gl.getProgramInfoLog = function (program) {
              const start = performance.now()
              const message = info.call(gl, program)
              firstUses.push({
                at: Math.round(start - initial),
                shader: labels.get(program),
                duration: +(performance.now() - start).toFixed(2),
              })
              return message
            }
          }
          while (previous - initial < duration * 1000) {
            const now = await new Promise<number>((done) => requestAnimationFrame(done))
            const work = Math.round(performance.now() - now)
            if (now - previous > 25 && hitches.length < 48) {
              const prior = window.matchDraws.findLast(([t]) => t <= previous)
              hitches.push({
                at: Math.round(now - initial),
                delta: Math.round(now - previous),
                work,
                previousWork,
                windows: Number(draw.dataset.windowViews || 0),
                previousDraw: prior && +prior[3].toFixed(2),
                previousDelay: prior && +prior[4].toFixed(2),
                previousVolumes: prior?.[1],
              })
            }
            previousWork = work
            if (now > previous) frames.push(now - previous)
            previous = now
            if (capture) {
              gl.bindBuffer(gl.PIXEL_PACK_BUFFER, reads[traces.length % reads.length])
              if (traces.length >= reads.length) {
                gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixel)
                checked++
                if (!pixel[3]) blank++
              }
              gl.readPixels(draw.width >> 1, draw.height >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, 0)
              gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
            }
            traces.push(+(draw.dataset.rayTriangles || 0))
          }
          for (const buf of reads) gl.deleteBuffer(buf)
          if (trace) {
            gl.linkProgram = link
            gl.getProgramInfoLog = info
            gl.shaderSource = source
            gl.attachShader = attach
            observe.disconnect()
          }
          const rows = window.matchDraws
          delete window.matchDraws
          const device = gl.getExtension('WEBGL_debug_renderer_info')
          const intervals = timeline ? frames.map((dt) => +dt.toFixed(3)) : undefined
          frames.sort((a, b) => a - b)
          return {
            intervals,
            rows,
            adapter: String(gl.getParameter(device?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)),
            fire: draw.dataset.fire,
            checked,
            blank,
            renderSize: [draw.width, draw.height],
            rayTriangles: Math.max(...traces),
            antialias: draw.dataset.antialias,
            staticLights: draw.dataset.staticLights,
            rayBudget: draw.dataset.rayBudget,
            fps: +((frames.length * 1000) / (previous - initial)).toFixed(2),
            frameP50: +frames[Math.floor(frames.length * 0.5)].toFixed(2),
            frameP95: +frames[Math.floor(frames.length * 0.95)].toFixed(2),
            frameP99: +frames[Math.floor(frames.length * 0.99)].toFixed(2),
            frameMax: +frames[frames.length - 1].toFixed(2),
            lateFrames: frames.filter((n) => n > 25).length,
            ...(trace ? { hitches, shaders, firstUses, tasks } : {}),
            slowFrames: frames.filter((n) => n > 42).length,
            frames: frames.length,
            ms: previous - initial,
          }
        },
        {
          duration: seconds,
          capture,
          trace: process.env.TRACE === '1',
          timeline: process.env.TIMELINE === '1',
        },
      )
      .finally(() => clearInterval(track))
    const stem =
      out +
      '/' +
      quality +
      '-' +
      width +
      (pacing === 'auto' ? '' : '-' + pacing) +
      (capture ? '-capture' : '') +
      (tour ? '-tour' : '') +
      (blasts ? '-blasts' : '') +
      (process.env.UNCAPPED === '1' ? '-uncapped' : '')
    if (perf.intervals) {
      await writeFile(stem + '-intervals.json', JSON.stringify(perf.intervals))
      delete (perf as { intervals?: number[] }).intervals
    }
    const { rows, ...measured } = perf
    const draws = drawStats(rows)
    assert.ok(draws.all, 'Missing scene submission samples')
    if (process.env.TIMELINE === '1') await writeFile(stem + '-draws.json', JSON.stringify(rows))
    const results = {
      chromium: browser.version(),
      quality,
      pacing,
      draws,
      width,
      height,
      seconds,
      pilots: game.frame.pilots.length,
      hostHz: +(((game.frame.tick - startTick) * 1000) / perf.ms).toFixed(2),
      shotsSeen: shots,
      ...(blasts ? { burstCount } : {}),
      maxShots,
      knockouts: game.frame.pilots.reduce((a, b) => a + b.losses, 0),
      ...measured,
    }
    console.dir(results, { depth: 3 })
    if (process.env.VERIFY_GPU === '1') {
      assert.doesNotMatch(results.adapter, /swiftshader|llvmpipe|lavapipe|software rasterizer/i)
      assert.ok(results.rayTriangles > 0, 'No traced scene geometry')
      if (blasts) {
        assert.equal(results.fire, 'volume')
        assert.ok(draws.maxVolumes > 0, 'No raymarched plumes reached the renderer')
      }
    }
    assert.ok(results.shotsSeen > 0)
    assert.deepEqual(errors, [])
    await writeFile(stem + '.json', JSON.stringify(results, null, 2))
    await page.screenshot({ path: stem + '.png' })
    const clip = page.video()
    await page.close()
    if (capture) {
      assert.ok(clip)
      await clip.saveAs(stem + '.webm')
      await clip.delete()
      assert.ok(perf.checked > 0)
      assert.equal(perf.blank, 0, 'A transparent game frame reached the final framebuffer')
    }
  }
} finally {
  await browser.close()
  await host.close()
}
