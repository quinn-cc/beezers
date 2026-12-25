import * as T from 'three'
import { randomSeed, TAU } from '../../shared/geometry.js'
import { tile } from './foundry.js'
import { texture } from './shapes.js'
import { perturb } from './gpu/surfaces.js'
import { roughness } from './gpu/finishes.js'
import { courtyard } from './gpu/courtyard.js'

// Only the walks and their verges are paved. Red is fired brick, green
// flagstones and blue is compressed, damp earth. The two halves meet at
// the same angle as the original bases, tower courts and corner gates.
export function paths(c: CanvasRenderingContext2D, n: number, width: number, depth: number) {
  const random = randomSeed(71934)
  c.fillStyle = '#000'
  c.fillRect(0, 0, n, n)
  c.translate(n / 2, n / 2)
  c.scale(n / width, -n / depth)
  c.lineCap = 'round'
  c.lineJoin = 'round'
  const skirt = (x: number, z: number, w: number, h: number, r: number) => {
    c.beginPath()
    c.moveTo(x - w + r, z - h)
    for (const [a, b] of [
      [w - r, -h],
      [w, -h + r],
      [w, h - r],
      [w - r, h],
      [-w + r, h],
      [-w, h - r],
      [-w, -h + r],
    ])
      c.lineTo(x + a, z + b)
    c.closePath()
  }
  const walk = (size: number) => {
    c.strokeStyle = '#00d900'
    c.lineWidth = size + 2.2
    c.stroke()
    c.strokeStyle = '#fa0000'
    c.lineWidth = size
    c.stroke()
  }
  for (let turn = 0; turn < 2; turn++) {
    // Sweeping twin ruts, broken up where the ash bank drifts.
    for (const offset of [-1.52, 1.52]) {
      for (const [x, z, bend, dx, dz] of [
        [1, 0, 68, 252, 214],
        [57, -282, -76, 338, -74],
        [-33, -321, 34, 264, -342],
        [0, 0, -46, 305, -174],
        [-80, 0, 47, 114, 269],
        [0.5, -27, 16, 399, 89],
      ]) {
        c.beginPath()
        c.moveTo(x, z + offset)
        c.bezierCurveTo(x + 87, z + bend + offset, dx - 52, dz - bend + offset, dx, dz + offset)
        c.strokeStyle = '#000057'
        c.lineWidth = 1.45
        c.stroke()
        c.strokeStyle = '#00009c'
        c.lineWidth = 0.94
        c.stroke()
      }
    }
    c.rotate(Math.PI)
  }
  for (let turn = 0; turn < 2; turn++) {
    c.fillStyle = '#00ed00'
    // Large stone foundations, worn to earth away from the buildings.
    for (const [x, z, w, h, corner] of [
      [103.5, 0, 34, 34, 13],
      [103.5, -200, 41, 42, 10],
      [303.5, -200, 43, 43, 15],
      [287.5, 287.5, 21, 21, 12],
    ]) {
      skirt(x, z, w, h, corner)
      c.fill()
      walk(4.7)
    }
    // Processional walks beneath the bridges and past the four piers.
    c.beginPath()
    c.moveTo(0, 0)
    c.lineTo(103.5, 0)
    c.lineTo(103.5, -181)
    walk(10)
    c.beginPath()
    c.moveTo(103.5, -186)
    c.lineTo(303.5, -186)
    c.lineTo(303.5, -146)
    walk(7.6)
    // A broken town circuit around the outer lane.
    c.beginPath()
    c.moveTo(248, 191)
    c.lineTo(248, 265)
    c.lineTo(287.5, 265)
    c.lineTo(301, 251)
    c.lineTo(301, 172)
    c.lineTo(248, 172)
    c.closePath()
    walk(6.4)
    c.rotate(Math.PI)
  }
  // Partly bury paving in the soil at both large and small scales.
  for (let i = 0; i < 5100; i++) {
    const x = (random() - 0.5) * width,
      z = (random() - 0.5) * depth
    c.fillStyle = i % 5 === 0 ? '#00000047' : '#00000e6b'
    c.beginPath()
    c.arc(x, z, 0.7 + random() ** 5 * (i % 5 === 0 ? 10 : 3.7), 0, TAU)
    c.fill()
  }
}

