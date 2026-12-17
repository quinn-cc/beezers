import type { Page } from 'playwright'

// Exercise the public spawn prompt and wait for the host's acknowledgement.
export async function spawnDriver(page: Page) {
  const prompt = page.getByRole('button', { name: 'Spawn', exact: true })
  await prompt.click()
  await prompt.waitFor({ state: 'hidden' })
}
