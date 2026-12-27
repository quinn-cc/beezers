#pragma once

#include <SDL2/SDL.h>
#include <SDL2/SDL_vulkan.h>
#include <vulkan/vulkan.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <span>
#include <stdexcept>
#include <string>
#include <vector>

namespace sky {
using Floats = std::span<const float>;
using Bytes = std::span<const uint8_t>;

inline void check(VkResult r, const char* what) {
  if (r != VK_SUCCESS) throw std::runtime_error(std::string(what) + " (Vulkan " + std::to_string(r) + ")");
}
inline void require(bool ok, const char* what) {
  if (!ok) throw std::runtime_error(what);
}

struct Options {
  std::string shaders, gpu, title;
  uint32_t width = 1440, height = 900, samples = 4, shadow = 3072;
  bool offscreen = false, hidden = false, vsync = true, fullscreen = false, validate = false,
       disableQueries = false, fitWindow = false;
};
struct Buffer {
  VkBuffer handle{};
  VkDeviceMemory memory{};
  size_t bytes{};
  uint8_t* data{};
  void assign(const void* src, size_t size, size_t offset = 0) {
    require(offset <= bytes && size <= bytes - offset, "Native draw buffer capacity exceeded");
    if (size) std::memcpy(data + offset, src, size);
  }
};
struct Image {
  VkImage handle{};
  VkDeviceMemory memory{};
  VkImageView view{};
  VkSampler sampler{};
  uint32_t levels = 1, slices = 1;
  VkExtent2D extent{};
};
struct Geometry {
  uint32_t vertex = 0, vertices = 0, firstIndex = 0, indices = 0;
  VkBuffer positions{}, elements{};
  Buffer temporary;
};
struct Material {
  VkDescriptorSet set{};
};
struct Target {
  VkImage image{};
  VkImageView view{};
  VkFramebuffer fb{};
  VkSemaphore ready{};
};
struct Acceleration {
  VkAccelerationStructureKHR handle{};
  VkDeviceAddress address{};
  Buffer storage;
  uint32_t first = 0;
};
struct RayFrame {
  static constexpr uint32_t capacity = 19;
  Acceleration scene;
  Buffer scratch, instances;
  std::array<VkAccelerationStructureInstanceKHR, capacity> previous{};
  uint32_t count = UINT32_MAX;
};
struct Layer {
  Buffer upload;
  Image image;
  std::vector<uint8_t> previous;
  std::vector<VkBufferImageCopy> regions;
  uint32_t serial = 0;
};
struct Surface {
  Bytes pixels;
  uint32_t width, height, serial;
};
struct Frame {
  VkCommandPool pool{};
  VkCommandBuffer cmd{};
  VkFence finished{};
  VkSemaphore acquired{};
  VkDescriptorSet bindings{};
  VkQueryPool queries{};
  bool measured = false;
  RayFrame rays;
  Buffer globals, instances, stream;
  Layer radar, menu;
};
struct FrameData {
  Floats uniforms, draws, instances, dynamic;
  Surface radar, menu;
  uint32_t sky;
  bool capture;
  uint32_t backdrop;  // Zero for a live scene, otherwise the frozen terrace revision.
  Floats instruments, pointer;
};
struct Stats {
  double total = 0, shadow = 0, scene = 0, post = 0;
  double fence = 0, acquire = 0, submit = 0, present = 0;
  int calls = 0;
  uint32_t overlayUpload = 0, overlaySource = 0;
  bool drawn = false;
};
class Renderer {
 public:
  Renderer() = default;
  ~Renderer();
  Renderer(const Renderer&) = delete;
  Renderer& operator=(const Renderer&) = delete;
  void open(const Options&);
  int texture(Bytes pixels, uint32_t width, uint32_t height, unsigned flags);
  int geometry(Floats vertices, std::span<const uint32_t> indices, bool temporary);
  void retire(uint32_t);
  void releaseMeshes();
  int material(std::span<const uint32_t> textures);
  void unload();
  int rayMesh(Floats);
  bool queries = false;
  uint32_t rayTriangles = 0, rayInstances = 0;
  void plume(Bytes flow, Bytes vapor);
  Stats render(const FrameData&);
  void resize() { rebuild = true; }
  std::string diagnostics;
  const char* name() const { return properties.deviceName; }
  uint32_t samples() const { return sampleCount; }
  uint32_t maxSamples() const { return supportedSamples; }
  void multisample(bool enabled) {
    requestedSamples = enabled ? supportedSamples : VK_SAMPLE_COUNT_1_BIT;
    if (requestedSamples != sampleCount) resize();
  }
  const char* presentation() const;
  SDL_Window* window{};
  VkExtent2D size{};
  double displayScale = 1.;
  std::atomic_uint warnings = 0, errors = 0;
  bool timings = false;
  std::vector<uint8_t> capture;

