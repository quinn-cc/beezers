import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  statSync,
  copyFileSync,
  cpSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
const release = resolve(process.env.BEEZERS_RELEASES_DIR || 'artifacts/releases')
const website = resolve('artifacts/download-site/downloads')
const all = process.argv.includes('--all')
const standalone = process.argv.includes('--site')
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const builds = [
  ['Windows-x64.exe', 'windows', 'Windows', 'Windows', 'Windows 10 or 11 · 64-bit · EXE'],
  ['macOS-arm64.pkg', 'mac', 'macOS', 'macOS', 'macOS 14 or later · Apple silicon · PKG'],
  ['Linux-x64.run', 'linux', 'Linux', 'Linux installer', '64-bit · Per-user installation · RUN'],
  ['Linux-x64.deb', 'linux', 'Linux', 'Debian package', 'Ubuntu 24.04 or later · 64-bit · DEB'],
  ['Server.zip', 'server', 'Server', 'Multiplayer server', 'Web client and host · Node.js 22.13+ · ZIP'],
]
mkdirSync(release, { recursive: true })
const practice = 'https://skytreads.sarevok222.chatgpt.site/'
const configured = process.env.BEEZERS_PLAY_URL?.trim()
const destination = configured && configured !== '../' ? new URL(configured) : null
if (destination && (destination.protocol !== 'https:' || destination.username || destination.password))
  throw Error('Use a secure website link.')
const play = destination?.href || '../'
// When importing a complete set of release assets, keep the server from that very same build.
const source = resolve('artifacts/Beezers.zip')
if (!all && !process.env.BEEZERS_RELEASES_DIR && existsSync(source))
  copyFileSync(source, join(release, 'Beezers-Server.zip'))
const files = []
for (const [suffix, kind, os, title, detail] of builds) {
  const name = 'Beezers-' + suffix
  const path = join(release, name)
  if (!existsSync(path) && !all) continue
  const bytes = statSync(path).size
  if (bytes < 1024 * 1024) throw Error('Incomplete artifact ' + name)
  const hash = createHash('sha256')
  for await (const data of createReadStream(path)) hash.update(data)
  files.push({ name, kind, os, title, detail, bytes, sha256: hash.digest('hex') })
}
if (!files.length) throw Error('Build at least one installer or package first.')
// A desktop build trusts only the release key packaged in its own binary.
const pem =
  process.env.BEEZERS_UPDATE_SIGNING_KEY ||
  (process.env.BEEZERS_UPDATE_SIGNING_KEY_FILE && readFileSync(process.env.BEEZERS_UPDATE_SIGNING_KEY_FILE))
const key = pem ? createPrivateKey(pem) : undefined
if (process.argv.includes('--require-signature') && !key) throw Error('Missing release signing key.')
if (key) {
  const pinned = JSON.parse(readFileSync('native/update-public.json', 'utf8')).ed25519
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64') !== pinned
  )
    throw Error('Release signing key does not match the bundled public key.')
}
function manifest(target) {
  const metadata = { version, play: target, practice: target === practice, files }
  const signature = key
    ? sign(null, Buffer.from(JSON.stringify(metadata)), key).toString('base64')
    : undefined
  return JSON.stringify({ ...metadata, signature }, null, 2) + '\n'
}
for (const [name, text] of [
  ['SHA256SUMS', files.map((f) => f.sha256 + '  ' + f.name).join('\n') + '\n'],
  ['manifest.json', manifest(play)],
]) {
  writeFileSync(join(release, name + '.tmp'), text)
  renameSync(join(release, name + '.tmp'), join(release, name))
}
if (standalone) {
  if (release === website) throw Error('Use different directories for release assets and the static site.')
  mkdirSync(website, { recursive: true })
  // A partial rebuild must not leave older installers on a static web server.
  for (const [suffix] of builds) {
    const name = 'Beezers-' + suffix
    if (!files.some((file) => file.name === name)) rmSync(join(website, name), { force: true })
  }
  cpSync('public/downloads', website, { recursive: true })
  for (const name of [...files.map((f) => f.name), 'SHA256SUMS'])
    copyFileSync(join(release, name), join(website, name))
  // The parent on a standalone website redirects here, so a relative play link would loop.
  const target = play === '../' ? 'https://beezers.io/' : play
  writeFileSync(join(website, 'manifest.json'), manifest(target))
  const home = join(website, 'index.html')
  const attr = target.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  writeFileSync(
    home,
    readFileSync(home, 'utf8').replaceAll('href="../"', () => 'href="' + attr + '"'),
  )
  writeFileSync(
    join(website, '../index.html'),
    '<!doctype html><meta http-equiv="refresh" content="0;url=downloads/"><title>Beezers</title><a href="downloads/">Download Beezers</a>',
  )
}
console.log('Beezers ' + version + ' · ' + files.map((f) => f.name).join(', '))
