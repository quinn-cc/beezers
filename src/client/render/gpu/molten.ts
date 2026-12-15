// seconds, radiant power, model scale and time to reach the surface.
// The sheet stores the support plane gradient, fall distance and seed.
// Positions are relative to the support under the pilot, in world axes.
export const moltenVertex = `
float pourTime(vec4 state){return state.x-max(0.,state.w-.32);}
vec3 pour(vec3 p, vec2 tag, vec3 pigment,vec4 state, vec4 sheet){
  float t=state.x,flow=pourTime(state),size=state.z;
  float fall=max(0.,1.-pow(clamp(t/max(.0001,state.w),0.,1.),2.))*sheet.z;
  if(tag.x<.5){
    // Surface tension draws panel edges inward with a delay at the crown.
    // Neighbouring triangles share coordinates, so welds stay closed.
    float height=p.y-dot(sheet.xy,p.xz);
    vec2 f=p.xz/size;
    float lag=.066*sin(3.1*f.x-1.8*f.y)+.064*cos(4.2*f.y+.8*f.x)+.057*sin(1.3*f.x+1.6*f.y);
    float a=smoothstep(.28+lag,1.34+lag+.069*height,flow);
    float soften=smoothstep(.17,.83,t);
    vec2 bend=vec2(sin(f.y*2.6+p.y*3.4+sheet.w),cos(f.x*3.7-p.y+sheet.w));
    p.xz+=size*soften*(.055+.19*a)*bend;
    p.xz*=1.+.087*sin(a*3.141593)-.37*a*a;
    p.xz-=sheet.xy*.65*a*size;
    // Retain the airborne tank's exact pose until it meets the landing
    // surface. Interpolate into the slope only as the metal collapses.
    p.y=fall+mix(p.y,.038*size+dot(p.xz,sheet.xy),a);
  }else if(tag.x<1.5){
    // The spreading rim travels faster than the last of the centre mass.
    float r=tag.y;
    float growth=smoothstep(.28,1.71,flow+.09*sin(3.*p.x+2.*p.z));
    float scale=.18+.82*sqrt(growth);
    scale*=1.-.58*smoothstep(3.54,4.95,flow);
    p.xz*=scale;
    p.xz-=.47*size*sheet.xy*growth;
    float ripple=sin(r*27.-flow*8.+.8*sin(5.*p.z))*.023;
    float depth=.063+.062*(1.-r*r)+.039*sin(3.14159*growth)+ripple;
    float cap=1.-smoothstep(.8,1.,r);
    p.y=.027+size*depth*cap*smoothstep(.27,.73,flow)*(1.-smoothstep(3.24,4.78,flow))+dot(sheet.xy,p.xz);
  }else{
    // Stretched beads peel off the actual silhouette and fan out on contact.
    float k=tag.x-2.,start=.16+k*.54;
    float a=clamp((flow-start)/(.43+k*.19),0.,1.);
    float wet=smoothstep(0.,.25,a)*(1.-smoothstep(.67,1.,a));
    float h=max(.13,pigment.y-dot(sheet.xy,pigment.xz));
    float settle=smoothstep(.32,1.34,flow);
    vec2 outward=normalize(pigment.xz+vec2(.07,.16));
    vec2 path=pigment.xz*(1.+.087*sin(settle*3.14159)-.37*settle*settle)-sheet.xy*.65*settle*size;
    path+=outward*size*(.025+.21*a*a);
    float radius=size*tag.y*wet;
    float ceiling=h*(1.-settle)+.05;
    float base=ceiling*(1.-smoothstep(0.,.92,a));
    float tip=ceiling*(1.-smoothstep(.27,.98,a));
    float stretch=(tip-base)*.5;
    float y=fall+dot(path,sheet.xy)+.5*(tip+base);
    float bulb=1.-.62*smoothstep(-.55,.82,p.y);
    p=vec3(path.x,y,path.y)+p*vec3(radius*bulb,radius+stretch,radius*bulb);
    p.y=max(p.y,dot(sheet.xy,p.xz)+.045);
  }
  return p;
}
`

