import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { createHost } from '../src/server/host.js'
import { launchBrowser } from './chromium.js'
const host = await createHost()
const browser = await launchBrowser()
try {
  const start = 'http://127.0.0.1:' + (await host.listen(0))
  const url = start + '/downloads/'
  const meta = await fetch(url + 'manifest.json').then((r) => r.json())
  assert(meta.files.length > 0)
  await mkdir('artifacts/checks', { recursive: true })
  for (const [width, height] of [
    [1440, 1000],
    [390, 832],
    [320, 646],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      isMobile: width < 500,
      hasTouch: width < 500,
    })
    const warnings: string[] = []
    page.on('pageerror', (error) => warnings.push(error.message))
    page.on('console', (line) => {
      if (line.type() === 'error') warnings.push(line.text())
    })
    await page.goto(start + '/download')
    await page.locator('article').first().waitFor()
    await page.evaluate(() => document.fonts.ready)
    assert.equal(page.url(), url)
    assert.equal(await page.locator('article a').count(), meta.files.length)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(warnings, [])
    await page.screenshot({ path: 'artifacts/checks/download-' + width + '.png', fullPage: true })
    await page.close()
  }
  for (const f of meta.files) {
    const path = url + f.name
    const head = await fetch(path, { method: 'HEAD' })
    assert.equal(Number(head.headers.get('content-length')), f.bytes)
    assert.equal(head.headers.get('content-disposition'), 'attachment; filename="' + f.name + '"')
    const segment = await fetch(path, { headers: { range: 'bytes=0-3' } })
    assert.equal(segment.status, 206)
    assert.equal((await segment.arrayBuffer()).byteLength, 4)
    const bad = await fetch(path, { headers: { range: 'bytes=' + f.bytes + '-' } })
    assert.equal(bad.status, 416)
    const hash = createHash('sha256')
    const full = await fetch(path)
    const reader = full.body!.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      hash.update(value)
    }
    assert.equal(hash.digest('hex'), f.sha256)
  }
  assert.equal((await fetch(url + '%2e%2e%2fpackage.json')).status, 404)
  console.log(
    'Verified download page layouts, HTTP range support, sizes and all ' +
      meta.files.length +
      ' SHA-256 hashes.',
  )
} finally {
  await browser.close()
  await host.close()
}
