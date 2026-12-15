#include <mach-o/dyld.h>
#include <unistd.h>
#include <filesystem>
#include <vector>
#include <string>
#include <cstdio>
int main(int argc, char** argv) {
  uint32_t length = 0;
  _NSGetExecutablePath(nullptr,&length);
  std::vector<char> path(length+1);
  if (_NSGetExecutablePath(path.data(),&length)) return 1;
  const auto mac = std::filesystem::canonical(path.data()).parent_path();
  const auto root = mac.parent_path();
  const auto assets = root / "Resources" / "game";
  setenv("BEEZERS_BUNDLE", assets.c_str(), 1);
  setenv("VK_DRIVER_FILES",(assets/"MoltenVK_icd.json").c_str(),1);
  setenv("VK_ICD_FILENAMES",(assets/"MoltenVK_icd.json").c_str(),1);
  setenv("SDL_VULKAN_LIBRARY",(root/"Frameworks"/"libvulkan.1.dylib").c_str(),1);
  for (const auto name : {"NODE_OPTIONS","NODE_PATH","ELECTRON_RUN_AS_NODE","BEEZERS_PANEL_SOURCE","BEEZERS_PANEL_RUNTIME"})
    unsetenv(name);
  const auto binary = (mac/"bee-engine").string();
  const auto script = (assets/"game.cjs").string();
  std::vector<char*> args;
  args.push_back(const_cast<char*>(binary.c_str()));
  args.push_back(const_cast<char*>(script.c_str()));
  for (int i=1;i<argc;++i) args.push_back(argv[i]);
  args.push_back(nullptr);
  if (chdir(assets.c_str())) return 1;
  execv(binary.c_str(),args.data());
  perror("Could not start Beezers");
  return 1;
}
