#define UNICODE
#define _UNICODE
#include <windows.h>
#include <commctrl.h>
#include <bcrypt.h>
#include <winhttp.h>
#include <chrono>
#include <filesystem>
#include <string>
#include "beezers-version.hpp"

#ifdef _MSC_VER
#pragma comment( \
    linker,      \
    "\"/manifestdependency:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'\"")
#endif

namespace {
bool prompt(const wchar_t* text, const wchar_t* action = L"") {
  TASKDIALOG_BUTTON send{101, action};
  TASKDIALOGCONFIG options{};
  options.cbSize = sizeof(options);
  options.dwFlags = TDF_ALLOW_DIALOG_CANCELLATION;
  options.dwCommonButtons = TDCBF_CLOSE_BUTTON;
  options.pszWindowTitle = L"Beezers";
  options.pszContent = text;
  options.pszMainIcon = *action ? TD_WARNING_ICON : TD_INFORMATION_ICON;
  options.nDefaultButton = IDCLOSE;
  if (*action) {
    options.cButtons = 1;
    options.pButtons = &send;
  }
  int result = 0;
  if (SUCCEEDED(TaskDialogIndirect(&options, &result, nullptr, nullptr))) return result == send.nButtonID;
  if (!*action) {
    MessageBoxW(nullptr, text, L"Beezers", MB_ICONINFORMATION | MB_OK);
    return false;
  }
  const auto question = std::wstring(text) + L"\n\n" + action + L"?";
  return MessageBoxW(nullptr, question.c_str(), L"Beezers", MB_ICONWARNING | MB_YESNO | MB_DEFBUTTON2) ==
         IDYES;
}

// The normal reporter runs outside the game process. If even the bundled
// runtime cannot start, send only fixed launcher fields and the exit status.
struct Internet {
  HINTERNET handle;
  ~Internet() {
    if (handle) WinHttpCloseHandle(handle);
  }
};
std::wstring upload(std::string& body) {
  Internet session{WinHttpOpen(L"Beezers", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME,
                               WINHTTP_NO_PROXY_BYPASS, 0)};
  if (!session.handle || !WinHttpSetTimeouts(session.handle, 4000, 4000, 5000, 7000)) return {};
  Internet server{WinHttpConnect(session.handle, L"beezers.io", INTERNET_DEFAULT_HTTPS_PORT, 0)};
  if (!server.handle) return {};
  Internet request{WinHttpOpenRequest(server.handle, L"POST", L"/api/issues", nullptr, WINHTTP_NO_REFERER,
                                      WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE)};
  DWORD disable = WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_AUTHENTICATION;
  const DWORD length = static_cast<DWORD>(body.size());
  if (!request.handle ||
      !WinHttpSetOption(request.handle, WINHTTP_OPTION_DISABLE_FEATURE, &disable, sizeof(disable)) ||
      !WinHttpSendRequest(request.handle, L"Content-Type: application/json\r\nX-Beezers: issue\r\n", -1L,
                          body.data(), length, length, 0) ||
      !WinHttpReceiveResponse(request.handle, nullptr))
    return {};
  DWORD status{}, size = sizeof(status);
  if (!WinHttpQueryHeaders(request.handle, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, nullptr,
                           &status, &size, nullptr) ||
      status != 201)
    return {};
  std::string reply;
  char bytes[64];
  DWORD n = 0;
  do {
    if (!WinHttpReadData(request.handle, bytes, sizeof(bytes), &n)) return {};
    reply.append(bytes, n);
  } while (n && reply.size() < sizeof(bytes));
  if (reply.size() != 33 || !reply.starts_with("{\"id\":\"") || !reply.ends_with("\"}")) return {};
  auto id = reply.substr(7, 24);
  if (id.find_first_not_of("0123456789abcdef") != std::string::npos) return {};
  return std::wstring(id.begin(), id.end());
}
void launchFailure(bool started, DWORD status) {
  const std::string message =
      started ? "The Beezers runtime closed unexpectedly." : "Windows could not start the Beezers runtime.";
  const auto question = std::wstring(message.begin(), message.end()) +
                        (started ? L"\nExit status " : L"\nWindows error ") + std::to_wstring(status) +
                        L"\n\nReport issue sends only this error, Windows platform, game build and time "
                        L"privately to Beezers.io.";
  if (!prompt(question.c_str(), L"Report issue")) return;
  unsigned char bytes[16]{};
  if (BCryptGenRandom(nullptr, bytes, sizeof(bytes), BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) {
    prompt(L"Could not prepare this report. No data was sent.");
    return;
  }
  std::string nonce;
  const char* hex = "0123456789abcdef";
  for (const auto b : bytes) {
    nonce += hex[b >> 4];
    nonce += hex[b & 15];
  }
  const auto now = std::chrono::system_clock::now().time_since_epoch();
  std::string body =
      R"({"schema":1,"platform":"Windows","client":"launcher","arch":"x64","kind":"startup","stage":"launch","version":")" +
      std::string(beezersVersion) + R"(","nonce":")" + nonce + R"(","message":")" + message +
      R"(","code":")" + (started ? "EXIT_" : "WIN32_") + std::to_string(status) + R"(","occurred":)" +
      std::to_string(std::chrono::duration_cast<std::chrono::milliseconds>(now).count()) + "}";
  do {
    const auto id = upload(body);
    if (!id.empty()) {
      prompt((L"Report sent to Beezers.io.\n\nReceipt " + id).c_str());
      return;
    }
  } while (prompt(L"Could not confirm report delivery. Please check your connection.", L"Retry report"));
}
}  // namespace

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR args, int) {
  if (!lstrcmpW(args, L"--issue-dialog")) {
    wchar_t text[4096]{}, action[64]{};
    const auto length = GetEnvironmentVariableW(L"BEEZERS_DIALOG_TEXT", text, 4096);
    if (!length || length >= 4096 || GetEnvironmentVariableW(L"BEEZERS_DIALOG_ACTION", action, 64) >= 64)
      return 1;
    return prompt(text, action) ? 42 : 0;
  }
  wchar_t module[32768]{};
  if (!GetModuleFileNameW(nullptr, module, 32768)) return 1;
  const auto dir = std::filesystem::path(module).parent_path() / L"resources";
  const auto runtime = (dir / L"node.exe").wstring();
  std::wstring command = L"\"" + runtime + L"\" \"" + (dir / L"game.cjs").wstring() + L"\" " + args;
  SetEnvironmentVariableW(L"BEEZERS_BUNDLE", dir.c_str());
  SetEnvironmentVariableW(L"BEEZERS_LAUNCHER", module);
  SetEnvironmentVariableW(L"NODE_OPTIONS", nullptr);
  SetEnvironmentVariableW(L"NODE_PATH", nullptr);
  SetEnvironmentVariableW(L"ELECTRON_RUN_AS_NODE", nullptr);
  SetEnvironmentVariableW(L"BEEZERS_PANEL_RUNTIME", nullptr);
  SetEnvironmentVariableW(L"BEEZERS_PANEL_SOURCE", nullptr);
  SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
  STARTUPINFOW info{};
  info.cb = sizeof(info);
  PROCESS_INFORMATION child{};
  DWORD status = 1;
  const bool started = CreateProcessW(runtime.c_str(), command.data(), nullptr, nullptr, FALSE,
                                      CREATE_NO_WINDOW, nullptr, dir.c_str(), &info, &child);
  if (started) {
    CloseHandle(child.hThread);
    WaitForSingleObject(child.hProcess, INFINITE);
    GetExitCodeProcess(child.hProcess, &status);
    CloseHandle(child.hProcess);
    if (status == 73) return 1;  // Already handled by the supervisor.
  } else {
    status = GetLastError();
  }
  if (status && !GetEnvironmentVariableW(L"BEEZERS_NO_DIALOG", nullptr, 0)) launchFailure(started, status);
  return static_cast<int>(status);
}
