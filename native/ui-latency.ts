import { desktopExecutable } from './desktop-build.mjs'
// End-to-end measurement includes the UI engine, event transport, renderer,
// compositor and presentation. Run using the same Xvfb setup before and after.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createInterface } from 'node:readline'
import { createHost } from '../src/server/host.js'

const sdk = resolve('artifacts/.native/sdk/usr')
const binary = resolve(process.env.BIN ?? desktopExecutable)
const size = process.env.UI_SIZE ?? '1280x720'
const [width, height] = size.split('x').map(Number)
if (size !== width + 'x' + height || !(width >= 960 && height >= 540 && width <= 4096 && height <= 2400))
  throw Error('Expected UI_SIZE to be a desktop resolution such as 2400x1350')
const modes = ['console', 'escape', 'commands', 'guide', 'settings', 'tabs', 'match-tabs']
if (process.env.MODE && !modes.includes(process.env.MODE))
  throw Error('Expected MODE to be one of ' + modes.join(', '))
const host = await createHost({ root: resolve('dist/web') })
const url = 'http://127.0.0.1:' + (await host.listen(0))
const temp = await mkdtemp(join(tmpdir(), 'beezers-timing-'))
const base = {
  ...process.env,
  HOME: temp,
  XDG_CONFIG_HOME: temp,
  LIBGL_ALWAYS_SOFTWARE: '1',
  SDL_VIDEODRIVER: 'x11',
  SDL_AUDIODRIVER: 'dummy',
  LD_LIBRARY_PATH: [sdk + '/lib/x86_64-linux-gnu', process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
}
delete (base as NodeJS.ProcessEnv).WAYLAND_DISPLAY
const display = spawn(
  existsSync(sdk + '/bin/Xvfb') ? sdk + '/bin/Xvfb' : 'Xvfb',
  ['-displayfd', '1', '-screen', '0', size + 'x24', '-nolisten', 'tcp'],
  { env: base, stdio: ['ignore', 'pipe', 'inherit'] },
)
try {
  const n = (await once(display.stdout, 'data'))[0].toString().trim()
  if (!/^\d+$/.test(n)) throw Error('Invalid test display')
  const env = { ...base, DISPLAY: ':' + n, BEEZERS_TEST_DISPLAY: n }
  for (const mode of modes) {
    if (process.env.MODE && process.env.MODE !== mode) continue
    const lobby = mode === 'guide' || mode === 'settings' || mode === 'tabs'
    const proc = spawn(
      binary,
      [
        '--no-update-check',
        '--server',
        url,
        '--width',
        String(width),
        '--height',
        String(height),
        '--muted',
        '--quality',
        process.env.QUALITY ?? 'ultra',
        ...(process.env.NO_VSYNC === '1' ? ['--no-vsync'] : []),
        ...(lobby ? [] : ['--create', '--bots', '0']),
        ...(process.env.DEVICE ? ['--gpu', process.env.DEVICE] : []),
      ],
      { cwd: temp, env, stdio: ['ignore', 'pipe', 'inherit'] },
    )
    const done = once(proc, 'exit')
    try {
      let ready = false
      const log = createInterface({ input: proc.stdout })
      log.on('line', (line) => {
        if (line.startsWith(lobby ? 'LOBBY ' : 'READY ')) ready = true
        if (line.startsWith('RESULT ') || line.startsWith('VULKAN ')) console.log(line)
      })
      const end = performance.now() + 30000
      while (!ready) {
        if (performance.now() > end || proc.exitCode !== null) throw Error('No ' + mode + ' ready signal')
        await delay(15)
      }
      await delay(1100)
      const probe = spawn('python3', ['native/latency.py', mode], { env, stdio: 'inherit' })
      if ((await once(probe, 'exit'))[0]) throw Error('No visible response to ' + mode)
    } finally {
      proc.kill('SIGINT')
      const force = setTimeout(() => proc.kill('SIGKILL'), 2500)
      await done
      clearTimeout(force)
    }
  }
} finally {
  display.kill()
  await host.close()
  await rm(temp, { recursive: true, force: true })
}
