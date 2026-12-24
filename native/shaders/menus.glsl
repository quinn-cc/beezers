// Menus and the native instrument pass use the same premultiplied surface.
// The transparent HUD is painted at the top and bottom entirely on the GPU.
layout(set=0,binding=15) uniform sampler2D menus;
// A five-tap cubic filter keeps thin strokes intact when the UI surface
// is magnified. Use the single native sample when there is no scaling.
vec4 readMenu(vec2 uv) {
  vec2 extent=vec2(textureSize(menus,0));
  if (extent.x<2. || extent.x>=g.options.z-.5) return textureLod(menus,uv,0.).bgra;
  vec2 p=uv*extent-.5;
  vec2 f=fract(p), b=floor(p)+.5;
  vec2 w0=-.5*f*(1.-f)*(1.-f);
  vec2 w3=-.5*(1.-f)*f*f;
  vec2 w2=f*(.5+f*(2.-1.5*f));
  vec2 w=1.-w0-w3;
  vec2 mid=(b+w2/w)/extent;
  vec2 lo=(b-1.)/extent, hi=(b+2.)/extent;
  vec4 c=textureLod(menus,mid,0.)*(w.x*w.y)
      + textureLod(menus,vec2(lo.x,mid.y),0.)*(w0.x*w.y)
      + textureLod(menus,vec2(hi.x,mid.y),0.)*(w3.x*w.y)
      + textureLod(menus,vec2(mid.x,lo.y),0.)*(w.x*w0.y)
      + textureLod(menus,vec2(mid.x,hi.y),0.)*(w.x*w3.y);
  c/=w.x+w.y-w.x*w.y;
  float a=clamp(c.a,0.,1.);
  return vec4(clamp(c.bgr,0.,a),a);
}
vec3 withPanel(vec3 under,vec2 point){
  vec4 panel=readMenu(point);
  vec4 fold=g.reserved[0];
  if(all(greaterThanEqual(point,fold.xy))&&all(lessThan(point,fold.zw)))panel=vec4(0.);
  vec4 edge=g.hudStops;
  if(edge.z>0. && textureSize(menus,0).x>1){
    float top=(1.-point.y/edge.z)*edge.x;
    float bottom=((point.y-edge.w)/(1.-edge.w))*edge.y;
    under=mix(under,g.hudTint.rgb,max(0.,max(top,bottom)));
  }
  return under*(1.-panel.a)+panel.rgb;
}
