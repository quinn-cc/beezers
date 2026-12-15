#version 450
#extension GL_GOOGLE_include_directive : require
#include "view.glsl"
layout(set=1,binding=0) uniform sampler2D albedo;
layout(location=0) in vec2 tex;
void main(){
  if(m.response.z>0. && texture(albedo,tex).a*m.color.a<m.response.z)discard;
}

