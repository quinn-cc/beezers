import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '..'))
const root = resolve('artifacts'),
  dist = resolve(process.env.VULKAN_OUT || 'artifacts/SkyTreads-Vulkan')
const name = 'SkyTreads-Vulkan'
const archive = join(root, name + '.tar.gz')
execFileSync(process.execPath, ['native/check-package.mjs'], { stdio: 'inherit' })
mkdirSync(root, { recursive: true })
const temp = mkdtempSync(join(root, '.delivery-'))
function checksum(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex') + '  ' + basename(file) + '\n'
}
try {
  const bundle = join(temp, name)
  mkdirSync(bundle)
  for (const file of ['SkyTreads', 'LICENSES.txt']) copyFileSync(join(dist, file), join(bundle, file))
  copyFileSync('native/README.md', join(bundle, 'README.md'))
  writeFileSync(
    join(bundle, 'SHA256SUMS'),
    ['SkyTreads', 'LICENSES.txt', 'README.md'].map((file) => checksum(join(bundle, file))).join(''),
  )
  const compressed = join(temp, basename(archive))
  execFileSync('tar', [
    '--sort=name',
    '--mtime=@0',
    '--owner=0',
    '--group=0',
    '--numeric-owner',
    '-C',
    temp,
    '-czf',
    compressed,
    name,
  ])
  const sample = join(temp, 'extract')
  mkdirSync(sample)
  execFileSync('tar', ['-xzf', compressed, '-C', sample])
  execFileSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: join(sample, name), stdio: 'inherit' })
  renameSync(compressed, archive)
  writeFileSync(join(temp, 'digest'), checksum(archive))
  renameSync(join(temp, 'digest'), archive + '.sha256')
  console.log('Verified ' + archive)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
