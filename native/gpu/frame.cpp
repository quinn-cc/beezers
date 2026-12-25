#include <chrono>
#include <cmath>

#include "renderer.hpp"
namespace sky {

void Renderer::drawList(VkCommandBuffer cmd, const Frame& f, const FrameData& data, Stats& stats,
                        int stage) {
  const bool shadow = stage < 2;
  VkPipeline last{};
  VkDescriptorSet paint{};
  const auto point = VK_PIPELINE_BIND_POINT_GRAPHICS;
  vkCmdBindDescriptorSets(cmd, point, layout, 0, 1, &f.bindings, 0, nullptr);
  VkBuffer indexBuffer{};
  VkBuffer bound{};
  auto index = [](float n) {
    require(n >= 0 && n <= 16777215 && std::floor(n) == n, "Bad index in draw packet");
    return uint32_t(n);
  };
  for (size_t i = 0; i < data.draws.size(); i += drawStride) {
    const auto* op = data.draws.data() + i;
    const unsigned bits = index(op[4]);
    if (shadow && (!(bits & 4) || (bits & (32u << stage)))) continue;
    if (stage == 2 && (bits & 16)) continue;
    const bool portal = stage >= 3;
    if (portal && !(bits & (512u << (stage - 3)))) continue;
    const auto count = index(op[3]), first = index(op[2]);
    if (!count) continue;
    require(first + count <= data.instances.size() / instanceStride, "Instance range");
    const uint32_t kind = index(op[8 + 11]);
    if (portal && kind >= 9) continue;  // no feedback, screen effects or UI
    auto current = shadow      ? sun
                   : portal    ? (bits & 2 ? gateAdd : bits & 1 ? gateTranslucent
                                                    : bits & 8 ? gateDouble : gateOpaque)
                   : kind == 21 || kind == 22 ? gateSurface
                   : kind >= 9 ? effects.at(kind > 22 ? kind - 11 : kind - 9)
                   : bits & 2  ? additive
                   : bits & 1  ? translucent
                   : bits & 8  ? opaqueDouble
                               : opaque;
    if (current != last) {
      vkCmdBindPipeline(cmd, point, current);
      last = current;
    }
    auto m = paints.at(index(op[1])).set;
    if (paint != m) {
      vkCmdBindDescriptorSets(cmd, point, layout, 1, 1, &m, 0, nullptr);
      paint = m;
    }
    const bool stream = op[0] == -1;
    const auto* mesh = stream ? nullptr : &meshes.at(index(op[0]));
    auto buf = stream ? f.stream.handle : mesh->positions;
    require(buf, "Drawing a released mesh");
    if (mesh && mesh->indices && mesh->elements != indexBuffer) {
      indexBuffer = mesh->elements;
      vkCmdBindIndexBuffer(cmd, indexBuffer, 0, VK_INDEX_TYPE_UINT32);
    }
    if (bound != buf) {
      const VkBuffer input[] = {buf, f.instances.handle};
      const VkDeviceSize offsets[] = {0, 0};
      vkCmdBindVertexBuffers(cmd, 0, 2, input, offsets);
      bound = buf;
    }
    float push[20]{};
    std::memcpy(push, op + 8, 16 * sizeof(float));
    push[16] = float(stage);
    push[17] = float(bits);
    vkCmdPushConstants(cmd, layout, VK_SHADER_STAGE_VERTEX_BIT | VK_SHADER_STAGE_FRAGMENT_BIT, 0,
                       sizeof(push), push);
    const uint32_t base = index(op[5]), n = index(op[6]);
    if (stream) {
      require(base + n <= data.dynamic.size() / vertexStride, "Streaming vertex range");
      vkCmdDraw(cmd, n, count, base, first);
    } else {
      const auto& g = *mesh;
      const auto limit = g.indices ? g.indices : g.vertices;
      const auto length = n ? n : limit;
      require(base + length <= limit, "Static mesh range");
      if (g.indices)
        vkCmdDrawIndexed(cmd, length, count, g.firstIndex + base, int32_t(g.vertex), first);
      else
        vkCmdDraw(cmd, length, count, g.vertex + base, first);
    }
    ++stats.calls;
  }
}

// Each in-flight frame owns its own texture. Compare against that slot's
// last upload, never against a potentially newer neighbouring frame. Keep
// the comparison in cached RAM rather than reading write-combined GPU memory.
static bool stageOverlay(Layer& layer, const Surface& src, Stats& stats) {
  auto& rects = layer.regions;
  rects.clear();
  auto& previous = layer.previous;
  const size_t size = src.pixels.size();
  stats.overlaySource += size;
  constexpr size_t limit = 40u << 20;
  const auto* input = src.pixels.data();
  auto full = [&] {
    rects.clear();
    if (size <= limit) previous.assign(input, input + size);
    else previous.clear();
    layer.upload.assign(input, size);
    stats.overlayUpload += size;
    return true;
  };
  if (!layer.serial || size != previous.size() || size < 4096) return full();

  const uint32_t stride = src.width * 4;
  constexpr uint32_t tile = 64;
  constexpr uint32_t band = 16;
  size_t bytes = 0;
  for (uint32_t y = 0; y < src.height; y += band) {
    const auto rows = std::min(band, src.height - y);
    const auto base = size_t(y) * stride;
    if (!std::memcmp(input + base, previous.data() + base, size_t(rows) * stride)) continue;
    unsigned left = src.width, right = 0;
    for (unsigned row = 0; row < rows; ++row) {
      const size_t start = base + row * stride;
      auto different = [&](unsigned x, unsigned pixels) {
        const auto at = start + x * 4;
        return std::memcmp(input + at, previous.data() + at, pixels * 4);
      };
      if (!right && !different(0, src.width)) continue;
      for (unsigned x = 0; x < left; x += tile) {
        if (different(x, std::min(tile, left - x))) { left = x; break; }
      }
      for (unsigned x = src.width; x > right;) {
        auto length = std::min(tile, x - right);
        if (different(x - length, length)) { right = x; break; }
        x -= length;
      }
      if (!left && right == src.width) break;
    }
    if (right <= left) continue;
    bytes += size_t(right - left) * rows * 4;
    if (bytes > size * 2 / 3 || rects.size() >= 192) return full();
    if (!rects.empty()) {
      auto& last = rects.back();
      if (uint32_t(last.imageOffset.x) == left && last.imageExtent.width == right - left &&
          uint32_t(last.imageOffset.y) + last.imageExtent.height == y) {
        last.imageExtent.height += rows;
        continue;
      }
    }
    VkBufferImageCopy rect{};
    rect.bufferOffset = base + left * 4;
    rect.bufferRowLength = src.width;
    rect.imageSubresource = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1};
    rect.imageOffset = {int32_t(left), int32_t(y), 0};
    rect.imageExtent = {right - left, rows, 1};
    rects.push_back(rect);
  }
  // The unchanged case is common for empty parts of the HUD and when an
  // offscreen layout pass completes without changing any visible pixels.
  for (const auto& rect : rects) {
    const auto length = rect.imageExtent.width * 4;
    for (uint32_t i = 0; i < rect.imageExtent.height; ++i) {
      auto offset = rect.bufferOffset + i * stride;
      layer.upload.assign(input + offset, length, offset);
      std::memcpy(previous.data() + offset, input + offset, length);
    }
  }
  stats.overlayUpload += bytes;
  return !rects.empty();
}

