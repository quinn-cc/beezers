layout(set=0,binding=0,std140) uniform Camera {
  mat4 clip, invClip, previousClip, light[2], cameraWorld, inverseLens;
  vec4 eye, sunDir, sunlight, zenith, mist, panorama;
  vec4 options, lens, phase, glass, terrain, wild, paving, rangeAndTime, fx, wind;
  vec4 fronts[6], tints[6], widths4[6], reserved[2];
  vec4 lamps[192];
  vec4 gasOptions, hudTint, hudStops, spare, litPhases[4], fire, queries;
  vec4 rayModels[76];
  vec4 bursts[64], phases[64];
  vec4 tubeStart[4], tubeAxis[4];
  vec4 wakeShape[8], wakeMotion[8];
  vec4 headState, ceiling[12], roofAxes[12];
  vec4 headOrigin[6], headAxis[6], headWidth[6];
  vec4 headDepth[288];
  vec4 gateInfo;
  mat4 gateClip[4], gateInv[4], gateWorld[4];
} g;
layout(push_constant) uniform Surface {
  vec4 color, emission, response, tile, pass;
} m;
mat4 observerWorld(){
  return m.pass.x>=3. ? g.gateWorld[int(m.pass.x)-3] : g.cameraWorld;
}
// Camera and postprocess math stay in the shared projection convention.
// For the main view derive reversed D32 depth directly from eye distance.
// Subtracting the forward depth from one would lose the same distant bits.
vec4 toDevice(vec4 projected) {
  float z;
  if(m.pass.x<2.) z=.5*(projected.w+projected.z); // orthographic sun maps
  else if(m.pass.x>=3.) z=.5*(projected.w-projected.z); // off-axis gate views
  else {
    vec2 clip=g.rangeAndTime.xy;
    z=clip.x*(clip.y-projected.w)/(clip.y-clip.x);
  }
  return vec4(projected.x,-projected.y,z,projected.w);
}
vec2 bottomUp(vec2 p) { return vec2(p.x,1.-p.y); }

