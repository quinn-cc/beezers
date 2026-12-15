// A fragment of a knocked-out vehicle belongs to one rigid assembly.
// Its posed matrices follow the draw's first instance in this frame's buffer.
struct Instance { mat4 matrix; vec4 paint,detail; };
layout(set=0,binding=14,std430) readonly buffer Poses { Instance actors[]; };
bool rigidPiece(){return (int(m.pass.y)&128)!=0;}
mat4 pose(mat4 root,float assembly){
  if(rigidPiece())return actors[gl_InstanceIndex+1+int(assembly)].matrix;
  return root;
}
