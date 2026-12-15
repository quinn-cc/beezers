// Use the original linear scene for all neighborhood taps. No reprojected
// frame enters the sight picture, so tracers and moving silhouettes cannot
// leave history trails. MSAA is resolved by WebGL before this pass.
export const edgeResolve = `
  uniform bool smoothEdges;
  float luma(vec3 c){return dot(c,vec3(.26,.65,.09));}
  float tone(vec3 c){float v=max(0.,luma(c));return sqrt(v/(.78+v));}
  vec3 antiAlias(vec3 c,vec2 uv){
    vec2 t=1./vec2(textureSize(picture,0));
    vec2 u=vec2(t.x,-t.y);
    float a=tone(texture2D(picture,uv-t).rgb),b=tone(texture2D(picture,uv+u).rgb);
    float d=tone(texture2D(picture,uv-u).rgb),e=tone(texture2D(picture,uv+t).rgb),m=tone(c);
    float lo=min(m,min(min(a,b),min(d,e))),hi=max(m,max(max(a,b),max(d,e)));
    float span=hi-lo;
    if(span<max(.037,.114*hi))return c;
    vec2 tangent=vec2(a+b-d-e,b+e-a-d);
    float gain=1./(min(abs(tangent.x),abs(tangent.y))+.023*(a+b+d+e)+.008);
    vec2 dir=clamp(gain*tangent,vec2(-6.),vec2(6.))*t;
    vec3 narrow=.5*(texture2D(picture,uv-dir/6.).rgb+texture2D(picture,uv+dir/6.).rgb);
    vec3 wide=narrow*.5+.25*(texture2D(picture,uv-dir*.5).rgb+texture2D(picture,uv+dir*.5).rgb);
    float v=tone(wide);
    vec3 estimate=(v<lo||v>hi)?narrow:wide;
    return mix(c,estimate,.89*smoothstep(.032,.129,span));
  }
`
export const microContrast = `
  uniform float clarity;
  // Apply a bounded high pass to low and medium contrast detail only.
  // Protect dark outlines, high-energy sources and specular highlights.
  vec3 sharpen(vec3 value,vec2 uv,float amount){
    vec2 texel=1./vec2(textureSize(picture,0));
    vec2 x=vec2(texel.x,0.),y=vec2(0.,texel.y);
    vec3 a=texture2D(picture,uv+x).rgb,b=texture2D(picture,uv-x).rgb;
    vec3 c=texture2D(picture,uv+y).rgb,d=texture2D(picture,uv-y).rgb;
    vec3 lo=min(min(a,b),min(c,d)),hi=max(max(a,b),max(c,d));
    float gain=amount*(1.-smoothstep(.15,.73,luma(hi-lo)))*(1.-smoothstep(.94,2.,luma(hi)));
    // A two-pixel baseline leaves alternating single-pixel detail alone.
    // Tame the remaining grain with the same four immediate neighbours
    // used for contrast detection, protecting silhouettes and hot lights.
    vec3 broad=(texture2D(picture,uv+x*2.).rgb+texture2D(picture,uv-x*2.).rgb+
                texture2D(picture,uv+y*2.).rgb+texture2D(picture,uv-y*2.).rgb)*.25;
    vec3 correction=clamp(value-broad,vec3(-.073),vec3(.073));
    float soften=.18*smoothstep(.0,.16,amount)*(1.-smoothstep(.21,.57,luma(hi-lo)));
    vec3 base=mix(value,(a+b+c+d)*.25,soften);
    return max(vec3(.0),base+correction*gain*1.15);
  }
`
