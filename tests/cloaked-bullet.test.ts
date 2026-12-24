import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inSight, onRadar, sceneShots } from '../src/shared/shots.js'
import { observe } from '../src/server/perception.js'
import { equip, game, step } from './fixture.js'

for (const id of ['cloaked-bullet','invisible-bullet']) {
  test(id + ' hides one channel without changing the projectile or the other channel', () => {
    const {g, a, b} = game({ difficulty:'ace' })
    equip(g, b, id)
    g.combat.fire(b)
    const shot = g.frame.shots[0]
    const cloaked = id === 'cloaked-bullet'
    const {catalog, frame} = g
    assert.equal(shot.flag,id)
    assert.equal(inSight(catalog,shot,a.id), !cloaked)
    assert.equal(onRadar(catalog,shot.flag,shot.owner,a.id),cloaked)
    assert.equal(sceneShots(catalog,frame,a).shots.includes(shot),!cloaked)
    assert.equal(frame.shots.length,1)
    assert.equal(sceneShots(catalog,frame,b),frame)
    assert.ok(onRadar(catalog,shot.flag,shot.owner,b.id))
    assert.equal(observe(g,a).incoming[0]?.seen,!cloaked)
    equip(g,a,'seer')
    assert.equal(sceneShots(catalog,frame,a),frame)
    assert.ok(onRadar(catalog,shot.flag,shot.owner,a.id,catalog.flags[a.flag].sight.reveal))
    assert.equal(observe(g,a).incoming[0]?.seen,true)
    step(g,60)
    assert.equal(a.hp,0)
  })
}

test('ordinary shots stay visible next to an opponent’s cloaked bolt after a flag drop', () => {
  const {g,a,b}=game()
  equip(g,b,'cloaked-bullet')
  g.combat.fire(a)
  g.combat.fire(b)
  step(g,1,b,{drop:true})
  assert.equal(b.flag,'')
  assert.deepEqual(sceneShots(g.catalog,g.frame,a).shots.map(q=>q.owner),[a.id])
  assert.equal(g.frame.shots.length,2)
})
