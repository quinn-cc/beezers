layout(set=0,binding=12) uniform accelerationStructureEXT level;
layout(set=0,binding=13,std430) readonly buffer Surfaces { vec4 faces[]; };

bool blocked(vec3 origin,vec3 direction,float limit){
  rayQueryEXT q;
  rayQueryInitializeEXT(q,level,gl_RayFlagsOpaqueEXT|gl_RayFlagsTerminateOnFirstHitEXT,
                        3,origin,.027,direction,max(.04,limit));
  while(rayQueryProceedEXT(q)){}
  return rayQueryGetIntersectionTypeEXT(q,true)==gl_RayQueryCommittedIntersectionTriangleEXT;
}

vec3 radiance(vec3 origin,vec3 d,float reach,vec3 skyLight){
  rayQueryEXT q;
  rayQueryInitializeEXT(q,level,gl_RayFlagsOpaqueEXT,3,origin,.025,d,reach);
  while(rayQueryProceedEXT(q)){}
  if(rayQueryGetIntersectionTypeEXT(q,true)!=gl_RayQueryCommittedIntersectionTriangleEXT)return skyLight;
  int first=rayQueryGetIntersectionInstanceCustomIndexEXT(q,true);
  int vertex=3*(first+rayQueryGetIntersectionPrimitiveIndexEXT(q,true));
  vec4 a=faces[vertex],b=faces[vertex+1],c=faces[vertex+2];
  vec3 normal=cross(b.xyz-a.xyz,c.xyz-a.xyz);
  normal=normalize(normal*mat3(rayQueryGetIntersectionWorldToObjectEXT(q,true)));
  if(dot(normal,d)>0.)normal=-normal;
  vec3 albedo=vec3(a.w,b.w,c.w);
  if(albedo.r<0.)albedo=g.rayModels[4*rayQueryGetIntersectionInstanceIdEXT(q,true)+3].rgb;
  float t=rayQueryGetIntersectionTEXT(q,true);
  vec3 hit=origin+d*t;
  vec3 indirect=mix(vec3(.29,.225,.17),vec3(.55,.66,.81),.5+.5*normal.y);
  if(g.panorama.w>.5)indirect*=vec3(.055,.091,.153);
  float lambert=max(0.,dot(normal,g.sunDir.xyz));
  if(lambert>.001 && blocked(hit+normal*.034,g.sunDir.xyz,reach))lambert=0.;
  vec3 color=albedo*(indirect+g.sunlight.rgb*(g.sunDir.w*.31831*lambert));
  return mix(color,skyLight,smoothstep(.48*reach,reach,t));
}

vec3 reflectedLight(vec3 o,vec3 d,float rough,float distanceToEye,vec3 environment,bool pane){
  float nearWeight=1.-smoothstep(g.queries.y*.66,g.queries.y,distanceToEye);
  float polished=pane?1.:1.-smoothstep(.19,.56,rough);
  if(g.queries.x<.5||nearWeight*polished<.01)return environment;
  vec3 light=radiance(o,d,g.queries.y,environment);
  // Symmetric, camera-independent cone samples keep rough glints stable
  // when the player stops moving. Only nearby Ultra surfaces need the pair.
  if(g.queries.w>1. && rough>.09 && distanceToEye<44.){
    vec3 tangent=cross(d,vec3(.33,.96,.08));
    vec3 spread=tangent*rough*rough*.108;
    vec3 a=radiance(o,normalize(d+spread),g.queries.y,environment);
    vec3 b=radiance(o,normalize(d-spread),g.queries.y,environment);
    light=mix(light,.5*(a+b),.46*(1.-smoothstep(26.,44.,distanceToEye)));
  }
  return mix(environment,light,nearWeight*polished);
}
