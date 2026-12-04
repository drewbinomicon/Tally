import { strToU8, zipSync } from 'fflate';

import win32Readme from '../../win32/README.md?raw';
import win32License from '../../win32/LICENSE?raw';
import win32Makefile from '../../win32/Makefile?raw';
import win32BuildVsBat from '../../win32/build_vs.bat?raw';
import win32ResourceH from '../../win32/resource.h?raw';
import win32TallyRc from '../../win32/tally.rc?raw';
import win32SetupC from '../../win32/installer/setup.c?raw';
import win32SetupRc from '../../win32/installer/setup.rc?raw';
import win32SetupResH from '../../win32/installer/setup_res.h?raw';
import win32InstallerNsi from '../../win32/installer/tally_setup.nsi?raw';
import win32MainC from '../../win32/src/main.c?raw';
import win32WorkbookH from '../../win32/src/workbook.h?raw';
import win32WorkbookC from '../../win32/src/workbook.c?raw';
import win32FormulaC from '../../win32/src/formula.c?raw';
import win32IoFormatsH from '../../win32/src/io_formats.h?raw';
import win32IoFormatsC from '../../win32/src/io_formats.c?raw';

export interface Win32SourceFile {
  path: string;
  group: 'Build & Installer' | 'Win32 UI' | 'Core C99 Engine' | 'Format Backends';
  summary: string;
  content: string;
}

const RAW_WIN32_FILES: Win32SourceFile[] = [
  {
    path: 'README.md',
    group: 'Build & Installer',
    summary: 'Windows 95–11 architecture, ~1.5–2.8 MB idle RAM budget, Visual Studio Community & MinGW build guide',
    content: win32Readme,
  },
  {
    path: 'build_vs.bat',
    group: 'Build & Installer',
    summary: 'Visual Studio Community (2022/2019/2017) cl.exe + rc.exe build script with auto-detected deps & zero-dep CSV mode',
    content: win32BuildVsBat,
  },
  {
    path: 'LICENSE',
    group: 'Build & Installer',
    summary: 'GPL-3.0-or-later attribution matching the main Tally repository',
    content: win32License,
  },
  {
    path: 'Makefile',
    group: 'Build & Installer',
    summary: 'Pure C99 MinGW32 build targeting PE Subsystem 4.00 (Windows 95–11) + make installer target',
    content: win32Makefile,
  },
  {
    path: 'installer/setup.c',
    group: 'Build & Installer',
    summary: 'Custom pure-C99 Win32 Setup & Uninstaller wizard (mandatory GPL-3.0 acceptance, Add/Remove Programs, shortcuts)',
    content: win32SetupC,
  },
  {
    path: 'installer/setup.rc',
    group: 'Build & Installer',
    summary: 'Win32 RCDATA resource script embedding build/tally.exe, LICENSE, and README.md into Tally-Win32-Setup.exe',
    content: win32SetupRc,
  },
  {
    path: 'installer/setup_res.h',
    group: 'Build & Installer',
    summary: 'Control and RCDATA payload IDs for the custom native Win32 installer',
    content: win32SetupResH,
  },
  {
    path: 'installer/tally_setup.nsi',
    group: 'Build & Installer',
    summary: 'Optional NSIS script (alternative to custom native setup.c) with GPL-3.0 license page & file associations',
    content: win32InstallerNsi,
  },
  {
    path: 'resource.h',
    group: 'Win32 UI',
    summary: 'Win32 menu, toolbar, Export Format & in-cell image command IDs, and control constants',
    content: win32ResourceH,
  },
  {
    path: 'tally.rc',
    group: 'Win32 UI',
    summary: 'Classic Win32 menus (with Export Format & Insert Image), accelerators, and GPL-3.0 version metadata',
    content: win32TallyRc,
  },
  {
    path: 'src/main.c',
    group: 'Win32 UI',
    summary: 'Pure GDI32/User32 virtual spreadsheet grid, StretchDIBits in-cell images, Export Format toolbar, drag-and-drop',
    content: win32MainC,
  },
  {
    path: 'src/workbook.h',
    group: 'Core C99 Engine',
    summary: '32-byte TallyCell open-addressed hash table, 64 KB string arena, deduplicated style palette & sparse image structs',
    content: win32WorkbookH,
  },
  {
    path: 'src/workbook.c',
    group: 'Core C99 Engine',
    summary: 'Zero-STL C99 sparse workbook storage, built-in 24/32-bit BMP DIB decoder, optional stb_image.h, and A1 helpers',
    content: win32WorkbookC,
  },
  {
    path: 'src/formula.c',
    group: 'Core C99 Engine',
    summary: 'Recursive-descent C99 formula evaluator (VLOOKUP, INDEX/MATCH, SUMIF/S, DATE, STDEV, cross-sheet refs)',
    content: win32FormulaC,
  },
  {
    path: 'src/io_formats.h',
    group: 'Format Backends',
    summary: 'Unified Win32 streaming import/export interface for .gnumeric, .xml, .xlsx, .ods, .csv, .tsv',
    content: win32IoFormatsH,
  },
  {
    path: 'src/io_formats.c',
    group: 'Format Backends',
    summary: '32 KB streaming zlib/miniz + libexpat SAX readers, zero-DOM writers, and in-cell image export for all 6 formats',
    content: win32IoFormatsC,
  },
];

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function toCrlf(text: string): string {
  return text.replace(/\r?\n/g, '\r\n');
}

