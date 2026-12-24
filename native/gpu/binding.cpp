#include <node_api.h>

#include <chrono>
#include <cstdlib>
#include <memory>
#include <string_view>
#include <thread>

#include "mixer.hpp"
#include "renderer.hpp"

namespace sky {
namespace {
// A native cursor follows the compositor even when the scene is frame capped.
constexpr SDL_Color ink{9, 26, 29, 255}, ivory{255, 251, 227, 255}, gold{255, 189, 54, 255};
SDL_Cursor* icon(SDL_Color* pixels, int size, int x, int y) {
  auto* image = SDL_CreateRGBSurfaceWithFormatFrom(pixels, size, size, 32, size * 4, SDL_PIXELFORMAT_RGBA32);
  if (!image) return nullptr;
  auto* cursor = SDL_CreateColorCursor(image, x, y);
  SDL_FreeSurface(image);
  return cursor;
}

// Keep the gold pip and the hotspot fixed as the four arms contract on press.
SDL_Cursor* crosshair(bool pressed) {
  constexpr int center = 11, size = center * 2 + 1;
  std::array<SDL_Color, size * size> pixels{};
  const int start = pressed ? 3 : 5;
  for (int y = -center; y <= center; ++y) {
    for (int x = -center; x <= center; ++x) {
      auto& pixel = pixels[(center + y) * size + center + x];
      const int along = std::max(std::abs(x), std::abs(y));
      const int across = std::min(std::abs(x), std::abs(y));
      if (along + across <= 2) pixel = along + across < 2 ? gold : ink;
      if (along >= start - 1 && along <= start + 6 && across <= 2) {
        pixel = ink;
        if (along >= start && along <= start + 5 && across <= 1) pixel = pressed ? gold : ivory;
      }
    }
  }
  return icon(pixels.data(), size, center, center);
}

// SDL2 has a pointing hand but no grab / grabbing pair. Both gloves
// have the same palm hotspot so the image closes around the drag.
SDL_Cursor* glove(bool closed) {
  constexpr int size = 24;
  constexpr std::string_view open[] = {
      "          ###",        "      ### #o# ###",     "     #ooo##o##ooo#",
      "     #ooo#ooo#ooo#",   "     #ooo#ooo#ooo# ##", "     #ooo#ooo#ooo##oo#",
      "     #ooo#ooo#ooo#ooo#", "     #ooo#ooo#ooo#ooo#", "     #ooo#ooo#ooo#ooo#",
      " ### #ooooooooooooooo#", "#ooo##ooooooooooooooo#", "#oooo#ooooooooooooooo#",
      " #ooooooooooooooooooo#", "  #oooooooooooooooooo#", "   #oooooooooooooooo#",
      "    #ooooooooooooooo#", "     #ooooooooooooo#",  "      #ooooooooooo#",
      "       ###########",   "       #+++++++++#",    "       #+++++++++#",
      "       ###########"};
  constexpr std::string_view fist[] = {
      "", "", "", "", "", "          ###", "      ####ooo####", "     #ooo#ooo#ooo###",
      "     #ooo#ooo#ooo#oo#", "   ###ooo#ooo#ooo#ooo#", "  #oooooo#ooo#ooo#ooo#",
      "  #oooooo####o###o###", "  #ooo###ooooooooooo#", "   #oooooooooooooooo#",
      "   #oooooooooooooooo#", "    #oooooooooooooo#", "     #ooooooooooooo#",
      "      #ooooooooooo#", "       ###########", "       #+++++++++#",
      "       #+++++++++#", "       ###########"};
  static_assert(std::size(open) == std::size(fist) && std::size(open) <= size);
  std::array<SDL_Color, size * size> pixels{};
  for (size_t y = 0; y < std::size(open); ++y) {
    const auto row = closed ? fist[y] : open[y];
    for (size_t x = 0; x < row.size() && x < size; ++x)
      if (row[x] != ' ') pixels[y * size + x] = row[x] == '#' ? ink : row[x] == '+' ? gold : ivory;
  }
  return icon(pixels.data(), size, 12, 12);
}

struct Session {
  std::unique_ptr<Renderer> graphics;
  std::unique_ptr<Mixer> audio;
  using Cursor = std::unique_ptr<SDL_Cursor, decltype(&SDL_FreeCursor)>;
  Cursor idle{nullptr, SDL_FreeCursor}, pressed{nullptr, SDL_FreeCursor};
  Cursor hover{nullptr, SDL_FreeCursor}, grab{nullptr, SDL_FreeCursor}, grabbing{nullptr, SDL_FreeCursor};
  Cursor edit{nullptr, SDL_FreeCursor};
  std::string pointer;
  void updateCursor() {
    // SDL hides the pointer while steering in relative mode. No second
    // cursor is painted into the WebView, HUD or capture.
    if (!idle || SDL_GetRelativeMouseMode()) return;
    const bool down = SDL_GetMouseFocus() == graphics->window && SDL_GetMouseState(nullptr, nullptr);
    auto* next = down && pressed ? pressed.get() : idle.get();
    if (pointer == "hover" && hover) next = hover.get();
    if (pointer == "text" && edit) next = edit.get();
    if (pointer == "grab" && grab) next = down && grabbing ? grabbing.get() : grab.get();
    if (SDL_GetCursor() != next) SDL_SetCursor(next);
  }
  std::unique_ptr<SDL_GameController, decltype(&SDL_GameControllerClose)> gamepad{nullptr,
                                                                                  SDL_GameControllerClose};
  bool hadPad = false;
  void attachPad() {
    if (gamepad) return;
    for (int i = 0; i < SDL_NumJoysticks(); ++i) {
      if (!SDL_IsGameController(i)) continue;
      gamepad.reset(SDL_GameControllerOpen(i));
      if (gamepad) break;
    }
  }
  ~Session() { close(); }
  Mixer& mixer() {
    require(bool(audio), "Audio is closed");
    return *audio;
  }
  Renderer& get() {
    require(bool(graphics), "Renderer is closed");
    return *graphics;
  }
  void close() {
    gamepad.reset();
    audio.reset();
    pointer.clear();
    edit.reset();
    grabbing.reset();
    grab.reset();
    hover.reset();
    pressed.reset();
    idle.reset();
    graphics.reset();
  }
};
void ok(napi_status s) { require(s == napi_ok, "Invalid native argument"); }

struct Call {
  napi_env env;
  napi_value argv[16]{};
  size_t argc = 16;
  Session* session{};
  Call(napi_env e, napi_callback_info info) : env(e) {
    void* context = nullptr;
    ok(napi_get_cb_info(env, info, &argc, argv, nullptr, &context));
    session = static_cast<Session*>(context);
  }
  napi_value string(std::string_view s) {
    napi_value out;
    ok(napi_create_string_utf8(env, s.data(), s.size(), &out));
    return out;
  }
  napi_value object() {
    napi_value out;
    ok(napi_create_object(env, &out));
    return out;
  }
  napi_value boolean(bool value) {
    napi_value out;
    ok(napi_get_boolean(env, value, &out));
    return out;
  }
  napi_value number(double value) {
    napi_value out;
    ok(napi_create_double(env, value, &out));
    return out;
  }
  void put(napi_value obj, const char* key, napi_value v) { ok(napi_set_named_property(env, obj, key, v)); }
  void put(napi_value obj, const char* key, double v) { put(obj, key, number(v)); }
  napi_value field(const char* key) {
    bool has = false;
    ok(napi_has_named_property(env, argv[0], key, &has));
    if (!has) return nullptr;
    napi_value v;
    ok(napi_get_named_property(env, argv[0], key, &v));
    return v;
  }
  uint32_t uint(napi_value v) {
    uint32_t x;
    ok(napi_get_value_uint32(env, v, &x));
    return x;
  }
  int signedInt(size_t i) {
    int32_t x;
    ok(napi_get_value_int32(env, argv[i], &x));
    return x;
  }
  float real(size_t i) {
    double x;
    ok(napi_get_value_double(env, argv[i], &x));
    return static_cast<float>(x);
  }
  uint32_t integer(size_t i) { return uint(argv[i]); }
  bool flag(napi_value v) {
    bool x;
    ok(napi_get_value_bool(env, v, &x));
    return x;
  }
  uint32_t option(const char* key, uint32_t fallback) {
    auto v = field(key);
    return v ? uint(v) : fallback;
  }
  bool enabled(const char* key, bool fallback = false) {
    auto v = field(key);
    return v ? flag(v) : fallback;
  }
  std::string text(napi_value v) {
    size_t n = 0;
    ok(napi_get_value_string_utf8(env, v, nullptr, 0, &n));
    require(n < 8192, "Invalid string length");
    std::string s(n, ' ');
    ok(napi_get_value_string_utf8(env, v, s.data(), n + 1, &n));
    return s;
  }
  template <typename T>
  std::span<const T> array(size_t i, napi_typedarray_type type) {
    napi_typedarray_type kind;
    size_t count = 0;
    void* data = nullptr;
    ok(napi_get_typedarray_info(env, argv[i], &kind, &count, &data, nullptr, nullptr));
    require((kind == type || (type == napi_uint8_array && kind == napi_uint8_clamped_array)) &&
                (data || count == 0),
            "Wrong or detached typed array");
    return {static_cast<T*>(data), count};
  }
  Floats floats(size_t i) { return array<float>(i, napi_float32_array); }
  Bytes bytes(size_t i) { return array<uint8_t>(i, napi_uint8_array); }
  auto ids(size_t i) { return array<uint32_t>(i, napi_uint32_array); }
};

napi_value audioOpen(Call& c) {
  c.session->get();
  if (!c.session->audio) c.session->audio = std::make_unique<Mixer>(c.real(0), c.real(1));
  return c.string(c.session->audio->backend);
}
napi_value audioLoad(Call& c) {
  c.session->mixer().load(c.integer(0), c.bytes(1));
  return nullptr;
}
napi_value audioListen(Call& c) {
  c.session->mixer().listen(c.real(0), c.signedInt(1), c.flag(c.argv[2]),
                            c.argc >= 4 && c.flag(c.argv[3]));
  return nullptr;
}
napi_value audioPlay(Call& c) {
  return c.boolean(c.session->mixer().play(c.integer(0), c.real(1), c.real(2), c.signedInt(3), c.real(4),
                                           c.argc >= 9 ? c.real(5) : 0, c.argc >= 9 ? c.real(6) : 0,
                                           c.argc >= 9 ? c.real(7) : 0, c.argc >= 9 ? c.signedInt(8) : -1,
                                           c.argc >= 10 ? c.real(9) : -1));
}
napi_value audioLayer(Call& c) {
  auto& mix = c.session->mixer();
  if (c.argc == 1) {
    mix.stopLayer(c.integer(0));
    return c.boolean(true);
  }
  require(c.argc == 10, "Invalid layer parameters");
  return c.boolean(mix.layer(c.integer(0), c.integer(1), c.real(2), c.real(3), c.real(4), c.real(5),
                             c.real(6), c.real(7), c.real(8), c.real(9)));
}
napi_value audioInfo(Call& c) {
  auto& a = c.session->mixer();
  auto out = c.object();
  c.put(out, "driver", c.string(a.backend));
  c.put(out, "meter", a.meter.load());
  c.put(out, "loaded", a.loaded);
  c.put(out, "peak", a.peak.load());
  c.put(out, "filtered", a.filtered.load());
  c.put(out, "played", a.played);
  c.put(out, "layers", a.layers);
  c.put(out, "loopFrames", a.loopFrames.load());
  c.put(out, "returns", a.returns);
  return out;
}
napi_value info(Call& c) {
  auto& r = c.session->get();
  auto out = c.object();
  c.put(out, "width", r.size.width);
  c.put(out, "height", r.size.height);
  c.put(out, "device", c.string(r.name()));
  c.put(out, "present", c.string(r.presentation()));
  c.put(out, "rayQuery", c.boolean(r.queries));
  c.put(out, "rayTriangles", r.rayTriangles);
  c.put(out, "rayInstances", r.rayInstances);
  c.put(out, "timings", c.boolean(r.timings));
  c.put(out, "samples", r.samples());
  c.put(out, "maxSamples", r.maxSamples());
  c.put(out, "warnings", r.warnings.load());
  c.put(out, "errors", r.errors.load());
  if (r.window) {
    c.put(out, "driver", c.string(SDL_GetCurrentVideoDriver()));
    SDL_DisplayMode mode;
    if (!SDL_GetCurrentDisplayMode(SDL_GetWindowDisplayIndex(r.window), &mode))
      c.put(out, "hz", mode.refresh_rate);
  }
  return out;
}
napi_value open(Call& c) {
  require(!c.session->graphics, "Graphics already initialized");
  Options o;
  o.width = c.option("width", o.width);
  o.height = c.option("height", o.height);
  o.samples = c.option("samples", o.samples);
  o.shadow = c.option("shadow", o.shadow);
  o.offscreen = c.enabled("offscreen");
  o.hidden = c.enabled("hidden");
  o.vsync = c.enabled("vsync", true);
  o.fitWindow = c.enabled("fitWindow");
  o.disableQueries = c.enabled("disableQueries");
  o.fullscreen = c.enabled("fullscreen");
  o.validate = c.enabled("validate");
  o.shaders = c.text(c.field("shaders"));
  if (auto gpu = c.field("gpu")) o.gpu = c.text(gpu);
  o.title = c.text(c.field("title"));
  auto graphics = std::make_unique<Renderer>();
  graphics->open(o);
  if (graphics->window && !o.hidden && SDL_InitSubSystem(SDL_INIT_GAMECONTROLLER) == 0)
    c.session->attachPad();
  c.session->graphics = std::move(graphics);
  if (c.session->graphics->window && !o.hidden) {
    c.session->idle.reset(crosshair(false));
    c.session->pressed.reset(crosshair(true));
    c.session->hover.reset(SDL_CreateSystemCursor(SDL_SYSTEM_CURSOR_HAND));
    c.session->edit.reset(SDL_CreateSystemCursor(SDL_SYSTEM_CURSOR_IBEAM));
    c.session->grab.reset(glove(false));
    c.session->grabbing.reset(glove(true));
    c.session->updateCursor();
  }
  return info(c);
}
napi_value openGarage(Call& c) {
  auto url = c.text(c.argv[0]);
  const std::string site = "https://beezers.io/community/#garage/";
  require(url == site + "osprey" || url == site + "badger" || url == site + "bubble" || url == site + "monarch",
          "Invalid garage destination");
  return c.boolean(SDL_OpenURL(url.c_str()) == 0);
}
napi_value openCreator(Call& c) {
  // The panel and remote server cannot supply a navigation target.
  return c.boolean(SDL_OpenURL("https://beezers.io/community/#mods/submit") == 0);
}
napi_value geometry(Call& c) {
  return c.number(c.session->get().geometry(c.floats(0), c.ids(1), c.argc >= 3 && c.flag(c.argv[2])));
}
napi_value retire(Call& c) {
  c.session->get().retire(c.integer(0));
  return nullptr;
}
napi_value material(Call& c) { return c.number(c.session->get().material(c.ids(0))); }
napi_value rayMesh(Call& c) { return c.number(c.session->get().rayMesh(c.floats(0))); }
napi_value plume(Call& c) {
  c.session->get().plume(c.bytes(0), c.bytes(1));
  return nullptr;
}
napi_value texture(Call& c) {
  return c.number(c.session->get().texture(c.bytes(0), c.integer(1), c.integer(2), c.integer(3)));
}
napi_value render(Call& c) {
  auto& r = c.session->get();
  auto stats = r.render({c.floats(0),
                         c.floats(1),
                         c.floats(2),
                         c.floats(3),
                         {c.bytes(4), c.integer(5), c.integer(6), c.integer(7)},
                         {c.bytes(10), c.integer(11), c.integer(12), c.integer(13)},
                         c.integer(8),
                         c.flag(c.argv[9]),
                         c.argc > 14 ? c.integer(14) : 0,
                         c.argc > 15 ? c.floats(15) : Floats{}});
  auto out = c.object();
  c.put(out, "width", r.size.width);
  c.put(out, "height", r.size.height);
  c.put(out, "drawn", c.boolean(stats.drawn));
  c.put(out, "calls", stats.calls);
  c.put(out, "overlayUpload", stats.overlayUpload);
  c.put(out, "overlaySource", stats.overlaySource);
  c.put(out, "total", stats.total);
  c.put(out, "shadow", stats.shadow);
  c.put(out, "fence", stats.fence);
  c.put(out, "acquire", stats.acquire);
  c.put(out, "submit", stats.submit);
  c.put(out, "present", stats.present);
  c.put(out, "scene", stats.scene);
  c.put(out, "post", stats.post);
  return out;
}
napi_value capture(Call& c) {
  auto& copy = c.session->get().capture;
  require(!copy.empty(), "No rendered screenshot");
  napi_value out;
  ok(napi_create_buffer_copy(c.env, copy.size(), copy.data(), nullptr, &out));
  copy.clear();
  return out;
}
napi_value unload(Call& c) {
  c.session->get().unload();
  return nullptr;
}
napi_value close(Call& c) {
  c.session->close();
  return nullptr;
}
napi_value fullscreen(Call& c) {
  auto& r = c.session->get();
  if (r.window) {
    bool active = SDL_GetWindowFlags(r.window) & SDL_WINDOW_FULLSCREEN;
    require(!SDL_SetWindowFullscreen(r.window, active ? 0 : SDL_WINDOW_FULLSCREEN_DESKTOP), SDL_GetError());
    r.resize();
  }
  return c.boolean(r.window && (SDL_GetWindowFlags(r.window) & SDL_WINDOW_FULLSCREEN));
}
// Timers in the event loop yield in whole milliseconds. Sleep only the
// final fraction here so a 4.167 ms refresh never rounds down to 4 ms.
napi_value waitRemaining(Call& c) {
  const double ms = c.real(0);
  if (ms > 0. && ms <= 3.0) std::this_thread::sleep_for(std::chrono::duration<double, std::milli>(ms));
  return nullptr;
}
napi_value multisample(Call& c) {
  c.session->get().multisample(c.flag(c.argv[0]));
  return nullptr;
}
napi_value cursor(Call& c) {
  c.session->pointer = c.text(c.argv[0]);
  c.session->updateCursor();
  return nullptr;
}
napi_value relative(Call& c) {
  auto& r = c.session->get();
  if (r.window) SDL_SetRelativeMouseMode(c.flag(c.argv[0]) ? SDL_TRUE : SDL_FALSE);
  c.session->updateCursor();
  return c.boolean(r.window && SDL_GetRelativeMouseMode() == SDL_TRUE);
}
napi_value input(Call& c) {
  if (c.flag(c.argv[0]))
    SDL_StartTextInput();
  else
    SDL_StopTextInput();
  return nullptr;
}
napi_value poll(Call& c) {
  auto& r = c.session->get();
  napi_value list;
  ok(napi_create_array(c.env, &list));
  if (!r.window) return list;
  SDL_Event event;
  uint32_t n = 0;
  SDL_PumpEvents();
  const auto pointerSize = [&] {
    // X11 events are in surface pixels. A window manager can defer or
    // decline fullscreen while SDL already reports the desktop size.
    if (r.size.width && r.size.height && (SDL_GetWindowFlags(r.window) & SDL_WINDOW_FULLSCREEN) &&
        std::string_view(SDL_GetCurrentVideoDriver()) == "x11")
      return r.size;
    int w = 0, h = 0;
    SDL_GetWindowSize(r.window, &w, &h);
    return VkExtent2D{uint32_t(std::max(1, w)), uint32_t(std::max(1, h))};
  };
  uint32_t now = SDL_GetTicks();
  while (SDL_PollEvent(&event)) {
    auto e = c.object();
    const char* type = nullptr;
    switch (event.type) {
      case SDL_QUIT:
        type = "quit";
        break;
      case SDL_TEXTINPUT:
        type = "text";
        c.put(e, "text", c.string(event.text.text));
        break;
      case SDL_WINDOWEVENT:
        switch (event.window.event) {
          case SDL_WINDOWEVENT_CLOSE:
            type = "quit";
            break;
          case SDL_WINDOWEVENT_DISPLAY_CHANGED:
          case SDL_WINDOWEVENT_SIZE_CHANGED:
          case SDL_WINDOWEVENT_RESTORED:
            r.resize();
            type = "resize";
            break;
          case SDL_WINDOWEVENT_FOCUS_LOST:
            type = "blur";
            break;
          case SDL_WINDOWEVENT_FOCUS_GAINED:
            type = "focus";
            break;
          case SDL_WINDOWEVENT_MINIMIZED:
            type = "minimize";
            break;
        }
        break;
      case SDL_KEYDOWN:
      case SDL_KEYUP: {
        auto& key = event.key;
        type = event.type == SDL_KEYDOWN ? "down" : "up";
        c.put(e, "code", key.keysym.scancode);
        c.put(e, "mod", key.keysym.mod);
        c.put(e, "repeat", c.boolean(key.repeat));
        break;
      }
      case SDL_MOUSEMOTION:
      case SDL_MOUSEBUTTONDOWN:
      case SDL_MOUSEBUTTONUP: {
        const bool move = event.type == SDL_MOUSEMOTION;
        type = move ? "move" : event.type == SDL_MOUSEBUTTONDOWN ? "press" : "release";
        const auto [w, h] = pointerSize();
        // SDL positions are window coordinates. Send fractions so each consumer
        // can use its own extent, even while Vulkan and the UI resize separately.
        c.put(e, "x", double(move ? event.motion.x : event.button.x) / w);
        c.put(e, "y", double(move ? event.motion.y : event.button.y) / h);
        if (!move)
          c.put(e, "button", event.button.button);
        else {
          c.put(e, "dx", event.motion.xrel * double(r.size.width) / w);
          c.put(e, "dy", event.motion.yrel * double(r.size.height) / h);
        }
        break;
      }
      case SDL_MOUSEWHEEL: {
        // High resolution wheels frequently send fractional ticks with
        // integer y == 0. Keep the precision and the pointer at this event.
        type = "wheel";
        const auto& wheel = event.wheel;
        const int sign = wheel.direction == SDL_MOUSEWHEEL_FLIPPED ? -1 : 1;
        const auto [w, h] = pointerSize();
        int x = 0, y = 0;
        SDL_version ver{};
        SDL_GetVersion(&ver);
        const int runtime = SDL_VERSIONNUM(ver.major, ver.minor, ver.patch);
        double dx = wheel.x, dy = wheel.y;
#if SDL_VERSION_ATLEAST(2, 0, 18)
        if (runtime >= SDL_VERSIONNUM(2, 0, 18)) {
          if (wheel.preciseX != 0) dx = wheel.preciseX;
          if (wheel.preciseY != 0) dy = wheel.preciseY;
        }
#endif
#if SDL_VERSION_ATLEAST(2, 26, 0)
        if (runtime >= SDL_VERSIONNUM(2, 26, 0)) {
          x = wheel.mouseX;
          y = wheel.mouseY;
        } else
#endif
          SDL_GetMouseState(&x, &y);
        c.put(e, "mod", SDL_GetModState());
        c.put(e, "delta", sign * wheel.y);
        c.put(e, "clientX", double(x) / w);
        c.put(e, "clientY", double(y) / h);
        c.put(e, "scrollX", sign * dx);
        c.put(e, "scrollY", -sign * dy);
        break;
      }
      case SDL_CONTROLLERDEVICEADDED:
        c.session->attachPad();
        break;
      case SDL_CONTROLLERDEVICEREMOVED:
        if (c.session->gamepad && !SDL_GameControllerGetAttached(c.session->gamepad.get())) {
          c.session->gamepad.reset();
          c.session->attachPad();
        }
        break;
    }
    if (!type) continue;
    c.put(e, "type", c.string(type));
    c.put(e, "age", std::max(0, int32_t(now - event.common.timestamp)));
    ok(napi_set_element(c.env, list, n++, e));
  }
  if (n) c.session->updateCursor();
  // Match a standard browser gamepad. Poll one complete state per frame,
  // including a neutral sample on focus loss or physical disconnect.
  auto* pad = SDL_GetKeyboardFocus() == r.window ? c.session->gamepad.get() : nullptr;
  if (pad || c.session->hadPad) {
    c.session->hadPad = pad != nullptr;
    auto axis = [pad](SDL_GameControllerAxis k) {
      int n = pad ? SDL_GameControllerGetAxis(pad, k) : 0;
      return n / (n < 0 ? 32768. : 32767.);
    };
    int buttons = 0;
    if (pad) {
      for (auto [button, bit] :
           std::array<std::pair<SDL_GameControllerButton, int>, 7>{{{SDL_CONTROLLER_BUTTON_A, 0},
                                                                    {SDL_CONTROLLER_BUTTON_B, 1},
                                                                    {SDL_CONTROLLER_BUTTON_X, 2},
                                                                    {SDL_CONTROLLER_BUTTON_Y, 3},
                                                                    {SDL_CONTROLLER_BUTTON_RIGHTSHOULDER, 5},
                                                                    {SDL_CONTROLLER_BUTTON_BACK, 8},
                                                                    {SDL_CONTROLLER_BUTTON_START, 9}}}) {
        if (SDL_GameControllerGetButton(pad, button)) buttons |= 1 << bit;
      }
      if (axis(SDL_CONTROLLER_AXIS_TRIGGERRIGHT) > .5) buttons |= 1 << 7;
    }
    auto e = c.object();
    c.put(e, "type", c.string("pad"));
    c.put(e, "age", 0.);
    c.put(e, "drive", -axis(SDL_CONTROLLER_AXIS_LEFTY));
    c.put(e, "turn", axis(SDL_CONTROLLER_AXIS_LEFTX));
    c.put(e, "buttons", buttons);
    ok(napi_set_element(c.env, list, n++, e));
  }
  return list;
}

template <napi_value (*fn)(Call&)>
napi_value invoke(napi_env env, napi_callback_info i) {
  try {
    Call call(env, i);
    return fn(call);
  } catch (const std::exception& e) {
    napi_throw_error(env, nullptr, e.what());
    return nullptr;
  }
}
napi_value init(napi_env env, napi_value exports) {
  auto* s = new Session();
  napi_add_env_cleanup_hook(env, [](void* ptr) { delete static_cast<Session*>(ptr); }, s);
  auto method = [&](const char* name, napi_callback f) {
    napi_value fn;
    napi_create_function(env, name, NAPI_AUTO_LENGTH, f, s, &fn);
    napi_set_named_property(env, exports, name, fn);
  };
#define EXPOSE(name) method(#name, invoke<name>)
  EXPOSE(audioOpen);
  EXPOSE(audioLoad);
  EXPOSE(audioListen);
  EXPOSE(audioPlay);
  EXPOSE(audioLayer);
  EXPOSE(audioInfo);
  EXPOSE(open);
  EXPOSE(openGarage);
  EXPOSE(openCreator);
  EXPOSE(info);
  EXPOSE(geometry);
  EXPOSE(retire);
  EXPOSE(texture);
  EXPOSE(material);
  EXPOSE(rayMesh);
  EXPOSE(plume);
  EXPOSE(render);
  EXPOSE(capture);
  EXPOSE(poll);
  EXPOSE(relative);
  EXPOSE(cursor);
  EXPOSE(multisample);
  EXPOSE(waitRemaining);
  EXPOSE(fullscreen);
  EXPOSE(input);
  EXPOSE(unload);
  EXPOSE(close);
#undef EXPOSE
  return exports;
}
}  // namespace
}  // namespace sky
NAPI_MODULE(beezers, sky::init)
