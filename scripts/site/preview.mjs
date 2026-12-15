import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const dist = resolve(process.argv.includes('--check') ? 'artifacts/practice/dist' : 'sites/skytreads/dist')
const edge = (await import(pathToFileURL(dist + '/server/index.js'))).default
const types = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}
const env = {
  ASSETS: {
    async fetch(req) {
      const path = new URL(req.url).pathname
      if (!/^\/[\w.\/-]+$/.test(path) || path.includes('..')) return new Response('', { status: 404 })
      try {
        return new Response(await readFile(dist + '/client' + path), {
          headers: { 'content-type': types[extname(path)] ?? 'application/octet-stream' },
        })
      } catch {
        return new Response('', { status: 404 })
      }
    },
  },
  SOUND_EDITOR: 'qa@example.invalid',
  BUCKET: { list: async () => ({ objects: [] }) },
}
const request = (path, init) => edge.fetch(new Request('https://example.invalid' + path, init), env)
const opt = { method: 'PUT', headers: { origin: 'https://example.invalid', 'x-skytreads': 'publish' } }
assert.equal((await request('/api/sounds/fire', opt)).status, 403)
assert.equal((await request('/api/sounds/forbidden', opt)).status, 404)
const spec = await (await request('/sound-library/reference')).json()
assert.equal(Object.keys(spec).length, 34)
const headers = {
  ...opt.headers,
  'oai-authenticated-user-id': 'example',
  'oai-authenticated-user-email': env.SOUND_EDITOR,
  'content-length': String(spec.fire.size),
}
assert.equal(
  (await request('/api/sounds/fire', { ...opt, headers, body: new Uint8Array(spec.fire.size) })).status,
  422,
)
assert.match(await (await request('/sound-library', { headers })).text(), /Choose folder/)
assert.doesNotMatch(await (await request('/sound-library')).text(), /Choose folder/)
console.log('Verified public access and upload restrictions')
const server = createServer(async (req, res) => {
  const r = await request(req.url)
  res.writeHead(r.status, Object.fromEntries(r.headers))
  res.end(new Uint8Array(await r.arrayBuffer()))
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port
console.log('Local ' + url)
if (process.argv.includes('--smoke')) {
  try {
    const runner = spawn(process.execPath, ['--import', 'tsx', 'scripts/site/smoke.ts', url], {
      stdio: 'inherit',
    })
    const [code] = await once(runner, 'exit')
    process.exitCode = code ?? 1
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
