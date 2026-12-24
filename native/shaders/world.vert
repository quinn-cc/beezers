#version 450
#extension GL_GOOGLE_include_directive : require
#include "view.glsl"
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec2 uv;
layout(location=3) in vec4 color;
layout(location=4) in mat4 instanceMatrix;
layout(location=8) in vec4 instanceColor;
layout(location=9) in vec4 attributes;
layout(location=0) out vec2 tex;
layout(location=1) out vec3 world;
layout(location=2) out vec3 N;
layout(location=3) out vec4 tint;
layout(location=4) out vec4 detail;
layout(location=5) out vec4 aux;
#include "bolt-vertex.glsl"
#include "cloth.glsl"
#include "pennant.glsl"
#include "pour.glsl"
#include "rigid.glsl"
#include "sear-vertex.glsl"
#include "phantom-vertex.glsl"
void main(){
  int kind=int(m.response.w);
  N=vec3(0.,1.,0.);
  world=vec3(0.);
  tint=instanceColor*color;
  detail=attributes;
  aux=vec4(0.);
  if(kind==5){
    vec3 pigment;
    float power,custom,petals;
    vec4 proj;
    boltVertex(tex,pigment,power,custom,petals,detail,proj);
    tint=vec4(pigment,power);
    aux=vec4(custom,petals,0.,0.);
    gl_Position=toDevice(proj);
    return;
  }
  mat4 transform=pose(instanceMatrix,color.w);
  if(rigidPiece())tint.a=instanceColor.a;
  if(kind==0 && attributes.w>0. && (int(m.pass.y)&256)==0){
    aux=vec4(heatPoint(position,rigidPiece()?color.w:attributes.x),attributes.w);
  }
  vec4 point=transform*vec4(position,1.);
  if(kind==8){
    aux.xyz=pour(position,uv,color.rgb,m.color,m.emission);
    point=instanceMatrix*vec4(aux.xyz,1.);
  }
  if(kind==6){
    tex=position.xy*2.;
  }else tex=uv*m.tile.xy+m.tile.zw;
  vec3 facing=normal;
  if((int(m.pass.y)&256)!=0)point=instanceMatrix*vec4(pennantPoint(uv,attributes,facing),1.);
  if(kind==7){
    vec3 at=hanging(uv,attributes.xyz);
    vec3 across=hanging(uv+vec2(.006,0.),attributes.xyz)-hanging(uv-vec2(.006,0.),attributes.xyz);
    vec3 up=hanging(uv+vec2(0.,.006),attributes.xyz)-hanging(uv-vec2(0.,.006),attributes.xyz);
    facing=normalize(cross(across,up));
    point=instanceMatrix*vec4(at,1.);
    float drop=(1.-uv.y)*(1.-.236*abs(2.*uv.x-1.));
    tex=(vec2(.018+.964*uv.x,.986-.973*drop)+attributes.xy)/vec2(3.,2.);
  }
  if(kind==6)point.xyz=mix(point.xyz,observerWorld()[3].xyz,min(.32,.52/max(.001,length(point.xyz-observerWorld()[3].xyz))));
  world=point.xyz;
  if((int(m.pass.y)&65536)!=0)world=phantomPoint(world,m.emission);
  N=rigidPiece()?mat3(transform)*facing:transpose(inverse(mat3(transform)))*facing;
  mat4 viewClip=m.pass.x>=3. ? g.gateClip[int(m.pass.x)-3] : g.clip;
  gl_Position=toDevice(viewClip*vec4(world,1.));
}

