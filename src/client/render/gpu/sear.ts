// Heat belonging to a rigid fragment, shared by the two PBR renderers.
// Use the unskinned position and joint number, so the cooling fronts cling
// to the original surfaces while individual links and body parts tumble.
export const searVertex = `
  vec3 heatPoint(vec3 rest,float part){
    return rest+vec3(2.173,5.349,1.913)*part;
  }
`
export const searFragment = `
  float slagHash(vec3 cell){
    vec3 a=fract(cell*vec3(.1031,.11369,.13787));
    a+=dot(a,a.yzx+19.19);
    return fract((a.x+a.y)*a.z);
  }
  float slagNoise(vec3 p){
    vec3 i=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    vec3 x=vec3(1.,0.,0.),y=x.zxy,z=x.yzx;
    return mix(
      mix(mix(slagHash(i),slagHash(i+x),f.x),mix(slagHash(i+y),slagHash(i+x+y),f.x),f.y),
      mix(mix(slagHash(i+z),slagHash(i+x+z),f.x),mix(slagHash(i+y+z),slagHash(i+x+y+z),f.x),f.y),f.z);
  }
  vec3 hotMetal(vec3 paint,vec3 rest,float grazing,float heat){
    // Cool islands of lacquer between irregular patches of exposed alloy.
    // Suppress subpixel veins first as pieces recede.
    vec3 p=rest*1.72;
    float footprint=max(length(dFdx(p)),length(dFdy(p)));
    float fine=1.-smoothstep(.09,.39,footprint);
    float grain=slagNoise(p*8.17);
    float detail=slagNoise(p*3.31+grain*.56);
    float field=slagNoise(p+vec3(.48,.27,.65)*(detail-.5));
    float scale=.76*field+.12+.55*(detail-.5)+.42*fine*(grain-.5);
    float edge=grazing*grazing;
    float heatField=scale+.081*edge+.25*(heat-1.);
    float seam=abs(heatField-.618);
    float fineEdge=(1.-smoothstep(.0,.128,seam))*fine;
    float charred=smoothstep(.27,.53,scale+.06*edge);
    float exposed=smoothstep(.372,.749,heatField);
    float hot=clamp(.81*exposed+.17*smoothstep(.56,.97,heatField)+.15*fineEdge+.19*edge,0.,1.);
    float power=heat*hot;
    vec3 oxide=mix(paint,paint*vec3(.25,.185,.155),charred);
    vec3 coal=vec3(1.,.048,.002);
    vec3 amber=vec3(1.,.312,.027);
    vec3 alloy=mix(coal,amber,smoothstep(.34,.91,power));
    alloy=mix(alloy,vec3(1.,.715,.22),smoothstep(.75,1.,power));
    float radiance=power*power*(1.84+5.52*power*power);
    return oxide*(1.-.53*power)+alloy*radiance;
  }
`
