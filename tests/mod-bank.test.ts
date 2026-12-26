import build from '../src/shared/build.json' with { type: 'json' }
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { download, installed, installedHashes, readBank, uninstall } from '../src/client/mod-bank.js'
import { flagOverrides } from '../src/shared/flag-settings.js'
import { publicArena } from '../src/shared/lan.js'
import { compileMod, MAX_BANK_MODS, MAX_MOD_BYTES, MAX_MOD_INDEX_BYTES } from '../src/shared/mods.js'
import { catalog } from './fixture.js'

const moon = compileMod(JSON.parse(readFileSync('content/mods/moonrise.json', 'utf8')))
const hash = moon.info.sha256
const index = JSON.stringify([moon.info])
const full = index + ' '.repeat(MAX_MOD_INDEX_BYTES - Buffer.byteLength(index))
const signal = new AbortController().signal
const nonce = '/private-screen'

function page(t: TestContext, desktop = false) {
  const globals = {
    document: { querySelector: () => (desktop ? { content: 'http://local.test' } : null) },
    location: { pathname: nonce, origin: 'http://local.test' },
  }
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
}

test('the public index is bounded and browser downloads require explicit selection and validation', async (t) => {
  page(t)
  let oversized = false
  let cancelled = false
  let requests = 0
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    requests++
    if (url === '/api/mods/' + hash) {
      assert.deepEqual(options.headers, { 'X-Beezers-Client': 'browser' })
      assert.equal(options.credentials, 'omit')
      return new Response(moon.payload)
    }
    assert.equal(url, publicArena + '/api/mods')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    if (!oversized) return new Response(full)
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(full))
          controller.enqueue(new Uint8Array([32]))
        },
        cancel() {
          cancelled = true
        },
      }),
      { headers: { 'Content-Length': '1' } },
    )
  })
  assert.deepEqual(await readBank(signal, true), [moon.info])
  oversized = true
  await assert.rejects(readBank(signal, true), /size limit/)
  assert.equal(cancelled, true)
  assert.deepEqual(await installedHashes([moon.info], signal), new Set())
  assert.equal(await installed(moon.info, signal), undefined)
  assert.equal(requests, 2)
  // No IndexedDB in this fixture. Session-only storage should still work.
  assert.deepEqual(await download(moon.info, signal), moon)
  assert.deepEqual(await installed(moon.info, signal), moon)
  assert.deepEqual(await installedHashes([moon.info], signal), new Set([hash]))
  await uninstall(moon.info)
  assert.equal(await installed(moon.info, signal), undefined)
  assert.equal(requests, 3)
})

test('native metadata is local and bounded, and only selected files are verified and mounted', async (t) => {
  page(t, true)
  const dir = mkdtempSync(join(tmpdir(), 'beezers-bank-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const previous = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = dir
  const { serveMods, selectedCatalog } = await import('../native/src/mods.js').finally(() => {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previous
  })
  const user = join(dir, build.appName)
  assert.equal((await import('../native/src/preferences.js')).profileDirectory, user)
  const folder = join(user, 'mods')
  mkdirSync(folder, { recursive: true })
  const file = (key: string) => join(folder, key + '.json')
  const invalid = '1'.repeat(64),
    linked = '2'.repeat(64),
    oversized = '3'.repeat(64)
  writeFileSync(file(hash), moon.payload)
  writeFileSync(file(invalid), '{}')
  if (process.platform !== 'win32') symlinkSync(file(hash), file(linked))
  writeFileSync(file(oversized), Buffer.alloc(MAX_MOD_BYTES + 1))
  const keys = [hash, invalid, linked, oversized]
  while (keys.length < MAX_BANK_MODS) keys.push(keys.length.toString(16).padStart(64, '0'))
  const refs = keys.map((sha256) => ({ ...moon.info, sha256 }))

  const upstream: string[] = []
  let response = full
  let host = ''
  const proxy = createServer((req, res) => {
    const origin = req.headers['x-beezers-public'] === '1' ? publicArena : 'http://local.test'
    void serveMods(req, res, origin, host, nonce)
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  t.after(() => {
    proxy.close()
    proxy.closeAllConnections()
  })
  const address = proxy.address()
  assert.ok(address && typeof address !== 'string')
  host = '127.0.0.1:' + address.port
  const local = 'http://' + host
  const send = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    if (url.startsWith('/')) {
      const headers = new Headers(options.headers)
      headers.set('Origin', local)
      headers.set('Cookie', 'session=private')
      return send(local + url, { ...options, headers })
    }
    upstream.push(url)
    assert.deepEqual(options.headers, { 'X-Beezers-Client': 'desktop' })
    return new Response(response)
  })
  const check = (list: string[], view = nonce) =>
    send(local + '/api/mods', {
      headers: { 'X-Beezers-View': view, 'X-Beezers-Installed': '1', 'X-Beezers-Keys': list.join(',') },
    })
  assert.equal((await check(keys, '/wrong')).status, 403)
  assert.equal((await check(['../bad'])).status, 400)
  assert.equal((await check([...keys, hash])).status, 400)
  assert.deepEqual(await installedHashes(refs, signal), new Set([hash, invalid]))
  assert.equal(await installed(refs[1], signal), undefined)
  assert.throws(() => selectedCatalog(catalog, [invalid]), /Corrupt mod/)
  assert.throws(() => selectedCatalog(catalog, [linked]), /missing/)
  assert.throws(() => selectedCatalog(catalog, [oversized]), /missing/)
  assert.equal(selectedCatalog(catalog, [hash]).maps['moonrise-pass'].name, 'Moonrise Pass')
  assert.deepEqual(await installed(moon.info, signal), moon)
  await assert.rejects(installed({ ...moon.info, name: 'Wrong' }, signal), /details changed/)
  assert.equal(readFileSync(file(hash), 'utf8'), moon.payload)
  await uninstall(moon.info)
  assert.deepEqual(await installedHashes(refs, signal), new Set([invalid]))
  assert.equal(await installed(moon.info, signal), undefined)
  assert.deepEqual(upstream, [])
  assert.deepEqual(await readBank(signal, true), [moon.info])
  response += ' '
  await assert.rejects(readBank(signal), /unavailable/)
  response = moon.payload
  assert.deepEqual(await download(moon.info, signal, true), moon)
  assert.deepEqual(await installedHashes(refs, signal), new Set([hash, invalid]))
  assert.deepEqual(upstream, [
    publicArena + '/api/mods',
    'http://local.test/api/mods',
    publicArena + '/api/mods/' + hash,
  ])
})

test('custom flag settings can be listed before opening the mod file', () => {
  assert.deepEqual(
    flagOverrides({ enabled: false, duration: 4, motion: { speed: 1.25 }, shot: { speed: 2 } }),
    [
      { label: 'Spawn this flag', value: false },
      { label: 'Time limit', unit: 's', value: 4 },
      { label: 'Speed multiplier', unit: '×', value: 1.25 },
      { label: 'Shot speed', unit: '×', value: 2 },
    ],
  )
})
