// Shared by the native world shader and Three's ground material. The
// derivative footprint removes subpixel capillaries before they can alias.
// The broad shapes stay at rest against the banks as the wind passes.
export const wakeLimit = 8
// The web lighting pass reconstructs smooth normals from depth. Reapply
// the wind here so reflected tanks and buildings move with the same waves.
export const swell = `
vec2 waveSlope(vec2 xz,float t,float detail,out vec4 phase){
  vec2 swell=sin(vec2(dot(xz,vec2(.64,.58)),dot(xz,vec2(-.38,.849)))+vec2(.89,-1.04)*t);
  phase=vec4(dot(xz,vec2(1.69,.71)),dot(xz,vec2(-.47,2.55)),
             dot(xz,vec2(3.73,5.29)),dot(xz,vec2(-8.24,4.62)));
  phase+=t*vec4(1.78,-2.15,3.36,-3.76);
  phase.xy+=.67*swell;
  phase.zw+=sin(phase.xy)*.91+.38*swell.yx;
  vec4 slope=cos(phase)*vec4(.029,.021,.018*detail,.015*detail);
  vec2 n=vec2(dot(slope,vec4(.922,-.18,.577,-.872)),dot(slope,vec4(.387,.983,.817,.49)));
  n+=detail*vec2(.009,.012)*sin(phase.wz*1.76+phase.zy*.78+vec2(5.4,1.6)*t);
  return n;
}
`
export const river =
  swell +
  `
uniform vec4 uWakeShape[${wakeLimit}];
uniform vec4 uWakeMotion[${wakeLimit}];
uniform int uWakeCount;
uniform float uTideTime;

vec3 riverBed(vec2 xz,vec2 coverage,vec3 grit,vec3 rock,vec2 roughBed,float footprint,
              inout vec3 base,inout float rough,inout float ao,out float weight){
  vec2 bank=clamp(coverage,0.,1.);
  float silt=clamp(.56*grit.g+.24*rock.r+.20*grit.r,0.,1.);
  float dapple=dot(grit,vec3(.23,.56,.21))+.16*rock.g;
  float edge=(dapple-.31)*.51+.21*roughBed.x;
  float wet=smoothstep(.008,.405,bank.r-edge*.35*smoothstep(.0,.14,bank.r));
  float mud=smoothstep(.005,.45,bank.g-edge*.52*smoothstep(.0,.14,bank.g));
  float tideMark=.5+.23*sin(.48*xz.x+.97*xz.y)+.135*cos(1.25*xz.x-1.14*xz.y)+.11*sin(1.92*xz.x+.83*xz.y);
  float puddle=smoothstep(.51,.77,bank.g*.69-.78*dapple+.49*tideMark+.09*roughBed.y);
  float damp=smoothstep(.001,.096,max(bank.x,bank.y));
  vec3 clay=mix(vec3(.045,.021,.009),vec3(.23,.116,.052),clamp(.09+1.57*dapple+.28*roughBed.x,0.,1.));
  vec3 gravel=mix(vec3(.105,.082,.051),vec3(.58,.48,.308),min(1.,1.5*silt+.4*rock.b));
  base=mix(base,mix(gravel,clay,mud)*(.72+.28*ao),damp);
  base*=(1.-.29*mud*puddle)*(1.+mud*.67*(.5-tideMark));
  rough=mix(rough,mix(.73,.127,mud*(.26+.74*puddle)),damp);
  weight=mud;
  vec3 bedNormal=normalize(vec3(roughBed.x*.82,1.,-roughBed.y*.82));
  if(wet<.001)return bedNormal;
  float t=uTideTime;
  float detail=1.-smoothstep(.076,.62,footprint);
  float micro=1.-smoothstep(.015,.13,footprint);
  vec4 phase;
  vec2 n=waveSlope(xz,t,detail,phase);
  n+=micro*(.034*roughBed+vec2(.012,-.008)*sin(phase.w*1.73+.54*phase.z+6.4*t));
  float foam=0.;
  for(int i=0;i<uWakeCount;i++){
    vec4 shape=uWakeShape[i];
    vec4 moving=uWakeMotion[i];
    vec2 delta=xz-shape.xy;
    if(dot(delta,delta)>625.)continue;
    vec2 side=vec2(-shape.w,shape.z);
    float along=dot(delta,shape.zw);
    float across=dot(delta,side);
    float after=moving.y-along;
    float distanceBack=max(after,0.);
    float turbulence=sin(2.24*along+1.18*across+t*6.63)*.093+
         cos(5.71*across+2.17*along-t*3.81)*.061;
    float spread=moving.z+.29*distanceBack+turbulence;
    float front=length(vec2(max(0.,abs(across)-moving.z),max(0.,-after)));
    float rim=exp(-6.5*abs(front-.29))*(1.-smoothstep(-.13,.23,after));
    float fan=abs(across)-spread;
    float fade=(1.-smoothstep(2.,20.,distanceBack))*smoothstep(-.1,.52,after);
    float ridge=exp(-abs(fan)*1.42)*fade;
    float churn=exp(-abs(abs(across)-moving.z)*1.83)*fade;
    float ring=cos(fan*6.9+distanceBack*.14+moving.w+turbulence*1.84);
    float cut=moving.x*(ridge*.31*ring+rim*.21+churn*.18*(dapple-.26));
    n+=cut*(side*sign(across)+.32*shape.zw)+shape.zw*rim*.21*moving.x;
    float bubbles=.66+.18*sin(phase.y*1.98+phase.w)+.16*sin(phase.z*2.49-.34*t)+dapple*.52;
    foam+=moving.x*(ridge*(.53+.44*ring)+.58*churn+1.12*rim)*bubbles;
  }
  n*=mix(.43,1.,detail)*smoothstep(.01,.57,bank.r);
  vec2 refractBands=sin(phase.xz*1.3+sin(phase.wy)+n*4.3);
  float shafts=pow(max(0.,1.-abs(refractBands.x+refractBands.y)),8.)*detail;
  float column=smoothstep(.078,1.,bank.x+.22*(silt-.23));
  vec3 transmit=mix(vec3(.57,.81,.73),vec3(.037,.33,.35),column);
  vec3 bed=mix(gravel,clay,mud)*transmit*(.96+.35*shafts+.44*(grit.g-rock.r));
  bed+=vec3(.005,.057,.069)*column;
  float lip=(1.-smoothstep(.015,.21,abs(bank.r-.23+.29*edge+.063*sin(phase.z))))*.39;
  foam=smoothstep(.02,1.26,foam+lip)*clamp(.54+2.12*dapple+.24*sin(phase.w),.14,1.28);
  base=mix(base,mix(bed,vec3(.77,.93,.97),min(1.,foam)),wet);
  rough=mix(rough,.106+.056*(1.-detail)+.24*foam,wet);
  ao=mix(ao,1.,wet*.76);
  weight=max(wet,mud);
  return normalize(mix(bedNormal,vec3(n.x,1.,n.y),wet));
}
`
