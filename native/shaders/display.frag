#version 450
#extension GL_GOOGLE_include_directive : require
#include "view.glsl"
layout(set=0,binding=1) uniform sampler2DShadow sunNear;
layout(set=0,binding=2) uniform sampler2DShadow sunFar;
layout(set=0,binding=3) uniform sampler2D picture;
layout(set=0,binding=5) uniform sampler2D overlay;
layout(set=0,binding=6) uniform sampler2D moltenAir;
layout(set=0,binding=15) uniform sampler2D menus;
layout(location=0) in vec2 coord;
layout(location=0) out vec4 target;
vec4 frameColor(vec2 p){return texture(picture,bottomUp(p));}
vec4 frameLevel(vec2 p,float mip){return textureLod(picture,bottomUp(p),mip);}
float viewDistance(vec2 p){return frameLevel(p,0.).a;}
#define range g.rangeAndTime.xy
float rawDepth(vec2 p){return (1.-range.x/max(viewDistance(p),range.x))/(1.-range.x/range.y);}
#define cameraWorld g.cameraWorld
#define inverseLens g.inverseLens
#define previousClip g.previousClip
#define shutter g.lens.x
#define clarity g.lens.y
#define smoothEdges (g.lens.z>.5)
#define visor g.glass.xyz
#define phaseLens g.phase
#define frontCount int(g.fx.x)
#define tubeCount int(g.fx.w)
#define tubeStart g.tubeStart
#define tubeAxis g.tubeAxis
#define fronts g.fronts
#define tints g.tints
#define ripples g.fx.y
#define waveMotion g.fx.z
#include "lens.glsl"

// Each point in the air looks up through the same shadow cascades as
// the stone and glass. A deterministic start offset hides sample bands.
float sunlightAt(vec3 p) {
  vec3 nearUV=(g.light[0]*vec4(p,1.)).xyz*vec3(.5,-.5,.5)+.5;
  float edge=max(abs(nearUV.x-.5),abs(nearUV.y-.5));
  nearUV.z-=.00002;
  float inner=edge<.498?textureLod(sunNear,nearUV,0.):1.;
  if(edge<.395)return inner;
  vec3 farUV=(g.light[1]*vec4(p,1.)).xyz*vec3(.5,-.5,.5)+.5;
  farUV.z-=.00009;
  float outer=textureLod(sunFar,farUV,0.);
  outer=mix(outer,1.,smoothstep(.45,.499,max(abs(farUV.x-.5),abs(farUV.y-.5))));
  return mix(inner,outer,smoothstep(.395,.493,edge));
}
vec3 lightShafts(vec2 uv,float depth){
  vec3 v=(inverseLens*vec4(uv*2.-1.,1.,1.)).xyz;
  vec3 d=normalize(mat3(cameraWorld)*v);
  vec3 sun=g.sunDir.xyz;
  float alignment=clamp(dot(d,sun),0.,1.);
  float phase=.008+.14*pow(alignment,6.)+.58*pow(alignment,30.);
  float reach=min(195.,depth*length(v));
  int count=int(g.rangeAndTime.z);
  float stepLength=reach/float(count);
  float seed=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  float total=0.;
  vec2 slide=g.eye.w*vec2(.49,.21);
  for(int i=0;i<count;i++){
    float t=stepLength*(float(i)+seed);
    vec3 p=g.eye.xyz+d*t;
    vec2 ground=p.xz-p.y*sun.xz/max(.055,sun.y);
    float gap=smoothstep(.48,.685,fieldFog((ground-slide)/29.));
    float air=exp(-.006*t-.01*max(0.,p.y));
    total+=sunlightAt(p)*air*(.105+.895*gap);
  }
  return g.sunlight.rgb*(.021*total*stepLength*phase);
}
// If hardware queries are off, approximate small contact shadows with
// symmetric depth taps. Suppress silhouettes and distant surfaces.
float surfaceContact(vec2 uv,float z){
  if(z>=95.||z<.02)return 1.;
  vec2 size=vec2(textureSize(picture,0));
  vec2 radius=min(vec2(38.),.54/(z*vec2(inverseLens[0][0],inverseLens[1][1]))*size)/size;
  vec2 axis=vec2(.9,.23);
  float coverage=0.;
  for(int i=0;i<4;i++){
    vec2 d=radius*axis;
    float a=viewDistance(uv+d)-z,b=viewDistance(uv-d)-z;
    float curve=max(0.,-a-b);
    coverage+=smoothstep(.02,.44,curve)*(1.-smoothstep(.65,1.8,max(abs(a),abs(b))));
    axis=mat2(.499,.566,-.566,.499)*axis;
  }
  return 1.-.064*coverage*(1.-smoothstep(48.,95.,z));
}

