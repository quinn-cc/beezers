import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blockSchema } from '../src/shared/content.js'
import { angleTo, dist, support } from '../src/shared/geometry.js'
import { basePosition } from '../src/shared/layout.js'
import { move } from '../src/shared/motion.js'
import { HZ, neutral } from '../src/shared/types.js'
import { observe, ability } from '../src/server/perception.js'
import { readDriver } from '../src/server/sensors.js'
import { Controller, memory } from '../src/server/controller.js'
import { Coordinator, Radio } from '../src/server/squad.js'
import { strategy } from '../src/server/strategy.js'
import { neuralRunner, runnerInput, runnerPolicy } from '../scripts/bot-lab/runner.js'
import runner from '../training/bots/runner.json' with { type: 'json' }
import { navigation, exposed } from '../src/server/navigation.js'
import { guidedLane } from '../src/server/perch.js'
import { escapeJump, landingRisk, Trial } from '../src/server/maneuvers.js'
import { catalog, equip, game, place } from './fixture.js'

test('one runner takes the enemy flag and all three supporting drivers keep their powers', () => {
  const { g, a, b } = game({ difficulty: 'ace', mode: 'capture' }, catalog.maps.windward)
  g.remove(a.id)
  place(b, 100, 0)
  const squad = ['Pip', 'Basil', 'Nimbus', 'Dizzy'].map((name) => g.addBot(name, name, a.team, 'exact'))
  const powers = ['', 'guided-missile', 'cloaking', 'shield']
  const flag = g.frame.teamFlags[1]
  for (const [i, p] of squad.entries()) {
    const x = [0, -11, 11, 0][i],
      z = [-165, -161, -161, -158][i]
    if (i) equip(g, p, powers[i])
    p.protected = 0
    place(p, x, z, angleTo({ x, z }, flag))
  }
  for (let i = 0; i < 9; i++) g.advance()
  const roles = squad.map((p) => g.bots.inspect(p.id)?.role)
  assert.equal(roles[0], 'runner')
  assert.equal(roles.filter((r) => r === 'runner').length, 1)
  assert.ok(roles.includes('sniper') && roles.includes('guard'))
  for (let i = 0; i < 30; i++) g.advance()
  assert.equal(squad[0].teamFlag, b.team)
  assert.deepEqual(
    squad.map((p) => p.flag),
    powers,
  )
  assert.ok(!g.frame.events.some((e) => e.kind === 'drop'))
})

test('runner assignments survive harmless updates but pass to a survivor on death', () => {
  const { g, a, b } = game({ difficulty: 'ace' })
  g.remove(a.id)
  place(b, 180, 120)
  const runner = g.addBot('run', 'Runner', a.team, 'exact')
  const support = g.addBot('sup', 'Support', a.team, 'exact')
  place(runner, 0, 0)
  place(support, 20, 25)
  equip(g, support, 'shield')
  for (let i = 0; i < 15; i++) g.advance()
  assert.equal(g.bots.inspect(runner.id)?.role, 'runner')
  assert.equal(g.bots.inspect(support.id)?.role, 'escort')
  g.combat.eliminate(runner)
  for (let i = 0; i < 16; i++) g.advance()
  assert.equal(g.bots.inspect(runner.id), undefined)
  assert.equal(g.bots.inspect(support.id)?.role, 'runner')
})

test('a flag theft dispatches one interceptor while a runner and escort keep going', () => {
  const { g, a, b } = game({ mode: 'capture', difficulty: 'pilot' })
  const runner = g.add('r', 'Runner', a.team, a.model, { selection: 'exact' })
  const escort = g.add('s', 'Support', a.team, a.model, { selection: 'exact' })
  place(a, 0, 44)
  place(b, 0, 28)
  place(runner, 0, -30)
  place(escort, 16, -20)
  equip(g, escort, 'shield')
  g.goals.assign(g.frame.teamFlags[0], b)
  g.goals.update()
  const team = new Coordinator(g)
  const squad = [a, runner, escort].map((pilot, i) => {
    const radio = new Radio(pilot.name, i)
    const me = readDriver(pilot, 0)
    const view = observe(g, pilot)
    team.send(radio, me, 0, view)
    return { radio, me, view }
  })
  const plans = squad.map(({ radio, me, view }) => {
    const { order, shared } = team.receive(radio, me, view)
    return strategy(me, view, radio, order, shared, g)
  })
  assert.deepEqual(
    plans.map((p) => p.role),
    ['intercept', 'runner', 'escort'],
  )
  assert.equal(plans[0].enemy?.teamFlag, a.team)
  assert.equal(plans[1].collect, b.team)
  assert.equal(plans[2].collect, undefined)
})

