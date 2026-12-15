import { manifest, home, license } from 'sky:public'
import { editor } from './uploader.js'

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
function editorAccess(req, env) {
  const who = req.headers.get('oai-authenticated-user-id')
  const email = req.headers.get('oai-authenticated-user-email')
  return !!(who && email && env.SOUND_EDITOR && email.toLowerCase().trim() === env.SOUND_EDITOR)
}
const objectKey = (info) => 'clips/v1/' + info.sha256 + '.wav'
async function sound(req, env, path) {
  const bucket = env.BUCKET
  if (path === '/api/sounds') {
    if (req.method !== 'GET') return json([], 405)
    if (!bucket) return json([])
    const files = await bucket.list({ prefix: 'clips/v1/', limit: 80 })
    const keys = new Set(files.objects.map((o) => o.key))
    return json(Object.keys(manifest).filter((key) => keys.has(objectKey(manifest[key]))))
  }
  const cue = path.slice('/api/sounds/'.length)
  if (!Object.hasOwn(manifest, cue)) return json({ error: 'Unknown cue' }, 404)
  const info = manifest[cue],
    key = objectKey(info)
  if (req.method === 'GET') {
    const file = await bucket?.get(key)
    return file
      ? new Response(file.body, {
          headers: {
            'content-type': 'audio/wav',
            'cache-control': 'public, max-age=86400',
            'x-content-type-options': 'nosniff',
          },
        })
      : json({}, 404)
  }
  if (req.method !== 'PUT') return json({}, 405)
  if (
    !editorAccess(req, env) ||
    req.headers.get('origin') !== new URL(req.url).origin ||
    req.headers.get('x-skytreads') !== 'publish'
  )
    return json({ error: 'Sign in with the Site owner account.' }, 403)
  if (!bucket) return json({ error: 'Storage unavailable.' }, 503)
  if (Number(req.headers.get('content-length')) !== info.size)
    return json({ error: 'Size differs from the reference file.' }, 400)
  const data = await req.arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  const sha = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
  if (sha !== info.sha256) return json({ error: 'This recording does not match the selected release.' }, 422)
  await bucket.put(key, data, { httpMetadata: { contentType: 'audio/wav' } })
  return json({ saved: true })
}
export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname
    if (path === '/api/sounds' || path.startsWith('/api/sounds/')) return sound(req, env, path)
    if (!['GET', 'HEAD'].includes(req.method)) return json({}, 405)
    if (path === '/sound-library' || path === '/sound-library/') {
      const signed = !!req.headers.get('oai-authenticated-user-id')
      return html(editor(editorAccess(req, env), signed))
    }
    if (path === '/sound-library/reference') return json(manifest)
    if (path === '/licenses')
      return new Response(license, { headers: { 'content-type': 'text/plain; charset=utf-8' } })
    if (path === '/' || path === '/index.html') return html(home)
    if (env.ASSETS) return env.ASSETS.fetch(req)
    return new Response('Not found', { status: 404 })
  },
}
