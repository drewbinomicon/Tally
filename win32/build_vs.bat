@echo off
REM SPDX-License-Identifier: GPL-3.0-or-later
REM Tally Win32 - Visual Studio Community Build Script (cl.exe + rc.exe)
REM Copyright (C) 2026 Andrew D. Harris with the help of Gemini
REM Licensed under the GNU General Public License v3.0 or later.
REM
REM Automatically fetches and compiles all C prerequisites (miniz, zlib,
REM libexpat, stb_image.h) into third_party\ using Visual Studio's cl.exe
REM with zero external tooling (no vcpkg, no CMake required).
REM
REM Usage:
REM   build_vs.bat              Fetch prerequisites (if needed) & build full 6-format tally.exe (x86)
REM   build_vs.bat x64          Fetch prerequisites (if needed) & build full 6-format tally.exe (x64)
REM   build_vs.bat csv          Offline zero-dependency build (~80 KB, CSV/TSV + native BMP images)
REM   build_vs.bat csv x64      Offline zero-dependency 64-bit build

setlocal EnableDelayedExpansion
cd /d "%~dp0"

set "MODE=full"
set "ARCH=x86"

:parse_args
if "%~1"=="" goto :args_done
if /I "%~1"=="csv"  set "MODE=csv"
if /I "%~1"=="full" set "MODE=full"
if /I "%~1"=="x64"  set "ARCH=x64"
if /I "%~1"=="x86"  set "ARCH=x86"
shift
goto :parse_args
:args_done

echo ============================================================================
echo  Tally Win32 - Visual Studio Community Build Script (%ARCH%, mode=%MODE%)
echo ============================================================================

REM ---------------------------------------------------------------------------
REM 1. Locate Visual Studio Community / Build Tools via vswhere.exe
REM ---------------------------------------------------------------------------
set "VCVARS="
set "VS_ROOT="
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
if exist "%VSWHERE%" (
    for /f "usebackq tokens=*" %%I in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do (
        set "VS_ROOT=%%I"
    )
)

if defined VS_ROOT (
    if /I "%ARCH%"=="x64" (
        if exist "!VS_ROOT!\VC\Auxiliary\Build\vcvars64.bat" set "VCVARS=!VS_ROOT!\VC\Auxiliary\Build\vcvars64.bat"
    ) else (
        if exist "!VS_ROOT!\VC\Auxiliary\Build\vcvars32.bat" set "VCVARS=!VS_ROOT!\VC\Auxiliary\Build\vcvars32.bat"
    )
)

if not defined VCVARS (
    for %%V in (18 2022 2019 2017) do (
        for %%E in (Community Professional Enterprise BuildTools) do (
            for %%P in ("%ProgramFiles%" "%ProgramFiles(x86)%") do (
                if /I "%ARCH%"=="x64" (
                    set "CAND=%%~P\Microsoft Visual Studio\%%V\%%E\VC\Auxiliary\Build\vcvars64.bat"
                ) else (
                    set "CAND=%%~P\Microsoft Visual Studio\%%V\%%E\VC\Auxiliary\Build\vcvars32.bat"
                )
                if exist "!CAND!" set "VCVARS=!CAND!"
            )
        )
    )
)

if defined VCVARS (
    echo [INFO] Initializing Visual Studio environment: "!VCVARS!"
    call "!VCVARS!" >nul
    if errorlevel 1 (
        echo [ERROR] Failed to initialize Visual Studio environment.
        exit /b 1
    )
) else (
    where cl.exe >nul 2>&1
    if errorlevel 1 (
        echo [ERROR] Visual Studio Community C++ tools ^(cl.exe^) were not found.
        echo         Install Visual Studio Community with "Desktop development with C++",
        echo         or run from a "Native Tools Command Prompt for VS".
        exit /b 1
    )
)

if not exist build mkdir build

if /I "%MODE%"=="csv" goto :compile_tally

REM ---------------------------------------------------------------------------
REM 2. Automatically fetch & compile prerequisites into third_party\
REM    (miniz 3.0.2, zlib 1.3.1, libexpat 2.6.4, stb_image.h)
REM ---------------------------------------------------------------------------
if not exist third_party mkdir third_party
if not exist third_party\include mkdir third_party\include
if not exist third_party\lib mkdir third_party\lib

REM 2a. stb_image.h (optional single-header PNG/JPEG/GIF decoder, ~45 KB)
if not exist "third_party\stb_image.h" (
    echo [DEPS 1/4] Fetching stb_image.h ^(PNG/JPEG/GIF in-cell images^)...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri 'https://raw.githubusercontent.com/nothings/stb/master/stb_image.h' -OutFile 'third_party\stb_image.h' -UseBasicParsing"
    if errorlevel 1 (
        echo [WARN] Could not download stb_image.h - native 24/32-bit BMP images will still work.
    )
)