test('individual modes never turn similarly painted opponents into a team', () => {
  for (const mode of ['solo', 'crown'] as const) {
    const { g, a, b } = game({ mode })
    const team = new Coordinator(g)
    const self = readDriver(a, 0)
    const other = { ...readDriver(b, 0), team: self.team }
    const observer = new Radio('Observer', 1)
    const view = observe(g, a)
    const report = observe(g, b)
    report.contacts[0].beam = true
    team.send(new Radio('Scout', 0), other, 0, report)
    team.send(observer, self, 0, view)
    assert.equal(view.teammates, 0)
    assert.deepEqual(team.receive(observer, self, view), { order: undefined, shared: [] })
  }
})

test('a casualty warns the next runner only after the radio delay and the warning fades', () => {
  const { g, a } = game({ mode: 'capture', difficulty: 'ace' })
  const ally = g.add('r', 'Runner', a.team, a.model, { selection: 'exact' })
  place(ally, 0, -30)
  place(a, 0, 48)
  const team = new Coordinator(g)
  const self = readDriver(a, 0)
  const seat = new Radio(a.name, 1)
  const runner = new Radio(ally.name, 0)
  team.send(runner, readDriver(ally, 0), 0, observe(g, ally))
  const report = (tick: number) => {
    const view = { ...observe(g, a), tick, contacts: [] }
    team.send(seat, self, tick, view)
    const { order, shared } = team.receive(seat, self, view)
    return strategy(self, view, seat, order, shared, g)
  }
  assert.equal(report(0).role, 'escort')
  team.leave(runner, 16)
  place(ally, 0, -46)
  assert.equal(report(12).role, 'escort')
  const takeOver = report(16)
  assert.equal(takeOver.role, 'runner')
  assert.equal(takeOver.enemy, undefined)
  assert.equal(takeOver.risks?.[0]?.z, -30)
  assert.equal(report(5 * HZ).risks?.length, 0)
})

test('when a human takes the flag the bot screens the route home and retains Shield', () => {
  const { g, a, b } = game({ difficulty: 'ace' })
  const support = g.addBot('s', 'Scout', a.team, 'exact')
  place(support, 0, -39)
  place(a, 0, -54, Math.PI)
  place(b, 190, 0)
  equip(g, support, 'shield')
  g.goals.assign(g.frame.teamFlags[1], a)
  for (let i = 0; i < 18; i++) g.advance()
  const plan = g.bots.inspect(support.id)!
  assert.equal(plan.role, 'escort')
  assert.ok(plan.target!.z > a.z && Math.abs(plan.target!.x - a.x) > 3)
  assert.equal(support.flag, 'shield')
})

test('Identify can report visible pickup labels, never the type of a radar-only flag', () => {
  const { g, a } = game()
  g.frame.pickups.push(
    { id: 1, x: 1, y: 0, z: 2, cooldown: 0, flag: 'shield' },
    { id: 2, x: 0, y: 0, z: 25, cooldown: 0, flag: 'laser' },
  )
  assert.ok(observe(g, a).flags.every((f) => f.identified === undefined))
  equip(g, a, 'identify')
  const view = observe(g, a)
  assert.equal(view.flags.find((f) => f.x === 1)?.identified, 'shield')
  assert.ok(!view.flags.find((f) => f.z > 20)?.identified)
})

