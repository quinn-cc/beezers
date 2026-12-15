#define UNICODE
#define _UNICODE
#include <windows.h>
#include <filesystem>
#include <string>

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR args, int) {
  wchar_t module[32768]{};
  if (!GetModuleFileNameW(nullptr, module, 32768)) return 1;
  const auto dir = std::filesystem::path(module).parent_path() / L"resources";
  const auto runtime = (dir / L"node.exe").wstring();
  std::wstring command = L"\"" + runtime + L"\" \"" + (dir / L"game.cjs").wstring() + L"\" " + args;
  SetEnvironmentVariableW(L"BEEZERS_BUNDLE", dir.c_str());
  SetEnvironmentVariableW(L"NODE_OPTIONS", nullptr);
  SetEnvironmentVariableW(L"NODE_PATH", nullptr);
  SetEnvironmentVariableW(L"ELECTRON_RUN_AS_NODE", nullptr);
  SetEnvironmentVariableW(L"BEEZERS_PANEL_RUNTIME", nullptr);
  SetEnvironmentVariableW(L"BEEZERS_PANEL_SOURCE", nullptr);
  STARTUPINFOW info{};
  info.cb = sizeof(info);
  PROCESS_INFORMATION child{};
  DWORD status = 1;
  if (CreateProcessW(runtime.c_str(), command.data(), nullptr, nullptr, FALSE,
                     CREATE_NO_WINDOW, nullptr, dir.c_str(), &info, &child)) {
    CloseHandle(child.hThread);
    WaitForSingleObject(child.hProcess, INFINITE);
    GetExitCodeProcess(child.hProcess, &status);
    CloseHandle(child.hProcess);
  }
  if (status && !GetEnvironmentVariableW(L"BEEZERS_NO_DIALOG", nullptr, 0)) {
    MessageBoxW(nullptr, L"Beezers could not start or closed unexpectedly.\n\n"
      L"Check your Vulkan graphics driver and reinstall the game if necessary. "
      L"Details are saved under %LOCALAPPDATA%\\Beezers\\last-error.log.",
      L"Beezers", MB_ICONERROR | MB_OK);
  }
  return static_cast<int>(status);
}
