// The HDR world and the fallback renderer share the same projector,
// beam cutoff, roof visibility and angular occlusion calculations.
export const headPairs = 6
export const roofLimit = 12
export const profileSize = 96
export const lightFloats = 4 + (2 * roofLimit + 3 * headPairs) * 4 + headPairs * 2 * profileSize

export const lampHeader = `
  uniform vec4 uHeadState;
  uniform vec4 uCeiling[${roofLimit}],uRoofAxes[${roofLimit}];
  uniform vec4 uLamps[${headPairs}],uBeamDir[${headPairs}],uLensSpan[${headPairs}];
  uniform highp sampler2D uBeamProfile;
  float blockerDistance(int row,int index){
    return texelFetch(uBeamProfile,ivec2(index,row),0).r;
  }
`
export const lampFunctions = `
  // A roof blocks direct moonlight, the sky probe and distant haze. The
  // transition starts at the tunnel mouth. Lights under the roof remain on.
  float outdoorLight(vec3 p){
    float cover=0.;
    for(int i=0;i<int(uHeadState.y);i++){
      vec4 roof=uCeiling[i],axes=uRoofAxes[i];
      vec2 delta=p.xz-roof.xy;
      if(p.y>axes.z+.15)continue;
      vec2 local=abs(vec2(dot(delta,axes.xy),dot(delta,vec2(-axes.y,axes.x))));
      vec2 inside=roof.zw-local;
      cover=max(cover,smoothstep(.0,axes.w,min(inside.x,inside.y)));
    }
    return 1.-cover;
  }

  float beamTransmission(int row,float across,float along){
    float sampleAt=clamp((.5+.5*across/max(.002,along))*${profileSize}.-.5,0.,${profileSize - 1}.);
    int cell=int(sampleAt);
    float a=blockerDistance(row,cell);
    float b=blockerDistance(row,min(cell+1,${profileSize - 1}));
    vec2 lit=1.-smoothstep(vec2(.09+.009*along),vec2(.245+.024*along),along-vec2(a,b));
    return mix(lit.x,lit.y,fract(sampleAt));
  }

  // Offset the axes slightly on full-width hulls. Co-located lenses
  // converge into a single spotlight with compensated brightness.
  float headRadiance(int i,int side,vec3 p,out vec3 lightDir){
    float handed=side==0?-1.:1.;
    vec3 axis=uBeamDir[i].xyz;
    vec3 lateral=uLensSpan[i].xyz;
    vec3 src=uLamps[i].xyz+handed*lateral*uLensSpan[i].w;
    vec3 d=p-src;
    float f=dot(d,axis);
    if(f<=.045||f>=58.)return 0.;
    float x=dot(d,lateral),y=dot(d,cross(lateral,axis));
    float separation=smoothstep(.04,.92,uLensSpan[i].w);
    vec2 fromAxis=vec2(x-handed*.045*separation*f,y+.105*f);
    // Finite aperture, a bright central cone and a feathered penumbra.
    vec2 projected=fromAxis/(vec2(.23,.18)+vec2(.294,.237)*f);
    float radius2=dot(projected,projected);
    if(radius2>3.24)return 0.;
    float d2=dot(d,d);
    lightDir=-d*inversesqrt(max(.001,d2));
    float cone=1.-smoothstep(.38,1.2,radius2);
    float core=1.-smoothstep(.025,.57,radius2);
    float spill=.112*(1.-smoothstep(.18,3.24,radius2));
    float flux=(.92*cone+.68*core+spill)*mix(.71,1.,separation);
    float horizon=1.-smoothstep(34.,58.,f);
    float shade=beamTransmission(2*i+side,x,f);
    return 36.*uLamps[i].w*flux*horizon*shade/(1.+.016*d2);
  }
  const vec3 beamTint=vec3(1.,.858,.626);
`

export const headLighting = `
 #if defined(RE_Direct)
 for(int i=0;i<int(uHeadState.x);i++){
   vec3 toPoint=headPoint-uLamps[i].xyz;
   if(dot(toPoint,toPoint)>4100.)continue;
   for(int side=0;side<2;side++){
     vec3 incoming;
     float power=headRadiance(i,side,headPoint,incoming);
     if(power<.0001)continue;
     directLight.color=power*beamTint;
     directLight.direction=mat3(viewMatrix)*incoming;
     directLight.visible=true;
     RE_Direct(directLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
   }
 }
 #endif
`
