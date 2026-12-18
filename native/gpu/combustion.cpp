#include "renderer.hpp"

namespace sky {
VkPipeline Renderer::compute(const char* name) {
  VkComputePipelineCreateInfo ci{VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO};
  ci.layout = layout;
  ci.stage.sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
  ci.stage.stage = VK_SHADER_STAGE_COMPUTE_BIT;
  ci.stage.module = module(name);
  ci.stage.pName = "main";
  VkPipeline out{};
  const auto result = vkCreateComputePipelines(device, cache, 1, &ci, nullptr, &out);
  vkDestroyShaderModule(device, ci.stage.module, nullptr);
  check(result, "Compile combustion kernel");
  return out;
}

// Both 3D fields survive a room change. Only the selected simulation
// layers and their projected pixels change while a fireball is active.
void Renderer::plume(Bytes flow, Bytes vapor) {
  if (flowAtlas.handle && noiseAtlas.handle) return;
  require(flow.size() == 256u * 256 * 192 * 2 && vapor.size() == 64u * 64 * 64 * 4,
          "Invalid thermal field");
  auto put = [&](Image& dest, Bytes source, uint32_t w, uint32_t h, uint32_t d, VkFormat format,
                 bool repeat) {
    dest = image({w, h}, format, VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT,
                 VK_SAMPLE_COUNT_1_BIT, 1, repeat ? 4 : 0, d);
    pending.push_back(buffer(source.size(), VK_BUFFER_USAGE_TRANSFER_SRC_BIT));
    pendingBytes += source.size();
    auto& stage = pending.back();
    stage.assign(source.data(), source.size());
    uploadBegin();
    copyPixels(uploads, dest, stage.handle, true);
  };
  put(flowAtlas, flow, 256, 256, 192, VK_FORMAT_R8G8_UNORM, false);
  put(noiseAtlas, vapor, 64, 64, 64, VK_FORMAT_R8G8B8A8_UNORM, true);
}

void Renderer::combustion(VkCommandBuffer cmd, const Frame& f, const FrameData& data) {
  constexpr auto kernel = VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT;
  constexpr auto display = VK_PIPELINE_STAGE_FRAGMENT_SHADER_BIT;
  const auto params = data.uniforms.subspan(1056);
  const unsigned count = static_cast<unsigned>(params[0]);
  if (!count && !needsGasLayout) return;
  auto barrier = [&](const Image& img, VkPipelineStageFlags from, VkPipelineStageFlags to,
                     VkAccessFlags src, VkAccessFlags dst, bool initial = false) {
    VkImageMemoryBarrier b{VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER};
    b.srcQueueFamilyIndex = b.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
    b.image = img.handle;
    b.subresourceRange = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1};
    b.srcAccessMask = initial ? 0 : src;
    b.dstAccessMask = dst;
    b.oldLayout = initial ? VK_IMAGE_LAYOUT_UNDEFINED : VK_IMAGE_LAYOUT_GENERAL;
    b.newLayout = VK_IMAGE_LAYOUT_GENERAL;
    vkCmdPipelineBarrier(cmd, initial ? VkPipelineStageFlags(VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT) : from, to,
                         0, 0, nullptr, 0, nullptr, 1, &b);
  };
  // Earlier frames can still be reading either image when the CPU starts
  // the next frame. Order those reads against rewrites on the same queue.
  barrier(illuminated, kernel, kernel, VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT,
          VK_ACCESS_SHADER_WRITE_BIT, needsGasLayout);
  barrier(gas, kernel | display, kernel | display, VK_ACCESS_SHADER_WRITE_BIT | VK_ACCESS_SHADER_READ_BIT,
          VK_ACCESS_SHADER_WRITE_BIT | VK_ACCESS_SHADER_READ_BIT, needsGasLayout);
  needsGasLayout = false;
  if (!count) return;
  require(flowAtlas.handle && noiseAtlas.handle, "Missing 3D samples");
  const unsigned w = std::min(size.width, unsigned(params[2])),
                 h = std::min(size.height, unsigned(params[3]));
  const unsigned layers = static_cast<unsigned>(data.uniforms[1024]);
  require(w && h && count <= 64 && layers <= std::min(count, 4u), "Invalid plume shape");
  vkCmdBindDescriptorSets(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, layout, 0, 1, &f.bindings, 0, nullptr);
  if (layers) {
    vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, prelight);
    vkCmdDispatch(cmd, 8, 8, 32 * layers);
    barrier(illuminated, kernel, kernel, VK_ACCESS_SHADER_WRITE_BIT, VK_ACCESS_SHADER_READ_BIT);
  }
  vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, march);
  vkCmdDispatch(cmd, (w + 7) / 8, (h + 7) / 8, 1);
  barrier(gas, kernel, display, VK_ACCESS_SHADER_WRITE_BIT, VK_ACCESS_SHADER_READ_BIT);
}
}  // namespace sky