// Pack the tangent normal XY, roughness and AO for three non-metallic
// surfaces into one sampler to stay inside the native five-texture limit.
function yardDetail(tiles: ReturnType<typeof tile>[]) {
  const size = 576
  const bytes = new Uint8Array(size * size * 4)
  for (const [slot, t] of tiles.entries()) {
    const n = t.normalMap?.image.data
    const orm = t.orm?.image.data
    if (!n || !orm || n.length !== 256 * 256 * 4 || orm.length !== n.length)
      throw Error('Invalid ground texture size')
    const x0 = slot === 1 ? 288 : 0,
      y0 = slot === 2 ? 288 : 0
    for (let y = 0; y < 288; y++) {
      for (let x = 0; x < 288; x++) {
        const i = (((271 - y) & 255) * 256 + ((x - 16) & 255)) * 4
        const j = ((y0 + y) * size + x0 + x) * 4
        bytes[j] = n[i]
        bytes[j + 1] = n[i + 1]
        bytes[j + 2] = orm[i + 1]
        bytes[j + 3] = orm[i]
      }
    }
    t.normalMap?.dispose()
    t.orm?.dispose()
  }
  const tex = new T.DataTexture(bytes, size, size)
  tex.name = 'Apocalypse · courtyard relief'
  tex.generateMipmaps = tex.needsUpdate = true
  tex.anisotropy = 4
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.magFilter = T.LinearFilter
  return tex
}

export function yardMaterial(width: number, depth: number, low: boolean) {
  const n = low ? 768 : 1536
  const map = texture(n, n, (c) => paths(c, n, width, depth))
  map.name = 'Apocalypse · paving and wheel ruts'
  map.colorSpace = T.NoColorSpace
  map.anisotropy = low ? 1 : 2
  const materials = [tile('dirt', low), tile('brick', low), tile('paving', low)]
  const mat = Object.assign(new T.MeshStandardMaterial({ map, vertexColors: true, roughness: 1 }), {
    earth: materials[0].map,
    brick: materials[1].map,
    stone: materials[2].map,
    detail: low ? null : yardDetail(materials),
  })
  mat.name = 'Apocalypse courtyard'
  mat.customProgramCacheKey = () => mat.name + Number(low)
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      yardSize: { value: new T.Vector2(width, depth) },
      yardEarth: { value: mat.earth },
      yardBrick: { value: mat.brick },
      yardStone: { value: mat.stone },
      yardDetail: { value: mat.detail ?? mat.earth },
      yardDetailed: { value: !!mat.detail },
    })
    shader.fragmentShader =
      `
      uniform sampler2D yardEarth,yardStone,yardBrick,yardDetail;
      uniform vec2 yardSize;
      uniform bool yardDetailed;
    ` +
      perturb +
      courtyard +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
        vec2 xy=(vMapUv-.5)*yardSize;
        vec2 yardSlope;
        float yardRough,yardOcclusion;
        diffuseColor.rgb *= yardSurface(xy,texture2D(map,vMapUv).rgb,
          yardEarth,yardBrick,yardStone,yardDetail,yardDetailed,yardSlope,yardRough,yardOcclusion);
      `,
        )
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=yardRough;')
        .replace(
          '#include <normal_fragment_maps>',
          'normal=reliefNormal(normal,-vViewPosition,xy,yardSlope);',
        )
        .replace(
          '#include <aomap_fragment>',
          `
        reflectedLight.indirectDiffuse*=yardOcclusion;
        reflectedLight.indirectSpecular*=yardOcclusion;
      `,
        )
  }
  return roughness(mat)
}
