import * as THREE from 'three'
import { DEG, distanceTo } from '../../shared/geometry.js'
import { at, individual, paletteFor, type Arena } from '../../shared/types.js'
import { hardware, roughness, swatch } from './gpu/finishes.js'
import { Batch, drum, hoop, texture, transform } from './shapes.js'

// A grid held by six rings. The upper edge sags between them, the lower
// hem moves freely. Shade with the same displaced surface used for shadows.
export const drape = `
  varying float vWeave;
  uniform float fabricTime;
  attribute vec3 crest;
  vec3 hanging(vec2 st){
    float u=st.x,t=1.-st.y;
    float drop=t*(1.-.237*abs(u*2.-1.));
    float phase=crest.z+fabricTime*1.71;
    float gather=sin(15.708*u);
    float wave=sin(phase-4.7*drop+3.48*u);
    float crease=31.416*u+.52*wave*t;
    float pleat=sin(crease)-.36*sin(2.*crease+.31);
    float diagonal=sin(17.*u+6.72*drop-1.48*phase);
    float x=u-.5+.023*drop*drop*wave+.0042*drop*diagonal;
    float y=.68-1.46*drop-.014*gather*gather*(1.-t)+.014*wave*t*t+.004*diagonal*t;
    float z=.022*pleat*(.28+1.11*t)+.015*gather*gather*(1.-t)
      +.02*sin(13.27*u+3.6*t+.6*wave)*t+.093*drop*drop*(1.+.8*wave)+.018*diagonal*t;
    return vec3(x,y,z);
  }
`
function hang(mat: THREE.Material, time: THREE.IUniform<number>) {
  const previous = mat.onBeforeCompile
  mat.onBeforeCompile = function (shader, r) {
    previous.call(this, shader, r)
    shader.uniforms.fabricTime = time
    shader.vertexShader =
      drape +
      shader.vertexShader
        .replace(
          '#include <begin_vertex>',
          `
      vec3 transformed=hanging(uv);
      float under=hanging(uv-vec2(.036,0.)).z+hanging(uv+vec2(.036,0.)).z-2.*transformed.z;
      vWeave=clamp(1.03-6.32*under-.32*smoothstep(.86,1.,uv.y),.48,1.13);
    `,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `
      #include <beginnormal_vertex>
      vec3 across=hanging(uv+vec2(.006,0.))-hanging(uv-vec2(.006,0.));
      vec3 down=hanging(uv+vec2(0.,.006))-hanging(uv-vec2(0.,.006));
      objectNormal=normalize(cross(across,down));
    `,
        )
        .replace(
          '#include <uv_vertex>',
          `
      #include <uv_vertex>
      #ifdef USE_MAP
        float tDrop=(1.-uv.y)*(1.-.236*abs(2.*uv.x-1.));
        vMapUv=(vec2(.018+.964*uv.x,.986-.973*tDrop)+crest.xy)/vec2(3.,2.);
      #endif
      #ifdef USE_EMISSIVEMAP
        vEmissiveMapUv=vMapUv;
      #endif
      #ifdef USE_NORMALMAP
        vNormalMapUv=uv*vec2(3.2,4.72);
        vRoughnessMapUv=vNormalMapUv;
        vAoMapUv=vNormalMapUv;
      #endif
    `,
        )
    shader.fragmentShader =
      'varying float vWeave;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n diffuseColor.rgb*=vWeave;',
      )
  }
}
function fittings(low: boolean) {
  const rail = new Batch()
  rail.cylinder('#675038', [0, 0.723, 0], [0.025, 1.169, 0.025], 12, [0, 0, Math.PI / 2])
  for (const s of [-1, 1]) {
    rail.cylinder('#dbad5a', [s * 0.565, 0.723, 0], [0.046, 0.043, 0.046], 10, [0, 0, Math.PI / 2])
    rail.cylinder(
      '#e9be6c',
      [s * 0.604, 0.723, 0],
      [0.064, 0.066, 0.064],
      10,
      [0, 0, (-s * Math.PI) / 2],
      0.045,
    )
    rail.add(
      drum(10),
      '#514337',
      transform([s * 0.526, 0.723, -0.063], [0.038, 0.159, 0.038], [Math.PI / 2, 0, 0]),
    )
    rail.cylinder('#d0a35d', [s * 0.526, 0.723, 0], [0.057, 0.024, 0.057], 10, [0, 0, Math.PI / 2])
  }
  for (let i = 0; i <= 5; i++) {
    const x = (i / 5 - 0.5) * 0.984
    if (!low)
      rail.add(
        hoop(0.085, 10),
        '#daad5f',
        transform([x, 0.706, 0], [0.058, 0.075, 0.058], [0, Math.PI * 0.5, 0]),
      )
    rail.box('#97602b', [x, 0.681, 0], [0.026, 0.064, 0.015])
    rail.cylinder('#e7bd67', [x, 0.662, 0.009], [0.015, 0.011, 0.015], 8, [Math.PI * 0.5, 0, 0])
  }
  return hardware(rail, 'bronze', low)
}
// Bake the five corners and their atlas coordinates once. Without the
// animated crest attribute both renderers use the ordinary opaque pass.
function fixedTeamFlags(sheet: THREE.Texture, transforms: THREE.Matrix4[], attributes: number[]) {
  const positions: number[] = [],
    uv: number[] = [],
    triangles: number[] = []
  const point = new THREE.Vector3()
  const corners = [
    [0, 0],
    [0, 0.763],
    [0.5, 1],
    [1, 0.763],
    [1, 0],
  ]
  for (const [i, matrix] of transforms.entries()) {
    for (const [u, drop] of corners) {
      point.set(u - 0.5, 0.68 - 1.46 * drop, 0).applyMatrix4(matrix)
      positions.push(point.x, point.y, point.z)
      uv.push((0.018 + 0.964 * u + attributes[3 * i]) / 3, (0.986 - 0.973 * drop + attributes[3 * i + 1]) / 2)
    }
    const n = i * corners.length
    triangles.push(n, n + 1, n + 2, n, n + 2, n + 4, n + 2, n + 3, n + 4)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.setIndex(triangles)
  geo.computeVertexNormals()
  return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: sheet, side: THREE.DoubleSide }))
}

