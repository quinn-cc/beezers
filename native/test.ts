import { desktopExecutable as path } from './desktop-build.mjs'
import { cueIds } from '../src/shared/samples.js'
import { installedPhone } from '../scripts/installed-phone.js'
import { sharedAdminRoom } from './lobby-fixture.js'
import { SavedSession } from './src/account-session.js'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdir, rename, readdir, mkdtemp, rm } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { addTeams, chooseTeam } from '../scripts/host-teams.js'
import { launchBrowser } from '../scripts/chromium.js'
import { spawnDriver } from '../scripts/spawn.js'
import { ordered } from '../src/client/profile.js'
import { createHost } from '../src/server/host.js'
import { aperture } from '../src/shared/door.js'
import { initialMotion, relocate } from '../src/shared/motion.js'
import { HZ, pos } from '../src/shared/types.js'
import { flight } from '../src/shared/shots.js'

const env = process.env
// Only the account integration fixture substitutes its own isolated service.
// Build it under the temporary test directory. The installed application
// has no account host override, including via --server or the environment.
async function accountClient(origin: string) {
  assert.match(origin, /^https?:\/\/(?:127\.0\.0\.1|localhost):\d+$/)
  const { build } = await import('esbuild')
  const outfile = join(temp, 'account-test.cjs')
  let injected = false
  await build({
    entryPoints: ['native/src/main.ts'],
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    bundle: true,
    outfile,
    external: ['vite', 'bufferutil', 'utf-8-validate', '@napi-rs/canvas'],
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': '""' },
    plugins: [
      {
        name: 'isolated-account-fixture',
        setup(builder) {
          // Keep test sessions in the Linux kernel keyring. Do not prompt for
          // the user's desktop keychain or disturb the panel's session bus.
          builder.onLoad({ filter: /\/native\/src\/main\.ts$/ }, ({ path }) => {
            const source = readFileSync(path, 'utf8')
            const contents = source.replace(
              "new AsyncEntry('Beezers · beezers.io', id)",
              "new AsyncEntry('Beezers test', id, {linux: {store: 'keyutils'}})",
            )
            assert.notEqual(contents, source, 'Missing isolated keyring')
            return { contents, loader: 'ts' }
          })
          builder.onResolve({ filter: /\/shared\/lan\.js$/ }, (args) =>
            args.importer === resolve('native/src/signin.ts')
              ? { path: 'local', namespace: 'accounts' }
              : undefined,
          )
          builder.onLoad({ filter: /.*/, namespace: 'accounts' }, () => {
            injected = true
            return { contents: 'export const publicArena=' + JSON.stringify(origin) }
          })
        },
      },
    ],
  })
  assert.ok(injected, 'Refusing to run account tests against the public site')
  return outfile
}
// The Compose test supplies a disposable HTTPS origin and a private SMTP
// sink. Restrict test credentials to that loopback host.
const deployed: { origin: string; key: string; mailbox: string } | undefined =
  process.argv[2] === '--deployed-lobby' ? JSON.parse(process.argv[3]) : undefined
if (deployed) {
  assert.match(deployed.origin, /^https:\/\/localhost:\d+$/)
  assert.match(deployed.mailbox, /^[0-9a-f]{12,64}$/)
  assert.match(deployed.key, /^[A-Za-z0-9+/]{43}=$/)
  assert.ok(env.ACCOUNT === '1' && env.LOBBY && !env.SWITCH && !env.MENU)
}
const sdk = resolve('artifacts/.native/sdk/usr')
const root = resolve('dist/web')
const out = resolve(deployed ? 'artifacts/checks/vulkan-tls' : 'artifacts/checks/vulkan')
await mkdir(out, { recursive: true })
const temp = await mkdtemp(join(out, '.home-'))
let pin = ''
const codeFromMail = () =>
  deployed
    ? execFileSync('docker', ['exec', deployed.mailbox, 'cat', '/tmp/pin'], {
        encoding: 'utf8',
        timeout: 5000,
      }).trim()
    : pin
const host = deployed
  ? undefined
  : await createHost({
      root,
      lan: { links: () => [] },
      ...(env.ACCOUNT === '1'
        ? {
            community: {
              database: ':memory:',
              delivery: {
                kind: 'smtp',
                send: async (_to: string, _subject: string, text: string) => {
                  pin = text.match(/\b[0-9]{6}\b/)?.[0] ?? ''
                },
              },
            },
          }
        : {}),
    })