void Renderer::record(Frame& f, Target& target, const FrameData& data, Stats& stats) {
  auto cmd = f.cmd;
  VkCommandBufferBeginInfo start{VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO};
  start.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
  check(vkBeginCommandBuffer(cmd, &start), "Begin frame");
  auto stamp = [&](uint32_t n) {
    if (timings)
      vkCmdWriteTimestamp(cmd, n ? VK_PIPELINE_STAGE_BOTTOM_OF_PIPE_BIT : VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT,
                          f.queries, n);
  };
  if (timings) vkCmdResetQueryPool(cmd, f.queries, 0, 4);
  stamp(0);
  // The resolved world and depth images outlive the rotating swapchain
  // targets. Keep them in their shader-read layouts on UI-only frames.
  const bool cached = reusing(data);
  if (queries && !cached) traceFrame(cmd, f, data.uniforms);
  auto upload = [&](Layer& layer, const Surface& overlay) {
    if (!layer.serial || overlay.serial != layer.serial) {
      if (stageOverlay(layer, overlay, stats))
        copyPixels(cmd, layer.image, layer.upload.handle, !layer.serial, layer.regions);
      layer.serial = overlay.serial;
    }
  };
  upload(f.radar, data.radar);
  upload(f.menu, data.menu);
  auto begin = [&](VkRenderPass pass, VkFramebuffer fb, VkExtent2D extent) {
    VkRenderPassBeginInfo info{VK_STRUCTURE_TYPE_RENDER_PASS_BEGIN_INFO};
    info.framebuffer = fb;
    info.renderPass = pass;
    info.renderArea.extent = extent;
    VkClearValue clear[2]{};
    const bool scene = pass == worldPass || pass == gatePass;
    // World and gate views use reversed depth. The sun maps keep forward depth.
    if (pass == sunPass) clear[0].depthStencil.depth = 1;
    info.clearValueCount = scene ? 2 : pass == sunPass ? 1 : 0;
    info.pClearValues = clear;
    vkCmdBeginRenderPass(cmd, &info, VK_SUBPASS_CONTENTS_INLINE);
    VkViewport viewport{0, 0, float(extent.width), float(extent.height), 0, 1};
    vkCmdSetViewport(cmd, 0, 1, &viewport);
    vkCmdSetScissor(cmd, 0, 1, &info.renderArea);
  };
  const bool sunEnabled = data.uniforms[174] < 0.5f;
  if (!cached && (sunEnabled || clearShadows)) {
    // A cold Low frame still needs valid descriptor layouts for both images.
    for (int i = 0; i < 2; i++) {
      begin(sunPass, shadowFb[i], shadows[i].extent);
      if (sunEnabled) drawList(cmd, f, data, stats, i);
      vkCmdEndRenderPass(cmd);
    }
    clearShadows = false;
  }
  stamp(1);
  auto fullscreen = [&](VkPipeline pipeline, int stage = 2) {
    float which[4]{float(stage)};
    vkCmdPushConstants(cmd, layout, VK_SHADER_STAGE_VERTEX_BIT | VK_SHADER_STAGE_FRAGMENT_BIT,
                       16 * sizeof(float), sizeof(which), which);
    vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, pipeline);
    vkCmdBindDescriptorSets(cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, layout, 0, 1, &f.bindings, 0, nullptr);
    vkCmdDraw(cmd, 3, 1, 0, 0);
    ++stats.calls;
  };
  if (!cached) {
    // All active cameras draw into separate regions of one transient
    // framebuffer. During normal play there is no CPU readback.
    const auto count = data.uniforms[gateOffset];
    require(count >= 0 && count <= 4 && count == std::floor(count), "Invalid gate view count");
    if (count || clearGates) {
      begin(gatePass, gateFb, gateColor.extent);
      const uint32_t tile = gateColor.extent.width / (data.uniforms[gateOffset + 1] > .5f ? 1 : 2);
      for (int i = 0; i < int(count); ++i) {
        const int x = (i & 1) * tile, y = (i >> 1) * tile;
        const VkViewport viewport{float(x), float(y), float(tile), float(tile), 0, 1};
        const VkRect2D scissor{{x, y}, {tile, tile}};
        vkCmdSetViewport(cmd, 0, 1, &viewport);
        vkCmdSetScissor(cmd, 0, 1, &scissor);
        fullscreen(gateSky, 3 + i);
        drawList(cmd, f, data, stats, 3 + i);
      }
      vkCmdEndRenderPass(cmd);
      clearGates = false;
    }
    begin(worldPass, worldFb, size);
    fullscreen(skyDome);
    drawList(cmd, f, data, stats, 2);
    vkCmdEndRenderPass(cmd);
  }
  stamp(2);
  if (!cached) combustion(cmd, f, data);
  begin(finalPass, target.fb, size);
  fullscreen(finish);
  const auto count = (data.instruments.size() + data.pointer.size()) / instrumentStride;
  if (count) {
    const VkDeviceSize offset = data.dynamic.size_bytes();
    vkCmdBindVertexBuffers(cmd, 0, 1, &f.stream.handle, &offset);
    vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, instruments);
    vkCmdDraw(cmd, 6, uint32_t(count), 0, 0);
    ++stats.calls;
  }
  vkCmdEndRenderPass(cmd);
  stamp(3);
  // Ordinary play never copies the rendered scene back to the CPU.
  if (data.capture) {
    require(readable, "Window does not support screenshots");
    if (!readback.handle)
      readback = buffer(size_t(size.width) * size.height * 4, VK_BUFFER_USAGE_TRANSFER_DST_BIT);
    auto transition = [&](bool before) {
      if (!surface) return;
      VkImageMemoryBarrier b{VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER};
      b.image = target.image;
      b.subresourceRange = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1};
      b.srcQueueFamilyIndex = b.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
      b.oldLayout = before ? VK_IMAGE_LAYOUT_PRESENT_SRC_KHR : VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL;
      b.newLayout = before ? VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL : VK_IMAGE_LAYOUT_PRESENT_SRC_KHR;
      b.srcAccessMask = before ? VK_ACCESS_COLOR_ATTACHMENT_WRITE_BIT : VK_ACCESS_TRANSFER_READ_BIT;
      b.dstAccessMask = before ? VK_ACCESS_TRANSFER_READ_BIT : 0;
      vkCmdPipelineBarrier(
          cmd, before ? VK_PIPELINE_STAGE_COLOR_ATTACHMENT_OUTPUT_BIT : VK_PIPELINE_STAGE_TRANSFER_BIT,
          before ? VK_PIPELINE_STAGE_TRANSFER_BIT : VK_PIPELINE_STAGE_BOTTOM_OF_PIPE_BIT, 0, 0, nullptr, 0,
          nullptr, 1, &b);
    };
    transition(true);
    VkBufferImageCopy copy{};
    copy.imageSubresource = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1};
    copy.imageExtent = {size.width, size.height, 1};
    vkCmdCopyImageToBuffer(cmd, target.image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, readback.handle, 1,
                           &copy);
    transition(false);
  }
  check(vkEndCommandBuffer(cmd), "End frame");
}

