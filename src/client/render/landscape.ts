import { hardware, projected, material } from './gpu/finishes.js'
import * as THREE from 'three'
import { randomSeed, TAU } from '../../shared/geometry.js'
import { Batch, stone, transform, type Color } from './shapes.js'

import { physicalTile, surface } from './gpu/surfaces.js'
export { surface }
export function pavement(
  material: 'courtyard' | 'limestone',
  w: number,
  d: number,
  tile: number,
  tint: string,
) {
  const geo = new THREE.PlaneGeometry(w, d)
  const uv = geo.attributes.uv
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * d) / tile)
  const plane = new THREE.Mesh(geo, physicalTile(material, { color: tint }))
  plane.rotation.x = -Math.PI / 2
  plane.receiveShadow = true
  return plane
}

// Small blades are individual, two-sided triangles. A tuft can lean without
// turning into a billboard as the camera moves past it.
export class Planting {
  private position: number[] = []
  private colors: number[] = []
  private random
  private leaves = new Batch()
  constructor(seed: number) {
    this.random = randomSeed(seed)
  }
  private blade(
    x: number,
    y: number,
    z: number,
    h: number,
    d: number,
    a: number,
    c: THREE.Color,
    lean: number,
  ) {
    const cs = Math.cos(a),
      sn = Math.sin(a)
    this.position.push(
      x - cs * d,
      y,
      z - sn * d,
      x + sn * lean,
      y + h,
      z - cs * lean,
      x + cs * d,
      y,
      z + sn * d,
    )
    this.colors.push(
      c.r * 0.24,
      c.g * 0.24,
      c.b * 0.24,
      c.r * 1.6,
      c.g * 1.52,
      c.b * 1.18,
      c.r * 0.32,
      c.g * 0.31,
      c.b * 0.26,
    )
  }
  patch(x: number, y: number, z: number, size: number, amount: number, height: number, bloom = '#ffdd86') {
    const random = this.random
    for (let i = 0; i < amount; i++) {
      const a = random() * TAU,
        f = size * Math.sqrt(random()),
        px = x + Math.cos(a) * f,
        pz = z + Math.sin(a) * f
      const c = new THREE.Color().setHSL(
        0.175 + random() * 0.077,
        0.49 + random() * 0.24,
        0.29 + random() * 0.195,
        THREE.SRGBColorSpace,
      )
      const h = height * (0.55 + random() * 0.67) * (1 - (f / size) * 0.65)
      for (let j = 0; j < 6; j++)
        this.blade(
          px,
          y,
          pz,
          h * (0.76 + random() * 0.49),
          h * 0.095,
          j * 1.05 - a,
          c,
          h * (0.37 + random() * 0.46),
        )
      if (random() < 0.13 && h > 0.11) {
        const s = h * (0.064 + random() * 0.097)
        this.leaves.add(
          stone(0),
          random() < 0.56 ? bloom : '#fffae0',
          transform([px, y + h * 0.96, pz], [1.7 * s, s, 1.75 * s], [a * 0.09, 0, a * 0.08]),
          0.14,
          true,
        )
        this.leaves.add(
          stone(0),
          '#e59922',
          transform([px, y + h * 0.96 + s * 0.37, pz], [0.66 * s, 0.67 * s, 0.66 * s]),
        )
      }
    }
  }
  add(root: THREE.Object3D, low = false) {
    if (this.position.length) {
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3))
      geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3))
      geo.computeVertexNormals()
      const m = low
        ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })
        : material('leaves', { side: THREE.DoubleSide })
      if (!low) projected(geo, 'leaves', 0.32)
      const grass = new THREE.Mesh(geo, m)
      grass.userData.fadeDistance = 95
      const apply = grass.material.onBeforeCompile
      // Smoothly taper distant grass into the painted ground texture.
      grass.material.onBeforeCompile = function (shader, renderer) {
        apply.call(this, shader, renderer)
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          `
          #include <begin_vertex>
          vec4 viewPos=modelViewMatrix*vec4(position,1.);
          transformed.y*=1.-smoothstep(51.,95.,length(viewPos.xyz));
        `,
        )
      }
      grass.receiveShadow = true
      root.add(grass)
    }
    if (this.leaves.count) root.add(hardware(this.leaves, 'leaves', low, false))
  }
}

function foliage(
  b: Batch,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  turn: number,
  pigment: Color,
  detail = 0,
) {
  b.add(
    stone(detail),
    pigment,
    transform([x, y, z], [w, h, d], [0.081 * Math.sin(turn), turn, 0.1 * Math.cos(turn)]),
    0.34,
    false,
  )
}
export function cypress(
  b: Batch,
  x: number,
  y: number,
  z: number,
  h: number,
  rng: () => number,
  tone = '#3b6842',
  detail = false,
) {
  const d = h * (0.169 + rng() * 0.072)
  b.cylinder('#645039', [x, y + h * 0.202, z], [d * 0.149, h * 0.4, d * 0.149], 7, undefined, 0.64, true)
  const offset = (rng() - 0.5) * d * 0.53
  const c = new THREE.Color(tone)
  foliage(
    b,
    x + offset * 0.48,
    y + h * 0.46,
    z,
    d * 0.69,
    h * 0.817,
    d * 0.78,
    rng() * TAU,
    c.clone().multiplyScalar(0.77),
    1,
  )
  foliage(b, x + offset * 0.84, y + h * 0.744, z, d * 0.418, h * 0.542, d * 0.464, rng() * TAU, c, 1)
  const count = detail ? 175 : 28
  for (let layer = 0; layer < count; layer++) {
    const f = (layer + rng()) / count,
      angle = layer * 2.4 + rng() * 0.44
    const col = c.clone().multiplyScalar(0.72 + f * 0.56 + rng() * 0.89)
    const w = d * (0.53 - f * 0.37) * (0.81 + rng() * 0.5)
    const r = d * (0.39 - f * 0.31) * (0.78 + rng() * 0.56)
    foliage(
      b,
      x + offset * f + Math.sin(angle) * r,
      y + h * (0.24 + f * 0.704),
      z + Math.cos(angle) * r,
      w * (detail ? 0.87 : 1),
      h * (0.158 - f * 0.09) * (0.75 + rng()),
      w * 0.86,
      angle,
      col,
    )
  }
}

