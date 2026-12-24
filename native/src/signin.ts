import type { IncomingMessage, ServerResponse } from 'node:http'
import { tankOffer, tankSite } from '../../src/shared/garage.js'
export type AccountEndpoint = { url: string; auth?: string }

export function gameHeaders(endpoint: AccountEndpoint): Record<string, string> {
  return { 'X-Beezers-Native': '1', ...(endpoint.auth ? { Authorization: 'Bearer ' + endpoint.auth } : {}) }
}

// A local menu command, completely separate from the account proxy. It never
// receives the host endpoint, player credentials or a payment destination.
export function openGarageSite(
  req: IncomingMessage,
  res: ServerResponse,
  host: string,
  nonce: string,
  open: (url: string) => boolean,
) {
  const model = /^\/api\/garage-site\/([a-z]+)$/.exec(req.url ?? '')?.[1]
  const offer = model && tankOffer(model)
  if (
    !offer ||
    req.method !== 'POST' ||
    req.headers.host !== host ||
    req.headers.origin !== 'http://' + host ||
    req.headers['x-beezers-view'] !== nonce ||
    req.headers['x-beezers'] !== 'garage'
  )
    return res.writeHead(403).end()
  try {
    return res.writeHead(open(tankSite(offer)) ? 204 : 503).end()
  } catch {
    return res.writeHead(503).end()
  }
}

// Only the local menu document is allowed to ask the main process for an
// account operation. Credentials never enter a launch argument or profile.
export async function signIn(
  req: IncomingMessage,
  res: ServerResponse,
  endpoint: AccountEndpoint,
  host: string,
  nonce: string,
) {
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  const fail = (message: string, status = 403) =>
    res.writeHead(status).end(JSON.stringify({ error: message }))
  const path = req.url ?? ''
  const get = path === '/api/account/session'
  if (
    req.headers['x-beezers-view'] !== nonce ||
    req.headers['x-beezers'] !== 'account' ||
    !(get
      ? req.method === 'GET'
      : req.method === 'POST' &&
        req.headers.origin === 'http://' + host &&
        /^\/api\/account\/(?:register|login|verify|forgot|verify-reset|reset|resend|logout)$/.test(path))
  )
    return fail('Use the Beezers menu.')
  const base = endpoint.url
  const server = new URL(base)
  if (server.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(server.hostname)) {
    if (get) return res.end(JSON.stringify({ enabled: true, secure: false, player: null, delivery: 'off' }))
    return fail('Use the secure server address to sign in.')
  }
  try {
    const chunks: Buffer[] = []
    let total = 0
    for await (const chunk of req) {
      total += chunk.length
      if (total > 16384) return fail('Request too long.', 413)
      chunks.push(chunk)
    }
    if (base !== endpoint.url) return fail('The game server changed. Sign in again.')
    // A focus refresh can finish after a login or logout. A response
    // belonging to the old session must never clear a newer credential.
    const prior = endpoint.auth
    const body = get ? undefined : Buffer.concat(chunks).toString('utf8')
    const response = await fetch(base + path, {
      method: req.method,
      headers: { ...gameHeaders(endpoint), 'Content-Type': 'application/json', 'X-Beezers': 'account' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    })
    const result = (await response.json()) as Record<string, unknown>
    if (base !== endpoint.url) return fail('The game server changed. Sign in again.')
    if (response.ok && endpoint.auth === prior) {
      if ((get && result.player === null) || path.endsWith('/logout')) delete endpoint.auth
      else if (
        /\/(?:login|verify)$/.test(path) &&
        typeof result.token === 'string' &&
        /^[\w-]{43}$/.test(result.token)
      )
        endpoint.auth = result.token
    }
    delete result.token
    res.writeHead(response.status).end(JSON.stringify(result))
  } catch {
    fail('Could not reach the account service.', 503)
  }
}
