; SPDX-License-Identifier: GPL-3.0-or-later
; Tally Win32 Installer Script (Windows 95 through Windows 11)
; Copyright (C) 2026 Andrew D. Harris with the help of Gemini
; Licensed under the GNU General Public License v3.0 or later.
;
; Build with: makensis installer/tally_setup.nsi
; Uses classic NSIS (no Unicode-only WinNT requirement) so the installer itself
; runs cleanly on Windows 95, 98, ME, 2000, XP, Vista, 7, 8, 10, and 11.

!define APP_NAME       "Tally"
!define APP_FULL_NAME  "Tally Win32 Spreadsheet"
!define APP_VERSION    "0.2.0"
!define APP_PUBLISHER  "Andrew D. Harris with the help of Gemini"
!define APP_EXE        "tally.exe"
!define UNINST_KEY     "Software\Microsoft\Windows\CurrentVersion\Uninstall\TallyWin32"

; Force ANSI installer stub so the setup binary runs natively on Windows 95/98/ME as well as XP-11
Unicode false

Name "${APP_FULL_NAME} ${APP_VERSION}"
OutFile "..\build\Tally-Win32-Setup.exe"
InstallDir "$PROGRAMFILES\Tally"
InstallDirRegKey HKLM "Software\TallyWin32" "Install_Dir"
SetCompressor /SOLID lzma
RequestExecutionLevel admin
XPStyle on

; Classic pages compatible with Windows 95 through Windows 11
Page license
Page components
Page directory
Page instfiles

UninstPage uninstConfirm
UninstPage instfiles

LicenseData "..\LICENSE"

Section "Tally Win32 Core (Required)" SecCore
  SectionIn RO
  SetOutPath "$INSTDIR"
  File "..\build\${APP_EXE}"
  File "..\LICENSE"
  File "..\README.md"

  ; Store installation folder and Add/Remove Programs metadata
  WriteRegStr HKLM "Software\TallyWin32" "Install_Dir" "$INSTDIR"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayName" "${APP_FULL_NAME}"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKLM "${UNINST_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKLM "${UNINST_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoRepair" 1

  WriteUninstaller "$INSTDIR\uninstall.exe"
SectionEnd

Section "Start Menu Shortcuts" SecStartMenu
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\README.lnk" "$INSTDIR\README.md"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\Uninstall ${APP_NAME}.lnk" "$INSTDIR\uninstall.exe"
SectionEnd

Section "Desktop Shortcut" SecDesktop
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}"
SectionEnd

Section "File Associations (.gnumeric, .xlsx, .ods, .csv, .tsv)" SecAssoc
  WriteRegStr HKCR "Tally.Spreadsheet" "" "Tally Spreadsheet"
  WriteRegStr HKCR "Tally.Spreadsheet\shell\open\command" "" '"$INSTDIR\${APP_EXE}" "%1"'

  WriteRegStr HKCR ".gnumeric" "" "Tally.Spreadsheet"
  WriteRegStr HKCR ".xlsx"     "" "Tally.Spreadsheet"
  WriteRegStr HKCR ".ods"      "" "Tally.Spreadsheet"
  WriteRegStr HKCR ".csv"      "" "Tally.Spreadsheet"
  WriteRegStr HKCR ".tsv"      "" "Tally.Spreadsheet"
SectionEnd

Section "Uninstall"
  Delete "$INSTDIR\${APP_EXE}"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"

  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\README.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\Uninstall ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"
  Delete "$DESKTOP\${APP_NAME}.lnk"

  DeleteRegKey HKLM "${UNINST_KEY}"
  DeleteRegKey HKLM "Software\TallyWin32"
  DeleteRegKey HKCR "Tally.Spreadsheet"
SectionEnd
