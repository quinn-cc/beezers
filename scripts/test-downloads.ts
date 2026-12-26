import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { createHost } from '../src/server/host.js'
import { donationUrl } from '../src/shared/support.js'
import { launchBrowser } from './chromium.js'
// Include the account and community actions. They share space with downloads
// on narrow screens and when the desktop window is exactly square.
const host = await createHost({
  community: {
    database: ':memory:',
    delivery: {
      kind: 'smtp',
      async send() {
        throw Error('Mail disabled during layout checks')
      },
    },
  },
})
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
      userAgent:
        width === 320
          ? 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36'
          : width === 390
            ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'
            : undefined,
      isMobile: width < 500,
      hasTouch: width < 500,
    })
    const warnings: string[] = []
    page.on('pageerror', (error) => warnings.push(error.message))
    page.on('console', (line) => {
      if (line.type() === 'error') warnings.push(line.text())
    })
    if (width === 1440) {
      await page.addInitScript(() =>
        localStorage.setItem(
          'beezers.profile.v3',
          JSON.stringify({ name: 'WWWWWWWWWWWWWWWW', quality: 'low', muted: true }),
        ),
      )
      await page.goto(start)
      const link = page.getByRole('link', {
        name: /^Download for desktop Get smoother play and richer graphics\./,
      })
      await link.waitFor()
      const benefit = link.locator('#desktop-benefits')
      assert.ok(await benefit.isVisible())
      assert.match(await benefit.innerText(), /smoother play and richer graphics/)
      assert.ok(
        await link.evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect()
          return (
            x >= 0 &&
            y >= 0 &&
            x + width <= innerWidth &&
            y + height <= innerHeight &&
            el.contains(document.elementFromPoint(x + width / 2, y + height / 2))
          )
        }),
      )
      await page.getByRole('button', { name: 'Pilot profile', exact: true }).waitFor()
      await page.getByRole('link', { name: 'Community' }).waitFor()
      assert.equal(
        await page.getByRole('link', { name: 'Donate', exact: true }).getAttribute('href'),
        donationUrl,
      )
      await page.evaluate(() => document.fonts.ready)
      for (const [w, h] of [
        [320, 568],
        [390, 320],
        [460, 320],
        [480, 479],
        [520, 519],
        [780, 780],
        [1051, 1024],
        [width, height],
      ]) {
        await page.setViewportSize({ width: w, height: h })
        assert.ok(await link.isVisible(), w + ' × ' + h + ' should keep the full accessible name')
        const collisions = await page.evaluate(() => {
          const nodes = document.querySelectorAll(
            '.home .tools button,.home .network-tools a,.home .corner-right button,.home .menu h1,.home .match-select,.home .carousel',
          )
          const conflicts: string[] = []
          const rects = Array.from(nodes, (node) => ({
            label: node.getAttribute('aria-label') || node.className,
            box: node.getBoundingClientRect(),
          }))
          for (const [i, a] of rects.entries()) {
            const r = a.box
            if (!r.width || !r.height) continue
            if (r.x < 0 || r.y < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1)
              conflicts.push(a.label + ' outside window')
            for (const b of rects.slice(i + 1)) {
              const s = b.box
              if (
                Math.min(r.right, s.right) > Math.max(r.left, s.left) + 0.5 &&
                Math.min(r.bottom, s.bottom) > Math.max(r.top, s.top) + 0.5
              )
                conflicts.push(a.label + ' overlaps ' + b.label)
            }
          }
          return conflicts
        })
        assert.deepEqual(collisions, [], w + ' × ' + h + '  ' + collisions.join(', '))
      }
      await link.press('Enter')
    } else await page.goto(start + '/download')
    await page.locator('article').first().waitFor()
    await page.evaluate(() => document.fonts.ready)
    assert.equal(page.url(), url)
    assert.match(await page.locator('#stable-copy').innerText(), /smoother play and richer graphics/)
    const target = new URL(meta.play, url).href
    const links = await page
      .locator('a[data-game]')
      .evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).href))
    assert.equal(links.length, 3)
    assert(links.every((link) => link === target))
    if (meta.play === '../') assert.equal(target, start + '/')
    assert.equal(
      await page
        .locator('.play')
        .innerText()
        .then((text) => text.trim()),
      meta.practice ? 'Play with bots' : 'Play in browser',
    )
    if (width < 500) {
      const primary = page.locator('#suggestion a')
      assert.equal(await primary.getAttribute('href'), target)
      assert.equal(await primary.getAttribute('download'), null)
    }
    assert.equal(await page.locator('article a').count(), meta.files.length)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(warnings, [])
    await page.screenshot({ path: 'artifacts/checks/download-' + width + '.png', fullPage: true })
    const specs = page.getByRole('region', { name: 'System requirements' })
    const jump = page.getByRole('link', { name: 'System requirements' })
    const checkRequirements = async () => {
      const heading = specs.getByRole('heading', { name: 'System requirements' })
      await jump.click()
      assert.equal(new URL(page.url()).hash, '#requirements')
      assert.ok(await heading.evaluate((h) => h.getBoundingClientRect().bottom <= innerHeight))
      const text = await specs.innerText()
      for (const term of [
        'Windows 10 or 11',
        'x86-64',
        'macOS 14',
        'Apple silicon',
        'Metal',
        'Ubuntu 24.04',
        'Vulkan 1.1',
        'WebKitGTK 4.1',
        'Node.js 22.13',
        'WebGL 2',
        'GB recommended',
      ])
        assert.ok(text.includes(term), term)
      await specs.getByRole('link', { name: 'Back to downloads' }).click()
      assert.equal(new URL(page.url()).hash, '#builds')
      assert.equal(await page.locator('#files article').count(), meta.files.length)
    }
    await checkRequirements()
    const stable = page.getByRole('button', { name: 'Stable', exact: true })
    const nightly = page.getByRole('button', { name: 'Nightly', exact: true })
    const nightlyMeta = {
      version: '2.5.0',
      channel: 'nightly',
      protocol: 15,
      revision: 'a'.repeat(40),
      nightly: 153,
      attempt: 2,
      created: '2026-12-16T07:30:01Z',
      files: meta.files.map((f: { name: string }) => ({
        ...f,
        name: f.name.replace('Beezers-', 'Beezers-Nightly-153.2-'),
      })),
    }
    const source = url + 'nightly/manifest.json'
    await page.route(source, (r) => r.fulfill({ json: nightlyMeta }))
    assert.equal(
      await page.getByRole('link', { name: 'Donate', exact: true }).getAttribute('href'),
      donationUrl,
    )
    assert.equal(await stable.getAttribute('aria-pressed'), 'true')
    await nightly.click()
    await page.getByText('Nightly #153.2 · 2.5.0').waitFor()
    assert.equal(page.url(), url + '?channel=nightly')
    assert.equal(await nightly.getAttribute('aria-pressed'), 'true')
    assert.equal(await page.locator('#checksums').getAttribute('href'), './nightly/153.2/SHA256SUMS')
    const nightlyFiles = page.locator('article a')
    assert.equal(await nightlyFiles.count(), nightlyMeta.files.length)
    for (const [i, file] of nightlyMeta.files.entries()) {
      assert.equal(await nightlyFiles.nth(i).getAttribute('href'), './nightly/153.2/' + file.name)
      assert.equal(await nightlyFiles.nth(i).getAttribute('download'), file.name)
    }
    assert.match(await page.locator('#build-info').innerText(), /07:30 UTC.*aaaaaaaa.*Protocol 15/)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(warnings, [])
    await page.screenshot({ path: 'artifacts/checks/nightly-' + width + '.png', fullPage: true })
    await checkRequirements()
    await page.goBack()
    await page.goBack()
    assert.equal(page.url(), url + '?channel=nightly')
    assert.equal(await page.locator('#checksums').getAttribute('href'), './nightly/153.2/SHA256SUMS')
    await page.goBack()
    await page.getByText('Version ' + meta.version, { exact: true }).waitFor()
    assert.equal(await page.locator('#checksums').getAttribute('href'), './SHA256SUMS')
    assert.equal(await page.locator('article a').first().getAttribute('download'), meta.files[0].name)
    await page.goto(url + '?channel=nightly')
    await page.getByText('Nightly #153.2 · 2.5.0').waitFor()
    await page.route(source, (r) => r.fulfill({ json: { ...nightlyMeta, nightly: '../' } }))
    await nightly.click()
    await page.getByText(/Nightly is currently unavailable/).waitFor()
    assert.equal(await page.locator('a[download]:visible').count(), 0)
    assert.equal(
      await page.getByRole('link', { name: 'Check Nightly on Beezers.io' }).getAttribute('href'),
      'https://beezers.io/downloads/?channel=nightly',
    )
    await stable.click()
    await page.locator('article a').first().waitFor()
    assert.deepEqual(warnings, [])
    await page.close()
  }
  // Simulate OS hints from different browsers using the same manifest.
  // iPadOS often identifies itself as a touch-enabled Mac.
  for (const [platform, mobile, touch, kind] of [
    ['Windows', false, 0, 'windows'],
    ['macOS', false, 0, 'mac'],
    ['Linux', false, 0, 'linux'],
    ['MacIntel', false, 5, null],
    ['Android', true, 5, null],
    ['Linux aarch64', false, 0, null],
  ] as const) {
    const p = await browser.newPage()
    await p.addInitScript(
      ({ platform, mobile, touch }) => {
        Object.defineProperty(navigator, 'userAgentData', { value: { platform, mobile } })
        Object.defineProperty(navigator, 'maxTouchPoints', { value: touch })
      },
      { platform, mobile, touch },
    )
    await p.goto(url)
    const primary = p.locator('#suggestion a')
    const file = meta.files.find((f: { kind: string }) => f.kind === kind)
    assert.equal(await primary.getAttribute('download'), file?.name ?? null, platform)
    if (file)
      assert.ok(await p.getByRole('link', { name: 'Download for ' + file.os, exact: true }).isVisible())
    else
      assert.equal(
        await primary.evaluate((el) => (el as HTMLAnchorElement).href),
        new URL(meta.play, url).href,
      )
    await p.close()
  }
  for (const f of meta.files) {
    const path = url + f.name
    const head = await fetch(path, { method: 'HEAD' })
    assert.equal(Number(head.headers.get('content-length')), f.bytes)
    assert.equal(head.headers.get('content-disposition'), 'attachment; filename="' + f.name + '"')
    const segment = await fetch(path, { headers: { range: 'bytes=0-3' } })
    assert.equal(segment.status, 206)
    assert.equal((await segment.arrayBuffer()).byteLength, 4)
    assert.equal(segment.headers.get('content-range'), 'bytes 0-3/' + f.bytes)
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
