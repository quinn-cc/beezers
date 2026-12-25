#include <bit>

#include "renderer.hpp"

namespace sky {
uint32_t Renderer::type(uint32_t mask, VkMemoryPropertyFlags required, VkMemoryPropertyFlags preferred) {
  for (auto want : {required | preferred, required}) {
    for (uint32_t i = 0; i < memory.memoryTypeCount; i++) {
      if ((mask & (1u << i)) && (memory.memoryTypes[i].propertyFlags & want) == want) return i;
    }
  }
  throw std::runtime_error("No compatible graphics memory type");
}

Buffer Renderer::buffer(size_t bytes, VkBufferUsageFlags usage, bool local, bool mapped) {
  Buffer out{};
  out.bytes = bytes;
  VkBufferCreateInfo bi{VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO};
  bi.size = bytes;
  bi.usage = usage;
  try {
    check(vkCreateBuffer(device, &bi, nullptr, &out.handle), "Create buffer");
    VkMemoryRequirements req{};
    vkGetBufferMemoryRequirements(device, out.handle, &req);
    VkMemoryAllocateInfo mi{VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO};
    VkMemoryAllocateFlagsInfo address{VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_FLAGS_INFO};
    if (usage & VK_BUFFER_USAGE_SHADER_DEVICE_ADDRESS_BIT) {
      address.flags = VK_MEMORY_ALLOCATE_DEVICE_ADDRESS_BIT;
      mi.pNext = &address;
    }
    mi.allocationSize = req.size;
    mi.memoryTypeIndex =
        type(req.memoryTypeBits,
             mapped ? VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT
                    : VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT,
             local ? VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT : 0);
    check(vkAllocateMemory(device, &mi, nullptr, &out.memory), "Allocate buffer");
    check(vkBindBufferMemory(device, out.handle, out.memory, 0), "Bind buffer");
    if (!mapped) return out;
    void* mappedAddress = nullptr;
    check(vkMapMemory(device, out.memory, 0, bytes, 0, &mappedAddress), "Map buffer");
    out.data = static_cast<uint8_t*>(mappedAddress);
  } catch (...) {
    destroy(out);
    throw;
  }
  return out;
}
void Renderer::destroy(Buffer& b) {
  if (b.data) vkUnmapMemory(device, b.memory);
  vkDestroyBuffer(device, b.handle, nullptr);
  vkFreeMemory(device, b.memory, nullptr);
  b = {};
}

VkImageView Renderer::view(VkImage handle, VkFormat format, uint32_t levels, uint32_t slices) {
  VkImageViewCreateInfo vi{VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO};
  vi.image = handle;
  vi.viewType = slices > 1 ? VK_IMAGE_VIEW_TYPE_3D : VK_IMAGE_VIEW_TYPE_2D;
  vi.format = format;
  const VkImageAspectFlags aspects = format == depth ? VK_IMAGE_ASPECT_DEPTH_BIT : VK_IMAGE_ASPECT_COLOR_BIT;
  vi.subresourceRange = {aspects, 0, levels, 0, 1};
  VkImageView out{};
  check(vkCreateImageView(device, &vi, nullptr, &out), "Create image view");
  return out;
}

Image Renderer::image(VkExtent2D extent, VkFormat format, VkImageUsageFlags usage,
                      VkSampleCountFlagBits samples, uint32_t levels, uint32_t flags, uint32_t slices) {
  Image out{};
  out.levels = levels;
  out.extent = extent;
  out.slices = slices;
  VkImageCreateInfo ii{VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO};
  ii.imageType = slices > 1 ? VK_IMAGE_TYPE_3D : VK_IMAGE_TYPE_2D;
  ii.extent = {extent.width, extent.height, slices};
  ii.mipLevels = levels;
  ii.arrayLayers = 1;
  ii.format = format;
  ii.samples = samples;
  ii.tiling = VK_IMAGE_TILING_OPTIMAL;
  ii.usage = usage;
  try {
    check(vkCreateImage(device, &ii, nullptr, &out.handle), "Create image");
    VkMemoryRequirements req{};
    vkGetImageMemoryRequirements(device, out.handle, &req);
    VkMemoryAllocateInfo mi{VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO};
    mi.allocationSize = req.size;
    mi.memoryTypeIndex = type(req.memoryTypeBits, VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT);
    check(vkAllocateMemory(device, &mi, nullptr, &out.memory), "Allocate image");
    check(vkBindImageMemory(device, out.handle, out.memory, 0), "Bind image");
    out.view = view(out.handle, format, levels, slices);
    if (usage & VK_IMAGE_USAGE_SAMPLED_BIT) {
      VkSamplerCreateInfo si{VK_STRUCTURE_TYPE_SAMPLER_CREATE_INFO};
      si.magFilter = si.minFilter = VK_FILTER_LINEAR;
      si.mipmapMode = VK_SAMPLER_MIPMAP_MODE_LINEAR;
      si.addressModeU = flags & 8   ? VK_SAMPLER_ADDRESS_MODE_MIRRORED_REPEAT
                        : flags & 4 ? VK_SAMPLER_ADDRESS_MODE_REPEAT
                                    : VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE;
      si.addressModeV = flags & 32 ? VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE : si.addressModeU;
      si.addressModeW = slices > 1 ? si.addressModeU : VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE;
      si.maxLod = float(levels - 1);
      if (levels > 1 && anisotropy) {
        si.anisotropyEnable = true;
        si.maxAnisotropy = std::min(8.f, properties.limits.maxSamplerAnisotropy);
      }
      if (format == depth) {
        si.compareEnable = true;
        si.compareOp = VK_COMPARE_OP_LESS_OR_EQUAL;
      }
      check(vkCreateSampler(device, &si, nullptr, &out.sampler), "Create texture sampler");
    }
  } catch (...) {
    destroy(out);
    throw;
  }
  return out;
}
void Renderer::destroy(Image& b) {
  vkDestroySampler(device, b.sampler, nullptr);
  vkDestroyImageView(device, b.view, nullptr);
  vkDestroyImage(device, b.handle, nullptr);
  vkFreeMemory(device, b.memory, nullptr);
  b = {};
}

void Renderer::uploadBegin() {
  if (uploads) return;
  VkCommandBufferAllocateInfo ai{VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO};
  ai.commandPool = transferPool;
  ai.commandBufferCount = 1;
  ai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
  check(vkAllocateCommandBuffers(device, &ai, &uploads), "Allocate upload list");
  VkCommandBufferBeginInfo bi{VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO};
  bi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
  check(vkBeginCommandBuffer(uploads, &bi), "Begin upload list");
}
void Renderer::flush() {
  if (!uploads) return;
  check(vkEndCommandBuffer(uploads), "End upload list");
  VkSubmitInfo submit{VK_STRUCTURE_TYPE_SUBMIT_INFO};
  submit.commandBufferCount = 1;
  submit.pCommandBuffers = &uploads;
  check(vkQueueSubmit(queue, 1, &submit, {}), "Submit texture upload");
  check(vkQueueWaitIdle(queue), "Complete texture upload");
  vkFreeCommandBuffers(device, transferPool, 1, &uploads);
  uploads = {};
  for (auto& b : pending) destroy(b);
  pending.clear();
  pendingBytes = 0;
}

// Copy a level or just its dirty regions. Generate the complete mip chain
// on the graphics queue. A repeated HUD upload has its own frame fence.
void Renderer::copyPixels(VkCommandBuffer cmd, const Image& target, VkBuffer src, bool first,
                          std::span<const VkBufferImageCopy> regions) {
  auto transition = [&](uint32_t level, uint32_t count, VkImageLayout from, VkImageLayout to) {
    const bool read = from == VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL;
    const bool write = from == VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;
    const bool sampled = to == VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
    VkImageMemoryBarrier b{VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER};
    b.oldLayout = from;
    b.newLayout = to;
    b.image = target.handle;
    b.srcQueueFamilyIndex = b.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
    b.subresourceRange = {VK_IMAGE_ASPECT_COLOR_BIT, level, count, 0, 1};
    b.srcAccessMask = read                                ? VK_ACCESS_TRANSFER_READ_BIT
                      : write                             ? VK_ACCESS_TRANSFER_WRITE_BIT
                      : from == VK_IMAGE_LAYOUT_UNDEFINED ? 0
                                                          : VK_ACCESS_SHADER_READ_BIT;
    b.dstAccessMask = sampled ? VK_ACCESS_SHADER_READ_BIT
                              : (to == VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL ? VK_ACCESS_TRANSFER_READ_BIT
                                                                            : VK_ACCESS_TRANSFER_WRITE_BIT);
    const auto a = (read || write)                     ? VK_PIPELINE_STAGE_TRANSFER_BIT
                   : from == VK_IMAGE_LAYOUT_UNDEFINED ? VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT
                                                       : VK_PIPELINE_STAGE_FRAGMENT_SHADER_BIT;
    vkCmdPipelineBarrier(cmd, a,
                         sampled ? (target.slices > 1 ? VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT
                                                      : VK_PIPELINE_STAGE_FRAGMENT_SHADER_BIT)
                                 : VK_PIPELINE_STAGE_TRANSFER_BIT,
                         0, 0, nullptr, 0, nullptr, 1, &b);
  };
  transition(0, target.levels, first ? VK_IMAGE_LAYOUT_UNDEFINED : VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
             VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
  auto [w, h] = target.extent;
  VkBufferImageCopy copy{};
  copy.imageSubresource = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1};
  copy.imageExtent = {w, h, target.slices};
  if (regions.empty()) regions = {&copy, 1};
  vkCmdCopyBufferToImage(cmd, src, target.handle, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
                         uint32_t(regions.size()), regions.data());
  for (uint32_t level = 1; level < target.levels; level++) {
    transition(level - 1, 1, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
    VkImageBlit blit{};
    blit.srcSubresource = {VK_IMAGE_ASPECT_COLOR_BIT, level - 1, 0, 1};
    blit.srcOffsets[1] = {int(w), int(h), 1};
    w = std::max(w / 2, 1u);
    h = std::max(h / 2, 1u);
    blit.dstSubresource = {VK_IMAGE_ASPECT_COLOR_BIT, level, 0, 1};
    blit.dstOffsets[1] = {int(w), int(h), 1};
    vkCmdBlitImage(cmd, target.handle, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, target.handle,
                   VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &blit, VK_FILTER_LINEAR);
    transition(level - 1, 1, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL,
               VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
  }
  transition(target.levels - 1, 1, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
             VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
}

int Renderer::texture(Bytes pixels, uint32_t w, uint32_t h, unsigned flags) {
  const uint32_t limit = std::min(8192u, properties.limits.maxImageDimension2D);
  require(w && h && w <= limit && h <= limit && pixels.size() == size_t(w) * h * 4, "Invalid RGBA texture");
  require(textures.size() < 1024, "Texture table capacity reached");
  if (pendingBytes + pixels.size() > 96u * 1024 * 1024) flush();
  auto format = flags & 1 ? VK_FORMAT_R8G8B8A8_SRGB : VK_FORMAT_R8G8B8A8_UNORM;
  uint32_t levels = flags & 16 ? std::bit_width(std::max(w, h)) : 1;
  textures.push_back(
      image({w, h}, format,
            VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT,
            VK_SAMPLE_COUNT_1_BIT, levels, flags));
  pending.push_back(buffer(pixels.size(), VK_BUFFER_USAGE_TRANSFER_SRC_BIT));
  pendingBytes += pixels.size();
  auto& stage = pending.back();
  if (flags & 2) {
    for (uint32_t y = 0; y < h; y++) stage.assign(pixels.data() + (h - y - 1) * w * 4, w * 4, y * w * 4);
  } else
    stage.assign(pixels.data(), pixels.size());
  uploadBegin();
  copyPixels(uploads, textures.back(), stage.handle, true);
  return int(textures.size() - 1);
}
int Renderer::geometry(Floats points, std::span<const uint32_t> ix, bool temporary) {
  require(points.size() % vertexStride == 0 && !points.empty(), "Invalid vertex stream");
  const auto n = uint32_t(points.size() / vertexStride);
  require(std::all_of(ix.begin(), ix.end(), [n](auto i) { return i < n; }), "Invalid mesh index");
  Geometry g;
  g.vertices = n;
  g.indices = uint32_t(ix.size());
  const size_t vb = points.size_bytes(), ib = ix.size_bytes();
  if (temporary) {
    // A posed defeat model is immutable. Stream just the shader parameters
    // each frame and reclaim its unique vertex allocation after the last draw.
    auto& data = g.temporary;
    data = buffer(vb + ib, VK_BUFFER_USAGE_VERTEX_BUFFER_BIT | VK_BUFFER_USAGE_INDEX_BUFFER_BIT, true);
    data.assign(points.data(), vb);
    data.assign(ix.data(), ib, vb);
    g.positions = g.elements = data.handle;
    g.firstIndex = uint32_t(vb / sizeof(uint32_t));
  } else {
    constexpr size_t vsize = vertexStride * sizeof(float);
    if (vertexPages.empty() || vertexCount * vsize + vb > vertexPages.back().bytes) {
      vertexPages.push_back(
          buffer(std::max<size_t>(64u << 20, vb), VK_BUFFER_USAGE_VERTEX_BUFFER_BIT, true));
      vertexCount = 0;
    }
    auto& v = vertexPages.back();
    v.assign(points.data(), vb, vertexCount * vsize);
    g.positions = v.handle;
    g.vertex = vertexCount;
    vertexCount += n;
    if (ib) {
      if (indexPages.empty() || indexCount * sizeof(uint32_t) + ib > indexPages.back().bytes) {
        indexPages.push_back(
            buffer(std::max<size_t>(16u << 20, ib), VK_BUFFER_USAGE_INDEX_BUFFER_BIT, true));
        indexCount = 0;
      }
      auto& i = indexPages.back();
      i.assign(ix.data(), ib, indexCount * sizeof(uint32_t));
      g.elements = i.handle;
      g.firstIndex = indexCount;
      indexCount += g.indices;
    }
  }
  if (!freeMeshes.empty()) {
    auto id = freeMeshes.back();
    freeMeshes.pop_back();
    meshes[id] = g;
    return int(id);
  }
  meshes.push_back(g);
  return int(meshes.size() - 1);
}
void Renderer::retire(uint32_t id) {
  auto& g = meshes.at(id);
  require(g.temporary.handle, "Expected a transient geometry");
  garbage.push_back({g.temporary, number + flight - 1});
  g = {};
  freeMeshes.push_back(id);
}
void Renderer::releaseMeshes() {
  for (auto& g : meshes)
    if (g.temporary.handle) destroy(g.temporary);
  for (auto& t : garbage) destroy(t.storage);
  for (auto& b : vertexPages) destroy(b);
  for (auto& b : indexPages) destroy(b);
  vertexCount = indexCount = 0;
  meshes.clear();
  freeMeshes.clear();
  garbage.clear();
  vertexPages.clear();
  indexPages.clear();
}
VkDescriptorSet Renderer::descriptor(VkDescriptorPool pool, VkDescriptorSetLayout definition) {
  VkDescriptorSet out{};
  VkDescriptorSetAllocateInfo ai{VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO};
  ai.descriptorPool = pool;
  ai.descriptorSetCount = 1;
  ai.pSetLayouts = &definition;
  check(vkAllocateDescriptorSets(device, &ai, &out), "Allocate descriptor set");
  return out;
}
int Renderer::material(std::span<const uint32_t> tex) {
  require(tex.size() == 5, "Expected five material texture indices");
  VkDescriptorSet set = descriptor(materials, materialLayout);
  std::array<VkDescriptorImageInfo, 5> info{};
  std::array<VkWriteDescriptorSet, 5> writes{};
  for (unsigned i = 0; i < 5; i++) {
    const auto& img = textures.at(tex[i]);
    info[i] = {img.sampler, img.view, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL};
    auto& a = writes[i];
    a.sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
    a.dstSet = set;
    a.dstBinding = i;
    a.descriptorCount = 1;
    a.descriptorType = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER;
    a.pImageInfo = &info[i];
  }
  vkUpdateDescriptorSets(device, writes.size(), writes.data(), 0, nullptr);
  paints.push_back({set});
  return int(paints.size() - 1);
}

void Renderer::bindFrame(Frame& frame, const FrameData& data) {
  require(data.uniforms.size() == globalFloats, "Expected current view uniforms");
  require(data.instances.size() % instanceStride == 0 && data.dynamic.size() % vertexStride == 0 &&
              data.draws.size() % drawStride == 0 && data.instruments.size() % instrumentStride == 0,
          "Invalid native scene packet");
  frame.globals.assign(data.uniforms.data(), data.uniforms.size_bytes());
  if (frame.instances.bytes < data.instances.size_bytes()) {
    destroy(frame.instances);
    frame.instances = buffer(std::bit_ceil(data.instances.size_bytes()),
                             VK_BUFFER_USAGE_VERTEX_BUFFER_BIT | VK_BUFFER_USAGE_STORAGE_BUFFER_BIT);
  }
  if (!reusing(data)) frame.instances.assign(data.instances.data(), data.instances.size_bytes());
  // Append the display-space primitives to the transient geometry buffer.
  // Each in-flight slot owns its own copy until its fence is signalled.
  const size_t pointerOffset = data.dynamic.size_bytes() + data.instruments.size_bytes();
  const size_t streamBytes = pointerOffset + data.pointer.size_bytes();
  if (frame.stream.bytes < streamBytes) {
    destroy(frame.stream);
    frame.stream = buffer(std::bit_ceil(streamBytes), VK_BUFFER_USAGE_VERTEX_BUFFER_BIT);
  }
  if (!reusing(data)) frame.stream.assign(data.dynamic.data(), data.dynamic.size_bytes());
  frame.stream.assign(data.instruments.data(), data.instruments.size_bytes(), data.dynamic.size_bytes());
  frame.stream.assign(data.pointer.data(), data.pointer.size_bytes(), pointerOffset);
  auto resizeLayer = [&](Layer& layer, const Surface& src) {
    auto w = src.width, h = src.height;
    require(w && h && w <= 8192 && h <= 8192 && src.serial && src.pixels.size() == size_t(w) * h * 4,
            "Invalid interface surface");
    if (layer.image.extent.width == w && layer.image.extent.height == h) return;
    destroy(layer.upload);
    destroy(layer.image);
    layer.image = image({w, h}, VK_FORMAT_R8G8B8A8_UNORM,
                        VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT);
    layer.upload = buffer(src.pixels.size(), VK_BUFFER_USAGE_TRANSFER_SRC_BIT);
    layer.serial = 0;
  };
  resizeLayer(frame.radar, data.radar);
  resizeLayer(frame.menu, data.menu);
  std::array<VkWriteDescriptorSet, 15> writes{};
  VkDescriptorImageInfo menu{frame.menu.image.sampler, frame.menu.image.view,
                             VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL};
  auto& layer = writes[12];
  layer.sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
  layer.dstSet = frame.bindings;
  layer.dstBinding = 15;
  layer.descriptorType = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER;
  layer.descriptorCount = 1;
  layer.pImageInfo = &menu;
  VkDescriptorImageInfo atlas{gateColor.sampler, gateColor.view,
                              VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL};
  writes[13] = layer;
  writes[13].dstBinding = 16;
  writes[13].pImageInfo = &atlas;
  VkDescriptorBufferInfo uniform{frame.globals.handle, 0, globalFloats * 4};
  auto& a = writes[0];
  a.sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
  a.dstSet = frame.bindings;
  a.descriptorCount = 1;
  a.descriptorType = VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER;
  a.pBufferInfo = &uniform;
  std::array<VkDescriptorImageInfo, 11> info{};
  const Image* inputs[]{&shadows[0],        &shadows[1],  &skyColor,  &textures.at(data.sky),
                        &frame.radar.image, &gas,         &flowAtlas, &noiseAtlas,
                        &illuminated,       &illuminated, &gas};
  // Low and the garage never dispatch the fire kernels. Keep the 3D
  // descriptors valid without loading the animation or noise atlases.
  const bool havePlume = flowAtlas.handle && noiseAtlas.handle;
  for (unsigned i = 0; i < info.size(); i++) {
    const bool fallback = !havePlume && (i == 6 || i == 7);
    const auto& tex = fallback ? illuminated : *inputs[i];
    auto layout = i < 2              ? VK_IMAGE_LAYOUT_DEPTH_STENCIL_READ_ONLY_OPTIMAL
                  : fallback || i == 5 || i >= 8 ? VK_IMAGE_LAYOUT_GENERAL
                                     : VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
    info[i] = {i < 9 ? tex.sampler : VK_NULL_HANDLE, tex.view, layout};
    auto& b = writes[i + 1];
    b.sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
    b.dstSet = frame.bindings;
    b.dstBinding = i + 1;
    b.descriptorCount = 1;
    b.descriptorType =
        i >= 9 ? VK_DESCRIPTOR_TYPE_STORAGE_IMAGE : VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER;
    b.pImageInfo = &info[i];
  }
  VkDescriptorBufferInfo joints{frame.instances.handle, 0, VK_WHOLE_SIZE};
  auto& poses = writes.back();
  poses.sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
  poses.dstSet = frame.bindings;
  poses.dstBinding = 14;
  poses.descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
  poses.descriptorCount = 1;
  poses.pBufferInfo = &joints;
  vkUpdateDescriptorSets(device, writes.size(), writes.data(), 0, nullptr);
}
}  // namespace sky
