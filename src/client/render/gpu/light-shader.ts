import { lampHeader, lampFunctions } from './lamplight.js'
import { swell } from './river.js'
import { rayQueries } from './rays.js'

export const illumination = `
 uniform sampler2D picture,sceneDepth,solar,clouds;
 uniform float wind;
 uniform sampler2D cover;
 uniform vec2 coverRegion;
 uniform bool hasCover;
 uniform mat4 worldFromView,inverseLens,sunSpace,clipFromWorld;
 uniform vec3 sunDirection,sunTint,floorTint;
 uniform bool shafts,ambient,tracing;
 uniform float density;
 uniform int sampleSteps,contactSteps,specularRays,diffuseRays;
 uniform float rayReach,diffuseReach;
 uniform vec2 pixel;
 #if TRACE
 ${rayQueries}
 #if HEADS
 ${lampHeader}
 ${lampFunctions}
 #endif
 #if SHALLOWS
 ${swell}
 #endif
 #endif
 float noise(vec2 p){
   return fract(52.7361*fract(.0671716*p.x+.0057833*p.y));
 }
 vec3 viewPosition(vec2 uv){
    vec4 q=inverseLens*vec4(uv*2.-1.,texture2D(sceneDepth,uv).x*2.-1.,1.);
    return q.xyz/q.w;
 }
 vec3 viewNormal(vec3 v){
    vec2 x=vec2(pixel.x,0.),y=vec2(0.,pixel.y);
    vec3 a=v-viewPosition(texCoord-x),b=viewPosition(texCoord+x)-v;
    vec3 c=v-viewPosition(texCoord-y),d=viewPosition(texCoord+y)-v;
    vec3 normal=cross(abs(a.z)<abs(b.z)?a:b,abs(c.z)<abs(d.z)?c:d);
    return dot(normal,normal)<1.e-16?vec3(0.,0.,1.):normalize(normal);
 }
 float solarVisibility(vec3 point){
    vec3 s=(sunSpace*vec4(point,1.)).xyz*.5+.5;
    if(any(greaterThan(abs(s.xy-.5),vec2(.5))))return 1.;
    return smoothstep(-.00045,.00015,texture2D(solar,s.xy).r-s.z+.00014);
 }
 // A point and every point on its sunward ray have the same cloud UV.
 float opening(vec3 p){
    vec2 ground=p.xz-p.y*(sunDirection.xz/sunDirection.y);
    vec2 uv=(ground-wind*vec2(.51,.209))/119.;
    return smoothstep(.543,.683,textureLod(clouds,uv,.125).x);
 }
 // Integrate direct sun reaching the view ray, including occlusion by
 // architecture outside the camera's frustum. Jitter hides marching bands.
 vec3 scatter(vec3 origin,vec3 direction,float distanceAlong,float seed){
    float reach=min(201.,distanceAlong);
    float cosine=clamp(dot(direction,sunDirection),0.,1.);
    float phase=.013+.14*pow(cosine,6.)+.64*pow(cosine,30.);
    float total=0.;
    float delta=reach/float(sampleSteps);
    for(int i=0;i<sampleSteps;i++){
       float t=delta*(float(i)+seed);
       vec3 p=origin+t*direction;
       float attenuation=exp(-.006*t-.010*max(0.,p.y));
       total+=solarVisibility(p)*attenuation*(.075+.925*opening(p));
    }
    return sunTint*total*delta*.021*phase*density;
 }
 // Geometric contact shading in view space using a spiral tap pattern.
 float contact(vec3 v,vec3 n,float seed){
    float radius=min(84.,.72/max(.0001,-v.z*pixel.y*inverseLens[1][1]));
    float angle=seed*6.283185;
    vec2 ray=vec2(cos(angle),sin(angle));
    float sum=0.;
    for(int i=0;i<contactSteps;i++){
       float r=(float(i)+.7)/float(contactSteps);
       vec2 uv=texCoord+ray*(2.6+radius*r*r)*pixel;
       ray=mat2(-.7373689,.6754903,-.6754903,-.7373689)*ray;
       vec3 delta=viewPosition(uv)-v;
       float len=length(delta);
       float angle=max(0.,(dot(n,delta)-.018)/max(len,.013)-.10);
       sum+=angle*(1.-smoothstep(.25,2.8,len));
    }
    return clamp(1.-sum*(1.764/float(contactSteps)),.48,1.);
 }
 #if TRACE
 vec3 reflectedColor(vec3 p,vec3 d,Hit hit){
    vec3 point=p+d*hit.distanceAlong;
    // A full geometric intersection is required. Borrow the shaded result
    // for visible hits, and use the triangle albedo for off-screen hits.
    vec4 clip=clipFromWorld*vec4(point,1.);
    vec2 coord=clip.xy/clip.w*.5+.5;
    if(clip.w>0.&&all(lessThan(abs(coord-.5),vec2(.498)))){
      float z=-viewPosition(coord).z;
      if(abs(z-clip.w)<.14+.025*z)return min(texture2D(picture,coord).rgb,vec3(3.));
    }
    float illumination=max(0.,dot(sunDirection,hit.normal))*solarVisibility(point+hit.normal*.17);
    return hit.albedo*(vec3(.68,.76,.87)+1.14*sunTint*illumination);
 }
 void secondary(vec3 p,vec3 n,vec3 d,float lengthAlong,float roughness,float seed,inout vec4 light){
    vec3 origin=p+n*(.031+.00038*lengthAlong);
    float facing=clamp(dot(n,-d),0.,1.);
    float falloff=1.-smoothstep(.52*rayReach,rayReach,lengthAlong);
    vec3 tangent=normalize(cross(n,abs(n.y)>.92?vec3(1,0,0):vec3(0,1,0)));
    vec3 bitangent=cross(n,tangent);
    float twist=noise(gl_FragCoord.yx+17.);
    if(roughness<.63){
       vec3 reflected=reflect(d,n);
       float film=1.-smoothstep(.17,.35,roughness);
       float fresnel=mix(.127+.71*pow(1.-facing,4.),.132+.78*pow(1.-facing,3.2),film);
       float weight=falloff*fresnel*(1.-smoothstep(.16,.89,roughness));
       // Center the glossy lobe on the exact mirror ray. A symmetric
       // low-discrepancy disk limits sparkle when passing a bright wall.
       int count=lengthAlong<.64*rayReach&&roughness>.105&&roughness<.34?specularRays:1;
       vec3 radiance=vec3(0.);
       float opacity=0.;
       for(int j=0;j<count;j++){
          float angle=6.2831853*seed+2.39996323*float(j);
          float radius=sqrt((float(j)+twist)/float(count))*.068*roughness*roughness;
          vec3 axis=cos(angle)*tangent+sin(angle)*bitangent;
          vec3 path=normalize(reflected+axis*radius);
          if(dot(path,n)<.001)path=reflected;
          Hit hit=traceScene(origin,path,rayReach);
          float groundT=path.y<-.001?-origin.y/path.y:1e5;
          if(groundT>.02&&groundT<hit.distanceAlong)hit=Hit(groundT,vec3(0,1,0),floorTint);
          if(hit.distanceAlong<rayReach){
             float k=weight*(1.-smoothstep(.43*rayReach,rayReach,hit.distanceAlong))/float(count);
             radiance+=k*reflectedColor(origin,path,hit);
             opacity+=k;
          }
       }
       light.rgb+=radiance;
       light.a*=1.-opacity*.86;
    }
    if(ambient && lengthAlong<diffuseReach){
       // Stratify the cosine-weighted hemisphere, keeping the sequence
       // deterministic. Per-frame random noise can shimmer in motion.
       // Concentrate the additional bounce where cavity detail can be seen.
       int count=lengthAlong<24.&&light.a<.965?diffuseRays:1;
       float gain=.246*(1.-smoothstep(.71*diffuseReach,diffuseReach,lengthAlong))/float(count);
       float offset=noise(gl_FragCoord.xy+31.3);
       float obscurance=0.;
       for(int j=0;j<count;j++){
          float angle=6.2831853*seed+2.39996323*float(j);
          float u=(offset+float(j))/float(count);
          vec3 diffuse=n*sqrt(1.-u)+sqrt(u)*(cos(angle)*tangent+sin(angle)*bitangent);
          Hit hit=traceScene(origin,diffuse,7.5);
          if(hit.distanceAlong<7.5){
             float k=gain*(1.-smoothstep(.05,7.5,hit.distanceAlong));
             obscurance+=k;
             float brightness=dot(hit.normal,sunDirection);
             if(brightness>.03)light.rgb+=k*.43*hit.albedo*sunTint*brightness*solarVisibility(origin+hit.distanceAlong*diffuse+hit.normal*.15);
          }
       }
       light.a*=1.-obscurance;
    }
 }
 #endif
 void main(){
   // Dense gas is composited in front of this pass. A background with
   // under 1% transmission doesn't need new secondary or atmospheric rays.
   if(hasCover){
      vec2 texel=1./vec2(textureSize(cover,0));
      vec2 uv=clamp(texCoord*coverRegion,texel*.5,coverRegion-.5*texel);
      if(textureLod(cover,uv,0.).a>.99){gl_FragColor=vec4(0.,0.,0.,1.);return;}
   }
   vec3 v=viewPosition(texCoord);
   float len=length(v);
   vec3 origin=worldFromView[3].xyz;
   vec3 d=mat3(worldFromView)*(v/len);
   vec3 p=origin+d*len;
   float seed=noise(gl_FragCoord.xy);
   vec4 result=vec4(0.,0.,0.,1.);
   if(len<610.){
      vec3 localNormal=viewNormal(v);
      vec3 n=mat3(worldFromView)*localNormal;
      // Correct depth quantization at grazing angles on the base plane.
      if(abs(p.y)<.001+.00008*len&&n.y>.83)n=vec3(0.,1.,0.);
      if(ambient&&len<90.)result.a*=mix(contact(v,localNormal,seed),1.,smoothstep(52.,90.,len));
      if(shafts)result.a*=1.-.138*(1.-opening(p))*smoothstep(.0,.24,dot(n,sunDirection))*(1.-smoothstep(170.,390.,len))*density;

      #if TRACE
      if(tracing && len<rayReach){
        float gloss=texture2D(picture,texCoord).a;
        #if SHALLOWS
        if(gloss<.018&&p.y>.012&&p.y<.28&&n.y>.67){
          vec4 phase;
          float detail=1.-smoothstep(9.,34.,len);
          vec2 slope=waveSlope(p.xz,wind,detail,phase)*(.29+.62*detail);
          n=normalize(vec3(slope.x,1.,slope.y));
          gloss=.103;
        }
        #endif
        #if HEADS
        float exposure=outdoorLight(p);
        if(exposure>.01){
          secondary(p,n,d,len,gloss,seed,result);
          result.rgb*=exposure*(uHeadState.z>.5?.055:1.);
        }
        #else
        secondary(p,n,d,len,gloss,seed,result);
        #endif
      }
      #endif
   }
   if(shafts)result.rgb+=scatter(origin,d,len,seed);
   gl_FragColor=result;
 }
`
