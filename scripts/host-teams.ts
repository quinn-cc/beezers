import type { Page } from 'playwright'

// Use the real host dialog so match tests also exercise team creation.
export async function addTeams(page: Page, count = 2, wait = false) {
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
