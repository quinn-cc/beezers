import { createPrivateKey, sign } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { signedBytes, validate } from '../deploy/lightsail/nightly.mjs'

const env = process.env
if (
  env.GITHUB_REF !== 'refs/heads/main' ||
  env.GITHUB_REPOSITORY !== 'quinn-cc/bzflag3' ||
  !['schedule', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME) ||
  env.NIGHTLY !== 'true'
)
  throw Error('Nightly builds are restricted to the main branch of the Beezers workflow.')
const nightly = Number(env.GITHUB_RUN_NUMBER)
const attempt = Number(env.BEEZERS_BUILD_ATTEMPT || env.GITHUB_RUN_ATTEMPT)
const revision = env.GITHUB_SHA
if (
  !Number.isSafeInteger(nightly) ||
  nightly < 1 ||
  !Number.isSafeInteger(attempt) ||
  attempt < 1 ||
  !/^[0-9a-f]{40}$/.test(revision)
)
  throw Error('Invalid nightly build identity.')
const build = { nightly, attempt, revision }
const folder = 'artifacts/releases'
const origin = 'https://beezers.io'
const buildId = nightly + '.' + attempt
const mode = process.argv[2]
if (mode === 'stamp') {
  // Only modify a fresh CI checkout. Release builds keep their zero stamp.
  await writeFile('src/shared/build.json', JSON.stringify({ appName: 'Beezers Nightly', ...build }) + '\n')
  console.log('Building Beezers Nightly', buildId, revision)
} else if (mode === 'publish') {
  const { version, files } = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'))
  const protocol = Number(
    (await readFile('src/shared/types.ts', 'utf8')).match(/^export const PROTOCOL = (\d+)$/m)?.[1],
  )
  const manifest = {
    channel: 'nightly',
    version,
    protocol,
    ...build,
    run: Number(env.GITHUB_RUN_ID),
    created: new Date().toISOString(),
    files: files.map((f) => ({
      ...f,
      name: f.name.replace(/^Beezers-/, 'Beezers-Nightly-' + buildId + '-'),
    })),
  }
  const bytes = validate(manifest)
  if (!bytes) throw Error('Invalid or incomplete nightly manifest.')
  const body = Buffer.from(JSON.stringify(manifest))
  const key = createPrivateKey(env.BEEZERS_NIGHTLY_SIGNING_KEY || '')
  if (key.asymmetricKeyType !== 'ed25519') throw Error('Expected a nightly publication key.')
  const signature = sign(null, signedBytes(body), key).toString('base64url')
  async function* stream() {
    for (const f of files) yield* createReadStream(join(folder, f.name))
  }
  const response = await fetch(origin + '/api/nightly-publish', {
    method: 'PUT',
    redirect: 'error',
    signal: AbortSignal.timeout(15 * 60000),
    duplex: 'half',
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(bytes),
      'X-Beezers-Manifest': body.toString('base64url'),
      'X-Beezers-Signature': signature,
    },
    body: stream(),
  })
  if (response.status !== 201) throw Error('Nightly publication failed with HTTP ' + response.status)
  const base = origin + '/downloads/nightly/'
  const options = { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000) }
  const live = await fetch(base + 'manifest.json', options)
  if (!live.ok || JSON.stringify(await live.json()) !== body.toString())
    throw Error('Published metadata mismatch.')
  const sums = await fetch(base + buildId + '/SHA256SUMS', options)
  if (!sums.ok || (await sums.text()) !== manifest.files.map((f) => f.sha256 + '  ' + f.name + '\n').join(''))
    throw Error('Missing nightly checksums.')
  for (const f of manifest.files) {
    const head = await fetch(base + buildId + '/' + f.name, { ...options, method: 'HEAD' })
    if (!head.ok || Number(head.headers.get('content-length')) !== f.bytes)
      throw Error('Missing nightly download ' + f.name)
  }
  console.log('Published and verified Beezers Nightly', buildId, origin + '/downloads/?channel=nightly')
} else throw Error('Choose stamp or publish.')
