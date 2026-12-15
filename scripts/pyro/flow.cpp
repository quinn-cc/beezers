// Optional offline fluid bake for the SkyTreads renderer. C++17, no external
// libraries. Coordinates are dimensionless art space. The shader applies the
// event's expansion, orientation, drift and time curve during playback.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <vector>

namespace {
constexpr int N = 96, Y = N, Z = N * N, volume = N * N * N;
constexpr int width = 64, frames = 48, substeps = 4;
constexpr float dt = 1.f / ((frames - 1) * substeps);
constexpr float grid = N * .5f;

struct Vec {
    float x, y, z;
    Vec operator+(Vec b) const { return {x+b.x, y+b.y, z+b.z}; }
    Vec operator-(Vec b) const { return {x-b.x, y-b.y, z-b.z}; }
    Vec operator*(float t) const { return {x*t, y*t, z*t}; }
    float square() const { return x*x+y*y+z*z; }
    Vec cross(Vec b) const { return {y*b.z-z*b.y, z*b.x-x*b.z, x*b.y-y*b.x}; }
};
struct Cell {
    Vec v;
    float soot, heat;
    Cell operator+(Cell b) const { return {v+b.v, soot+b.soot, heat+b.heat}; }
    Cell operator-(Cell b) const { return {v-b.v, soot-b.soot, heat-b.heat}; }
    Cell operator*(float t) const { return {v*t, soot*t, heat*t}; }
};
using Field = std::vector<Cell>;
Field gas(volume), pass(volume), nextField(volume);
std::vector<Vec> curl(volume);
std::vector<float> spin(volume), pressure(volume), divergence(volume);
float sat(float x) { return std::clamp(x, 0.f, 1.f); }
float smooth(float x) { x = sat(x); return x*x*(3.f-2.f*x); }
int index(int x, int y, int z) { return x + y*Y + z*Z; }
Vec center(int x, int y, int z) {
    return {(x+.5f)/grid-1.f, (y+.5f)/grid-1.f, (z+.5f)/grid-1.f};
}

struct Lobe {
    Vec at, axis;
    float radius, gain, heat;
};

void initialize() {
    // Overlapping caps start with different temperatures and rise rates.
    // The pressure solve curls the ambient flow back around each plume.
    std::uint32_t state=66573;
    auto random=[&]() {
        state=1664525u*state+1013904223u;
        return static_cast<float>(state>>8)/16777216.f;
    };
    std::array<Lobe,27> caps;
    for (int k=0; k<static_cast<int>(caps.size()); ++k) {
        float angle=k*2.39996f+random()*.48f;
        float v=1.f-1.86f*(k+.45f)/caps.size();
        float h=std::sqrt(1.f-v*v);
        Vec dir={h*std::cos(angle),v,h*std::sin(angle)};
        float rad=.146f+.162f*random();
        float offset=.54f+random()*.12f-rad*.91f;
        caps[k]={dir*offset,dir,rad,.87f+1.83f*random(),.36f+random()*.97f};
    }
    #pragma omp parallel for schedule(static)
    for (int z=1;z<N-1;z++) for (int y=1;y<N-1;y++) for (int x=1;x<N-1;x++) {
        const int i=index(x,y,z);
        Vec p=center(x,y,z);
        float radius=std::sqrt(p.square());
        if (radius>.94f) continue;
        float waves=std::sin(p.x*17.f+std::cos(p.z*14.f))*std::sin(p.y*12.f+p.z*11.f)
                    +.42f*std::cos(p.y*32.f-p.x*19.f)*std::cos(34.f*p.z);
        float d=smooth((.48f+.062f*waves-radius)*7.1f);
        float e=d*(1.18f+.34f*waves-.4f*p.y);
        Vec velocity={.27f*std::sin(19.f*p.z+p.y*9.f), .15f+.31f*std::cos(p.x*17.f+p.z*16.f),
                     .24f*std::sin(17.f*p.y-p.x*10.f)};
        for (auto cap:caps) {
            float u=(p-cap.at).square()/(cap.radius*cap.radius);
            if (u>5.f) continue;
            const float cloud=smooth((1.105f+.18f*waves-u)*2.1f);
            e=std::max(e,cloud*(cap.heat+.27f*waves));
            d=std::max(d,cloud);
            velocity=velocity+cap.axis*(cap.gain*std::exp(-u*1.47f));
        }
        gas[i]={velocity*smooth((.94f-radius)*5.f),d,e};
    }
}

Cell blend(Cell a, Cell b, float t) { return a+(b-a)*t; }
Cell sample(const Field& f, Vec at) {
    auto coord=[](float p){return std::clamp(p,0.f,N-1.0001f);};
    const float x=coord(at.x),y=coord(at.y),z=coord(at.z);
    const int i=index(int(x),int(y),int(z));
    const float u=x-int(x),v=y-int(y),w=z-int(z);
    auto face=[&](int k){
        return blend(blend(f[k],f[k+1],u),blend(f[k+Y],f[k+Y+1],u),v);
    };
    return blend(face(i),face(i+Z),w);
}

void transport(float t) {
    // Backtrace once, then reverse that step to estimate diffusion. Limit
    // the corrected scalar fields to local extrema to avoid ringing.
    const float step=dt*grid;
    #pragma omp parallel for schedule(static)
    for (int z=1;z<N-1;z++) for (int y=1;y<N-1;y++) for (int x=1;x<N-1;x++) {
        const int i=index(x,y,z);
        Vec at={float(x),float(y),float(z)};
        Vec v=sample(gas,at-gas[i].v*(step*.5f)).v;
        pass[i]=sample(gas,at-v*step);
    }
    #pragma omp parallel for schedule(static)
    for (int z=1;z<N-1;z++) for (int y=1;y<N-1;y++) for (int x=1;x<N-1;x++) {
        const int i=index(x,y,z);
        const Vec at={float(x),float(y),float(z)};
        Cell drift=pass[i];
        const Cell error=gas[i]-sample(pass,at+drift.v*step);
        drift.v=drift.v+error.v*.195f;
        if (drift.soot>.0001f || gas[i].soot>.0001f) {
            float lowD=gas[i].soot,highD=lowD,lowE=gas[i].heat,highE=lowE;
            for (int j:{-1,1,-Y,Y,-Z,Z}) {
                const Cell &n=gas[i+j];
                lowD=std::min(lowD,n.soot); highD=std::max(highD,n.soot);
                lowE=std::min(lowE,n.heat); highE=std::max(highE,n.heat);
            }
            drift.heat=std::clamp(drift.heat+.455f*error.heat,lowE,highE);
            drift.soot=std::clamp(drift.soot+.47f*error.soot,lowD,highD);
        }
        // Cooler entrained air and hot gas have different buoyancy.
        const float heat=drift.heat, ash=drift.soot;
        drift.v.y+=dt*(2.38f*heat-.48f*ash);
        drift.v=drift.v*(1.f-dt*(.89f+t*1.7f));
        drift.heat=std::max(0.f,heat-dt*(.34f*heat+.29f*ash));
        drift.soot=ash*(1.f-dt*(.19f+.62f*t));
        nextField[i]=drift;
    }
    gas.swap(nextField);
}

void stir() {
    // Resolve the rolling edges that would otherwise diffuse away on the
    // coarse grid. Curl and its magnitude are evaluated on the old field.
    #pragma omp parallel for schedule(static)
    for (int z=1;z<N-1;z++) for (int y=1;y<N-1;y++) for (int x=1;x<N-1;x++) {
        const int i=index(x,y,z);
        Vec a=gas[i+1].v-gas[i-1].v;
        Vec b=gas[i+Y].v-gas[i-Y].v;
        Vec c=gas[i+Z].v-gas[i-Z].v;
        curl[i]=Vec{b.z-c.y,c.x-a.z,a.y-b.x}*.5f;
        spin[i]=std::sqrt(curl[i].square());
    }
    #pragma omp parallel for schedule(static)
    for (int z=1;z<N-1;z++) for (int y=1;y<N-1;y++) for (int x=1;x<N-1;x++) {
        const int i=index(x,y,z);
        Vec g={spin[i+1]-spin[i-1],spin[i+Y]-spin[i-Y],spin[i+Z]-spin[i-Z]};
        gas[i].v=gas[i].v+g.cross(curl[i])*(dt*13.f/std::sqrt(.00002f+g.square()));
    }
}

void project(int iterations) {
    #pragma omp parallel for schedule(static)
    for (int z=1;z<N-1;z++) for (int y=1;y<N-1;y++) for (int x=1;x<N-1;x++) {
        const int i=index(x,y,z);
        divergence[i]=.5f*((gas[i+1].v.x-gas[i-1].v.x)+(gas[i+Y].v.y-gas[i-Y].v.y)
                          +(gas[i+Z].v.z-gas[i-Z].v.z));
    }
    // Red-black relaxation never reads from a cell being updated by a
    // different thread. The previous pressure is a useful initial guess.
    #pragma omp parallel
    for(int iter=0;iter<iterations;iter++) for(int phase=0;phase<2;phase++) {
        #pragma omp for schedule(static)
        for (int z=1;z<N-1;z++) for (int y=1;y<N-1;y++)
            for (int x=1+((z+y+phase)&1);x<N-1;x+=2) {
                const int i=index(x,y,z);
                float target=(pressure[i-1]+pressure[i+1]+pressure[i-Y]+pressure[i+Y]
                             +pressure[i-Z]+pressure[i+Z]-divergence[i])/6.f;
                pressure[i]+=1.61f*(target-pressure[i]);
            }
    }
    #pragma omp parallel for schedule(static)
    for (int z=1;z<N-1;z++) for (int y=1;y<N-1;y++) for (int x=1;x<N-1;x++) {
        const int i=index(x,y,z);
        const Vec gradient={pressure[i+1]-pressure[i-1],pressure[i+Y]-pressure[i-Y],
                            pressure[i+Z]-pressure[i-Z]};
        gas[i].v=gas[i].v-gradient*.5f;
    }
}

void save(int frame, std::vector<unsigned char>& data) {
    const int ox=(frame%4)*width,oy=(frame/4%4)*width,oz=(frame/16)*width;
    const float inv=float(N)/width;
    for (int z=1;z<width-1;z++) for(int y=1;y<width-1;y++) for(int x=1;x<width-1;x++) {
        const int k=2*((ox+x)+4*width*((oy+y)+4*width*(oz+z)));
        const Cell p=sample(gas,{(x+.5f)*inv-.5f,(y+.5f)*inv-.5f,(z+.5f)*inv-.5f});
        const int edge=std::min({x,y,z,width-1-x,width-1-y,width-1-z});
        const float fade=smooth(edge/5.f);
        if(!std::isfinite(p.heat+p.soot)) throw std::runtime_error("nonfinite smoke field");
        if (p.soot*fade>.009f) {
            data[k]=static_cast<unsigned char>(sat(p.soot*fade)*255.f+.5f);
            data[k+1]=static_cast<unsigned char>(sat(p.heat*fade/1.6f)*255.f+.5f);
        }
    }
}
} // namespace

int main(int argc,char** argv) {
    if(argc!=2)return 1;
    initialize();
    project(72);
    std::fill(pressure.begin(),pressure.end(),0.f);
    std::vector<unsigned char> output(width*width*width*frames*2);
    for(int k=0;k<frames;k++) {
        if(k>0)for(int i=0;i<substeps;i++){
            transport(float(k)/frames);
            stir();
            project(13);
        }
        save(k,output);
        if(k%8==7)std::cout<<"Baked "<<k+1<<" / "<<frames<<std::endl;
    }
    std::ofstream file(argv[1], std::ios::binary);
    file.write(reinterpret_cast<const char*>(output.data()),output.size());
    return file?0:1;
}
