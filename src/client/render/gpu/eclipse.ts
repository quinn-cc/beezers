// Both the Vulkan sky pass and the browser dome use this in direction space.
// The storm wraps across the panorama seam and stays put through a portal.
export const eclipse = `
  float ashCloud(vec2 p) {
    vec2 cell=floor(p);
    vec2 f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(starHash(cell),starHash(cell+vec2(1.,0.)),f.x),
               mix(starHash(cell+vec2(0.,1.)),starHash(cell+1.),f.x),f.y);
  }
  vec3 ashLandscape(vec3 day,vec3 v,vec3 mist,vec3 zenith) {
    float l=sqrt(max(0.,dot(day,vec3(.2126,.7152,.0722))));
    vec2 p=v.xz*5.+v.y*vec2(4.,-18.);
    float smoke=.53*ashCloud(p)+.28*ashCloud(p*2.18+2.73)+
                .13*ashCloud(p*5.1)+.06*ashCloud(p*13.);
    float rim=exp(-abs(v.y-.075)*6.2);
    float embers=smoothstep(.26,.82,smoke+.29*l);
    vec3 low=mix(vec3(.036,.017,.041),vec3(.52,.072,.021),embers);
    vec3 high=zenith+vec3(.073,.037,.081)*smoke;
    vec3 c=mix(high,low,rim);
    c+=vec3(.49,.135,.042)*rim*smoothstep(.68,.98,l)*embers;
    c=mix(c,mist,.64*(1.-smoothstep(-.04,.095,v.y)));
    return c;
  }
  vec3 eclipseLight(vec3 c,vec3 v,vec3 axis) {
    float r=length(v-axis);
    vec3 east=normalize(cross(axis,vec3(0.,1.,0.)));
    vec2 q=vec2(dot(v,east),dot(v,cross(east,axis)));
    // Modulate the outer prominences separately from the sharp lunar limb.
    float rays=ashCloud(q*104.)+.36*ashCloud(q*301.);
    float rim=abs(r-.051);
    float corona=exp(-rim*147.)*(.49+.74*rays)+.28*exp(-r*8.);
    vec3 flare=vec3(1.,.114,.019)*corona+vec3(1.75,.68,.18)*exp(-rim*610.);
    float limb=smoothstep(.050,.0518,r);
    return mix(vec3(.006,.002,.009)+vec3(.09,.009,.001)*pow(min(1.,r/.051),9.),c+flare,limb);
  }
`
