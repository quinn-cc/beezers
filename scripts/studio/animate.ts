import * as THREE from 'three'
import { placeLinks, type Tank } from '../../src/client/render/tank.js'

// The game animates procedurally. For independent players, express a complete
// stationary cycle as standard glTF node transforms and cloth morph weights.
const duration = 4
const tau = Math.PI * 2
const times = Array.from({ length: 121 }, (_, i) => (i * duration) / 120)
const axis = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) }
type Nodes = Map<THREE.Object3D, THREE.Object3D>

function rotate(node: THREE.Object3D, direction: keyof typeof axis, angle: (t: number) => number) {
  const q = new THREE.Quaternion()
  return new THREE.QuaternionKeyframeTrack(
    node.uuid + '.quaternion',
    times,
    times.flatMap((t) => q.setFromAxisAngle(axis[direction], angle(t)).toArray()),
  )
}

export function modelAnimations(tank: Tank, nodes: Nodes) {
  function linked(node: THREE.Object3D) {
    const result = nodes.get(node)
    if (!result) throw new Error('No matching export node for ' + node.name)
    return result
  }
  const idle: THREE.KeyframeTrack[] = [],
    drive: THREE.KeyframeTrack[] = []
  const shared = (track: THREE.KeyframeTrack) => {
    idle.push(track)
    drive.push(track.clone())
  }
  // A model can be a single opaque part with no moving assemblies.
  const body = linked(tank.body)
  idle.push(rotate(body, 'x', (t) => 0.003 * Math.sin((t * tau) / duration)))
  drive.push(rotate(body, 'x', (t) => 0.006 * Math.sin(t * tau * 2)))
  if (tank.turret.children.length > 1 || tank.nose.children.length) {
    const turret = linked(tank.turret)
    idle.push(rotate(turret, 'y', (t) => 0.13 * Math.sin((t * tau) / duration)))
    shared(
      new THREE.VectorKeyframeTrack(
        turret.uuid + '.position',
        times,
        times.flatMap((t) => [0, 0.01 * Math.sin((t * tau * 2) / duration), 0]),
      ),
    )
  }
  for (const eyes of tank.eyes) {
    const target = linked(eyes)
    shared(
      new THREE.VectorKeyframeTrack(
        target.uuid + '.scale',
        [0, 2, 2.065, 2.13, duration],
        [1, 1, 1, 1, 1, 1, 1, 0.08, 1, 1, 1, 1, 1, 1, 1],
      ),
    )
  }
  for (const spin of tank.spinners) {
    const turns = Math.sign(spin.rate) * Math.max(1, Math.round((Math.abs(spin.rate) * duration) / tau))
    if (turns) shared(rotate(linked(spin.node), spin.axis, (t) => (t * tau * turns) / duration))
  }

  // Share the actual folded cloth profiles with the runtime. Three targets
  // plus the base are enough to interpolate a whole ripple at the free end.
  for (const flag of tank.pennants) {
    const mesh = linked(flag.mesh) as THREE.Mesh<THREE.PlaneGeometry>
    const geo = mesh.geometry
    geo.morphAttributes.position = []
    geo.morphAttributes.normal = []
    for (let step = 1; step < 4; step++) {
      flag.update((step * tau) / (4 * 4.7))
      const pos = geo.attributes.position.clone()
      pos.name = 'Wave ' + step
      geo.morphAttributes.position.push(pos)
      geo.morphAttributes.normal.push(geo.attributes.normal.clone())
    }
    flag.update(0)
    mesh.updateMorphTargets()
    const keyTimes = Array.from({ length: 13 }, (_, i) => (i * duration) / 12)
    shared(
      new THREE.NumberKeyframeTrack(
        mesh.uuid + '.morphTargetInfluences',
        keyTimes,
        keyTimes.flatMap((_, i) => [1, 2, 3].map((k) => Number(k === i % 4))),
      ),
    )
  }
  // One complete revolution every two seconds ensures a seamless loop.
  // Individual links follow exactly the same stadium path as in the game.
  const matrix = new THREE.Matrix4(),
    p = new THREE.Vector3(),
    q = new THREE.Quaternion(),
    s = new THREE.Vector3()
  for (const belt of tank.belts) {
    const items = linked(belt.links).children.map((link) => ({
      link,
      positions: [] as number[],
      rotations: [] as number[],
      last: new THREE.Quaternion(),
    }))
    for (const t of times) {
      belt.phase = belt.length * (((2 * t) / duration) % 1)
      placeLinks(belt)
      items.forEach(({ positions, rotations, last }, i) => {
        belt.links.getMatrixAt(i, matrix)
        matrix.decompose(p, q, s)
        // q and -q represent the same rotation. Keep interpolation continuous.
        if (q.dot(last) < 0) q.set(-q.x, -q.y, -q.z, -q.w)
        last.copy(q)
        positions.push(...p.toArray())
        rotations.push(...q.toArray())
      })
    }
    for (const { link, positions, rotations } of items) {
      drive.push(new THREE.VectorKeyframeTrack(link.uuid + '.position', times, positions))
      drive.push(new THREE.QuaternionKeyframeTrack(link.uuid + '.quaternion', times, rotations))
    }
  }
  for (const { hub, radius, offset } of tank.rings) {
    const belt = tank.belts.find((b) => b.pos[0] === offset)!
    const turns = Math.min(30, Math.round((2 * belt.length) / (tau * radius)))
    drive.push(rotate(linked(hub), 'x', (t) => (-t * tau * turns) / duration))
  }
  return [new THREE.AnimationClip('Idle', duration, idle), new THREE.AnimationClip('Drive', duration, drive)]
}