REM 2b. miniz 3.0.2 (single-file ZIP reader/writer for .xlsx & .ods)
if not exist "third_party\miniz.c" (
    echo [DEPS 2/4] Fetching miniz 3.0.2 ^(XLSX/ODS ZIP support^)...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri 'https://github.com/richgel999/miniz/releases/download/3.0.2/miniz-3.0.2.zip' -OutFile 'third_party\miniz.zip' -UseBasicParsing; Expand-Archive -Path 'third_party\miniz.zip' -DestinationPath 'third_party' -Force; Remove-Item 'third_party\miniz.zip' -Force"
    if errorlevel 1 goto :fetch_failed
)
if not exist "third_party\miniz.c" goto :fetch_failed

REM 2c. zlib 1.3.1 (gzip streaming for .gnumeric)
if not exist "third_party\lib\zlib_%ARCH%.lib" (
    if not exist "third_party\zlib-1.3.1\zlib.h" (
        echo [DEPS 3/4] Fetching zlib 1.3.1 source ^(Gnumeric gzip support^)...
        powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri 'https://github.com/madler/zlib/archive/refs/tags/v1.3.1.zip' -OutFile 'third_party\zlib.zip' -UseBasicParsing; Expand-Archive -Path 'third_party\zlib.zip' -DestinationPath 'third_party' -Force; Remove-Item 'third_party\zlib.zip' -Force"
        if errorlevel 1 goto :fetch_failed
    )
    echo [DEPS 3/4] Compiling static zlib_%ARCH%.lib with cl.exe...
    if not exist "build\zlib_%ARCH%" mkdir "build\zlib_%ARCH%"
    cl.exe /nologo /O1 /MT /TC /W0 /D_CRT_SECURE_NO_WARNINGS /D_CRT_NONSTDC_NO_DEPRECATE ^
        /Ithird_party\zlib-1.3.1 /Fobuild\zlib_%ARCH%\ /c ^
        third_party\zlib-1.3.1\adler32.c ^
        third_party\zlib-1.3.1\compress.c ^
        third_party\zlib-1.3.1\crc32.c ^
        third_party\zlib-1.3.1\deflate.c ^
        third_party\zlib-1.3.1\gzclose.c ^
        third_party\zlib-1.3.1\gzlib.c ^
        third_party\zlib-1.3.1\gzread.c ^
        third_party\zlib-1.3.1\gzwrite.c ^
        third_party\zlib-1.3.1\infback.c ^
        third_party\zlib-1.3.1\inffast.c ^
        third_party\zlib-1.3.1\inflate.c ^
        third_party\zlib-1.3.1\inftrees.c ^
        third_party\zlib-1.3.1\trees.c ^
        third_party\zlib-1.3.1\uncompr.c ^
        third_party\zlib-1.3.1\zutil.c
    if errorlevel 1 (
        echo [ERROR] Failed to compile zlib 1.3.1.
        exit /b 1
    )
    lib.exe /nologo /OUT:third_party\lib\zlib_%ARCH%.lib build\zlib_%ARCH%\*.obj
    if errorlevel 1 (
        echo [ERROR] Failed to archive zlib_%ARCH%.lib.
        exit /b 1
    )
    copy /Y third_party\zlib-1.3.1\zlib.h  third_party\include\zlib.h  >nul
    copy /Y third_party\zlib-1.3.1\zconf.h third_party\include\zconf.h >nul
)

REM 2d. libexpat 2.6.4 (32 KB streaming SAX XML parser for .gnumeric/.xlsx/.ods)
if not exist "third_party\lib\libexpat_%ARCH%.lib" (
    if not exist "third_party\libexpat-R_2_6_4\expat\lib\xmlparse.c" (
        echo [DEPS 4/4] Fetching libexpat 2.6.4 source ^(SAX XML parser^)...
        powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri 'https://github.com/libexpat/libexpat/archive/refs/tags/R_2_6_4.zip' -OutFile 'third_party\expat.zip' -UseBasicParsing; Expand-Archive -Path 'third_party\expat.zip' -DestinationPath 'third_party' -Force; Remove-Item 'third_party\expat.zip' -Force"
        if errorlevel 1 goto :fetch_failed
    )
    echo [DEPS 4/4] Compiling static libexpat_%ARCH%.lib with cl.exe...
    if not exist "build\expat_%ARCH%" mkdir "build\expat_%ARCH%"
    (
        echo #define BYTEORDER 1234
        echo #define HAVE_MEMMOVE 1
        echo #define XML_GE 1
        echo #define XML_CONTEXT_BYTES 1024
        echo #define XML_NS 1
        echo #define XML_DTD 1
        echo #define XML_STATIC 1
    ) > third_party\include\expat_config.h
    cl.exe /nologo /O1 /MT /TC /W0 /DHAVE_EXPAT_CONFIG_H /DXML_STATIC /D_CRT_SECURE_NO_WARNINGS ^
        /Ithird_party\include /Ithird_party\libexpat-R_2_6_4\expat\lib /Fobuild\expat_%ARCH%\ /c ^
        third_party\libexpat-R_2_6_4\expat\lib\xmlparse.c ^
        third_party\libexpat-R_2_6_4\expat\lib\xmlrole.c ^
        third_party\libexpat-R_2_6_4\expat\lib\xmltok.c
    if errorlevel 1 (
        echo [ERROR] Failed to compile libexpat 2.6.4.
        exit /b 1
    )
    lib.exe /nologo /OUT:third_party\lib\libexpat_%ARCH%.lib build\expat_%ARCH%\*.obj
    if errorlevel 1 (
        echo [ERROR] Failed to archive libexpat_%ARCH%.lib.
        exit /b 1
    )
    copy /Y third_party\libexpat-R_2_6_4\expat\lib\expat.h          third_party\include\expat.h          >nul
    copy /Y third_party\libexpat-R_2_6_4\expat\lib\expat_external.h third_party\include\expat_external.h >nul
)

