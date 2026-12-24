#include <cmath>

#include "renderer.hpp"

namespace sky {
namespace {
constexpr uint32_t maxInstances = RayFrame::capacity, maxFaces = 220000;
constexpr auto bottom = VK_ACCELERATION_STRUCTURE_TYPE_BOTTOM_LEVEL_KHR;
constexpr auto top = VK_ACCELERATION_STRUCTURE_TYPE_TOP_LEVEL_KHR;
constexpr auto buildStage = VK_PIPELINE_STAGE_ACCELERATION_STRUCTURE_BUILD_BIT_KHR;
constexpr auto inputBuffer = VK_BUFFER_USAGE_ACCELERATION_STRUCTURE_BUILD_INPUT_READ_ONLY_BIT_KHR |
                             VK_BUFFER_USAGE_SHADER_DEVICE_ADDRESS_BIT;
constexpr auto scratchUsage =
    VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_SHADER_DEVICE_ADDRESS_BIT;
constexpr auto geometryInfo = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_BUILD_GEOMETRY_INFO_KHR;
constexpr auto buildDevice = VK_ACCELERATION_STRUCTURE_BUILD_TYPE_DEVICE_KHR;

void completeBuild(VkCommandBuffer cmd, VkPipelineStageFlags next) {
  VkMemoryBarrier b{VK_STRUCTURE_TYPE_MEMORY_BARRIER};
  b.srcAccessMask = VK_ACCESS_ACCELERATION_STRUCTURE_WRITE_BIT_KHR;
  b.dstAccessMask = VK_ACCESS_ACCELERATION_STRUCTURE_READ_BIT_KHR;
  vkCmdPipelineBarrier(cmd, buildStage, next, 0, 1, &b, 0, nullptr, 0, nullptr);
}
}  // namespace

// A 1.1 device can run the full raster path. Ask for the query extensions
// only when buffer addresses, SPIR-V 1.4 and the acceleration features coexist.
void Renderer::negotiateRays(VkDeviceCreateInfo& ci) {
  auto plain = [&] { check(vkCreateDevice(gpu, &ci, nullptr, &device), "Create graphics device"); };
  if (opts.disableQueries || properties.apiVersion < VK_API_VERSION_1_2) return plain();
  std::vector<const char*> enabled = {VK_KHR_DEFERRED_HOST_OPERATIONS_EXTENSION_NAME,
                                      VK_KHR_ACCELERATION_STRUCTURE_EXTENSION_NAME,
                                      VK_KHR_RAY_QUERY_EXTENSION_NAME};
  uint32_t n = 0;
  check(vkEnumerateDeviceExtensionProperties(gpu, nullptr, &n, nullptr), "List Vulkan extensions");
  std::vector<VkExtensionProperties> extensions(n);
  check(vkEnumerateDeviceExtensionProperties(gpu, nullptr, &n, extensions.data()), "Get Vulkan extensions");
  for (auto name : enabled) {
    if (std::none_of(extensions.begin(), extensions.end(),
                     [&](auto& e) { return !std::strcmp(name, e.extensionName); }))
      return plain();
  }
  VkPhysicalDeviceAccelerationStructurePropertiesKHR limits{
      VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_ACCELERATION_STRUCTURE_PROPERTIES_KHR};
  VkPhysicalDeviceProperties2 props{VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_PROPERTIES_2, &limits};
  vkGetPhysicalDeviceProperties2(gpu, &props);
  VkFormatProperties fmt{};
  vkGetPhysicalDeviceFormatProperties(gpu, VK_FORMAT_R32G32B32_SFLOAT, &fmt);
  if (limits.maxInstanceCount < maxInstances || !limits.maxPerStageDescriptorAccelerationStructures ||
      !(fmt.bufferFeatures & VK_FORMAT_FEATURE_ACCELERATION_STRUCTURE_VERTEX_BUFFER_BIT_KHR))
    return plain();
  VkPhysicalDeviceRayQueryFeaturesKHR query{VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_RAY_QUERY_FEATURES_KHR};
  VkPhysicalDeviceAccelerationStructureFeaturesKHR accel{
      VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_ACCELERATION_STRUCTURE_FEATURES_KHR, &query};
  VkPhysicalDeviceBufferDeviceAddressFeatures addr{
      VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_BUFFER_DEVICE_ADDRESS_FEATURES, &accel};
  VkPhysicalDeviceFeatures2 features{VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_FEATURES_2, &addr};
  vkGetPhysicalDeviceFeatures2(gpu, &features);
  if (!addr.bufferDeviceAddress || !accel.accelerationStructure || !query.rayQuery) return plain();
  accel = {VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_ACCELERATION_STRUCTURE_FEATURES_KHR, &query, VK_TRUE};
  addr = {VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_BUFFER_DEVICE_ADDRESS_FEATURES, &accel, VK_TRUE};
  auto plan = ci;
  plan.pNext = &addr;
  for (uint32_t i = 0; i < ci.enabledExtensionCount; ++i) enabled.push_back(ci.ppEnabledExtensionNames[i]);
  plan.enabledExtensionCount = enabled.size();
  plan.ppEnabledExtensionNames = enabled.data();
  VkDevice candidate{};
  if (vkCreateDevice(gpu, &plan, nullptr, &candidate) != VK_SUCCESS) return plain();
  const auto get = [&](auto& slot, const char* name) {
    slot = reinterpret_cast<std::remove_reference_t<decltype(slot)>>(vkGetDeviceProcAddr(candidate, name));
    return slot != nullptr;
  };
  if (!get(rt.bufferAddress, "vkGetBufferDeviceAddress") ||
      !get(rt.sizes, "vkGetAccelerationStructureBuildSizesKHR") ||
      !get(rt.create, "vkCreateAccelerationStructureKHR") ||
      !get(rt.destroy, "vkDestroyAccelerationStructureKHR") ||
      !get(rt.address, "vkGetAccelerationStructureDeviceAddressKHR") ||
      !get(rt.build, "vkCmdBuildAccelerationStructuresKHR")) {
    vkDestroyDevice(candidate, nullptr);
    return plain();
  }
  device = candidate;
  rt.alignment = limits.minAccelerationStructureScratchOffsetAlignment;
  rt.maxPrimitives = limits.maxPrimitiveCount;
  queries = true;
}

VkDeviceAddress Renderer::address(const Buffer& b) const {
  VkBufferDeviceAddressInfo info{VK_STRUCTURE_TYPE_BUFFER_DEVICE_ADDRESS_INFO};
  info.buffer = b.handle;
  return rt.bufferAddress(device, &info);
}
VkDeviceAddress Renderer::scratchAddress(const Buffer& b) const {
  const VkDeviceAddress mask = rt.alignment - 1;
  return (address(b) + mask) & ~mask;
}
Acceleration Renderer::acceleration(VkAccelerationStructureTypeKHR kind, VkDeviceSize size) {
  Acceleration item;
  item.storage = buffer(
      size,
      VK_BUFFER_USAGE_ACCELERATION_STRUCTURE_STORAGE_BIT_KHR | VK_BUFFER_USAGE_SHADER_DEVICE_ADDRESS_BIT,
      true, false);
  VkAccelerationStructureCreateInfoKHR create{VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_CREATE_INFO_KHR};
  create.type = kind;
  create.buffer = item.storage.handle;
  create.size = size;
  const auto result = rt.create(device, &create, nullptr, &item.handle);
  if (result != VK_SUCCESS) {
    destroy(item.storage);
    check(result, "Allocate ray geometry");
  }
  VkAccelerationStructureDeviceAddressInfoKHR info{
      VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_DEVICE_ADDRESS_INFO_KHR};
  info.accelerationStructure = item.handle;
  item.address = rt.address(device, &info);
  return item;
}
void Renderer::destroy(Acceleration& item) {
  if (item.handle) rt.destroy(device, item.handle, nullptr);
  destroy(item.storage);
  item = {};
}
void Renderer::releaseRays() {
  for (auto& f : frames) {
    destroy(f.rays.scene);
    destroy(f.rays.scratch);
    destroy(f.rays.instances);
    f.rays = {};
  }
  for (auto& mesh : rt.meshes) destroy(mesh);
  rt.meshes.clear();
  destroy(rt.triangles);
  rayTriangles = rayInstances = 0;
}

// The three spare lanes of each non-indexed triangle carry its linear
// colour. A single typed store supplies build input and hit shading.
int Renderer::rayMesh(Floats data) {
  require(queries && data.size() % 12 == 0, "Invalid ray geometry");
  if (data.empty() || data.size() / 12 > maxFaces - rayTriangles || data.size() / 12 > rt.maxPrimitives)
    return -1;
  const uint32_t count = data.size() / 12;
  if (!rt.triangles.handle)
    rt.triangles = buffer(maxFaces * 48, inputBuffer | VK_BUFFER_USAGE_STORAGE_BUFFER_BIT, true);
  rt.triangles.assign(data.data(), data.size_bytes(), 48 * rayTriangles);
  VkAccelerationStructureGeometryKHR shape{VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_GEOMETRY_KHR};
  shape.geometryType = VK_GEOMETRY_TYPE_TRIANGLES_KHR;
  shape.flags = VK_GEOMETRY_OPAQUE_BIT_KHR;
  auto& vertices = shape.geometry.triangles;
  vertices.sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_GEOMETRY_TRIANGLES_DATA_KHR;
  vertices.vertexFormat = VK_FORMAT_R32G32B32_SFLOAT;
  vertices.vertexData.deviceAddress = address(rt.triangles) + 48 * rayTriangles;
  vertices.vertexStride = 16;
  vertices.maxVertex = 3 * count - 1;
  vertices.indexType = VK_INDEX_TYPE_NONE_KHR;
  VkAccelerationStructureBuildGeometryInfoKHR b{geometryInfo};
  b.type = bottom;
  b.mode = VK_BUILD_ACCELERATION_STRUCTURE_MODE_BUILD_KHR;
  b.flags = VK_BUILD_ACCELERATION_STRUCTURE_PREFER_FAST_TRACE_BIT_KHR;
  b.geometryCount = 1;
  b.pGeometries = &shape;
  VkAccelerationStructureBuildSizesInfoKHR size{
      VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_BUILD_SIZES_INFO_KHR};
  rt.sizes(device, buildDevice, &b, &count, &size);
  rt.meshes.emplace_back(acceleration(bottom, size.accelerationStructureSize));
  auto& item = rt.meshes.back();
  item.first = rayTriangles;
  pending.push_back(buffer(size.buildScratchSize + rt.alignment, scratchUsage, true, false));
  b.dstAccelerationStructure = item.handle;
  b.scratchData.deviceAddress = scratchAddress(pending.back());
  const VkAccelerationStructureBuildRangeInfoKHR range{count};
  const auto* ranges = &range;
  uploadBegin();
  rt.build(uploads, 1, &b, &ranges);
  completeBuild(uploads, buildStage | VK_PIPELINE_STAGE_FRAGMENT_SHADER_BIT);
  rayTriangles += count;
  return int(rt.meshes.size() - 1);
}

// Keep independent instance trees and scratch buffers for both in-flight
// frames. Each frame fence has completed before we touch that frame's set.
void Renderer::traceFrame(VkCommandBuffer cmd, Frame& frame, Floats w) {
  auto& f = frame.rays;
  if (!rt.triangles.handle)
    rt.triangles = buffer(maxFaces * 48, inputBuffer | VK_BUFFER_USAGE_STORAGE_BUFFER_BIT, true);
  if (!f.instances.handle)
    f.instances = buffer(maxInstances * sizeof(VkAccelerationStructureInstanceKHR), inputBuffer);
  require(w[1060] >= 0 && w[1060] <= maxInstances, "Invalid reflection instance count");
  rayInstances = uint32_t(w[1060]);
  // A one-instance world can contain only a moving driver. Compare actual
  // poses and meshes per frame slot before reusing its acceleration tree.
  bool changed = f.count != rayInstances;
  for (uint32_t i = 0; i < rayInstances; i++) {
    const auto* v = w.data() + 1064 + i * 16;
    require(v[15] >= 0 && v[15] < rt.meshes.size(), "Unknown reflection mesh");
    const auto& mesh = rt.meshes[uint32_t(v[15])];
    VkAccelerationStructureInstanceKHR node{};
    std::memcpy(&node.transform, v, 12 * sizeof(float));
    node.instanceCustomIndex = mesh.first;
    node.mask = i == 0 ? 1 : 2;
    node.flags = VK_GEOMETRY_INSTANCE_TRIANGLE_FACING_CULL_DISABLE_BIT_KHR;
    node.accelerationStructureReference = mesh.address;
    if (changed || std::memcmp(&node, &f.previous[i], sizeof(node))) {
      f.previous[i] = node;
      changed = true;
    }
  }
  VkAccelerationStructureGeometryKHR shape{VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_GEOMETRY_KHR};
  shape.geometryType = VK_GEOMETRY_TYPE_INSTANCES_KHR;
  auto& instances = shape.geometry.instances;
  instances.sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_GEOMETRY_INSTANCES_DATA_KHR;
  instances.data.deviceAddress = address(f.instances);
  VkAccelerationStructureBuildGeometryInfoKHR b{geometryInfo};
  b.type = top;
  b.mode = VK_BUILD_ACCELERATION_STRUCTURE_MODE_BUILD_KHR;
  b.flags = VK_BUILD_ACCELERATION_STRUCTURE_PREFER_FAST_BUILD_BIT_KHR;
  b.geometryCount = 1;
  b.pGeometries = &shape;
  if (!f.scene.handle) {
    VkAccelerationStructureBuildSizesInfoKHR size{
        VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_BUILD_SIZES_INFO_KHR};
    rt.sizes(device, buildDevice, &b, &maxInstances, &size);
    f.scene = acceleration(top, size.accelerationStructureSize);
    f.scratch = buffer(size.buildScratchSize + rt.alignment, scratchUsage, true, false);
  }
  if (changed) {
    f.instances.assign(f.previous.data(), rayInstances * sizeof(f.previous[0]));
    b.dstAccelerationStructure = f.scene.handle;
    b.scratchData.deviceAddress = scratchAddress(f.scratch);
    const VkAccelerationStructureBuildRangeInfoKHR range{rayInstances};
    const auto* ranges = &range;
    rt.build(cmd, 1, &b, &ranges);
    completeBuild(cmd, VK_PIPELINE_STAGE_FRAGMENT_SHADER_BIT);
    f.count = rayInstances;
  }
  VkWriteDescriptorSetAccelerationStructureKHR scene{
      VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET_ACCELERATION_STRUCTURE_KHR};
  scene.accelerationStructureCount = 1;
  scene.pAccelerationStructures = &f.scene.handle;
  VkDescriptorBufferInfo faces{rt.triangles.handle, 0, VK_WHOLE_SIZE};
  VkWriteDescriptorSet writes[2]{{VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, &scene},
                                 {VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET}};
  for (uint32_t i = 0; i < 2; i++) {
    writes[i].dstSet = frame.bindings;
    writes[i].dstBinding = 12 + i;
    writes[i].descriptorCount = 1;
  }
  writes[0].descriptorType = VK_DESCRIPTOR_TYPE_ACCELERATION_STRUCTURE_KHR;
  writes[1].descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
  writes[1].pBufferInfo = &faces;
  vkUpdateDescriptorSets(device, 2, writes, 0, nullptr);
}
}  // namespace sky
