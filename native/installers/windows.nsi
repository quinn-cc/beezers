Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
Name "${APP}"
Caption "${TITLE} Setup"
OutFile "..\..\artifacts\releases\Beezers-Windows-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
BrandingText "${TITLE}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "${APP}"
VIAddVersionKey /LANG=1033 "FileDescription" "Beezers Windows Installer"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Beezers contributors"
!define MUI_ICON "..\..\artifacts\.native\icons\Beezers.ico"
!define MUI_UNICON "..\..\artifacts\.native\icons\Beezers.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Welcome to ${APP}"
!define MUI_WELCOMEPAGE_TEXT "Install ${APP} ${VERSION} for your account. You'll need a graphics driver with Vulkan 1.1 or later.$\r$\n$\r$\nClose any running copy before upgrading. Your settings will be kept."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchGame
!define MUI_FINISHPAGE_RUN_TEXT "Play ${APP}"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP}"
Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Beezers requires a 64-bit version of Windows." /SD IDOK
    Abort
  ${EndIf}
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${APP}"
FunctionEnd
Function LaunchGame
  SetOutPath "$INSTDIR"
  ClearErrors
  Exec '"$INSTDIR\Beezers.exe"'
  IfErrors 0 done
    MessageBox MB_OK|MB_ICONSTOP "Windows could not start ${APP}.$\r$\n$\r$\nTry opening ${APP} from the Start menu. If it still won't open, check Windows Security's Protection history and reinstall from beezers.io/downloads/.$\r$\n$\r$\n$INSTDIR\Beezers.exe" /SD IDOK
  done:
FunctionEnd
Section "${APP}" Game
  SectionIn RO
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  IfFileExists "$INSTDIR\Beezers.exe" 0 ready
  IfFileExists "$INSTDIR\Uninstall.exe" 0 occupied
  ClearErrors
  Rename "$INSTDIR\Beezers.exe" "$INSTDIR\Beezers.previous"
  IfErrors occupied
  ; Vite names bundles by content. Overwriting alone keeps every older build.
  ; Only replace generated scripts and styles of an installed copy.
  Delete "$INSTDIR\resources\web\assets\*-????????.js"
  Delete "$INSTDIR\resources\web\assets\*-????????.css"
  Delete "$INSTDIR\Beezers.exe.manifest"
  Goto ready
  occupied:
    MessageBox MB_OK|MB_ICONSTOP "Close Beezers or move any previous manual copy out of the installation folder before upgrading." /SD IDOK
    Abort
  ready:
  SetOverwrite on
  File /r "..\..\artifacts\.native\windows\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  Delete "$INSTDIR\Beezers.previous"
  CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\Beezers.exe" "" "$INSTDIR\Beezers.exe" 0 SW_SHOWNORMAL "" "${TITLE}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\Beezers.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Beezers"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '$\"$INSTDIR\Uninstall.exe$\" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd
Section "Desktop shortcut" Desktop
  CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\Beezers.exe" "" "$INSTDIR\Beezers.exe" 0 SW_SHOWNORMAL "" "${TITLE}"
SectionEnd
Section "Uninstall"
  SetShellVarContext current
  Delete "$INSTDIR\Beezers.exe"
  IfFileExists "$INSTDIR\Beezers.exe" 0 remove
  MessageBox MB_OK|MB_ICONSTOP "Close Beezers before uninstalling." /SD IDOK
  Abort
  remove:
  Delete "$SMPROGRAMS\${APP}.lnk"
  Delete "$DESKTOP\${APP}.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  Delete "$INSTDIR\Beezers.exe.manifest"
  RMDir /r "$INSTDIR\resources"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
