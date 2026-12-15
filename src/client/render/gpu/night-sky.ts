// Work on a continuous direction, never the wrapped longitude. The same
// landscape and moon direction feed the reflection probe and main camera.
export const moonlight = `
float starHash(vec2 cell){
  vec3 p=fract(cell.xyx*vec3(.1031,.1030,.0973));
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
float nightStars(vec2 p,float footprint,float scale){
  vec2 c=floor(p*scale);
  vec2 uv=fract(p*scale);
  float roll=starHash(c);
  vec2 center=.17+.66*vec2(starHash(c+7.36),starHash(c+16.34));
  vec2 offset=uv-center;
  float radius=mix(.024,.066,starHash(c-5.));
  float sigma=max(radius,min(.28,.53*footprint*scale));
  return smoothstep(.875,.996,roll)*exp(-dot(offset,offset)/(sigma*sigma))*radius*radius/(sigma*sigma);
}
vec3 moonLandscape(vec3 day,vec3 dir,vec3 mist,vec3 zenith){
  float lum=dot(day,vec3(.2126,.7152,.0722));
  float haze=1.-smoothstep(.0,.49,dir.y);
  vec3 fill=mix(zenith,mist,haze*.85);
  vec3 cooled=vec3(.09,.155,.288)*(.018+.235*pow(max(0.,lum),.83));
  return mix(fill,cooled+fill*.23,1.-smoothstep(.04,.61,dir.y));
}
vec3 nightLights(vec3 dir,vec3 axis,float diskGain){
  vec2 uv=dir.xz/(1.+max(0.,dir.y));
  float fp=max(length(dFdx(uv)),length(dFdy(uv)));
  float stars=nightStars(uv,fp,167.)*1.38+nightStars(uv+17.8,fp,317.)*.53;
  stars*=smoothstep(.073,.24,dir.y);
  float r=length(dir-axis);
  float glow=.24*exp(-r*15.)+.071*exp(-r*4.8);
  vec3 east=normalize(cross(axis,vec3(0.,1.,0.)));
  vec2 disc=vec2(dot(dir,east),dot(dir,cross(east,axis)))/.022;
  float lunar=1.-smoothstep(.021-max(.00025,fp*.48),.022+fp*.46,r);
  float ridges=.54*sin(8.*disc.x+2.6*sin(disc.y*4.3))+.31*cos(11.*disc.y-3.7*disc.x)+
               .15*sin(21.*disc.y+15.*disc.x);
  float mare=1.-.45*smoothstep(.11,.47,ridges);
  return vec3(.68,.81,1.)*(stars+glow)+vec3(.98,.965,.872)*lunar*diskGain*mare;
}
`
