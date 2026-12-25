import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SavedSession } from '../native/src/account-session.js'
import { gameHeaders, signIn, type AccountEndpoint } from '../native/src/signin.js'

async function vault(t: import('node:test').TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'beezers-signin-'))
  t.after(() => rm(dir, { recursive: true }))
  const tokens = new Map<string, string>()
  const open = () =>
    new SavedSession(dir, (id) => ({
      getPassword: async () => tokens.get(id) ?? null,
      setPassword: async (value) => {
        tokens.set(id, value)
      },
      deleteCredential: async () => tokens.delete(id),
    }))
  return { dir, open, tokens, marker: join(dir, 'session.json') }
}

test('desktop restores an OS credential until sign-out or expiry, keeping the token off disk', async (t) => {
  const { open, marker, tokens } = await vault(t)
  const key = 'a'.repeat(43)
  await open().save(key)
  const data = await readFile(marker, 'utf8')
  assert.ok(!data.includes(key))
  const second = open()
  assert.equal(await second.restore(), key)
  await second.save()
  assert.equal(await open().restore(), undefined)
  assert.equal(tokens.size, 0)
  await second.save(key)
  const saved = JSON.parse(await readFile(marker, 'utf8'))
  await writeFile(marker, JSON.stringify({ ...saved, expires: Date.now() - 1 }))
  assert.equal(await open().restore(), undefined)
  assert.equal(tokens.size, 0)
})

test('a locked vault cannot expose the token or erase a saved login during startup', async (t) => {
  const { open, dir, marker } = await vault(t)
  const key = 'b'.repeat(43)
  const locked = () =>
    new SavedSession(dir, () => {
      throw Error('locked')
    })
  const temporary = locked()
  await temporary.save(key)
  assert.ok(temporary.temporary)
  await assert.rejects(readFile(marker), { code: 'ENOENT' })
  await open().save(key)
  assert.equal(await locked().restore(), undefined)
  assert.equal(await open().restore(), key)
})

test('a stale desktop process cannot delete a different saved login', async (t) => {
  const { open } = await vault(t)
  const first = open()
  await first.save('a'.repeat(43))
  await open().save('b'.repeat(43))
  await first.save()
  assert.equal(await open().restore(), 'b'.repeat(43))
})

test('only the official game endpoint can reuse desktop sign-in', () => {
  const auth = 'a'.repeat(43)
  const url = 'https://beezers.io'
  assert.equal(gameHeaders({ url, auth }).Authorization, 'Bearer ' + auth)
  for (const other of [
    'http://127.0.0.1:4173',
    'http://localhost',
    'http://beezers.io',
    'https://beezers.io:8090',
    'https://beezers.io.example.org',
    'https://example.org',
  ]) {
    assert.deepEqual(gameHeaders({ url: other, auth }), { 'X-Beezers-Native': '1' })
  }
})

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
    const { open } = await vault(t)
    const endpoint: AccountEndpoint = { url: 'http://localhost:4173', session: open() }
    const fixture: typeof fetch = (input, options) => {
      const url = new URL(String(input))
      assert.equal(url.origin, 'https://beezers.io')
      assert.equal(options?.redirect, 'error')
      assert.equal(
        new Headers(options?.headers).get('Authorization'),
        endpoint.auth ? 'Bearer ' + endpoint.auth : null,
      )
      return fetch('http://' + source + url.pathname, options)
    }
    const nonce = '/panel/fixture'
    const helper = createServer((req, res) => {
      void signIn(req, res, endpoint, address, nonce, fixture)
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
    endpoint.url = 'https://community.example.org'
    assert.equal(gameHeaders(endpoint).Authorization, undefined)
    await staleGuest()
    assert.equal(endpoint.auth, first)
    assert.equal(await open().restore(), first)
    await request('forgot')
    assert.equal(await request('verify-reset'), 200)
    assert.equal(await request('reset'), 200)
    assert.equal(endpoint.auth, first)
    const signedIn = await suspend()
    await request('logout')
    await signedIn()
    assert.equal(endpoint.auth, undefined)
    assert.equal(await open().restore(), undefined)
    assert.equal(await request('register'), 200)
    assert.equal(await request('resend'), 200)
    assert.equal(await request('verify'), 200)
    const oldServer = await suspend()
    endpoint.url = 'https://beezers.io'
    await oldServer()
    assert.equal(endpoint.auth, second)
    assert.equal(await open().restore(), second)
    assert.equal(gameHeaders(endpoint).Authorization, 'Bearer ' + second)
  },
)
