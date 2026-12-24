#version 450
#extension GL_GOOGLE_include_directive : require
#include "view.glsl"
#include "panorama.glsl"
#include "silver.glsl"
layout(set=0,binding=16) uniform sampler2D exitViews;
layout(location=0) in vec2 tex;
layout(location=1) in vec3 world;
layout(location=2) in vec3 N;
layout(location=0) out vec4 target;

vec3 getGate(vec2 coord,float tile){
  vec2 offset=vec2(mod(tile,2.),floor(tile*.5));
  vec2 inset=1./vec2(textureSize(exitViews,0));
  float scale=g.gateInfo.y>.5?1.:.5;
  return textureLod(exitViews,(offset+clamp(bottomUp(coord),inset,1.-inset))*scale,0.).rgb;
}
#include "gate-lens.glsl"

void main(){
  float depth=max(.01,dot(g.eye.xyz-world,g.cameraWorld[2].xyz));
  if(int(m.response.w)==22){
    vec3 n=normalize(N);
    vec4 live=vec4(0.);
    int slot=int(g.gateInfo.z)-1;
    if(slot>=0){
      // The mirror plane bisects the real eye and its reflected image.
      mat4 reflected=g.gateWorld[slot];
      vec3 center=(reflected[3].xyz+g.eye.xyz)*.5;
      if(dot(-reflected[2].xyz,n)>.999 && abs(dot(center-world,n))<.14){
        vec4 q=g.gateClip[slot]*vec4(world,1.);
        vec2 uv=q.xy/q.w*.5+.5;
        vec2 margin=min(uv,1.-uv);
        float fade=g.gateInfo.w*smoothstep(0.,.03,min(margin.x,margin.y));
        if(fade>0.)live=vec4(getGate(uv,float(slot)),fade);
      }
    }
    vec3 color=silveredPane(n,normalize(g.eye.xyz-world),tex,live);
    target=vec4(mix(color,g.mist.rgb,smoothstep(g.mist.w,g.zenith.w,depth)),depth);
  }else target=vec4(gateColor(tex,m.emission,m.color.rgb),depth);
}
