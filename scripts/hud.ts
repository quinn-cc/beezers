import { spawnDriver } from './spawn.js'
import { addTeams, chooseTeam, localMultiplayer } from './host-teams.js'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { build } from 'vite'
import { createHost } from '../src/server/host.js'
import { paletteFor, teamFlagCode } from '../src/shared/types.js'
import { launchBrowser } from './chromium.js'
import { defaultBindings } from '../src/client/bindings.js'

const root = 'artifacts/.hud/web'
const out = 'artifacts/visuals/hud'
await mkdir(out, { recursive: true })
await build({ logLevel: 'warn', build: { outDir: root } })
const host = await createHost({ root })
const port = await host.listen(0)
const browser = await launchBrowser()
const errors: string[] = []
const cases = [
  { w: 1600, h: 900, n: 8 },
  { w: 1366, h: 768, n: 24 },
  { w: 1920, h: 1080, n: 24 },
  { w: 1024, h: 768, n: 12 },
  { w: 800, h: 600, n: 24 },
  { w: 680, h: 466, n: 8 },
  { w: 2560, h: 1080, n: 24 },
  { w: 1280, h: 720, n: 8, scale: 1.35 },
  { w: 390, h: 844, n: 8, touch: true },
  { w: 844, h: 390, n: 8, touch: true },
  { w: 320, h: 568, n: 8, touch: true },
]
try {
  const pages = [
    browser.newPage({ viewport: { width: 1600, height: 900 } }),
    browser.newPage({ viewport: { width: 1280, height: 720 } }),
    browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true }),
  ]
  for (const [i, promise] of pages.entries()) {
    const p = await promise
    const click = (name: string) => p.getByRole('button', { name, exact: true }).click()
    p.on('pageerror', (e) => errors.push(String(e)))
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 700))
    })
    await p.addInitScript(
      ({ i, bindings }) =>
        localStorage.setItem(
          'beezers.profile.v3',
          JSON.stringify({
            name: i === 0 ? 'Maverick' : 'Thunder Mountain',
            bindings,
            muted: true,
            touch: i === 2 ? 'always' : 'never',
            panelScale: i === 1 ? 1.35 : 1,
            hudScale: i === 1 ? 1.35 : 1,
          }),
        ),
      { i, bindings: i === 1 ? { ...defaultBindings(), use: ['Shift+F8', ''] } : defaultBindings() },
    )
    await p.goto('http://127.0.0.1:' + port, { waitUntil: 'networkidle' })
    await localMultiplayer(p)
    await click('Private server')
    await addTeams(p, 4)
    await p.getByLabel('Player limit', { exact: true }).selectOption('24')
    await p.getByLabel('Fill with bots to', { exact: true }).selectOption('8')
    await click('Create private room')
    await chooseTeam(p)
    await p.getByRole('button', { name: 'Match menu' }).waitFor()
    await spawnDriver(p)
    const game = Array.from(host.rooms.rooms.values()).at(-1)!.match
    const me = game.humans[0]
    for (const pilot of game.frame.pilots) pilot.protected = 500
    assert.equal(game.frame.stage, 'play')
    await p.locator('.countdown').waitFor({ state: 'hidden' })
    await p.evaluate(() => document.fonts.ready)
    await p.waitForTimeout(500)
    game.frame.shots = []
    game.frame.stage = 'play'
    game.frame.remaining = 273
    game.bots.think = () => ({
      drive: 0,
      turn: 0,
      fire: false,
      jump: false,
      pass: false,
      drop: false,
      dash: false,
    })
    me.protected = 0
    if (!i) {
      assert.equal(await p.locator('.flag-use').count(), 0)
      await p.screenshot({ path: out + '/unarmed.png' })
      me.reload = 5
      me.slots = [3.6, 0, 1.7]
      await p.waitForTimeout(260)
      await p.screenshot({ path: out + '/reload.png' })
      me.slots.fill(0)
      game.flags.equip(me, game.catalog.flags.shield)
      await p.locator('.flag-hits').waitFor()
      assert.equal(await p.locator('.flag-use').count(), 0)
    }
    game.flags.equip(me, game.catalog.flags[i ? 'overthruster' : 'guided-missile'])
    const hint = p.locator('.flag-use')
    await hint.filter({ hasText: i ? 'Drop through platform' : 'Lock target' }).waitFor()
    assert.equal(await hint.locator('kbd').textContent(), ['D', 'Shift + F8', '◇'][i])
    if (i === 2) await p.getByRole('button', { name: 'Drop through platform', exact: true }).waitFor()
    me.kills = 4
    me.losses = 1
    for (const { w, h, n } of cases.filter((c) => (c.touch ? 2 : c.scale ? 1 : 0) === i)) {
      game.rules.fill = n
      while (game.frame.pilots.length > n) game.remove(game.frame.pilots.at(-1)!.id)
      game.fill()
      for (const [idx, pilot] of game.frame.pilots.entries()) {
        if (!idx) continue
        pilot.protected = 500
        pilot.kills = (idx * 3) % 6
        pilot.losses = idx % 4
        if (idx === 1) {
          pilot.hp = 0
          pilot.respawn = 60
          pilot.kills = 7
        }
        pilot.versus[me.id] = idx % 3
        if (idx % 2 && idx !== 1) pilot.flag = Object.keys(game.catalog.flags)[idx]
      }
      await p.setViewportSize({ width: w, height: h })
      await p.mouse.move(w / 2, h / 2)
      await p.waitForTimeout(390)
      const name = w + 'x' + h
      const audit = await p.evaluate(() => {
        const box = {
          find(q: string) {
            return document.querySelector(q)?.getBoundingClientRect()
          },
        }.find
        const title = box('.field-name')!,
          flag = box('.flag-status')!,
          clock = box('.field-timer')!
        const roster = box('.field-roster'),
          teams = box('.field-teams')!,
          log = box('.field-log')!,
          toolbar = box('.hud-buttons')!
        const problems: string[] = []
        const rate = box('.field-fps')!
        const use = box('.flag-use')!
        for (const other of [teams, toolbar, flag, clock, rate]) {
          if (
            use.right > other.left &&
            use.left < other.right &&
            use.top < other.bottom &&
            use.bottom > other.top
          )
            problems.push('flag action overlaps ' + [other.x, other.y, other.width, other.height].join(','))
        }
        if (use.left < 0 || use.right > innerWidth) problems.push('flag action overflow')
        if (
          rate.left < 0 ||
          rate.right > clock.left ||
          rate.bottom > innerHeight * 0.24 ||
          rate.top < title.bottom - 3
        )
          problems.push('fps ' + [rate.left, rate.top, rate.bottom, title.bottom].join(','))
        if (
          title.right > clock.left ||
          flag.left < clock.right ||
          flag.top > innerHeight * 0.08 ||
          title.left > innerWidth * 0.04
        )
          problems.push('title')
        if (roster) {
          const score = box('.roster-line.heading > :first-child')!
          const team = box('.team-line.heading > :last-child')!
          if (
            Math.abs(score.left - innerWidth * 0.01) > 1.3 ||
            Math.abs(team.right - innerWidth * 0.98) > 1.3 ||
            Math.abs(teams.top - Math.max(roster.top, use.bottom)) > 8 ||
            roster.bottom > log.top ||
            roster.right > teams.left ||
            roster.top < rate.bottom ||
            roster.top < flag.bottom ||
            Math.abs(roster.top - Math.max(Math.floor(innerHeight / 36) * 3, rate.bottom + 4)) > 2
          )
            problems.push(
              'roster ' + [score.left, team.right, roster.top, rate.bottom, roster.bottom, log.top].join(','),
            )
        }
        if (teams.left < innerWidth * 0.55 || teams.bottom > log.top)
          problems.push('teams ' + teams.bottom + ' vs ' + log.top)
        if (teams.top < toolbar.bottom && toolbar.top < teams.bottom) problems.push('toolbar')
        if (log.right > innerWidth || log.bottom > innerHeight) problems.push('console')
        const lines = document.querySelector<HTMLElement>('.console-lines')!
        const style = getComputedStyle(lines)
        const rows = Math.floor(
          (lines.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) /
            parseFloat(style.lineHeight),
        )
        if (innerWidth >= 1280 && innerHeight >= 720 && rows < 7) problems.push('console rows ' + rows)
        if (roster && !document.querySelector('.roster-line.mine')) problems.push('self')
        if (roster) {
          const name = document.querySelector('.roster-line.out .callsign span')
          if (!name) problems.push('missing defeated callsign')
          else {
            const line = getComputedStyle(name, '::after')
            const width = name.getBoundingClientRect().width
            if (
              line.content === 'none' ||
              line.position !== 'absolute' ||
              getComputedStyle(name).textDecorationLine !== 'none' ||
              parseFloat(line.height) < 1 ||
              width < 1 ||
              Math.abs(parseFloat(line.width) - width) > 1
            )
              problems.push('defeated callsign strike')
          }
        }
        if (document.documentElement.scrollWidth !== innerWidth) problems.push('overflow')
        return { problems, rows, count: document.querySelectorAll('.roster-line:not(.heading)').length }
      })
      if (n === 24 && w >= 1280 && audit.count !== 24) errors.push(name + ' lost rows')
      if (audit.problems.length) errors.push(name + ' ' + audit.problems.join(', '))
      console.log(name, audit)
      await p.screenshot({ path: out + '/' + name + '.png' })
    }
    await p.keyboard.press('c')
    await p.getByRole('button', { name: 'Match menu' }).waitFor()
    await p.screenshot({ path: out + '/minimal' + i + '.png' })
    const home = game.frame.teamFlags.find((flag) => flag.team === me.team)!
    const enemy = game.frame.pilots.find((pilot) => pilot.hp && pilot.team !== me.team)!
    game.flags.clear(enemy)
    game.goals.assign(home, enemy)
    const alert = p.getByRole('alert').filter({ hasText: 'Flag alert!' })
    await alert.waitFor({ timeout: 5000 })
    assert.ok(
      await alert.evaluate((el) => {
        const a = el.getBoundingClientRect()
        const teams = document.querySelector('.field-teams')!.getBoundingClientRect()
        return a.right <= teams.left || a.bottom <= teams.top || a.top >= teams.bottom
      }),
      'flag alert overlaps the team scores',
    )
    await p.screenshot({ path: out + '/flag-alert' + i + '.png' })
    const peer = [...host.rooms.rooms.values()]
      .find((room) => room.match === game)!
      .clients.values()
      .next().value!
    peer.send({ op: 'chat', id: enemy.id, name: enemy.name, team: true, text: 'Cover the bridge!' })
    const message = p.locator('.hud-message')
    await message.filter({ hasText: 'Cover the bridge!' }).waitFor()
    assert.ok((await message.textContent())?.includes('[Team] ' + enemy.name + ':'))
    assert.ok(await alert.isVisible())
    await p.screenshot({ path: out + '/chat-alert' + i + '.png' })
    peer.notice(['Watch out! ' + enemy.name + ' is packing genocide!'], 'highlight')
    await message.filter({ hasText: 'is packing genocide!' }).waitFor()
    assert.equal(await message.count(), 1)
    await p.screenshot({ path: out + '/server-alert' + i + '.png' })
    if (!i) {
      await message.waitFor({ state: 'hidden', timeout: 5000 })
      await alert.waitFor({ state: 'hidden', timeout: 5000 })
      const green = game.frame.teamFlags.find((flag) => teamFlagCode(game.catalog, flag.team) === 'G*')!
      const second = game.frame.pilots.find((v) => v.bot && v.hp && v !== enemy && v.team !== green.team)!
      game.flags.clear(second)
      game.goals.assign(green, second)
      const colors = async (selector: string) => {
        for (const flag of [home, green]) {
          const label = teamFlagCode(game.catalog, flag.team)
          const element = p.locator(selector).filter({ hasText: label })
          await element.waitFor({ timeout: 3500 })
          const actual = await element.evaluate((el) => getComputedStyle(el).color)
          const hex = paletteFor(game.catalog, flag.team).hud
          const rgb = hex
            .slice(1)
            .match(/../g)!
            .map((channel) => parseInt(channel, 16))
          assert.equal(actual, 'rgb(' + rgb.join(', ') + ')', selector + ' ' + label)
        }
      }
      await colors('.field-roster .callsign em')
      await p.screenshot({ path: out + '/team-flag-colors.png' })
      await click('Scoreboard')
      await colors('.score-popup .held-col b')
      await p.screenshot({ path: out + '/team-flag-detail.png' })
      await p.keyboard.press('Escape')
    }
    await click('Match menu')
    await p.getByRole('button', { name: 'Leave match' }).waitFor()
    await p.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await host.close()
}
