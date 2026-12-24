// The Windows and macOS builds use Chromium for the transparent 2D menu.
// Use a private process pipe rather than inheriting Windows console handles.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer, type Socket } from 'node:net'
import { once } from 'node:events'
import { join } from 'node:path'
export async function portablePanel(
  home: string,
  temp: string,
  url: string,
  w: number,
  h: number,
  zoom: number,
) {
  const binary =
    process.env.BEEZERS_PANEL_RUNTIME ||
    (process.platform === 'win32'
      ? join(home, 'panel', 'electron.exe')
      : join(home, '..', '..', 'Frameworks', 'Beezers UI.app', 'Contents', 'MacOS', 'Electron'))
  const pipe = process.platform === 'win32' ? '\\\\.\\pipe\\Beezers-' + randomUUID() : join(temp, 'ui')
  const listener = createServer()
  listener.listen(pipe)
  await once(listener, 'listening')
  const source = process.env.BEEZERS_PANEL_SOURCE
  const args = source ? [source] : []
  const child = spawn(binary, args, {
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      ...process.env,
      BEEZERS_PANEL_PIPE: pipe,
      BEEZERS_PANEL_HOME: temp,
      BEEZERS_PANEL_URL: url,
      BEEZERS_PANEL_ZOOM: String(zoom),
      BEEZERS_PANEL_SIZE: w + 'x' + h,
    },
  })
  child.stderr?.on('data', (chunk) => console.error('UI ' + String(chunk).slice(0, 450)))
  try {
    const stream = await new Promise<Socket>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Interface launch timed out.')), 20000)
      const stop = (err?: Error) => {
        clearTimeout(timer)
        reject(err ?? Error('Interface closed during launch.'))
      }
      const fail = () => stop()
      child.once('error', stop)
      child.once('exit', fail)
      listener.once('connection', (stream) => {
        clearTimeout(timer)
        child.off('error', stop)
        child.off('exit', fail)
        resolve(stream)
      })
    })
    return { child, stream }
  } catch (e) {
    child.kill()
    throw e
  } finally {
    listener.close()
  }
}