vec3 film(vec3 rgb){
  rgb=max(vec3(0.),(rgb-vec3(g.panorama.w>.5?.0002:.012))*1.055);
  float top=max(rgb.r,max(rgb.g,rgb.b));
  float wide=max(0.,top-.53);
  float compressed=.53+.47*wide/(.47+wide);
  float gain=top>.53?compressed/top:1.;
  vec3 mapped=rgb*gain;
  float neutral=smoothstep(.08,.6,min(mapped.r,min(mapped.g,mapped.b)));
  mapped=mix(mapped,vec3(compressed),(.055+.34*neutral)*wide/(wide+2.4));
  return max(vec3(.0),mix(vec3(luma(mapped)),mapped,1.045));
}
vec3 bloom(vec2 uv){
  vec2 px=1./vec2(textureSize(picture,0));
  vec3 sum=vec3(0.);
  vec2 spread=vec2(1.68,.345);
  for(int i=0;i<12;i++){
    vec3 light=frameLevel(uv+px*spread,0.).rgb;
    sum+=min(vec3(7.),max(vec3(0.),light-.72));
    spread=mat2(-.82,.758,-.758,-.82)*spread;
  }
  return sum*(1./12.);
}
vec4 readFire(vec2 uv,vec2 offset){
  vec2 span=vec2(textureSize(moltenAir,0));
  vec2 p=clamp(uv*g.fire.zw+offset,vec2(.5),g.fire.zw-.5)/span;
  return textureLod(moltenAir,p,0.);
}
#include "fire-resolve.glsl"
void main(){
  vec2 uv=coord;
  vec2 cracked=brokenGlass(uv);
  vec3 transmission;
  vec3 energy=shell(uv,transmission);
  vec3 fringe=vec3(0.);
  if(phaseLens.x+phaseLens.w>0.)fringe=phaseUV(uv);
  vec3 c=frameLevel(uv,0.).rgb;
  if(smoothEdges)c=antiAlias(c,uv);
  if(clarity>0.)c=sharpen(c,uv,clarity*(smoothEdges?.54:1.));
  if(shutter>0.)c=exposeMotion(c,uv);
  if(g.rangeAndTime.w>.5)c*=surfaceContact(uv,viewDistance(uv));
  if(g.rangeAndTime.z>.5)c+=lightShafts(uv,viewDistance(uv));
  if(g.lens.w>0.)c+=g.lens.w*bloom(uv);
  if(g.fire.x>0.){
    vec2 dims=g.fire.zw,span=vec2(textureSize(moltenAir,0));
    vec2 pos=clamp(uv*dims,vec2(.5),dims-.5)/span;
    vec4 smoke=resolveFire(uv);
    // Radiance is already integrated with extinction in the compute pass.
    c=c*(1.-smoke.a)+smoke.rgb;
    if(g.lens.w>0.){
      vec3 hot=vec3(0.);
      vec2 s=vec2(2.,.32);
      for(int k=0;k<9;k++){
        vec2 tap=clamp(pos+s/span,.5/span,(dims-.5)/span);
        hot+=clamp(textureLod(moltenAir,tap,0.).rgb-.7,vec3(0.),vec3(7.));
        s=mat2(-.91, .82, -.82,-.91)*s;
      }
      c+=g.lens.w*hot/9.;
    }
  }
  c=c*transmission+energy;
  if(phaseLens.x+phaseLens.w>0.)c=phaseLight(c,uv,fringe);
  vec2 radial=uv*2.-1.;
  float dark=1.-.095*smoothstep(.32,1.83,dot(radial,radial));
  if(g.wind.x>.5)c=clamp(c,0.,1.);
  else c=silverEdge(film(c*g.options.y*dark),cracked);
  c=mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));
  vec4 ui=texture(overlay,bottomUp(coord));
  vec2 menuPoint=bottomUp(coord);
  vec4 panel=texture(menus,menuPoint).bgra;
  vec4 fold=g.reserved[0];
  if(all(greaterThanEqual(menuPoint,fold.xy))&&all(lessThan(menuPoint,fold.zw)))panel=vec4(0.);
  if(phaseLens.x+phaseLens.w>0.)c=phaseDisplay(c,coord,fringe);
  vec3 cockpit=c*(1.-ui.a)+ui.rgb;
  // Match the browser HUD's top and bottom tint without repainting a
  // fullscreen gradient in the software panel on every dialog change.
  vec4 edge=g.hudStops;
  if(edge.z>0. && textureSize(menus,0).x>1){
    float top=(1.-menuPoint.y/edge.z)*edge.x;
    float bottom=((menuPoint.y-edge.w)/(1.-edge.w))*edge.y;
    cockpit=mix(cockpit,g.hudTint.rgb,max(0.,max(top,bottom)));
  }
  target=vec4(cockpit*(1.-panel.a)+panel.rgb,1.);
}

