import { silver } from '../src/client/render/gpu/silver.js'
import { courtyard } from '../src/client/render/gpu/courtyard.js'
import { phantomVertex, phantomFragment } from '../src/client/render/gpu/phantom.js'
import { gateLens } from '../src/client/render/gpu/gate-lens.js'
import { shadowBlend } from '../src/client/render/gpu/environment.js'
import { lampFunctions } from '../src/client/render/gpu/lamplight.js'
import { river } from '../src/client/render/gpu/river.js'
import { lightVoxels } from '../src/client/render/gpu/prelight.js'
import { volume, resolveFire } from '../src/client/render/gpu/fire.js'
import { effectPrograms } from './effects.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { searVertex, searFragment } from '../src/client/render/gpu/sear.js'
import { moltenVertex, moltenFragment } from '../src/client/render/gpu/molten.js'
import { pennantWave } from '../src/client/render/gpu/flag-cloth.js'
import { drape } from '../src/client/render/wayfinding.js'
import { panoramaShader } from '../src/client/render/sky.js'
import { refraction } from '../src/client/render/gpu/phase.js'
import { fractures } from '../src/client/render/gpu/fractures.js'
import { optics } from '../src/client/render/gpu/waves.js'
import { vertex, fragment } from '../src/client/render/gpu/bolts.js'
import { film } from '../src/client/render/gpu/flight-art.js'
import { edgeResolve, microContrast } from '../src/client/render/gpu/resolve.js'
import { cameraMotion } from '../src/client/render/gpu/camera-motion.js'

