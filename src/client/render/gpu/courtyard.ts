// Shared by Three and Vulkan. Each quadrant has a wrapped 16-texel
// gutter, so filtering the relief never crosses a brick/soil seam.
export const courtyard = `
vec4 yardRelief(sampler2D atlas,vec2 p,vec2 quadrant){
  vec2 origin=quadrant*.5+vec2(16./576.);
  const float span=256./576.;
  return textureGrad(atlas,origin+span*fract(p),dFdx(p)*span,dFdy(p)*span);
}

vec3 yardSurface(vec2 p,vec3 paths,sampler2D earth,sampler2D brick,sampler2D stone,
                 sampler2D reliefAtlas,bool detailed,out vec2 slope,out float roughness,out float ao){
  vec2 soilUV=p/8.7;
  vec2 brickUV=p/7.5;
  vec2 stoneUV=p/10.;
  vec3 soil=texture(earth,soilUV).rgb;
  vec3 grit=texture(earth,mat2(.74,.67,-.67,.74)*p/21.3).rgb;
  vec3 fired=texture(brick,brickUV).rgb;
  vec3 chalk=texture(stone,stoneUV).rgb;
  float stain=dot(grit,vec3(.36,.57,.07))-.17;
  float track=paths.b;
  float wear=.26*(soil.g-grit.g)+.14*stain;
  float brickMix=smoothstep(.10,.86,paths.r+wear);
  float stoneMix=smoothstep(.08,.89,paths.g+wear);
  float dirt=1.-clamp(stoneMix+brickMix,0.,1.);
  // Windblown dust softens the joints. Dark wheel ruts are damp and smooth.
  vec3 ground=mix(soil,grit,.27)*vec3(.88,.91,.98)*(1.+stain*.46);
  ground*=1.-.54*track;
  vec3 patio=mix(fired*vec3(1.08,.92,.82),chalk,stoneMix/max(.001,stoneMix+brickMix));
  vec3 paint=mix(patio,ground,dirt);
  slope=vec2(0.);
  roughness=.89;
  ao=1.;
  if(detailed){
    vec4 gritDetail=yardRelief(reliefAtlas,soilUV,vec2(0.,0.));
    vec4 brickDetail=yardRelief(reliefAtlas,brickUV,vec2(1.,0.));
    vec4 stoneDetail=yardRelief(reliefAtlas,stoneUV,vec2(0.,1.));
    vec4 r=mix(mix(brickDetail,stoneDetail,stoneMix/max(.001,stoneMix+brickMix)),gritDetail,dirt);
    slope=(r.rg*2.-1.)*(.78-.38*track);
    roughness=clamp(r.b-.42*track,.31,.99);
    ao=r.a;
  }
  return paint;
}
`
