import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  checkUpdate,
  downloadUpdate,
  installUpdate,
  newer,
  readRelease,
  updateTarget,
  type Release,
  type Target,
} from '../native/src/updates.js'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const payload = Buffer.from('A test installer fixture. Never execute.')
const sha256 = createHash('sha256').update(payload).digest('hex')
const names = {
  windows: 'Beezers-Windows-x64.exe',
  mac: 'Beezers-macOS-arm64.pkg',
  deb: 'Beezers-Linux-x64.deb',
  linux: 'Beezers-Linux-x64.run',
}
const files = Object.values(names).map((name) => ({ name, bytes: payload.length, sha256 }))
const metadata = { version: '2.10.0', files }
const signed = (value: unknown) =>
  JSON.stringify({
    ...(value as object),
    signature: sign(null, Buffer.from(JSON.stringify(value)), privateKey).toString('base64'),
  })
const release = (target: Target): Release => ({
  target,
  bytes: payload.length,
  sha256,
  version: metadata.version,
})

test('an installed desktop client chooses its own platform and offers only a newer stable release', () => {
  assert.equal(updateTarget('linux', 'x64', '/usr/lib/beezers/Beezers'), 'deb')
  assert.equal(updateTarget('linux', 'x64', '/home/user/My Game/Beezers'), 'linux')
  assert.equal(updateTarget('darwin', 'arm64', 'app'), 'mac')
  assert.equal(updateTarget('win32', 'x64', 'runtime'), 'windows')
  assert.equal(updateTarget('darwin', 'x64', 'app'), undefined)
  assert.equal(updateTarget('linux', 'arm64', 'app'), undefined)
  for (const value of ['2.1.0', '2.9.9', '2.9.9-beta', '2.9', '2.09.10', 'v3.0.1', '2.9.-1', '', '0x03.1.1'])
    assert.equal(newer(value, '2.9.9'), false)
  for (const value of ['2.9.10', '2.10.0', '3.0.0']) assert.equal(newer(value, '2.9.9'), true)
  for (const target of Object.keys(names) as Target[]) {
    const raw = signed(metadata)
    assert.deepEqual(readRelease(raw, target, '2.9.7', publicKey), release(target))
    assert.equal(readRelease(raw, target, '2.10.0', publicKey), undefined)
    assert.equal(readRelease(raw, target, '2.12.0', publicKey), undefined)
  }
})

test('the bundled release key rejects other signers, altered metadata and untrusted asset names', () => {
  const raw = signed(metadata)
  assert.throws(() => readRelease(raw, 'linux', '2.9.7'), /Untrusted/)
  const check = (data: string) => readRelease(data, 'windows', '2.9.7', publicKey)
  for (const modified of [
    raw.replace('2.10.0', '3.0.0'),
    raw.replace(sha256, '1'.repeat(64)),
    JSON.stringify(metadata),
  ])
    assert.throws(() => check(modified), /Untrusted/)
  for (const fields of [{ bytes: 0 }, { bytes: 1073741825 }, { bytes: 3.5 }, { sha256: '1' }]) {
    assert.throws(() => check(signed({ ...metadata, files: [{ ...files[0], ...fields }] })), /Invalid/)
  }
  assert.throws(() => check(signed({ ...metadata, files: [...files, files[0]] })), /Invalid/)
  assert.equal(
    check(signed({ ...metadata, files: [{ ...files[0], name: '../' + files[0].name }] })),
    undefined,
  )
})

test('update checks always use the official origin without credentials or redirects and bound the response size', async (t) => {
  const fetchMock = t.mock.method(
    globalThis,
    'fetch',
    async (_url: string, _init: RequestInit) => new Response('x'.repeat(32769)),
  )
  await assert.rejects(checkUpdate('mac', new AbortController().signal), /exceeded/)
  const [url, init] = fetchMock.mock.calls[0].arguments
  assert.equal(url, 'https://beezers.io/downloads/manifest.json')
  assert.equal(init?.credentials, 'omit')
  assert.equal(init?.redirect, 'error')
  assert.equal(init?.cache, 'no-store')
})

test('truncated, corrupted, unbounded or cancelled downloads never leave an installer', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'beezers interrupted '))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const response of [
    new Response(payload.subarray(1)),
    new Response(Buffer.alloc(payload.length)),
    new Response(Buffer.concat([payload, payload])),
    new Response(payload, { status: 206 }),
    new Response(payload, { headers: { 'content-length': '32768' } }),
    new Response(null, { status: 503 }),
  ]) {
    await assert.rejects(
      downloadUpdate(
        release('linux'),
        root,
        new AbortController().signal,
        () => {},
        async () => response,
      ),
    )
    assert.deepEqual(await readdir(root), [])
  }
  const stop = new AbortController()
  await assert.rejects(
    downloadUpdate(
      release('windows'),
      root,
      stop.signal,
      () => stop.abort(),
      async () => new Response(payload),
    ),
  )
  assert.deepEqual(await readdir(root), [])
})

test('valid files use the correct installer, keeping spaces intact, with no shell interpolation', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'beezers with spaces '))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const target of Object.keys(names) as Target[]) {
    const progress: number[] = []
    const file = await downloadUpdate(
      release(target),
      root,
      new AbortController().signal,
      (n) => progress.push(n),
      async (name) => {
        assert.equal(name, names[target])
        return new Response(payload)
      },
    )
    assert.equal(progress.at(-1), 100)
    assert.deepEqual(await readFile(file), payload)
    const launches: string[][] = []
    const fake = async (program: string, args: string[]) => {
      launches.push([program, ...args])
    }
    await assert.rejects(installUpdate(target, file + '.extra', fake), /Wrong installer/)
    await installUpdate(target, file, fake)
    assert.deepEqual(launches, [
      {
        windows: [file],
        mac: ['/usr/bin/open', file],
        deb: ['/usr/bin/xdg-open', file],
        linux: ['/bin/sh', file, '--quiet'],
      }[target],
    ])
  }
})
