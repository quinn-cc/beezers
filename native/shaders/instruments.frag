#version 450
#extension GL_GOOGLE_include_directive : require
#include "view.glsl"
#include "menus.glsl"
layout(set=0,binding=5) uniform sampler2D labels;
layout(location=0) in vec2 local;
layout(location=1) flat in vec4 tint;
layout(location=2) flat in vec4 clip;
layout(location=3) flat in vec4 params;
layout(location=4) flat in vec4 limits;
layout(location=5) in vec2 mapPoint;
layout(location=0) out vec4 target;

void main(){
  if(params.x==4.){target=tint;return;}
  vec2 point=gl_FragCoord.xy;
  if(any(lessThan(point,clip.xy)) || any(greaterThanEqual(point,clip.zw)))discard;
  vec4 c=tint;
  if(params.x==1.){
    if(params.w>0. && any(greaterThan(abs(mapPoint),params.zw)))discard;
    vec2 d=abs(local)-limits.xy;
    float edge=params.z!=0.?length(vec2(max(d.x,0.),local.y))-limits.y:max(d.x,d.y);
    float coverage=clamp(.5-edge,0.,min(params.y,1.));
    c.a*=coverage;
    if(params.w<0.) {
      float shadow=(1.-c.a)*.48*(1.-smoothstep(0.,-params.w+.55,edge));
      c.rgb=(c.rgb*c.a+vec3(.027,.094,.075)*shadow)/max(c.a+shadow,1e-4);
      c.a+=shadow;
    }
  }else if(params.x==2.){
    float d=length(local)-limits.x;
    if(limits.y>0.)d=abs(d)-.5*limits.y;
    c.a*=clamp(.5-d,0.,1.);
  }else if(params.x==3.) {
    c*=texelFetch(labels,ivec2(local),0);
  }
  if(c.a<=0.)discard;
  // Composition over a premultiplied panel is affine in the underlying
  // color. Blending two already-composited colors keeps menus on top.
  target=vec4(withPanel(c.rgb,point*g.reserved[1].xy),c.a);
}
