import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import notice from '../deploy/mail-relay/notice.json' with { type: 'json' }
import { sesRelay, type Message } from '../src/server/community/mail.js'
import { registrationCodeLength, resetCodeLength } from '../src/shared/community.js'

const { authorize, envelope, signature } = await import(
  new URL('../deploy/mail-relay/verify.js', import.meta.url).href
)
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const key = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
const url = 'https://abcdefghij.execute-api.us-east-2.amazonaws.com/v1/deliver'
const ip = '192.0.2.1'
async function packet(message: Message, to = 'tester@example.org') {
  let capture!: RequestInit
  const relay = sesRelay(url, key, async (input, options) => {
    assert.equal(input, url)
    assert.equal(options?.redirect, 'error')
    capture = options!
    return new Response(null, { status: 202 })
  })
  await relay.send(to, 'untrusted subject', 'untrusted body', message)
  const event = {
    methodArn: 'example/v1/POST/deliver',
    httpMethod: 'POST',
    path: '/deliver',
    requestContext: { identity: { sourceIp: ip }, authorizer: {} },
    headers: capture.headers,
    body: String(capture.body),
  }
  event.requestContext.authorizer = authorize(event, pub, ip).context
  return event
}
test('the gateway accepts both server code lengths before the relay enforces the template', async () => {
  const pattern = new RegExp(notice.properties.code.pattern)
  for (let digits = 0; digits <= 10; digits++) {
    const code = '0'.repeat(digits)
    assert.equal(pattern.test(code), digits === resetCodeLength || digits === registrationCodeLength)
    for (const mode of ['reset', 'register'] as const) {
      const valid = digits === (mode === 'reset' ? resetCodeLength : registrationCodeLength)
      assert.equal(!!envelope(await packet({ mode, code }), pub, ip), valid)
    }
  }
  assert.ok(!pattern.test('12345a'))
  assert.ok(!pattern.test(' 012345'))
})
test('only the configured sender can deliver the four fixed account messages', async () => {
  for (const message of [
    { mode: 'register', code: '12345678' },
    { mode: 'reset', code: '012345' },
    { mode: 'exists' },
    { mode: 'missing' },
  ] as const) {
    const event = await packet(message)
    const output = envelope(event, pub, ip)
    assert.equal(output.to, 'tester@example.org')
    assert.ok(!JSON.stringify(output).includes('untrusted'))
    if ('code' in message) assert.ok(output.text.includes(message.code))
  }
})
test('the mail relay rejects an altered recipient, stale signature, wrong network, profile or arbitrary body', async () => {
  const event = await packet({ mode: 'register', code: '12345678' })
  assert.equal(signature(event.headers, pub, Date.now() + 51000), undefined)
  assert.throws(() => authorize(event, pub, '192.0.2.10'))
  assert.throws(() => authorize({ ...event, methodArn: 'example/v1/POST/alternate' }, pub, ip))
  assert.throws(() => authorize({ ...event, headers: {} }, pub, ip))
  assert.ok(!envelope(event, pub, '192.0.2.10'))
  for (const obj of [
    { ...event, body: event.body.replace('tester', 'another') },
    { ...event, requestContext: { identity: { sourceIp: ip } } },
    { ...event, path: '/other' },
    { ...event, httpMethod: 'GET' },
    await packet({ mode: 'reset', code: '123' }),
    await packet({ mode: 'reset', code: '12345678' }),
    await packet({ mode: 'register', code: '123456' }),
    await packet({ mode: 'exists', body: 'html' } as Message),
    await packet({ mode: 'exists' }, 'guest@example.org\r\nCc: extra@example.org'),
  ]) {
    assert.ok(!envelope(obj, pub, ip))
  }
  const client = sesRelay(url, key, async () => new Response(null, { status: 503 }))
  await assert.rejects(() => client.send('x@example.org', '', '', { mode: 'exists' }), /failed/)
  await assert.rejects(() => client.send('x@example.org', '', ''), /Missing account/)
})
