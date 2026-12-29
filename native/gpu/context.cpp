#include <cstdio>
#include <limits>

#include "renderer.hpp"
#ifdef _WIN32
#include <SDL2/SDL_syswm.h>
#endif

namespace sky {
namespace {
std::string apiVersion(uint32_t version) {
  return std::to_string(VK_VERSION_MAJOR(version)) + "." + std::to_string(VK_VERSION_MINOR(version)) +
         "." + std::to_string(VK_VERSION_PATCH(version));
}
std::runtime_error sdlFailure(const char* step) {
  return std::runtime_error(std::string(step) + " · " + SDL_GetError());
}
VKAPI_ATTR VkBool32 VKAPI_CALL diagnose(VkDebugUtilsMessageSeverityFlagBitsEXT level,
                                        VkDebugUtilsMessageTypeFlagsEXT,
                                        const VkDebugUtilsMessengerCallbackDataEXT* info, void* user) {
  auto& r = *static_cast<Renderer*>(user);
  if (level & VK_DEBUG_UTILS_MESSAGE_SEVERITY_ERROR_BIT_EXT)
    r.errors++;
  else
    r.warnings++;
  std::fprintf(stderr, "[Vulkan] %s\n", info->pMessage);
  return VK_FALSE;
}
}  // namespace

#include "beezers-icon.hpp"

void Renderer::open(const Options& options) {
  opts = options;
  require(opts.width >= 320 && opts.height >= 200 && opts.width <= 8192 && opts.height <= 8192,
          "Invalid viewport");
  require(opts.shadow >= 512 && opts.shadow <= 8192, "Invalid sun atlas size");
  std::vector<const char*> extensions;
  if (!opts.offscreen) {
    // XWayland can advertise a different refresh rate from the panel.
    // An explicit video driver selected by the player always wins.
    if (SDL_getenv("WAYLAND_DISPLAY") && !SDL_getenv("SDL_VIDEODRIVER"))
      SDL_SetHintWithPriority("SDL_VIDEODRIVER", "wayland,x11", SDL_HINT_DEFAULT);
    SDL_SetMainReady();
    SDL_SetHint("SDL_APP_NAME", "Beezers");
    SDL_SetHint("SDL_VIDEO_X11_WMCLASS","Beezers");
    SDL_SetHint("SDL_VIDEO_WAYLAND_WMCLASS","Beezers");
#if defined(_WIN32) && defined(SDL_HINT_WINDOWS_DPI_SCALING)
    // Use logical window points for the menu and pointer, as on Retina and Wayland.
    SDL_SetHintWithPriority(SDL_HINT_WINDOWS_DPI_SCALING, "1", SDL_HINT_DEFAULT);
#endif
    if (SDL_InitSubSystem(SDL_INIT_VIDEO | SDL_INIT_EVENTS) < 0) throw sdlFailure("SDL video initialization");
    if (const char* video = SDL_GetCurrentVideoDriver()) diagnostics = std::string("SDL ") + video + ". ";
    SDL_Rect area{};
    // SDL retains this size for the first switch back to windowed mode.
    if (opts.fitWindow && !SDL_GetDisplayUsableBounds(0, &area)) {
      const double scale = std::min({1., .91 * area.w / opts.width, .9 * area.h / opts.height});
      opts.width = std::max(640u, uint32_t(opts.width * scale));
      opts.height = std::max(400u, uint32_t(opts.height * scale));
    }
    auto flags = SDL_WINDOW_VULKAN | SDL_WINDOW_RESIZABLE | SDL_WINDOW_ALLOW_HIGHDPI;
    if (opts.hidden) flags |= SDL_WINDOW_HIDDEN;
    if (opts.fullscreen) flags |= SDL_WINDOW_FULLSCREEN_DESKTOP;
    window = SDL_CreateWindow(opts.title.c_str(), SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED,
                              opts.width, opts.height, flags);
    if (!window) throw sdlFailure("SDL Vulkan window creation");
#ifdef _WIN32
    // The supervisor hides the console. Windows can apply that startup flag
    // to SDL's first ShowWindow call too, leaving SDL and the OS out of sync.
    if (!opts.hidden) {
      SDL_SysWMinfo info{};
      SDL_VERSION(&info.version);
      if (SDL_GetWindowWMInfo(window, &info) && info.subsystem == SDL_SYSWM_WINDOWS) {
        const HWND handle = info.info.win.window;
        if (!IsWindowVisible(handle)) ShowWindow(handle, SW_SHOW);
        require(IsWindowVisible(handle), "Windows could not show the game window");
      }
    }
#endif
    SDL_SetWindowMinimumSize(window, 640, 400);
    if (auto* icon = SDL_CreateRGBSurfaceWithFormatFrom(appIcon, iconSize, iconSize, 32,
                                                       iconSize * 4, SDL_PIXELFORMAT_RGBA32)) {
      SDL_SetWindowIcon(window, icon);
      SDL_FreeSurface(icon);
    }
    unsigned count = 0;
    if (!SDL_Vulkan_GetInstanceExtensions(window, &count, nullptr))
      throw sdlFailure("Count Vulkan window extensions");
    extensions.resize(count);
    if (!SDL_Vulkan_GetInstanceExtensions(window, &count, extensions.data()))
      throw sdlFailure("Read Vulkan window extensions");
  }
#ifdef __APPLE__
  if (std::none_of(extensions.begin(), extensions.end(), [](const char* name) {
        return std::strcmp(name, VK_KHR_PORTABILITY_ENUMERATION_EXTENSION_NAME) == 0;
      })) extensions.push_back(VK_KHR_PORTABILITY_ENUMERATION_EXTENSION_NAME);
#endif
  if (opts.validate) extensions.push_back(VK_EXT_DEBUG_UTILS_EXTENSION_NAME);
  const char* layer = "VK_LAYER_KHRONOS_validation";
  VkApplicationInfo app{VK_STRUCTURE_TYPE_APPLICATION_INFO};
  app.pApplicationName = "Beezers";
  app.pEngineName = "Beezers Vulkan";
  uint32_t api = VK_API_VERSION_1_1;
  check(vkEnumerateInstanceVersion(&api), "Get Vulkan version");
  app.apiVersion = std::min(api, VK_API_VERSION_1_2);
  diagnostics += "Vulkan loader " + apiVersion(api) + ", requested " + apiVersion(app.apiVersion) + ". ";
  if (app.apiVersion < VK_API_VERSION_1_2) opts.disableQueries = true;
  VkInstanceCreateInfo ci{VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO};
  ci.pApplicationInfo = &app;
#ifdef __APPLE__
  ci.flags |= VK_INSTANCE_CREATE_ENUMERATE_PORTABILITY_BIT_KHR;
#endif
  ci.enabledExtensionCount = extensions.size();
  ci.ppEnabledExtensionNames = extensions.data();
  if (opts.validate) {
    ci.enabledLayerCount = 1;
    ci.ppEnabledLayerNames = &layer;
  }
  check(vkCreateInstance(&ci, nullptr, &instance), "Vulkan instance creation failed");
  if (opts.validate) {
    auto create = reinterpret_cast<PFN_vkCreateDebugUtilsMessengerEXT>(
        vkGetInstanceProcAddr(instance, "vkCreateDebugUtilsMessengerEXT"));
    VkDebugUtilsMessengerCreateInfoEXT msg{VK_STRUCTURE_TYPE_DEBUG_UTILS_MESSENGER_CREATE_INFO_EXT};
    msg.messageSeverity =
        VK_DEBUG_UTILS_MESSAGE_SEVERITY_WARNING_BIT_EXT | VK_DEBUG_UTILS_MESSAGE_SEVERITY_ERROR_BIT_EXT;
    msg.messageType = VK_DEBUG_UTILS_MESSAGE_TYPE_GENERAL_BIT_EXT |
                      VK_DEBUG_UTILS_MESSAGE_TYPE_VALIDATION_BIT_EXT |
                      VK_DEBUG_UTILS_MESSAGE_TYPE_PERFORMANCE_BIT_EXT;
    msg.pfnUserCallback = diagnose;
    msg.pUserData = this;
    require(create, "Cannot set up validation callback");
    check(create(instance, &msg, nullptr, &reporter), "Validation setup");
  }
  if (window && !SDL_Vulkan_CreateSurface(window, instance, &surface))
    throw sdlFailure("Vulkan display surface creation");
  selectDevice();
  VkCommandPoolCreateInfo pc{VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO};
  pc.flags = VK_COMMAND_POOL_CREATE_TRANSIENT_BIT;
  pc.queueFamilyIndex = family;
  check(vkCreateCommandPool(device, &pc, nullptr, &transferPool), "Transfer command pool");
  VkPipelineCacheCreateInfo cc{VK_STRUCTURE_TYPE_PIPELINE_CACHE_CREATE_INFO};
  check(vkCreatePipelineCache(device, &cc, nullptr, &cache), "Pipeline cache");
  createLayouts();
  createFrames();
  require(createScreen(), "No drawable surface");
}

void Renderer::selectDevice() {
  uint32_t count = 0;
  check(vkEnumeratePhysicalDevices(instance, &count, nullptr), "Enumerate adapters");
  diagnostics += "Adapters found: " + std::to_string(count) + ". ";
  require(count > 0, "The Vulkan loader found no graphics adapters");
  std::vector<VkPhysicalDevice> list(count);
  check(vkEnumeratePhysicalDevices(instance, &count, list.data()), "Read adapters");
  list.resize(count);
  int best = -1;
  for (auto candidate : list) {
    VkPhysicalDeviceProperties p{};
    vkGetPhysicalDeviceProperties(candidate, &p);
    auto describe = [&](const char* reason) {
      if (diagnostics.size() >= 800) return;
      char ids[80]{};
      std::snprintf(ids, sizeof(ids), " [0x%04x:0x%04x, driver 0x%08x]", p.vendorID, p.deviceID, p.driverVersion);
      diagnostics += std::string(p.deviceName) + ids + " Vulkan " + apiVersion(p.apiVersion) + " " + reason + ". ";
    };
    if (p.apiVersion < VK_API_VERSION_1_1) {
      describe("requires Vulkan 1.1");
      continue;
    }
    if (p.limits.maxImageDimension2D < 4096) {
      describe("texture size limit below 4096");
      continue;
    }
    if (!opts.gpu.empty() && std::string(p.deviceName).find(opts.gpu) == std::string::npos) {
      describe("excluded by GPU selection");
      continue;
    }
    VkFormatProperties fmt{}, d{};
    vkGetPhysicalDeviceFormatProperties(candidate, hdr, &fmt);
    vkGetPhysicalDeviceFormatProperties(candidate, depth, &d);
    constexpr auto needed = VK_FORMAT_FEATURE_STORAGE_IMAGE_BIT |
                            VK_FORMAT_FEATURE_COLOR_ATTACHMENT_BLEND_BIT |
                            VK_FORMAT_FEATURE_SAMPLED_IMAGE_FILTER_LINEAR_BIT;
    if ((fmt.optimalTilingFeatures & needed) != needed) {
      describe("missing required HDR format features");
      continue;
    }
    if (!(d.optimalTilingFeatures & VK_FORMAT_FEATURE_SAMPLED_IMAGE_BIT)) {
      describe("cannot sample depth format");
      continue;
    }
    uint32_t families = 0;
    vkGetPhysicalDeviceQueueFamilyProperties(candidate, &families, nullptr);
    std::vector<VkQueueFamilyProperties> queues(families);
    vkGetPhysicalDeviceQueueFamilyProperties(candidate, &families, queues.data());
    bool graphicsCompute = false, present = false;
    for (uint32_t i = 0; i < families; i++) {
      if (!(queues[i].queueFlags & VK_QUEUE_GRAPHICS_BIT) || !(queues[i].queueFlags & VK_QUEUE_COMPUTE_BIT))
        continue;
      graphicsCompute = true;
      VkBool32 ok = true;
      if (surface)
        check(vkGetPhysicalDeviceSurfaceSupportKHR(candidate, i, surface, &ok), "Check presentation");
      if (!ok) continue;
      present = true;
      const int score = p.deviceType == VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU     ? 100
                        : p.deviceType == VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU ? 60
                        : p.deviceType == VK_PHYSICAL_DEVICE_TYPE_CPU            ? 0
                                                                                 : 30;
      if (score > best) {
        best = score;
        gpu = candidate;
        family = i;
        properties = p;
        validBits = queues[i].timestampValidBits;
        timings = validBits > 0 && p.limits.timestampComputeAndGraphics;
      }
    }
    describe(present ? "available" : graphicsCompute ? "cannot present to this display" : "no graphics and compute queue");
  }
  require(gpu, "No suitable Vulkan graphics device for this display and GPU selection");
  vkGetPhysicalDeviceMemoryProperties(gpu, &memory);
  const auto& limits = properties.limits;
  VkPhysicalDeviceFeatures supported{}, wanted{};
  vkGetPhysicalDeviceFeatures(gpu, &supported);
  wanted.samplerAnisotropy = supported.samplerAnisotropy;
  anisotropy = wanted.samplerAnisotropy;
  uint32_t available = limits.framebufferColorSampleCounts & limits.framebufferDepthSampleCounts;
  for (auto format : {hdr, depth}) {
    VkImageFormatProperties f{};
    auto flags =
        format == hdr ? VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT : VK_IMAGE_USAGE_DEPTH_STENCIL_ATTACHMENT_BIT;
    check(vkGetPhysicalDeviceImageFormatProperties(gpu, format, VK_IMAGE_TYPE_2D, VK_IMAGE_TILING_OPTIMAL,
                                                   flags, 0, &f),
          "Scene attachment");
    available &= f.sampleCounts;
  }
  if (opts.samples >= 4 && (available & 4))
    sampleCount = VK_SAMPLE_COUNT_4_BIT;
  else if (opts.samples >= 2 && (available & 2))
    sampleCount = VK_SAMPLE_COUNT_2_BIT;
  supportedSamples = requestedSamples = sampleCount;
  std::vector<const char*> required;
  if (surface) required.push_back(VK_KHR_SWAPCHAIN_EXTENSION_NAME);
#ifdef __APPLE__
  uint32_t extensionCount = 0;
  check(vkEnumerateDeviceExtensionProperties(gpu, nullptr, &extensionCount, nullptr), "Count extensions");
  std::vector<VkExtensionProperties> advertised(extensionCount);
  check(vkEnumerateDeviceExtensionProperties(gpu, nullptr, &extensionCount, advertised.data()), "Read extensions");
  for (const auto& extension : advertised)
    if (!std::strcmp(extension.extensionName, "VK_KHR_portability_subset"))
      required.push_back("VK_KHR_portability_subset");
#endif
  const float priority = 1;
  VkDeviceQueueCreateInfo q{VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO};
  q.queueFamilyIndex = family;
  q.queueCount = 1;
  q.pQueuePriorities = &priority;
  VkDeviceCreateInfo ci{VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO};
  ci.pEnabledFeatures = &wanted;
  ci.queueCreateInfoCount = 1;
  ci.pQueueCreateInfos = &q;
  ci.enabledExtensionCount = uint32_t(required.size());
  ci.ppEnabledExtensionNames = required.data();
  negotiateRays(ci);
  vkGetDeviceQueue(device, family, 0, &queue);
}

const char* Renderer::presentation() const {
  if (!surface) return "offscreen";
  if (mode == VK_PRESENT_MODE_MAILBOX_KHR) return "mailbox";
  if (mode == VK_PRESENT_MODE_IMMEDIATE_KHR) return "immediate";
  return "fifo";
}

bool Renderer::createScreen() {
  std::vector<VkImage> images;
  VkFormat nextFormat = VK_FORMAT_R8G8B8A8_UNORM;
  if (surface) {
    int w = 0, h = 0;
    SDL_Vulkan_GetDrawableSize(window, &w, &h);
    if (!w || !h) return false;
    VkSurfaceCapabilitiesKHR caps{};
    check(vkGetPhysicalDeviceSurfaceCapabilitiesKHR(gpu, surface, &caps), "Read surface capabilities");
    if (caps.currentExtent.width != UINT32_MAX)
      size = caps.currentExtent;
    else
      size = {std::clamp(uint32_t(w), caps.minImageExtent.width, caps.maxImageExtent.width),
              std::clamp(uint32_t(h), caps.minImageExtent.height, caps.maxImageExtent.height)};
    if (!size.width || !size.height) return false;
    // Only measure when creating the swapchain. The same drawable size can
    // belong to a normal desktop or a smaller, high-density window.
    int pointsW = 0, pointsH = 0;
    SDL_GetWindowSize(window, &pointsW, &pointsH);
    displayScale = pointsW > 0 && pointsH > 0
                       ? std::clamp(std::min(double(size.width) / pointsW, double(size.height) / pointsH),
                                    1., 10.)
                       : 1.;
    uint32_t n = 0;
    check(vkGetPhysicalDeviceSurfaceFormatsKHR(gpu, surface, &n, nullptr), "Count surface formats");
    require(n, "No surface formats");
    std::vector<VkSurfaceFormatKHR> formats(n);
    check(vkGetPhysicalDeviceSurfaceFormatsKHR(gpu, surface, &n, formats.data()), "Read surface formats");
    auto chosen = formats.front();
    for (auto f : formats)
      if ((f.format == VK_FORMAT_R8G8B8A8_UNORM || f.format == VK_FORMAT_B8G8R8A8_UNORM) &&
          f.colorSpace == VK_COLOR_SPACE_SRGB_NONLINEAR_KHR) {
        chosen = f;
        break;
      }
    nextFormat = chosen.format;
    require(nextFormat == VK_FORMAT_B8G8R8A8_UNORM || nextFormat == VK_FORMAT_R8G8B8A8_UNORM,
            "Native client needs an 8-bit UNORM surface");
    check(vkGetPhysicalDeviceSurfacePresentModesKHR(gpu, surface, &n, nullptr), "Query display modes");
    std::vector<VkPresentModeKHR> modes(n);
    check(vkGetPhysicalDeviceSurfacePresentModesKHR(gpu, surface, &n, modes.data()), "Read display modes");
    auto has = [&](VkPresentModeKHR m) { return std::find(modes.begin(), modes.end(), m) != modes.end(); };
    // Mailbox replaces stale queued images with the most recent complete one.
    // FIFO keeps v-sync on displays without mailbox. Immediate is opt-in.
    mode = !opts.vsync && has(VK_PRESENT_MODE_IMMEDIATE_KHR) ? VK_PRESENT_MODE_IMMEDIATE_KHR
           : has(VK_PRESENT_MODE_MAILBOX_KHR)                ? VK_PRESENT_MODE_MAILBOX_KHR
                                                             : VK_PRESENT_MODE_FIFO_KHR;
    VkSwapchainCreateInfoKHR ci{VK_STRUCTURE_TYPE_SWAPCHAIN_CREATE_INFO_KHR};
    ci.surface = surface;
    ci.imageArrayLayers = 1;
    ci.imageExtent = size;
    ci.imageFormat = nextFormat;
    ci.imageColorSpace = chosen.colorSpace;
    ci.minImageCount = std::max(caps.minImageCount + 1, 3u);
    if (caps.maxImageCount) ci.minImageCount = std::min(ci.minImageCount, caps.maxImageCount);
    ci.imageSharingMode = VK_SHARING_MODE_EXCLUSIVE;
    ci.presentMode = mode;
    ci.preTransform = caps.currentTransform;
    ci.compositeAlpha = static_cast<VkCompositeAlphaFlagBitsKHR>(caps.supportedCompositeAlpha &
                                                                 -caps.supportedCompositeAlpha);
    ci.clipped = true;
    ci.imageUsage = VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT;
    readable = bool(caps.supportedUsageFlags & VK_IMAGE_USAGE_TRANSFER_SRC_BIT);
    if (readable) ci.imageUsage |= VK_IMAGE_USAGE_TRANSFER_SRC_BIT;
    check(vkCreateSwapchainKHR(device, &ci, nullptr, &swapchain), "Create swapchain");
    check(vkGetSwapchainImagesKHR(device, swapchain, &n, nullptr), "Count display buffers");
    images.resize(n);
    check(vkGetSwapchainImagesKHR(device, swapchain, &n, images.data()), "Read display buffers");
  } else {
    size = {opts.width, opts.height};
    readable = true;
    offscreen =
        image(size, nextFormat, VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT);
    images.push_back(offscreen.handle);
  }
  // Old framebuffers have been retired and all queues are idle here.
  // Keep meshes, texture descriptors, acceleration structures and the cache.
  if (nextFormat != screenFormat || requestedSamples != sampleCount) {
    if (screenFormat != VK_FORMAT_UNDEFINED) releasePrograms();
    sampleCount = requestedSamples;
    screenFormat = nextFormat;
    createPasses();
    createPipelines();
  }
  targets.resize(images.size());
  for (size_t i = 0; i < images.size(); i++) {
    auto& out = targets[i];
    out.image = images[i];
    out.view = surface ? view(out.image, screenFormat) : offscreen.view;
    out.fb = framebuffer(finalPass, {&out.view, 1}, size);
    if (surface) out.ready = semaphore();
  }
  for (int i = 0; i < 2; i++) {
    uint32_t side = i ? std::max(512u, opts.shadow / 2) : opts.shadow;
    auto& s = shadows[i];
    s = image({side, side}, depth,
              VK_IMAGE_USAGE_DEPTH_STENCIL_ATTACHMENT_BIT | VK_IMAGE_USAGE_SAMPLED_BIT);
    shadowFb[i] = framebuffer(sunPass, {&s.view, 1}, s.extent);
  }
  const VkExtent2D atlas{1024, 1024};
  gateColor = image(atlas, hdr, VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT | VK_IMAGE_USAGE_SAMPLED_BIT);
  gateDepth = image(atlas, depth, VK_IMAGE_USAGE_DEPTH_STENCIL_ATTACHMENT_BIT);
  VkImageView gateViews[]{gateColor.view, gateDepth.view};
  gateFb = framebuffer(gatePass, gateViews, atlas);
  clearGates = true;
  zbuffer = image(size, depth, VK_IMAGE_USAGE_DEPTH_STENCIL_ATTACHMENT_BIT, sampleCount);
  // Scale only the active portion of the radiance buffer at runtime.
  gas = image(size, hdr, VK_IMAGE_USAGE_STORAGE_BIT | VK_IMAGE_USAGE_SAMPLED_BIT);
  illuminated = image({64, 64}, hdr, VK_IMAGE_USAGE_STORAGE_BIT | VK_IMAGE_USAGE_SAMPLED_BIT,
                      VK_SAMPLE_COUNT_1_BIT, 1, 0, 256);
  needsGasLayout = true;
  clearShadows = true;
  skyColor = image(size, hdr, VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT | VK_IMAGE_USAGE_SAMPLED_BIT);
  bool multi = sampleCount != 1;
  if (multi) msColor = image(size, hdr, VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT, sampleCount);
  VkImageView attachments[]{multi ? msColor.view : skyColor.view, zbuffer.view, skyColor.view};
  worldFb = framebuffer(worldPass, {attachments, multi ? 3u : 2u}, size);
  rebuild = false;
  return true;
}

void Renderer::destroyScreen() {
  shownBackdrop = 0;
  for (auto& t : targets) {
    vkDestroyFramebuffer(device, t.fb, nullptr);
    if (surface) vkDestroyImageView(device, t.view, nullptr);
    vkDestroySemaphore(device, t.ready, nullptr);
  }
  targets.clear();
  if (swapchain) vkDestroySwapchainKHR(device, swapchain, nullptr);
  swapchain = {};
  vkDestroyFramebuffer(device, gateFb, nullptr);
  gateFb = {};
  destroy(gateColor);
  destroy(gateDepth);
  vkDestroyFramebuffer(device, worldFb, nullptr);
  worldFb = {};
  for (size_t i = 0; i < 2; i++) {
    vkDestroyFramebuffer(device, shadowFb[i], nullptr);
    shadowFb[i] = {};
    destroy(shadows[i]);
  }
  destroy(illuminated);
  destroy(gas);
  destroy(zbuffer);
  destroy(skyColor);
  destroy(msColor);
  destroy(offscreen);
  destroy(readback);
}

void Renderer::unload() {
  shownBackdrop = 0;
  flush();
  check(vkDeviceWaitIdle(device), "Finish previous scene");
  for (auto& tex : textures) destroy(tex);
  textures.clear();
  paints.clear();
  releaseMeshes();
  releaseRays();
  check(vkResetDescriptorPool(device, materials, 0), "Reset materials");
}

void Renderer::releasePrograms() {
  auto release = [&](VkPipeline& p) {
    vkDestroyPipeline(device, p, nullptr);
    p = {};
  };
  for (auto p :
       {&sun, &opaque, &opaqueDouble, &translucent, &additive, &skyDome, &finish, &instruments, &prelight, &march,
        &gateSky, &gateOpaque, &gateDouble, &gateTranslucent, &gateAdd, &gateSurface})
    release(*p);
  for (auto& p : effects) release(p);
  for (auto pass : {&sunPass, &worldPass, &gatePass, &finalPass}) {
    vkDestroyRenderPass(device, *pass, nullptr);
    *pass = {};
  }
}

Renderer::~Renderer() {
  if (device) {
    vkDeviceWaitIdle(device);
    destroyScreen();
    releaseRays();
    for (auto& f : frames) {
      destroy(f.instances);
      destroy(f.stream);
      destroy(f.globals);
      destroy(f.radar.upload);
      destroy(f.radar.image);
      destroy(f.menu.upload);
      destroy(f.menu.image);
      vkDestroyQueryPool(device, f.queries, nullptr);
      vkDestroyFence(device, f.finished, nullptr);
      vkDestroySemaphore(device, f.acquired, nullptr);
      vkDestroyCommandPool(device, f.pool, nullptr);
    }
    for (auto& tex : textures) destroy(tex);
    destroy(flowAtlas);
    destroy(noiseAtlas);
    for (auto& b : pending) destroy(b);
    releaseMeshes();
    releasePrograms();
    vkDestroyPipelineCache(device, cache, nullptr);
    vkDestroyPipelineLayout(device, layout, nullptr);
    vkDestroyDescriptorPool(device, materials, nullptr);
    vkDestroyDescriptorPool(device, descriptors, nullptr);
    vkDestroyDescriptorSetLayout(device, materialLayout, nullptr);
    vkDestroyDescriptorSetLayout(device, frameLayout, nullptr);
    vkDestroyCommandPool(device, transferPool, nullptr);
    vkDestroyDevice(device, nullptr);
  }
  if (surface) vkDestroySurfaceKHR(instance, surface, nullptr);
  if (reporter)
    reinterpret_cast<PFN_vkDestroyDebugUtilsMessengerEXT>(
        vkGetInstanceProcAddr(instance, "vkDestroyDebugUtilsMessengerEXT"))(instance, reporter, nullptr);
  if (instance) vkDestroyInstance(instance, nullptr);
  if (window) SDL_DestroyWindow(window);
  SDL_Quit();
}
}  // namespace sky
