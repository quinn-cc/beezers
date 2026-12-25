#pragma once

#include <memory>
#include <string_view>

#include "renderer.hpp"

namespace sky {
inline VkExtent2D pointerSize(const Renderer& r) {
  // X11 events use surface pixels. A window manager may defer fullscreen
  // even after SDL reports the desktop size. Wayland uses logical units.
  if (r.size.width && r.size.height && (SDL_GetWindowFlags(r.window) & SDL_WINDOW_FULLSCREEN) &&
      std::string_view(SDL_GetCurrentVideoDriver()) == "x11")
    return r.size;
  int w = 0, h = 0;
  SDL_GetWindowSize(r.window, &w, &h);
  return {uint32_t(std::max(1, w)), uint32_t(std::max(1, h))};
}

// SDL supplies the normal window cursor. Linux fullscreen can bypass the
// compositor and flip independent hardware cursor and presentation planes.
// Submit the pointer in the same final pass as the game on those displays.
class Pointer {
  static constexpr int size = 27;
  enum Shape { Aim, Pressed, Hover, Pointing, Grab, Grabbing, Edit, Count };
  struct Icon {
    std::array<SDL_Color, size * size> pixels{};
    int x = 13, y = 13;
    std::unique_ptr<SDL_Cursor, decltype(&SDL_FreeCursor)> cursor{nullptr, SDL_FreeCursor};
  };
  std::array<Icon, Count> icons;
  bool ready = false, hidden = false, fullscreenCursor = false;
  int lastX = -1, lastY = -1;
  VkExtent2D extent{};
  Shape last = Count;
  std::vector<float> spans;

  void clear() {
    if (spans.empty()) return;
    spans.clear();
    last = Count;
    dirty = true;
  }

  // Each opaque run of equal pixels is a rectangle. Append them after the
  // HUD instances in its existing draw. No per-frame texture uploads or
  // writes into cached WebKit surfaces. Positions are in window units.
  void draw(Shape shape, int x, int y, VkExtent2D area) {
    if (shape == last && x == lastX && y == lastY && area.width == extent.width &&
        area.height == extent.height)
      return;
    last = shape;
    lastX = x;
    lastY = y;
    extent = area;
    dirty = true;
    spans.clear();
    const auto& icon = icons[shape];
    for (int row = 0; row < size; ++row) {
      const auto* pixels = icon.pixels.data() + row * size;
      for (int i = 0; i < size;) {
        int start = i++;
        const auto& c = pixels[start];
        if (!c.a) continue;
        while (i < size && !std::memcmp(&c, pixels + i, sizeof(c))) ++i;
        spans.insert(spans.end(), {
                                      float(x + start - icon.x) / area.width,
                                      float(y + row - icon.y) / area.height,
                                      float(i - start) / area.width,
                                      1.f / area.height,
                                      0,
                                      0,
                                      0,
                                      0,
                                      c.r / 255.f,
                                      c.g / 255.f,
                                      c.b / 255.f,
                                      c.a / 255.f,
                                      0,
                                      0,
                                      0,
                                      0,
                                      4,
                                      0,
                                      0,
                                      0,
                                  });
      }
    }
  }

 public:
  bool dirty = false;
  std::string mode;
  Floats instances() const { return spans; }

  void load(const std::array<Bytes, Edit>& images) {
    for (size_t i = 0; i < images.size(); ++i) {
      auto& icon = icons[i];
      auto image = images[i];
      require(image.size() == sizeof(icon.pixels) + 2 && image[0] < size && image[1] < size,
              "Invalid cursor");
      icon.x = image[0];
      icon.y = image[1];
      std::memcpy(icon.pixels.data(), image.data() + 2, sizeof(icon.pixels));
      auto* surface = SDL_CreateRGBSurfaceWithFormatFrom(icon.pixels.data(), size, size, 32, size * 4,
                                                         SDL_PIXELFORMAT_RGBA32);
      if (!surface) continue;
      icon.cursor.reset(SDL_CreateColorCursor(surface, icon.x, icon.y));
      SDL_FreeSurface(surface);
    }
    icons[Edit].cursor.reset(SDL_CreateSystemCursor(SDL_SYSTEM_CURSOR_IBEAM));
#if defined(__linux__)
    fullscreenCursor = SDL_GetHintBoolean("BEEZERS_SOFTWARE_CURSOR", SDL_TRUE);
    // A high-contrast I-beam for text fields in the composited pass.
    auto& beam = icons[Edit];
    for (int y = -10; y <= 10; ++y) {
      const int edge = std::abs(y) >= 8 ? 5 : 1;
      for (int x = -edge; x <= edge; ++x) {
        const bool core = (!x && std::abs(y) < 10) || (std::abs(y) == 9 && std::abs(x) < 5);
        beam.pixels[(13 + y) * size + 13 + x] =
            core ? SDL_Color{255, 251, 227, 255} : SDL_Color{9, 26, 29, 255};
      }
    }
#endif
    ready = true;
  }
  void update(const Renderer& r) {
    if (!ready) return;
    const bool compose = fullscreenCursor && (SDL_GetWindowFlags(r.window) & SDL_WINDOW_FULLSCREEN);
    // Switch ownership only on transitions. SDL handles hiding in relative mode.
    if (hidden != compose && SDL_ShowCursor(compose ? SDL_DISABLE : SDL_ENABLE) >= 0) hidden = compose;
    if (SDL_GetRelativeMouseMode() || SDL_GetMouseFocus() != r.window) return clear();
    int x, y;
    const bool down = SDL_GetMouseState(&x, &y) != 0;
    Shape shape = down ? Pressed : Aim;
    if (mode == "hover") shape = down ? Pointing : Hover;
    if (mode == "grab") shape = down ? Grabbing : Grab;
    if (mode == "text") shape = Edit;
    if (hidden) return draw(shape, x, y, pointerSize(r));
    clear();
    auto* cursor = icons[shape].cursor.get();
    if (!cursor) cursor = icons[Aim].cursor.get();
    if (cursor && SDL_GetCursor() != cursor) SDL_SetCursor(cursor);
  }
  void close() {
    if (hidden) SDL_ShowCursor(SDL_ENABLE);
    for (auto& icon : icons) icon.cursor.reset();
    ready = hidden = dirty = false;
    mode.clear();
    spans.clear();
    last = Count;
  }
};
}  // namespace sky
