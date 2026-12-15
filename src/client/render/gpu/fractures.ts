import * as THREE from 'three'
import { alive, type Pilot } from '../../../shared/types.js'

// The field renders from the selected cockpit. Never carry a hit between
// cameras, into the round break or onto a freshly spawned pilot.
export class Visor {
  readonly state = new THREE.Vector3()
  private owner = ''
  private count = 0
  private watching = false
  update(viewer: Pilot, dt: number, playing: boolean, reduced: boolean) {
    const intact = alive(viewer)
    if (!playing || this.owner !== viewer.id || intact) {
      this.owner = viewer.id
      this.watching = playing && intact
      this.state.set(0, 0, 0)
      return
    }
    if (!this.watching) return
    if (!this.state.x) {
      this.count++
      this.state.y = (this.count * 13) % 61
    }
    this.state.x = reduced ? 1 : Math.min(1, this.state.x + Math.max(dt, 0.001) * 6.2)
    this.state.z = reduced ? 0 : 1
  }
}

// Evaluate two impact fans directly in the display pass. Each principal
// fissure wanders through angular strata. Only some of the transverse
// fractures span a sector. The angular index wraps at the atan seam.
// R and G describe optical extinction and the bright side of the bevel.
export const fractures = `
  uniform vec3 visor;
  float paneJag(float x){return abs(fract(x)-.5)-.25;}
  vec2 splinter(vec2 p,float pixel,float seed,float reach,inout vec2 refractionOffset){
    float radius=max(length(p),.0001);
    float angle=atan(p.y,p.x+.000001)*.15915494309+.5;
    float depth=log2(radius+.003);
    float wav=paneJag(depth*1.8+seed)*.25+paneJag(radius*18.)*.059+paneJag(radius*66.)*.010;
    float spoke=angle*21.+seed+wav;
    float idx=floor(spoke);
    vec2 id=vec2(mod(idx,21.),seed);
    float grain=hashFog(id);
    float lengthLimit=.103+reach*grain*grain*1.66;
    float d=fract(spoke)-.19-.58*hashFog(id+5.);
    d+=paneJag(depth*3.6+grain*7.)*.116+paneJag(radius*141.)*.005;
    float scale=radius*.2992;
    float edge=d*scale;
    float width=max(.00072,pixel*.9);
    float line=(1.-smoothstep(lengthLimit*.68,lengthLimit,radius));
    float bend=hashFog(id+2.);
    // Interrupted cross-links between adjacent primary cracks.
    float cell=(depth+.23*paneJag(spoke+bend)+.12*paneJag(spoke*3.))*2.65+grain*5.4;
    float layer=floor(cell);
    float shard=hashFog(id+vec2(layer,11.));
    float arc=(fract(cell)-.17-.64*shard)*radius*.26;
    float web=step(.42,shard)*(1.-smoothstep(.042,.33*reach,radius));
    float fork=(d-(.22+.68*bend)*paneJag(depth*1.9+grain))*scale;
    float branch=step(.22,bend)*(1.-smoothstep(.14,.26,abs(d)))*line;
    vec3 gap=vec3(edge,arc,fork);
    vec3 fade=vec3(line,.89*web,.59*branch);
    vec3 stroke=vec3(1.4,.83,.68)*width;
    vec3 dark=(1.-smoothstep(stroke*.1,stroke*1.6,abs(gap)))*fade;
    vec3 spark=(1.-smoothstep(vec3(0.),stroke*1.28,abs(gap-stroke*.71)))*fade;
    float bevel=max(spark.x,max(spark.y,spark.z));
    float shade=max(dark.x,max(dark.y,dark.z));
    float frost=1.-smoothstep(.001,.039,radius);
    float intact=1.-smoothstep(.13,1.25,radius);
    vec2 offset=vec2(.5-grain,bend-.5)*sign(edge);
    offset+=vec2(shard-.5,hashFog(id+layer)-.5)*web;
    float strength=(1.-smoothstep(.8,1.,radius/max(.004,visor.x*1.8*reach)));
    refractionOffset+=strength*offset*(.002+.009*intact)*visor.z*(.6*line+web);
    float highlight=.42+.48*bend+.56*frost;
    return strength*vec2(shade*.83+.11*frost,bevel*highlight+.48*frost*frost+.045*web);
  }
  vec2 brokenGlass(inout vec2 uv){
    if(visor.x==0.)return vec2(0.);
    vec2 size=vec2(textureSize(picture,0)),ratio=vec2(size.x/size.y,1.);
    vec2 p=uv;
    if(mod(visor.y,2.)<1.)p.x=1.-p.x;
    float height=.56+.17*hashFog(visor.yy);
    vec2 delta=vec2(0.);
    vec2 marks=splinter((p-vec2(.206,height))*ratio,1./size.y,visor.y,1.,delta);
    marks+=splinter((p-vec2(.973,.168))*ratio,1./size.y,visor.y+3.74,.56,delta);
    float vignette=smoothstep(.19,.49,dot(p-.5,p-.5));
    marks.x+=.28*vignette;
    uv=clamp(uv+delta/ratio,.5/size,1.-.5/size);
    return marks;
  }
  vec3 silverEdge(vec3 color,vec2 marks){
    return color*(1.-min(.84,marks.x))+vec3(.73,.9,1.)*marks.y;
  }
`
