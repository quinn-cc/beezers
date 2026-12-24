#pragma once
#include "renderer.hpp"
namespace sky {
// Audio is owned by the same environment as the renderer. Clips are
// decoded and converted once, before the callback begins.
class Mixer {
  static constexpr int hz = 48000;
  static constexpr int callbackFrames = 512;
  struct Lowpass {
    float c0 = 1, c1 = 0, d1 = 0, d2 = 0;
    float lp1[2]{}, lp2[2]{};
    void tune(float cutoff);
    float apply(float sample, int channel);
  };
  // Surrounding sounds share one time-varying stereo delay. Cockpit
  // sounds and the phase hum go straight to the master.
  struct Phase {
    Lowpass filter;
    std::array<std::array<float, 2>, 1024> ring{};
    size_t cursor = 0;
    double seconds = 0;
    float amount = 0;
    bool enabled = false;
    void mix(float* out, const float* world, int frames, float slew);
  } phase;
  struct Voice {
    const float* data = nullptr;
    uint32_t length = 0;
    uint64_t started = 0;
    double cursor = 0;
    float rate = 1, left = 1, right = 1, wet = 0, priority = 0;
    int space = 0;
    bool spatial = false;
    float a[2]{}, b[2]{};
    double lag[2]{};
    // The three cockpit layers use the same loaded clips and low-pass
    // state as world voices. No allocation occurs inside the callback.
    bool layered = false;
    double wrap = 0, start = 0;
    float ramp = 0, envelope = 0, increment = 0;
    int remain = 0, fade = 0;
    Lowpass filter;
  };
  SDL_AudioDeviceID device = 0;
  std::array<std::vector<float>, 128> clips;
  // Always leave a full broadcast's worth of direct sound available.
  // Direct voices may also use any of the reflection slots.
  static constexpr size_t directVoices = 256, reflectedVoices = 256;
  static constexpr size_t worldVoices = directVoices + reflectedVoices;
  std::array<Voice, worldVoices + 3> voices{};
  uint64_t sequence = 0;
  float master = 0, level = 0, b0 = 0, b1 = 0, a1 = 0, a2 = 0, slew = 0;
  int room = 0;
  bool active = false;
  static void callback(void*, Uint8*, int);
  void mix(float*, int);

 public:
  Mixer(float cutoff, float seconds);
  Mixer(const Mixer&) = delete;
  ~Mixer();
  uint32_t played = 0, loaded = 0, returns = 0;
  std::atomic<float> peak{}, meter{};
  std::atomic<uint32_t> filtered{}, loopFrames{};
  uint32_t layers = 0;
  void stopLayer(uint32_t);
  bool layer(uint32_t, uint32_t, float, float, float, float, float, float, float, float);
  std::string backend;
  void load(uint32_t, Bytes);
  void listen(float volume, int space, bool clear, bool zoned = false);
  bool play(uint32_t, float, float, int, float, float, float, float, int, float = -1);
};
}  // namespace sky
