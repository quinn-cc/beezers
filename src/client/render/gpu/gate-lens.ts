// getGate() samples linear RGB from a browser target or a native atlas tile.
// Keep refraction small at the center so the destination stays readable.
export const gateLens = `
vec3 gateColor(vec2 st, vec4 gate, vec3 tint){
  vec2 p=st*2.-1.;
  float rad=length(p), t=gate.w;
  float edge=mix(rad, max(abs(p.x),abs(p.y)),gate.z);
  vec2 n=p/max(rad,.01);
  float f=sin(9.*p.y+2.1*t+sin(4.*p.x-.8*t));
  float b=sin(12.*p.x-1.6*t+1.6*sin(4.*p.y+t));
  float swell=sin(21.*edge-3.4*t+f+b);
  float fringe=smoothstep(.48,1.,edge);
  vec2 drift=(vec2(f,b)*(.003+.007*fringe)+n*swell*(.003+.014*fringe)
             +vec2(-n.y,n.x)*(.018*b+.027*f)*fringe);
  vec2 coord=st+drift;
  if(gate.y<0.)coord.x=1.-coord.x;
  float caustic=.5+.5*sin(37.*edge-3.*t+2.*f+b);
  float ripple=pow(caustic,6.)*(.1+.9*fringe);
  vec3 ice=mix(tint,vec3(.55,1.,1.),.42);
  vec3 scene;
  if(gate.x>.5){
    scene=getGate(coord,gate.x-1.);
    vec2 split=vec2(gate.y*n.x,n.y)*(.001+.005*fringe);
    scene.r=getGate(coord+split,gate.x-1.).r;
    scene.b=getGate(coord-split,gate.x-1.).b;
    scene=mix(scene, scene*ice + tint*.25,.085+.21*fringe);
  }else{
    float clouds=.52+.2*f+.18*b+.1*swell;
    scene=mix(.018*tint, tint*.35+ice*.14,clouds)+ripple*ice*.28;
  }
  float lip=smoothstep(.92,1.,edge+.012*(f+b));
  float filaments=pow(.5+.5*swell,9.)*smoothstep(.68,.97,edge);
  return scene+ice*(.02+.22*ripple+.62*filaments+lip*(1.15+ripple))+
          tint*fringe*(.1+.32*caustic)+vec3(.7,1.,1.)*lip*lip*.52;
}
`
