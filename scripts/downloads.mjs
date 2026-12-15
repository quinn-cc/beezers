import { createHash } from 'node:crypto'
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
const source = resolve('artifacts/Beezers.zip')
if (existsSync(source)) copyFileSync(source, join(release, 'Beezers-Server.zip'))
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
const play = process.env.BEEZERS_PLAY_URL || '../'
if (play !== '../' && !/^https:\/\//.test(play)) throw Error('Use a secure website link.')
const summary = { version, play, files }
for (const [name, text] of [
  ['SHA256SUMS', files.map((f) => f.sha256 + '  ' + f.name).join('\n') + '\n'],
  ['manifest.json', JSON.stringify(summary, null, 2) + '\n'],
]) {
  writeFileSync(join(release, name + '.tmp'), text)
  renameSync(join(release, name + '.tmp'), join(release, name))
}
if (standalone) {
  mkdirSync(website, { recursive: true })
  cpSync('public/downloads', website, { recursive: true })
  for (const name of [...files.map((f) => f.name), 'SHA256SUMS', 'manifest.json'])
    copyFileSync(join(release, name), join(website, name))
  writeFileSync(
    join(website, '../index.html'),
    '<!doctype html><meta http-equiv="refresh" content="0;url=downloads/"><title>Beezers</title><a href="downloads/">Download Beezers</a>',
  )
}
console.log('Beezers ' + version + ' · ' + files.map((f) => f.name).join(', '))
