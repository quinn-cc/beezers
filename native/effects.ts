import * as spray from '../src/client/render/gpu/spray.js'
import * as doors from '../src/client/render/gpu/doors.js'
import * as flares from '../src/client/render/gpu/flares.js'
import * as beams from '../src/client/render/gpu/beams.js'
import * as embers from '../src/client/render/gpu/embers.js'
import * as rings from '../src/client/render/gpu/rings.js'
import * as shield from '../src/client/render/gpu/shield.js'
import * as prints from '../src/client/render/gpu/prints.js'
import * as wind from '../src/client/render/gpu/wind.js'
import { flameSurface } from '../src/client/render/blast.js'
import { shellMaterial, flakeMaterial } from '../src/client/render/incineration.js'

// Build independent Vulkan programs from the effects' existing GLSL.
// In particular, gl_FragDepth for rays should never disable early depth
// rejection on the rest of the world. Use quads for point primitives so
// the native client also works on devices without largePoints.
const smoke = {
  vertex: `
 varying vec4 haze;
 varying vec2 local;
 void main(){
   vec4 p=viewMatrix*vec4(instanceMatrix[3].xyz,1.);
   float angle=instanceMatrix[2].z;
   float c=cos(angle),s=sin(angle);
   float width=instanceMatrix[0].x;
   p.xy+=mat2(c,s,-s,c)*position.xy*width;
   float a=(1.-smoothstep(.12,1.,instanceMatrix[1].y))*smoothstep(.18,max(.58,width*.51),-p.z)*instanceMatrix[3].w;
   haze=instanceColor*vec4(1.,1.,1.,a*m.color.a);
   local=uv;
   gl_Position=a<.002?vec4(2.,2.,2.,1.):projectionMatrix*p;
 }`,
  fragment: `
 varying vec4 haze;
 varying vec2 local;
 void main(){
   gl_FragColor=texture(effectImage,local)*haze;
 }`,
}
const base = `#version 450
#extension GL_GOOGLE_include_directive : require
#include "view.glsl"
#define PROJECTED_DEPTH(p) (toDevice(p).z/(p).w)
layout(set=1,binding=0) uniform sampler2D effectImage;
#define projectionMatrix inverse(g.inverseLens)
#define viewMatrix inverse(g.cameraWorld)
#define cameraPosition g.eye.xyz
#define texture2D texture
`
const inputs = `
layout(location=0) in vec3 quadVertex;
layout(location=1) in vec3 normal;
layout(location=2) in vec2 uv;
layout(location=3) in vec4 pigment;
layout(location=4) in mat4 instanceMatrix;
layout(location=8) in vec4 instanceColor;
layout(location=9) in vec4 attributes;
`
type Source = { vertex: string; fragment: string } | { vertexShader: string; fragmentShader: string }
const table: [Source, string?][] = [
  [beams],
  [embers, '#define seconds m.emission.x'],
  [rings, '#define clock m.emission.x'],
  [prints, '#define seconds m.emission.x\n#define written m.emission.y\n#define soil m.color.rgb'],
  [flameSurface(), '#define swirl effectImage'],
  [smoke],
  [shellMaterial(), '#define seconds m.emission.x\n#define energy m.emission.y\n#define push m.color.xyz'],
  [
    flakeMaterial(),
    '#define seconds m.emission.x\n#define energy m.emission.y\n#define push m.color.xyz\n#define launch instanceMatrix[3]\n#define drift instanceMatrix[1]',
  ],
  [
    wind,
    '#define time m.emission.x\n#define lens m.emission.y\n#define sun g.sunDir.xyz\n#define arena g.terrain.xy\n#define roofs effectImage',
  ],
  [flares],
  [doors],
  [spray, '#define uSprayTime m.emission.x'],
  [shield],
]
export function effectPrograms() {
  const result = new Map<string, string>()
  for (const [i, [src, parameters = '']] of table.entries()) {
    const id = i + 9,
      points = id === 16 || id === 17
    const channels = new Map<string, number>()
    const stage = (body: string, vertex: boolean) => {
      const transformed = body
        .replaceAll(/\blocation\b/g, 'markPosition')
        .replace(/^\s*(?:uniform |attribute |#include <).*$/gm, '')
        .replace(/\bvarying\s+(\w+)\s+([^;]+);/g, (_, type: string, names: string) =>
          names
            .split(',')
            .map((k) => {
              const key = k.trim()
              if (!channels.has(key)) channels.set(key, channels.size)
              return (
                'layout(location=' +
                channels.get(key) +
                ') ' +
                (vertex ? 'out' : 'in') +
                ' ' +
                type +
                ' ' +
                key +
                ';'
              )
            })
            .join('\n'),
        )
        .replace(/void main\s*\(\s*\)/, 'void effect()')
        .replaceAll('gl_FragColor', 'target')
        .replaceAll('gl_PointSize', 'pixelsAcross')
        .replaceAll('gl_PointCoord', 'spriteUV')
        .replaceAll('#if PETAL', 'if(m.emission.z>1.5){')
        .replaceAll('#elif SNOW', '}else if(m.emission.z>.5){')
        .replaceAll('#else', '}else{')
        .replaceAll('#endif', '}')
      const solid = id === 15
      let text = base + parameters + '\n'
      if (vertex) {
        text += inputs
        if (solid) text += '#define color pigment.xyz\n'
        text += points
          ? '#define position instanceMatrix[0].xyz\nlayout(location=12) out vec2 spriteUV;\nfloat pixelsAcross=0.;\n'
          : '#define position quadVertex\n'
        text +=
          '#define modelViewMatrix ' +
          (solid
            ? '(viewMatrix*instanceMatrix)'
            : id === 16
              ? '(viewMatrix*mat4(vec4(1.,0.,0.,0.),vec4(0.,1.,0.,0.),vec4(0.,0.,1.,0.),vec4(instanceMatrix[2].xyz,1.)))'
              : 'viewMatrix') +
          '\n'
        text += transformed + '\nvoid main(){effect();'
        if (points)
          text +=
            'gl_Position.xy+=quadVertex.xy*2.*pixelsAcross*gl_Position.w/g.options.zw;spriteUV=vec2(uv.x,1.-uv.y);'
        text += 'gl_Position=toDevice(gl_Position);'
        if (id === 12) text += 'gl_Position.z*=1.000018;'
      } else {
        if (points) text += 'layout(location=12) in vec2 spriteUV;\n'
        text += 'layout(location=0) out vec4 target;\n' + transformed + '\nvoid main(){'
        if (id === 9) text += 'if(gl_FrontFacing)discard;'
        text += 'effect();'
        if (solid) text += 'target.a=1./gl_FragCoord.w;'
      }
      result.set('effect' + id + (vertex ? '.vert' : '.frag'), text + '}\n')
    }
    stage('vertex' in src ? src.vertex : src.vertexShader, true)
    stage('fragment' in src ? src.fragment : src.fragmentShader, false)
  }
  return result
}
