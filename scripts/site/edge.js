import { home, license } from 'sky:public'

const noCache = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
}
const json = (x, status = 200) => Response.json(x, { status, headers: noCache })
const html = (body) =>
  new Response(body, {
    headers: {
      ...noCache,
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy':
        "default-src 'self'; img-src 'self' data: blob:; connect-src 'self' blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
    },
  })
export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname
    if (!['GET', 'HEAD'].includes(req.method)) return json({}, 405)
    if (path.startsWith('/api/sounds') || path.startsWith('/sound-library')) return json({}, 404)
    // Keep a single set of release binaries on the authoritative game site.
    if (path === '/downloads/' || path === '/downloads')
      return Response.redirect('https://beezers.io/downloads/', 302)
    if (path === '/licenses')
      return new Response(license, { headers: { 'content-type': 'text/plain; charset=utf-8' } })
    if (path === '/' || path === '/index.html') return html(home)
    if (env.ASSETS) return env.ASSETS.fetch(req)
    return new Response('Not found', { status: 404 })
  },
}
