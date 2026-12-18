import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { discover } from '../native/src/discovery.js'
import { createHost } from '../src/server/host.js'
import { PROTOCOL } from '../src/shared/types.js'
import { catalog } from './fixture.js'

const paths = { content: 'content', root: 'dist/web' }
test('automatic native startup reuses a compatible host and leaves its rooms running', async () => {
  const host = await createHost(paths)
  try {
    const port = await host.listen(0)
    const e = await discover(undefined, paths, port)
    assert.equal(e.local, false)
    assert.equal(e.catalog.revision, catalog.revision)
    await e.close()
    assert.equal((await fetch(e.url + '/health')).status, 200)
  } finally {
    await host.close()
  }
})
async function serveCatalog(stale: typeof catalog) {
  const legacy = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify(
        req.url === '/health' ? { status: 'up', protocol: PROTOCOL, revision: stale.revision } : stale,
      ),
    )
  })
  legacy.listen(0, '127.0.0.1')
  await once(legacy, 'listening')
  const address = legacy.address()
  assert.ok(address && typeof address === 'object')
  return { legacy, port: address.port, url: 'http://127.0.0.1:' + address.port }
}
test('Quick Play keeps the installed content when a different build is open on the default port', async () => {
  const stale = structuredClone(catalog)
  stale.revision = '0000000000000000'
  assert.ok(stale.flags.laser.shot.speed)
  stale.flags.laser.shot.speed *= 0.9
  const { legacy, port, url } = await serveCatalog(stale)
  try {
    const local = await discover(undefined, paths, port)
    try {
      assert.ok(local.local && local.alternate)
      assert.equal(local.catalog.revision, catalog.revision)
      assert.equal(local.catalog.flags.laser.shot.speed, catalog.flags.laser.shot.speed)
    } finally {
      await local.close()
    }
    const chosen = await discover(url, paths)
    assert.equal(chosen.local, false)
    assert.equal(chosen.catalog.revision, stale.revision)
    assert.equal(chosen.catalog.flags.laser.shot.speed, stale.flags.laser.shot.speed)
    await chosen.close()
  } finally {
    legacy.closeAllConnections()
    legacy.close()
  }
})
test('a stale flag catalog cannot close the native menu or redirect an explicit join', async () => {
  const stale = structuredClone(catalog)
  Object.assign(stale.flags.laser.shot, { speed: 1e15 })
  const { legacy, port, url } = await serveCatalog(stale)
  try {
    await assert.rejects(discover(url, paths), /incompatible content at flags.laser.shot.speed/)
    const local = await discover(undefined, paths, port)
    try {
      assert.ok(local.local && local.alternate)
      assert.notEqual(local.url, url)
      assert.equal(local.catalog.flags.laser.shot.speed, catalog.flags.laser.shot.speed)
      assert.ok((await fetch(url + '/health')).ok)
    } finally {
      await local.close()
    }
  } finally {
    legacy.closeAllConnections()
    legacy.close()
  }
  // With no host left, the native game should adopt the usual port again.
  const fresh = await discover(undefined, paths, port)
  try {
    assert.equal(fresh.local, true)
    assert.equal(fresh.alternate, false)
    assert.equal(fresh.url, url)
  } finally {
    await fresh.close()
  }
})
