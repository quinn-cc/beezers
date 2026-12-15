import * as THREE from 'three'
import { DEG, TAU } from '../../shared/geometry.js'
import type { Layout } from '../../shared/content.js'
import { surface, relief, exportRoughness, outputMaterial, perturb } from './gpu/surfaces.js'
import { texture } from './shapes.js'

// Bake a two-channel mask once when the map is opened. Red selects paving,
// green is contact light. Actual albedo is sampled at ground scale, so a
// larger user map does not make individual stones or blades of grass grow.
function groundMask(m: Layout, resolution: number) {
  const [w, d] = m.size
  const result = texture(resolution, resolution, (c, n) => {
    c.fillStyle = '#00ff00'
    c.fillRect(0, 0, n, n)
    c.translate(n / 2, n / 2)
    c.scale(n / w, n / d)
    c.lineCap = 'round'
    for (let i = 0; i <= 8; i++) {
      const f = i / 8
      const color = 'rgb(' + Math.round(f * 255) + ',255,0)'
      c.strokeStyle = color
      c.fillStyle = color
      for (const [x, z] of m.bases) {
        c.beginPath()
        c.moveTo(x, z)
        c.lineTo(...m.relay)
        c.lineWidth = 13.6 + 7 * (1 - f)
        c.stroke()
        c.beginPath()
        c.arc(x, z, 12.5 + 5 * (1 - f), 0, TAU)
        c.fill()
      }
      for (const b of m.blocks) {
        if (b.kind !== 'ramp') continue
        c.save()
        c.translate(...b.at)
        c.rotate(DEG * b.yaw)
        c.beginPath()
        c.moveTo(0, b.size[1] * 0.47)
        c.lineTo(0, b.size[1] * 0.5 + 1.3)
        c.lineWidth = Math.min(b.size[0], 18) * (1 - 0.34 * f)
        c.stroke()
        c.restore()
      }
      c.beginPath()
      c.arc(...m.relay, 14 + 5 * (1 - f), 0, TAU)
      c.fill()
    }
    c.fillStyle = 'black'
    for (const b of m.blocks) {
      c.save()
      c.translate(...b.at)
      c.rotate(b.yaw * DEG)
      const [bw, bd] = b.size
      for (let j = 1; j <= 12; j++) {
        const r = 0.105 + j * j * 0.022
        c.globalAlpha = (0.105 - j * 0.006) * Math.exp(-b.floor * 0.25)
        c.fillRect(-bw / 2 - r, -bd / 2 - r, bw + 2 * r, bd + (b.kind === 'ramp' ? -3 : r * 2))
      }
      c.restore()
    }
    c.strokeStyle = 'black'
    for (let j = 1; j < 12; j++) {
      c.globalAlpha = 0.063
      c.lineWidth = 0.035 * j * j
      c.strokeRect(-w / 2, -d / 2, w, d)
    }
  })
  result.colorSpace = THREE.NoColorSpace
  result.anisotropy = 2
  return result
}

