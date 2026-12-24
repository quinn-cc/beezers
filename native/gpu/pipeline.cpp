#include <fstream>
#include <filesystem>

#include "renderer.hpp"

namespace sky {
namespace {
constexpr auto stages = VK_SHADER_STAGE_VERTEX_BIT | VK_SHADER_STAGE_FRAGMENT_BIT;
constexpr auto color = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
               depthWrite = VK_IMAGE_LAYOUT_DEPTH_STENCIL_ATTACHMENT_OPTIMAL;
VkAttachmentDescription attachment(VkFormat fmt, VkSampleCountFlagBits samples, VkImageLayout final,
                                   bool save = true, bool clear = true) {
  VkAttachmentDescription result{};
  result.format = fmt;
  result.samples = samples;
  result.loadOp = clear ? VK_ATTACHMENT_LOAD_OP_CLEAR : VK_ATTACHMENT_LOAD_OP_DONT_CARE;
  result.storeOp = save ? VK_ATTACHMENT_STORE_OP_STORE : VK_ATTACHMENT_STORE_OP_DONT_CARE;
  result.stencilLoadOp = VK_ATTACHMENT_LOAD_OP_DONT_CARE;
  result.stencilStoreOp = VK_ATTACHMENT_STORE_OP_DONT_CARE;
  result.initialLayout = VK_IMAGE_LAYOUT_UNDEFINED;
  result.finalLayout = final;
  return result;
}
}  // namespace
void Renderer::createLayouts() {
  auto make = [&](VkDescriptorSetLayout& set, VkDescriptorPool& pool, bool global, uint32_t count) {
    VkDescriptorSetLayoutBinding b[17]{};
    const unsigned slots = global ? (queries ? 17 : 15) : 5;
    for (unsigned i = 0; i < slots; i++) {
      auto& d = b[i];
      bool uniform = global && !i;
      d.binding = i;
      d.descriptorType = uniform   ? VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER
                         : i >= 10 ? VK_DESCRIPTOR_TYPE_STORAGE_IMAGE
                                   : VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER;
      d.descriptorCount = 1;
      d.stageFlags =
          (uniform || (!global && i == 0)) ? stages : VkShaderStageFlags(VK_SHADER_STAGE_FRAGMENT_BIT);
      if (global && i >= 12)
        d.descriptorType =
            i == 12 ? VK_DESCRIPTOR_TYPE_ACCELERATION_STRUCTURE_KHR : VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
      if (global && i >= slots - 2) {
        d.binding = 17 + i - slots;
        d.descriptorType = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER;
      }
      if (global && i == slots - 3) {
        d.binding = 14;
        d.stageFlags = VK_SHADER_STAGE_VERTEX_BIT;
        d.descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
      }
      if (global && i >= 7 && i < 12) d.stageFlags = VK_SHADER_STAGE_COMPUTE_BIT;
      if (global && (i == 0 || i == 3)) d.stageFlags |= VK_SHADER_STAGE_COMPUTE_BIT;
    }
    VkDescriptorSetLayoutCreateInfo lc{VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO};
    lc.bindingCount = slots;
    lc.pBindings = b;
    check(vkCreateDescriptorSetLayout(device, &lc, nullptr, &set), "Descriptor layout");
    VkDescriptorPoolSize capacities[] = {
        {VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, count * (global ? 11u : 5u)},
        {VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER, count},
        {VK_DESCRIPTOR_TYPE_STORAGE_IMAGE, count * 2},
        {VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 2 * count},
        {VK_DESCRIPTOR_TYPE_ACCELERATION_STRUCTURE_KHR, count}};
    VkDescriptorPoolCreateInfo pc{VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO};
    pc.maxSets = count;
    pc.poolSizeCount = global ? (queries ? 5 : 4) : 1;
    pc.pPoolSizes = capacities;
    check(vkCreateDescriptorPool(device, &pc, nullptr, &pool), "Descriptor pool");
  };
  make(frameLayout, descriptors, true, flight);
  make(materialLayout, materials, false, 2048);
  const VkDescriptorSetLayout sets[] = {frameLayout, materialLayout};
  const VkPushConstantRange push{stages, 0, 80};
  VkPipelineLayoutCreateInfo ci{VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO};
  ci.setLayoutCount = 2;
  ci.pSetLayouts = sets;
  ci.pushConstantRangeCount = 1;
  ci.pPushConstantRanges = &push;
  check(vkCreatePipelineLayout(device, &ci, nullptr, &layout), "Pipeline layout");
}
VkSemaphore Renderer::semaphore() {
  VkSemaphoreCreateInfo info{VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO};
  VkSemaphore out{};
  check(vkCreateSemaphore(device, &info, nullptr, &out), "Create semaphore");
  return out;
}
void Renderer::createFrames() {
  for (auto& f : frames) {
    VkCommandPoolCreateInfo pc{VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO};
    pc.queueFamilyIndex = family;
    pc.flags = VK_COMMAND_POOL_CREATE_TRANSIENT_BIT;
    check(vkCreateCommandPool(device, &pc, nullptr, &f.pool), "Create frame command pool");
    VkCommandBufferAllocateInfo ai{VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO};
    ai.commandPool = f.pool;
    ai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
    ai.commandBufferCount = 1;
    check(vkAllocateCommandBuffers(device, &ai, &f.cmd), "Create frame command list");
    VkFenceCreateInfo fc{VK_STRUCTURE_TYPE_FENCE_CREATE_INFO};
    fc.flags = VK_FENCE_CREATE_SIGNALED_BIT;
    check(vkCreateFence(device, &fc, nullptr, &f.finished), "Create frame fence");
    if (surface) f.acquired = semaphore();
    if (timings) {
      VkQueryPoolCreateInfo info{VK_STRUCTURE_TYPE_QUERY_POOL_CREATE_INFO};
      info.queryType = VK_QUERY_TYPE_TIMESTAMP;
      info.queryCount = 4;
      check(vkCreateQueryPool(device, &info, nullptr, &f.queries), "Create timestamp queries");
    }
    f.bindings = descriptor(descriptors, frameLayout);
    f.globals = buffer(globalFloats * 4, VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT);
    f.instances = buffer(4u << 20, VK_BUFFER_USAGE_VERTEX_BUFFER_BIT | VK_BUFFER_USAGE_STORAGE_BUFFER_BIT);
    f.stream = buffer(12u << 20, VK_BUFFER_USAGE_VERTEX_BUFFER_BIT);
  }
}
VkFramebuffer Renderer::framebuffer(VkRenderPass pass, std::span<const VkImageView> views,
                                    VkExtent2D extent) {
  VkFramebufferCreateInfo ci{VK_STRUCTURE_TYPE_FRAMEBUFFER_CREATE_INFO};
  ci.width = extent.width;
  ci.height = extent.height;
  ci.layers = 1;
  ci.renderPass = pass;
  ci.attachmentCount = views.size();
  ci.pAttachments = views.data();
  VkFramebuffer result{};
  check(vkCreateFramebuffer(device, &ci, nullptr, &result), "Create framebuffer");
  return result;
}

void Renderer::createPasses() {
  // World and shadow images are shared. Account for sampling in the
  // previous frame as well as writes in the preceding subpass.
  auto create = [&](VkRenderPass& out, std::span<const VkAttachmentDescription> attachments, bool rgb,
                    bool z, bool resolve, bool last) {
    VkAttachmentReference c{0, color}, d{rgb ? 1u : 0u, depthWrite}, r{2, color};
    VkSubpassDescription sub{};
    sub.pipelineBindPoint = VK_PIPELINE_BIND_POINT_GRAPHICS;
    if (rgb) {
      sub.colorAttachmentCount = 1;
      sub.pColorAttachments = &c;
    }
    if (z) sub.pDepthStencilAttachment = &d;
    if (resolve) sub.pResolveAttachments = &r;
    VkPipelineStageFlags output = 0;
    VkAccessFlags writes = 0;
    if (rgb) {
      output |= VK_PIPELINE_STAGE_COLOR_ATTACHMENT_OUTPUT_BIT;
      writes |= VK_ACCESS_COLOR_ATTACHMENT_WRITE_BIT;
    }
    if (z) {
      output |= VK_PIPELINE_STAGE_EARLY_FRAGMENT_TESTS_BIT | VK_PIPELINE_STAGE_LATE_FRAGMENT_TESTS_BIT;
      writes |= VK_ACCESS_DEPTH_STENCIL_ATTACHMENT_WRITE_BIT;
    }
    const VkPipelineStageFlags reads =
        last ? VK_PIPELINE_STAGE_TRANSFER_BIT
             : (VK_PIPELINE_STAGE_FRAGMENT_SHADER_BIT | VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT);
    const VkAccessFlags readAccess = last ? VK_ACCESS_TRANSFER_READ_BIT : VK_ACCESS_SHADER_READ_BIT;
    VkSubpassDependency deps[] = {
        {VK_SUBPASS_EXTERNAL, 0, output | reads, output, writes | readAccess, writes, 0},
        {0, VK_SUBPASS_EXTERNAL, output, reads, writes, readAccess, 0}};
    VkRenderPassCreateInfo ci{VK_STRUCTURE_TYPE_RENDER_PASS_CREATE_INFO};
    ci.attachmentCount = attachments.size();
    ci.pAttachments = attachments.data();
    ci.subpassCount = 1;
    ci.pSubpasses = &sub;
    ci.dependencyCount = 2;
    ci.pDependencies = deps;
    check(vkCreateRenderPass(device, &ci, nullptr, &out), "Create render pass");
  };
  auto one = VK_SAMPLE_COUNT_1_BIT;
  auto single = attachment(depth, one, VK_IMAGE_LAYOUT_DEPTH_STENCIL_READ_ONLY_OPTIMAL);
  create(sunPass, {&single, 1}, false, true, false, false);
  const bool multi = sampleCount != one;
  const VkAttachmentDescription targets[] = {
      attachment(hdr, sampleCount, multi ? color : VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, !multi),
      attachment(depth, sampleCount, depthWrite, false),
      attachment(hdr, one, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, true, false)};
  create(worldPass, {targets, multi ? 3u : 2u}, true, true, multi, false);
  const VkAttachmentDescription atlas[] = {
      attachment(hdr, one, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL),
      attachment(depth, one, depthWrite, false)};
  create(gatePass, atlas, true, true, false, false);
  single = attachment(screenFormat, one,
                      surface ? VK_IMAGE_LAYOUT_PRESENT_SRC_KHR : VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL,
                      true, false);
  create(finalPass, {&single, 1}, true, false, false, true);
}

VkShaderModule Renderer::module(const char* file) {
  std::string path = opts.shaders + "/" + file + ".spv";
  std::ifstream in(std::filesystem::path(std::u8string(path.begin(), path.end())), std::ios::ate | std::ios::binary);
  if (!in) throw std::runtime_error("Missing shader " + path);
  const auto bytes = in.tellg();
  require(bytes > 0 && bytes < 4 * 1024 * 1024 && bytes % 4 == 0, "Invalid shader size");
  std::vector<uint32_t> data(bytes / 4);
  in.seekg(0);
  in.read(reinterpret_cast<char*>(data.data()), bytes);
  require(bool(in), "Cannot read shader");
  VkShaderModuleCreateInfo ci{VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO};
  ci.pCode = data.data();
  ci.codeSize = bytes;
  VkShaderModule out{};
  check(vkCreateShaderModule(device, &ci, nullptr, &out), "Load shader");
  return out;
}

VkPipeline Renderer::pipeline(const char* vert, const char* frag, VkRenderPass pass, int blend,
                              bool doubleSided) {
  bool screen = std::strcmp(vert, "screen.vert") == 0;
  bool instrument = std::strcmp(vert, "instruments.vert") == 0;
  bool shadow = pass == sunPass;
  // Draws share two bindings. Static and transient geometry can alternate
  // without changing pipeline or allocating a descriptor for each pose.
  VkVertexInputBindingDescription buffers[] = {{0, vertexStride * 4, VK_VERTEX_INPUT_RATE_VERTEX},
                                               {1, instanceStride * 4, VK_VERTEX_INPUT_RATE_INSTANCE}};
  std::vector<VkVertexInputAttributeDescription> attrs;
  if (instrument) {
    buffers[0] = {0, instrumentStride * 4, VK_VERTEX_INPUT_RATE_INSTANCE};
    for (unsigned i = 0; i < instrumentStride / 4; ++i)
      attrs.push_back({i, 0, VK_FORMAT_R32G32B32A32_SFLOAT, i * 16});
  } else if (!screen) {
    attrs.push_back({0, 0, VK_FORMAT_R32G32B32_SFLOAT, 0});
    if (!shadow) attrs.push_back({1, 0, VK_FORMAT_R32G32B32_SFLOAT, 12});
    attrs.push_back({2, 0, VK_FORMAT_R32G32_SFLOAT, 24});
    attrs.push_back({3, 0, VK_FORMAT_R32G32B32A32_SFLOAT, 32});
    for (unsigned i = 0; i < 6u; i++)
      if (!shadow || i != 4) attrs.push_back({i + 4, 1, VK_FORMAT_R32G32B32A32_SFLOAT, i * 16});
  }
  VkPipelineVertexInputStateCreateInfo input{VK_STRUCTURE_TYPE_PIPELINE_VERTEX_INPUT_STATE_CREATE_INFO};
  input.vertexBindingDescriptionCount = screen ? 0 : instrument ? 1 : 2;
  input.pVertexBindingDescriptions = buffers;
  input.vertexAttributeDescriptionCount = attrs.size();
  input.pVertexAttributeDescriptions = attrs.data();
  VkPipelineInputAssemblyStateCreateInfo assembly{
      VK_STRUCTURE_TYPE_PIPELINE_INPUT_ASSEMBLY_STATE_CREATE_INFO};
  assembly.topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST;
  VkPipelineViewportStateCreateInfo viewport{VK_STRUCTURE_TYPE_PIPELINE_VIEWPORT_STATE_CREATE_INFO};
  viewport.viewportCount = viewport.scissorCount = 1;
  VkPipelineRasterizationStateCreateInfo raster{VK_STRUCTURE_TYPE_PIPELINE_RASTERIZATION_STATE_CREATE_INFO};
  raster.polygonMode = VK_POLYGON_MODE_FILL;
  raster.lineWidth = 1;
  raster.frontFace = VK_FRONT_FACE_COUNTER_CLOCKWISE;
  raster.cullMode = doubleSided ? VK_CULL_MODE_NONE : VK_CULL_MODE_BACK_BIT;
  if (shadow) {
    raster.depthBiasEnable = true;
    raster.depthBiasConstantFactor = 1.35f;
    raster.depthBiasSlopeFactor = 1.45f;
  }
  VkPipelineMultisampleStateCreateInfo ms{VK_STRUCTURE_TYPE_PIPELINE_MULTISAMPLE_STATE_CREATE_INFO};
  ms.rasterizationSamples = pass == worldPass ? sampleCount : VK_SAMPLE_COUNT_1_BIT;
  VkPipelineDepthStencilStateCreateInfo z{VK_STRUCTURE_TYPE_PIPELINE_DEPTH_STENCIL_STATE_CREATE_INFO};
  z.depthTestEnable = pass != finalPass;
  z.depthWriteEnable = !blend && !screen;
  z.depthCompareOp = shadow ? VK_COMPARE_OP_LESS_OR_EQUAL : VK_COMPARE_OP_GREATER_OR_EQUAL;
  VkPipelineColorBlendAttachmentState state{};
  state.colorWriteMask = VK_COLOR_COMPONENT_R_BIT | VK_COLOR_COMPONENT_G_BIT | VK_COLOR_COMPONENT_B_BIT;
  if (!blend)
    state.colorWriteMask |= VK_COLOR_COMPONENT_A_BIT;
  else {
    // The opaque scene stores linear depth in alpha for the lens pass.
    state.blendEnable = true;
    state.srcColorBlendFactor = VK_BLEND_FACTOR_SRC_ALPHA;
    state.dstColorBlendFactor = blend == 2 ? VK_BLEND_FACTOR_ONE : VK_BLEND_FACTOR_ONE_MINUS_SRC_ALPHA;
    state.colorBlendOp = VK_BLEND_OP_ADD;
  }
  VkPipelineColorBlendStateCreateInfo mix{VK_STRUCTURE_TYPE_PIPELINE_COLOR_BLEND_STATE_CREATE_INFO};
  mix.attachmentCount = shadow ? 0 : 1;
  mix.pAttachments = &state;
  const VkDynamicState dynamic[] = {VK_DYNAMIC_STATE_VIEWPORT, VK_DYNAMIC_STATE_SCISSOR};
  VkPipelineDynamicStateCreateInfo dyn{VK_STRUCTURE_TYPE_PIPELINE_DYNAMIC_STATE_CREATE_INFO};
  dyn.dynamicStateCount = 2;
  dyn.pDynamicStates = dynamic;
  VkPipelineShaderStageCreateInfo steps[2]{};
  for (unsigned i = 0; i < 2; i++) {
    auto& stage = steps[i];
    stage.sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
    stage.stage = i ? VK_SHADER_STAGE_FRAGMENT_BIT : VK_SHADER_STAGE_VERTEX_BIT;
    stage.pName = "main";
  }
  steps[0].module = module(vert);
  try {
    steps[1].module = module(frag);
  } catch (...) {
    vkDestroyShaderModule(device, steps[0].module, nullptr);
    throw;
  }
  VkGraphicsPipelineCreateInfo ci{VK_STRUCTURE_TYPE_GRAPHICS_PIPELINE_CREATE_INFO};
  ci.stageCount = 2;
  ci.pStages = steps;
  ci.pVertexInputState = &input;
  ci.pInputAssemblyState = &assembly;
  ci.pViewportState = &viewport;
  ci.pRasterizationState = &raster;
  ci.pMultisampleState = &ms;
  ci.pDepthStencilState = &z;
  ci.pColorBlendState = &mix;
  ci.pDynamicState = &dyn;
  ci.layout = layout;
  ci.renderPass = pass;
  VkPipeline result{};
  auto status = vkCreateGraphicsPipelines(device, cache, 1, &ci, nullptr, &result);
  for (auto& step : steps) vkDestroyShaderModule(device, step.module, nullptr);
  check(status, "Build graphics pipeline");
  return result;
}
void Renderer::createPipelines() {
  sun = pipeline("sun.vert", "sun.frag", sunPass);
  // Secondary views share meshes and lighting. Keep ray queries, post
  // effects and aperture sampling exclusive to the primary view.
  gateSky = pipeline("screen.vert", "sky.frag", gatePass);
  gateOpaque = pipeline("world.vert", "world.frag", gatePass, 0, false);
  gateDouble = pipeline("world.vert", "world.frag", gatePass);
  gateTranslucent = pipeline("world.vert", "world.frag", gatePass, 1);
  gateAdd = pipeline("world.vert", "world.frag", gatePass, 2);
  gateSurface = pipeline("world.vert", "gate.frag", worldPass);
  skyDome = pipeline("screen.vert", "sky.frag", worldPass);
  opaque = pipeline("world.vert", queries ? "trace.frag" : "world.frag", worldPass, 0, false);
  opaqueDouble = pipeline("world.vert", queries ? "trace.frag" : "world.frag", worldPass);
  translucent = pipeline("world.vert", queries ? "trace.frag" : "world.frag", worldPass, 1);
  additive = pipeline("world.vert", queries ? "trace.frag" : "world.frag", worldPass, 2);
  for (unsigned i = 0; i < effects.size(); i++) {
    const auto id = i + 9;
    const auto name = "effect" + std::to_string(id);
    const int blend = id == 15 ? 0 : (id == 10 || id == 18) ? 2 : 1;
    effects[i] = pipeline((name + ".vert").c_str(), (name + ".frag").c_str(), worldPass, blend);
  }
  finish = pipeline("screen.vert", "display.frag", finalPass);
  instruments = pipeline("instruments.vert", "instruments.frag", finalPass, 1);
  prelight = compute("prelight.comp");
  march = compute("march.comp");
}
}  // namespace sky
