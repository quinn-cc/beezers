// Optional project-local SDK for Linux. Nothing is installed system-wide.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '..'))
if (process.platform !== 'linux' || process.arch !== 'x64') throw Error('This build targets Linux x86-64.')
const tmp = resolve('artifacts/.native'),
  sdk = join(tmp, 'sdk')
mkdirSync(sdk, { recursive: true })
const installed = (path) => existsSync('/usr/' + path) || existsSync(join(sdk, 'usr', path))
const executable = (name) =>
  installed('bin/' + name) || spawnSync(name, ['--version'], { stdio: 'ignore' }).status === 0
const packages = []
if (!installed('include/SDL2/SDL_vulkan.h')) packages.push('libsdl2-dev')
if (!installed('include/vulkan/vulkan.h')) packages.push('libvulkan-dev')
if (!installed('include/wayland-client.h')) packages.push('libwayland-dev')
if (!installed('include/webkitgtk-4.1/webkit2/webkit2.h') || !installed('include/gtk-3.0/gtk/gtk.h')) {
  packages.push(
    'libgtk-3-dev',
    'libglib2.0-dev',
    'libcairo2-dev',
    'libpango1.0-dev',
    'libharfbuzz-dev',
    'libgdk-pixbuf-2.0-dev',
    'libatk1.0-dev',
    'libwebkit2gtk-4.1-dev',
    'libjavascriptcoregtk-4.1-dev',
    'libsoup-3.0-dev',
    'libfreetype-dev',
  )
  if (spawnSync('apt-cache', ['show', 'libgio-2.0-dev'], { stdio: 'ignore' }).status === 0)
    packages.push('libgio-2.0-dev')
}
if (!executable('glslangValidator')) packages.push('glslang-tools')
if (!executable('spirv-val')) packages.push('spirv-tools')
if (!process.argv.includes('--build-only')) {
  if (!installed('share/vulkan/explicit_layer.d/VkLayer_khronos_validation.json'))
    packages.push('vulkan-validationlayers')
  if (!installed('bin/Xvfb')) packages.push('xvfb', 'libxfont2')
}
if (packages.length) {
  if (spawnSync('apt-get', ['--version'], { stdio: 'ignore' }).status !== 0)
    throw Error('Provide these SDK dependencies on your system, then run again. ' + packages.join(', '))
  const dir = mkdtempSync(join(tmp, 'packages-'))
  try {
    execFileSync('apt-get', ['download', ...packages], { cwd: dir, stdio: 'inherit' })
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.deb')))
      execFileSync('dpkg-deb', ['-x', join(dir, file), sdk], { stdio: 'inherit' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
const headers = process.env.NODE_INCLUDE ?? resolve(dirname(process.execPath), '../include/node')
if (!existsSync(join(headers, 'node_api.h')) && !existsSync('/usr/include/node/node_api.h'))
  throw Error('Provide Node-API headers in NODE_INCLUDE to build the Vulkan module.')
execFileSync('npm', ['ci', '--prefix', 'native', '--no-audit', '--no-fund', '--include=dev'], {
  stdio: 'inherit',
})
console.log('Native build tools are ready.')
