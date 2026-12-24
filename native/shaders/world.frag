#version 450
#extension GL_GOOGLE_include_directive : require
#ifdef RAY_QUERY
#extension GL_EXT_ray_query : require
#endif
#include "view.glsl"
#include "shadow-blend.glsl"
#ifdef RAY_QUERY
#include "queries.glsl"
#endif
#include "panorama.glsl"
#include "river.glsl"
#include "courtyard.glsl"
#include "phantom-fragment.glsl"
#include "headlights.glsl"
#include "forge.glsl"
#include "sear-fragment.glsl"
#include "bolt-fragment.glsl"

layout(location=0) in vec2 tex;
layout(location=1) in vec3 world;
layout(location=2) in vec3 N;
layout(location=3) in vec4 tint;
layout(location=4) in vec4 detail;
layout(location=5) in vec4 aux;
layout(location=0) out vec4 target;
layout(set=0,binding=1) uniform sampler2DShadow nearShadow;
layout(set=0,binding=2) uniform sampler2DShadow farShadow;
layout(set=1,binding=0) uniform sampler2D baseMap;
layout(set=1,binding=1) uniform sampler2D normalMap;
layout(set=1,binding=2) uniform sampler2D properties;
layout(set=1,binding=3) uniform sampler2D secondary;
layout(set=1,binding=4) uniform sampler2D surfaceDetail;

float sampleSun(sampler2DShadow map,vec3 p,float radius){
  vec2 t=radius/vec2(textureSize(map,0));
  vec2 a=vec2(t.x,t.y*.61);
  vec2 b=vec2(-a.y,a.x);
  return .25*(texture(map,p+vec3(a,0.))+texture(map,p-vec3(a,0.))+
              texture(map,p+vec3(b,0.))+texture(map,p-vec3(b,0.)));
}
float sunExposure(vec3 n){
  if(g.wind.z>.5)return 1.;
  vec3 near=(g.light[0]*vec4(world+n*.026,1.)).xyz*vec3(.5,-.5,.5)+.5;
  float blend=remoteShadowWeight(near);
  // The raster pass already applies slope bias. The old additional far
  // offset and wide kernel could erase low, narrow casters altogether.
  near.z-=.000018;
  float close=blend<1.?sampleSun(nearShadow,near,.65):1.;
  if(blend<=0.)return close;
  vec3 far=(g.light[1]*vec4(world+n*.078,1.)).xyz*vec3(.5,-.5,.5)+.5;
  far.z-=.000045;
  float remote=mix(1.,sampleSun(farShadow,far,.46),shadowCoverage(far));
  return mix(close,remote,blend);
}

// Derivative TBN for hand-built and exported geometry, including mirrored UVs.
vec3 bump(vec3 n,vec3 point,vec2 p,vec2 slope){
  vec3 dx=dFdx(point),dy=dFdy(point);
  vec2 tx=dFdx(p),ty=dFdy(p);
  vec3 a=cross(dy,n),b=cross(n,dx);
  vec3 tangent=a*tx.x+b*ty.x, binormal=a*tx.y+b*ty.y;
  float gain=inversesqrt(max(1.e-14,max(dot(tangent,tangent),dot(binormal,binormal))));
  return normalize(n+(slope.x*tangent+slope.y*binormal)*gain);
}
float saturate(float v){return clamp(v,0.,1.);}
const float PI=3.14159265359;
vec3 specular(vec3 v,vec3 l,vec3 n,vec3 f0,float rough){
  vec3 h=normalize(l+v);
  float nl=saturate(dot(n,l)),nv=max(.001,dot(n,v)),nh=saturate(dot(n,h));
  float k=(rough+1.)*(rough+1.)*.125;
  float r2=rough*rough;
  float r4=r2*r2;
  float d=nh*nh*(r4-1.)+1.;
  float factor=r4/(PI*max(.0000001,d*d));
  float vis=.25/(mix(nv,1.,k)*mix(nl,1.,k));
  vec3 f=mix(f0,vec3(1.),pow(1.-saturate(dot(h,v)),5.));
  return f*min(32.,vis*factor);
}

