#version 450
#extension GL_GOOGLE_include_directive : require
#include "view.glsl"
layout(location=0) in vec3 position;
layout(location=2) in vec2 uv;
layout(location=3) in vec4 color;
#include "rigid.glsl"
layout(location=4) in mat4 model;
layout(location=9) in vec4 attributes;
#include "cloth.glsl"
#include "pennant.glsl"
layout(location=0) out vec2 tex;
void main(){
  tex=uv*m.tile.xy+m.tile.zw;
  vec3 point=int(m.response.w)==7?hanging(uv,attributes.xyz):position;
  vec3 sheetNormal;
  if((int(m.pass.y)&256)!=0)point=pennantPoint(uv,attributes,sheetNormal);
  gl_Position=toDevice(g.light[int(m.pass.x)]*pose(model,color.w)*vec4(point,1.));
}