// A continuous hot interior remains visible through a slowly cooling crust.
// Use a 3D field in object coordinates so there are no UV seams in the lava.
export const moltenFragment = `
float oreHash(vec3 p){
  vec3 v=fract(p*vec3(.1031,.1099,.1378));
  v+=dot(v,v.zxy+23.47);
  return fract((v.x+v.z)*v.y);
}
float ore(vec3 p){
  vec3 cell=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  const vec3 a=vec3(1.,0.,0.),b=vec3(0.,1.,0.),c=vec3(0.,0.,1.);
  vec4 y=mix(vec4(oreHash(cell),oreHash(cell+b),oreHash(cell+c),oreHash(cell+b+c)),
             vec4(oreHash(cell+a),oreHash(cell+a+b),oreHash(cell+a+c),oreHash(cell+1.)),f.x);
  return mix(mix(y.x,y.y,f.y),mix(y.z,y.w,f.y),f.z);
}
vec3 forge(vec3 p,vec3 base,vec3 n,vec3 v,vec2 tag,vec4 state,vec4 sheet){
  float t=state.x,flow=t-max(0.,state.w-.32);
  bool body=tag.x<.5,pool=tag.x>.5&&tag.x<1.5;
  if(gl_FragCoord.w>1.95)discard;
  vec3 f=p/state.z;
  f.y-=dot(sheet.xy,f.xz);
  if(pool)f.y*=.27;
  f+=vec3(.4*sheet.w,.11*sheet.w,0.);
  float swirl=ore(f*1.27+vec3(.21*t,-.23*t,0.));
  vec3 u=f*(pool?2.17:2.92)+vec3(.44,-.25,.58)*swirl;
  u.y+=t*(pool?.21:.67);
  float grain=ore(u*5.15);
  float rough=ore(u+.23*grain)+.44*ore(u*2.18)+.18*grain+.086*ore(u*13.8);
  float band=abs(rough-.846);
  float vein=1.-smoothstep(.016,.091,band);
  float fissure=1.-smoothstep(.008,.024,band);
  float depth=clamp(.36+.54*swirl-.58*band+.24*grain,0.,1.);
  if(body&&flow>1.09+depth*.74)discard;
  if(pool&&flow>3.46+depth*1.79-tag.y*.24)discard;
  float ignition=body?smoothstep(.015,.315,t+.17*(depth-.68)):1.;
  float rim=pool?smoothstep(.63,1.,tag.y):0.;
  float cooling=smoothstep(1.14,4.51,flow+rim*.99);
  float skin=smoothstep(.12,.39,band+.43*cooling+.18*rim-.03*depth);
  float heat=clamp(.61*depth+.092+.47*vein+.21*fissure+.17*swirl
                     -.69*cooling-.41*skin-.2*rim,0.,1.25);
  if(body)heat+=.34*(1.-smoothstep(.21,.69,t));
  if(pool)heat+=.18*(1.-cooling);
  if(tag.x>1.5)heat=.75+.29*depth;
  float lit=clamp(.42+.58*dot(n,normalize(vec3(.44,.86,.3))),.15,1.);
  float glint=pow(1.-abs(clamp(dot(n,v),-1.,1.)),3.);
  vec3 stone=vec3(.038,.026,.021)*(.54+1.61*grain)*lit+vec3(.056,.062,.069)*glint;
  vec3 lava=vec3(2.85,.071,.002)*smoothstep(.016,.75,heat);
  lava+=vec3(3.38,1.48,.046)*pow(smoothstep(.46,1.08,heat),2.);
  lava+=vec3(3.19,4.4,2.68)*pow(smoothstep(.79,1.33,heat),3.);
  lava+=vec3(1.8,.84,.036)*fissure*(1.-cooling);
  lava+=vec3(.94,.44,.12)*glint*heat;
  if(pool){
    float crest=pow(clamp(.48+.5*sin(13.*length(p.xz)-t*3.9+swirl*11.),0.,1.),11.);
    lava+=vec3(1.28,1.51,1.95)*crest*glint*(1.-cooling)*(.25+.75*grain);
  }
  return mix(base*lit,stone+state.y*lava,ignition);
}
`
