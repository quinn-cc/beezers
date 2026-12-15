import type { IncomingMessage, ServerResponse } from 'node:http'
import { lanPath, localHost } from '../../src/shared/lan.js'
import { discoverLan } from '../../src/server/beacon.js'
import type { Endpoint } from './network.js'

export async function nativeLan(
  req: IncomingMessage,
  res: ServerResponse,
  endpoint: Endpoint,
  host: string,
  token: string,
) {
  const reply = (status: number, data: unknown) =>
    res
      .writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      .end(JSON.stringify(data))
  const h = req.headers
  if (
    req.method !== 'POST' ||
    h.origin !== 'http://' + host ||
    h['x-beezers-view'] !== token ||
    h['x-beezers'] !== 'lan' ||
    h['content-type'] !== 'application/json'
  )
    return reply(403, { error: 'Use the game menu.' })
  try {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 512) return reply(413, { error: 'Request too large.' })
      chunks.push(chunk)
    }
    const body = Buffer.concat(chunks).toString('utf8')
    if (!localHost(new URL(endpoint.url).hostname)) {
      const remote = { local: false, sharing: false, fixed: false, choices: [], addresses: [] }
      const request = JSON.parse(body)
      if (request.kind === 'status') return reply(200, remote)
      if (request.kind === 'scan') return reply(200, { ...remote, servers: await discoverLan() })
      return reply(403, { error: 'Connect to the local server to share on your LAN.' })
    }
    const response = await fetch(endpoint.url + lanPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Beezers': 'lan', 'X-Beezers-Native': '1' },
      body,
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    })
    return reply(response.status, await response.json())
  } catch {
    return reply(503, { error: 'The LAN service is unavailable.' })
  }
}
