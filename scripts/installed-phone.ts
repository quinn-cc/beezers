import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { get } from 'node:http'
import { WebSocket } from 'ws'
import type { Page } from 'playwright'

// Exercise the actual installed phone bundle against a disposable local arena.
// Keep the WebView origin and the HTTP / WebSocket checks used in production.
export async function installedPhone(page: Page, base: string, pack?: (body: Buffer, url: string) => void) {
  if (new URL(base).hostname !== '127.0.0.1') throw Error('Use a local arena in this fixture.')
  const app = 'https://app.beezers.io'
  const { hashes } = JSON.parse(await readFile('artifacts/phone/build.json', 'utf8'))
  await page.route(app + '/**', (route) => {
    const file = new URL(route.request().url()).pathname.slice(1)
    if (!Object.hasOwn(hashes, file)) return route.fulfill({ status: 404 })
    return route.fulfill({ path: resolve('artifacts/phone/Game', file) })
  })
  await page.route('https://beezers.io/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    const response = await new Promise<{ status: number; headers: Record<string, string>; body: Buffer }>(
      (ok, fail) => {
        get(base + path, { headers: { Host: 'beezers.io', Origin: app } }, (res) => {
          const chunks: Buffer[] = []
          res.on('data', (chunk) => chunks.push(chunk))
          res.on('error', fail)
          res.on('end', () =>
            ok({
              status: res.statusCode!,
              body: Buffer.concat(chunks),
              headers: {
                'Access-Control-Allow-Origin': res.headers['access-control-allow-origin'] ?? '',
                'Content-Type': res.headers['content-type'] ?? 'application/json',
                'Cache-Control': 'no-store',
              },
            }),
          )
        }).on('error', fail)
      },
    )
    if (path.startsWith('/api/mods/')) pack?.(response.body, path)
    return route.fulfill(response)
  })
  await relayArena(page, base, app)
  await page.goto(app + '/index.html', { waitUntil: 'networkidle' })
}

// Keep the public URL in the client while connecting only to the test host.
export async function relayArena(page: Page, base: string, origin: string) {
  if (new URL(base).hostname !== '127.0.0.1') throw Error('Use a local arena in this fixture.')
  await page.routeWebSocket('wss://beezers.io/arena', (socket) => {
    const host = new WebSocket(base.replace(/^http/, 'ws') + '/arena', {
      origin,
      headers: { Host: 'beezers.io' },
    })
    const queue: (string | Buffer)[] = []
    host.on('open', () => {
      for (const msg of queue) host.send(msg)
    })
    socket.onMessage((msg) => {
      if (host.readyState === WebSocket.CONNECTING) queue.push(msg)
      else if (host.readyState === WebSocket.OPEN) host.send(msg)
    })
    socket.onClose(() => host.close())
    host.on('message', (msg, binary) => socket.send(binary ? (msg as Buffer) : msg.toString()))
    host.on('close', () => void socket.close())
    host.on('error', () => void socket.close())
  })
}
