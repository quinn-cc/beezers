import * as THREE from 'three'
import type { Catalog } from '../../src/shared/content.js'
import { fleetModels } from '../../src/shared/garage.js'
import { Tank } from '../../src/client/render/tank.js'
import { verifyTankDepth } from './tank-depth.js'
import { Wreckage } from '../../src/client/render/wreckage.js'
import { DT } from '../../src/shared/types.js'
import { randomSeed } from '../../src/shared/geometry.js'

function check(value: unknown, message: string): asserts value {
  if (!value) throw Error(message)
}

// Instantiate the same per-driver models that play in a real room. Verify
// intact and separated meshes at the boundary, including off-axis poses.
export function verifyParts(catalog: Catalog) {
  const reports = []
  const saved = Math.random
  Math.random = randomSeed(5115)
  try {
    for (const [index, model] of fleetModels(catalog).entries())
      for (const hero of [false, true]) {
        const team = catalog.teams[catalog.defaults.teams[index % catalog.defaults.teams.length]]
        const tank = new Tank(model, team, catalog, hero, false)
        verifyTankDepth(tank)
        tank.root.position.set(1, 4, 7)
        tank.root.rotation.set(0.14, 0.38, -0.09, 'YXZ')
        tank.animate(0.16, 22, 0.43, 4)
        const group = new THREE.Group()
        const wreckage = new Wreckage(group, catalog.maps.windward)
        const at = { x: 0.89, y: 4, z: 6.8 }
        const event = { kind: 'blast' as const, ...at, who: 'pilot' }
        try {
          wreckage.burst(event, tank, false, false)
          check(wreckage.hide(event.who), 'live vehicle overlaps its own breakup')
          const [wreck] = group.children
          const [body, ...belts] = wreck.children
          check(body instanceof THREE.SkinnedMesh, 'missing separated mesh')
          const joints = body.skeleton.bones
          const wheels = joints.filter((j) => j.name.startsWith('wheel-'))
          check(
            wheels.length >= 8 &&
              joints.some((j) => j.name === 'turret') &&
              joints.some((j) => j.name === 'nose'),
            'missing assemblies ' + model.name,
          )
          let vertices = 0
          const point = new THREE.Vector3(),
            p = new THREE.Vector3()
          const { position, color, skinWeight, skinIndex } = body.geometry.attributes
          const delta = new THREE.Vector3(at.x, at.y, at.z).sub(tank.root.position)
          for (const [mesh, parts] of tank.pieces) {
            if (!mesh.userData.trace || !parts.length) continue
            const { position: source, color: paint } = mesh.geometry.attributes
            for (let i = 0; i < source.count; i += 137) {
              const k = vertices + i
              point.fromBufferAttribute(position, k)
              p.fromBufferAttribute(source, i).applyMatrix4(mesh.matrixWorld).add(delta)
              check(point.distanceTo(p) < 0.00004, 'first pose detached from its painted hull')
              check(skinWeight.getX(k) === 1 && skinIndex.getX(k) < joints.length, 'missing rigid joint')
              check(
                p.fromBufferAttribute(paint, i).equals(point.fromBufferAttribute(color, k)),
                'missing paint',
              )
            }
            vertices += source.count
          }
          check(vertices === position.count, 'missing body sections')
          check(belts.length === tank.belts.length && belts.length === 2, 'missing tread runs')
          const m = new THREE.Matrix4(),
            expected = new THREE.Matrix4()
          for (const [i, strip] of belts.entries()) {
            const live = tank.belts[i].links
            check(strip instanceof THREE.InstancedMesh && strip.count === live.count, 'tread link count')
            for (let j = 0; j < strip.count; j++) {
              strip.getMatrixAt(j, m)
              live.getMatrixAt(j, expected)
              expected.premultiply(live.matrixWorld)
              expected.setPosition(p.setFromMatrixPosition(expected).add(delta))
              check(
                m.elements.every((f, i) => Math.abs(f - expected.elements[i]) < 0.00004),
                'detached tread',
              )
            }
          }
          const start = joints.map((j) => j.position.clone())
          let smoke = 0
          const tick = () => {
            wreckage.update(DT, () => smoke++)
            check(
              joints.every((j) => j.position.toArray().every(Number.isFinite)),
              'invalid debris position',
            )
          }
          for (let n = 0; n < 30; n++) tick()
          check(!wreckage.hide(event.who) && smoke > 0, 'missing smoke or obscured respawn')
          check(
            joints.every((j, i) => j.position.distanceTo(start[i]) > 0.45),
            'a rigid component stayed at the old pose',
          )
          let disposed = false
          body.geometry.addEventListener('dispose', () => {
            disposed = true
          })
          for (let n = 0; n < 206; n++) tick()
          check(!group.children.length && disposed, 'wreckage was not released')
          reports.push({
            id: model.id,
            hero,
            vertices,
            wheels: wheels.length,
            links: tank.belts.reduce((n, b) => n + b.links.count, 0),
            joints: joints.length,
          })
          wreckage.burst(event, tank, true, false)
          check(
            wreckage.hide(event.who) && !group.children.length,
            'Low built a second wreck for sprite fire',
          )
          wreckage.burst({ ...event, defeat: 'fracture' }, tank, true, false)
          check(group.children.length > 0, 'A crush on Low lost the falling hull')
          for (let n = 0; n < 245; n++) tick()
          wreckage.burst(event, tank, false, true)
          smoke = 0
          for (let n = 0; n < 120; n++) tick()
          check(!group.children.length && !smoke, 'reduced motion trail or lifetime')
          const count = tank.pieces.size
          let seconds = 1
          const move = (id = '', drive = 0, show = true, reduce = false) => {
            seconds += DT
            tank.animate(
              seconds,
              drive,
              0.6,
              9,
              id,
              '',
              false,
              reduce,
              show,
              catalog.flags[id]?.motion.bury ?? 0,
            )
          }
          move()
          for (const flag of Object.values(catalog.flags)) {
            const style = flag.appearance
            if (!style?.modules.length) continue
            const frames = Math.ceil(style.transition / DT) + 2
            const sample = () => tank.root.scale.z
            const x = flag.motion.size ?? 1
            let prev = sample()
            move(flag.id, 17)
            const active = tank.attachments.current
            check(active && active.panels.size, 'Mounted parts are missing on ' + model.name)
            check(
              active.mounts.every((m) => !!m.base.parent),
              'Detached mount',
            )
            check(tank.pieces.size === count + active.panels.size, 'Missing mounted wreckage')
            const draw = active.mounts.flatMap((m) => m.base.children)
            const drive = active.mounts.find((m) => m.def.motion?.source === 'travel')
            move(flag.id, -17)
            if (drive) check(Math.abs(drive.angle) < 0.01, 'Rolling part did not reverse')
            if (style.height && x < 1)
              check(sample() < prev && sample() > x, 'Replacement snapped onto the undercarriage')
            prev = sample()
            const rotor = active.mounts.find((m) => ['time', 'fire'].includes(m.def.motion?.source ?? ''))
            const angle = rotor?.pivot.quaternion.clone()
            tank.shoot()
            for (let j = 0; j < frames + 1; j++) {
              move(flag.id)
              if (x < 1 && style.height)
                check(sample() <= prev + 1e-6 && prev - sample() < 0.09, 'Irregular shrinking')
              prev = sample()
            }
            if (rotor && angle) check(angle.angleTo(rotor.pivot.quaternion) > 0.005, 'Motion source failed')
            if (style.treads)
              for (const { joint, pos } of tank.belts) {
                check(
                  Math.abs(joint.rotation.z + (Math.sign(pos[0]) * style.treads.roll * Math.PI) / 180) <
                    0.001,
                  'Carriage not folded',
                )
                check(joint.position.y > pos[1], 'Jet did not clear the track')
                const axis = new THREE.Vector3(Math.sign(pos[0]), 0, 0).applyQuaternion(joint.quaternion)
                check(axis.y < -0.99, 'Wheel faces not pointing down')
              }
            check(
              tank.chassis.visible !== style.hideHull &&
                tank.crown.visible !== style.hideTurret &&
                tank.nose.visible !== style.hideNose,
              'Stock panels not stowed',
            )
            check(Math.abs(sample() - x) < 1e-6, 'Incorrect replacement footprint')
            if (style.height)
              check(Math.abs(tank.root.scale.y - style.height) < 1e-6, 'Incorrect visual height')
            for (let i = 0; i < frames; i++) {
              move()
              if (x < 1 && style.height)
                check(sample() >= prev - 1e-6 && sample() - prev < 0.09, 'Irregular growth')
              prev = sample()
            }
            check(
              tank.pieces.size === count && active.mounts.every((m) => !m.base.parent),
              'Drop left parts behind',
            )
            check(
              tank.belts.every((b) => Math.abs(b.joint.rotation.z) < 1e-6) && sample() === 1,
              'Base stance not restored',
            )
            move(flag.id)
            check(
              tank.attachments.current === active && active.mounts[0].pivot === draw[0],
              'Equipping rebuilt unused geometry',
            )
            move(flag.id, 0, false)
            check(
              tank.pieces.size === count && tank.nose.visible,
              'Preference did not restore the base model',
            )
            move(flag.id, 9, true, true)
            check(tank.attachments.deployment === 1, 'Reduced motion did not snap to a safe pose')
            wreckage.burst(event, tank, false, false)
            const wreck = group.children[0]?.children[0]
            check(
              wreck instanceof THREE.SkinnedMesh &&
                wreck.skeleton.bones.some((j) => j.name.startsWith('accessory-')),
              'Breakup lost a mounted part',
            )
            move('', 0, true, true)
            for (let n = 0; n < 245; n++) wreckage.update(DT, () => {})
            check(!group.children.length && tank.pieces.size === count, 'Accessory debris outlived the wreck')
          }
        } finally {
          wreckage.dispose()
          tank.dispose()
        }
      }
  } finally {
    Math.random = saved
  }
  return reports
}
