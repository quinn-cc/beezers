import { appName, version, nightly, attempt, gameTitle, gameVersion } from '../../src/shared/version.mjs'
import { pack } from '../pack-assets.mjs'
import { bundleGame } from '../bundle.mjs'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  existsSync,
  cpSync,
  rmSync,
  readdirSync,
  chmodSync,
  statSync,
} from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '../..'))
const win = process.platform === 'win32'
if (!win && process.platform !== 'darwin') throw Error('Run on a Windows or macOS build machine.')
const run = (name, args, opts = {}) => execFileSync(name, args, { stdio: 'inherit', ...opts })
const output = (name, args) => execFileSync(name, args, { encoding: 'utf8' }).trim()
const copy = (from, to) => {
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
}
const read = (p) => readFileSync(p, 'utf8')
const tmp = resolve('artifacts/.native'),
  release = resolve('artifacts/releases')
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Use a three-part release version.')
const bundleId = 'io.github.quinn-cc.beezers' + (nightly ? '.nightly' : '')
const name = appName + '.app'
const dir = join(tmp, win ? 'windows' : 'mac')
rmSync(dir, { recursive: true, force: true })
mkdirSync(release, { recursive: true })
const contents = join(dir, name, 'Contents')
const root = win ? join(dir, 'resources') : join(contents, 'Resources/game')
const frameworks = join(contents, 'Frameworks')
const panel = win ? join(root, 'panel') : join(frameworks, 'Beezers UI.app')
const uiFiles = win ? join(panel, 'resources') : join(panel, 'Contents/Resources')
const tools = 'native/installers'
const cpp = readdirSync('native/gpu')
  .filter((f) => f.endsWith('.cpp'))
  .map((f) => resolve('native/gpu', f))