const sdk = resolve('artifacts/.native/sdk/usr/bin')
const folder = resolve('artifacts/.native/shaders')
mkdirSync(folder, { recursive: true })
const write = (file: string, body: string) => writeFileSync(resolve(folder, file), body)
const tool = (name: string) => (existsSync(resolve(sdk, name)) ? resolve(sdk, name) : name)
// Retain the game's projection, optical effects and projectile profiles.
// Only change the stage interfaces and Vulkan's framebuffer convention.
write('gate-lens.glsl', gateLens)
write('silver.glsl', silver)
write('courtyard.glsl', courtyard)
write('phantom-vertex.glsl', phantomVertex)
write('phantom-fragment.glsl', phantomFragment)
write('shadow-blend.glsl', shadowBlend)
write('sear-vertex.glsl', searVertex)
write('sear-fragment.glsl', searFragment)
const removeBindings = (s: string) => s.replace(/^\s*(?:uniform |varying |#include <).*$/gm, '')
write(
  'panorama.glsl',
  `
layout(set=0,binding=4) uniform sampler2D sky;
#define skyPlacement g.panorama.xyz
#define skyZenith g.zenith.rgb
#define skyMist g.mist.rgb
#define skyReady true
#define nightSky (g.panorama.w>.5)
#define duskSky (g.panorama.w<-.5)
#define eclipseSky (g.panorama.w<-1.5)
` + removeBindings(panoramaShader),
)
write(
  'river.glsl',
  `
#define uTideTime g.eye.w
#define uWakeCount (int(g.terrain.w)-1)
#define uWakeShape g.wakeShape
#define uWakeMotion g.wakeMotion
` + removeBindings(river),
)
write(
  'headlights.glsl',
  `
#define uHeadState g.headState
#define uCeiling g.ceiling
#define uRoofAxes g.roofAxes
#define uLamps g.headOrigin
#define uBeamDir g.headAxis
#define uLensSpan g.headWidth
float blockerDistance(int row, int index){
  return g.headDepth[row*24+(index>>2)][index&3];
}
` + lampFunctions,
)
write('pour.glsl', moltenVertex)
write('forge.glsl', moltenFragment)
write('pennant.glsl', pennantWave)
write(
  'cloth.glsl',
  removeBindings(drape)
    .replace('attribute vec3 crest;', '')
    .replace('hanging(vec2 st)', 'hanging(vec2 st,vec3 crest)')
    .replaceAll('fabricTime', 'g.eye.w'),
)
write(
  'bolt-vertex.glsl',
  removeBindings(vertex)
    .replace(
      'void main()',
      `
void boltVertex(out vec2 p,out vec3 tint,out float brightness,out float customTint,out float facets,
                out vec4 shape,out vec4 projected)`,
    )
    .replace(
      'vec3 dir=',
      'mat4 modelViewMatrix=inverse(observerWorld()),projectionMatrix=m.pass.x>=3.?g.gateClip[int(m.pass.x)-3]*observerWorld():inverse(g.inverseLens);vec3 dir=',
    )
    .replace('gl_Position=', 'projected='),
)
write(
  'bolt-fragment.glsl',
  removeBindings(fragment)
    .replace(
      'void main()',
      'vec4 bolt(vec2 p,vec3 tint,float brightness,float customTint,float facets,vec4 shape)',
    )
    .replace('gl_FragColor=', 'return ') +
    removeBindings(film)
      .replace('void main()', 'vec4 entrance(vec2 plane, float t, vec3 filmTint)')
      .replace('gl_FragColor=', 'return '),
)
write(
  'lens.glsl',
  removeBindings([optics, edgeResolve, microContrast, cameraMotion, refraction, fractures].join('\n'))
    .replaceAll('widths[i]', 'g.widths4[i].x')
    .replaceAll('textureSize(sceneDepth', 'textureSize(picture')
    .replaceAll(/textureLod\(sceneDepth,([^,]+),0\.\)\.x/g, 'rawDepth($1)')
    .replaceAll('texture2D(picture,', 'frameColor(')
    .replaceAll('textureLod(picture,', 'frameLevel('),
)
// Keep the optical model identical across clients. The Vulkan kernels use
// native 3D storage and trilinear sampling in place of tiled 2D slices.
const section = (s: string, start: string, stop: string) => {
  const a = s.indexOf(start),
    b = s.indexOf(stop, a + start.length)
  if (a < 0 || b <= a) throw Error('Missing shared shader section ' + start)
  return s.slice(a, b)
}
write('fire-resolve.glsl', resolveFire)
write(
  'prelight.glsl',
  section(lightVoxels, 'const vec3 tiles', 'void main()') +
    'vec4 prelight(vec3 p,vec4 stage){' +
    section(lightVoxels, 'float k=stage.z', 'vec2 cell=') +
    section(lightVoxels, 'vec3 dir=sun', 'gl_FragColor=') +
    'return vec4(gas,veil,warm);}',
)
write(
  'march.glsl',
  section(volume, 'const mat3 twist', 'void main()').replace(
    'gl_FragCoord.xy',
    'vec2(gl_GlobalInvocationID.xy)+.5',
  ),
)
// Compile a separate SPIR-V module to keep the baseline path valid on
// Vulkan 1.1 devices with no ray query support.
const rayBin = resolve(folder, 'trace.frag.spv')
execFileSync(
  tool('glslangValidator'),
  [
    '-V',
    '--target-env',
    'vulkan1.2',
    '--glsl-version',
    '460',
    '-DRAY_QUERY=1',
    '-I' + folder,
    '-I' + resolve('native/shaders'),
    '-o',
    rayBin,
    'native/shaders/world.frag',
  ],
  { stdio: 'inherit' },
)
execFileSync(tool('spirv-val'), ['--target-env', 'vulkan1.2', rayBin], { stdio: 'inherit' })
const programs = effectPrograms()
for (const [name, text] of programs) write(name, text)
for (const source of [
  ...readdirSync('native/shaders').filter((n) => /\.(frag|vert|comp)$/.test(n)),
  ...programs.keys(),
]) {
  const bin = resolve(folder, source + '.spv')
  execFileSync(
    tool('glslangValidator'),
    [
      '-V',
      '--target-env',
      'vulkan1.1',
      '-I' + folder,
      '-I' + resolve('native/shaders'),
      '-o',
      bin,
      programs.has(source) ? resolve(folder, source) : 'native/shaders/' + source,
    ],
    { stdio: 'inherit' },
  )
  execFileSync(tool('spirv-val'), ['--target-env', 'vulkan1.1', bin], { stdio: 'inherit' })
}