test('Cloaking redirects the bot to an identified Laser even while a closer opponent is available', () => {
  const { g, a, b } = game({ difficulty: 'ace', mode: 'skirmish' })
  const sniper = g.add('sniper', 'Sniper', b.team, b.model, { selection: 'exact' })
  place(sniper, 29, -60)
  sniper.protected = 0
  equip(g, sniper, 'laser')
  equip(g, a, 'cloaking')
  const controller = new Controller(g)
  const p = readDriver(a, 0)
  const mind = memory(p, a.name)
  const view = observe(g, a)
  const laser = view.contacts.find((c) => c.carrying)!
  assert.ok(laser.seen && !laser.identified)
  controller.decide(p, mind, 0, view, ability.ace)
  assert.equal(mind.enemy?.x, b.x)
  laser.identified = 'laser'
  const action = controller.decide(p, mind, 4, { ...view, tick: 4 }, ability.ace)
  assert.ok(action.turn > 0)
  assert.equal(mind.enemy?.x, laser.x)
  assert.ok(mind.intent?.counter)
  laser.identified = 'shield'
  controller.decide(p, mind, 8, { ...view, tick: 8 }, ability.ace)
  assert.ok(!mind.intent?.counter)
})

test('a shared Laser report is delayed, approximate, expires and never authorizes a blind shot', () => {
  const { g, a, b } = game({ difficulty: 'ace', mode: 'skirmish' })
  const scout = g.add('s', 'Scout', a.team, a.model, { selection: 'exact' })
  place(scout, 3, 15)
  equip(g, b, 'laser')
  equip(g, scout, 'identify')
  equip(g, a, 'cloaking')
  place(a, 20, 12, Math.PI)
  a.jam = 8
  const controller = new Controller(g)
  const p = readDriver(a, 0),
    sender = readDriver(scout, 0)
  const mind = memory(p, a.name),
    radio = memory(sender, scout.name).radio
  const reads = observe(g, scout)
  assert.ok(reads.contacts.some((c) => c.identified === 'laser'))
  controller.coordinator.send(radio, sender, 8, reads)
  const act = (tick: number) => {
    g.frame.tick = tick
    const view = observe(g, a)
    controller.coordinator.send(mind.radio, p, tick, view)
    const cmd = controller.decide(p, mind, tick + 8, view, ability.ace)
    assert.ok(!cmd.fire && !cmd.use)
    return mind.intent?.counter
  }
  assert.ok(!act(4))
  assert.ok(act(8))
  assert.equal(mind.enemy, undefined)
  assert.ok(!act(4 * HZ))
})

test('a hazardous direct lane gets a detour and the risk never contaminates a different driver', () => {
  const { g, a, b } = game()
  place(a, 0, 70)
  place(b, 0, -70)
  const risks = [{ x: 0, z: 0, radius: 30, weight: 4 }]
  const grid = navigation(g.map)
  assert.ok(exposed(a, b, risks))
  const route = grid.route(a, b, undefined, risks)
  assert.ok(route.some((p) => Math.abs(p.x) > 24))
  assert.deepEqual(grid.route(a, b), [])
})

test('Ace and Neural independently reach a real Windward roof and hit from the edge', () => {
  for (const difficulty of ['ace', 'neural'] as const) {
    const { g, a, b } = game({ mode: 'skirmish', difficulty }, catalog.maps.windward)
    g.remove(a.id)
    const sniper = g.addBot('s', 'Nimbus', a.team, 'exact')
    equip(g, sniper, 'guided-missile')
    sniper.protected = 0
    place(b, 0, 0, Math.PI)
    place(sniper, 50.33, 159, angleTo({ x: 50.33, z: 159 }, b), 16.8)
    assert.equal(guidedLane(readDriver(sniper, 0), { x: 0, z: 0, y: 1.57 }, g), false)
    place(sniper, 0, 159, Math.PI / 2)
    let high = false,
      shot = false
    for (let n = 0; n < 11 * HZ && b.hp; n++) {
      g.advance()
      high ||= sniper.grounded && sniper.y === 16.8
      if (g.frame.events.some((e) => e.kind === 'fire' && e.who === sniper.id)) {
        assert.ok(high && sniper.y === 16.8 && sniper.grounded)
        shot = true
      }
      g.drainEvents()
    }
    assert.ok(high && shot)
    assert.equal(sniper.kills, 1)
    assert.equal(sniper.flag, 'guided-missile')
  }
})

