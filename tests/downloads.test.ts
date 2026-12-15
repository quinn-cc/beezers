import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

test('download site keeps the staged release intact and links to a playable destination', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'beezers-release-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const script = resolve('scripts/downloads.mjs')
  const release = join(root, 'artifacts/releases')
  const website = join(root, 'artifacts/download-site/downloads')
  const read = (dir: string) => JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  const target = (dir: string) => readFileSync(join(dir, 'index.html'), 'utf8')
  const run = (play = '', flags = ['--all', '--site']) =>
    execFileSync(process.execPath, [script, ...flags], {
      cwd: root,
      stdio: 'pipe',
      env: { ...process.env, BEEZERS_RELEASES_DIR: '', BEEZERS_PLAY_URL: play },
    })
  mkdirSync(release, { recursive: true })
  cpSync('public/downloads', join(root, 'public/downloads'), { recursive: true })
  cpSync('package.json', join(root, 'package.json'))
  writeFileSync(join(root, 'artifacts/Beezers.zip'), 'old server from a different build')
  const names = ['Server.zip', 'Windows-x64.exe', 'macOS-arm64.pkg', 'Linux-x64.run', 'Linux-x64.deb'].map(
    (f) => 'Beezers-' + f,
  )
  names.forEach((f, i) => writeFileSync(join(release, f), Buffer.alloc(1048576, i)))
  run()
  const local = read(release)
  const page = read(website)
  assert.equal(local.play, '../')
  assert.equal(local.practice, false)
  assert.equal(page.play, 'https://skytreads.sarevok222.chatgpt.site/')
  assert.equal(page.practice, true)
  assert(!target(website).includes('href="../"'))
  assert(target(website).includes('href="' + page.play + '"'))
  assert.deepEqual(page.files, local.files)
  assert.deepEqual(page.files.map((f: { name: string }) => f.name).sort(), [...names].sort())
  const hashes = page.files.map((file: { name: string; sha256: string }) => {
    const bytes = readFileSync(join(website, file.name))
    assert.deepEqual(bytes, readFileSync(join(release, file.name)))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256)
    return file.sha256 + '  ' + file.name + '\n'
  })
  assert.equal(hashes.join(''), readFileSync(join(website, 'SHA256SUMS'), 'utf8'))
  assert.throws(() => run('http://example.test'))
  assert.throws(() => run('https://user:pwd@example.test'))
  rmSync(join(release, names[1]))
  assert.throws(() => run())
  rmSync(join(root, 'artifacts/Beezers.zip'))
  const play = 'https://game.example.test/game/?room=t&demo=1'
  run(play, ['--site'])
  assert.equal(read(website).play, play)
  assert.equal(read(website).practice, false)
  assert(target(website).includes('href="https://game.example.test/game/?room=t&amp;demo=1"'))
  assert(!existsSync(join(website, names[1])))
})