function getCoreWin32Files(authorName = 'Andrew D. Harris'): Win32SourceFile[] {
  const cleanAuthor = authorName.trim() || 'Andrew D. Harris';
  if (cleanAuthor === 'Andrew D. Harris') {
    return RAW_WIN32_FILES;
  }
  return RAW_WIN32_FILES.map((file) => ({
    ...file,
    content: file.content.replace(/Andrew D\. Harris/g, cleanAuthor),
  }));
}

export function generateWin32PowerShellInstaller(authorName = 'Andrew D. Harris'): string {
  const cleanAuthor = authorName.trim() || 'Andrew D. Harris';
  const coreFiles = getCoreWin32Files(cleanAuthor);

  const fileEntries = coreFiles
    .map((file) => {
      const normalized =
        file.path.endsWith('.bat') || file.path.endsWith('.rc') || file.path.endsWith('.nsi')
          ? toCrlf(file.content)
          : file.content;
      const b64 = bytesToBase64(strToU8(normalized));
      const wrapped = b64.match(/.{1,100}/g)?.join('\r\n') ?? '';
      return `    "${file.path.replace(/\//g, '\\')}" = @'\r\n${wrapped}\r\n'@`;
    })
    .join('\r\n');

  return toCrlf(`# SPDX-License-Identifier: GPL-3.0-or-later
# Tally Win32 - Self-Extracting Windows PowerShell Source Installer
# Copyright (C) 2026 ${cleanAuthor} with the help of Gemini
# Licensed under the GNU General Public License v3.0 or later.
#
# Usage (Windows PowerShell 5.1+ or PowerShell 7+):
#   powershell -ExecutionPolicy Bypass -File .\\install-tally-win32.ps1 -Build
#   powershell -ExecutionPolicy Bypass -File .\\install-tally-win32.ps1 -Build -X64
#   powershell -ExecutionPolicy Bypass -File .\\install-tally-win32.ps1 -Build -CsvOnly
#   powershell -ExecutionPolicy Bypass -File .\\install-tally-win32.ps1 -OutDir C:\\src\\tally -Build

[CmdletBinding()]
param(
    [string]$OutDir = ".\\tally-win32",
    [switch]$Build,
    [switch]$CsvOnly,
    [switch]$X64
)

$ErrorActionPreference = "Stop"

Write-Host "============================================================================" -ForegroundColor Cyan
Write-Host " Tally Win32 - PowerShell Source Installer (Visual Studio Community Ready)" -ForegroundColor Cyan
Write-Host " Copyright (C) 2026 ${cleanAuthor} with the help of Gemini (GPL-3.0-or-later)" -ForegroundColor DarkCyan
Write-Host "============================================================================" -ForegroundColor Cyan

if ([System.IO.Path]::IsPathRooted($OutDir)) {
    $ResolvedOut = [System.IO.Path]::GetFullPath($OutDir)
} else {
    $ResolvedOut = [System.IO.Path]::GetFullPath((Join-Path (Get-Location).Path $OutDir))
}
if (-not (Test-Path $ResolvedOut)) {
    New-Item -ItemType Directory -Path $ResolvedOut -Force | Out-Null
}

$Files = [ordered]@{
${fileEntries}
}

$WrittenCount = 0
foreach ($RelPath in $Files.Keys) {
    $DestPath = Join-Path $ResolvedOut $RelPath
    $ParentDir = Split-Path -Parent $DestPath
    if (-not (Test-Path $ParentDir)) {
        New-Item -ItemType Directory -Path $ParentDir -Force | Out-Null
    }
    $CleanB64 = ($Files[$RelPath] -replace "\\s+", "")
    $Bytes = [System.Convert]::FromBase64String($CleanB64)
    [System.IO.File]::WriteAllBytes($DestPath, $Bytes)
    $WrittenCount++
    Write-Host ("  [OK] {0} ({1:N0} bytes)" -f $RelPath, $Bytes.Length) -ForegroundColor Gray
}

Write-Host ""
Write-Host ("[DONE] Extracted {0} source & build files into: {1}" -f $WrittenCount, $ResolvedOut) -ForegroundColor Green

if ($Build) {
    Write-Host ""
    Write-Host "[BUILD] Running build_vs.bat (auto-fetches miniz, zlib, expat, stb_image.h & compiles)..." -ForegroundColor Cyan
    $BatArgs = @()
    if ($CsvOnly) { $BatArgs += "csv" }
    if ($X64) { $BatArgs += "x64" }
    Push-Location $ResolvedOut
    try {
        & cmd.exe /c "build_vs.bat $($BatArgs -join ' ')"
        if ($LASTEXITCODE -ne 0) {
            throw "build_vs.bat exited with code $LASTEXITCODE"
        }
    } finally {
        Pop-Location
    }
} else {
    Write-Host ""
    Write-Host "Next steps to compile with Visual Studio Community:" -ForegroundColor White
    Write-Host ('  cd "{0}"' -f $ResolvedOut) -ForegroundColor Yellow
    Write-Host "  .\\build_vs.bat          # Auto-fetches prerequisites & builds full 6-format tally.exe" -ForegroundColor Yellow
    Write-Host "  .\\build_vs.bat x64      # Same as above, 64-bit Windows executable" -ForegroundColor Yellow
    Write-Host "  .\\build_vs.bat csv      # Offline zero-dependency build (~80 KB, CSV/TSV + BMP)" -ForegroundColor Yellow
}
`);
}

export function getWin32ProjectFiles(authorName = 'Andrew D. Harris'): Win32SourceFile[] {
  const coreFiles = getCoreWin32Files(authorName);
  return [
    {
      path: 'install-tally-win32.ps1',
      group: 'Build & Installer',
      summary: 'Self-extracting Windows PowerShell script that installs all source files + build_vs.bat (supports -FetchDeps -Build)',
      content: generateWin32PowerShellInstaller(authorName),
    },
    ...coreFiles,
  ];
}

export function downloadWin32PowerShellInstaller(authorName = 'Andrew D. Harris'): void {
  const script = generateWin32PowerShellInstaller(authorName);
  const blob = new Blob(['\uFEFF', script], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'install-tally-win32.ps1';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadWin32ProjectZip(authorName = 'Andrew D. Harris'): void {
  const files = getCoreWin32Files(authorName);
  const archive: Record<string, Uint8Array> = {};
  for (const file of files) {
    const content = file.path.endsWith('.bat') ? toCrlf(file.content) : file.content;
    archive[`tally-win32/${file.path}`] = strToU8(content);
  }
  const zipped = zipSync(archive, { level: 6 });
  const blob = new Blob([zipped.buffer as ArrayBuffer], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'tally-win32.zip';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
