import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { receiver, signedBytes, validate } from '../deploy/lightsail/nightly.mjs'

test('nightly naming is shared by the installed app, host and title without changing the release version', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'beezers-stamp-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const shared = join(dir, 'src/shared')
  await mkdir(shared, { recursive: true })
  await copyFile('package.json', join(dir, 'package.json'))
  await copyFile('src/shared/version.mjs', join(shared, 'version.mjs'))
  execFileSync(process.execPath, [resolve('scripts/nightly.mjs'), 'stamp'], {
    cwd: dir,
    env: {
      NIGHTLY: 'true',
      GITHUB_REF: 'refs/heads/main',
      GITHUB_REPOSITORY: 'quinn-cc/beezers',
      GITHUB_EVENT_NAME: 'schedule',
      GITHUB_SHA: 'a'.repeat(40),
      GITHUB_RUN_NUMBER: '523',
      GITHUB_RUN_ATTEMPT: '2',
    },
  })
  const stamp = JSON.parse(await readFile(join(shared, 'build.json'), 'utf8'))
  const { appName, gameTitle, version } = await import(pathToFileURL(join(shared, 'version.mjs')).href)
  assert.equal(stamp.appName, 'Beezers Nightly')
  assert.equal(appName, stamp.appName)
  assert.equal(version, JSON.parse(await readFile('package.json', 'utf8')).version)
  assert.equal(gameTitle, 'Beezers - ' + version + ' · Nightly #523.2')
})

const source = [
  ['Windows-x64.exe', 'windows'],
  ['macOS-arm64.pkg', 'mac'],
  ['Linux-x64.run', 'linux'],
  ['Linux-x64.deb', 'linux'],
  ['Server.zip', 'server'],
]
const pieces = source.map((_, i) => Buffer.alloc(1048576 + i * 441, i + 1))
const content = Buffer.concat(pieces)
function record(nightly, attempt = 1) {
  return {
    channel: 'nightly',
    version: '2.5.0',
    nightly,
    attempt,
    run: 50000 + nightly,
    protocol: 15,
    revision: 'a'.repeat(40),
    created: new Date().toISOString(),
    files: source.map(([name, kind], i) => ({
      name: 'Beezers-Nightly-' + nightly + '.' + attempt + '-' + name,
      kind,
      title: kind,
      detail: kind,
      os: kind,
      bytes: pieces[i].length,
      sha256: createHash('sha256').update(pieces[i]).digest('hex'),
    })),
  }
}

test('only the fixed complete set of current nightly downloads can be transferred', () => {
  const valid = record(10)
  assert.equal(validate(valid), content.length)
  for (const invalid of [
    { ...valid, created: 'unknown' },
    { ...valid, created: '2020-02-01' },
    { ...valid, nightly: 1.25 },
    { ...valid, channel: 'stable' },
    { ...valid, revision: 'HEAD' },
    { ...valid, version: '../' },
    { ...valid, attempt: 0 },
    { ...valid, files: valid.files.slice(0, 4) },
    { ...valid, files: valid.files.toReversed() },
    ...[
      { name: '../manifest.json' },
      { name: 'Beezers-Windows-x64.exe' },
      { bytes: 1 },
      { bytes: 2 ** 30 },
      { sha256: 'invalid' },
    ].map((change) => ({ ...valid, files: [{ ...valid.files[0], ...change }, ...valid.files.slice(1)] })),
    { ...valid, files: valid.files.map((f) => ({ ...f, bytes: 300 * 1024 * 1024 })) },
  ])
    assert.equal(validate(invalid), 0)
  assert.throws(() =>
    execFileSync(process.execPath, ['scripts/nightly.mjs', 'stamp'], {
      env: { ...process.env, GITHUB_REF: 'refs/heads/feature' },
      stdio: 'pipe',
    }),
  )
})

test('nightly uploads authenticate before streaming and publish one verified build atomically', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'beezers-nightly-'))
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const app = await receiver(root, publicKey)
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  t.after(async () => {
    await new Promise((resolve) => app.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  const target = 'http://127.0.0.1:' + app.address().port + '/api/nightly-publish'
  const send = async (manifest, data = content, signer = privateKey) => {
    const payload = Buffer.from(JSON.stringify(manifest))
    const res = await fetch(target, {
      method: 'PUT',
      headers: {
        'X-Beezers-Manifest': payload.toString('base64url'),
        'X-Beezers-Signature': sign(null, signedBytes(payload), signer).toString('base64url'),
      },
      body: data,
    })
    return res.status
  }
  const publicDir = join(root, 'public')
  const latest = async () => JSON.parse(await readFile(join(publicDir, 'manifest.json'), 'utf8'))
  assert.equal((await fetch(target, { method: 'PUT' })).status, 403)
  const first = record(20)
  assert.equal(await send(first, Buffer.alloc(0), generateKeyPairSync('ed25519').privateKey), 403)
  assert.equal(await send(first, content.subarray(0, 100)), 400)
  assert.deepEqual(await readdir(publicDir), [])
  assert.equal(await send(first), 201)
  assert.deepEqual(await latest(), first)
  for (const [i, f] of first.files.entries())
    assert.deepEqual(await readFile(join(publicDir, '20.1', f.name)), pieces[i])
  assert.equal(
    await readFile(join(publicDir, '20.1', 'SHA256SUMS'), 'utf8'),
    first.files.map((f) => f.sha256 + '  ' + f.name + '\n').join(''),
  )
  assert.equal(await send(first), 409)
  assert.equal(await send(record(19, 9)), 409)
  const damaged = Buffer.from(content)
  damaged[damaged.length - 1] ^= 1
  assert.equal(await send(record(21), damaged), 422)
  assert.deepEqual(await latest(), first)
  assert.deepEqual((await readdir(publicDir)).sort(), ['20.1', 'manifest.json'])
  for (const version of [record(20, 2), record(21), record(22)]) {
    assert.equal(await send(version), 201)
    assert.deepEqual(await latest(), version)
  }
  assert.deepEqual((await readdir(publicDir)).sort(), ['20.2', '21.1', '22.1', 'manifest.json'])
})
