import { appName, gameTitle, nightly } from '../../src/shared/version.mjs'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  lstatSync,
  existsSync,
  rmSync,
  statSync,
  openSync,
  closeSync,
  writeSync,
  copyFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { strict as assert } from 'node:assert'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { tsImport } from 'tsx/esm/api'
import { createHost } from '../../dist/host/server/host.js'
const folder = mkdtempSync(join(tmpdir(), 'Beezers install test '))
const source = resolve(process.env.BEEZERS_RELEASES_DIR || 'artifacts/releases')
const run = join(source, 'Beezers-Linux-x64.run')
const deb = join(source, 'Beezers-Linux-x64.deb')
const data = join(folder, 'Desktop data')
const commands = join(folder, '.local', 'bin')
const env = {
  ...process.env,
  HOME: folder,
  PATH: commands + ':' + process.env.PATH,
  XDG_DATA_HOME: data,
  XDG_CACHE_HOME: join(folder, 'cache'),
  XDG_CONFIG_HOME: join(folder, 'config'),
  XDG_STATE_HOME: join(folder, 'state'),
  SDL_AUDIODRIVER: 'dummy',
  BEEZERS_NO_DIALOG: '1',
}
const id = nightly ? 'beezers-nightly' : 'beezers'
const entry = nightly ? 'io.github.quinn_cc.BeezersNightly.desktop' : 'io.github.quinn_cc.Beezers.desktop'
const bin = join(data, id, 'Beezers')
const cli = join(commands, id)
const command = (tool, args) =>
  execFileSync(tool, args, { env, encoding: 'utf8', cwd: folder, timeout: 120000 })