:compile_tally
set "EXTRA_DEF="
set "EXTRA_INC="
set "EXTRA_SRC="
set "EXTRA_LIB="

if exist "third_party\stb_image.h" (
    set "EXTRA_DEF=!EXTRA_DEF! /DTALLY_HAVE_STB_IMAGE=1"
    set "EXTRA_INC=!EXTRA_INC! /Ithird_party"
)

if /I "%MODE%"=="csv" (
    set "EXTRA_DEF=!EXTRA_DEF! /DTALLY_CSV_ONLY=1"
) else (
    set "EXTRA_DEF=!EXTRA_DEF! /DXML_STATIC /DMINIZ_NO_ZLIB_COMPATIBLE_NAMES"
    set "EXTRA_INC=!EXTRA_INC! /Ithird_party /Ithird_party\include"
    set "EXTRA_SRC=third_party\miniz.c"
    set "EXTRA_LIB=third_party\lib\libexpat_%ARCH%.lib third_party\lib\zlib_%ARCH%.lib"
)

REM ---------------------------------------------------------------------------
REM 3. Compile Win32 resources (menus, accelerators, version info)
REM ---------------------------------------------------------------------------
echo [1/4] Compiling tally.rc...
rc.exe /nologo /fo build\tally.res tally.rc
if errorlevel 1 (
    echo [ERROR] rc.exe failed on tally.rc.
    exit /b 1
)

REM ---------------------------------------------------------------------------
REM 4. Compile & statically link pure C99 Win32 executable (/MT = standalone)
REM ---------------------------------------------------------------------------
echo [2/4] Compiling Tally Win32 with cl.exe (%ARCH%, %MODE%)...
cl.exe /nologo /O1 /MT /W3 /D_CRT_SECURE_NO_WARNINGS /DWIN32_LEAN_AND_MEAN ^
    /I. /Isrc !EXTRA_DEF! !EXTRA_INC! ^
    /Fobuild\ /Febuild\tally.exe ^
    src\main.c src\workbook.c src\formula.c src\io_formats.c !EXTRA_SRC! ^
    /link /SUBSYSTEM:WINDOWS /OPT:REF /OPT:ICF ^
    build\tally.res user32.lib gdi32.lib comdlg32.lib shell32.lib advapi32.lib !EXTRA_LIB!

if errorlevel 1 (
    echo [ERROR] cl.exe build failed for tally.exe.
    exit /b 1
)

REM ---------------------------------------------------------------------------
REM 5. Build custom native C99 Win32 installer (build\Tally-Win32-Setup.exe)
REM    Embeds build\tally.exe + LICENSE + README.md with mandatory GPL-3.0
REM    acceptance and Windows Add/Remove Programs uninstaller (zero NSIS needed)
REM ---------------------------------------------------------------------------
echo [3/4] Packing payload into installer\setup.rc...
rc.exe /nologo /I. /Iinstaller /fo build\setup.res installer\setup.rc
if errorlevel 1 (
    echo [ERROR] rc.exe failed on installer\setup.rc.
    exit /b 1
)

echo [4/4] Compiling custom native installer build\Tally-Win32-Setup.exe...
cl.exe /nologo /O1 /MT /W3 /D_CRT_SECURE_NO_WARNINGS ^
    /I. /Iinstaller ^
    /Fobuild\ /Febuild\Tally-Win32-Setup.exe ^
    installer\setup.c ^
    /link /SUBSYSTEM:WINDOWS /OPT:REF /OPT:ICF ^
    /MANIFESTUAC:"level='requireAdministrator' uiAccess='false'" ^
    build\setup.res user32.lib gdi32.lib shell32.lib advapi32.lib ole32.lib uuid.lib

if errorlevel 1 (
    echo [ERROR] cl.exe build failed for Tally-Win32-Setup.exe.
    exit /b 1
)

echo.
echo [OK] Build succeeded!
for %%F in (build\tally.exe) do echo      App:       build\tally.exe ^(%%~zF bytes^)
for %%F in (build\Tally-Win32-Setup.exe) do echo      Installer: build\Tally-Win32-Setup.exe ^(%%~zF bytes^)
echo      Run setup: build\Tally-Win32-Setup.exe
exit /b 0

:fetch_failed
echo.
echo [ERROR] Failed to download C prerequisites ^(check internet connection^).
echo         To build offline right now with zero dependencies, run:
echo           build_vs.bat csv
exit /b 1
