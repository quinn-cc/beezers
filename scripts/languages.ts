// Run against the production bundles so lazy translations and the language
// preference survive a real navigation. No public server or account is used.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { accountFixture } from '../tests/account-fixture.js'
import { launchBrowser } from './chromium.js'

const out = 'artifacts/checks/languages'
await mkdir(out, { recursive: true })
const { host, base: url } = await accountFixture()
const browser = await launchBrowser()
const page = await browser.newPage({ locale: 'es-MX', viewport: { width: 1280, height: 720 } })
page.setDefaultTimeout(14000)
const errors: string[] = [],
  fetched: string[] = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('request', (r) => {
  const file = new URL(r.url()).pathname.match(/\/assets\/(es|fr)-[\w-]+\.js$/)
  if (file) fetched.push(file[1])
})
const button = (name: string) => page.getByRole('button', { name, exact: true })
const capture = async (name: string) => {
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: out + '/' + name + '.png' })
}
const locale = async (language: string) =>
  page.locator('html[lang="' + language + '"]').waitFor({ state: 'attached' })
const select = async (choice: string, active = choice) => {
  await page.locator('select.language-picker').selectOption(choice)
  await locale(active)
  assert.equal(await page.locator('select.language-picker').inputValue(), choice)
}
const changeSystem = async (language: string) =>
  page.evaluate((language) => {
    Object.defineProperty(navigator, 'languages', { configurable: true, value: [language] })
    window.dispatchEvent(new Event('languagechange'))
  }, language)
try {
  await page.route('https://beezers.io/api/rooms', (route) =>
    route.fulfill({ json: [], headers: { 'Access-Control-Allow-Origin': '*' } }),
  )
  await page.route('https://beezers.io/api/issues', (route) =>
    route.fulfill({ status: 429, json: {}, headers: { 'Access-Control-Allow-Origin': '*' } }),
  )
  await page.goto(url)
  await locale('es')
  await button('Partida rápida').waitFor()
  assert.deepEqual(fetched, ['es'])
  await capture('home-es')
  await button('Perfil de piloto').click()
  await button('Iniciar sesión').click()
  await button('¿Olvidaste la contraseña?').click()
  await button('Enviar código').waitFor()
  await capture('account-es')
  await button('Cerrar').click()
  await button('Informar de un problema').click()
  await page.getByRole('textbox', { name: '¿Qué ha ocurrido?' }).fill('Prueba local de límites')
  await page.getByRole('dialog').getByRole('button', { name: 'Informar de un problema' }).click()
  await page.getByRole('alert').filter({ hasText: 'Espera diez minutos' }).waitFor()
  await button('Reintentar envío').waitFor()
  await button('Cerrar').click()
  await button('Multijugador').click()
  await button('Servidor privado').click()
  const local = button('Solo este ordenador')
  if (await local.isVisible()) await local.click()
  for (let i = 0; i < 2; i++) {
    await button('Crear equipo').click()
    await button('Añadir equipo').click()
  }
  await page.getByRole('switch', { name: 'Esperar en la sala' }).click()
  await capture('room-es')
  await button('Crear sala privada').click()
  const teams = page.getByRole('dialog', { name: 'Elige un equipo' })
  await teams.locator('button[data-team="kites"]').click()
  await button('Aparecer').click()
  await button('Aparecer').waitFor({ state: 'hidden' })
  await page.keyboard.press('F12')
  await button('Partida rápida').waitFor()
  await button('Ajustes').click()
  await page.getByLabel('Idioma', { exact: true }).waitFor()
  await capture('settings-es')
  await select('fr')
  await page.getByLabel('Langue', { exact: true }).waitFor()
  await capture('settings-fr')
  await page.setViewportSize({ width: 320, height: 568 })
  await capture('small-fr')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
  await page.setViewportSize({ width: 1280, height: 720 })
  await changeSystem('de-DE')
  await locale('fr')
  await page.reload()
  await locale('fr')
  await button('Partie rapide').waitFor()
  await capture('home-fr')
  await button('Guide des drapeaux').click()
  const query = page.getByLabel('Rechercher un drapeau')
  await query.fill('Missile guidé')
  await button('Essayer Missile guidé').waitFor()
  await query.fill('Dimension Door')
  await button('Essayer Porte dimensionnelle').waitFor()
  await capture('guide-fr')
  await button('Essayer Porte dimensionnelle').click()
  const use = page.locator('.flag-use')
  await use.filter({ hasText: 'Lancer le portail' }).waitFor()
  await page
    .locator('.console-lines')
    .getByText(/a pris le drapeau Porte dimensionnelle/)
    .waitFor()
  assert.equal(await use.locator('kbd').textContent(), 'D')
  await page.keyboard.press('d')
  await use.filter({ hasText: 'Rejoindre le portail' }).waitFor()
  await capture('portal-fr')
  await page.keyboard.press('d')
  await use.filter({ hasText: 'Lancer le portail' }).waitFor()
  // An idle stick should leave the key visible. Deliberate input switches to RB.
  const controller = (axis: number) =>
    page.evaluate((axis) => {
      const pad = { mapping: 'standard', buttons: [], axes: [axis, 0] }
      Object.defineProperty(navigator, 'getGamepads', {
        configurable: true,
        value: Array.prototype.slice.bind([pad]),
      })
    }, axis)
  await controller(0.03)
  await page.waitForTimeout(150)
  assert.equal(await use.locator('kbd').textContent(), 'D')
  await controller(0.25)
  await use.locator('kbd', { hasText: 'RB' }).waitFor()
  await page.evaluate(() => Reflect.deleteProperty(navigator, 'getGamepads'))
  await page.keyboard.press('r')
  await use.locator('kbd', { hasText: 'D' }).waitFor()
  await page.keyboard.press('Escape')
  await button('Paramètres').click()
  await select('auto', 'es')
  await button('Cerrar').click()
  await button('Reanudar').click()
  await use.filter({ hasText: 'Lanzar portal' }).waitFor()
  await changeSystem('ja-JP')
  await locale('en')
  await use.filter({ hasText: 'Fire portal' }).waitFor()
  await changeSystem('fr-CA')
  await locale('fr')
  await use.filter({ hasText: 'Lancer le portail' }).waitFor()
  await page.keyboard.press('F12')
  await button('Paramètres').click()
  await select('en')
  await button('Close').click()
  await page.reload()
  await button('Quick Play').waitFor()
  await locale('en')
  assert.equal(
    await page.evaluate(() => JSON.parse(localStorage.getItem('beezers.profile.v3')!).language),
    'en',
  )
  const englishRequests = fetched.length
  await page.reload()
  await button('Quick Play').waitFor()
  assert.equal(fetched.length, englishRequests)
  await button('Settings').click()
  await select('fr')
  await page.route('**/api/catalog', (route) => route.abort())
  await page.reload()
  await locale('fr')
  await page.getByText('Démarrage impossible', { exact: true }).waitFor()
  await button('Réessayer').waitFor()
  await page.unroute('**/api/catalog')
  await page.route('**/assets/fr-*.js', (route) => route.abort())
  await button('Réessayer').click()
  await button('Quick Play').waitFor()
  await locale('en')
  assert.deepEqual(errors, [])
  console.log(
    'Verified regional detection, accounts, reporting, a private room, lazy loading, overrides, guide search, live portal prompts and English fallback.',
  )
} catch (err) {
  console.error(
    await page
      .locator('body')
      .innerText()
      .then((t) => t.slice(0, 500)),
  )
  await capture('failure')
  throw err
} finally {
  await browser.close()
  await host.close()
}
