// Run after npm run build. All users, credentials and reports live in one
// disposable local database. Never contact the public service in this test.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import type { Page } from 'playwright'
import { accountFixture } from '../tests/account-fixture.js'
import { readerTokenPattern } from '../src/shared/issues.js'
import { launchBrowser } from './chromium.js'

const output = 'artifacts/checks/reports'
await mkdir(output, { recursive: true })
const { host, base, register, call } = await accountFixture(':memory:', {
  name: 'TestOwner',
  email: 'testowner@beezers.test',
})
const browser = await launchBrowser()
const context = await browser.newContext({ viewport: { width: 1280, height: 760 } })
const errors: string[] = []
context.on('page', (page) =>
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.error(error.message)
  }),
)
context.setDefaultTimeout(15000)
const attempts: Record<string, string>[] = []
let fail = false
await context.route('**/api/issues', async (route) => {
  const request = route.request()
  assert.equal(request.url(), 'https://beezers.io/api/issues')
  const cors = { 'Access-Control-Allow-Origin': base }
  attempts.push(await request.allHeaders())
  if (fail) {
    fail = false
    return route.fulfill({ status: 503, body: '{}', headers: cors })
  }
  const res = await fetch(base + '/api/issues', {
    method: 'POST',
    body: request.postData(),
    headers: { 'Content-Type': 'application/json', 'X-Beezers': 'issue' },
  })
  return route.fulfill({
    status: res.status,
    body: await res.text(),
    headers: cors,
    contentType: 'application/json',
  })
})
const cookie = async (value: string) => {
  const [name, token] = value.split('=')
  await context.addCookies([{ name, value: token, url: base, httpOnly: true }])
}
const reports = () =>
  host.community!.accounts.db.all<{ report: string }>('SELECT report FROM issue_reports ORDER BY seq')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const receipt = async (page: Page) => {
  const code = page.locator('.issue-success code')
  await code.waitFor()
  const id = await code.innerText()
  assert.match(id, /^[0-9a-f]{24}$/)
  return id
}
const snap = async (page: Page, name: string) => page.screenshot({ path: output + '/' + name + '.png' })
try {
  const page = await context.newPage()
  const guest = await context.newPage()
  await guest.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      value(this: HTMLCanvasElement, ...args: string[]) {
        if (args[0] === 'webgl2') return null
        return Reflect.apply(original, this, args)
      },
    })
  })
  await guest.goto(base)
  await guest
    .locator('.issue-action')
    .waitFor()
    .catch(async (e) => {
      console.error((await guest.locator('body').innerText()).slice(0, 300))
      throw e
    })
  assert.equal(attempts.length, 0)
  await guest.locator('.issue-action summary').click()
  await snap(guest, 'startup')
  fail = true
  await button(guest, 'Report issue').click()
  await button(guest, 'Retry report').waitFor()
  assert.equal(reports().length, 0)
  await button(guest, 'Retry report').click()
  const startup = await receipt(guest)
  assert.equal(JSON.parse(reports()[0].report).stage, 'graphics')
  await guest.close()
  await page.goto(base)
  await button(page, 'Quick Play').waitFor()
  await page.evaluate(() => {
    const e = Error('Graphics session stopped at /home/Hidden/trace')
    for (let i = 0; i < 2; i++)
      window.dispatchEvent(new ErrorEvent('error', { message: e.message, error: e }))
  })
  const fault = page.locator('.issue-fault')
  await fault.waitFor()
  assert.equal(await fault.count(), 1)
  assert.doesNotMatch(await fault.innerText(), /Hidden/)
  await snap(page, 'runtime')
  await page.keyboard.press('Escape')
  await fault.waitFor({ state: 'hidden' })
  assert.equal(attempts.length, 2)
  await page.goto(base + '/issues')
  await page.getByText(/Sign in with a site administrator/).waitFor()
  assert.equal(await page.locator('.report-item').count(), 0)

  await cookie(await register('PlayerOne'))
  await page.reload()
  await page.getByText(/Only site administrators/).waitFor()
  await page.goto(base)
  await button(page, 'My account').waitFor()
  await snap(page, 'home')
  await button(page, 'Report issue').click()
  const manual = page.getByRole('dialog', { name: 'Report issue' })
  const send = manual.getByRole('button', { name: 'Report issue' })
  assert.ok(await send.isDisabled())
  await manual.locator('textarea').fill('My turret stopped turning. private@example.test')
  await manual.locator('summary').click()
  assert.doesNotMatch(await manual.locator('pre').innerText(), /private@example|PlayerOne/)
  await snap(page, 'manual')
  await send.click()
  const manualId = await receipt(page)
  assert.equal(attempts.length, 3)
  for (const headers of attempts) {
    assert.ok(!headers.cookie && !headers.authorization && !headers.referer)
    assert.equal(headers['x-beezers'], 'issue')
  }
  assert.equal(reports().length, 2)
  assert.doesNotMatch(JSON.stringify(reports()), /private@example|PlayerOne|Hidden/)
  const admin = await register('TestOwner')
  await cookie(admin)
  await page.goto(base + '/issues')
  await page.locator('.report-item').first().waitFor()
  assert.equal(await page.locator('.report-item').count(), 2)
  await snap(page, 'inbox')
  await page.getByLabel('Search reports').fill(manualId)
  await button(page, 'Search').click()
  await page.waitForFunction(() => document.querySelectorAll('.report-item').length === 1)
  await page.locator('.report-item').click()
  await page.getByText(/My turret stopped turning/).waitFor()
  await snap(page, 'detail')
  await page.setViewportSize({ width: 390, height: 844 })
  await snap(page, 'detail-mobile')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await button(page, 'Mark resolved').click()
  await button(page, 'Reopen').click()
  await button(page, 'Mark resolved').waitFor()
  await button(page, 'Delete').click()
  await button(page, 'Confirm deletion').click()
  await page.getByText('No matching reports.').waitFor()
  assert.equal(reports().length, 1)
  await page.setViewportSize({ width: 1280, height: 760 })
  await page.goto(base + '/admins')
  await page.getByPlaceholder('Support desk').fill('Support-reader')
  await button(page, 'Create read-only token').click()
  const token = await page.getByLabel('New reader token').inputValue()
  assert.ok(readerTokenPattern.test(token))
  const read = () => call('community/issues/' + startup, undefined, '', { Authorization: 'Bearer ' + token })
  assert.equal((await read()).status, 200)
  await page
    .locator('section')
    .filter({ has: page.getByLabel('New reader token') })
    .getByRole('button', { name: 'Done', exact: true })
    .click()
  await button(page, 'Revoke').click()
  await button(page, 'Confirm revocation').click()
  await button(page, 'Revoke').waitFor({ state: 'hidden' })
  assert.equal((await read()).status, 401)
  assert.deepEqual(errors, [])
  console.log(
    'Verified guest startup retry, runtime dismissal, signed-in privacy, admin triage and reader revocation.',
  )
} finally {
  await browser.close()
  await host.close()
}
