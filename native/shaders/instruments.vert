#version 450
#extension GL_GOOGLE_include_directive : require
#include "view.glsl"
layout(location=0) in vec4 ends;
layout(location=1) in vec4 extra;
layout(location=2) in vec4 color;
layout(location=3) in vec4 bounds;
layout(location=4) in vec4 shape;
layout(location=0) out vec2 local;
layout(location=1) flat out vec4 tint;
layout(location=2) flat out vec4 clip;
layout(location=3) flat out vec4 params;
layout(location=4) flat out vec4 limits;
layout(location=5) out vec2 mapPoint;

void main(){
  const int order[6]=int[](0,1,2,2,1,3);
  int i=order[gl_VertexIndex];
  vec2 corner=vec2(i&1,i>>1);
  tint=color;
  clip=bounds;
  params=shape;
  local=mapPoint=vec2(0.);
  limits=vec4(0.);
  vec2 p;
  if(shape.x==0.){
    p=i==0?ends.xy:i==1?ends.zw:i==2?extra.xy:extra.zw;
  }else if(shape.x==1.){
    vec2 delta=ends.zw-ends.xy;
    float len=length(delta);
    vec2 axis=len>1e-5?delta/len:vec2(1.,0.);
    limits.xy=.5*vec2(len,shape.y);
    local=(2.*corner-1.)*(limits.xy+vec2(shape.z!=0.?limits.y:0.,0.)+1.+max(0.,-shape.w));
    p=.5*(ends.xy+ends.zw)+mat2(axis,vec2(-axis.y,axis.x))*local;
    if(shape.w>0.) {
      vec2 d=p-extra.xy;
      mapPoint=vec2(dot(d,extra.zw),dot(d,vec2(-extra.w,extra.z)));
    }
  }else if(shape.x==2.){
    local=(2.*corner-1.)*(ends.z+.5*ends.w+1.);
    limits.xy=ends.zw;
    p=ends.xy+local;
  }else{
    p=ends.xy+corner*ends.zw;
    local=extra.xy+corner*ends.zw;
  }
  // Cursor strips are already normalized to the logical window. This also
  // works over the garage, where there is no instruments canvas.
  gl_Position=vec4(2.*(shape.x==4. ? p : p*g.reserved[1].xy)-1.,0.,1.);
}
