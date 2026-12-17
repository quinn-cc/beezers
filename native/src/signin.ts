import type { IncomingMessage, ServerResponse } from 'node:http'
import { stripeDestination } from '../../src/shared/support.js'
export type AccountEndpoint = { url: string; auth?: string }

export function gameHeaders(endpoint: AccountEndpoint): Record<string, string> {
  return { 'X-Beezers-Native': '1', ...(endpoint.auth ? { Authorization: 'Bearer ' + endpoint.auth } : {}) }
}

// Only the local menu document is allowed to ask the main process for an
// account operation. Credentials never enter a launch argument or profile.
export async function signIn(
  req: IncomingMessage,
  res: ServerResponse,
  endpoint: AccountEndpoint,
  host: string,
  nonce: string,
  openCheckout?: (url: string) => boolean,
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
        /^\/api\/account\/(?:register|login|verify|forgot|reset|resend|logout|garage)$/.test(path))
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
    const garage = path === '/api/account/garage'
    if (garage && !prior) return fail('Sign in to buy a tank.', 401)
    const response = await fetch(base + path, {
      method: req.method,
      headers: { ...gameHeaders(endpoint), 'Content-Type': 'application/json', 'X-Beezers': 'account' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    })
    const result = (await response.json()) as Record<string, unknown>
    if (base !== endpoint.url) return fail('The game server changed. Sign in again.')
    if (garage && response.ok && result.status === 'checkout') {
      // The embedded menu stays on its private origin. The browser receives
      // only a validated hosted Checkout URL, never the pilot's bearer token.
      if (
        endpoint.auth !== prior ||
        JSON.parse(body!).op !== 'checkout' ||
        typeof result.url !== 'string' ||
        !stripeDestination(result.url)
      )
        return fail('Invalid checkout request.')
      if (!openCheckout?.(result.url)) return fail('Could not open your browser for checkout.', 503)
      delete result.url
    }
    if (response.ok && endpoint.auth === prior) {
      if ((get && result.player === null) || path.endsWith('/logout')) delete endpoint.auth
      else if (
        /\/(?:login|reset|verify)$/.test(path) &&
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
