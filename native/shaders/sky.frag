#version 450
#extension GL_GOOGLE_include_directive : require
#include "view.glsl"
#include "panorama.glsl"
layout(location=0) in vec2 uv;
layout(location=0) out vec4 target;
void main(){
  if(g.wind.x>.5){
    vec2 scale=vec2(min(1.,g.wind.y),min(1.,1./g.wind.y));
    target=vec4(texture(sky,(uv-.5)*scale+.5).rgb,g.rangeAndTime.y);
    return;
  }
  vec3 ray=normalize(mat3(g.cameraWorld)*(g.inverseLens*vec4(uv*2.-1.,1.,1.)).xyz);
  if(m.pass.x>=3.){
    int slot=int(m.pass.x)-3;
    vec4 at=g.gateInv[slot]*vec4(uv*2.-1.,-1.,1.);
    ray=normalize(at.xyz/at.w-g.gateWorld[slot][3].xyz);
  }
  vec3 c=landscapeColor(ray,0.);
  float dotSun=max(0.,dot(ray,g.sunDir.xyz));
  float disk=smoothstep(.999897,.999948,dotSun);
  if(nightSky)c+=nightLights(ray,g.sunDir.xyz,1.43);
  else if(eclipseSky)c=eclipseLight(c,ray,g.sunDir.xyz);
  else if(duskSky)c+=duskLight(dotSun);
  else c+=g.sunlight.rgb*(pow(dotSun,9.)*.064+pow(dotSun,127.)*.22+pow(dotSun,1650.)*.64+disk*7.5);
  target=vec4(c,g.rangeAndTime.y);
}

