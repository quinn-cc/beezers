import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const manifest = JSON.parse(readFileSync(new URL('./wav-manifest.json', import.meta.url), 'utf8'))
const recordings = Object.values(manifest)
export const recordingCount = recordings.length
const notices = ['MPL-2.0.txt', 'NOTICE.txt']
export const soundFiles = [...recordings.map((x) => x.name), ...notices].sort()

export function verifySounds(root) {
  assert.deepEqual(readdirSync(root).sort(), soundFiles, 'Unexpected or missing files in ' + root)
  for (const name of soundFiles) assert(lstatSync(join(root, name)).isFile(), name)
  for (const { name, sha256, size } of recordings) {
    const bytes = readFileSync(join(root, name))
    assert.equal(bytes.length, size, name)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, name)
  }
  for (const name of notices)
    assert.deepEqual(
      readFileSync(join(root, name)),
      readFileSync(new URL('../public/sounds/' + name, import.meta.url)),
    )
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  verifySounds(process.argv[2] ?? 'public/sounds')
  console.log(recordings.length + ' sound hashes and notices verified.')
}
