import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  readFileSync,
  writeFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  chmodSync,
  statSync,
} from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '../..'))
const release = resolve(process.env.BEEZERS_RELEASES_DIR || 'artifacts/releases')
const build = resolve(process.env.VULKAN_OUT ?? 'artifacts/Beezers-Vulkan')
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const pkg = 'native/installers'
mkdirSync(release, { recursive: true })
const temp = mkdtempSync(resolve('artifacts/.installer-'))
const copy = (from, to, mode = 0o644) => {
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
  chmodSync(to, mode)
}
const run = (tool, args, options = {}) => execFileSync(tool, args, { stdio: 'inherit', ...options })
try {
  run(process.execPath, ['native/icons.mjs'])
  const deb = join(temp, 'deb'),
    bundle = join(temp, 'single')
  mkdirSync(bundle)
  for (const item of ['Beezers', 'LICENSES.txt', 'README.md']) {
    const file = join(build, item)
    const mode = item === 'Beezers' ? 0o755 : 0o644
    copy(file, join(bundle, item), mode)
    copy(file, join(deb, 'usr/lib/beezers', item), mode)
  }
  const desktop = join(pkg, 'linux-entry.desktop')
  const png = 'artifacts/.native/icons/beezers-256.png'
  copy(png, join(bundle, 'beezers.png'))
  copy('public/crest.svg', join(bundle, 'beezers.svg'))
  copy(desktop, join(bundle, 'beezers.desktop'))
  copy(join(pkg, 'linux-remove.sh'), join(bundle, 'uninstall'), 0o755)
  copy(png, join(deb, 'usr/share/icons/hicolor/256x256/apps/beezers.png'))
  copy('public/crest.svg', join(deb, 'usr/share/icons/hicolor/scalable/apps/beezers.svg'))
  copy(desktop, join(deb, 'usr/share/applications/io.github.quinn_cc.Beezers.desktop'))
  mkdirSync(join(deb, 'usr/bin'))
  symlinkSync('../lib/beezers/Beezers', join(deb, 'usr/bin/beezers'))
  mkdirSync(join(deb, 'DEBIAN'))
  writeFileSync(
    join(deb, 'DEBIAN/control'),
    `Package: beezers
Version: ${version}
Section: games
Priority: optional
Architecture: amd64
Maintainer: Beezers Team <build@users.noreply.github.com>
Installed-Size: ${Math.ceil(statSync(join(build, 'Beezers')).size / 1024) + 1536}
Depends: libc6 (>= 2.38), libstdc++6 (>= 13), libvulkan1, libsdl2-2.0-0 (>= 2.26), libwebkit2gtk-4.1-0
Recommends: mesa-vulkan-drivers | vulkan-icd
Description: Beezers multiplayer arcade tank battles
 Drive through mountain passes and compete for flags in a Vulkan arena.
 Play locally or join the same matches as browser players.
`,
  )
  run('dpkg-deb', [
    '--root-owner-group',
    '-Zzstd',
    '-z6',
    '--build',
    deb,
    join(release, 'Beezers-Linux-x64.deb'),
  ])
  const archive = join(temp, 'game.tar.gz')
  run('tar', ['--sort=name', '--owner=0', '--group=0', '--mtime=@0', '-czf', archive, '-C', bundle, '.'], {
    env: { ...process.env, GZIP: '-3' },
  })
  const body = readFileSync(archive)
  const script = readFileSync(join(pkg, 'linux-run.sh'), 'utf8')
    .replaceAll('@VERSION@', version)
    .replace('@DIGEST@', createHash('sha256').update(body).digest('hex'))
  const target = join(release, 'Beezers-Linux-x64.run')
  writeFileSync(target, Buffer.concat([Buffer.from(script), body]))
  chmodSync(target, 0o755)
  console.log('Built ' + target)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
