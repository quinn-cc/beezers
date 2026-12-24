import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { signIn, type AccountEndpoint } from '../native/src/signin.js'

async function start(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return '127.0.0.1:' + address.port
}

test(
  'late desktop session refreshes cannot erase a newer login or restore a signed-out user',
  { timeout: 10000 },
  async (t) => {
    let release!: () => void
    const first = 'a'.repeat(43)
    const second = 'b'.repeat(43)
    let login = 0
    let arrive!: () => void
    const remote = createServer((req, res) => {
      const action = req.url?.split('/').pop()
      const reply = (data: object) =>
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(data))
      if (action === 'session') {
        const existing = req.headers.authorization
        release = () => reply(existing ? { player: { name: 'Ada' } } : { player: null })
        arrive()
        return
      }
      if (action === 'login') return reply({ player: { name: 'Ada' }, token: ++login === 1 ? first : second })
      if (action === 'logout') return reply({ player: null })
      return reply({ challenge: 'test', token: second })
    })
    const source = await start(remote)
    const endpoint: AccountEndpoint = { url: 'http://' + source }
    const nonce = '/panel/fixture'
    const helper = createServer((req, res) => {
      void signIn(req, res, endpoint, address, nonce)
    })
    const address = await start(helper)
    t.after(() => {
      for (const server of [remote, helper]) {
        server.closeAllConnections()
        server.close()
      }
    })
    const base = 'http://' + address
    const request = async (path: string, tag = nonce) => {
      const get = path === 'session'
      const response = await fetch(base + '/api/account/' + path, {
        method: get ? 'GET' : 'POST',
        headers: { origin: base, 'x-beezers': 'account', 'x-beezers-view': tag },
        body: get ? undefined : '{}',
      })
      const data = await response.json()
      assert.ok(!('token' in data))
      return response.status
    }
    assert.equal(await request('login', 'other-view'), 403)
    const suspend = async () => {
      const ready = new Promise<void>((resolve) => {
        arrive = resolve
      })
      const call = request('session')
      await ready
      return async () => {
        release()
        await call
      }
    }
    const staleGuest = await suspend()
    assert.equal(await request('login'), 200)
    assert.equal(endpoint.auth, first)
    await staleGuest()
    assert.equal(endpoint.auth, first)
    await request('forgot')
    assert.equal(await request('verify-reset'), 200)
    assert.equal(await request('reset'), 200)
    assert.equal(endpoint.auth, first)
    const signedIn = await suspend()
    await request('logout')
    await signedIn()
    assert.equal(endpoint.auth, undefined)
    const oldServer = await suspend()
    endpoint.url = 'http://127.0.0.1:4173'
    endpoint.auth = second
    await oldServer()
    assert.equal(endpoint.auth, second)
  },
)
