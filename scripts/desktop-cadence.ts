import { desktopExecutable } from '../native/desktop-build.mjs'
// Reproduce the application timing comparison in docs/VERIFICATION.md.
// Each client gets its own local match. No player accounts or scripts run
// against a public server, and no counters are added to either game build.
import { spawnDriver } from './spawn.js'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { createHost } from '../src/server/host.js'
import type { Match } from '../src/server/match.js'
import { initialMotion, relocate } from '../src/shared/motion.js'
import { launchBrowser } from './chromium.js'

const width = 1920,
  height = 1080,
  frames = 4600
// Use the same four tank poses for the two clients. Each sample includes the
// deck height so the first frame never starts under a bridge or in midair.
const scenes = {
  windward: [
    [0, 180, 0, 0],
    [-8, 162, 2, 0],
    [9, 158, Math.PI, 0],
    [0, 142, 1, 0],
  ],
  highcross: [
    [91, 94, -0.797, 28],
    [79, 74, 1.93, 28],
    [69, 74, -1.03, 28],
    [52, 51, 2.76, 28],
  ],
  ashfall: [
    [-14, 156, 2.99, 0],
    [0, 178, -0.8, 0],
    [-16, 177, 2.63, 0],
    [20, 178, 2.5, 0],
  ],
} as const
const map = process.env.MAP ?? 'windward'
assert.ok(Object.hasOwn(scenes, map), 'Set MAP to ' + Object.keys(scenes).join(', '))
const positions = scenes[map as keyof typeof scenes]
const bin = resolve(process.env.BIN || desktopExecutable)
const out = resolve('artifacts/checks/desktop-cadence' + (map === 'windward' ? '' : '-' + map))
const software = /swiftshader|llvmpipe|lavapipe|softpipe|software rasterizer|basic render driver/i
await access(bin)
await access('dist/web/index.html')
await mkdir(out, { recursive: true })

// Keep the view, driver model, opponent positions and HUD load constant.
// Idle drivers keep the scene free of shots and random movement.
function positionDrivers(game: Match) {
  const pilot = game.humans[0]
  for (const bot of game.frame.pilots.filter((p) => p.bot)) game.remove(bot.id)
  game.frame.stage = 'play'
  game.frame.remaining = 600
  for (const [i, [x, z, yaw, y]] of positions.entries()) {
    const p = i ? game.add('view' + i, 'Lookout ' + i, game.rules.teams[i % 2], pilot.model) : pilot
    relocate(p, initialMotion({ x, y, z }, yaw))
  }
}

async function desktop(url: string) {
  const home = await mkdtemp(join(tmpdir(), 'beezers-frame-'))
  try {
    const { stdout } = await promisify(execFile)(
      bin,
      [
        '--hidden',
        '--server',
        url,
        '--create',
        '--bots',
        '0',
        '--map',
        map,
        '--difficulty',
        'neural',
        '--name',
        'Studio',
        '--muted',
        '--width',
        String(width),
        '--height',
        String(height),
        '--quality',
        'auto',
        '--tracing',
        'auto',
        ...(process.env.DEVICE ? ['--gpu', process.env.DEVICE] : []),
        '--benchmark',
        '--no-vsync',
        '--frames',
        String(frames),
        '--capture',
        join(out, 'native.png'),
      ],
      {
        cwd: home,
        timeout: 240000,
        env: {
          ...process.env,
          HOME: home,
          XDG_CONFIG_HOME: home,
          XDG_CACHE_HOME: home,
          XDG_DATA_HOME: home,
          BEEZERS_DATA_DIR: home,
          BEEZERS_NO_DIALOG: '1',
          SDL_AUDIODRIVER: 'dummy',
        },
      },
    )
    const line = stdout.split('\n').find((s) => s.startsWith('RESULT '))
    assert.ok(line, 'Native client did not provide a timing report')
    const report = JSON.parse(line.slice(7))
    assert.equal(report.errors, 0)
    assert.equal(report.rendered, frames)
    assert.equal(report.timings, true)
    assert.deepEqual([report.width, report.height], [width, height])
    assert.doesNotMatch(report.device, software)
    assert.ok(report.frameMs.median > 0)
    return report
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

async function web(url: string) {
  process.env.GPU ||= 'default'
  process.env.UNCAPPED = '1'
  const browser = await launchBrowser()
  try {
    const p = await browser.newPage({ viewport: { width, height } })
    const errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.addInitScript(
      (arena) =>
        localStorage.setItem(
          'beezers.profile.v3',
          JSON.stringify({
            quality: 'auto',
            name: 'Studio',
            map: arena,
            muted: true,
            steering: 'keys',
            pacing: 'native',
            frameCap: 0,
          }),
        ),
      map,
    )
    await p.goto(url)
    await p.getByRole('button', { name: 'Quick Play', exact: true }).click()
    await p.getByRole('button', { name: 'Match menu' }).waitFor()
    await spawnDriver(p)
    await p.waitForTimeout(3750)
    const result = await p.evaluate(async () => {
      const canvas = document.querySelector<HTMLCanvasElement>('#world')!
      const gl = canvas.getContext('webgl2')!
      const renderer = String(
        gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
      )
      const stamps: number[] = []
      do {
        stamps.push(await new Promise<number>((f) => requestAnimationFrame(f)))
      } while (stamps.at(-1)! - stamps[0] < 10500)
      const intervals = stamps
        .slice(1)
        .map((n, i) => n - stamps[i])
        .sort((a, b) => a - b)
      const [median, p95, p99] = [0.5, 0.95, 0.99].map(
        (q) => +intervals[Math.floor((intervals.length - 1) * q)].toFixed(3),
      )
      return {
        renderer,
        width: canvas.width,
        height: canvas.height,
        callbacks: stamps.length,
        callbackMs: { median, p95, p99 },
      }
    })
    assert.deepEqual(errors, [])
    assert.deepEqual([result.width, result.height], [width, height])
    assert.doesNotMatch(result.renderer, software)
    assert.ok(result.callbackMs.median > 0)
    await p.screenshot({ path: join(out, 'web.png') })
    return result
  } finally {
    await browser.close()
  }
}

const host = await createHost({ root: 'dist/web' })
const games = new Set<Match>()
const arrange = setInterval(() => {
  for (const { match } of host.rooms.rooms.values()) {
    if (!games.has(match) && match.humans.length) {
      games.add(match)
      positionDrivers(match)
    }
  }
}, 5)
try {
  const url = 'http://127.0.0.1:' + (await host.listen(0))
  const native = await desktop(url)
  console.log('Native loop (ms)', native.device, native.present, native.frameMs)
  const chromium = await web(url)
  console.log('Chromium callbacks (ms)', chromium.renderer, chromium.callbackMs)
  assert.equal(games.size, 2)
  for (const game of games) {
    assert.equal(game.map.id, map)
    assert.equal(game.frame.pilots.length, 4)
    assert.equal(game.frame.stage, 'play')
  }
  await writeFile(
    join(out, 'report.json'),
    JSON.stringify({ map, width, height, quality: 'auto', native, chromium }, null, 2) + '\n',
  )
  console.log('Check both GPU names and the two screenshots in', out)
  console.log('These intervals exclude display latency. Frame caps can still depend on the driver.')
} finally {
  clearInterval(arrange)
  await host.close()
}
