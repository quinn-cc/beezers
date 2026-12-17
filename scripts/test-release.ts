// Exercise a published build independently of the server and native code in this checkout.
// Install into a temporary directory only. This test never writes to the player's profile.
import { spawnDriver } from './spawn.js'
import { chooseTeam } from './host-teams.js'
import { verifyArchiveAudio } from './sound-assets.js'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash, randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, resolve, join, sep } from 'node:path'
import { createReadStream } from 'node:fs'
import { readFile, writeFile, mkdir, readdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
import { launchBrowser } from './chromium.js'

if (process.platform !== 'linux' || process.arch !== 'x64')
  throw Error('Run this release test on Linux x86-64.')
const release = resolve(process.env.BEEZERS_RELEASES_DIR || 'artifacts/releases')
const desktop = 'Beezers-Linux-x64.deb'
const server = 'Beezers-Server.zip'
const root = await mkdtemp(join(tmpdir(), 'Beezers release '))
const output = resolve('artifacts/checks/release')
const env: NodeJS.ProcessEnv = { ...process.env }
for (const key of Object.keys(env)) if (key.startsWith('BEEZERS_')) delete env[key]
Object.assign(env, {
  HOST: '127.0.0.1',
  PORT: '0',
  HOME: root,
  XDG_DATA_HOME: root,
  XDG_CACHE_HOME: join(root, 'cache'),
  XDG_CONFIG_HOME: join(root, 'config'),
  BEEZERS_DATA_DIR: join(root, 'data'),
  BEEZERS_RELEASES_DIR: release,
  BEEZERS_SOUND_DIR: 'off',
  BEEZERS_NO_DIALOG: '1',
  SDL_AUDIODRIVER: 'dummy',
})
for (const key of ['CONTENT_DIR', 'DISPLAY', 'WAYLAND_DISPLAY', 'NODE_PATH']) delete env[key]

async function verified(path: string, name: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  const checksums = await readFile(join(release, 'SHA256SUMS'), 'utf8')
  assert.ok(checksums.split(/\r?\n/).includes(hash.digest('hex') + '  ' + name), name + ' failed SHA-256')
}

function run(cmd: string, args: string[]) {
  const child = spawn(cmd, args, { env, cwd: root, stdio: ['ignore', 'pipe', 'inherit'] })
  let result = ''
  child.stdout.on('data', (data) => {
    result += data.toString()
  })
  const ended = once(child, 'close')
  let failure: Error | undefined
  child.on('error', (e) => {
    failure = e
  })
  // A missing executable can reject the close promise while the caller is checking startup.
  void ended.catch(() => {})
  return {
    async read(pattern: RegExp) {
      const end = Date.now() + 45000
      while (Date.now() < end && child.exitCode == null && !failure) {
        const found = result.match(pattern)
        if (found) return found[1]
        await delay(50)
      }
      throw failure ?? Error('Missing ' + pattern + ' ' + result.slice(-640))
    },
    async stop() {
      if (child.exitCode == null) child.kill('SIGINT')
      const force = setTimeout(() => child.kill('SIGKILL'), 6000)
      try {
        const [status] = await ended
        return { status, result }
      } finally {
        clearTimeout(force)
      }
    },
  }
}
let game: ReturnType<typeof run> | undefined
let host: ReturnType<typeof run> | undefined
let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined
try {
  await mkdir(output, { recursive: true })
  const archive = join(release, server)
  await verified(archive, server)
  const entries = unzipSync(await readFile(archive))
  verifyArchiveAudio(entries)
  for (const [name, file] of Object.entries(entries)) {
    const path = resolve(root, name)
    assert(path.startsWith(join(root, 'Beezers') + sep))
    assert.doesNotMatch(name, /\.(?:sqlite|eml|env|key)$/i)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, file)
  }
  host = run(process.execPath, [join(root, 'Beezers', 'Beezers.mjs')])
  const url = await host.read(/(http:\/\/127\.0\.0\.1:\d+)/)
  const info = async (name: string) => {
    const response = await fetch(url + '/' + name, { redirect: 'error', signal: AbortSignal.timeout(8000) })
    assert(response.ok)
    return response.json()
  }
  const health = await info('health')
  assert(health.downloads && health.community)
  console.log('Packaged host', health.revision, 'protocol', health.protocol)

  browser = await launchBrowser()
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(30000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  // Fetch the actual installer offered by this copy of the standalone host.
  await page.goto(url + '/downloads/')
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download Debian package', exact: true }).click(),
  ])
  assert.equal(file.suggestedFilename(), desktop)
  const installer = join(root, desktop)
  await file.saveAs(installer)
  await verified(installer, desktop)
  const packageId = execFileSync('dpkg-deb', ['-f', installer, 'Package'], { encoding: 'utf8' }).trim()
  assert.ok(packageId === 'beezers' || packageId === 'beezers-nightly', 'Unexpected Linux package')
  execFileSync('dpkg-deb', ['-x', installer, join(root, 'app')])
  console.log('Downloaded and verified the Linux package through the release website.')

  await page.goto(url)
  await button('Sign in').click()
  await button('Create account').click()
  const form = page.getByRole('dialog')
  const fields = form.locator('input')
  await fields.nth(0).fill('Reed')
  await fields.nth(1).fill('reed@beezers.test')
  await fields.nth(2).fill(randomBytes(20).toString('hex'))
  await form.getByRole('button', { name: 'Create account', exact: true }).click()
  const field = form.getByLabel('Verification code')
  await field.waitFor()
  const mail = join(root, 'data', 'local-mail')
  const files = await readdir(mail)
  assert.equal(files.length, 1)
  const path = join(mail, files[0])
  assert.equal((await stat(path)).mode & 0o777, 0o600)
  const pin = (await readFile(path, 'utf8')).match(/\b(\d{8})\b/)?.[1]
  assert(pin)
  await field.fill(pin)
  await button('Verify email').click()
  await button('My account').waitFor()
  await page.goto(url + '/community/#groups')
  await page.getByLabel('Group name').fill('Creek team')
  await button('Create group').click()
  await page.getByLabel('Pilot name').waitFor()
  await page.screenshot({ path: join(output, 'community.png') })
  console.log('Verified private test mail, registration and a website group.')

  game = run(join(root, 'app', 'usr', 'lib', packageId, 'Beezers'), [
    '--server',
    url,
    '--create',
    '--bots',
    '0',
    '--map',
    'estuary',
    '--name',
    'Mesa',
    '--width',
    '1280',
    '--height',
    '720',
    '--offscreen',
    '--frames',
    '24000',
    '--muted',
    '--quality',
    process.env.QUALITY ?? 'auto',
    ...(process.env.DEVICE ? ['--gpu', process.env.DEVICE] : []),
    ...(process.env.VALIDATE === '1' ? ['--validate'] : []),
  ])
  const { code } = JSON.parse(await game.read(/READY (\{[^\n]+\})/))
  assert.match(code, /^[A-Z0-9]{6}$/)
  await page.goto(url + '/?room=' + code)
  await button('Join').click()
  await chooseTeam(page, 'rays')
  await button('Match menu').waitFor()
  await spawnDriver(page)
  assert.equal((await info('api/rooms/' + code)).humans, 2)
  const message = page.getByLabel('Chat message')
  await page.keyboard.press('n')
  await message.fill('Hello from the browser')
  await message.press('Enter')
  const log = page.locator('.field-log')
  await log.getByText('Hello from the browser', { exact: false }).first().waitFor()
  const recipient = page.getByLabel('Message recipient')
  await page.keyboard.press('.')
  await message.waitFor()
  const target = await recipient.inputValue()
  assert.match(await recipient.locator('option:checked').innerText(), /Mesa/i)
  await message.fill('See you at the river')
  await delay(680) // The room enforces a 650 ms interval between messages.
  await message.press('Enter')
  await log.getByText('See you at the river', { exact: false }).first().waitFor()
  await page.keyboard.press('.')
  await message.waitFor()
  assert.equal(await recipient.inputValue(), target)
  await page.screenshot({ path: join(output, 'direct.png') })
  assert.deepEqual(errors, [])
  const { status, result } = await game.stop()
  game = undefined
  assert.equal(status, 0)
  const stats = JSON.parse(result.match(/RESULT (\{[^\n]+\})/)?.[1] ?? '{}')
  assert.equal(stats.errors, 0)
  assert.equal(stats.warnings, 0)
  assert(stats.rendered > 1)
  console.log(
    'The browser joined the packaged Vulkan client. Chat and direct recipient checks passed.',
    stats.device,
    stats.rendered,
    'frames.',
  )
} finally {
  await Promise.allSettled([browser?.close(), game?.stop(), host?.stop()])
  await rm(root, { recursive: true, force: true })
}
