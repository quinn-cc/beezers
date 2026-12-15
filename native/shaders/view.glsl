layout(set=0,binding=0,std140) uniform Camera {
  mat4 clip, invClip, previousClip, light[2], cameraWorld, inverseLens;
  vec4 eye, sunDir, sunlight, zenith, mist, panorama;
  vec4 options, lens, phase, glass, terrain, wild, paving, rangeAndTime, fx, wind;
  vec4 fronts[6], tints[6], widths4[6], reserved[2];
  vec4 lamps[192];
  vec4 gasOptions, spare[3], litPhases[4], fire, queries;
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
vec4 toDevice(vec4 projected) {
  // Preserve our shared camera convention in scene and HUD code.
  return vec4(projected.x,-projected.y,.5*(projected.z+projected.w),projected.w);
}
vec2 bottomUp(vec2 p) { return vec2(p.x,1.-p.y); }

