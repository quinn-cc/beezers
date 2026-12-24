import { createHash } from 'node:crypto'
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
  '.wav': 'audio/wav',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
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
}
const request = (path, init) => edge.fetch(new Request('https://example.invalid' + path, init), env)
assert.equal((await request('/api/sounds/fire', { method: 'PUT' })).status, 405)
assert.equal((await request('/sound-library')).status, 404)
const desktop = await request('/downloads/?target=untrusted')
assert.equal(desktop.status, 302)
assert.equal(desktop.headers.get('location'), 'https://beezers.io/downloads/')
const stock = JSON.parse(await readFile('scripts/wav-manifest.json', 'utf8'))
for (const { name, sha256 } of Object.values(stock)) {
  const r = await request('/sounds/' + name)
  assert.equal(r.headers.get('content-type'), 'audio/wav')
  assert.equal(
    createHash('sha256')
      .update(new Uint8Array(await r.arrayBuffer()))
      .digest('hex'),
    sha256,
  )
}
console.log('Verified packaged game sounds and read-only access.')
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