 private:
  static constexpr unsigned flight = 2;
  static constexpr unsigned vertexStride = 12, instanceStride = 24, drawStride = 24, instrumentStride = 20,
                            gateOffset = 1064 + 19 * 16 + 64 * 8 + 4 * 8 + 8 * 8
                                           + (1 + 12 * 2 + 6 * 3 + 288) * 4,
                            globalFloats = gateOffset + 4 + 4 * 3 * 16;
  static_assert(globalFloats * sizeof(float) <= 16384);
  Options opts;
  VkInstance instance{};
  VkDebugUtilsMessengerEXT reporter{};
  VkSurfaceKHR surface{};
  VkPhysicalDevice gpu{};
  VkPhysicalDeviceProperties properties{};
  VkPhysicalDeviceMemoryProperties memory{};
  VkDevice device{};
  VkQueue queue{};
  uint32_t family = 0, validBits = 0;
  bool anisotropy = false;
  VkSampleCountFlagBits sampleCount = VK_SAMPLE_COUNT_1_BIT;
  VkSampleCountFlagBits requestedSamples = VK_SAMPLE_COUNT_1_BIT, supportedSamples = VK_SAMPLE_COUNT_1_BIT;
  VkCommandPool transferPool{};
  VkCommandBuffer uploads{};
  std::vector<Buffer> pending;
  size_t pendingBytes = 0;
  VkSwapchainKHR swapchain{};
  VkPresentModeKHR mode = VK_PRESENT_MODE_FIFO_KHR;
  VkFormat screenFormat = VK_FORMAT_UNDEFINED;
  static constexpr VkFormat hdr = VK_FORMAT_R16G16B16A16_SFLOAT;
  static constexpr VkFormat depth = VK_FORMAT_D32_SFLOAT;
  bool readable = false, rebuild = false;
  std::vector<Target> targets;
  Image offscreen, skyColor, msColor, zbuffer;
  Image gateColor, gateDepth;
  bool clearGates = true;
  bool clearShadows = true;
  Image flowAtlas, noiseAtlas, illuminated, gas;
  VkPipeline prelight{}, march{};
  bool needsGasLayout = true;
  VkPipeline compute(const char* name);
  void combustion(VkCommandBuffer, const Frame&, const FrameData&);
  std::array<Image, 2> shadows{};
  std::array<VkFramebuffer, 2> shadowFb{};
  VkFramebuffer worldFb{}, gateFb{};
  VkRenderPass sunPass{}, worldPass{}, gatePass{}, finalPass{};
  VkPipelineLayout layout{};
  VkDescriptorPool descriptors{}, materials{};
  VkDescriptorSetLayout frameLayout{}, materialLayout{};
  VkPipeline sun{}, opaque{}, opaqueDouble{}, translucent{}, additive{}, skyDome{}, finish{}, instruments{};
  VkPipeline gateSky{}, gateOpaque{}, gateDouble{}, gateTranslucent{}, gateAdd{}, gateSurface{};
  // Material kinds 21 and 22 use gateSurface, leaving 23 in effect slot 12.
  std::array<VkPipeline, 13> effects{};
  VkPipelineCache cache{};
  std::array<Frame, flight> frames{};
  uint64_t number = 0;
  uint32_t shownBackdrop = 0;
  bool reusing(const FrameData& data) const {
    return data.backdrop && data.backdrop == shownBackdrop;
  }
  Buffer readback;
  std::vector<Buffer> vertexPages, indexPages;
  struct Retired {
    Buffer storage;
    uint64_t frame;
  };
  std::vector<Retired> garbage;
  std::vector<uint32_t> freeMeshes;
  uint32_t vertexCount = 0, indexCount = 0;
  std::vector<Geometry> meshes;
  std::vector<Image> textures;
  std::vector<Material> paints;

  struct {
    PFN_vkGetBufferDeviceAddress bufferAddress{};
    PFN_vkGetAccelerationStructureBuildSizesKHR sizes{};
    PFN_vkCreateAccelerationStructureKHR create{};
    PFN_vkDestroyAccelerationStructureKHR destroy{};
    PFN_vkGetAccelerationStructureDeviceAddressKHR address{};
    PFN_vkCmdBuildAccelerationStructuresKHR build{};
    uint32_t alignment = 0;
    uint64_t maxPrimitives = 0;
    Buffer triangles;
    std::vector<Acceleration> meshes;
  } rt;
  void negotiateRays(VkDeviceCreateInfo&);
  VkDeviceAddress address(const Buffer&) const;
  VkDeviceAddress scratchAddress(const Buffer&) const;
  Acceleration acceleration(VkAccelerationStructureTypeKHR, VkDeviceSize);
  void destroy(Acceleration&);
  void releaseRays();
  void traceFrame(VkCommandBuffer, Frame&, Floats);
  void selectDevice();
  bool createScreen();
  void destroyScreen();
  void createPasses();
  void createPipelines();
  void releasePrograms();
  void createLayouts();
  void createFrames();
  void bindFrame(Frame&, const FrameData&);
  VkPipeline pipeline(const char*, const char*, VkRenderPass, int blend = 0, bool doubleSided = true);
  VkShaderModule module(const char* file);
  VkFramebuffer framebuffer(VkRenderPass pass, std::span<const VkImageView> views, VkExtent2D extent);
  VkDescriptorSet descriptor(VkDescriptorPool, VkDescriptorSetLayout);
  VkImageView view(VkImage, VkFormat, uint32_t = 1, uint32_t = 1);
  VkSemaphore semaphore();
  void uploadBegin();
  void flush();
  Buffer buffer(size_t, VkBufferUsageFlags, bool local = false, bool mapped = true);
  uint32_t type(uint32_t, VkMemoryPropertyFlags, VkMemoryPropertyFlags = 0);
  Image image(VkExtent2D, VkFormat, VkImageUsageFlags, VkSampleCountFlagBits = VK_SAMPLE_COUNT_1_BIT,
              uint32_t levels = 1, uint32_t samplerFlags = 0, uint32_t slices = 1);
  void destroy(Buffer&);
  void destroy(Image&);
  void copyPixels(VkCommandBuffer, const Image&, VkBuffer, bool first,
                  std::span<const VkBufferImageCopy> regions = {});
  void record(Frame&, Target&, const FrameData&, Stats&);
  void drawList(VkCommandBuffer, const Frame&, const FrameData&, Stats&, int stage);
};
}  // namespace sky
