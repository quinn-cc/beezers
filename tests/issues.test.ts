import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { request, type IncomingMessage } from 'node:http'
import { setup } from './network-fixture.js'
import { issueText, issuePath, readerTokenPattern } from '../src/shared/issues.js'
import { issueReport, sendIssue } from '../src/client/issue-report.js'
import { accountFixture } from './account-fixture.js'
import { pullReports } from '../scripts/reports.js'
import { submission } from '../src/server/community/issues.js'

const owner = { name: 'PilotOne', email: 'pilotone@beezers.test' }
const inbox = 'community/issues'
const readers = 'community/issue-readers'
const day = 86400000
const report = () =>
  issueReport(
    { client: 'desktop', platform: 'Windows', renderer: 'Vulkan', release: '10.0.22631', arch: 'x64' },
    'graphics',
    'startup',
    new Error('vkCreateInstance failed (Vulkan -9)'),
    'VK_ERROR_INCOMPATIBLE_DRIVER',
  )
const post = (base: string, body: object, options: Record<string, string> = {}) =>
  fetch(base + issuePath, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'X-Beezers': 'issue', ...options },
  })
test('the official HTTPS origin accepts anonymous local and installed clients only on the submission route', async (t) => {
  const { host, base } = await setup({
    community: { database: ':memory:', origin: 'https://beezers.io', proxy: '127.0.0.1' },
  })
  t.after(() => host.close())
  const send = (origin: string, method = 'POST', path = issuePath) =>
    new Promise<IncomingMessage>((resolve, reject) => {
      const req = request(
        base + path,
        {
          method,
          headers: {
            Host: 'beezers.io',
            Origin: origin,
            'Sec-Fetch-Site': 'cross-site',
            'X-Forwarded-Proto': 'https',
            'Content-Type': 'application/json',
            'X-Beezers': 'issue',
          },
        },
        (res) => {
          res.resume()
          resolve(res)
        },
      )
      req.once('error', reject)
      req.end(method === 'POST' ? JSON.stringify(report()) : undefined)
    })
  for (const origin of [
    'http://localhost:4173',
    'http://127.0.0.1:4173',
    'https://app.beezers.io',
    'beezers://app.beezers.io',
  ]) {
    const preflight = await send(origin, 'OPTIONS')
    assert.equal(preflight.statusCode, 204)
    assert.equal(preflight.headers['access-control-allow-origin'], origin)
    assert.equal(preflight.headers['access-control-allow-credentials'], undefined)
    assert.equal((await send(origin)).statusCode, 201)
    const inbox = await send(origin, 'GET', '/api/community/issues')
    assert.equal(inbox.statusCode, 403)
    assert.equal(inbox.headers['access-control-allow-origin'], undefined)
  }
  for (const other of [
    'null',
    'https://localhost.example.org',
    'https://example.org',
    'http://127.0.0.1.attacker.invalid',
  ]) {
    assert.equal((await send(other, 'OPTIONS')).statusCode, 403)
  }
})
test('reports redact sensitive exception text and retain stack coordinates without paths', () => {
  const error = Error('Missing module C:\\Users\\Full Name\\private\\lib.node')
  error.stack = [
    error.message,
    '    at open (C:\\Users\\Full Name\\private\\game.cjs:12:45)',
    'run@https://private.example.test/assets/index.js:22:1',
    '    at https://private.example.test/?secret=never:42:15',
    'arbitrary chat text',
  ].join('\n')
  const body = issueReport({ client: 'browser', platform: 'Linux' }, 'module', 'runtime', error)
  assert.deepEqual(body.stack, ['open game.cjs:12:45', 'run index.js:22:1'])
  assert.doesNotMatch(JSON.stringify(body), /Full Name|Users|private|never|chat/)
  for (const secret of [
    'ws://hidden.test/?name=Hidden',
    'a@hidden.test',
    '/home/hidden/special file',
    'password=hidden with spaces',
    'Cookie: __Host-beezers=hidden',
    'Bearer hidden',
    'code: hidden',
    'room HIDDEN',
    'chat "hidden"',
    'token=hidden',
    'https://hidden',
    '192.168.10.30:123',
    '2001:db8::1',
    '123456',
    '12345678',
    'X'.repeat(43),
  ])
    assert.doesNotMatch(issueText('Fail ' + secret), /hidden|HIDDEN|192\.168|db8|123456|XXXXX/)
  assert.equal(issueText('NVIDIA GeForce RTX 4070'), 'NVIDIA GeForce RTX 4070')
  assert.equal(issueText('Connection to the room was lost.'), 'Connection to the room was lost.')
  assert.equal(issueText('The chat window freezes on resize.'), 'The chat window freezes on resize.')
  assert.equal(submission.safeParse({ ...body, code: 'bz_reports_' + 'x'.repeat(43) }).success, false)
  assert.equal(
    submission.safeParse({ ...body, code: 'WIN32_126', version: '2.5.2 · Nightly #102.3' }).success,
    true,
  )
  assert.equal(issueText('Device lost\nsecond line\u202e'), 'Device lost second line')
})
test('guests get only a receipt, retries deduplicate, and site admins can triage and delete reports', async (t) => {
  const { host, base, register, call } = await accountFixture(':memory:', owner)
  t.after(() => host.close())
  const pilot = await register('Sky')
  const admin = await register('PilotOne')
  const body = report()
  body.note = 'It stops at startup. My email is hidden@example.test'
  body.gpu = 'NVIDIA GeForce RTX 4070'
  body.stack = ['at run (C:\\Users\\Hidden\\game.cjs:12:13)']
  const receipt = await sendIssue(body, base)
  assert.match(receipt, /^[a-f0-9]{24}$/)
  const again = await post(base, body, { Cookie: pilot, Origin: base })
  assert.equal(again.status, 201)
  assert.equal(again.headers.get('set-cookie'), null)
  assert.deepEqual(await again.json(), { id: receipt })
  const detail = inbox + '/' + receipt
  assert.equal((await fetch(base + issuePath)).status, 405)
  assert.equal((await call(inbox)).status, 401)
  assert.equal((await call(detail)).status, 401)
  assert.equal((await call(detail, undefined, pilot)).status, 403)
  assert.equal((await call(detail, { action: 'delete' }, pilot)).status, 403)
  assert.equal((await call(inbox, undefined, admin, { Origin: 'https://untrusted.example' })).status, 403)
  assert.equal((await call(inbox, undefined, admin, { 'X-Beezers-Native': '1' })).status, 403)
  assert.equal((await call(inbox, undefined, admin)).data.items.length, 1)
  assert.equal((await call(inbox + '?q=GeForce', undefined, admin)).data.items[0].id, receipt)
  assert.equal((await call(inbox + '?q=unknown', undefined, admin)).data.items.length, 0)
  const stored = (await call(detail, undefined, admin)).data.report
  assert.equal(stored.code, 'VK_ERROR_INCOMPATIBLE_DRIVER')
  assert.equal(stored.platform, 'Windows')
  assert.match(stored.note, /stops at startup/)
  assert.doesNotMatch(JSON.stringify(stored), /hidden|nonce|Sky|PilotOne|beezers\.test|127\.0\.0\.1/i)
  assert.equal((await call('community/admins', { name: 'Sky', grant: true }, admin)).status, 200)
  assert.equal((await call(detail, undefined, pilot)).status, 200)
  assert.ok((await call(detail, { action: 'resolve' }, pilot)).data.resolved)
  assert.equal((await call(inbox, undefined, admin)).data.items.length, 0)
  assert.equal((await call(inbox + '?state=resolved', undefined, admin)).data.items.length, 1)
  assert.equal((await call(detail, { action: 'reopen' }, pilot)).data.resolved, null)
  assert.equal((await call('community/admins', { name: 'Sky', grant: false }, admin)).status, 200)
  assert.equal((await call(detail, undefined, pilot)).status, 403)
  assert.deepEqual((await call(detail, { action: 'delete' }, admin)).data, { deleted: true })
  assert.equal((await call(detail, undefined, admin)).status, 404)
})
test('NPE readers have only report GET access, expire, and can be revoked by the owner', async (t) => {
  const { host, base, register, call, advance } = await accountFixture(':memory:', owner)
  t.after(() => host.close())
  const ownerCookie = await register('PilotOne')
  const ordinary = await register('NPE')
  await call('community/admins', { name: 'NPE', grant: true }, ownerCookie)
  const action = { action: 'create', name: 'Support desk' }
  assert.equal((await call(readers, action)).status, 401)
  assert.equal((await call(readers, action, ordinary)).status, 403)
  const first = (await call(readers, action, ownerCookie)).data
  assert.match(first.token, readerTokenPattern)
  assert.equal(first.readers[0].lastUsed, null)
  assert.equal((await call(readers, action, ownerCookie)).status, 409)
  const auth = { Authorization: 'Bearer ' + first.token }
  const receipt = await sendIssue(report(), base)
  const detail = inbox + '/' + receipt
  const local: typeof fetch = (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://beezers.io')
    assert.ok(url.pathname.startsWith('/api/community/issues'))
    assert.equal(init?.credentials, 'omit')
    assert.equal(init?.redirect, 'error')
    assert.equal(new Headers(init?.headers).get('Authorization'), auth.Authorization)
    return fetch(base + url.pathname + url.search, init)
  }
  const page = await pullReports(['--search', 'vkCreate', '--full'], first.token, local)
  assert.ok('items' in page)
  assert.equal(page.items.length, 1)
  assert.deepEqual(page.items[0], await pullReports([receipt], first.token, local))
  await assert.rejects(pullReports(['../account'], first.token, local), /receipt/)
  await assert.rejects(pullReports([], 'bad', local), /BEEZERS_REPORTS_TOKEN/)
  assert.equal((await call(inbox, undefined, '', auth)).data.items.length, 1)
  assert.equal((await call(detail, undefined, '', auth)).data.id, receipt)
  assert.equal(
    (await call(inbox, undefined, ownerCookie, { Authorization: auth.Authorization + 'X' })).status,
    401,
  )
  assert.equal((await call(detail, { action: 'delete' }, ownerCookie, auth)).status, 403)
  assert.equal((await call(readers, undefined, '', auth)).status, 403)
  assert.equal((await call('community/admins', undefined, '', auth)).status, 403)
  assert.equal((await call('session', undefined, '', { 'X-Beezers-Native': '1', ...auth })).data.player, null)
  const list = (await call(readers, undefined, ownerCookie)).data
  assert.ok(list.readers[0].lastUsed)
  assert.ok(!JSON.stringify(list).includes(first.token))
  assert.ok(
    !JSON.stringify(host.community!.accounts.db.all('SELECT * FROM issue_readers')).includes(first.token),
  )
  assert.equal((await call(readers, { action: 'revoke', id: first.readers[0].id }, ownerCookie)).status, 200)
  await assert.rejects(pullReports([], first.token, local), /revoked/)
  assert.equal((await call(inbox, undefined, '', auth)).status, 401)
  auth.Authorization = 'Bearer ' + (await call(readers, action, ownerCookie)).data.token
  advance(day * 30)
  assert.equal((await call(detail, undefined, '', auth)).status, 404)
  advance(day * 60)
  assert.equal((await call(inbox, undefined, '', auth)).status, 401)
})

