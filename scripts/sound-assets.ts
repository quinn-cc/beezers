import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { samples, cueIds } from '../src/shared/samples.js'
import recorded from './wav-manifest.json' with { type: 'json' }

// Release archives may include only the audited set, inside the static app.
// No recording or setting from a packager's machine should enter a release.
export function verifyArchiveAudio(files: Record<string, Uint8Array>) {
  const prefix = 'Beezers/dist/web/sounds/'
  assert.deepEqual(Object.keys(recorded).sort(), [...cueIds].sort())
  const names: string[] = []
  for (const cue of cueIds) {
    const { name, size, sha256 } = recorded[cue]
    assert.equal(name, samples[cue] + '.wav')
    const path = prefix + name
    names.push(path)
    assert.equal(files[path]?.byteLength, size, name)
    assert.equal(createHash('sha256').update(files[path]).digest('hex'), sha256, name)
  }
  assert.deepEqual(
    Object.keys(files)
      .filter((name) => /\.(wav|ogg|mp3|flac|aac)$/i.test(name))
      .sort(),
    names.sort(),
  )
  for (const file of ['NOTICE.txt', 'MPL-2.0.txt']) {
    assert.deepEqual(Buffer.from(files[prefix + file]), readFileSync('public/sounds/' + file))
  }
}
export async function verifyServedAudio(get: (path: string) => Promise<Response>) {
  const entries = Object.values(recorded)
  for (let i = 0; i < entries.length; i += 4) {
    await Promise.all(
      entries.slice(i, i + 4).map(async ({ name, sha256, size }) => {
        const r = await get('/sounds/' + name)
        assert.equal(r.status, 200, name)
        assert.match(r.headers.get('content-type') ?? '', /^audio\/(x-)?wav/i, name)
        const bytes = Buffer.from(await r.arrayBuffer())
        assert.equal(bytes.length, size, name)
        assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, name)
      }),
    )
  }
  for (const name of ['NOTICE.txt', 'MPL-2.0.txt']) {
    const response = await get('/sounds/' + name)
    assert.equal(response.status, 200)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), readFileSync('public/sounds/' + name))
  }
  console.log(entries.length, 'served sound hashes and both notices verified.')
}
