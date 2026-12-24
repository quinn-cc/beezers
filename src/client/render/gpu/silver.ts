import * as T from 'three'
import { panoramaShader, type Sky } from '../sky.js'
import type { WindowViews } from './glass.js'

// Both clients sample the same undistorted view of the courtyard. The
// shallow lip catches light only along the edges of the silvered panes.
export const silver = `
vec3 silveredPane(vec3 n,vec3 viewDir,vec2 p,vec4 live){
  vec3 ray=reflect(-viewDir,n);
  vec3 skyColor=landscapeColor(ray,1.25);
  vec3 field=mix(vec3(.014,.013,.033),vec3(.128,.083,.092),smoothstep(-.57,.01,ray.y));
  vec3 fallback=mix(field,skyColor,smoothstep(-.065,.074,ray.y));
  vec3 image=mix(fallback,live.rgb,live.a);
  float rim=min(min(p.x,1.-p.x),p.y);
  float width=max(.001,fwidth(rim));
  float bevel=1.-smoothstep(.006,.014+width,abs(rim-.032));
  float edge=smoothstep(0.,.025+width,rim);
  float vignette=.87+.13*smoothstep(.03,.46,p.y);
  vec3 tint=mix(vec3(.82,.96,1.08),vec3(.99,.92,.87),p.y*.37);
  return image*tint*vignette*(.69+.31*edge)+vec3(.005,.013,.027)+
         vec3(.082,.092,.093)*bevel*(1.-smoothstep(.03,.13,width));
}
`

export function mirrorGlass(sky: Sky, views: WindowViews) {
  const material = new T.MeshBasicMaterial()
  material.name = 'Silvered lancets'
  material.onBeforeCompile = (shader) => {
    views.inject(shader)
    sky.inject(shader.uniforms)
    shader.vertexShader =
      'varying vec2 edgeUV;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nedgeUV=uv;')
    shader.fragmentShader =
      panoramaShader +
      silver +
      'varying vec2 edgeUV;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        vec4 live=localReflection(glassView0,glassLens0,glassPlane0,glassFade0,vec2(0.),.32);
        if(live.a==0.)live=localReflection(glassView1,glassLens1,glassPlane1,glassFade1,vec2(0.),.32);
        outgoingLight=silveredPane(normalize(paneFront),normalize(cameraPosition-paneWorld),edgeUV,live);
        #include <opaque_fragment>
      `,
      )
  }
  return material
}
