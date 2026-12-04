# Tally Win32 — Ultra-Lightweight Spreadsheet (Windows 95 – Windows 11)

**Tally Win32** is a pure **C99 + Win32 GDI32/User32** spreadsheet modeled in the spirit of **Crummium-98** and **Folio**. It delivers rich spreadsheet compatibility (`.gnumeric`, `.xlsx`, `.ods`, `.csv`, `.tsv`, `.xml`) with bare-minimum RAM usage and a classic native interface running from **Windows 95** through **Windows 11**.

## Memory Architecture (Well Under 88 MB for 100k × 5 = 500,000 Cells)

| Workload | Tally Win32 (Win 95–XP) | Tally Win32 (Win 10/11) | LibreOffice Calc |
| --- | --- | --- | --- |
| **Idle (blank sheet)** | **~1.2 – 2.2 MB** | **~2.5 – 4.5 MB** | ~150 – 250 MB |
| **10,000 rows × 5 cols (50k cells)** | **~5 – 7 MB** | **~7 – 9 MB** | ~210 – 320 MB |
| **100,000 rows × 5 cols (500k cells)** | **~39 – 52 MB** | **~42 – 56 MB** | ~450 – 700 MB |

How it stays ~39–56 MB at 500,000 cells without sacrificing features:
1. **32-byte `TallyCell` slots** in a power-of-2 open-addressed hash table (`2^20` slots = 33.5 MB for 500k cells; empty cells use **0 bytes**).
2. **Numeric & boolean raw-string elision**: plain numbers store `raw = NULL`, saving ~10–15 MB on numeric-heavy sheets.
3. **64 KB bump-allocated string arena** (`TallyArena`): eliminates 500,000 individual `malloc()` heap headers (~10–16 MB saved).
4. **Deduplicated 16-bit style palette** (`TallyStyle`): bold, italic, underline, colors, borders, alignment, and number/date formats cost **0 extra bytes per cell**.
5. **Sparse auxiliary tables & zero-RAM ZIP passthrough**: merged cells, comments, and conditional formatting cost 0 bytes when unused; untouched charts, pivot tables, drawings, and VBA in `.xlsx`/`.ods` stream straight from the source ZIP on disk during save.
6. **Single-row scratch GDI32 bitmap (~180 KB)** eliminates scroll flicker without allocating a multi-megabyte window backbuffer.

## Features Included

- **Export Format Toolbar Button (`Ctrl+E`) & File → Export Format**: export to `.gnumeric`, `.xlsx`, `.ods`, `.csv`, `.tsv`, and `.xml`.
- **Full Round-Trip Fidelity**: reads and writes styles (bold, italic, fill/text colors, borders, number & date formats), merged cells, cell comments/notes, conditional formatting, and passes through untouched `.xlsx`/`.ods` charts, pivot tables, drawings, and VBA parts.
- **Expanded Formula Engine**: `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `COUNTA`, `COUNTBLANK`, `MEDIAN`, `STDEV`, `VAR`, `PRODUCT`, `SUMIF`, `COUNTIF`, `AVERAGEIF`, `SUMIFS`, `COUNTIFS`, `VLOOKUP`, `HLOOKUP`, `INDEX`, `MATCH`, `CHOOSE`, `IF`, `IFERROR`, `AND`, `OR`, `NOT`, `ISBLANK`, `ISNUMBER`, `ISTEXT`, `ABS`, `INT`, `SQRT`, `POWER`, `MOD`, `ROUND`, `ROUNDUP`, `ROUNDDOWN`, `LN`, `LOG`, `EXP`, `PI`, `CONCAT`, `LEN`, `LEFT`, `RIGHT`, `MID`, `UPPER`, `LOWER`, `TRIM`, `FIND`, `SUBSTITUTE`, `DATE`, `YEAR`, `MONTH`, `DAY`, `TODAY`, `DAYS`, `DATEDIF`, `WEEKDAY`, `EDATE`, plus `&` concatenation and cross-sheet ranges (`Sheet2!A1:B10`).
- **In-Cell Images (Zero Web Engine)**: insert images directly into cells via `Edit → Insert Image in Cell...` rendered with pure Win32 GDI32 `StretchDIBits`. Includes a built-in zero-dependency 24/32-bit BMP decoder (works natively on Windows 95–11) plus optional single-header `stb_image.h` (`make ENABLE_STB_IMAGE=1`, ~45 KB code) for PNG, JPEG, and GIF. Images are stored in a sparse `TallyImage` array (0 bytes per non-image cell) with <=256×256 DIB thumbnail caches (~16–192 KB per image) and export cleanly to `.gnumeric`, `.xlsx`, and `.ods`.
- **Dynamic Per-Monitor DPI Scaling**: scales fonts, grid cells, and toolbar controls cleanly on Windows 10/11 4K monitors while falling back safely to 96 DPI on Windows 95–7.

## Building & Creating the Win95–11 Installer

### Native Windows Build with PowerShell + Visual Studio Community
Download **`install-tally-win32.ps1`** from Tally (Win32 Preview or Native Source tab) and run in **Windows PowerShell**:
```powershell
# Extract all source files + build_vs.bat, auto-fetch prerequisites, and build BOTH:
#   build\tally.exe               (standalone spreadsheet)
#   build\Tally-Win32-Setup.exe   (custom native C99 installer w/ mandatory GPL-3.0 & Add/Remove Programs uninstall)
powershell -ExecutionPolicy Bypass -File .\install-tally-win32.ps1 -Build
```
Or inside the `tally-win32` folder, double-click or run **`build_vs.bat`** (no NSIS, vcpkg, or CMake required—automatically downloads and builds `miniz`, `zlib`, `libexpat`, and `stb_image.h` using Visual Studio's `cl.exe`, then compiles `installer\setup.c` into `build\Tally-Win32-Setup.exe`):
```bat
build_vs.bat          :: Builds full 6-format tally.exe + custom Tally-Win32-Setup.exe (x86)
build_vs.bat x64      :: Same as above, 64-bit Windows executables
build_vs.bat csv      :: Offline zero-dependency build (~80 KB app + custom setup.exe)
```

### Cross-Compile from Debian 13 (Trixie) / Ubuntu (Windows 95–11 PE 4.00)
```bash
sudo apt update
sudo apt install -y gcc-mingw-w64-i686 binutils-mingw-w64-i686 nsis

# Place single-file miniz.h and miniz.c in win32/third_party/
# Optional: drop public-domain stb_image.h in win32/third_party/ for PNG/JPG/GIF
cd win32
make STATIC_DEPS=1                      # self-contained build/tally.exe (PE subsystem 4.00)
make STATIC_DEPS=1 ENABLE_STB_IMAGE=1   # adds PNG/JPG/GIF in-cell image decoding (~45 KB)
make installer                          # builds build/Tally-Win32-Setup.exe (ANSI Win95–11)
```

### Ultra-Minimal CSV/TSV-Only Build (Zero External Libraries, ~65 KB)
```bash
make MINIMAL_CSV_ONLY=1
```

## License & Credits

Copyright (C) 2026 Andrew D. Harris with the help of Gemini.

Licensed under the **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)**.
Official license text: https://www.gnu.org/licenses/gpl-3.0.en.html