void main(){
  int kind=int(m.response.w);
  if(kind==5){target=bolt(tex,tint.rgb,tint.w,aux.x,aux.y,detail);return;}
  if(kind==6){target=entrance(tex,detail.x,tint.rgb);return;}
  mat4 observer=observerWorld();
  vec3 from=observer[3].xyz-world;
  float distanceToEye=length(from);
  float depth=max(.01,dot(from,observer[2].xyz));
  vec3 v=from/max(.001,distanceToEye);
  vec3 n=length(N)>.00001?normalize(N):vec3(0.,1.,0.);
  if(kind==8){target=vec4(forge(aux.xyz,tint.rgb,n,v,tex,m.color,m.emission),depth);return;}
  if(!gl_FrontFacing)n=-n;
  if((int(m.pass.y)&65536)!=0){
    target=phantomColor(tint.rgb,world,n,v,m.emission,m.color.rgb);
    target.rgb=mix(target.rgb,g.mist.rgb,smoothstep(g.mist.w,g.zenith.w,depth));
    return;
  }
  bool transparent=(int(m.pass.y)&3)!=0;
  bool lettered=(int(m.pass.y)&8192)!=0;
  vec4 raw;
  if(lettered && !gl_FrontFacing){
    vec2 silkUV=tex;
    if(abs(silkUV.x-.5)<.395)silkUV.x=1.-silkUV.x;
    raw=textureGrad(baseMap,silkUV,dFdx(tex),dFdy(tex));
  }else raw=texture(baseMap,tex);
  vec4 base=m.color*raw*tint;
  if(base.a<m.response.z)discard;
  float opacity=transparent?base.a:depth;
  float rough=m.response.x,metal=m.response.y,occlusion=1.;
  vec3 normal=n;

  if(kind==2 && (int(m.pass.y)&32768)!=0){
    vec2 slope;
    base.rgb=m.color.rgb*tint.rgb*yardSurface(world.xz,raw.rgb,normalMap,properties,secondary,
      surfaceDetail,textureSize(surfaceDetail,0).x>1,slope,rough,occlusion);
    normal=bump(n,world,world.xz,slope);
  }else if(kind==2){
    vec2 p=(tex-.5)*g.terrain.xy;
    vec2 pc=p/9.3+vec2(.374,.688),pw=p/8.7+vec2(.49,.23);
    vec3 paving=texture(normalMap,pc,.34).rgb;
    vec3 grass=texture(properties,pw,.34).rgb;
    vec3 under=texture(properties,mat2(.8,-.6,.6,.8)*p/24.89).rgb;
    float shape=sin(dot(p,vec2(.15,.08)))+.6*sin(dot(p,vec2(-.09,.25)))+.55*cos(.79*p.y+.63*p.x);
    float road=smoothstep(.31,.69,raw.r+.13*shape+.33*(under.g-grass.g));
    vec3 wild=mix(grass,under,.19)*g.wild.rgb*(.923+.107*shape);
    base.rgb=mix(wild,paving*g.paving.rgb*(1.02+under.r*.11),road)*raw.g;
    vec4 stone=texture(secondary,pc,.65);
    vec4 relief=texture(surfaceDetail,pw,.65);
    float puddle=road*smoothstep(.11,.55,g.terrain.z)*(1.-smoothstep(g.terrain.z-.22,g.terrain.z+.08,
      .59+.15*shape+.25*(under.g-.45)+.28*(paving.r-.35)-.14*(1.-stone.a)));
    vec2 s=mix((relief.xy*2.-1.)*sign(1.-mod(pw,2.)),(stone.xy*2.-1.)*sign(1.-mod(pc,2.)),road);
    normal=bump(n,world,p,s*(1.-puddle*.86));
    rough=mix(mix(relief.b,stone.b,road),.145,puddle);
    occlusion=mix(relief.a,stone.a,road);
    base.rgb*=1.-.31*puddle;
    if(g.terrain.w>.5){
      vec2 footprint=fwidth(p);
      if(max(raw.z,raw.w)>.0005){
        float blendAmount=0.;
        vec3 wetNormal=riverBed(world.xz,raw.zw,grass,paving,s,max(footprint.x,footprint.y),
                                base.rgb,rough,occlusion,blendAmount);
        normal=normalize(mix(normal,wetNormal,blendAmount));
      }
    }
  }else if(kind==0||kind==3||kind==4||kind==7){
    vec4 info=texture(properties,tex,.35);
    vec4 tilt=texture(normalMap,tex,.39);
    vec2 slope=(tilt.rg*2.-1.)*m.emission.w;
    if(kind==4){
      slope*=sign(1.-mod(tex,2.));
      rough=tilt.b;occlusion=tilt.a;
    }else{
      rough*=info.g;metal*=info.b;occlusion=info.r;
    }
    normal=bump(n,world,tex,slope);
  }
  vec3 c=base.rgb;
  float outside=g.headState.y>.5?outdoorLight(world):1.;
  if(kind!=1){
    rough=clamp(rough+.011,.095,1.);
    vec3 sun=g.sunDir.xyz;
    float nl=max(0.,dot(normal,sun));
    vec3 f0=mix(vec3(.039),base.rgb,metal);
    vec3 diffuse=base.rgb*(1.-metal);
    float visibility=nl>0.&&outside>.001?sunExposure(n):0.;
#ifdef RAY_QUERY
    vec3 origin=world+n*.037;
    bool local=g.queries.x>.5 && distanceToEye<g.queries.z;
    if(local){
      float weight=1.-smoothstep(.62*g.queries.z,g.queries.z,distanceToEye);
      if(visibility>.02 && blocked(origin,sun,6.5))visibility*=1.-.78*weight;
      if(blocked(origin,n,1.15))occlusion*=1.-.19*weight;
    }
#endif
    vec3 direct=(diffuse/PI+specular(v,sun,normal,f0,rough))*nl*g.sunlight.rgb*visibility*g.sunDir.w;
    vec3 ambient=mix(vec3(.29,.228,.17),vec3(.54,.64,.765),normal.y*.5+.5);
    if(nightSky)ambient*=vec3(.055,.091,.153);
    else if(duskSky)ambient*=vec3(.58,.68,.84);
    c=ambient*(diffuse+.09*base.rgb)*occlusion+direct;
    if(g.wind.x>.5){
      vec3 rim=normalize(vec3(-2.,3.,6.));
      c+=vec3(.604,.85,1.)*(diffuse/PI+specular(v,rim,normal,f0,rough))*1.38*max(0.,dot(normal,rim));
    }
    if(outside>.001&&(kind==3||metal>.06||rough<.53)){
      vec3 reflected=reflect(-v,normal);
      vec3 env=g.wind.x>.5?textureLod(sky,reflected.xy*.46+.5,rough*6.5+.5).rgb:
                   landscapeColor(reflected,rough*6.75+.12);
      vec3 horizon=mix(g.wild.rgb*.37,g.mist.rgb*.66,smoothstep(-.6,.08,reflected.y));
      if(nightSky)horizon=mix(g.wild.rgb*.009,g.mist.rgb*.51,smoothstep(-.6,.08,reflected.y));
      env=mix(horizon,env,smoothstep(-.07,.1,reflected.y));
#ifdef RAY_QUERY
      // The analytic ripples already spread the lobe. One exact ray
      // retains tiny silhouettes and avoids triple tracing a full river.
      bool riverMirror=kind==2&&g.terrain.w>.5&&raw.b>.34&&rough<.24;
      env=reflectedLight(origin,reflected,riverMirror?.084:rough,distanceToEye,env,kind==3);
#endif
      float angular=pow(1.-saturate(dot(v,normal)),5.);
      c+=env*mix(f0,vec3(1.),angular)*(1.-rough*.68)*occlusion;
      if(kind==3)c=mix(c,env*vec3(.72,.91,1.),.49+.34*angular);
    }
    c*=outside;
    for(int i=0;i<int(g.headState.x);i++){
      vec3 toPoint=world-g.headOrigin[i].xyz;
      if(dot(toPoint,toPoint)>4100.)continue;
      for(int side=0;side<2;side++){
        vec3 l;
        float power=headRadiance(i,side,world,l);
        if(power<.0001)continue;
        float gain=max(0.,dot(l,normal))*power;
        c+=beamTint*(diffuse/PI+specular(v,l,normal,f0,rough))*gain;
      }
    }
    for(int i=0;i<int(g.options.x);i++){
      vec4 lamp=g.lamps[2*i];
      vec3 l=lamp.xyz-world;
      float d2=dot(l,l);
      if(d2>lamp.w*lamp.w)continue;
      vec4 flux=g.lamps[2*i+1];
      l*=inversesqrt(max(.001,d2));
      float atten=1.-d2/(lamp.w*lamp.w);
      float weight=flux.w*atten*atten*max(0.,dot(l,normal))/(1.+d2);
#ifdef RAY_QUERY
      if(local && weight>.03 && d2>.09 && blocked(origin,l,sqrt(d2)-.17))weight*=.12;
#endif
      c+=flux.rgb*(diffuse/PI+specular(v,l,normal,f0,rough))*weight;
    }
  }
  // Cloth and stained glass scatter light through the same dye as the base map.
  c+=m.emission.rgb*(lettered||(int(m.pass.y)&(256|16384))!=0?raw.rgb:vec3(1.));
  if(kind==0 && aux.w>0.)c=hotMetal(c,aux.xyz,1.-saturate(dot(normal,v)),aux.w);
  float fog=outside*smoothstep(g.mist.w,g.zenith.w,depth);
  if(kind!=1||(int(m.pass.y)&2)==0)c=mix(c,g.mist.rgb,fog);
  target=vec4(max(vec3(0.),c),opacity);
}