const moduleFile = join(tmp, 'beezers.node')
const bin = win ? join(dir, 'Beezers.exe') : join(contents, 'MacOS', 'Beezers')
const runtime = win ? join(root, 'node.exe') : join(contents, 'MacOS', 'bee-engine')
const icon = join(tmp, 'icons')
const brew = (formula) => output('brew', ['--prefix', formula])
mkdirSync(root, { recursive: true })
copy(process.execPath, runtime)
run(process.execPath, ['native/icons.mjs'])
run(process.execPath, ['native/view.mjs', '--styles'])
if (!existsSync(join(tmp, 'shaders', 'display.frag.spv'))) {
  const binaries = existsSync(join(tmp, 'shaders'))
    ? readdirSync(join(tmp, 'shaders')).filter((f) => f.endsWith('.spv'))
    : []
  if (!binaries.length) run(process.execPath, ['--import', 'tsx', 'native/shaders.ts'])
}
await bundleGame(tmp)
const nativeInclude = process.env.NODE_INCLUDE || resolve(dirname(process.execPath), '../include/node')
if (win) {
  const deps = process.env.BEEZERS_DEPS,
    lib = process.env.NODE_LIB
  if (!deps || !lib) throw Error('Set BEEZERS_DEPS to the vcpkg triplet folder and NODE_LIB to node.lib')
  const args = [
    '/nologo',
    '/O2',
    '/EHsc',
    '/std:c++20',
    '/Zc:__cplusplus',
    '/DNOMINMAX',
    '/DWIN32_LEAN_AND_MEAN',
    '/DSDL_MAIN_HANDLED',
    '/utf-8',
    '/MT',
    '/MP',
  ]
  run(
    'cl.exe',
    [
      ...args,
      '/LD',
      '/I' + nativeInclude,
      '/I' + join(deps, 'include'),
      '/I' + tmp,
      ...cpp,
      '/link',
      '/OUT:' + moduleFile,
      lib,
      'user32.lib',
      join(deps, 'lib/SDL2.lib'),
      join(deps, 'lib/vulkan-1.lib'),
    ],
    { cwd: tmp },
  )
  for (const dll of readdirSync(join(deps, 'bin')).filter((f) => f.toLowerCase().endsWith('.dll')))
    copy(join(deps, 'bin', dll), join(root, dll))
  // SDL2 and the Windows keyring import the dynamic C runtime even though
  // our launcher and renderer use /MT. Install it next to the bundled node.exe.
  const redist = process.env.VCToolsRedistDir
  if (!redist)
    throw Error('Run the Windows build in the Visual Studio developer shell with the C++ redist installed.')
  const x64 = join(redist, 'x64')
  const crt = readdirSync(x64).find((name) => /^Microsoft\.VC\d+\.CRT$/i.test(name))
  if (!crt) throw Error('Missing Visual C++ x64 runtime under ' + x64)
  copy(join(x64, crt, 'vcruntime140.dll'), join(root, 'vcruntime140.dll'))
  const script = read(join(tools, 'beezers.rc'))
    .replaceAll('VER_TEXT', JSON.stringify(version))
    .replaceAll('VER_NUM', version.replaceAll('.', ',') + ',0')
  writeFileSync(join(tmp, 'version.rc'), script)
  writeFileSync(
    join(tmp, 'beezers-version.hpp'),
    'constexpr char beezersVersion[] = ' + JSON.stringify(gameVersion) + ';\n',
  )
  run('rc.exe', ['/nologo', '/fo', join(tmp, 'icon.res'), join(tmp, 'version.rc')])
  run(
    'cl.exe',
    [
      ...args,
      '/I' + tmp,
      resolve(tools, 'windows.cpp'),
      join(tmp, 'icon.res'),
      '/link',
      'user32.lib',
      'comctl32.lib',
      'winhttp.lib',
      'bcrypt.lib',
      '/SUBSYSTEM:WINDOWS',
      // TaskDialogIndirect is imported before wWinMain can report an error.
      // Keep its Common Controls v6 activation context inside the executable.
      '/MANIFEST:EMBED',
      '/OUT:' + bin,
    ],
    { cwd: tmp },
  )
} else {
  const loader = brew('vulkan-loader')
  const sdl = brew('sdl2')
  const flags = ['-std=c++20', '-O3', '-mmacosx-version-min=14.0', '-Wl,-headerpad_max_install_names']
  run('clang++', [
    ...flags,
    '-bundle',
    '-undefined',
    'dynamic_lookup',
    '-I' + nativeInclude,
    '-I' + tmp,
    '-I' + brew('vulkan-headers') + '/include',
    '-I' + sdl + '/include',
    ...cpp,
    '-L' + loader + '/lib',
    '-lvulkan',
    '-L' + sdl + '/lib',
    '-lSDL2',
    '-o',
    moduleFile,
  ])
  run('clang++', [...flags, join(tools, 'mac.cpp'), '-o', bin])
  chmodSync(runtime, 0o755)
  copy(join(icon, 'Beezers.icns'), join(contents, 'Resources/Beezers.icns'))
  writeFileSync(
    join(contents, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleDevelopmentRegion</key><string>en</string>
<key>CFBundleExecutable</key><string>Beezers</string>
<key>CFBundleIconFile</key><string>Beezers.icns</string>
<key>CFBundleIdentifier</key><string>${bundleId}</string>
<key>CFBundleDisplayName</key><string>${gameTitle}</string>
<key>CFBundleName</key><string>${appName}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${nightly ? nightly + '.' + attempt : version}</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSLocalNetworkUsageDescription</key><string>Find and join Beezers matches on your network.</string>
<key>LSApplicationCategoryType</key><string>public.app-category.action-games</string>
</dict></plist>`,
  )
}
for (const [path, src] of Object.entries(pack(tmp, true))) if (path !== 'index') copy(src, join(root, path))
const electron = createRequire(resolve('native/panel-runtime/package.json'))('electron')
const dist = win ? dirname(electron) : resolve(dirname(electron), '../..')
if (win) cpSync(dist, panel, { recursive: true })
else {
  mkdirSync(frameworks, { recursive: true })
  run('ditto', [dist, panel])
  for (const file of ['LICENSE', 'LICENSES.chromium.html'])
    if (existsSync(join(dirname(dist), file))) copy(join(dirname(dist), file), join(root, 'Electron-' + file))
}
rmSync(join(uiFiles, 'default_app.asar'), { force: true })
for (const path of ['package.json', 'preload.cjs', 'index.cjs'])
  copy(join('native/panel-runtime', path), join(uiFiles, 'app', path))
if (win) {
  // The Node module is loaded by node.exe. The GUI launcher owns the icon,
  // forwards all launch flags and keeps a double-click out of the console.
  const nsis = join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'NSIS', 'makensis.exe')
  run(bin, ['--help'], {
    timeout: 45000,
    killSignal: 'SIGKILL',
    env: { ...process.env, BEEZERS_NO_DIALOG: '1' },
  })
  run(existsSync(nsis) ? nsis : 'makensis.exe', [
    '/V2',
    '/DVERSION=' + version,
    '/DTITLE=' + gameTitle,
    '/DAPP=' + appName,
    join(tools, 'windows.nsi'),
  ])
} else {
  const bundled = new Set()
  const prefixes = ['sdl2', 'sdl3', 'vulkan-loader', 'molten-vk'].map(brew)
  // Follow Homebrew links at build time. Every non-system dependency points
  // inside the application bundle, so end users never need Homebrew.
  function library(file, preferred = basename(file)) {
    const target = join(frameworks, preferred)
    if (bundled.has(preferred)) return preferred
    bundled.add(preferred)
    copy(file, target)
    chmodSync(target, 0o755)
    run('install_name_tool', ['-id', '@loader_path/' + preferred, target])
    relocate(target, '@loader_path/')
    return preferred
  }
  function relocate(file, prefix) {
    const rows = output('otool', ['-L', file]).split('\n').slice(1)
    for (const row of rows) {
      const dep = row.trim().split(' (compatibility')[0]
      if (/^(\/usr\/lib|\/System\/|@loader_path)/.test(dep)) continue
      const name = basename(dep)
      const source = dep.startsWith('@rpath/')
        ? prefixes.map((p) => join(p, 'lib', name)).find(existsSync)
        : dep
      if (!source || !existsSync(source)) throw Error('Unresolved library ' + dep)
      const local = library(source, name)
      run('install_name_tool', ['-change', dep, prefix + local, file])
    }
  }
  relocate(join(root, 'beezers.node'), '@loader_path/../../Frameworks/')
  // Homebrew ships sdl2-compat. Its initializer opens SDL3 with dlopen,
  // so this dependency does not appear in the output of otool -L.
  library(join(brew('sdl3'), 'lib/libSDL3.dylib'))
  for (const prefix of prefixes) {
    for (const file of readdirSync(prefix).filter((name) =>
      /^(license|copying|notice)(?:$|[.\-_])/i.test(name),
    )) {
      const input = join(prefix, file)
      if (statSync(input).isFile()) copy(input, join(root, 'Notices', basename(prefix), file))
    }
  }
  library(join(brew('vulkan-loader'), 'lib/libvulkan.1.dylib'))
  library(join(brew('molten-vk'), 'lib/libMoltenVK.dylib'))
  writeFileSync(
    join(root, 'MoltenVK_icd.json'),
    JSON.stringify({
      file_format_version: '1.0.1',
      ICD: {
        library_path: '../../Frameworks/libMoltenVK.dylib',
        api_version: '1.2.0',
        is_portability_driver: true,
      },
    }),
  )
  run('plutil', ['-lint', join(contents, 'Info.plist')])
  run('codesign', ['--deep', '--force', '--sign', '-', join(dir, name)])
  run('codesign', ['--verify', '--deep', '--strict', join(dir, name)])
  run(process.execPath, [join(tools, 'test-mac.mjs'), bin])
  run('pkgbuild', [
    '--root',
    dir,
    '--identifier',
    bundleId,
    '--version',
    nightly ? nightly + '.' + attempt : version,
    '--install-location',
    '/Applications',
    join(release, 'Beezers-macOS-' + process.arch + '.pkg'),
  ])
}
console.log('Built the Beezers installer for ' + process.platform + ' ' + process.arch)
