#include "mixer.hpp"

#include <cmath>
#include <memory>
#if defined(__SSE2__)
#include <xmmintrin.h>
#endif

namespace sky {
namespace {
struct DeviceLock {
  SDL_AudioDeviceID id;
  DeviceLock(SDL_AudioDeviceID id) : id(id) { SDL_LockAudioDevice(id); }
  ~DeviceLock() { SDL_UnlockAudioDevice(id); }
};
}  // namespace
Mixer::Mixer(float cutoff, float seconds) {
  require(cutoff > 0 && cutoff < hz * .4 && seconds > 0, "Invalid audio filter");
  if (SDL_InitSubSystem(SDL_INIT_AUDIO) < 0) throw std::runtime_error(SDL_GetError());
  SDL_AudioSpec request{};
  request.freq = hz;
  request.format = AUDIO_F32SYS;
  request.channels = 2;
  request.samples = callbackFrames;
  request.callback = callback;
  request.userdata = this;
  device = SDL_OpenAudioDevice(nullptr, 0, &request, nullptr, 0);
  if (!device) {
    std::string error = SDL_GetError();
    SDL_QuitSubSystem(SDL_INIT_AUDIO);
    throw std::runtime_error(error);
  }
  backend = SDL_GetCurrentAudioDriver();
  // Bilinear-transform Butterworth low pass. Maintain independent delay
  // state on each stereo channel even while the dry path is selected.
  const double k = std::tan(3.141592653589793 * cutoff / hz);
  const double r = 1. / (1. + std::sqrt(2.) * k + k * k);
  b0 = k * k * r;
  b1 = 2 * b0;
  a1 = 2 * (k * k - 1) * r;
  a2 = (1 - std::sqrt(2.) * k + k * k) * r;
  slew = 1 - std::exp(-1.f / (seconds * hz));
}
Mixer::~Mixer() {
  if (device) SDL_CloseAudioDevice(device);
  SDL_QuitSubSystem(SDL_INIT_AUDIO);
}
void Mixer::load(uint32_t id, Bytes encoded) {
  require(id < clips.size() && encoded.size() <= 4 * 1024 * 1024, "Invalid recording");
  // Decode away from the callback. Retire only the voices referencing
  // the replaced clip and swap storage while the device is locked.
  auto replace = [&](std::vector<float>&& data) {
    DeviceLock lock(device);
    auto& previous = clips[id];
    if (!previous.empty()) {
      for (auto& voice : voices)
        if (voice.data == previous.data()) voice = {};
      --loaded;
    }
    previous.swap(data);
    if (!previous.empty()) ++loaded;
  };
  if (encoded.empty()) {
    replace({});
    return;
  }
  SDL_AudioSpec spec{};
  Uint8* raw = nullptr;
  Uint32 bytes = 0;
  auto src = SDL_RWFromConstMem(encoded.data(), int(encoded.size()));
  if (!src || !SDL_LoadWAV_RW(src, 1, &spec, &raw, &bytes)) throw std::runtime_error(SDL_GetError());
  std::unique_ptr<Uint8, decltype(&SDL_FreeWAV)> freeBuffer(raw, SDL_FreeWAV);
  require(spec.freq >= 8000 && spec.freq <= 192000 && spec.channels >= 1 && spec.channels <= 2 && bytes > 0,
          "Unexpected recording format");
  SDL_AudioCVT cv{};
  if (SDL_BuildAudioCVT(&cv, spec.format, spec.channels, spec.freq, AUDIO_F32SYS, 2, hz) < 0)
    throw std::runtime_error(SDL_GetError());
  size_t maxBytes = size_t(cv.len_mult) * bytes;
  require(maxBytes >= bytes && maxBytes <= 48 * 1024 * 1024, "Unexpected conversion size");
  std::vector<float> data((maxBytes + 3) / 4);
  cv.buf = reinterpret_cast<Uint8*>(data.data());
  std::memcpy(cv.buf, raw, bytes);
  cv.len = int(bytes);
  if (cv.needed && SDL_ConvertAudio(&cv) < 0) throw std::runtime_error(SDL_GetError());
  const size_t n = (cv.needed ? cv.len_cvt : bytes) / sizeof(float);
  require(n > 2 && !(n & 1) && n <= data.size() && n <= 2 * hz * 6, "Unexpected recording duration");
  data.resize(n);
  for (auto& x : data) x = std::isfinite(x) ? std::clamp(x, -1.f, 1.f) : 0.f;
  replace(std::move(data));
}
void Mixer::listen(float volume, int space, bool clear, bool zoned) {
  require(volume >= 0 && volume <= 1, "Invalid volume");
  {
    DeviceLock lock(device);
    master = volume;
    room = space;
    if (clear) {
      voices.fill({});
      phase = {};
      level = 0;
    }
    if (zoned && !phase.enabled) phase.filter.tune(620);
    phase.enabled = zoned && volume > 0;
  }
  if (!active) {
    active = true;
    level = master;
    SDL_PauseAudioDevice(device, 0);
  }
}
bool Mixer::play(uint32_t id, float volume, float pan, int space, float rate, float delay, float cutoff,
                 float lag, int order, float rank) {
  if (id >= clips.size() || clips[id].empty() || !active) return false;
  require(volume >= 0 && volume <= 3 && pan >= -1 && pan <= 1 && rate > .02f && rate <= 4,
          "Invalid playback");
  require(delay >= 0 && std::isfinite(delay) && cutoff >= 0 && cutoff <= 22000 && lag >= 0 && lag <= .0015 &&
              order >= -1 && order <= 2 && rank >= -1 && rank < 8,
          "Invalid acoustic path");
  // A valid impact can be more than 514.5 m from the listener. Decline
  // the distant voice instead of ending the match if it reaches the mixer.
  if (delay > 1.5f) return false;
  // Shared client ranks are independent of playback level. Unranked
  // previews come straight from the desktop menus. An echo never gets
  // to replace a direct arrival, even when the parent cue is local.
  if (rank < 0) rank = space < 0 ? 6.f + std::min(1.f, volume) : volume;
  const float priority = rank + (order > 0 ? 0.f : 8.f);
  DeviceLock lock(device);
  Voice* slot = nullptr;
  for (size_t i = order > 0 ? directVoices : 0; i < worldVoices; i++) {
    auto& candidate = voices[i];
    if (!candidate.data) {
      slot = &candidate;
      break;
    }
    if (!slot || candidate.priority < slot->priority ||
        (candidate.priority == slot->priority && candidate.started < slot->started))
      slot = &candidate;
  }
  if (!slot || (slot->data && (priority < slot->priority || (order > 0 && priority == slot->priority))))
    return false;
  Voice& voice = *slot;
  voice = {};
  voice.length = uint32_t(clips[id].size() / 2);
  voice.data = clips[id].data();
  voice.started = ++sequence;
  voice.space = space;
  voice.priority = priority;
  voice.wet = room > 0 && space >= 0 && room != space;
  voice.rate = rate;
  voice.left = volume * .77f * std::sqrt(1 - std::max(0.f, pan));
  voice.right = volume * .77f * std::sqrt(1 + std::min(0.f, pan));
  if (order >= 0) {
    voice.spatial = true;
    voice.cursor = -double(hz) * delay * rate;
    voice.lag[pan > 0 ? 0 : 1] = double(hz) * lag * rate;
    voice.left = volume * .77f * std::sqrt(.5f * (1 - pan));
    voice.right = volume * .77f * std::sqrt(.5f * (1 + pan));
    voice.filter.tune(cutoff);
  }
  if (order > 0)
    returns++;
  else
    played++;
  return true;
}

void Mixer::Lowpass::tune(float cutoff) {
  if (cutoff <= 0) return;
  const double k = std::tan(3.141592653589793 * cutoff / hz);
  const double z = 1. / (1. + std::sqrt(2.) * k + k * k);
  c0 = k * k * z;
  c1 = 2 * c0;
  d1 = 2 * (k * k - 1) * z;
  d2 = (1 - std::sqrt(2.) * k + k * k) * z;
}
float Mixer::Lowpass::apply(float sample, int c) {
  const float x = c0 * sample + lp1[c];
  lp1[c] = c1 * sample + lp2[c] - d1 * x;
  lp2[c] = c0 * sample - d2 * x;
  return x;
}
void Mixer::Phase::mix(float* out, const float* world, int frames, float slew) {
  // Match the two Web Audio delay modulators. Both ears use the same
  // 4–20 ms tap, preserving the direction and arrival order of each ray.
  constexpr double tau = 6.283185307179586;
  for (int i = 0; i < frames; i++) {
    const double delay = hz * (.012 + .006 * std::sin(tau * .87 * seconds) +
                               .002 * std::sin(tau * 3.63 * seconds));
    seconds += 1. / hz;
    if (seconds >= 100.) seconds -= 100.;
    const size_t n = size_t(delay);
    const float fraction = float(delay - n);
    const auto& a = ring[(cursor - n) % ring.size()];
    const auto& b = ring[(cursor - n - 1) % ring.size()];
    amount += (float(enabled) - amount) * slew;
    for (int c = 0; c < 2; c++) {
      const float dry = world[2 * i + c];
      ring[cursor][c] = filter.apply(dry, c);
      const float shifted = a[c] + fraction * (b[c] - a[c]);
      out[2 * i + c] += dry + amount * (.9f * shifted - dry);
    }
    cursor = (cursor + 1) % ring.size();
  }
  if (!enabled && amount < .00003f) *this = {};
}
void Mixer::stopLayer(uint32_t slot) {
  require(slot < 3, "Invalid cockpit layer");
  DeviceLock lock(device);
  auto& v = voices[worldVoices + slot];
  if (!v.data) return;
  const int fade = v.wrap > 0 ? v.fade : hz / 60;
  if (v.remain < 0 || v.remain > fade) v.remain = fade;
  v.increment = -v.envelope / std::max(1, v.remain);
}
bool Mixer::layer(uint32_t slot, uint32_t id, float gain, float rate, float finish, float seconds,
                  float cutoff, float start, float end, float fade) {
  require(slot < 3 && gain >= 0 && gain <= 1 && rate >= .05f && rate <= 4 && finish >= .05f &&
              finish <= 4 && seconds >= 0 && seconds <= 6 && cutoff > 0 && cutoff <= 22000 && start >= 0 &&
              end >= 0 && end <= 6 && fade >= .001 && fade <= 1,
          "Invalid cockpit effect");
  if (id >= clips.size() || clips[id].size() < size_t(hz * .03) || !active) return false;
  const auto n = clips[id].size() / 2;
  const bool loop = end > start;
  if (!loop && seconds <= 0) return false;
  DeviceLock lock(device);
  auto& v = voices[worldVoices + slot];
  v = {};
  v.length = uint32_t(n);
  v.data = clips[id].data();
  v.space = -1;
  v.layered = true;
  v.left = v.right = .77f * gain;
  v.rate = rate;
  v.fade = std::max(1, int(fade * hz));
  if (loop) {
    const bool fit = end * hz < n - 1 && end - start > .008;
    v.cursor = v.start = fit ? start * hz : n * .22;
    v.wrap = fit ? end * hz : n * .8;
    v.remain = -1;
    v.increment = 1.f / v.fade;
  } else {
    v.remain = std::max(1, int(std::min(seconds * hz, 2.f * (n - 1) / (rate + finish))));
    v.ramp = (finish - rate) / v.remain;
    v.fade = std::min(v.fade, std::max(1, v.remain * 3 / 5));
    v.increment = 1.f / std::max(1, std::min(hz * 7 / 1000, v.remain / 5));
  }
  v.filter.tune(cutoff);
  ++layers;
  ++played;
  return true;
}

void Mixer::callback(void* self, Uint8* data, int bytes) {
  static_cast<Mixer*>(self)->mix(reinterpret_cast<float*>(data), bytes / (sizeof(float) * 2));
}
void Mixer::mix(float* out, int size) {
  const bool shifting = phase.enabled || phase.amount > 0;
  if (shifting && size > callbackFrames) {
    for (int i = 0; i < size; i += callbackFrames)
      mix(out + 2 * i, std::min(callbackFrames, size - i));
    return;
  }
#if defined(__SSE2__)
  // A low-pass tail decays into subnormal numbers during recorded silence.
  // Flush them only on this callback. They are many orders below audibility.
  const auto saved = _mm_getcsr();
  _mm_setcsr(saved | _MM_FLUSH_ZERO_ON);
#endif
  std::fill(out, out + 2 * size, 0.f);
  std::array<float, 2 * callbackFrames> world;
  if (shifting) std::fill_n(world.begin(), 2 * size, 0.f);
  bool wet = false;
  for (auto& v : voices) {
    if (!v.data) continue;
    float* bus = shifting && v.space >= 0 ? world.data() : out;
    const float target = room > 0 && v.space >= 0 && room != v.space;
    if (v.wrap && v.remain < 0) loopFrames.fetch_add(size, std::memory_order_relaxed);
    wet |= target > 0;
    // Skip complete propagation delays without walking their silent samples.
    int begin = 0;
    if (v.cursor < 0) {
      begin = std::min(size, int(std::ceil(-v.cursor / v.rate)));
      v.cursor += double(begin) * v.rate;
    }
    for (int i = begin; i < size; i++) {
      if (v.layered) {
        if (!v.remain) {
          v.data = nullptr;
          break;
        }
        if (v.wrap && v.cursor >= v.wrap) v.cursor -= v.wrap - v.start;
        if (v.remain > 0) {
          if (v.remain == v.fade && v.increment >= 0) v.increment = -v.envelope / v.fade;
          --v.remain;
        }
        v.envelope = std::clamp(v.envelope + v.increment, 0.f, 1.f);
        v.rate += v.ramp;
      }
      if (v.cursor - std::max(v.lag[0], v.lag[1]) + 1 >= v.length) {
        v.data = nullptr;
        break;
      }
      v.wet += (target - v.wet) * slew;
      for (int c = 0; c < 2; c++) {
        const double cursor = v.cursor - v.lag[c];
        if (cursor < 0 || cursor + 1 >= v.length) continue;
        const auto k = uint32_t(cursor);
        const float f = float(cursor - k);
        const float* p = v.data + 2 * k;
        float x;
        if (v.spatial || v.layered) {
          const float u = .5f * (p[0] + p[1]), w = .5f * (p[2] + p[3]);
          const float sample = v.layered ? p[c] + (p[c + 2] - p[c]) * f : u + (w - u) * f;
          x = v.filter.apply(sample, c);
        } else
          x = p[c] + (p[c + 2] - p[c]) * f;
        if (v.layered) x *= v.envelope;
        const float filtered = b0 * x + v.a[c];
        v.a[c] = b1 * x + v.b[c] - a1 * filtered;
        v.b[c] = b0 * x - a2 * filtered;
        bus[2 * i + c] += (x + (filtered * .89f - x) * v.wet) * (c ? v.right : v.left);
      }
      v.cursor += v.rate;
    }
  }
  if (shifting) phase.mix(out, world.data(), size, slew);
  if (wet || shifting) filtered.fetch_add(size, std::memory_order_relaxed);
  float loudest = 0;
  for (int i = 0; i < size; i++) {
    level += (master - level) * slew;
    for (int c = 0; c < 2; c++) {
      auto& x = out[2 * i + c];
      x *= level;
      const float a = std::abs(x);
      if (a > .55f) x = std::copysign(.55f + .45f * (a - .55f) / (a - .10f), x);
      loudest = std::max(loudest, std::abs(x));
    }
  }
  meter.store(std::max(loudest, meter.load(std::memory_order_relaxed) * .84f), std::memory_order_relaxed);
  peak.store(std::max(loudest, peak.load(std::memory_order_relaxed)), std::memory_order_relaxed);
#if defined(__SSE2__)
  _mm_setcsr(saved);
#endif
}
}  // namespace sky
