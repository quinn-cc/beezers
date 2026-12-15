// Capture an original release-page panorama from the actual garage renderer.
import { createHost } from '../src/server/host.js'
import { launchBrowser } from './chromium.js'
const host = await createHost()
const browser = await launchBrowser()
try {
  const port = await host.listen(0)
  const page = await browser.newPage({ viewport: { width: 2240, height: 1024 } })
  await page.addInitScript(() =>
    localStorage.setItem('skytreads.profile.v3', JSON.stringify({ reduced: true, quality: 'ultra' })),
  )
  await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Quick Play', exact: true }).waitFor()
  await page.addStyleTag({ content: '#ui{display:none!important}' })
  await page.waitForTimeout(1000)
  await page.screenshot({ path: 'public/downloads/highland.jpg', type: 'jpeg', quality: 93 })
} finally {
  await browser.close()
  await host.close()
}