const host = await createHost({ root: resolve('dist/web') })
try {
  const url = 'http://127.0.0.1:' + (await host.listen(0))
  const prefs = join(env.XDG_CONFIG_HOME, appName)
  mkdirSync(prefs, { recursive: true })
  writeFileSync(join(prefs, 'profile.json'), '{"name":"Moon Pilot"}')
  if (nightly) {
    mkdirSync(join(data, 'beezers'), { recursive: true })
    writeFileSync(join(data, 'beezers', 'Beezers'), 'stable')
  }
  command(run, ['--quiet'])
  assert.equal(readlinkSync(cli), bin)
  assert.equal(command(id, ['--help']), command(bin, ['--help']))
  assert.equal(command(bin, ['--help']).includes('Nightly #'), !!nightly)
  assert.match(command(bin, ['--help']), /Quick Play/)
  const desktop = join(data, 'applications', entry)
  command('desktop-file-validate', [desktop])
  assert(
    readFileSync(desktop, 'utf8')
      .split('\n')
      .includes('Name=' + gameTitle),
  )
  assert(readFileSync(desktop, 'utf8').includes('Exec="' + bin + '"'))
  assert(statSync(join(data, 'icons/hicolor/256x256/apps', id + '.png')).size > 2048)
  const frame = join(folder, 'game.png')
  const render = await promisify(execFile)(
    id,
    [
      '--offscreen',
      '--server',
      url,
      '--quick',
      '--quality',
      'low',
      '--tracing',
      'off',
      '--width',
      '720',
      '--height',
      '450',
      '--frames',
      '6',
      '--muted',
      '--capture',
      frame,
      ...(env.DEVICE ? ['--gpu', env.DEVICE] : []),
    ],
    { env, cwd: folder, timeout: 120000 },
  )
  assert.match(render.stdout, /READY /)
  assert.match(render.stdout, /"errors":0/)
  assert(statSync(frame).size > 16000)
  console.log(
    'Installed client rendered a Vulkan match. ' +
      render.stdout.split('\n').find((line) => line.startsWith('READY ')),
  )
  if (env.WAYLAND_DISPLAY) {
    // A small headless match misses the WebKit GL failure on large Wayland menus.
    const display = { ...env, SDL_VIDEODRIVER: 'wayland' }
    delete display.BEEZERS_SOFTWARE_UI
    const menu = await promisify(execFile)(
      bin,
      ['--hidden', '--server', url, '--width', '1600', '--height', '900', '--frames', '3', '--muted'],
      { env: display, cwd: folder, timeout: 60000 },
    )
    assert.match(menu.stdout, /"driver":"wayland"/)
    const lobby = menu.stdout.match(/^LOBBY (.+)$/m)
    assert(lobby, 'Expected the installed client to open the Wayland lobby')
    // Wayland converts the requested 1600 × 900 window to drawable pixels.
    // WebKit must apply the intended panel zoom exactly once, even on a
    // fractional-scale display. Allow only floating-point rounding.
    const { panelRaster } = await tsImport('../src/panel-surface.ts', import.meta.url)
    const { width, height, displayScale, panelPixelRatio } = JSON.parse(lobby[1])
    assert.ok(displayScale >= 1 && displayScale <= 10)
    const { zoom } = panelRaster(width, height, displayScale)
    assert.ok(
      Math.abs(panelPixelRatio - zoom) < 0.00001,
      `Wayland lobby at ${width} × ${height} has panel ratio ${panelPixelRatio}, expected ${zoom}`,
    )
    assert.doesNotMatch(menu.stderr, /GDK is not able to create a GL context/)
    console.log('Installed client painted the Wayland menu.', { width, height, panelPixelRatio })
  }
  if (process.env.MENU_CHECK === '1')
    execFileSync(process.execPath, ['--import', 'tsx', 'native/test.ts'], {
      stdio: 'inherit',
      env: { ...env, BEEZERS_DESKTOP_DIR: join(data, id), MENU: '1' },
    })
  const before = statSync(bin).ino
  command(run, ['--quiet'])
  assert.notEqual(statSync(bin).ino, before)
  assert.equal(statSync(cli).ino, statSync(bin).ino)
  assert.match(command(id, ['--help']), /Quick Play/)
  assert.match(command(bin, ['--help']), /Quick Play/)
  const broken = join(folder, 'broken.run')
  copyFileSync(run, broken)
  const fd = openSync(broken, 'r+')
  writeSync(fd, Buffer.from('damaged-data'), 0, 12, 97001)
  closeSync(fd)
  assert.notEqual(spawnSync(broken, ['--quiet'], { env, timeout: 20000 }).status, 0)
  assert.match(command(bin, ['--help']), /Quick Play/)
  command(run, ['--uninstall'])
  assert.equal(lstatSync(cli, { throwIfNoEntry: false }), undefined)
  assert(!existsSync(bin) && !existsSync(desktop))
  writeFileSync(cli, '#!/bin/sh\necho custom\n', { mode: 0o755 })
  command(run, ['--quiet'])
  assert.equal(command(id, []), 'custom\n')
  command(run, ['--uninstall'])
  assert.equal(command(id, []), 'custom\n')
  rmSync(cli)
  symlinkSync('some-other-tool', cli)
  command(run, ['--quiet'])
  command(run, ['--uninstall'])
  assert.equal(readlinkSync(cli), 'some-other-tool')
  assert.equal(JSON.parse(readFileSync(join(prefs, 'profile.json'), 'utf8')).name, 'Moon Pilot')
  const root = join(folder, 'deb')
  command('dpkg-deb', ['-x', deb, root])
  command('desktop-file-validate', [join(root, 'usr/share/applications', entry)])
  assert.match(command(join(root, 'usr/bin', id), ['--help']), /Quick Play/)
  assert.equal(command('dpkg-deb', ['-f', deb, 'Package']).trim(), id)
  if (nightly) assert.equal(readFileSync(join(data, 'beezers', 'Beezers'), 'utf8'), 'stable')
  console.log(
    'Verified launchers, upgrade, damaged download handling, uninstall, saved profile and Debian package.',
  )
} finally {
  await host.close()
  rmSync(folder, { recursive: true, force: true })
}