test('the final motion decision vetoes an unnecessary neural jump and avoids a crossing on the ground', () => {
  const { g, a, b } = game({ mode: 'skirmish', difficulty: 'neural' })
  a.name = 'Runner'
  g.combat.fire(b)
  Object.assign(g.frame.shots[0], { x: -45, z: 4, yaw: Math.PI / 2, speed: 100 })
  g.bots.setPolicy(a.id, { act: () => ({ jump: true, turn: 0, drive: 1, fire: false }) })
  let action = neutral()
  for (let tick = 0; tick <= 8; tick++) {
    g.frame.tick = tick
    action = g.bots.think(a)
  }
  assert.equal(action.jump, false)
  assert.ok(action.drive <= 0)
  assert.ok(g.bots.inspect(a.id)?.maneuver)
})

test('an unavoidable shot leads to a real platform landing and a ceiling rejects the same jump', () => {
  const block = blockSchema.parse({ at: [0, -46], size: [30, 32], height: 12 })
  const { g, a, b } = game({ mode: 'skirmish', difficulty: 'ace' }, { blocks: [block] })
  a.name = 'Runner'
  place(a, 0, 0)
  place(b, 0, -25, Math.PI)
  g.combat.fire(b)
  Object.assign(g.frame.shots[0], { x: 0, z: 40, yaw: 0, speed: 100 })
  let cmd = neutral()
  for (let n = 0; n <= 8; n++) {
    g.frame.tick = n
    cmd = g.bots.think(a)
  }
  assert.ok(cmd.jump)
  const target = g.bots.inspect(a.id)!.landing!
  assert.equal(target.y, 12)
  const roof = blockSchema.parse({ at: [0, -10], floor: 6, size: [30, 42], height: 3 })
  const covered = { ...g, map: { ...g.map, blocks: [block, roof] } }
  const me = readDriver(a, 0),
    view = observe(g, a)
  const trial = new Trial(me, covered, view, 8 / HZ)
  const choice = escapeJump(trial, me, b, view.contacts, covered, cmd.drive)
  assert.ok(!choice || choice.landing.y < 12)
  move(a, cmd, g)
  for (let n = 0; n < 5 * HZ && !a.grounded; n++) move(a, neutral(), g)
  assert.ok(a.grounded && dist(a, target) < 0.25 && a.y === 12)
  assert.ok(landingRisk(target, view.contacts, g) < landingRisk({ x: 0, z: 0, y: 0 }, view.contacts, g))
})

test('a late round through the predicted landing rules out an otherwise clear jump', () => {
  const { g, a, b } = game({ difficulty: 'ace', mode: 'skirmish' })
  place(a, 0, 0)
  place(b, 0, -98, Math.PI)
  const p = readDriver(a, 0)
  assert.ok(new Trial(p, g, observe(g, a), 0).jump(0, 0))
  g.combat.fire(b)
  Object.assign(g.frame.shots[0], { z: -90, speed: 20, life: 6, maxLife: 6 })
  const view = observe(g, a)
  assert.equal(view.incoming.length, 1)
  assert.equal(new Trial(p, g, view, 0).jump(0, 0), undefined)
})

test('Wings holds the forecast throttle all the way to safety on a real roof', () => {
  for (const difficulty of ['ace', 'neural'] as const) {
    const { g, a, b } = game({ difficulty, mode: 'skirmish', flags: 'none' }, catalog.maps.windward)
    g.remove(a.id)
    const driver = g.addBot('sniper', 'Nimbus', a.team, 'exact')
    place(driver, 14, 159, Math.PI / 2)
    place(b, -29, 159, Math.PI / 2)
    driver.protected = 0
    equip(g, driver, 'wings')
    g.combat.fire(b)
    let airborne = false
    let launches = 0
    for (let t = 0; t < 5 * HZ; t++) {
      g.advance()
      launches += g.frame.events.filter((e) => e.kind === 'launch' && e.who === driver.id).length
      if (airborne && driver.grounded) break
      if (!driver.grounded && !airborne) assert.equal(g.bots.inspect(driver.id)?.landing?.y, 16.8)
      airborne ||= !driver.grounded
      g.drainEvents()
    }
    assert.ok(driver.hp && driver.grounded)
    assert.equal(driver.y, 16.8)
    assert.equal(launches, 1)
  }
})

test('no jump setting prevents a sniper from trying an otherwise reachable roof', () => {
  const { g, a, b } = game({ difficulty: 'ace', jump: false, mode: 'skirmish' }, catalog.maps.windward)
  place(a, 0, 159, Math.PI / 2)
  place(b, 0, 0)
  equip(g, a, 'guided-missile')
  for (let tick = 0; tick < 60; tick++) {
    g.frame.tick = tick
    const input = g.bots.think(a)
    assert.equal(input.jump, false)
    assert.ok(!g.bots.inspect(a.id)?.landing)
  }
})

