import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { abruptReport, desktopReport, exitReport, type DesktopState } from '../native/src/failure.js'
import { offerReport } from '../native/src/reporter.js'
import { forwardIssue } from '../native/src/issue-bridge.js'
import { submission } from '../src/server/community/issues.js'
import { sendIssue, IssueDeliveryError } from '../src/client/issue-report.js'
import { issuePath, type IssueSubmission } from '../src/shared/issues.js'

const snapshot: DesktopState = {
  stage: 'graphics',
  device: {
    client: 'desktop',
    platform: 'Windows',
    renderer: 'Vulkan',
    gpu: 'Example graphics card',
    graphics: 'SDL windows.',
  },
}
test('desktop diagnostics distinguish a missing dependency from a Vulkan error and a process crash', () => {
  const failure = Object.assign(Error('Cannot load C:\\Users\\Hidden Name\\Beezers\\beezers.node'), {
    code: 'ERR_DLOPEN_FAILED',
  })
  const module = desktopReport(failure, { ...snapshot, stage: 'module' })
  assert.match(module.message, /dependencies/)
  assert.doesNotMatch(module.message, /Vulkan|Hidden/)
  assert.equal(module.code, 'ERR_DLOPEN_FAILED')
  assert.equal(module.kind, 'startup')
  const vk = desktopReport(
    Object.assign(Error('Create instance (Vulkan -9)'), {
      graphics: 'Vulkan loader 1.2.0. Adapters found: 0.',
    }),
    snapshot,
  )
  assert.equal(vk.code, 'VK_ERROR_INCOMPATIBLE_DRIVER')
  assert.equal(vk.kind, 'graphics')
  assert.match(vk.graphics!, /SDL windows.*Vulkan loader.*Adapters found: 0/)
  const abrupt = abruptReport({ ...snapshot, stage: 'match' }, null, 'SIGSEGV')
  assert.equal(abrupt.stage, 'match')
  assert.equal(abrupt.gpu, snapshot.device.gpu)
  assert.equal(abrupt.kind, 'crash')
  assert.equal(abrupt.code, 'SIGSEGV')
  for (const item of [module, vk, abrupt, abruptReport(snapshot, 1, null)])
    assert.ok(submission.safeParse(item).success)
})

test('a clean exit during startup is reported unless the player closed the game', () => {
  for (const stage of ['launch', 'assets', 'module', 'graphics', 'server', 'interface'] as const) {
    const report = exitReport({ ...snapshot, stage }, 0, null)
    assert.equal(report?.code, 'ERR_EARLY_EXIT')
    assert.equal(report?.stage, stage)
    assert.ok(submission.safeParse(report).success)
  }
  for (const stage of ['lobby', 'join', 'match', 'shutdown'] as const)
    assert.equal(exitReport({ ...snapshot, stage }, 0, null), undefined)
  assert.equal(exitReport(snapshot, null, 'SIGINT'), undefined)
  assert.equal(exitReport(snapshot, null, 'SIGTERM'), undefined)
  assert.equal(exitReport(snapshot, null, 'SIGSEGV')?.kind, 'crash')
})

test('a failed Windows dialog leaves the launcher responsible for showing the failure', async () => {
  const report = abruptReport(snapshot, 1, null)
  const send = async () => assert.fail('No report may be sent without consent')
  assert.equal(await offerReport(report, () => undefined, send), false)
  assert.equal(await offerReport(report, () => false, send), true)
})

test('the system prompt never sends on close and retries only on request using the same receipt input', async () => {
  const report = abruptReport(snapshot, null, 'SIGABRT')
  let attempts = 0
  const send = async (body: IssueSubmission) => {
    assert.strictEqual(body, report)
    if (!attempts++) throw new IssueDeliveryError('Offline')
    return 'f'.repeat(24)
  }
  await offerReport(report, () => false, send)
  assert.equal(attempts, 0)
  const prompts: string[] = []
  await offerReport(
    report,
    (message, action) => {
      prompts.push(action ?? '')
      if (prompts.length === 1) assert.match(message, /SIGABRT.*\n.*\n.*Windows.*\n.*Example graphics/s)
      if (prompts.length === 2) assert.match(message, /Offline/)
      if (prompts.length === 3) assert.match(message, /Receipt f{24}/)
      return !!action
    },
    send,
  )
  assert.deepEqual(prompts, ['Report issue', 'Retry report', ''])
  assert.equal(attempts, 2)
})

test('native loopback requires the local view and validates input before forwarding to the report service', async (t) => {
  const view = '/view-specific-id/'
  const report = desktopReport(Error('Device lost (Vulkan -4)'), snapshot)
  const receipt = 'b'.repeat(24)
  let forwarded = 0
  const server = createServer((req, res) => {
    void forwardIssue(req, res, host, view, async (body) => {
      assert.equal(body.code, 'VK_ERROR_DEVICE_LOST')
      if (++forwarded === 2) throw new IssueDeliveryError('Busy', 429)
      return receipt
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
  })
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const host = '127.0.0.1:' + addr.port
  const origin = 'http://' + host
  const submit = async (fields: object = {}, headers: Record<string, string> = {}) =>
    fetch(origin + issuePath, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Beezers': 'issue',
        'X-Beezers-View': view,
        Origin: origin,
        ...headers,
      },
      body: JSON.stringify({ ...report, ...fields }),
    })
  await assert.rejects(sendIssue(report, origin, view), /delivery/) // Node does not set a document Origin.
  assert.equal((await submit({}, { Origin: 'https://elsewhere.invalid' })).status, 403)
  assert.equal((await submit({}, { 'X-Beezers-View': '/wrong/' })).status, 403)
  assert.equal((await submit({ url: 'https://other.invalid' })).status, 400)
  assert.equal(forwarded, 0)
  assert.deepEqual(await (await submit()).json(), { id: receipt })
  assert.equal((await submit()).status, 429)
  assert.equal(forwarded, 2)
})
