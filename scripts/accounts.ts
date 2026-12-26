import { spawnDriver } from './spawn.js'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import type { Page } from 'playwright'
import { launchBrowser } from './chromium.js'
import { createHost } from '../src/server/host.js'
const dir = 'artifacts/checks/identity'
const inbox = new Map<string, string>()
const browser = await launchBrowser()
const host = await createHost({
  community: {
    database: ':memory:',
    ownerRegistration: { name: 'Cinder', email: 'cinder@example.test' },
    delivery: {
      kind: 'smtp',
      send: async (to, _subject, text) => {
        inbox.set(to, text.match(/\b\d{6}\b/)?.[0] ?? '')
      },
    },
  },
})
const base = 'http://127.0.0.1:' + (await host.listen(0))
const errors: string[] = []
const button = (p: Page, label: string) => p.getByRole('button', { name: label, exact: true })
const password = 'Forty flags fly together'
const name = 'Cinder'
const email = 'cinder@example.test'
async function shot(page: Page, id: string) {
  await page.waitForTimeout(320)
  await page.screenshot({ path: dir + '/' + id + '.png' })
}
async function page(path = '', width = 1280, height = 720) {
  const p = await browser.newPage({ viewport: { width, height } })
  p.setDefaultTimeout(10000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text())
  })
  await p.goto(base + '/' + path, { waitUntil: 'networkidle' })
  return p
}
async function register(p: Page, handle: string, address: string) {
  await button(p, 'Pilot profile').click()
  const area = p.getByRole('dialog')
  await button(p, 'Create account').click()
  const input = area.locator('input')
  await input.nth(0).fill(handle)
  await input.nth(1).fill(address)
  await input.nth(2).fill(password)
  await button(p, 'Show password').click()
  assert.equal(await input.nth(2).getAttribute('type'), 'text')
  assert.equal(await input.nth(2).inputValue(), password)
  await button(p, 'Hide password').click()
  assert.equal(await input.nth(2).getAttribute('type'), 'password')
  await shot(p, 'register')
  await area.getByRole('button', { name: 'Create account', exact: true }).click()
  await area.getByLabel('Verification code').waitFor()
  await shot(p, 'code')
  await p.keyboard.press('Escape')
  await area.waitFor({ state: 'hidden' })
  await button(p, 'Pilot profile').click()
  await button(p, 'Sign in').click()
  await area.getByLabel('Verification code').waitFor()
  assert.ok((await area.innerText()).includes(address))
  const stored = await p.evaluate(() => JSON.stringify(sessionStorage) + JSON.stringify(localStorage))
  assert.ok(!stored.includes('challenge') && !stored.includes('Forty flags'))
  assert.equal(await area.locator('input[type=password]').count(), 0)
  const pin = inbox.get(address)!
  assert.match(pin, /^[0-9]{6}$/)
  assert.equal(await area.locator('.code-tiles > span').count(), 6)
  assert.equal(await area.getByLabel('Verification code').getAttribute('maxlength'), '6')
  await area.getByLabel('Verification code').fill(pin)
  await button(p, 'Verify email').click()
  await button(p, 'My account').waitFor()
}
async function resetPassword(p: Page) {
  await button(p, 'Pilot profile').click()
  await button(p, 'Sign in').click()
  const area = p.getByRole('dialog')
  await button(p, 'Forgot password?').click()
  await area.getByLabel('Email', { exact: true }).fill(email)
  await button(p, 'Send reset code').click()
  const code = area.getByLabel('Verification code')
  await code.waitFor()
  const pin = inbox.get(email)!
  assert.match(pin, /^\d{6}$/)
  assert.equal(await code.getAttribute('maxlength'), '6')
  const tiles = area.locator('.code-tiles > span')
  assert.equal(await tiles.count(), 6)
  assert.equal(await code.getAttribute('autocomplete'), 'one-time-code')
  assert.ok(await code.evaluate((el) => document.activeElement === el))
  assert.equal(await area.locator('input[type=password]').count(), 0)
  await code.fill('123')
  await button(p, 'Verify code').click()
  await area.getByText(/Enter the 6 digits/).waitFor()
  await code.evaluate((el, digits) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', digits.slice(0, 3) + ' ' + digits.slice(3))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, pin)
  assert.equal(await code.inputValue(), pin)
  assert.deepEqual(await tiles.allTextContents(), [...pin])
  assert.equal(await area.getByRole('alert').count(), 0)
  const third = (await tiles.nth(2).boundingBox())!
  await p.mouse.click(third.x + third.width / 2, third.y + third.height / 2)
  await p.keyboard.type(String((Number(pin[2]) + 1) % 10))
  assert.notEqual(await code.inputValue(), pin)
  await code.press('Backspace')
  await p.keyboard.type(pin[2])
  assert.equal(await code.inputValue(), pin)
  await shot(p, 'reset-tiles')
  await code.press('Enter')
  const next = area.getByLabel(/^New password/)
  await next.waitFor()
  assert.equal(await code.count(), 0)
  await next.fill('discard this draft password')
  await p.keyboard.press('Escape')
  await area.waitFor({ state: 'hidden' })
  await button(p, 'Pilot profile').click()
  await button(p, 'Sign in').click()
  await next.waitFor()
  assert.equal(await next.inputValue(), '')
  await shot(p, 'reset-verified')
  await next.fill('too short')
  await button(p, 'Reset password').click()
  await area
    .getByRole('alert')
    .filter({ hasText: /at least 15/ })
    .waitFor()
  const replacement = 'A second pilot password'
  await next.fill(replacement)
  const confirm = area.getByLabel('Confirm new password')
  await button(p, 'Show password').click()
  assert.equal(await next.getAttribute('type'), 'text')
  assert.equal(await confirm.getAttribute('type'), 'password')
  await button(p, 'Show password confirmation').click()
  assert.equal(await confirm.getAttribute('type'), 'text')
  await button(p, 'Hide password').click()
  assert.equal(await next.getAttribute('type'), 'password')
  assert.equal(await confirm.getAttribute('type'), 'text')
  await confirm.fill(replacement + '!')
  await button(p, 'Reset password').click()
  await area
    .getByRole('alert')
    .filter({ hasText: /do not match/ })
    .waitFor()
  await confirm.fill(replacement)
  await confirm.press('Enter')
  await area
    .getByRole('status')
    .filter({ hasText: /Password reset/ })
    .waitFor()
  await shot(p, 'reset-complete')
  assert.equal(await area.getByLabel('Pilot name or email').inputValue(), email)
  assert.equal(await area.locator('input[type=password]').inputValue(), '')
  const stored = await p.evaluate(() => JSON.stringify(sessionStorage) + JSON.stringify(localStorage))
  assert.ok(!stored.includes('resetToken') && !stored.includes(replacement))
  const loginPassword = area.getByLabel('Password', { exact: true })
  await loginPassword.fill(replacement)
  await button(p, 'Show password').click()
  assert.equal(await loginPassword.getAttribute('type'), 'text')
  await button(p, 'Hide password').click()
  await area.getByRole('button', { name: 'Sign in' }).click()
  await button(p, 'My account').waitFor()
  console.log('Verified six-digit reset, password confirmation and sign-in with the new password.')
}
async function login(p: Page, handle: string) {
  await button(p, 'Pilot profile').click()
  await button(p, 'Sign in').click()
  const area = p.getByRole('dialog')
  await area.getByLabel('Pilot name or email').fill(handle)
  await area.getByLabel('Password', { exact: true }).fill(password)
  await area.getByRole('button', { name: 'Sign in' }).click()
  await button(p, 'My account').waitFor()
}
try {
  await mkdir(dir, { recursive: true })
  const p = await page()
  await shot(p, 'intro')
  await register(p, name, email)
  assert.match(await button(p, 'My account').innerText(), /Cinder/)
  await p.reload({ waitUntil: 'networkidle' })
  await button(p, 'My account').click()
  await shot(p, 'verified')
  await button(p, 'Sign out').click()
  await button(p, 'Pilot profile').click()
  await p.getByPlaceholder('Pilot name').fill('cINder')
  await p.keyboard.press('Escape')
  await button(p, 'Quick Play').click()
  await button(p, 'Sign in to play').waitFor()
  assert.equal(await button(p, 'Reload game').count(), 0)
  await button(p, 'Change pilot name').click()
  await p.getByPlaceholder('Pilot name').fill('Guest')
  await p.keyboard.press('Escape')
  await login(p, email)
  assert(
    !(await p.evaluate(
      () => JSON.stringify(localStorage).includes('Forty flags') || document.cookie.includes('beezers-'),
    )),
  )
  await button(p, 'Quick Play').click()
  await button(p, 'Match menu').waitFor()
  await spawnDriver(p)
  const users = [...host.rooms.clients].filter((c) => !c.watch)
  assert.equal(users.length, 1)
  assert.equal(users[0].name, name)
  assert.equal(users[0].player?.name, name)
  const self = p.locator('.roster-line.mine')
  await self.locator('.pilot-mark[title="Admin"]').waitFor()
  assert.equal(await self.locator('.pilot-mark').textContent(), '@')
  assert.equal(await self.locator('.callsign span').innerText(), name)
  assert.equal(await p.locator('.field-name span').innerText(), name)
  assert.equal(await p.locator('.callsign .pilot-mark, .field-name .pilot-mark').count(), 0)
  await shot(p, 'status-column')
  await button(p, 'Match menu').click()
  await button(p, 'Leave match').click()
  await button(p, 'My account').waitFor()
  await shot(p, 'back')
  await button(p, 'My account').click()
  await button(p, 'Sign out').click()
  await resetPassword(p)
  console.log('Verified registration, login, private cookie, native-compatible match identity and return.')
  if (process.env.FORUM !== '0') {
    const friend = await page()
    await register(friend, 'Rivet', 'rivet@example.test')
    await community(p, friend)
  }
  assert.deepEqual(errors, [])
} catch (e) {
  for (const [i, c] of browser.contexts().entries())
    if (c.pages().length) await shot(c.pages()[0], 'failure-' + i).catch(() => {})
  console.error(errors)
  throw e
} finally {
  await browser.close()
  await host.close()
}
async function community(p: Page, friend: Page) {
  const go = async (p: Page, hash: string) => {
    await p.goto(base + '/community/#' + hash, { waitUntil: 'networkidle' })
  }
  const link = (p: Page, label: string) => p.getByRole('link', { name: label, exact: true })
  await go(p, 'groups')
  await shot(p, 'groups-new')
  await p.getByLabel('Group name').fill('Night pilots')
  await p.getByLabel('Admins', { exact: false }).check()
  await button(p, 'Create group').click()
  await p.getByLabel('Pilot name').fill('Rivet')
  await button(p, 'Send invite').click()
  await p.getByText('Pending', { exact: true }).waitFor()
  await p.getByRole('combobox', { name: 'Access' }).selectOption('operator')
  await p.getByLabel('Pilot name').fill('Rivet')
  await button(p, 'Send invite').click()
  await p.getByText('Pending', { exact: true }).nth(1).waitFor()
  await shot(p, 'admin')
  await go(friend, 'groups')
  await button(friend, 'Accept invitation').waitFor()
  await shot(friend, 'invited')
  await button(friend, 'Accept invitation').click()
  await button(friend, 'Accept share').click()
  const check = friend.getByLabel('Enable group')
  await check.waitFor()
  assert.equal(await check.isChecked(), false)
  friend.once('dialog', (dialog) => void dialog.accept())
  await check.check()
  await friend.getByLabel('Restrict access').check()
  await friend.locator('section[aria-busy="false"]').waitFor()
  await friend.reload({ waitUntil: 'networkidle' })
  assert(await check.isChecked())
  assert(await friend.getByLabel('Restrict access').isChecked())
  await shot(friend, 'member')
  await button(p, 'Refresh').click()
  await button(p, 'Remove').nth(1).waitFor()
  await link(p, 'Forums').click()
  await shot(p, 'empty')
  await link(p, 'New topic').click()
  const topic = 'Friday night on Windward Isle'
  await p.getByLabel('Topic title').fill(topic)
  await p
    .getByLabel('Message', { exact: true })
    .fill('Two teams, four flags. Anyone up for a round?\n\nUse <night> for the room name.')
  await button(p, 'Post topic').click()
  await button(p, 'Lock topic').waitFor()
  await go(friend, 'forum')
  await friend.getByText(topic).click()
  await friend.getByLabel('Reply to this topic').fill('Count me in.')
  await button(friend, 'Post reply').click()
  await friend.getByText('Count me in.').waitFor()
  await button(p, 'Refresh').click()
  await p.getByText('Count me in.').waitFor()
  await shot(p, 'topic')
  await button(p, 'Lock topic').click()
  await button(p, 'Unlock topic').waitFor()
  await friend.reload({ waitUntil: 'networkidle' })
  await friend.getByText('This topic is locked.').waitFor()
  assert.equal(await button(friend, 'Post reply').count(), 0)
  await link(p, 'All topics').click()
  await p.getByText(topic).waitFor()
  await shot(p, 'forum')
  const guest = await page('community/', 390, 844)
  await guest.getByText(topic).click()
  await guest.getByText('Count me in.').waitFor()
  assert.equal(await button(guest, 'Remove post').count(), 0)
  await shot(guest, 'mobile')
  await go(friend, 'feedback')
  await friend.getByText('Suggest a feature', { exact: true }).click()
  await friend.getByLabel('Title', { exact: true }).fill('Save custom radar presets')
  await friend.getByLabel('How would it work?').fill('Switch between two radar sizes when the map changes.')
  await button(friend, 'Post suggestion').click()
  await friend.getByRole('heading', { name: 'Save custom radar presets' }).waitFor()
  assert.equal(await friend.getByLabel('Set status').count(), 0)
  await link(friend, 'All feedback').click()
  await friend.getByText('Report a bug', { exact: true }).click()
  await friend.getByLabel('Title', { exact: true }).fill('Flickering tracks near a portal')
  await friend.getByLabel('Platform').selectOption('Linux')
  await friend.getByLabel('Version (optional)').fill('2.4.1')
  await friend.getByLabel('What happened?').fill('Tracks show <test> for a moment.')
  await friend.getByLabel('Steps to reproduce').fill('Drive through a portal.')
  await friend.getByLabel('Expected result').fill('Tracks remain visible.')
  await button(friend, 'Post bug report').click()
  await friend.getByText('Linux · 2.4.1').waitFor()
  await p.goto(friend.url())
  await p.getByLabel('Reply to this topic').fill('I can reproduce this.')
  await p.getByLabel('Set status').selectOption('In progress')
  await p.locator('.report-meta .report-state').filter({ hasText: 'In progress' }).waitFor()
  assert.equal(await p.getByLabel('Reply to this topic').inputValue(), 'I can reproduce this.')
  await button(p, 'Post reply').click()
  await p.getByText('I can reproduce this.').waitFor()
  await shot(p, 'feedback-admin')
  await link(p, 'All feedback').click()
  await p.locator('.report-row').nth(1).waitFor()
  await shot(p, 'feedback')
  await guest.goto(base + '/feedback')
  await guest.locator('.report-row').nth(1).waitFor()
  await shot(guest, 'feedback-phone')
  await guest.getByLabel('Search titles').fill('tracks')
  await Promise.all([
    guest.waitForResponse((r) => r.url().endsWith('/api/community/feedback?q=tracks') && r.ok()),
    button(guest, 'Search feedback').click(),
  ])
  await guest.locator('.report-row').first().waitFor()
  assert.equal(await guest.locator('.report-row').count(), 1)
  await guest.getByLabel('Feedback type').selectOption('feature')
  await guest.getByText('No matches').waitFor()
  await link(guest, 'Show all feedback').click()
  // Let the hash change reset all three filters before setting the status.
  await guest.locator('.report-row').nth(1).waitFor()
  assert.equal(await guest.getByLabel('Feedback type').inputValue(), '')
  assert.equal(await guest.getByLabel('Search titles').inputValue(), '')
  await Promise.all([
    guest.waitForResponse((r) => r.url().endsWith('/api/community/feedback?status=In+progress') && r.ok()),
    guest.getByLabel('Filter by status').selectOption('In progress'),
  ])
  await guest.getByText('Flickering tracks near a portal').click()
  await guest.getByText('I can reproduce this.').waitFor()
  assert.match(
    await guest.locator('article p').first().innerText(),
    /Tracks show <test>.*Steps to reproduce.*Drive through.*Expected result.*Tracks remain visible/s,
  )
  assert.equal(await guest.getByLabel('Set status').count(), 0)
  await link(guest, 'All feedback').click()
  await guest.locator('.report-row').first().waitFor()
  assert.equal(await guest.getByLabel('Filter by status').inputValue(), 'In progress')
  await guest.getByText('Report a bug', { exact: true }).click()
  await guest.getByLabel('Pilot name or email').waitFor()
  for (const [i, hash] of [
    'forum',
    'groups',
    'account',
    'feedback',
    'feedback/feature',
    'feedback/bug',
  ].entries()) {
    for (const view of [p, guest]) {
      await view.setViewportSize({ width: 320, height: 620 })
      await go(view, hash)
      await shot(view, (view === p ? 'player' : 'anon') + i)
      assert(await view.evaluate(() => document.body.scrollWidth <= innerWidth), hash + ' overflow')
    }
  }
  console.log(
    'Verified browser-only groups, invitations, shared host grants, topic creation, replies, locks and 320px layout.',
  )
}
