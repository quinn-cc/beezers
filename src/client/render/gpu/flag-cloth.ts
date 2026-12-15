// Model a fabric strip as a chain of equal length links along the warp.
// Integrating unit tangents keeps the fly hem from stretching as it folds.
// Both shadow and colour passes run the same deformation on the GPU.
export const links = 12
export const pennantWave = `
  vec3 foldTangent(float u,float v,float t,float slope){
    float phase=7.5*u-4.7*t+.88*v+.48*sin(1.53*t-3.1*u);
    float side=.57*sin(phase)+.21*sin(2.06*phase-1.21*v+.9)
        +.145*sin(15.4*u+2.92*v-7.91*t)+.22*sin(2.85*v+1.67*t);
    float loft=(.47+.97*u)*slope+.145*sin(phase-.78)+.11*u*sin(2.88*t+2.4*v)
        +.08*sin(2.*phase+1.4*v);
    return normalize(vec3(side,loft,1.));
  }
  vec3 pennantPoint(vec2 st,vec4 state,out vec3 sheetNormal){
    float u=st.x,v=st.y,w=state.x,h=state.y,t=state.z,slope=state.w;
    vec3 p=vec3(0.,h*(v-1.),0.);
    float slices=u*${links}.;
    for(int i=0;i<${links};i++){
      float fraction=clamp(slices-float(i),0.,1.);
      if(fraction<=0.)break;
      p+=(w/${links}.)*fraction*foldTangent((float(i)+.5)/${links}.,v,t,slope);
    }
    vec3 du=foldTangent(u,v,t,slope);
    vec3 dv=vec3(u*(.22*cos(2.85*v+1.67*t)+.18*cos(7.5*u-4.7*t+.88*v)),1.,
                    .09*u*sin(6.97*u+2.4*v-4.7*t));
    sheetNormal=normalize(cross(du,dv));
    return p;
  }
`

// Exported GLBs sample the same link angles for their morph targets.
export function clothPoint(u: number, v: number, w: number, h: number, t: number, slope: number) {
  let x = 0,
    y = h * (v - 1),
    z = 0
  for (let i = 0; i < links && i < u * links; i++) {
    const q = (i + 0.5) / links
    const a = 7.5 * q - 4.7 * t + 0.88 * v + 0.48 * Math.sin(1.53 * t - 3.1 * q)
    const side =
      0.57 * Math.sin(a) +
      0.21 * Math.sin(2.06 * a - 1.21 * v + 0.9) +
      0.145 * Math.sin(15.4 * q + 2.92 * v - 7.91 * t) +
      0.22 * Math.sin(2.85 * v + 1.67 * t)
    const lift =
      (0.47 + 0.97 * q) * slope +
      0.145 * Math.sin(a - 0.78) +
      0.11 * q * Math.sin(2.88 * t + 2.4 * v) +
      0.08 * Math.sin(2 * a + 1.4 * v)
    const ds = (w * Math.min(1, u * links - i)) / (links * Math.hypot(side, lift, 1))
    x += ds * side
    y += ds * lift
    z += ds
  }
  return { x, y, z }
}
export function clothSlope(t: number, speed: number, vertical: number) {
  const gust = 0.09 * Math.sin(0.97 * t) + 0.06 * Math.cos(1.89 * t)
  return (-0.315 + gust) / (1 + 0.21 * Math.abs(speed)) - 1.18 * Math.tanh(vertical / 13)
}
export function windHeading(p: { x: number; z: number }, t: number) {
  return (
    1.18 + 0.275 * Math.sin(0.63 * t + p.x * 0.019 - p.z * 0.017) + 0.143 * Math.sin(1.71 * t + p.z * 0.083)
  )
}

// Closed form underdamped spring. The trailing edge briefly overshoots
// on touchdown and settles identically at different refresh rates.
export class FabricResponse {
  private rate = 0
  private previous?: number
  slope = 0
  sample(t: number, goal: number) {
    const dt = t - (this.previous ?? -1e4)
    this.previous = t
    if (dt < 0 || dt > 0.4) {
      this.rate = 0
      return (this.slope = goal)
    }
    const x = this.slope - goal,
      v = this.rate,
      y = (v + 9 * x) / 14,
      d = Math.exp(-9 * dt)
    const c = Math.cos(14 * dt),
      s = Math.sin(14 * dt)
    this.slope = goal + d * (c * x + s * y)
    this.rate = d * (v * c - (9 * y + 14 * x) * s)
    return this.slope
  }
}
