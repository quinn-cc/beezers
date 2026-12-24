import type { Page } from 'playwright'

// Private match fixtures must not contact the public service or rely on DNS.
export async function localMultiplayer(page: Page) {
  await page.route('https://beezers.io/api/rooms', (route) =>
    route.fulfill({ json: [], headers: { 'Access-Control-Allow-Origin': '*' } }),
  )
  await page.getByRole('button', { name: 'Multiplayer', exact: true }).click()
}

// Use the real host screen so match tests also exercise team creation.
export async function addTeams(page: Page, count = 2, wait = false) {
  const local = page.getByRole('button', { name: 'This computer only', exact: true })
  if (await local.isVisible()) await local.click()
  for (let i = 0; i < count; i++) {
    await page.getByRole('button', { name: 'Create team', exact: true }).click()
    await page.getByRole('button', { name: 'Add team', exact: true }).click()
  }
  if (!wait) await page.getByRole('switch', { name: 'Wait in lobby' }).click()
}
export async function chooseTeam(page: Page, team = 'kites') {
  const dialog = page.getByRole('dialog', { name: 'Choose a team' })
  const option = dialog.locator(`button[data-team="${team}"]`)
  await option.click()
  await dialog.waitFor({ state: 'hidden' })
}