function fabricTeamFlags(
  sheet: THREE.Texture,
  transforms: THREE.Matrix4[],
  attributes: number[],
  time: THREE.IUniform<number>,
) {
  const g = new THREE.PlaneGeometry(1, 1, 40, 15)
  g.setAttribute('crest', new THREE.InstancedBufferAttribute(new Float32Array(attributes), 3))
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.12)
  const textile = swatch('wool')
  const mat = roughness(
    new THREE.MeshPhysicalMaterial({
      map: sheet,
      normalMap: textile.normal,
      normalScale: new THREE.Vector2(0.48, 0.48),
      aoMap: textile.orm,
      roughnessMap: textile.orm,
      roughness: 1,
      sheen: 0.38,
      sheenColor: '#f1d5bf',
      sheenRoughness: 0.88,
      side: THREE.DoubleSide,
      emissive: '#190f0b',
      emissiveMap: sheet,
    }),
  )
  const mesh = new THREE.InstancedMesh(g, mat, transforms.length)
  hang(mat, time)
  mesh.customDepthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    side: THREE.DoubleSide,
  })
  hang(mesh.customDepthMaterial, time)
  for (const [index, matrix] of transforms.entries()) mesh.setMatrixAt(index, matrix)
  return mesh
}

// The layout can move bases and swap playable teams. District colors are
// derived by proximity to the active bases when the arena is built.
export function wayfinding({ map, catalog, rules }: Arena, low: boolean, time: THREE.IUniform<number>) {
  const signs = new THREE.Group()
  if (individual(rules.mode)) return signs
  const locations = map.blocks.filter(
    (b) => (b.kind === 'hangar' || b.kind === 'tower') && b.height > 5 && Math.min(...b.size) > 5,
  )
  if (!locations.length) return signs
  const sheet = texture(1536, 1536, (c) => {
    for (const [index, id] of rules.teams.entries()) {
      c.save()
      c.translate((index % 3) * 512, Math.floor(index / 3) * 768)
      const paint = paletteFor(catalog, id)
      c.beginPath()
      c.moveTo(8, 8)
      c.lineTo(504, 8)
      c.lineTo(504, 584)
      c.lineTo(256, 760)
      c.lineTo(8, 584)
      c.closePath()
      c.fillStyle = paint.body
      c.fill()
      c.clip()
      c.strokeStyle = paint.deep
      c.lineWidth = 44
      c.stroke()
      c.lineWidth = 11
      c.strokeStyle = '#efd391'
      c.stroke()
      c.fillStyle = '#ffe9ad'
      c.fillRect(8, 64, 496, 10)
      c.fillRect(8, 86, 496, 3)
      c.fillRect(8, 486, 496, 3)
      c.fillRect(8, 502, 496, 11)
      c.save()
      c.translate(45, 142)
      c.fillStyle = paint.body
      c.fillRect(0, 0, 422, 283)
      c.restore()
      c.beginPath()
      c.moveTo(44, 550)
      c.lineTo(256, 706)
      c.lineTo(468, 550)
      c.lineTo(256, 635)
      c.closePath()
      c.fill()
      c.fillRect(250, 541, 12, 79)
      // Woven edging and a fine running stitch along the hem.
      c.lineWidth = 4
      c.strokeStyle = '#edd5a9'
      c.setLineDash([6, 5])
      c.beginPath()
      c.moveTo(30, 29)
      c.lineTo(30, 569)
      c.lineTo(256, 730)
      c.lineTo(482, 569)
      c.lineTo(482, 29)
      c.closePath()
      c.stroke()
      c.fillStyle = '#13090631'
      for (let i = 0; i < 18; i++) c.fillRect(8, 8 + 2 * i, 496, 1)
      c.restore()
    }
  })
  const transforms: THREE.Matrix4[] = [],
    attributes: number[] = []
  for (const b of locations) {
    const center = at(b.at)
    let district = 0
    for (let i = 1; i < rules.teams.length; i++)
      if (distanceTo(center, map.bases[i]) < distanceTo(center, map.bases[district])) district = i
    const [w, d] = b.size
    for (let side = 0; side < 4; side++) {
      const length = side % 2 ? d : w
      const bays = Math.min(15, Math.floor(length / 14.16) * 2 + 1)
      const width = Math.min((length / bays) * 0.79, b.height * 0.402, 6.18)
      const mount = transform(
        [b.at[0], b.floor + b.height * 0.858, b.at[1]],
        [1, 1, 1],
        [0, -b.yaw * DEG + (side * Math.PI) / 2, 0],
      )
      const face = mount.multiply(
        transform(
          [0, -width * 0.723, (side % 2 ? w : d) * 0.5 + 0.278 + width * 0.049],
          [width, width, width],
        ),
      )
      transforms.push(face)
      attributes.push(district % 3, 1 - Math.floor(district / 3), transforms.length * 1.17)
    }
  }
  const mesh = low
    ? fixedTeamFlags(sheet, transforms, attributes)
    : fabricTeamFlags(sheet, transforms, attributes, time)
  mesh.name = 'Woven district flags'
  const hardwareModel = fittings(low)
  const mounts = new THREE.InstancedMesh(hardwareModel.geometry, hardwareModel.material, transforms.length)
  mounts.name = 'Brass poles, brackets and eyelets'
  mounts.userData.staticInstances = true
  for (const [index, matrix] of transforms.entries()) mounts.setMatrixAt(index, matrix)
  mesh.receiveShadow = mesh.castShadow = true
  mounts.receiveShadow = true
  signs.add(mesh, mounts)
  return signs
}