test('visible Laser fire triggers a counter without a private ID and cannot reveal a hidden shooter', () => {
  const { g, a, b } = game({ difficulty: 'ace', mode: 'skirmish' })
  equip(g, b, 'laser')
  equip(g, a, 'cloaking')
  g.combat.fire(b)
  g.drainEvents()
  const read = () => observe(g, a, undefined, undefined, g.combat.beamOrigins()).contacts[0]
  assert.ok(read().beam)
  assert.equal(read().identified, undefined)
  a.yaw = Math.PI
  assert.ok(!read().beam && !read().seen)
  a.yaw = 0
  for (let i = 0; i <= 8; i++) {
    g.frame.tick = i
    g.bots.think(a)
    if (i < 8) assert.equal(g.bots.inspect(a.id), undefined)
  }
  assert.equal(g.bots.inspect(a.id)?.reason, 'Counter Laser with Cloaking')
  g.frame.tick = HZ
  assert.ok(!read().beam)
})

test('bots reserve separate pickups and keep their reports inside their team', () => {
  const { g, a, b } = game({ mode: 'skirmish', difficulty: 'ace' })
  equip(g, b, 'laser')
  const ally = g.add('c', 'Cas', a.team, a.model, { selection: 'exact' })
  place(ally, 4, 12)
  g.frame.pickups.push(
    { id: 1, x: 1, y: 0, z: 4, cooldown: 0, flag: 'cloaking' },
    { id: 2, x: 4, y: 0, z: -2, cooldown: 0, flag: 'laser' },
  )
  const team = new Coordinator(g)
  const radios = [a, ally, b].map((p, i) => {
    const seat = new Radio(p.name, i)
    const self = readDriver(p, 0)
    const view = observe(g, p)
    if (p === a) view.contacts.find((c) => !c.friend)!.identified = 'laser'
    team.send(seat, self, 0, view)
    return { seat, self, view }
  })
  const [left, right, enemy] = radios.map(({ seat, self, view }) =>
    team.receive(seat, self, { ...view, teammates: 1 }),
  )
  assert.ok(left.order?.pickup && right.order?.pickup)
  assert.ok(dist(left.order.pickup, right.order.pickup) > 5)
  assert.ok(right.shared.some((c) => c.power === 'laser'))
  assert.ok(!enemy.shared.some((c) => c.power === 'laser'))
})

test('a missed pickup is released on this floor without blacklisting the deck above it', () => {
  const { g, a } = game({ mode: 'skirmish', difficulty: 'ace' })
  g.add('s', 'Support', a.team, a.model, { selection: 'exact' })
  const team = new Coordinator(g)
  const seat = new Radio(a.name, 0)
  const p = readDriver(a, 0)
  const mark = { x: p.x + 1, z: p.z }
  const look = (tick: number, y: number) => {
    const me = { ...p, y }
    const view = { ...observe(g, a), flags: [mark], tick }
    team.send(seat, me, tick, view)
    return team.receive(seat, me, view).order?.pickup
  }
  assert.ok(look(0, 0))
  assert.ok(!look(HZ, 0))
  assert.ok(look(2 * HZ, 12))
  assert.ok(look(10 * HZ, 0))
})

test('a guard on a raised base patrols supported positions away from the pedestal', () => {
  for (const map of Object.values(catalog.maps).filter((m) => m.basePlatforms?.[0]?.floor)) {
    const { g, a } = game({ mode: 'capture' }, map)
    const home = basePosition(map, 0)
    const patrol = (tick: number) =>
      strategy(
        readDriver(a, 0),
        { ...observe(g, a), contacts: [], tick },
        new Radio('Guard', 1),
        { role: 'guard' },
        [],
        g,
      ).target!
    const left = patrol(0),
      right = patrol(5 * HZ)
    assert.ok(dist(left, right) > 5, map.id)
    for (const q of [left, right]) {
      assert.ok(dist(home, q) > 3, map.id)
      assert.equal(support(map, { ...q, y: home.y }), home.y)
    }
  }
})