export function ground(map: Layout, low: boolean) {
  const mask = groundMask(map, low ? 512 : 1536)
  const material = low
    ? new THREE.MeshLambertMaterial({ map: mask })
    : new THREE.MeshStandardMaterial({ map: mask, roughness: 1, metalness: 0 })
  material.name = 'Terrain'
  const region = map.style.biome
  // Damp flagstones collect rain below their high spots. Biome defaults can
  // be overridden independently by any map. Grip and collision stay unchanged.
  const wet = map.style.wetness ?? { coast: 0.21, blossom: 0.75, alpine: 0.61, mesa: 0 }[region]
  const stone = surface('courtyard')
  const type = region === 'alpine' ? 'snow' : region === 'mesa' ? 'grit' : 'meadow'
  const wild = surface(type)
  const pavingDetail = low ? undefined : relief('courtyard'),
    wildDetail = low ? undefined : relief(type)
  const lane = new THREE.Color(map.style.lane).lerp(new THREE.Color('#fffae8'), 0.55)
  const tint = new THREE.Color(map.style.grass).lerp(new THREE.Color('#fff6ec'), 0.87)
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uPaving: { value: stone },
      uWild: { value: wild },
      uPavingTint: { value: lane },
      uWildTint: { value: tint },
      uSpan: { value: new THREE.Vector2(...map.size) },
    })
    shader.fragmentShader =
      `
     uniform sampler2D uPaving;
     uniform sampler2D uWild;
     uniform vec3 uPavingTint;
     uniform vec3 uWildTint;
     uniform vec2 uSpan;
   ` +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
      vec2 p=(vMapUv-.5)*uSpan;
      vec2 masks=texture2D(map,vMapUv).rg;
      float macro=sin(dot(p,vec2(.15,.08)))+.6*sin(dot(p,vec2(-.09,.25)))+.55*cos(.79*p.y+.63*p.x);
      vec3 paving=texture2D(uPaving,p/9.3+vec2(.374,.688),.34).rgb;
      vec3 wild=texture2D(uWild,p/8.7+vec2(.49,.23),.34).rgb;
      vec3 under=texture2D(uWild,mat2(.8,-.6,.6,.8)*p/24.89).rgb;
      float edge=masks.x+.13*macro+.33*(under.g-wild.g);
      float path=smoothstep(.31,.69,edge);
      vec3 large=mix(wild,under,.19)*uWildTint*(.923+.107*macro);
      large=mix(large,vec3(dot(large,vec3(.299,.587,.114))),.096);
      vec3 cobbles=paving*uPavingTint*(1.02+under.r*.11);
      diffuseColor.rgb=mix(large,cobbles,path)*masks.y;
   `,
      )
    if (pavingDetail && wildDetail) {
      Object.assign(shader.uniforms, {
        uPavingDetail: pavingDetail,
        uWildDetail: wildDetail,
        uSurfaceAlpha: exportRoughness,
        uWetness: { value: wet },
      })
      shader.fragmentShader =
        `uniform sampler2D uPavingDetail,uWildDetail;
       uniform bool uSurfaceAlpha;
       uniform float uWetness;
     ` +
        perturb +
        shader.fragmentShader
          .replace(
            '#include <roughnessmap_fragment>',
            `
         vec2 stoneUV=p/9.3+vec2(.374,.688),grassUV=p/8.7+vec2(.49,.23);
         // Let fine relief roll into the mip chain before a grazing highlight
         // shrinks below a pixel. Keep the broad color on the finer level.
         vec4 ps=texture2D(uPavingDetail,stoneUV,.68),pw=texture2D(uWildDetail,grassUV,.68);
         vec2 nxy=mix((pw.xy*2.-1.)*mirrorSign(grassUV),(ps.xy*2.-1.)*mirrorSign(stoneUV),path);
         // Two scales of drainage avoid a regular tiled pattern. The fine
         // variation follows the depressions of the painted stone itself.
         vec3 drainage=texture2D(uWild,mat2(.96,-.28,.28,.96)*p/13.7+.41).rgb;
         float height=.587+.133*macro+.22*(drainage.g-under.g)+.23*(paving.r-.35)-.14*(1.-ps.w);
         float film=path*smoothstep(.12,.50,uWetness)*(1.-smoothstep(uWetness-.19,uWetness+.075,height));
         nxy=mix(nxy,nxy*.116,film);
         diffuseColor.rgb*=1.-.34*film;
         float roughnessFactor=mix(mix(pw.b,ps.b,path),.13+.047*ps.b,film);
         float surfaceOcclusion=mix(pw.a,ps.a,path);
       `,
          )
          .replace(
            '#include <normal_fragment_maps>',
            `
         normal=reliefNormal(normal,-vViewPosition,p,nxy);
       `,
          )
          .replace(
            '#include <aomap_fragment>',
            `
         reflectedLight.indirectDiffuse*=surfaceOcclusion;
         reflectedLight.indirectSpecular*=surfaceOcclusion;
       `,
          )
          .replace('#include <dithering_fragment>', outputMaterial)
    }
  }
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(...map.size), material)
  mesh.rotation.x = -Math.PI / 2
  mesh.receiveShadow = true
  return mesh
}