export function grove(
  b: Batch,
  x: number,
  y: number,
  z: number,
  h: number,
  rng: () => number,
  kind: 'coast' | 'blossom' | 'alpine',
) {
  if (kind === 'alpine') {
    b.cylinder('#674932', [x, y + h * 0.451, z], [h * 0.047, h * 0.91, h * 0.047], 7, undefined, 0.23)
    for (let i = 0; i < 7; i++) {
      const w = h * (0.43 - 0.049 * i)
      const pos = y + (0.31 + 0.102 * i) * h
      b.cylinder(
        i < 2 ? '#1d4842' : '#2c554e',
        [x, pos, z],
        [w, h * 0.269, w],
        8,
        [0, i * 2.44, 0.025],
        0.073,
        true,
      )
      b.cylinder(
        '#d4e9f1',
        [x, pos + h * 0.031, z],
        [w * 0.84, h * 0.216, w * 0.84],
        8,
        [0, i * 2.44, 0.025],
        0.068,
        true,
      )
    }
    return
  }
  if (kind === 'coast' && rng() > 0.52) {
    cypress(b, x, y, z, h, rng, rng() > 0.6 ? '#33553b' : '#2c5642')
    return
  }
  const pink = kind === 'blossom' && rng() > 0.19
  const color = new THREE.Color(
    pink ? (rng() > 0.5 ? '#ec95a8' : '#efb8bc') : rng() > 0.5 ? '#659440' : '#44733e',
  )
  const w = (0.68 + rng() * 0.44) * h
  b.cylinder('#654432', [x, y + h * 0.23, z], [h * 0.074, h * 0.46, h * 0.074], 7, undefined, 0.63, true)
  for (let i = 0; i < 6; i++) {
    const a = i * 2.4
    const f = i === 0 ? 0 : w * (0.2 + rng() * 0.158)
    const dx = Math.cos(a) * f,
      dz = Math.sin(a) * f
    const k = h * (i === 0 ? 0.839 : 0.53 + rng() * 0.2)
    const slope = Math.atan2(f, k - h * 0.35)
    b.cylinder(
      '#634533',
      [x + dx * 0.5, y + (k + h * 0.35) * 0.5, z + dz * 0.5],
      [h * 0.051, Math.hypot(f, k - h * 0.35), h * 0.051],
      5,
      [0, -a, -slope],
      0.28,
      true,
    )
    const pigment = color.clone().multiplyScalar((k / h) * 1.29)
    foliage(b, x + dx, y + k, z + dz, 0.59 * w, h * 0.364, 0.53 * w, a, pigment, 1)
    for (let j = 0; j < 5; j++) {
      const g = j * 2.4 + a
      foliage(
        b,
        x + dx + w * 0.18 * Math.cos(g),
        y + k + h * (rng() * 0.194 - 0.02),
        z + dz + w * 0.164 * Math.sin(g),
        w * 0.27,
        h * 0.205,
        w * 0.29,
        g,
        pigment.clone().multiplyScalar(0.92 + rng() * 0.53),
      )
    }
  }
}
// Shallow curved strips tuck the top of the plant into the coping. Heights
// can vary along the wall, including at the inclined edges of a ramp.
export class Vines {
  private positions: number[] = []
  private uv: number[] = []
  private random = randomSeed(6597)
  trail(base: THREE.Matrix4, x: number, y: number, z: number, w: number, h: number, slope = 0) {
    const vertex = new THREE.Vector3()
    const flip = this.random() > 0.5,
      bend = this.random() * TAU
    for (let j = 0; j < 6; j++)
      for (let i = 0; i < 3; i++) {
        for (const [a, b] of [
          [0, 0],
          [1, 0],
          [0, 1],
          [0, 1],
          [1, 0],
          [1, 1],
        ]) {
          const u = (j + a) / 6,
            v = (i + b) / 3
          const dx = w * (u - 0.5)
          const hang = h * (0.15 + v - 1 + Math.sin(u * 5.3 + bend) * 0.043)
          const out = Math.min(0.16, h * 0.084) * (1.28 - Math.abs(v - 0.76) + Math.sin(u * 15 + bend) * 0.22)
          vertex.set(x + dx, y + dx * slope + hang, z + out).applyMatrix4(base)
          this.positions.push(vertex.x, vertex.y, vertex.z)
          this.uv.push(flip ? 1 - u : u, v)
        }
      }
  }
  add(root: THREE.Object3D) {
    if (!this.positions.length) return
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    g.computeVertexNormals()
    const map = surface('ivy')
    const m = material('leaves', {
      map,
      vertexColors: false,
      emissiveMap: map,
      emissive: '#6b7650',
      alphaTest: 0.48,
      alphaToCoverage: true,
      side: THREE.DoubleSide,
    })
    const mesh = new THREE.Mesh(g, m)
    mesh.castShadow = mesh.receiveShadow = true
    root.add(mesh)
  }
}