const url = deployed?.origin ?? 'http://127.0.0.1:' + (await host!.listen(0))
const originalHost = env.SWITCH ? await createHost({ root, lan: { links: () => [] } }) : undefined
const launchUrl = originalHost ? 'http://127.0.0.1:' + (await originalHost.listen(0)) : url
const observerRoom = env.OBSERVE ? host?.rooms.list().find((r) => !r.mods.length) : undefined
if (env.OBSERVE) assert.ok(observerRoom && host && !originalHost, 'Need an isolated, unmodded public room')
const browser = env.MENU === '1' || observerRoom ? undefined : await launchBrowser(deployed?.key)
const nativeEnv = {
  ...env,
  // The public directory opens first. Keep its requests offline while the
  // test switches to a private invite.
  NODE_USE_ENV_PROXY: '1',
  NODE_OPTIONS: [env.NODE_OPTIONS, '--disable-warning=UNDICI-EHPA'].filter(Boolean).join(' '),
  HTTPS_PROXY: 'http://127.0.0.1:9',
  https_proxy: 'http://127.0.0.1:9',
  NO_PROXY: '127.0.0.1,localhost,::1',
  no_proxy: '127.0.0.1,localhost,::1',
  LIBGL_ALWAYS_SOFTWARE: '1',
  HOME: temp,
  XDG_CONFIG_HOME: temp,
  SDL_VIDEODRIVER: 'x11',
  SDL_AUDIODRIVER: 'dummy',
  LD_LIBRARY_PATH: [sdk + '/lib/x86_64-linux-gnu', env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
  ...(existsSync(sdk + '/share/vulkan/explicit_layer.d')
    ? { VK_LAYER_PATH: sdk + '/share/vulkan/explicit_layer.d' }
    : {}),
}
// Xvfb has no window manager. SDL can report the requested fullscreen size
// while Vulkan still presents to the smaller, centered window.
const checkPointer =
  env.MENU === '1' && !env.ACCOUNT && !env.DRIVE && !observerRoom && !env.WIDTH && !env.HEIGHT
const xvfb = spawn(
  existsSync(sdk + '/bin/Xvfb') ? sdk + '/bin/Xvfb' : 'Xvfb',
  ['-displayfd', '1', '-screen', '0', checkPointer ? '1920x1200x24' : '1600x1000x24', '-nolisten', 'tcp'],
  { env: nativeEnv, stdio: ['ignore', 'pipe', 'inherit'] },
)
let proc: ReturnType<typeof spawn> | undefined
const lines: string[] = []
const errors: string[] = []
async function until(check: () => boolean | Promise<boolean>, label: string, allowExit = false) {
  const deadline = Date.now() + 25000
  while (!(await check())) {
    if (Date.now() > deadline || (!allowExit && proc?.exitCode != null))
      throw Error('Waiting for ' + label + ' · ' + lines.slice(-3).join(' '))
    await delay(13)
  }
}
try {
  const display = (await once(xvfb.stdout, 'data'))[0].toString().trim()
  assert.match(display, /^[0-9]+$/)
  const isolated = { ...nativeEnv, DISPLAY: ':' + display, BEEZERS_TEST_DISPLAY: display }
  const input = (...keys: string[]) =>
    execFileSync(
      'python3',
      ['native/check-input.py', ...keys.map((k) => (k.includes(':') ? k : 'key:' + k))],
      { env: isolated },
    )
  const fixture = env.ACCOUNT === '1' ? await accountClient(url) : undefined
  const client = spawn(
    fixture ? process.execPath : path,
    [
      ...(fixture ? [fixture] : []),
      '--no-update-check',
      '--server',
      launchUrl,
      ...(observerRoom ? ['--watch', observerRoom.code] : browser && !env.LOBBY ? ['--create'] : []),
      '--name',
      'Ember',
      '--team',
      'kites',
      '--bots',
      '0',
      ...(checkPointer ? ['--fullscreen'] : []),
      '--width',
      checkPointer ? '1800' : (env.WIDTH ?? '1280'),
      '--height',
      checkPointer ? '1080' : (env.HEIGHT ?? '720'),
      '--shadow',
      env.SHADOW ?? '1536',
      '--msaa',
      env.MSAA ?? '4',
      ...(env.VALIDATE === '0' ? [] : ['--validate']),
      ...(env.DEVICE ? ['--gpu', env.DEVICE] : []),
    ],
    { cwd: fixture ? process.cwd() : temp, env: isolated, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  proc = client
  createInterface({ input: client.stderr }).on('line', (line) => {
    errors.push(line)
    console.error(line)
  })
  createInterface({ input: client.stdout }).on('line', (line) => {
    lines.push(line)
    console.log(line)
  })
  const log = (tag: string) => lines.find((line) => line.startsWith(tag + ' '))?.slice(tag.length + 1)
  const capture = async (label: string) => {
    input('F5')
    let img = ''
    await until(
      async () => !!(img = (await readdir(temp)).find((n) => /^Beezers-.*\.png$/.test(n)) ?? ''),
      'screenshot',
    )
    await delay(115)
    await rename(join(temp, img), join(out, label + '.png'))
  }
  const centerPixels = async (
    label: string,
    size: number,
    matches: (r: number, g: number, b: number) => boolean,
  ) => {
    const img = await loadImage(join(out, label + '.png'))
    const context = createCanvas(img.width, img.height).getContext('2d')
    context.drawImage(img, 0, 0)
    const data = context.getImageData((img.width - size) / 2, (img.height - size) / 2, size, size).data
    let count = 0
    for (let i = 0; i < data.length; i += 4) if (matches(data[i], data[i + 1], data[i + 2])) count++
    return count
  }
  // The desktop and the browser share the same 1280x720 layout. Test
  // both keyboard capture and real pointer events in a private display.
  const click = async (x: number, y: number) => {
    input('click:' + (x + 160) + ',' + (y + 140))
    await delay(500)
  }
  const wheel = async (x: number, y: number, ticks: number, label: string) => {
    input('wheel:' + (x + 160) + ',' + (y + 140) + ',' + ticks)
    await delay(560)
    await capture(label)
  }
  const verifyScroll = async (before: string, down: string, up: string) => {
    const frame = createCanvas(1280, 720).getContext('2d')
    const region = async (name: string) => {
      frame.drawImage(await loadImage(join(out, name + '.png')), 0, 0)
      return frame.getImageData(406, 318, 343, 201).data
    }
    const first = await region(before)
    const distance = (next: Uint8ClampedArray) => {
      let diff = 0
      for (let i = 1; i < first.length; i += 4) if (Math.abs(first[i] - next[i]) > 38) diff++
      return diff
    }
    const moved = distance(await region(down))
    const returned = distance(await region(up))
    console.log('Wheel', before, moved, returned)
    assert.ok(moved > 440 && returned < moved * 0.8, 'Wheel must scroll and restore ' + before)
  }
  const profile = join(temp, 'Beezers/profile.json')
  const password = 'beezerssamplepassword'
  const emailKeys = [...'raven', 'down:Shift_L', '2', 'up:Shift_L', ...'example', 'period', ...'test']
  let revoke: (() => Promise<void>) | undefined
  async function reserveName() {
    await until(() => !!log('LOBBY'), 'account menu')
    await delay(800)
    await capture('account-start')
    await click(1080, 40)
    await capture('account-profile')
    await click(530, 410) // Create account
    await capture('account-register')
    await click(445, 282)
    input(
      'down:Control_L',
      'a',
      'up:Control_L',
      ...'raven',
      'Tab',
      ...emailKeys,
      'Tab',
      ...password,
      'Return',
    )
    await delay(1170)
    await capture('account-code')
    input('Escape')
    await delay(500)
    await click(1080, 40)
    await click(741, 410) // Sign in
    await capture('account-resume')
    const verification = codeFromMail()
    assert.match(verification, /^\d{6}$/)
    await click(511, 380)
    input(...verification, 'Return')
    await delay(980)
    await capture('account-verified')
    await click(1080, 40)
    await capture('account-current')
    if (host) assert.equal(host.community?.accounts.find('raven')?.name, 'raven')
    const session = () =>
      host?.community?.accounts.db.one<{ hash: string }>("SELECT hash FROM sessions WHERE client='native'")
        ?.hash
    const original = session()
    if (host) assert.ok(original)
    const saved = join(temp, 'Beezers/session.json')
    await until(() => existsSync(saved), 'saved native registration')
    await click(625, 413)
    if (host) await until(() => !session(), 'native sign out')
    else await delay(800)
    await until(() => !existsSync(saved), 'removed native registration')
    await click(1080, 40)
    await click(741, 410) // Sign in
    if (host && !env.LOBBY) {
      await click(830, 494)
      await capture('account-forgot')
      pin = '' // Registration codes are now the same length. Wait for fresh mail.
      await click(477, 373)
      input(...emailKeys, 'Return')
      await until(() => /^\d{6}$/.test(pin), 'six-digit reset code')
      await delay(550)
      await capture('account-reset-code')
      input(...pin, 'Return')
      await delay(600)
      await capture('account-new-password')
      const replacement = 'new' + password
      input(...replacement, 'Tab', 'Tab', ...replacement, 'Return')
      await delay(1050)
      await capture('account-reset-complete')
      assert.ok(!session(), 'Reset should return to sign in')
      input(...replacement, 'Return')
    } else {
      await click(477, 348)
      input(...'raven', 'Tab', ...password, 'Return')
    }
    await delay(925)
    await capture('account-relogin')
    if (host) await until(() => !!session() && original !== session(), 'new native session')
    await until(() => existsSync(saved), 'saved native login')
  }
  if (observerRoom) {
    await until(() => !!log('READY'), 'observer entry')
  } else if (!browser && env.DRIVE) {
    await until(() => !!log('LOBBY'), 'terrain menu')
    await delay(650)
    await click(210, 549)
    // The stock map cards share one row at this test's 1280x720 viewport.
    // Choose by the same catalogue order as Quick Play when maps are added.
    const maps = ordered(host!.rooms.catalog.maps)
    const index = maps.findIndex((m) => m.id === env.DRIVE)
    assert.ok(index >= 0, 'Unknown DRIVE map ' + env.DRIVE)
    const x = Math.round(183 + (914 * (index + 0.5)) / maps.length)
    await click(x, 418)
    await click(1052, 501)
    await capture('picker-' + env.DRIVE)
    if (env.DRIVE === 'apocalypse') {
      // A missing image in the local panel draws a blue question mark over
      // the map. The real cutaway leaves much of the slate floor visible.
      const c = createCanvas(1280, 720).getContext('2d')
      c.drawImage(await loadImage(join(out, 'picker-apocalypse.png')), 0, 0)
      const patch = c.getImageData(x - 20, 386, 40, 27).data
      const floor = Number.parseInt(maps[index].style.tile.slice(1), 16)
      let visible = 0
      for (let i = 0; i < patch.length; i += 4) {
        const error =
          Math.abs(patch[i] - (floor >> 16)) +
          Math.abs(patch[i + 1] - ((floor >> 8) & 255)) +
          Math.abs(patch[i + 2] - (floor & 255))
        if (error < 12) visible++
      }
      assert.ok(visible > 160, 'Expected the Apocalypse thumbnail in the local menu')
    }
    await click(980, 558)
  } else if (browser && env.LOBBY) {
    const p = await browser.newPage({ viewport: { width: 1280, height: 720 } })
    if (env.ACCOUNT === '1') {
      assert.ok(!originalHost, 'The signed-in lobby check uses one account service')
      await reserveName()
      revoke = await sharedAdminRoom(browser, p, url, codeFromMail, password)
    }
    p.setDefaultTimeout(12500)
    const press = (name: string) => p.getByRole('button', { name, exact: true }).click()
    if (env.MODDED) await installedPhone(p, url)
    else {
      await p.route('https://beezers.io/api/**', (route) => route.abort())
      await p.goto(url, { waitUntil: 'networkidle' })
    }
    await press('Multiplayer')
    await press('Private server')
    if (env.MODDED) {
      await p.locator('.select-mods summary').click()
      const moonrise = p.locator('.select-mods .mod-entry').filter({ hasText: 'Moonrise' })
      await moonrise.getByRole('button', { name: 'Download & enable' }).click()
      await moonrise.getByRole('button', { name: 'Remove' }).waitFor()
      await p.getByLabel('Map', { exact: true }).selectOption('moonrise-pass')
    }
    await addTeams(p, 2, true)
    await press('Create private room')
    await chooseTeam(p)
    await p.getByRole('button', { name: 'Start match' }).waitFor()
    await until(() => !!log('LOBBY'), 'menu')
    await delay(540)
    await click(198, 365)
    await click(110, 125) // Join by code
    const invite = await p.locator('.share .copy-row b').innerText()
    assert.match(invite, /^[A-Z0-9]{6}$/)
    if (originalHost) {
      input('paste:' + url + '/?room=' + invite)
      await capture('servers')
      input('Tab', 'Return') // Confirm the invite destination.
      await delay(1750)
    } else input(...invite.toLowerCase())
    await delay(600)
    await capture('private-code')
    if (originalHost) await click(760, 685)
    else input('Return')
    await delay(800)
    if (env.MODDED) {
      await capture('mod-prompt')
      const moonrise = [...host!.rooms.lobby.mods.values()].find((mod) => mod.info.id === 'moonrise')!
      const pack = join(temp, 'Beezers/mods', moonrise.info.sha256 + '.json')
      assert.equal(existsSync(pack), false)
      await click(1000, 685)
      await until(() => existsSync(pack), 'native mod download')
      assert.equal(readFileSync(pack, 'utf8'), moonrise.payload)
      await delay(900)
    }
    // Team choice is docked at the bottom of the live arena. Wait for
    // rendered gameplay before selecting Blue, including on software GPUs.
    await until(() => !!log('READY'), 'live team selection')
    await delay(350)
    await capture('teams')
    await click(640, 655)
    await delay(550)
    await capture('waiting')
    await p
      .getByText(revoke ? 'raven' : 'Ember', { exact: false })
      .first()
      .waitFor()
    await click(756, 509)
    input(...'hello')
    await delay(380)
    await capture('chat-preview')
    input('Return')
    await delay(430)
    await capture('chat-sent')
    await p.getByText('hello', { exact: false }).waitFor()
    assert(!(await p.getByRole('button', { name: 'Start match' }).isEnabled()))
    await click(970, 580)
    await capture('both-ready')
    await press('Start match')
    await p.getByRole('button', { name: 'Match menu' }).waitFor()
    await spawnDriver(p)
  } else if (!browser && env.ACCOUNT === '1') {
    await reserveName()
    await click(222, 314)
  } else if (!browser) {
    await until(() => !!log('LOBBY'), 'intro screen')
    await delay(660)
    if (checkPointer) {
      const prefix = env.BEEZERS_SOFTWARE_CURSOR === '0' ? '' : 'full-'
      input(prefix + 'grab:960,600', prefix + 'grab:995,615')
      const { width, height, displayScale, panelPixelRatio } = JSON.parse(log('LOBBY')!)
      // This Xvfb display is 1:1 even when the window is larger than 1600 × 900.
      assert.equal(displayScale, 1)
      assert.equal(panelPixelRatio, 1, 'The fullscreen lobby must match the browser viewport')
      // The fullscreen button is near the top right of the scaled panel.
      const x = Math.round((1920 - width) / 2 + 0.939 * width)
      const y = Math.round((1200 - height) / 2 + 0.05 * height)
      input(`${prefix}hover:${x},${y}`, `click:${x},${y}`)
      await until(
        () => existsSync(profile) && JSON.parse(readFileSync(profile, 'utf8')).fullscreen === false,
        'fullscreen button under the cursor',
      )
      // Shrink below the initial GTK allocation before the menu checks.
      input('move:960,600', 'resize:160,140,1280,720')
      await delay(480)
    }
    await capture('intro')
    await click(758, 672) // Previous tank wraps from Comet to the locked Monarch.
    await capture('home-monarch')
    if (existsSync(profile)) assert.equal(JSON.parse(readFileSync(profile, 'utf8')).model, 'comet')
    await click(930, 663) // The price opens the matching Garage listing.
    await capture('home-monarch-garage')
    const listing = createCanvas(1280, 720).getContext('2d')
    listing.drawImage(await loadImage(join(out, 'home-monarch-garage.png')), 0, 0)
    // The local host adds a connect button, which shifts the centered panel.
    // Sample one vertical strip through the five row backgrounds.
    const rows: boolean[] = []
    const strip = listing.getImageData(300, 172, 1, 211).data
    let inRow = false
    for (let i = 0; i < strip.length; i += 4) {
      const [r, g, b] = strip.subarray(i, i + 3)
      const gold = r > 220 && g > 180 && b < 185
      const plain = r > 36 && r < 66 && g > 56 && g < 90 && b > 58 && b < 96
      if (!inRow && (gold || plain)) rows.push(gold)
      inRow = gold || plain
      if (rows.length === 5) break
    }
    assert.deepEqual(rows, [false, false, false, false, true], 'Expected only Monarch to be highlighted')
    input('Escape')
    await delay(460)
    await click(198, 365)
    await capture('rooms')
    await click(110, 163) // Private server
    await capture('host-location')
    await click(716, 361) // This computer only
    await capture('host')
    await click(951, 517)
    await capture('team-editor')
    // Choose the fourth stock color and add it under its default name.
    await click(839, 239)
    await capture('team-green')
    await click(897, 403)
    await capture('first-team')
    const photos = ['rooms', 'host', 'team-editor', 'team-green', 'first-team'].map((name) =>
      readFileSync(join(out, name + '.png')),
    )
    for (let j = 1; j < photos.length; j++)
      assert.ok(!photos[j].equals(photos[j - 1]), 'Expected a visible change at team editor step ' + j)
    // Unrelated dropdowns can also change all five frames. Check the
    // selected team's swatch in the saved row at this test's fixed size.
    const saved = createCanvas(1280, 720).getContext('2d')
    saved.drawImage(await loadImage(photos[4]), 0, 0)
    const [red, green, blue] = saved.getImageData(718, 520, 1, 1).data
    assert.ok(green > 130 && green > red + 60 && green > blue + 25, 'Expected a saved green team')
    input('Escape')
    await delay(460)
    await click(206, 411)
    await capture('garage')
    await click(322, 486)
    input('End', 'Return')
    await until(
      () => existsSync(profile) && JSON.parse(readFileSync(profile, 'utf8')).previewFlag === 'wings',
      'wings preview',
    )
    await delay(875)
    await capture('wingPreview')
    await click(210, 412) // Monarch is preview-only for a guest.
    await capture('locked-preview')
    assert.equal(JSON.parse(readFileSync(profile, 'utf8')).model, 'comet')
    input('Escape')
    await delay(440)
    await click(204, 505)
    await capture('guide')
    await wheel(742, 462, -5, 'guide-down')
    await wheel(742, 462, 9, 'guide-up')
    await verifyScroll('guide', 'guide-down', 'guide-up')
    input('Escape')
    await delay(460)
    await click(1230, 42)
    await click(522, 120)
    await capture('graphics')
    await click(758, 120)
    await capture('audio')
    // Drag the master slider toward 25%, then test both sound modes.
    const settings = () => JSON.parse(readFileSync(profile, 'utf8'))
    input('cursor:790,606', 'grab:994,356', 'drag:994,356,948,356')
    await until(() => Math.abs(settings().volume - 0.25) < 0.08, 'master volume drag')
    await click(804, 273)
    await until(() => settings().reflections === false, 'regular sound')
    await click(884, 273)
    await until(() => settings().reflections === true, 'ray-traced sound')
    await click(876, 120) // Controls
    await capture('bindings')
    await wheel(572, 455, -5, 'keys-down')
    await wheel(572, 455, 9, 'keys-up')
    await verifyScroll('bindings', 'keys-down', 'keys-up')
    await click(680, 373)
    input('w')
    await until(
      () => existsSync(profile) && JSON.parse(readFileSync(profile, 'utf8')).bindings.forward[0] === 'KeyW',
      'new binding',
    )
    await capture('remapped')
    input('Escape')
    await delay(510)
    await click(222, 314)
  }
  await until(() => !!log('READY'), 'native room')
  const { code, id } = JSON.parse(log('ROOM')!)
  const room = host && Array.from(host.rooms.rooms.values())[0]
  if (host) {
    assert.ok(room, 'expected a live room on the local host')
    assert.equal(code, room.code)
  }
  const g = room?.match
  if (!observerRoom) {
    const seat = g?.player(id)
    if (g) {
      assert.equal(seat?.hp, 0)
      assert.equal(seat?.placement, 0)
    }
    if (env.MENU) {
      await capture('loading')
      await delay(600)
      await capture('spawn')
    }
    input('u')
    if (seat) await until(() => !!seat.hp, 'native spawn')
  }
  if (observerRoom && g && room) {
    assert.equal(room.observers().length, 1)
    assert.equal(g.frame.pilots.length, 0)
    await delay(600)
    await capture('observer-empty')
    const a = g.add('alice', 'Albatross', g.rules.teams[0], 'comet')
    const b = g.add('jay', 'Jay', g.rules.teams[1], 'osprey')
    relocate(a, initialMotion(pos(0, 120), 0), { kills: 6 })
    relocate(b, initialMotion(pos(15, 120), Math.PI), { kills: 4 })
    await delay(830)
    await capture('observer-leader')
    await click(191, 115)
    await capture('observer-selected')
    a.kills += 4
    await delay(450)
    await capture('observer-pinned')
    await click(640, 57)
    await capture('observer-return')
    const ctx = createCanvas(1280, 720).getContext('2d')
    const cockpit = async (label: string) => {
      ctx.drawImage(await loadImage(join(out, 'observer-' + label + '.png')), 0, 0)
      return ctx.getImageData(408, 212, 455, 222).data
    }
    const difference = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
      let sum = 0
      for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i + 1] - b[i + 1])
      return (sum * 4) / a.length
    }
    const leader = await cockpit('leader'),
      chosen = await cockpit('selected')
    assert.ok(difference(leader, chosen) > 12, 'Click should change the view')
    assert.ok(difference(chosen, await cockpit('pinned')) < 8, 'View stays on the pinned tank')
    assert.ok(difference(leader, await cockpit('return')) < 8, 'Follow leader restores the top tank')
    g.remove(a.id)
    await delay(540)
    await capture('observer-alone')
    g.remove(b.id)
    await delay(540)
    await capture('observer-removed')
    const closed = once(client, 'close')
    client.kill('SIGINT')
    assert.equal((await closed)[0], 0)
    assert.equal(JSON.parse(log('RESULT')!).errors, 0)
    assert.deepEqual(errors, [])
    console.log('Vulkan observer survived an empty room, live roster changes and driver selection.')
  } else if (browser && env.LOBBY) {
    if (room) {
      await until(() => room.match.frame.stage === 'play', 'both clients in play')
      if (env.MODDED) assert.equal(room.match.map.id, 'moonrise-pass')
      assert.equal(room.match.humans.length, 2)
    } else {
      const info = await fetch(url + '/api/rooms/' + code).then((r) => r.json())
      assert.equal(info.humans, 2)
    }
    await capture('lobby-play')
    if (revoke) {
      const native = room && [...room.clients].find((c) => c.name === 'raven')
      if (room) {
        assert.ok(native?.player)
        assert.equal(room.membersOnly, true)
        assert.equal(native.creator, false)
        assert.equal(room.control.rank(native), 'admin')
      }
      await revoke()
      if (room && native) await until(() => !room.clients.has(native), 'live group revocation')
      await until(() => lines.filter((l) => l.startsWith('LOBBY ')).length > 1, 'return to menu')
      await delay(520)
      await capture('membership-ended')
      console.log(
        'A browser accepted a shared admin group, admitted the verified native member, then revoked access live.',
      )
    }
    const done = once(client, 'close')
    client.kill('SIGINT')
    const [exit] = await done
    assert.equal(exit, 0)
    assert.deepEqual(errors, [])
    console.log('Browser and native UI waited, chatted and started a shared match.')
  } else if (!host || !g || !room) {
    throw Error('The local test host did not create the expected match')
  } else if (!browser && env.DRIVE) {
    assert.equal(g.map.id, env.DRIVE)
    assert.equal(g.rules.difficulty, 'neural')
    await until(() => g.frame.stage === 'play', 'driving start')
    const p = g.humans[0]
    const drive = async (x: number, z: number, end: number, height = 0) => {
      if (p.flag) g.flags.clear(p)
      relocate(p, initialMotion(pos(x, z, height), 0), { protected: 30 })
      await delay(600)
      input('down:i')
      await until(() => p.z < end, 'forward motion through ' + g.map.id)
      input('up:i')
      await until(() => !p.vz, 'stopped on ' + g.map.id)
      await delay(310)
      assert.ok(p.grounded && Math.abs(p.y - height) < 0.01, 'Expected to stay on deck at ' + height)
    }
    if (env.DRIVE === 'apocalypse') {
      await drive(0, 162, 115)
      await capture('apocalypse-ground')
      // Cross the same footprint under the green bridge and on its deck.
      await drive(103.5, -46, -90)
      await capture('apocalypse-under')
      await drive(103.5, -46, -90, 30)
      await capture('apocalypse-deck')
      relocate(p, initialMotion(pos(103.5, -112, 30), 1.15), { protected: 30 })
      await delay(580)
      await capture('apocalypse-tower')
      g.flags.clear(p)
      g.flags.equip(p, g.catalog.flags.shield)
      g.flags.equip(p, g.catalog.flags['guided-missile'])
      assert.equal(p.flag, 'shield+guided-missile')
      await delay(500)
      await capture('apocalypse-double-flags')
      input('q')
      await until(() => p.flag === 'shield', 'native drop keeps the first power')
      assert.equal(p.shield, 3)
    } else if (env.DRIVE === 'midnight') {
      await drive(0, 152, 115)
      await capture('tunnel')
      await drive(22, 52, 21)
      await capture('emerge')
      relocate(p, initialMotion(pos(22, 109, 9.5), 0))
      await delay(655)
      await capture('overpass')
      assert.equal(p.y, 9.5)
      const patch = async (name: string) => {
        const c = createCanvas(1280, 720).getContext('2d')
        c.drawImage(await loadImage(join(out, name + '.png')), 0, 0)
        const pixels = c.getImageData(556, 448, 174, 56).data
        let r = 0,
          b = 0
        for (let i = 0; i < pixels.length; i += 4) {
          r += pixels[i]
          b += pixels[i + 2]
        }
        return { r: r / (174 * 56), b: b / (174 * 56) }
      }
      const beam = await patch('tunnel'),
        deck = await patch('overpass')
      console.log('Front light', beam, 'deck', deck)
      assert.ok(beam.r > deck.r * 1.45 && beam.r > beam.b * 1.15, 'indoor headlights')
    } else {
      await drive(0, 109, 88)
      await capture('shallows')
      await drive(0, 83, 54)
      await capture('mudbank')
    }
    const done = once(client, 'close')
    client.kill('SIGINT')
    const [exit] = await done
    assert.equal(exit, 0)
    const report = JSON.parse(log('RESULT')!)
    assert.equal(report.errors, 0)
    assert.equal(report.warnings, 0)
    assert.deepEqual(errors, [])
    console.log('Verified a Vulkan drive on ' + g.map.name)
  } else if (!browser && env.ACCOUNT === '1') {
    const user = [...host.rooms.clients].find((c) => !c.watch)!
    assert.equal(user?.name, 'raven')
    assert.equal(user?.player?.name, 'raven')
    assert(!existsSync(profile) || !readFileSync(profile, 'utf8').includes('beezerssamplepassword'))
    const done = once(client, 'close')
    client.kill('SIGINT')
    const [exit] = await done
    assert.equal(exit, 0)
    assert.deepEqual(errors, [])
    assert.ok(fixture)
    const restarted = spawn(
      process.execPath,
      [
        fixture,
        '--server',
        url,
        '--create',
        '--bots',
        '0',
        '--offscreen',
        '--frames',
        '240',
        '--no-update-check',
        '--name',
        'Guest',
        '--quality',
        'low',
        ...(env.DEVICE ? ['--gpu', env.DEVICE] : []),
      ],
      { env: isolated, stdio: ['ignore', 'ignore', 'inherit'] },
    )
    proc = restarted
    const finished = once(restarted, 'close')
    await until(
      () => [...host.rooms.clients].some((c) => c !== user && c.player?.name === 'raven'),
      'restored pilot on relaunch',
    )
    assert.equal((await finished)[0], 0)
    console.log(
      'Verified Vulkan registration, password reset, sign in and restored match identity on relaunch.',
    )
  } else if (!browser) {
    const driver = g.humans[0]
    const first = driver.z,
      firstX = driver.x
    await delay(350)
    await capture('hud')
    await until(() => g.frame.stage === 'play', 'solo match')
    input('down:w')
    await delay(290)
    console.log('DRIVING', first, driver.z, driver.vz, driver.seq)
    await until(() => Math.hypot(driver.z - first, driver.x - firstX) > 1, 'new key accepted')
    input('up:w')
    await until(() => !driver.vz, 'new key released')
    const issue = async (s: string) => {
      input('slash')
      await delay(640)
      input(...[...s].map((c) => (c === ' ' ? 'space' : c)), 'Return')
    }
    assert.ok(room.quick && !room.joinable)
    const current = () => JSON.parse(readFileSync(profile, 'utf8'))
    input('h')
    await until(() => current().radarFlags === false, 'H hides radar flags')
    input('h')
    await until(() => current().radarFlags === true, 'H restores radar flags')
    await issue('set respawntime 3')
    await until(() => g.catalog.physics.respawn === 3, 'Quick Play admin command')
    // Keep the driver's tank alive throughout the keyboard and menu checks.
    driver.protected = 30
    // Leave the guided missile available for the command being tested.
    for (const p of g.frame.pilots) if (p.bot) p.handoff = 30
    await issue('flag up')
    await until(() => !g.frame.pickups.length, 'flags lifted')
    input('slash')
    await delay(640)
    input(...'flag', 'space', 'r', 'e', 'Tab', 'u', 'n', 'Tab', 'Return')
    await until(() => g.frame.pickups.length > 0, 'Tab completed flag reset unused')
    input('slash')
    await delay(640)
    input(...'flag', 'space', ...'give', 'Tab')
    await delay(380)
    await capture('command-players')
    input(...driver.name.toLowerCase(), 'Tab', 'g', 'm', 'Tab', 'Return')
    await until(() => driver.flag === 'guided-missile', 'Tab completed player name and flag code')
    await issue('flag reset')
    await until(() => !driver.flag, 'flag reset cleared driver')
    await issue('debug 4')
    await until(() => JSON.parse(readFileSync(profile, 'utf8')).showFrameTime, 'debug command')
    await issue('saveworld layout')
    const saved = join(temp, 'Beezers/Exports/layout.json')
    await until(() => existsSync(saved), 'export command')
    assert.equal(JSON.parse(readFileSync(saved, 'utf8')).id, g.map.id)
    await issue('help')
    await delay(500)
    await capture('command')
    input('Escape')
    await delay(590)
    await capture('menu')
    await click(530, 440)
    await capture('match-settings')
    input('Escape')
    await delay(530)
    await capture('menu-return')
    await click(642, 546)
    await until(() => lines.filter((s) => s.startsWith('LOBBY ')).length >= 2, 'back to lobby')
    await delay(450)
    await click(210, 549)
    await capture('picker')
    await click(553, 410)
    await click(951, 558)
    await until(() => lines.filter((s) => s.startsWith('READY ')).length === 2, 'change map')
    const next = JSON.parse(
      lines
        .filter((s) => s.startsWith('ROOM '))
        .at(-1)!
        .slice(5),
    )
    assert.equal(next.map, 'scarwall')
    const second = host.rooms.rooms.get(next.code)?.match.player(next.id)
    assert.equal(second?.model, 'comet')
    assert.equal(second.hp, 0)
    await delay(600)
    await capture('scarwall')
    const done = once(client, 'close')
    input('F12')
    await until(() => client.exitCode !== null, 'F12 fast quit', true)
    const [exit] = await done
    assert.equal(exit, 0)
    assert.equal(JSON.parse(log('RESULT')!).errors, 0)
    assert.deepEqual(errors, [])
    console.log('Verified menu, key swap, steering, local and server commands, exports and change of arena.')
  } else {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 300))
    })
    await page.addInitScript(() =>
      localStorage.setItem(
        'beezers.profile.v3',
        JSON.stringify({
          name: 'Azure',
          team: 'rays',
          model: 'osprey',
          steering: 'keys',
          muted: true,
          quality: 'low',
        }),
      ),
    )
    await page.goto(url + '/?room=' + code, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Join', exact: true }).click()
    await chooseTeam(page, 'rays')
    await page.getByRole('button', { name: 'Match menu' }).waitFor()
    await spawnDriver(page)
    await until(() => g.humans.length === 2 && g.frame.stage === 'play', 'both drivers')
    const [a, b] = g.humans
    assert.equal(a.name, 'Ember')
    assert.equal(b.name, 'Azure')
    assert.notEqual(a.team, b.team)
    const start = a.z,
      startX = a.x
    input('down:i')
    await until(() => Math.hypot(a.z - start, a.x - startX) > 3, 'native drive')
    input('up:i')
    await until(() => !a.vz, 'native stop')
    await delay(210)
    const stopped = a.z
    await delay(230)
    assert.equal(a.z, stopped)
    if (env.DELAY_FIRE) {
      // Hold all of this client's inputs at the server boundary until after
      // reading the actual Vulkan swapchain. No shot can be acknowledged yet.
      relocate(a, initialMotion(pos(-197, 108), 0))
      relocate(b, initialMotion(pos(-211, 121), 0))
      const submit = g.input.bind(g)
      const queued: Parameters<typeof submit>[] = []
      let driverZ: number | undefined
      g.input = (id, packet) => {
        if (id === a.id && packet.pose) driverZ = packet.pose.z
        if (id === a.id && (queued.length || packet.fire)) queued.push([id, packet])
        else submit(id, packet)
      }
      await until(() => driverZ === 108, 'native received placement')
      const placement = a.placement
      a.z = 133
      await until(() => driverZ === 133, 'native recovers after a divergent drive')
      assert.equal(a.placement, placement)
      await capture('trigger-before')
      input('f')
      await until(() => !!queued.length, 'native fire input')
      const press = queued[0][1]
      assert.ok(press.pose && press.launch)
      assert.equal(press.launch.z, 133)
      await capture('trigger-local')
      assert.ok(!g.frame.shots.some((q) => q.owner === a.id))
      assert.ok(a.seq < press.seq)
      const whiteCore = (label: string) => centerPixels(label, 32, (r, g, b) => Math.min(r, g, b) > 222)
      const before = await whiteCore('trigger-before')
      const after = await whiteCore('trigger-local')
      assert.ok(after > before + 64, 'Missing local hot core ' + JSON.stringify({ before, after }))
      g.input = submit
      for (const [id, packet] of queued) submit(id, packet)
      await until(
        () => g.frame.shots.some((q) => q.owner === a.id && q.request === press.seq),
        'confirmed flight',
      )
      assert.equal(g.frame.shots.filter((q) => q.owner === a.id).length, 1)
      console.log('Native shot before acknowledgement', { before, after, held: queued.length })
      // Start the next scene with clear lanes and all slots ready.
      g.frame.shots.length = 0
      a.slots.fill(0)
      a.cooldown = 0
      await until(() => a.seq >= queued.at(-1)![1].seq, 'input queue drained')
    }
    const arrange = async () => {
      // Cross the centre at an angle so a reflected beam doesn't hit its owner.
      const offset = Math.atan2(3, 16)
      relocate(a, initialMotion(pos(-1.5, 8), offset), { protected: 0 })
      relocate(b, initialMotion(pos(1.5, -8), Math.PI + offset), { protected: 0 })
      await delay(395)
    }
    await arrange()
    await capture('ready')
    input('r')
    g.flags.equip(a, g.catalog.flags.laser)
    g.flags.equip(b, g.catalog.flags['quick-turn'])
    await delay(270)
    input('e')
    await until(() => !b.hp, 'native laser')
    await delay(315)
    await capture('melt')
    assert.equal(a.kills, 1)
    assert.ok(a.hp, 'shooting pilot should still be in the match')
    await page.getByRole('button', { name: 'Restart', exact: true }).waitFor()
    await page.keyboard.press('u')
    await delay(750)
    await capture('pool')
    await until(() => !!b.hp, 'browser restart')
    await arrange()
    g.flags.equip(b, g.catalog.flags['shock-wave'])
    await delay(235)
    await page.keyboard.press('f')
    await until(() => !a.hp, 'browser wave')
    await page.screenshot({ path: join(out, 'browser-wave.png') })
    await delay(450)
    await capture('wave')
    assert.equal(b.kills, 1)
    input('u')
    await until(() => !!a.hp, 'native restart')
    await arrange()
    const house = g.map.blocks.find((b) => !b.floor && b.kind !== 'ramp' && b.height > 4)!
    g.flags.equip(a, g.catalog.flags.overthruster)
    const roof = house.height + house.floor
    relocate(a, initialMotion(pos(...house.at, roof), 0))
    await delay(360)
    assert.equal(a.y, roof)
    input('d')
    await until(() => a.y < roof - 0.1, 'native Use sinks through the roof')
    await until(() => a.grounded && a.y < roof, 'native lands in cover')
    assert.equal(a.flag, 'overthruster')
    assert.equal(a.y, 0)
    await delay(250)
    g.emit('blast', { x: a.x + 25, y: a.y, z: a.z }, 'outside', { team: b.team })
    await delay(285)
    await capture('phase')
    await arrange()
    input('q')
    await until(() => !a.flag, 'native drop')
    relocate(a, initialMotion(pos(0, 120), 0))
    relocate(b, initialMotion(pos(30, 120), 0))
    g.flags.equip(a, g.catalog.flags['dimension-door'])
    await delay(460)
    const slots = [...a.slots]
    if (env.DELAY_FIRE) {
      await capture('portal-before')
      const submit = g.input.bind(g)
      const queued: Parameters<typeof submit>[] = []
      g.input = (id, packet) => {
        if (id === a.id && (queued.length || packet.use)) queued.push([id, packet])
        else submit(id, packet)
      }
      input('d')
      await until(() => !!queued.length, 'native portal input')
      const press = queued[0][1]
      assert.ok(press.pose && press.launch && !press.fire)
      await capture('portal-local')
      assert.ok(!a.door && a.seq < press.seq)
      const cyan = (label: string) => centerPixels(label, 192, (r, g, b) => g > 208 && b > 224 && r + 60 < g)
      const before = await cyan('portal-before')
      const after = await cyan('portal-local')
      assert.ok(after > before + 32, 'Missing local portal ' + JSON.stringify({ before, after }))
      g.input = submit
      for (const [id, packet] of queued) submit(id, packet)
      console.log('Native portal before acknowledgement', { before, after, held: queued.length })
    } else input('d')
    await until(() => !!a.door, 'native launches portal')
    const marker = a.door!
    assert.equal(marker.expires - marker.start, Math.ceil(flight(g.catalog.physics, {}, false).life * HZ))
    await delay(95)
    await capture('portal')
    await until(() => aperture(marker, g.frame.tick).z < -100, 'native portal in flight')
    input('d')
    await until(() => !a.door && a.z < -100, 'native warps to portal')
    assert.deepEqual(a.slots, slots)
    assert(a.hp && b.hp)
    input('q')
    await until(() => !a.flag, 'native drops Dimension Door')
    // The plaza at the centre is too open for an early echo. Test the same
    // short, unobstructed street with nearby walls as the Web Audio suite.
    relocate(a, initialMotion(pos(0, 84), 0), { protected: 0 })
    await delay(390)
    g.emit('fire', { x: 0, y: 1.57, z: 67 }, b.id, { team: b.team })
    await delay(390)
    await page.screenshot({ path: join(out, 'browser-score.png') })
    const closed = once(client, 'close')
    client.kill('SIGINT')
    const [exit] = await closed
    assert.equal(exit, 0)
    const report = JSON.parse(log('RESULT')!)
    assert.equal(report.errors, 0)
    if (env.REQUIRE_ALL === '1') assert.equal(report.audio.loaded, cueIds.length)
    if (report.audio?.loaded === cueIds.length) {
      assert.ok(report.audio.peak > 0.01 && report.audio.peak <= 1 && report.audio.filtered > 0)
      assert.ok(report.audio.returns > 0, 'No stereo reflections were submitted to SDL')
      assert.ok(
        report.audio.layers === 4 && report.audio.loopFrames > 4800,
        'Expected a cut, hum and two exit layers from one wall crossing',
      )
    }
    assert.deepEqual(errors, [])
    console.log(
      'Browser and native client joined one match. Both scored, both restarted. OO, Dimension Door and audio verified.',
    )
  }
} finally {
  if (proc && proc.exitCode === null) proc.kill('SIGTERM')
  if (env.ACCOUNT === '1' && existsSync(join(temp, 'Beezers/session.json'))) {
    const { AsyncEntry } = await import('@napi-rs/keyring')
    const session = new SavedSession(
      join(temp, 'Beezers'),
      (id) => new AsyncEntry('Beezers test', id, { linux: { store: 'keyutils' } }),
    )
    await session.restore()
    await session.save()
  }
  await browser?.close()
  await host?.close()
  await originalHost?.close()
  xvfb.kill()
  await rm(temp, { recursive: true, force: true })
}
