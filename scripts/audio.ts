import { spawnDriver } from './spawn.js'
import { addTeams, chooseTeam, localMultiplayer } from './host-teams.js'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { build } from 'vite'
import { createHost } from '../src/server/host.js'
import { initialMotion, relocate } from '../src/shared/motion.js'
import { world, DEG } from '../src/shared/geometry.js'
import { cueIds, samples, type Cue } from '../src/shared/samples.js'
import { launchBrowser } from './chromium.js'

declare global {
  interface Window {
    acousticDelays: number[]
    wallFilter: BiquadFilterNode
    wallWet: AudioParam
    audioContext: AudioContext
    audioPeak: number
    audioAttempts: number
    playedSamples: {
      index: number
      speed: number
      seconds: number
      loop: boolean
      begin: number
      end: number
      ended: boolean
    }[]
    activeBeds: number
  }
}
const root = 'artifacts/.audio/web'
await mkdir('artifacts/checks', { recursive: true })
await build({ logLevel: 'warn', build: { outDir: root } })
const browser = await launchBrowser()
async function verify(disabled: boolean) {
  const host = await createHost({ root, soundDir: disabled ? 'off' : undefined })
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors: string[] = []
  page.setDefaultTimeout(process.env.GPU === '1' ? 12000 : 35000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 350))
  })
  try {
    const url = 'http://127.0.0.1:' + (await host.listen(0))
    const installed: Cue[] = await fetch(url + '/api/sounds', { headers: { 'X-Beezers': 'audio' } }).then(
      (r) => r.json(),
    )
    if (disabled) assert.deepEqual(installed, [])
    if (!disabled && process.env.REQUIRE_ALL === '1') assert.deepEqual(installed, cueIds)
    const keys = [...cueIds]
    // Retain only a numeric identity and metadata for each recording. No
    // audio samples are extracted or exported by this test.
    await page.addInitScript(() => {
      window.playedSamples = []
      window.activeBeds = 0
      window.audioAttempts = 0
      window.audioPeak = 0
      const send = window.fetch
      window.fetch = (...a) =>
        a[0] === '/api/sounds' && ++window.audioAttempts === 1
          ? Promise.reject(new TypeError('Simulated connection reset'))
          : send(...a)
      window.acousticDelays = []
      const connect = AudioNode.prototype.connect
      AudioNode.prototype.connect = function (
        this: AudioNode,
        target: AudioNode | AudioParam,
        ...args: number[]
      ) {
        if (this instanceof DelayNode) window.acousticDelays.push(this.delayTime.value)
        if (this instanceof BiquadFilterNode && this.type === 'lowpass' && this.frequency.value === 860)
          window.wallFilter = this
        if (target instanceof BiquadFilterNode && target.frequency.value === 860 && this instanceof GainNode)
          window.wallWet = this.gain
        if (target === this.context.destination) {
          window.audioContext = this.context as AudioContext
          const tap = this.context.createAnalyser()
          tap.fftSize = 1024
          Reflect.apply(connect, this, [tap])
          const data = new Float32Array(tap.fftSize)
          setInterval(() => {
            tap.getFloatTimeDomainData(data)
            for (const value of data) window.audioPeak = Math.max(window.audioPeak, Math.abs(value))
          }, 15)
        }
        return Reflect.apply(connect, this, [target, ...args])
      } as typeof connect
      const buffers = new WeakMap<AudioBuffer, number>()
      let next = 0
      const start = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start = function (...args: Parameters<typeof start>) {
        const b = this.buffer
        if (b) {
          if (!buffers.has(b)) buffers.set(b, ++next)
          const event = {
            index: buffers.get(b)!,
            speed: this.playbackRate.value,
            seconds: b.duration,
            loop: this.loop,
            begin: this.loopStart,
            end: this.loopEnd,
            ended: false,
          }
          if (event.loop) window.activeBeds++
          window.playedSamples.push(event)
          this.addEventListener(
            'ended',
            () => {
              event.ended = true
              if (event.loop) window.activeBeds--
            },
            { once: true },
          )
        }
        return start.apply(this, args)
      }
    })
    await page.goto(url, { waitUntil: 'networkidle' })
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await click('Settings')
    await page.waitForFunction(() => window.playedSamples.length > 0)
    await click('Audio')
    {
      await page.getByText(new RegExp('^' + keys.length + ' installed WAVs')).waitFor()
      assert.equal(await page.evaluate(() => window.audioAttempts), 2)
      await click('Rescan')
      await page.getByText('Sound library refreshed.').waitFor()
      assert.equal(await page.evaluate(() => window.audioAttempts), 3)
      await page.screenshot({ path: 'artifacts/checks/local-sounds.png' })
      const buttons = await page.evaluate(() => window.playedSamples.splice(0))
      assert.equal(buttons.length, 3, 'one pickup each for Settings, Audio and Rescan')
      assert.equal(buttons[0].index, buttons[1].index)
      // Rescan replaces the bank with newly decoded buffers.
      assert.equal(buttons[0].seconds, buttons[2].seconds)
      for (const cue of keys) {
        await page.getByLabel('Sound event').selectOption(cue)
        await page.getByText(samples[cue] + '.wav · Installed', { exact: true }).waitFor()
        await click('Listen')
      }
    }
    await page.waitForFunction(() => window.audioPeak > 0.001)
    const initial = await page.evaluate(() => window.playedSamples.splice(0))
    assert.equal(initial.length, keys.length)
    assert.equal(new Set(initial.map((b) => b.index)).size, keys.length)
    assert.ok(initial.every((b) => b.speed === 1 && b.seconds > 0 && b.seconds <= 6))
    const menu = async (...expected: ('pickup' | 'drop')[]) => {
      const events = await page.evaluate(() => window.playedSamples.splice(0))
      assert.deepEqual(
        events.map((e) => e.index),
        expected.map((cue) => initial[keys.indexOf(cue)].index),
      )
    }
    await click('Done')
    await menu('drop')
    const settings = page.getByRole('button', { name: 'Settings', exact: true })
    await settings.press('Enter')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape') // Nothing left to dismiss.
    await menu('pickup', 'drop')
    await settings.press('Space')
    await page.getByRole('button', { name: 'Close', exact: true }).locator('svg').click()
    await menu('pickup', 'drop')
    await click('Settings')
    await page.mouse.click(5, 5)
    await menu('pickup', 'drop')
    await click('Mute')
    await click('Garage')
    await click('Done')
    await menu()
    await click('Unmute')
    await menu('pickup')
    await click('Settings')
    await click('Audio')
    await page.getByRole('slider', { name: 'Volume' }).press('Home')
    await click('Done')
    await menu('pickup', 'pickup') // Zero volume suppresses Done.
    await click('Unmute')
    await click('Flag Guide')
    await page.getByRole('searchbox', { name: 'Search flags' }).pressSequentially('wings')
    await menu('pickup', 'pickup')
    await page.keyboard.press('Escape')
    await menu('drop')
    await localMultiplayer(page)
    await click('Back')
    await menu('pickup', 'drop')
    console.log('Single menu pickups and dismissals, keyboard, nested icons, backdrop and mute verified.')
    await click('Multiplayer')
    await click('Private server')
    await addTeams(page, 4)
    await page.getByLabel('Fill with bots to').selectOption('0')
    await click('Off')
    // Keep the audio test driver alive through the reflected beam cases.
    // Bounces have their own integration coverage in the combat suite.
    const rebounds = page.getByRole('switch', { name: 'Ricochets' })
    if ((await rebounds.getAttribute('aria-checked')) === 'true') await rebounds.click()
    await click('Create private room')
    await chooseTeam(page)
    await page.getByRole('button', { name: 'Match menu' }).waitFor()
    await spawnDriver(page)
    await page.locator('.countdown').waitFor({ state: 'hidden' })
    await page.waitForTimeout(165)
    await page.evaluate(async () => {
      window.playedSamples = []
      await window.audioContext.suspend()
      // Force a real first-frame race. Playback may be submitted while the
      // device is still suspended. It must occur exactly once after waking.
      const context = window.audioContext
      const resume = context.resume.bind(context)
      context.resume = async () => {
        await new Promise((resolve) => setTimeout(resolve, 80))
        context.resume = resume
        return resume()
      }
      window.audioPeak = 0
    })
    await page.keyboard.press('e')
    await page.waitForTimeout(210)
    await page.keyboard.press('Space')
    const expected = (['fire', 'jump', 'land'] as const).filter((k) => keys.includes(k))
    const ids = expected.map((k) => initial[keys.indexOf(k)].index)
    if (ids.length)
      await page
        .waitForFunction((ids) => ids.every((id) => window.playedSamples.some((v) => v.index === id)), ids)
        .catch(async (error) => {
          const { played, state } = await page.evaluate(() => ({
            played: window.playedSamples.map((v) => v.index),
            state: window.audioContext.state,
          }))
          const driver = [...host.rooms.rooms.values()][0]?.match.humans[0]
          console.error(
            'Missing cues',
            expected.filter((_, i) => !played.includes(ids[i])),
            {
              state,
              disabled,
              played,
              hp: driver?.hp,
              y: driver?.y,
              flag: driver?.flag,
            },
          )
          throw error
        })
    await page.waitForTimeout(ids.length ? 180 : 4650)
    await page.waitForFunction(() => window.audioContext.state === 'running')
    const fire = initial[keys.indexOf('fire')]?.index
    if (fire !== undefined)
      assert.equal(
        await page.evaluate((id) => window.playedSamples.filter((v) => v.index === id).length, fire),
        1,
        'The launch and its acknowledgement must play one cue after audio resumes',
      )
    if (expected.length) assert.ok((await page.evaluate(() => window.audioPeak)) > 0.001)
    else assert.equal(await page.evaluate(() => window.audioPeak), 0)
    await page
      .locator('.field-fps')
      .filter({ hasText: /^\d+ FPS$/ })
      .waitFor()
    const heard: Cue[] = [...expected]
    if (keys.length === cueIds.length) {
      const game = Array.from(host.rooms.rooms.values())[0].match
      const pilot = game.humans[0]
      const expectSound = async (cue: Cue, action: () => void | Promise<void>) => {
        await page.evaluate(() => (window.playedSamples = []))
        const id = initial[keys.indexOf(cue)].index
        await action()
        await page.waitForFunction((id) => window.playedSamples.some((s) => s.index === id), id)
        await page.waitForTimeout(120)
        const played = await page.evaluate(() => window.playedSamples)
        assert.equal(
          played.filter((v) => v.index === id && !v.loop).length,
          1,
          cue + ' must play once per action',
        )
        for (const p of played)
          assert.ok(
            initial.some(
              (v) =>
                v.index === p.index &&
                (p.speed === 1 || (p.loop && cue === 'phantom' && Math.abs(p.speed - 0.782) < 0.001)),
            ),
          )
        if (['missile', 'wave', 'laser', 'thief'].includes(cue)) {
          assert.ok(
            !played.some((s) => s.index === initial[keys.indexOf('fire')].index),
            'No extra regular shot for ' + cue,
          )
        }
        if (!heard.includes(cue)) heard.push(cue)
      }
      // Test on a private, temporary host. Assign flags there, then use
      // real key events and wait for the matching audio buffer in the page.
      const give = async (flag: string) => {
        assert.ok(pilot.hp > 0)
        if (pilot.flag) game.flags.clear(pilot)
        await expectSound('pickup', () => game.flags.equip(pilot, game.catalog.flags[flag]))
      }
      await give('wings')
      await expectSound('flap', () => page.keyboard.press('Space'))
      await expectSound('drop', () => page.keyboard.press('q'))
      await expectSound('identify', () => page.keyboard.press('r'))
      for (const [flag, cue] of [
        ['guided-missile', 'missile'],
        ['super-bullet', 'fire'],
        ['shock-wave', 'wave'],
        ['thief', 'thief'],
        ['laser', 'laser'],
      ] as const) {
        await give(flag)
        const until = performance.now() + 10000
        while (pilot.cooldown > 0 && performance.now() < until) await page.waitForTimeout(25)
        assert.equal(pilot.cooldown, 0)
        await expectSound(cue, () => page.keyboard.press('f'))
      }
      const gate = game.map.gates[0][0]
      const approach = () => relocate(pilot, initialMotion({ ...world(0, 2, gate), y: 0 }, gate.yaw * DEG))
      await give('phantom-zone')
      approach()
      await expectSound('phantom', async () => {
        await page.keyboard.down('i')
        await page.waitForTimeout(255)
        await page.keyboard.up('i')
      })
      assert.ok(pilot.zoned)
      await page.waitForFunction(() => window.activeBeds === 1)
      assert.equal((await page.evaluate(() => window.playedSamples)).filter((v) => v.loop).length, 1)
      assert.ok(
        !(await page.evaluate(() => window.playedSamples)).some(
          (p) => p.index === initial[keys.indexOf('warp')].index,
        ),
        'No extra teleport sound on a phase change',
      )
      game.flags.clear(pilot)
      await page.waitForFunction(() => window.activeBeds === 0)
      approach()
      await expectSound('warp', async () => {
        await page.keyboard.down('i')
        await page.waitForTimeout(255)
        await page.keyboard.up('i')
      })
      approach()
      await expectSound('burrow', () => game.flags.equip(pilot, game.catalog.flags.burrow))
      assert.ok(pilot.buried > 0)

      const house = game.map.blocks.find((b) => !b.floor && b.kind !== 'ramp' && b.height > 3)!
      await give('overthruster')
      await page.evaluate(() => {
        window.playedSamples = []
      })
      const inside = { x: house.at[0], y: 0, z: house.at[1] }
      relocate(pilot, initialMotion(inside, 0))
      await page.waitForTimeout(260)
      await page.keyboard.press('q')
      await page.waitForTimeout(130)
      assert.equal(pilot.flag, 'overthruster')
      const sampleId = (cue: Cue) => initial[keys.indexOf(cue)].index
      await page.waitForFunction(() => window.activeBeds === 1)
      // Observe a complete wrap of the pitched loop. Check that neither
      // another attack nor a restart is heard as the server sends updates.
      await page.waitForTimeout(2090)
      const entry = await page.evaluate(() => window.playedSamples)
      const loops = entry.filter((v) => v.loop)
      const cuts = entry.filter((v) => v.index === sampleId('ricochet'))
      assert.equal(loops.length, 1)
      assert.equal(loops[0].index, sampleId('phantom'))
      assert.equal(loops[0].ended, false)
      assert.ok(Math.abs(loops[0].speed - 0.47) < 0.001)
      assert.ok(loops[0].begin > 1 && loops[0].end < loops[0].seconds && loops[0].end - loops[0].begin > 0.9)
      assert.equal(cuts.length, 1)
      assert.ok(Math.abs(cuts[0].speed - 1.56) < 0.01 && cuts[0].ended)
      assert.ok(!entry.some((v) => v.index === sampleId('warp')))
      const street = game.map.bases
        .map(([x, z]) => ({ x, z, y: 0 }))
        .sort(
          (a, b) => Math.hypot(a.x - pilot.x, a.z - pilot.z) - Math.hypot(b.x - pilot.x, b.z - pilot.z),
        )[0]
      await expectSound('blast', () => {
        game.emit('blast', street, 'outside', { team: pilot.team })
      })
      const delays = await page.evaluate(() => window.acousticDelays)
      assert.ok(
        delays.some((x) => x > 0.015) && delays.length % 2 === 0,
        'spatial paths were routed to both ears',
      )
      assert.ok(
        delays.some((x, i) => i % 2 === 1 && Math.abs(delays[i - 1] - x) > 0.00001),
        'left and right arrivals differ',
      )
      console.log(
        'Spatial audio',
        delays.length / 2,
        'paths, latest arrival',
        Math.round(1000 * Math.max(...delays)),
        'ms',
      )
      const response = await page.evaluate(() => {
        const hz = new Float32Array([125, 860, 4000, 8000]),
          gain = new Float32Array(4)
        window.wallFilter.getFrequencyResponse(hz, gain, new Float32Array(4))
        return { wet: window.wallWet.value, db: Array.from(gain, (x) => +(20 * Math.log10(x)).toFixed(2)) }
      })
      assert.equal(response.wet, 1)
      assert.ok(
        Math.abs(response.db[0]) < 0.1 &&
          Math.abs(response.db[1] + 3) < 0.1 &&
          response.db[2] < -25 &&
          response.db[3] < -37,
      )
      await page.evaluate(() => {
        Object.defineProperty(window, 'outsideWet', { value: window.wallWet })
      })
      await page.evaluate(() => {
        window.playedSamples = []
      })
      approach()
      await page.waitForFunction(
        () => Reflect.get(window, 'outsideWet').value < 0.01 && window.activeBeds === 0,
      )
      const released = await page.evaluate(() => window.playedSamples)
      const lift = released.filter((v) => v.index === sampleId('ricochet'))
      const warp = released.filter((v) => v.index === sampleId('warp'))
      assert.equal(lift.length, 1)
      assert.equal(warp.length, 1)
      assert.ok(Math.abs(lift[0].speed - 0.723) < 0.01 && Math.abs(warp[0].speed - 0.91) < 0.01)
      assert.ok(!released.some((v) => v.loop))
      console.log('One cut, sustained filtered loop and two release layers verified across a wall.')
      await expectSound('drop', () => page.keyboard.press('q'))
      assert.equal(pilot.flag, '')
      await give('quick-turn')
      await expectSound('blast', () => game.combat.eliminate(pilot))
      assert.ok(!pilot.flag && game.frame.pickups.some((q) => q.flight))
      const automatic = await page.evaluate(() => window.playedSamples.splice(0))
      assert.ok(!automatic.some((p) => p.index === sampleId('drop')), 'unwanted secondary sound on defeat')
      await page.keyboard.press('u')
      await page.waitForFunction((id) => window.playedSamples.some((q) => q.index === id), sampleId('spawn'))
      await page.waitForTimeout(180)
      await give('quick-turn')
      await page.evaluate(() => window.playedSamples.splice(0))
      const foe = game.add(
        'tester',
        'Meter',
        game.rules.teams.find((v) => v !== pilot.team)!,
        'comet',
      )
      const absentTeam = game.rules.teams.find((v) => v !== pilot.team && v !== foe.team)!
      await page.evaluate(() => window.playedSamples.splice(0))
      // Exercise each of the old streak thresholds and two unrelated teams'
      // announcements. A local team cue at the end fences delivery.
      for (let n = 1; n <= 10; n++) {
        game.emit('blast', { x: 163, y: 0, z: -171 }, foe.id, {
          team: foe.team,
          other: pilot.id,
          defeat: 'fracture',
        })
        if (n === 3 || n === 5 || n === 7 || n === 10) await page.waitForTimeout(155)
      }
      game.emit('take', foe, foe.id, { team: absentTeam })
      game.emit('score', foe, foe.id, { team: foe.team, info: absentTeam })
      game.emit('take', foe, foe.id, { team: pilot.team })
      await page.waitForFunction((id) => window.playedSamples.some((v) => v.index === id), sampleId('alert'))
      const streak = await page.evaluate(() => window.playedSamples.splice(0))
      for (const cue of ['spree1', 'spree2', 'spree3', 'spree4', 'take', 'score', 'lost'] as const)
        assert.ok(!streak.some((v) => v.index === sampleId(cue)), 'unexpected ' + cue + ' announcement')
      await expectSound('lost', () => {
        game.emit('score', foe, foe.id, { team: foe.team, info: pilot.team })
      })
      await expectSound('score', () => {
        game.emit('score', pilot, pilot.id, { team: pilot.team, info: foe.team })
      })
      console.log('Ten knockouts without streak stingers. Verified team-specific grabs and captures.')
      relocate(pilot, initialMotion({ x: 0, z: 84, y: 0 }, 0), { protected: 0 })
      relocate(foe, initialMotion({ x: 0, z: 67, y: 0 }, Math.PI), { protected: 0 })
      game.flags.equip(foe, game.catalog.flags['shock-wave'])
      game.combat.fire(foe)
      await page.waitForFunction(
        (id) => window.playedSamples.some((q) => q.index === id && q.speed < 0.9),
        sampleId('wave'),
      )
      await page.waitForTimeout(160)
      const incineration = await page.evaluate(() => window.playedSamples.splice(0))
      assert.equal(pilot.hp, 0)
      assert.equal(
        incineration.filter((p) => p.index === sampleId('wave') && Math.abs(p.speed - 0.59) < 0.001).length,
        1,
      )
      assert.ok(
        !incineration.some((p) => ['drop', 'blast', 'hit'].some((cue) => p.index === sampleId(cue as Cue))),
        'unwanted blast or shimmer on incineration',
      )
      console.log(
        'Verified manual release, silent release on defeat and the shock recording at the burn rate without an explosion.',
      )
      console.log(
        'OO exterior filter response at 125, 860, 4000, 8000 Hz',
        response.db,
        'dB. Verified live transition on exit.',
      )
    }
    const inGame = await page.evaluate(() => window.playedSamples)

    for (const b of inGame) assert.ok(initial.some((clip) => clip.index === b.index && b.speed === 1))
    assert.deepEqual(errors, [])
    console.log(
      keys.length +
        '/' +
        cueIds.length +
        ' installed samples. ' +
        (disabled ? 'Shipped sounds only. ' : 'Installation overrides enabled. ') +
        'Verified previews at native speed and matching in-game buffers for ' +
        heard.join(', ') +
        '.',
    )
  } finally {
    await page.close()
    await host.close()
  }
}
try {
  await verify(false)
  await verify(true)
} finally {
  await browser.close()
}
