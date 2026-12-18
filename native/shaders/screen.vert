#version 450
layout(location=0) out vec2 uv;
void main(){
  vec2 p=vec2((gl_VertexIndex<<1)&2,gl_VertexIndex&2);
  uv=vec2(p.x,1.-p.y);
  gl_Position=vec4(2.*p-1.,0.,1.);
}