test('the squad gives the runner slot to a teammate when a nearby cloak can counter Laser', () => {
  const { g, a } = game({ mode: 'capture', difficulty: 'neural' })
  const ally = g.add('s', 'Support', a.team, a.model, { selection: 'exact' })
  equip(g, a, 'cloaking')
  place(a, 0, -47)
  place(ally, 0, 58)
  const team = new Coordinator(g)
  const members = [a, ally].map((pilot, i) => {
    const radio = new Radio(pilot.name, i)
    const me = readDriver(pilot, 0)
    const view = observe(g, pilot)
    if (i === 1) view.contacts.find((q) => !q.friend)!.beam = true
    team.send(radio, me, 0, view)
    return { radio, me, view }
  })
  const orders = members.map(({ radio, me, view }) => team.receive(radio, me, view).order?.role)
  assert.notEqual(orders[0], 'runner')
  assert.equal(orders[1], 'runner')
})

test('a support bot yields the flag to a friendly driver already moving into the pickup', () => {
  const { g, a, b } = game({ mode: 'capture', difficulty: 'ace' })
  const self = readDriver(a, 0)
  const human = observe(g, a).contacts[0]
  const view = observe(g, a)
  Object.assign(self, { x: 0, z: -39 })
  Object.assign(human, { friend: true, team: a.team, x: 0, z: -52, vz: -17 })
  view.contacts = [human]
  const plan = strategy(self, view, new Radio('Guard', 3), { role: 'runner', objective: b.team }, [], g)
  assert.equal(plan.role, 'escort')
  assert.equal(plan.collect, undefined)
})

test('a relay defender pursues the visible carrier away from the old baton spawn', () => {
  const { g, a, b } = game({ mode: 'relay', difficulty: 'ace' })
  place(b, 15, -61)
  g.goals.assign(g.frame.teamFlags[0], b)
  g.goals.update()
  const p = readDriver(a, 0)
  const observed = observe(g, a)
  const decision = strategy(
    p,
    observed,
    new Radio('Scout', 2),
    { role: 'flank', partner: { x: 0, z: 0 } },
    [],
    g,
  )
  assert.equal(decision.role, 'intercept')
  assert.ok(decision.target && dist(decision.target, b) < 1)
})

test('the experimental runner model uses bounded cockpit features and rejects malformed readouts', () => {
  const { g, a, b } = game({ mode: 'capture', difficulty: 'neural' })
  const x = runnerInput(readDriver(a, 0), b, observe(g, a), g)
  assert.ok(x.every((v) => Number.isFinite(v) && Math.abs(v) <= 1))
  const score = neuralRunner.predict(x)
  assert.ok(score > 0 && score < 1)
  assert.throws(() => runnerPolicy({ ...runner, channels: runner.channels.slice().reverse() }))
  assert.throws(() => runnerPolicy({ ...runner, readout: [NaN, ...runner.readout.slice(1)] }))
  assert.throws(() => neuralRunner.predict([]))
})

test('bots recognize a visible zoned hull, use a lethal aperture, and hold ordinary fire', () => {
  for (const flag of ['dimension-door', 'super-bullet', 'shock-wave', '']) {
    const { g, a, b } = game({ mode: 'skirmish', difficulty: 'ace' })
    g.remove(a.id)
    const bot = g.addBot('bot', 'Scout', a.team, 'exact')
    place(bot, 0, 14, Math.PI)
    place(b, 0, -18, Math.PI)
    bot.protected = 0
    if (flag) equip(g, bot, flag)
    equip(g, b, 'phantom-zone')
    b.zoned = true
    const radar = observe(g, bot).contacts[0]
    assert.equal(radar.seen, false)
    assert.equal(radar.zoned, undefined)
    bot.yaw = 0
    assert.equal(observe(g, bot).contacts[0].zoned, true)
    for (let i = 0; i < 40 && b.hp; i++) g.advance()
    assert.equal(b.hp, flag ? 0 : 1, flag)
    const launched = (kind: string) => g.frame.events.some((e) => e.kind === kind && e.who === bot.id)
    assert.equal(launched('door'), flag === 'dimension-door')
    assert.equal(launched('fire'), flag === 'super-bullet' || flag === 'shock-wave')
  }
})
