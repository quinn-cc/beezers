#version 450
#extension GL_GOOGLE_include_directive : require
#include "view.glsl"
layout(set=0,binding=16) uniform sampler2D exitViews;
layout(location=0) in vec2 tex;
layout(location=1) in vec3 world;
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
  target=vec4(gateColor(tex,m.emission,m.color.rgb),depth);
}
