import { maxReflectedTanks } from './bvh.js'

export const rayQueries = `
  uniform highp sampler2D triangles;
  uniform int worldEnd, instanceCount;
  uniform mat4 inverseModel[${maxReflectedTanks}];
  uniform vec4 modelPaint[${maxReflectedTanks}],modelBounds[${maxReflectedTanks}];

  struct Hit {float distanceAlong; vec3 normal; vec3 albedo;};
  vec4 fetchNode(int key) {
    return texelFetch(triangles,ivec2(key & 1023,key >> 10),0);
  }
  vec3 reciprocal(vec3 d){
    return mix(vec3(-1.),vec3(1.),greaterThanEqual(d,vec3(0.)))/max(abs(d),vec3(1e-7));
  }
  bool intersects(vec3 o,vec3 inv,vec3 a,vec3 b,float farT) {
    vec3 l=(a-o)*inv,h=(b-o)*inv;
    vec3 nearD=min(l,h),farD=max(l,h);
    return max(max(nearD.x,nearD.y),max(nearD.z,0.))<=min(min(farD.x,farD.y),min(farD.z,farT));
  }
  void traceTree(vec3 o,vec3 d,int begin,int end,inout Hit hit) {
    vec3 inverseDirection=reciprocal(d);
    int key=begin;
    // Bounded even with pathological overlapping user geometry.
    for(int iter=0;iter<160;iter++){
      if(key>=end)break;
      vec4 boundsLo=fetchNode(key),boundsHi=fetchNode(key+1);
      if(!intersects(o,inverseDirection,boundsLo.xyz,boundsHi.xyz,hit.distanceAlong)){
        key=int(boundsLo.w);
        continue;
      }
      key+=2;
      int count=int(boundsHi.w);
      for(int t=0;t<count;t++){
        vec4 p=fetchNode(key),a=fetchNode(key+1),b=fetchNode(key+2);
        key+=3;
        vec3 n=cross(a.xyz,b.xyz);
        float det=dot(n,d);
        if(abs(det)<1.e-7)continue;
        vec3 delta=p.xyz-o;
        float distanceAlong=dot(n,delta)/det;
        if(distanceAlong<.022||distanceAlong>=hit.distanceAlong)continue;
        vec3 area=cross(delta,d)/det;
        float u=dot(area,b.xyz),v=-dot(area,a.xyz);
        if(u<-.000002||v<-.000002||u+v>1.000002)continue;
        hit=Hit(distanceAlong,normalize(det>0.?-n:n),vec3(p.w,a.w,b.w));
      }
    }
  }
  Hit traceScene(vec3 o,vec3 d,float range){
    Hit nearest=Hit(range,vec3(0.),vec3(0.));
    traceTree(o,d,0,worldEnd,nearest);
    for(int i=0;i<instanceCount;i++){
      // World-space broad phase before a matrix transform or atlas lookup.
      // Distances on the normalized world ray survive the inverse transform.
      vec4 sphere=modelBounds[i];
      vec3 delta=sphere.xyz-o;
      vec3 closest=delta-d*clamp(dot(delta,d),0.,nearest.distanceAlong);
      if(dot(closest,closest)>sphere.w)continue;
      mat4 inv=inverseModel[i];
      vec3 q=(inv*vec4(o,1.)).xyz,r=mat3(inv)*d;
      vec4 paint=modelPaint[i];
      int key=int(paint.w);
      vec4 a=fetchNode(key);
      if(!intersects(q,reciprocal(r),a.xyz,fetchNode(key+1).xyz,nearest.distanceAlong))continue;
      float old=nearest.distanceAlong;
      traceTree(q,r,key,int(a.w),nearest);
      if(nearest.distanceAlong<old){
        nearest.normal=normalize(transpose(mat3(inv))*nearest.normal);
        if(nearest.albedo.r<0.)nearest.albedo=paint.rgb;
      }
    }
    return nearest;
  }
`