Stats Renderer::render(const FrameData& data) {
  Stats stats;
  using Clock = std::chrono::steady_clock;
  auto at = Clock::now();
  auto interval = [&]() {
    const auto now = Clock::now();
    const double elapsed = std::chrono::duration<double, std::milli>(now - at).count();
    at = now;
    return elapsed;
  };
  flush();
  if (rebuild) {
    int w = 0, h = 0;
    if (window) SDL_Vulkan_GetDrawableSize(window, &w, &h);
    if (window && (!w || !h)) return stats;
    check(vkDeviceWaitIdle(device), "Resize");
    destroyScreen();
    if (!createScreen()) return stats;
  }
  Frame& f = frames[number % flight];
  auto wait = [&]() { check(vkWaitForFences(device, 1, &f.finished, true, UINT64_MAX), "Wait for frame"); };
  wait();
  // All earlier frames that could still reference retired meshes are now done.
  std::erase_if(garbage, [&](Retired& entry) {
    if (entry.frame > number) return false;
    destroy(entry.storage);
    return true;
  });
  if (f.measured) {
    uint64_t ticks[4]{};
    check(vkGetQueryPoolResults(device, f.queries, 0, 4, sizeof(ticks), ticks, sizeof(uint64_t),
                                VK_QUERY_RESULT_64_BIT | VK_QUERY_RESULT_WAIT_BIT),
          "Read GPU timestamps");
    auto ms = [&](int first, int last) {
      auto d = (ticks[last] - ticks[first]) & (UINT64_MAX >> (64 - validBits));
      return double(d) * properties.limits.timestampPeriod / 1e6;
    };
    stats.total = ms(0, 3);
    stats.shadow = ms(0, 1);
    stats.scene = ms(1, 2);
    stats.post = ms(2, 3);
    f.measured = false;
  }
  stats.fence = interval();
  uint32_t id = 0;
  if (surface) {
    auto result = vkAcquireNextImageKHR(device, swapchain, UINT64_MAX, f.acquired, {}, &id);
    if (result == VK_ERROR_OUT_OF_DATE_KHR) {
      rebuild = true;
      return stats;
    }
    if (result == VK_SUBOPTIMAL_KHR)
      rebuild = true;
    else
      check(result, "Acquire presentation buffer");
  }
  stats.acquire = interval();
  auto& target = targets.at(id);
  bindFrame(f, data);
  check(vkResetCommandPool(device, f.pool, 0), "Reset frame pool");
  record(f, target, data, stats);
  check(vkResetFences(device, 1, &f.finished), "Reset frame fence");
  VkPipelineStageFlags start = VK_PIPELINE_STAGE_COLOR_ATTACHMENT_OUTPUT_BIT;
  VkSubmitInfo submit{VK_STRUCTURE_TYPE_SUBMIT_INFO};
  submit.commandBufferCount = 1;
  submit.pCommandBuffers = &f.cmd;
  if (surface) {
    submit.waitSemaphoreCount = submit.signalSemaphoreCount = 1;
    submit.pWaitSemaphores = &f.acquired;
    submit.pWaitDstStageMask = &start;
    submit.pSignalSemaphores = &target.ready;
  }
  check(vkQueueSubmit(queue, 1, &submit, f.finished), "Submit native frame");
  shownBackdrop = data.backdrop;
  stats.submit = interval();
  f.measured = timings;
  if (surface) {
    // A presentation semaphore belongs to the acquired swap image.
    // A signalled graphics fence alone does not imply the display waited.
    VkPresentInfoKHR present{VK_STRUCTURE_TYPE_PRESENT_INFO_KHR};
    present.waitSemaphoreCount = present.swapchainCount = 1;
    present.pSwapchains = &swapchain;
    present.pImageIndices = &id;
    present.pWaitSemaphores = &target.ready;
    auto result = vkQueuePresentKHR(queue, &present);
    if (result == VK_ERROR_OUT_OF_DATE_KHR || result == VK_SUBOPTIMAL_KHR)
      rebuild = true;
    else
      check(result, "Present native frame");
  }
  stats.present = interval();
  if (data.capture) {
    wait();
    capture.assign(readback.data, readback.data + readback.bytes);
    if (screenFormat == VK_FORMAT_B8G8R8A8_UNORM)
      for (size_t i = 0; i < capture.size(); i += 4) std::swap(capture[i], capture[i + 2]);
  }
  stats.drawn = true;
  ++number;
  return stats;
}
}  // namespace sky
