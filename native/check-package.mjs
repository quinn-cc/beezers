import { desktopDirectory as install } from './desktop-build.mjs'
import { verifySounds, recordingCount } from '../scripts/verify-sounds.mjs'
import {
  mkdtempSync,
  mkdirSync,
  renameSync,
  copyFileSync,
  readdirSync,
  statSync,
  writeFileSync,
  readFileSync,
  openSync,
  closeSync,
  fstatSync,
  rmSync,
  existsSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'

const tmp = mkdtempSync(join(process.env.BEEZERS_TEST_HOME || tmpdir(), 'Beezers standalone '))
const folder = join(tmp, 'Game copy')
const exe = join(folder, 'Beezers')
const env = {
  ...process.env,
  HOME: tmp,
  XDG_CACHE_HOME: join(tmp, 'cache'),
  XDG_CONFIG_HOME: join(tmp, 'prefs'),
  XDG_STATE_HOME: join(tmp, 'logs'),
  BEEZERS_NO_DIALOG: '1',
}
const run = (args, code = 0) => {
  const result = spawnSync('./Beezers', args, { cwd: folder, env, encoding: 'utf8', timeout: 20000 })
  assert.equal(result.status, code, String(result.error || result.stderr))
  return result
}
try {
  mkdirSync(folder)
  const profile = join(env.XDG_CONFIG_HOME, 'Beezers', 'profile.json')
  mkdirSync(dirname(profile), { recursive: true })
  writeFileSync(profile, '{"name":"Saved player"}')
  copyFileSync(join(install, 'Beezers'), exe)
  assert.deepEqual(readdirSync(folder), ['Beezers'])
  assert.ok(statSync(exe).mode & 0o111)
  assert.match(run(['--help']).stdout, /Quick Play/)
  const base = join(env.XDG_CACHE_HOME, 'Beezers')
  const home = join(base, readdirSync(base)[0])
  // --help does not access a user's vault. Check the extracted native
  // module explicitly without creating or reading any credentials.
  const packaged = createRequire(join(home, 'package.json'))
  assert.ok(packaged.resolve('@napi-rs/keyring').startsWith(join(home, 'node_modules')))
  assert.equal(typeof packaged('@napi-rs/keyring').AsyncEntry.prototype.getPassword, 'function')
  const shader = join(home, 'shaders', readdirSync(join(home, 'shaders'))[0])
  const ui = join(home, 'view.js')
  const shaderBytes = readFileSync(shader)
  const uiBytes = readFileSync(ui)
  renameSync(shader, join(tmp, 'missing.spv'))
  writeFileSync(ui, Buffer.alloc(uiBytes.length, 0))
  assert.ok(!existsSync(shader))
  // Leave an open handle to the directory, just like a shell's cwd.
  const current = openSync(folder, 'r')
  try {
    const next = join(folder, 'next')
    copyFileSync(join(install, 'Beezers'), next)
    renameSync(next, exe)
    assert.equal(statSync(folder).ino, fstatSync(current).ino)
    assert.match(run(['--help']).stdout, /Quick Play/)
  } finally {
    closeSync(current)
  }
  assert.deepEqual(readFileSync(shader), shaderBytes)
  assert.deepEqual(readFileSync(ui), uiBytes)
  assert.equal(JSON.parse(readFileSync(profile, 'utf8')).name, 'Saved player')
  verifySounds(join(home, 'web', 'sounds'))
  assert.equal(readdirSync(home, { recursive: true }).filter((n) => /\.wav$/i.test(n)).length, recordingCount)
  run(['--hidden'], 1)
  const log = join(env.XDG_STATE_HOME, 'Beezers', 'last-error.log')
  assert.equal(statSync(log).mode & 0o777, 0o600)
  assert.match(readFileSync(log, 'utf8'), /Headless rendering requires/)
  console.log(
    'Verified a standalone launch, credential module, in-place update, missing shader, damaged menu, private error log and saved preferences.',
  )
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
