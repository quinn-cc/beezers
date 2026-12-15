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

  // Each lens has an independent shadow profile and a broad low beam.
  // The pitched and banked model basis steers the spill, hot spot and hood.
  float headRadiance(int i,int side,vec3 p,out vec3 lightDir){
    float handed=side==0?-1.:1.;
    vec3 axis=uBeamDir[i].xyz;
    vec3 lateral=uLensSpan[i].xyz;
    vec3 src=uLamps[i].xyz+handed*lateral*uLensSpan[i].w;
    vec3 d=p-src;
    float f=dot(d,axis);
    if(f<=.045||f>=58.)return 0.;
    float x=dot(d,lateral),y=dot(d,cross(lateral,axis));
    if(abs(x)>.42+.87*f||y>.68+.21*f||y<-1.3-.55*f)return 0.;
    float d2=dot(d,d);
    lightDir=-d*inversesqrt(max(.001,d2));
    float away=x-handed*.059*f;
    float h=y+.087*f;
    vec2 uv=vec2(away/(.41+.352*f),h/(.32+.174*f));
    float cutoff=1.-smoothstep(.095+.014*f,.53+.119*f,y+.045*f);
    float radius=dot(uv,uv);
    float spill=exp(-.41*radius)*.36;
    float hot=exp(-1.46*radius);
    float flux=(spill+hot)*cutoff+.092*exp(-.17*radius);
    float horizon=1.-smoothstep(31.,58.,f);
    float shade=beamTransmission(2*i+side,x,f);
    return 31.*uLamps[i].w*flux*horizon*shade/(1.+.016*d2);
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
