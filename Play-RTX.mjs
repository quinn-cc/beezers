#!/usr/bin/env node
// Linux NVIDIA PRIME. A separate browser process is essential. Opening a tab
// in an existing process reuses the adapter it selected at startup.
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

const root = import.meta.dirname
const check = process.argv.includes('--check')
const url = 'http://127.0.0.1:4173/'
const browser = ['chromium', 'google-chrome-stable', 'google-chrome', 'chromium-browser']
  .flatMap((name) =>
    (process.env.PATH || '')
      .split(':')
      .filter(Boolean)
      .map((dir) => resolve(dir, name)),
  )
  .find((file) => existsSync(file))
const environment = {
  ...process.env,
  __NV_PRIME_RENDER_OFFLOAD: '1',
  __GLX_VENDOR_LIBRARY_NAME: 'nvidia',
}
const args = ['--enable-gpu', '--use-angle=gl', '--no-first-run', '--no-default-browser-check']
const snap =
  browser?.startsWith('/snap/') || (browser?.endsWith('chromium-browser') && existsSync('/snap/bin/chromium'))
const parent = snap
  ? join(homedir(), 'snap', 'chromium', 'common')
  : process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share')

function verify() {
  const temporary = mkdtempSync(join(parent, 'beezers-check-'))
  try {
    const probe = `<!doctype html><body><script>
      const g = document.createElement('canvas').getContext('webgl2',{powerPreference:'high-performance'})
      const adapter = g && g.getParameter(g.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL || g.RENDERER)
      document.body.textContent = adapter ? adapter + ' | WebGL 2 | HDR ' + !!g.getExtension('EXT_color_buffer_float') : 'WebGL 2 unavailable'
      </script>`
    const result = spawnSync(
      browser,
      [
        ...args,
        '--headless',
        '--dump-dom',
        '--user-data-dir=' + temporary,
        'data:text/html;charset=utf-8,' + encodeURIComponent(probe),
      ],
      { env: environment, encoding: 'utf8', timeout: 20000 },
    )
    if (result.error) throw result.error
    const match = result.stdout.match(/<body>([^<]+)<\/body>/)
    if (result.status !== 0 || !match) throw Error('Could not check WebGL in ' + browser)
    console.log('Chromium renderer · ' + match[1].trim())
    if (!/GeForce|NVIDIA/i.test(match[1]) || /SwiftShader|llvmpipe/i.test(match[1]))
      throw Error('The test browser did not report an NVIDIA adapter. Check the driver and PRIME setup.')
  } finally {
    rmSync(temporary, { recursive: true, force: true, maxRetries: 3 })
  }
}

async function live() {
  let r
  try {
    r = await fetch(url + 'health', { signal: AbortSignal.timeout(1250), redirect: 'error' })
  } catch {
    return false
  }
  const health = await r.json().catch(() => null)
  if (health?.status !== 'up' || !health.revision || !health.hz)
    throw Error('Port 4173 is in use by another service.')
  return true
}

async function main() {
  if (process.platform !== 'linux')
    throw Error('This launcher is for Linux NVIDIA PRIME. Open ' + url + ' in your GPU-enabled browser.')
  if (!browser) throw Error('Install Chromium or Google Chrome to use this launcher.')
  mkdirSync(parent, { recursive: true })
  if (check) return verify()
  let server
  try {
    if (!(await live())) {
      const entry = ['Beezers.mjs', 'dist/host/server/main.js']
        .map((p) => join(root, p))
        .find((p) => existsSync(p))
      if (!entry) throw Error('Build the game with npm run build first.')
      server = spawn(process.execPath, [entry], {
        cwd: root,
        env: { ...process.env, HOST: '127.0.0.1', PORT: '4173' },
        stdio: 'inherit',
      })
      let ready = false
      for (let i = 0; i < 65 && server.exitCode === null; i++) {
        await delay(125)
        if (await live()) {
          ready = true
          break
        }
      }
      if (!ready) throw Error('The local game did not start.')
    }
    console.log('Beezers · ' + url + ' · Settings → Graphics shows the active adapter.')
    // Reuse an existing Chromium profile in place, including its saved audio.
    const profile = join(parent, 'beezers-rtx')
    const legacy = join(parent, 'skytreads-rtx')
    const data = !existsSync(profile) && existsSync(legacy) ? legacy : profile
    const app = spawn(
      browser,
      [...args, '--user-data-dir=' + data, '--app=' + url],
      { env: environment, stdio: 'inherit' },
    )
    const [status] = await once(app, 'exit')
    process.exitCode = status ?? 1
  } finally {
    if (server?.exitCode === null) server.kill('SIGTERM')
  }
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