test('report intake rejects extra fields, oversize and cross-site requests, and has an independent quota', async (t) => {
  const { host, base, call, advance } = await accountFixture()
  t.after(() => host.close())
  const body = report()
  assert.equal((await post(base, body, { Origin: 'https://example.invalid' })).status, 403)
  assert.equal((await post(base, body, { 'Sec-Fetch-Site': 'cross-site' })).status, 403)
  assert.equal((await post(base, { ...body, rawLog: 'extra' })).status, 400)
  assert.equal((await post(base, { ...body, stack: ['x'.repeat(250)] })).status, 400)
  assert.equal((await post(base, { ...body, note: 'x'.repeat(20000) })).status, 413)
  assert.equal((await post(base, body, { 'X-Beezers': 'account' })).status, 403)
  assert.equal((await post(base, body)).status, 201)
  assert.equal((await post(base, body)).status, 201)
  await assert.rejects(sendIssue(body, base), /Too many reports/)
  assert.equal((await call('forgot', { email: 'somebody@beezers.test' })).status, 200)
  advance(600000)
  assert.equal((await post(base, body)).status, 201)
  assert.equal(host.community!.accounts.db.all('SELECT 1 FROM issue_reports').length, 1)
})
test('reports and readers survive restarts with stable pagination, bounded storage and expiry', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'bee-issues-'))
  const db = join(folder, 'community.sqlite')
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const first = await accountFixture(db, owner)
  const cookie = await first.register('PilotOne')
  const key = (await first.call(readers, { action: 'create', name: 'Triage' }, cookie)).data.token
  const handle = first.host.community!
  for (let i = 0; i < 27; i++) handle.issues.submit({ ...report(), note: 'Item ' + i })
  const headers = { Authorization: 'Bearer ' + key }
  const original = (await first.call(inbox, undefined, '', headers)).data
  assert.equal(original.items.length, 25)
  await first.host.close()
  const { host, base, call, advance } = await accountFixture(db, owner)
  t.after(() => host.close())
  await sendIssue(report(), base)
  const next = (await call(inbox + '?before=' + original.next, undefined, '', headers)).data
  assert.equal(next.items.length, 2)
  assert.equal(next.next, undefined)
  assert.equal(new Set([...original.items, ...next.items].map((r) => r.id)).size, 27)
  const store = host.community!.accounts.db
  store.run(
    "WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<5000) INSERT INTO issue_reports(id,received,report) SELECT 'z'||x,?,? FROM n",
    Date.now(),
    JSON.stringify(report()),
  )
  await sendIssue(report(), base)
  const count = () => store.one<{ n: number }>('SELECT count(*) AS n FROM issue_reports')!.n
  assert.equal(count(), 5000)
  advance(31 * day)
  await sendIssue(report(), base)
  assert.equal(count(), 1)
})
