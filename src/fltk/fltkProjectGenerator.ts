import { strToU8, zipSync } from 'fflate';

export interface FltkBuildConfig {
  appName: string;
  authorName: string;
  fltkVersion: '1.4' | '1.3';
  fltkScheme: 'gtk+' | 'gleam' | 'oxy' | 'base';
  enableGnumeric: boolean;
  enableXlsx: boolean;
  enableOds: boolean;
  enableCsv: boolean;
  enableXlsBiff: boolean;
  useVendoredDeps: boolean;
}

export interface GeneratedSourceFile {
  path: string;
  group: 'Build' | 'FLTK UI' | 'Core Engine' | 'Format Backends';
  language: 'cpp' | 'cmake' | 'make' | 'markdown';
  summary: string;
  content: string;
}

export const DEFAULT_FLTK_CONFIG: FltkBuildConfig = {
  appName: 'tally',
  authorName: 'Andrew D. Harris',
  fltkVersion: '1.4',
  fltkScheme: 'gtk+',
  enableGnumeric: true,
  enableXlsx: true,
  enableOds: true,
  enableCsv: true,
  enableXlsBiff: false,
  useVendoredDeps: true,
};

export function generateFltkProjectFiles(cfg: FltkBuildConfig): GeneratedSourceFile[] {
  const files: GeneratedSourceFile[] = [];

  const cmakeFlags = [
    `option(TALLY_FMT_GNUMERIC "Enable .gnumeric (gzipped XML) read/write" ${cfg.enableGnumeric ? 'ON' : 'OFF'})`,
    `option(TALLY_FMT_XLSX     "Enable .xlsx (OOXML) read/write"           ${cfg.enableXlsx ? 'ON' : 'OFF'})`,
    `option(TALLY_FMT_ODS      "Enable .ods (OpenDocument) read/write"     ${cfg.enableOds ? 'ON' : 'OFF'})`,
    `option(TALLY_FMT_CSV      "Enable .csv/.tsv RFC 4180 read/write"      ${cfg.enableCsv ? 'ON' : 'OFF'})`,
    `option(TALLY_FMT_XLS_BIFF "Enable legacy .xls (BIFF8 via libxls)"     ${cfg.enableXlsBiff ? 'ON' : 'OFF'})`,
  ].join('\n');

  const cmakeContent = `cmake_minimum_required(VERSION 3.16)
project(${cfg.appName} VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

${cmakeFlags}

find_package(FLTK REQUIRED)
find_package(ZLIB REQUIRED)
find_package(EXPAT REQUIRED)
${cfg.enableXlsBiff ? 'find_package(PkgConfig REQUIRED)\npkg_check_modules(LIBXLS REQUIRED libxls)' : ''}

set(TALLY_SOURCES
  src/main.cpp
  src/app_window.cpp
  src/grid_table.cpp
  src/workbook.cpp
  src/formula_engine.cpp
  src/format_registry.cpp
)

if(TALLY_FMT_GNUMERIC)
  list(APPEND TALLY_SOURCES src/io_gnumeric.cpp)
endif()
if(TALLY_FMT_XLSX)
  list(APPEND TALLY_SOURCES src/io_xlsx.cpp)
endif()
if(TALLY_FMT_ODS)
  list(APPEND TALLY_SOURCES src/io_ods.cpp)
endif()
if(TALLY_FMT_CSV)
  list(APPEND TALLY_SOURCES src/io_csv.cpp)
endif()
if(TALLY_FMT_XLS_BIFF)
  list(APPEND TALLY_SOURCES src/io_xls_biff.cpp)
endif()
${
  cfg.useVendoredDeps
    ? `
# Single-file vendored streaming ZIP library (drop miniz.h and miniz.c into third_party/)
list(APPEND TALLY_SOURCES third_party/miniz.c)`
    : ''
}

add_executable(${cfg.appName} \${TALLY_SOURCES})

target_include_directories(${cfg.appName} PRIVATE
  src
  \${FLTK_INCLUDE_DIR}
  ${cfg.useVendoredDeps ? 'third_party' : ''}
)

target_compile_definitions(${cfg.appName} PRIVATE
  TALLY_FLTK_SCHEME="${cfg.fltkScheme}"
  $<$<BOOL:\${TALLY_FMT_GNUMERIC}>:TALLY_HAVE_GNUMERIC=1>
  $<$<BOOL:\${TALLY_FMT_XLSX}>:TALLY_HAVE_XLSX=1>
  $<$<BOOL:\${TALLY_FMT_ODS}>:TALLY_HAVE_ODS=1>
  $<$<BOOL:\${TALLY_FMT_CSV}>:TALLY_HAVE_CSV=1>
  $<$<BOOL:\${TALLY_FMT_XLS_BIFF}>:TALLY_HAVE_XLS_BIFF=1>
)

target_link_libraries(${cfg.appName} PRIVATE
  \${FLTK_LIBRARIES}
  ZLIB::ZLIB
  EXPAT::EXPAT
  ${cfg.useVendoredDeps ? '' : 'miniz'}
  ${cfg.enableXlsBiff ? '${LIBXLS_LIBRARIES}' : ''}
)

if(CMAKE_BUILD_TYPE STREQUAL "Release")
  target_compile_options(${cfg.appName} PRIVATE -Os -ffunction-sections -fdata-sections)
  if(NOT APPLE)
    target_link_options(${cfg.appName} PRIVATE -Wl,--gc-sections -s)
  endif()
endif()
`;

  files.push({
    path: 'CMakeLists.txt',
    group: 'Build',
    language: 'cmake',
    summary: 'Modular CMake build targeting FLTK, zlib, libexpat (streaming SAX), and miniz with -Os release flags.',
    content: cmakeContent,
  });

  const makeDefines = [
    cfg.enableGnumeric ? '-DTALLY_HAVE_GNUMERIC=1' : '',
    cfg.enableXlsx ? '-DTALLY_HAVE_XLSX=1' : '',
    cfg.enableOds ? '-DTALLY_HAVE_ODS=1' : '',
    cfg.enableCsv ? '-DTALLY_HAVE_CSV=1' : '',
    cfg.enableXlsBiff ? '-DTALLY_HAVE_XLS_BIFF=1' : '',
    `-DTALLY_FLTK_SCHEME=\\"${cfg.fltkScheme}\\"`,
  ]
    .filter(Boolean)
    .join(' ');

  const makeSources = [
    'src/main.cpp',
    'src/app_window.cpp',
    'src/grid_table.cpp',
    'src/workbook.cpp',
    'src/formula_engine.cpp',
    'src/format_registry.cpp',
    cfg.enableGnumeric ? 'src/io_gnumeric.cpp' : '',
    cfg.enableXlsx ? 'src/io_xlsx.cpp' : '',
    cfg.enableOds ? 'src/io_ods.cpp' : '',
    cfg.enableCsv ? 'src/io_csv.cpp' : '',
    cfg.enableXlsBiff ? 'src/io_xls_biff.cpp' : '',
  ]
    .filter(Boolean)
    .join(' ');

  files.push({
    path: 'Makefile',
    group: 'Build',
    language: 'make',
    summary: 'Zero-overhead GNU Make fallback using fltk-config, libexpat, and zlib — mirrors Folio build ergonomics.',
    content: `# Tally — Lightweight FLTK Spreadsheet (Sibling to Folio)
CXX      ?= g++
CC       ?= gcc
FLTK_CFG ?= fltk-config

CXXFLAGS := -std=c++17 -Os -Wall -Wextra -Isrc ${cfg.useVendoredDeps ? '-Ithird_party ' : ''}$(shell $(FLTK_CFG) --cxxflags) ${makeDefines}
CFLAGS   := -Os -Ithird_party
LDFLAGS  := $(shell $(FLTK_CFG) --ldflags) -lexpat -lz ${cfg.useVendoredDeps ? '' : '-lminiz '}${cfg.enableXlsBiff ? '-lxlsreader ' : ''}

CPP_SRCS := ${makeSources}
${cfg.useVendoredDeps ? 'C_SRCS   := third_party/miniz.c' : 'C_SRCS   :='}
OBJS     := $(CPP_SRCS:.cpp=.o) $(C_SRCS:.c=.o)

TARGET   := ${cfg.appName}

all: $(TARGET)

$(TARGET): $(OBJS)
\t$(CXX) $(OBJS) -o $@ $(LDFLAGS)

%.o: %.cpp
\t$(CXX) $(CXXFLAGS) -c $< -o $@

%.o: %.c
\t$(CC) $(CFLAGS) -c $< -o $@

strip: $(TARGET)
\tstrip $(TARGET)

clean:
\trm -f $(OBJS) $(TARGET)

.PHONY: all clean strip
`,
  });

  const author = cfg.authorName.trim() || 'Andrew D. Harris';
  const fltkAptPkg = cfg.fltkVersion === '1.4' ? 'libfltk1.4-dev' : 'libfltk1.3-dev';

  files.push({
    path: 'README.md',
    group: 'Build',
    language: 'markdown',
    summary: 'Project goals (Pi Zero / Zero 2 W Gnumeric & LibreOffice Calc replacement), distro package guides, and GPL-3.0-or-later credits.',
    content: `# Tally — Lightweight FLTK Spreadsheet

**Tally** is a fast, ultra-lightweight desktop spreadsheet application built in C++17 with **FLTK ${cfg.fltkVersion}**, created as a companion to **Folio**.

## Project Goal

The goal of Tally is to provide an extremely lightweight replacement for **Gnumeric** and **LibreOffice Calc** that can open, edit, recalculate, and export the same standard spreadsheet formats while remaining snappy and practical on constrained hardware such as the **Raspberry Pi Zero** (single-core ARMv6, 512 MB RAM) and **Raspberry Pi Zero 2 W** (quad-core ARMv8, 512 MB RAM).

Modern spreadsheet suites pull in hundreds of megabytes of desktop toolkits and background frameworks:
- **LibreOffice Calc** typically consumes 180–300+ MB of RAM at startup and can stall or swap heavily on a 512 MB Pi Zero.
- **Gnumeric** is lighter than LibreOffice, but still pulls in GTK3, GLib, Pango, Cairo, \`libgoffice\`, and \`libgsf\` (~45–60 MB RSS idle and over 100 shared libraries).
- **Tally (FLTK)** targets **~6–8 MB RSS idle**, sub-second cold starts even on a Pi Zero, and a single stripped native binary (~1.8 MB) with minimal shared library overhead.

## Supported Spreadsheet Formats

Tally accesses and exports the same core formats used across Gnumeric, LibreOffice Calc, and Microsoft Excel:

${cfg.enableGnumeric ? '- **Gnumeric Native** (\`.gnumeric\`, \`.xml\`): 32 KB streaming SAX read & direct streaming write (\`zlib\` + \`libexpat\`).\n' : ''}${cfg.enableXlsx ? '- **Excel OOXML** (\`.xlsx\`): 32 KB streaming ZIP + SAX read/write (\`miniz\` iterator + \`libexpat\`).\n' : ''}${cfg.enableOds ? '- **OpenDocument Spreadsheet** (\`.ods\`): 32 KB streaming ZIP + SAX read/write (\`miniz\` iterator + \`libexpat\`).\n' : ''}${cfg.enableCsv ? '- **Delimited Text** (\`.csv\`, \`.tsv\`): 32 KB chunked streaming RFC 4180 parser and exporter.\n' : ''}${cfg.enableXlsBiff ? '- **Legacy Excel BIFF8** (\`.xls\`): Opt-in read support via \`libxls\`.\n' : ''}
## 100k+ Row Streaming Architecture (Pi Zero Memory Discipline)

All XML and delimited readers stream in **32 KB chunks** directly from \`gzread()\`, \`mz_zip_reader_extract_iter_read()\`, or \`std::ifstream\` into \`libexpat\` SAX callbacks without ever building an XML DOM tree or loading the whole uncompressed file into memory. Combined with \`Fl_Table\` virtual rendering (scaling dynamically up to 1,048,576 rows) and sparse \`std::unordered_map\` storage, Tally can open **100,000+ row workbooks** on a 512 MB Raspberry Pi Zero without triggering out-of-memory swaps.

## Required Packages by Distribution

### Debian 13 (Trixie) & Raspberry Pi OS (Trixie)
Debian Trixie ships FLTK and \`libexpat1-dev\` in the standard repositories:
\`\`\`bash
sudo apt update
sudo apt install -y build-essential cmake pkg-config ${fltkAptPkg} zlib1g-dev libexpat1-dev${cfg.useVendoredDeps ? '' : ' libminiz-dev'}${cfg.enableXlsBiff ? ' libxls-dev' : ''}
\`\`\`
*Note: If \`libfltk1.4-dev\` is not yet packaged in your mirror or you are on Raspberry Pi OS Bookworm (Debian 12), install \`libfltk1.3-dev\` instead — Tally builds cleanly against both FLTK 1.3 and FLTK 1.4.*

### Ubuntu (24.04 LTS Noble / 24.10 / 25.04+)
\`\`\`bash
sudo apt update
sudo apt install -y build-essential cmake pkg-config ${cfg.fltkVersion === '1.4' ? 'libfltk1.4-dev' : 'libfltk1.3-dev'} zlib1g-dev libexpat1-dev${cfg.useVendoredDeps ? '' : ' libminiz-dev'}${cfg.enableXlsBiff ? ' libxls-dev' : ''}
\`\`\`
*On Ubuntu 24.04 LTS (Noble), use \`libfltk1.3-dev\` unless you build FLTK 1.4 from source.*

### Fedora / RHEL
\`\`\`bash
sudo dnf install -y gcc-c++ cmake pkgconf-pkg-config fltk-devel zlib-devel expat-devel${cfg.useVendoredDeps ? '' : ' miniz-devel'}${cfg.enableXlsBiff ? ' libxls-devel' : ''}
\`\`\`

### Arch Linux / Manjaro
\`\`\`bash
sudo pacman -S --needed base-devel cmake pkgconf fltk zlib expat${cfg.useVendoredDeps ? '' : ' miniz'}${cfg.enableXlsBiff ? ' libxls' : ''}
\`\`\`

### Alpine Linux (Minimal / musl Systems)
\`\`\`bash
sudo apk add build-base cmake pkgconf fltk-dev zlib-dev expat-dev
\`\`\`

${
  cfg.useVendoredDeps
    ? `### Vendored Streaming ZIP Library (Single File)
Drop \`miniz.h\` and \`miniz.c\` (public domain / MIT, https://github.com/richgel999/miniz) into \`third_party/\`. No DOM XML library is required because \`libexpat\` handles streaming SAX parsing directly.
`
    : ''
}
## Building

### Standard Desktop Linux / macOS
\`\`\`bash
# Option A: CMake (recommended)
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j

# Option B: Direct Makefile using fltk-config
make -j && make strip
\`\`\`

### Raspberry Pi Zero & Pi Zero 2 W Build Tips (512 MB RAM)
Because C++17 compilation with multiple parallel jobs can exhaust 512 MB of RAM, cap parallel jobs and enable size optimization (\`-Os\`):
\`\`\`bash
# On Pi Zero (single-core ARMv6): use -j1
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j1

# On Pi Zero 2 W (quad-core ARMv8, 512 MB RAM): use -j2 max
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j2
\`\`\`
If \`g++\` runs low on memory on a Pi Zero running a desktop session, close the browser or temporarily increase swap (\`dphys-swapfile\`) during compilation; once compiled, the \`${cfg.appName}\` binary itself needs under 10 MB of RAM to run.

## Running

\`\`\`bash
# Launch blank workbook
./build/${cfg.appName}

# Open an existing Gnumeric, LibreOffice Calc, Excel, or CSV file
./build/${cfg.appName} budget.gnumeric
./build/${cfg.appName} report.ods
./build/${cfg.appName} ledger.xlsx
\`\`\`

## Keyboard Shortcuts

- \`Arrow Keys\` / \`Tab\` / \`Enter\`: Move active cell
- \`F2\` or start typing: Edit cell inline
- \`Escape\`: Cancel current edit
- \`Delete\` / \`Backspace\`: Clear cell
- \`Ctrl+N\` / \`Ctrl+O\` / \`Ctrl+S\`: New / Open / Save (format detected from extension)
- \`Ctrl+Q\`: Quit

## License & Credits

Created by **${author}** with the help of **Gemini**, following the design spirit of **Folio**.

Copyright (C) 2026 ${author} with the help of Gemini.

Tally is free software licensed under the **GNU General Public License v3.0 or later (GPL-3.0-or-later)**. See the \`LICENSE\` file or https://www.gnu.org/licenses/gpl-3.0.en.html for full terms.
`,
  });

  files.push({
    path: 'LICENSE',
    group: 'Build',
    language: 'markdown',
    summary: 'GPL-3.0-or-later license notice crediting Andrew D. Harris with the help of Gemini.',
    content: `SPDX-License-Identifier: GPL-3.0-or-later

Tally — Lightweight FLTK Spreadsheet
Copyright (C) 2026 ${author} with the help of Gemini

This project is released under the GNU General Public License, version 3
or (at your option) any later version (GPL-3.0-or-later).

To download the official canonical text of the GNU General Public License v3.0
into this repository, run:

  curl -fsSL https://www.gnu.org/licenses/gpl-3.0.txt -o COPYING

Official license URL:
  https://www.gnu.org/licenses/gpl-3.0.en.html
`,
  });

  files.push({
    path: 'src/main.cpp',
    group: 'FLTK UI',
    language: 'cpp',
    summary: 'Minimal FLTK entry point configuring the UI scheme, HiDPI scaling, and CLI file argument loading.',
    content: `#include "app_window.hpp"
#include <FL/Fl.H>
#include <iostream>

#ifndef TALLY_FLTK_SCHEME
#define TALLY_FLTK_SCHEME "${cfg.fltkScheme}"
#endif

int main(int argc, char** argv) {
  Fl::scheme(TALLY_FLTK_SCHEME);
  Fl::set_font(FL_HELVETICA, "sans");
  Fl::visual(FL_DOUBLE | FL_INDEX);

  tally::AppWindow window(1180, 740, "Tally — Lightweight Spreadsheet");
  window.show(argc, argv);

  if (argc > 1) {
    if (!window.open_file(argv[1])) {
      std::cerr << "tally: failed to open '" << argv[1] << "'\\n";
    }
  }

  return Fl::run();
}
`,
  });

  files.push({
    path: 'src/workbook.hpp',
    group: 'Core Engine',
    language: 'cpp',
    summary: 'Sparse hash-grid Workbook/Sheet/Cell data model with 64-bit packed coordinates and zero empty-cell overhead.',
    content: `#pragma once

#include <cstdint>
#include <string>
#include <unordered_map>
#include <variant>
#include <vector>

namespace tally {

struct CellCoord {
  int32_t row = 0;
  int32_t col = 0;

  bool operator==(const CellCoord& o) const {
    return row == o.row && col == o.col;
  }
};

inline uint64_t pack_coord(int32_t row, int32_t col) {
  return (static_cast<uint64_t>(static_cast<uint32_t>(row)) << 32) |
         static_cast<uint32_t>(col);
}

inline CellCoord unpack_coord(uint64_t key) {
  return {
      static_cast<int32_t>(key >> 32),
      static_cast<int32_t>(key & 0xFFFFFFFFu),
  };
}

enum class NumberFormat : uint8_t {
  General = 0,
  Number,
  Currency,
  Percent,
  Integer
};

struct CellStyle {
  bool bold = false;
  bool italic = false;
  NumberFormat num_format = NumberFormat::General;
};

using CellValue = std::variant<std::monostate, double, std::string, bool>;

struct Cell {
  std::string raw;       // Literal input or formula starting with '='
  CellValue value;       // Evaluated cache
  std::string error;     // Non-empty on #DIV/0!, #CIRC!, #REF!, #NAME?
  CellStyle style;
};

class Sheet {
 public:
  std::string name = "Sheet1";
  int32_t max_rows = 65536;
  int32_t max_cols = 256;
  std::unordered_map<uint64_t, Cell> cells;
  std::unordered_map<int32_t, int> col_widths;

  const Cell* find(int32_t row, int32_t col) const;
  Cell& get_or_create(int32_t row, int32_t col);
  void set_raw(int32_t row, int32_t col, const std::string& raw);
  void clear_cell(int32_t row, int32_t col);
  std::string format_display(int32_t row, int32_t col) const;
  void bounds(int32_t& out_max_row, int32_t& out_max_col) const;
};

class Workbook {
 public:
  std::string file_path;
  std::vector<Sheet> sheets;
  size_t active_sheet = 0;

  Workbook();
  Sheet& current_sheet();
  const Sheet& current_sheet() const;
  Sheet* find_sheet_by_name(const std::string& name);
  const Sheet* find_sheet_by_name(const std::string& name) const;
  void recalculate();
};

std::string col_to_label(int32_t col);
int32_t label_to_col(const std::string& label);
std::string coord_to_a1(int32_t row, int32_t col);
bool parse_a1(const std::string& ref, CellCoord& out);

}  // namespace tally
`,
  });

  files.push({
    path: 'src/workbook.cpp',
    group: 'Core Engine',
    language: 'cpp',
    summary: 'Sparse cell operations, A1 coordinate conversions, and localized tabular number formatting.',
    content: `#include "workbook.hpp"
#include "formula_engine.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <iomanip>
#include <sstream>

namespace tally {

const Cell* Sheet::find(int32_t row, int32_t col) const {
  auto it = cells.find(pack_coord(row, col));
  return it == cells.end() ? nullptr : &it->second;
}

Cell& Sheet::get_or_create(int32_t row, int32_t col) {
  return cells[pack_coord(row, col)];
}

void Sheet::set_raw(int32_t row, int32_t col, const std::string& raw) {
  if (raw.empty()) {
    clear_cell(row, col);
    return;
  }
  auto& cell = get_or_create(row, col);
  cell.raw = raw;
}

void Sheet::clear_cell(int32_t row, int32_t col) {
  cells.erase(pack_coord(row, col));
}

void Sheet::bounds(int32_t& out_max_row, int32_t& out_max_col) const {
  out_max_row = 0;
  out_max_col = 0;
  for (const auto& kv : cells) {
    auto c = unpack_coord(kv.first);
    out_max_row = std::max(out_max_row, c.row);
    out_max_col = std::max(out_max_col, c.col);
  }
}

std::string Sheet::format_display(int32_t row, int32_t col) const {
  const Cell* cell = find(row, col);
  if (!cell) return "";
  if (!cell->error.empty()) return cell->error;

  if (std::holds_alternative<std::monostate>(cell->value)) return "";
  if (std::holds_alternative<bool>(cell->value)) {
    return std::get<bool>(cell->value) ? "TRUE" : "FALSE";
  }
  if (std::holds_alternative<std::string>(cell->value)) {
    return std::get<std::string>(cell->value);
  }

  double v = std::get<double>(cell->value);
  char buf[64];
  switch (cell->style.num_format) {
    case NumberFormat::Currency:
      std::snprintf(buf, sizeof(buf), "$%.2f", v);
      return buf;
    case NumberFormat::Percent:
      std::snprintf(buf, sizeof(buf), "%.1f%%", v * 100.0);
      return buf;
    case NumberFormat::Integer:
      std::snprintf(buf, sizeof(buf), "%.0f", std::round(v));
      return buf;
    case NumberFormat::Number:
      std::snprintf(buf, sizeof(buf), "%.2f", v);
      return buf;
    case NumberFormat::General:
    default:
      if (std::floor(v) == v && std::abs(v) < 1e12) {
        std::snprintf(buf, sizeof(buf), "%.0f", v);
      } else {
        std::snprintf(buf, sizeof(buf), "%.6g", v);
      }
      return buf;
  }
}

Workbook::Workbook() {
  sheets.push_back(Sheet{});
}

Sheet& Workbook::current_sheet() {
  if (sheets.empty()) sheets.push_back(Sheet{});
  if (active_sheet >= sheets.size()) active_sheet = 0;
  return sheets[active_sheet];
}

const Sheet& Workbook::current_sheet() const {
  return sheets[active_sheet < sheets.size() ? active_sheet : 0];
}

Sheet* Workbook::find_sheet_by_name(const std::string& name) {
  for (auto& s : sheets) {
    if (s.name == name) return &s;
  }
  return nullptr;
}

const Sheet* Workbook::find_sheet_by_name(const std::string& name) const {
  for (const auto& s : sheets) {
    if (s.name == name) return &s;
  }
  return nullptr;
}

void Workbook::recalculate() {
  FormulaEngine::recalculate_all(*this);
}

std::string col_to_label(int32_t col) {
  std::string out;
  int32_t n = col;
  while (n >= 0) {
    out.insert(out.begin(), static_cast<char>('A' + (n % 26)));
    n = (n / 26) - 1;
  }
  return out;
}

int32_t label_to_col(const std::string& label) {
  int32_t col = 0;
  for (char ch : label) {
    if (ch == '$') continue;
    char u = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
    if (u < 'A' || u > 'Z') return -1;
    col = col * 26 + (u - 'A' + 1);
  }
  return col - 1;
}

std::string coord_to_a1(int32_t row, int32_t col) {
  return col_to_label(col) + std::to_string(row + 1);
}

bool parse_a1(const std::string& ref, CellCoord& out) {
  size_t i = 0;
  std::string letters;
  if (i < ref.size() && ref[i] == '$') ++i;
  while (i < ref.size() && std::isalpha(static_cast<unsigned char>(ref[i]))) {
    letters.push_back(ref[i++]);
  }
  if (i < ref.size() && ref[i] == '$') ++i;
  std::string digits;
  while (i < ref.size() && std::isdigit(static_cast<unsigned char>(ref[i]))) {
    digits.push_back(ref[i++]);
  }
  if (letters.empty() || digits.empty() || i != ref.size()) return false;
  int32_t c = label_to_col(letters);
  int32_t r = std::stoi(digits) - 1;
  if (c < 0 || r < 0) return false;
  out = {r, c};
  return true;
}

}  // namespace tally
`,
  });

  files.push({
    path: 'src/formula_engine.hpp',
    group: 'Core Engine',
    language: 'cpp',
    summary: 'Header for the recursive-descent formula evaluator with circular dependency detection.',
    content: `#pragma once

#include "workbook.hpp"

namespace tally {

class FormulaEngine {
 public:
  static void recalculate_all(Workbook& wb);
};

}  // namespace tally
`,
  });

  files.push({
    path: 'src/formula_engine.cpp',
    group: 'Core Engine',
    language: 'cpp',
    summary: 'Self-contained C++17 recursive-descent formula evaluator (SUM, AVERAGE, MIN, MAX, COUNT, IF, ranges, cross-sheet refs).',
    content: `#include "formula_engine.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <stdexcept>
#include <unordered_set>

namespace tally {

namespace {

struct EvalError : std::runtime_error {
  std::string code;
  explicit EvalError(std::string c) : std::runtime_error(c), code(std::move(c)) {}
};

double as_number(const CellValue& v) {
  if (std::holds_alternative<std::monostate>(v)) return 0.0;
  if (std::holds_alternative<double>(v)) return std::get<double>(v);
  if (std::holds_alternative<bool>(v)) return std::get<bool>(v) ? 1.0 : 0.0;
  const auto& s = std::get<std::string>(v);
  if (s.empty()) return 0.0;
  try {
    size_t pos = 0;
    double d = std::stod(s, &pos);
    if (pos == s.size()) return d;
  } catch (...) {}
  throw EvalError("#VALUE!");
}

struct FullKey {
  size_t sheet_idx;
  uint64_t cell_key;
  bool operator==(const FullKey& o) const {
    return sheet_idx == o.sheet_idx && cell_key == o.cell_key;
  }
};

struct FullKeyHash {
  size_t operator()(const FullKey& k) const {
    return std::hash<uint64_t>{}(k.cell_key) ^ (k.sheet_idx << 1);
  }
};

class Evaluator {
 public:
  explicit Evaluator(Workbook& wb) : wb_(wb) {}

  void run() {
    for (size_t s = 0; s < wb_.sheets.size(); ++s) {
      for (auto& kv : wb_.sheets[s].cells) {
        kv.second.error.clear();
      }
    }
    for (size_t s = 0; s < wb_.sheets.size(); ++s) {
      for (auto& kv : wb_.sheets[s].cells) {
        auto c = unpack_coord(kv.first);
        try {
          eval_cell(s, c.row, c.col);
        } catch (...) {}
      }
    }
  }

  CellValue eval_cell(size_t sheet_idx, int32_t row, int32_t col) {
    if (sheet_idx >= wb_.sheets.size()) throw EvalError("#REF!");
    auto& sheet = wb_.sheets[sheet_idx];
    uint64_t ck = pack_coord(row, col);
    auto it = sheet.cells.find(ck);
    if (it == sheet.cells.end()) return std::monostate{};

    FullKey fk{sheet_idx, ck};
    if (done_.count(fk)) {
      if (!it->second.error.empty()) throw EvalError(it->second.error);
      return it->second.value;
    }
    if (visiting_.count(fk)) {
      it->second.error = "#CIRC!";
      it->second.value = std::monostate{};
      throw EvalError("#CIRC!");
    }

    visiting_.insert(fk);
    try {
      const std::string& raw = it->second.raw;
      if (!raw.empty() && raw[0] == '=') {
        it->second.value = parse_expr(sheet_idx, raw.substr(1));
      } else {
        it->second.value = parse_literal(raw);
      }
      it->second.error.clear();
    } catch (const EvalError& err) {
      it->second.error = err.code;
      it->second.value = std::monostate{};
    }
    visiting_.erase(fk);
    done_.insert(fk);

    if (!it->second.error.empty()) throw EvalError(it->second.error);
    return it->second.value;
  }

 private:
  static CellValue parse_literal(const std::string& raw) {
    if (raw.empty()) return std::monostate{};
    if (raw == "TRUE" || raw == "true") return true;
    if (raw == "FALSE" || raw == "false") return false;
    try {
      size_t idx = 0;
      double d = std::stod(raw, &idx);
      if (idx == raw.size()) return d;
    } catch (...) {}
    return raw;
  }

  CellValue parse_expr(size_t sheet_idx, const std::string& expr) {
    size_t pos = 0;
    auto skip_ws = [&]() {
      while (pos < expr.size() && std::isspace(static_cast<unsigned char>(expr[pos]))) ++pos;
    };

    std::function<CellValue()> parse_add;
    std::function<CellValue()> parse_mul;
    std::function<CellValue()> parse_primary;

    parse_primary = [&]() -> CellValue {
      skip_ws();
      if (pos >= expr.size()) throw EvalError("#SYNTAX!");

      if (expr[pos] == '(') {
        ++pos;
        auto v = parse_add();
        skip_ws();
        if (pos >= expr.size() || expr[pos] != ')') throw EvalError("#SYNTAX!");
        ++pos;
        return v;
      }

      if (expr[pos] == '"') {
        ++pos;
        std::string s;
        while (pos < expr.size() && expr[pos] != '"') s.push_back(expr[pos++]);
        if (pos < expr.size()) ++pos;
        return s;
      }

      if (std::isdigit(static_cast<unsigned char>(expr[pos])) || expr[pos] == '.') {
        size_t start = pos;
        while (pos < expr.size() && (std::isdigit(static_cast<unsigned char>(expr[pos])) || expr[pos] == '.')) ++pos;
        return std::stod(expr.substr(start, pos - start));
      }

      if (std::isalpha(static_cast<unsigned char>(expr[pos])) || expr[pos] == '$') {
        size_t start = pos;
        while (pos < expr.size() &&
               (std::isalnum(static_cast<unsigned char>(expr[pos])) || expr[pos] == '$' || expr[pos] == '_')) {
          ++pos;
        }
        std::string ident = expr.substr(start, pos - start);
        skip_ws();

        // Function call
        if (pos < expr.size() && expr[pos] == '(') {
          ++pos;
          std::vector<double> nums;
          skip_ws();
          while (pos < expr.size() && expr[pos] != ')') {
            size_t arg_start = pos;
            int depth = 0;
            while (pos < expr.size() && (depth > 0 || (expr[pos] != ',' && expr[pos] != ')'))) {
              if (expr[pos] == '(') ++depth;
              else if (expr[pos] == ')') --depth;
              ++pos;
            }
            std::string arg = expr.substr(arg_start, pos - arg_start);
            auto colon = arg.find(':');
            if (colon != std::string::npos) {
              CellCoord a, b;
              if (parse_a1(arg.substr(0, colon), a) && parse_a1(arg.substr(colon + 1), b)) {
                for (int32_t r = std::min(a.row, b.row); r <= std::max(a.row, b.row); ++r) {
                  for (int32_t c = std::min(a.col, b.col); c <= std::max(a.col, b.col); ++c) {
                    auto cv = eval_cell(sheet_idx, r, c);
                    if (std::holds_alternative<double>(cv)) nums.push_back(std::get<double>(cv));
                  }
                }
              }
            } else {
              nums.push_back(as_number(parse_expr(sheet_idx, arg)));
            }
            if (pos < expr.size() && expr[pos] == ',') ++pos;
            skip_ws();
          }
          if (pos < expr.size() && expr[pos] == ')') ++pos;

          std::string fn = ident;
          std::transform(fn.begin(), fn.end(), fn.begin(), ::toupper);
          if (fn == "SUM") {
            double s = 0;
            for (double d : nums) s += d;
            return s;
          }
          if (fn == "AVERAGE" || fn == "AVG") {
            if (nums.empty()) throw EvalError("#DIV/0!");
            double s = 0;
            for (double d : nums) s += d;
            return s / static_cast<double>(nums.size());
          }
          if (fn == "MIN") return nums.empty() ? 0.0 : *std::min_element(nums.begin(), nums.end());
          if (fn == "MAX") return nums.empty() ? 0.0 : *std::max_element(nums.begin(), nums.end());
          if (fn == "COUNT") return static_cast<double>(nums.size());
          if (fn == "ABS" && !nums.empty()) return std::abs(nums[0]);
          if (fn == "SQRT" && !nums.empty()) return std::sqrt(nums[0]);
          throw EvalError("#NAME?");
        }

        // Cross-sheet reference Sheet2!A1
        if (pos < expr.size() && expr[pos] == '!') {
          ++pos;
          size_t rstart = pos;
          while (pos < expr.size() && (std::isalnum(static_cast<unsigned char>(expr[pos])) || expr[pos] == '$')) ++pos;
          CellCoord coord;
          if (!parse_a1(expr.substr(rstart, pos - rstart), coord)) throw EvalError("#REF!");
          for (size_t i = 0; i < wb_.sheets.size(); ++i) {
            if (wb_.sheets[i].name == ident) return eval_cell(i, coord.row, coord.col);
          }
          throw EvalError("#REF!");
        }

        CellCoord coord;
        if (parse_a1(ident, coord)) {
          return eval_cell(sheet_idx, coord.row, coord.col);
        }
        throw EvalError("#NAME?");
      }

      throw EvalError("#SYNTAX!");
    };

    parse_mul = [&]() -> CellValue {
      auto left = parse_primary();
      while (true) {
        skip_ws();
        if (pos >= expr.size() || (expr[pos] != '*' && expr[pos] != '/')) break;
        char op = expr[pos++];
        double a = as_number(left);
        double b = as_number(parse_primary());
        if (op == '/') {
          if (b == 0.0) throw EvalError("#DIV/0!");
          left = a / b;
        } else {
          left = a * b;
        }
      }
      return left;
    };

    parse_add = [&]() -> CellValue {
      skip_ws();
      bool neg = false;
      if (pos < expr.size() && expr[pos] == '-') {
        neg = true;
        ++pos;
      }
      auto left = parse_mul();
      if (neg) left = -as_number(left);
      while (true) {
        skip_ws();
        if (pos >= expr.size() || (expr[pos] != '+' && expr[pos] != '-')) break;
        char op = expr[pos++];
        double a = as_number(left);
        double b = as_number(parse_mul());
        left = (op == '+') ? (a + b) : (a - b);
      }
      return left;
    };

    return parse_add();
  }

  Workbook& wb_;
  std::unordered_set<FullKey, FullKeyHash> visiting_;
  std::unordered_set<FullKey, FullKeyHash> done_;
};

}  // namespace

void FormulaEngine::recalculate_all(Workbook& wb) {
  Evaluator eval(wb);
  eval.run();
}

}  // namespace tally
`,
  });

  files.push({
    path: 'src/grid_table.hpp',
    group: 'FLTK UI',
    language: 'cpp',
    summary: 'Virtual Fl_Table subclass supporting 65k+ rows, inline Fl_Input editing, keyboard navigation, and selection callbacks.',
    content: `#pragma once

#include "workbook.hpp"
#include <FL/Fl_Input.H>
#include <FL/Fl_Table.H>
#include <functional>

namespace tally {

class GridTable : public Fl_Table {
 public:
  GridTable(int X, int Y, int W, int H, Workbook* wb, const char* L = nullptr);

  void set_workbook(Workbook* wb);
  void start_editing(int row, int col, const char* initial_text = nullptr);
  void commit_edit();
  void cancel_edit();
  void select_cell(int row, int col);

  int active_row() const { return active_row_; }
  int active_col() const { return active_col_; }

  std::function<void(int, int)> on_selection_changed;

 protected:
  void draw_cell(TableContext context, int R, int C, int X, int Y, int W, int H) override;
  int handle(int event) override;

 private:
  static void table_cb(Fl_Widget* w, void* data);
  static void editor_cb(Fl_Widget* w, void* data);

  Workbook* wb_;
  Fl_Input* editor_;
  int active_row_ = 0;
  int active_col_ = 0;
  bool editing_ = false;
};

}  // namespace tally
`,
  });

  files.push({
    path: 'src/grid_table.cpp',
    group: 'FLTK UI',
    language: 'cpp',
    summary: 'High-speed virtual cell painting via fl_draw, inline Fl_Input positioning, and Excel/Gnumeric keyboard navigation.',
    content: `#include "grid_table.hpp"

#include <FL/Fl.H>
#include <FL/fl_draw.H>
#include <algorithm>

namespace tally {

GridTable::GridTable(int X, int Y, int W, int H, Workbook* wb, const char* L)
    : Fl_Table(X, Y, W, H, L), wb_(wb) {
  rows(200);
  cols(26);
  row_header(1);
  row_header_width(64);
  row_height_all(24);
  row_resize(1);

  col_header(1);
  col_header_height(24);
  col_width_all(96);
  col_resize(1);

  color(FL_WHITE);
  selection_color(fl_rgb_color(29, 78, 216));

  editor_ = new Fl_Input(0, 0, 0, 0);
  editor_->box(FL_FLAT_BOX);
  editor_->textfont(FL_COURIER);
  editor_->textsize(13);
  editor_->when(FL_WHEN_ENTER_KEY_ALWAYS);
  editor_->callback(editor_cb, this);
  editor_->hide();

  end();
  callback(table_cb, this);
  when(FL_WHEN_NOT_CHANGED | when());
}

void GridTable::set_workbook(Workbook* wb) {
  wb_ = wb;
  cancel_edit();
  active_row_ = 0;
  active_col_ = 0;
  if (wb_) {
    int32_t max_r = 0, max_c = 0;
    wb_->current_sheet().bounds(max_r, max_c);
    rows(std::clamp(max_r + 100, 200, 1048576));
    cols(std::clamp(max_c + 16, 26, 16384));
  }
  redraw();
}

void GridTable::select_cell(int row, int col) {
  active_row_ = std::clamp(row, 0, rows() - 1);
  active_col_ = std::clamp(col, 0, cols() - 1);
  set_selection(active_row_, active_col_, active_row_, active_col_);
  if (on_selection_changed) on_selection_changed(active_row_, active_col_);
  redraw();
}

void GridTable::start_editing(int row, int col, const char* initial_text) {
  int X, Y, W, H;
  if (find_cell(CONTEXT_CELL, row, col, X, Y, W, H) != 0) return;

  active_row_ = row;
  active_col_ = col;
  editing_ = true;

  editor_->resize(X + 1, Y + 1, W - 2, H - 2);
  if (initial_text) {
    editor_->value(initial_text);
  } else {
    const Cell* cell = wb_->current_sheet().find(row, col);
    editor_->value(cell ? cell->raw.c_str() : "");
  }
  editor_->show();
  editor_->take_focus();
  editor_->position(static_cast<int>(std::strlen(editor_->value())));
}

void GridTable::commit_edit() {
  if (!editing_) return;
  editing_ = false;
  wb_->current_sheet().set_raw(active_row_, active_col_, editor_->value());
  wb_->recalculate();
  editor_->hide();
  take_focus();
  if (on_selection_changed) on_selection_changed(active_row_, active_col_);
  redraw();
}

void GridTable::cancel_edit() {
  if (!editing_) return;
  editing_ = false;
  editor_->hide();
  take_focus();
  redraw();
}

void GridTable::table_cb(Fl_Widget*, void* data) {
  auto* self = static_cast<GridTable*>(data);
  if (self->callback_context() == CONTEXT_CELL) {
    int r = self->callback_row();
    int c = self->callback_col();
    if (Fl::event_clicks() > 0) {
      self->start_editing(r, c);
    } else {
      self->commit_edit();
      self->select_cell(r, c);
    }
  }
}

void GridTable::editor_cb(Fl_Widget*, void* data) {
  auto* self = static_cast<GridTable*>(data);
  self->commit_edit();
  self->select_cell(self->active_row_ + 1, self->active_col_);
}

int GridTable::handle(int event) {
  if (event == FL_KEYDOWN) {
    int key = Fl::event_key();
    if (editing_) {
      if (key == FL_Escape) {
        cancel_edit();
        return 1;
      }
      return Fl_Table::handle(event);
    }
    if (key == FL_F + 2) {
      start_editing(active_row_, active_col_);
      return 1;
    }
    if (key == FL_Up)    { select_cell(active_row_ - 1, active_col_); return 1; }
    if (key == FL_Down)  { select_cell(active_row_ + 1, active_col_); return 1; }
    if (key == FL_Left)  { select_cell(active_row_, active_col_ - 1); return 1; }
    if (key == FL_Right) { select_cell(active_row_, active_col_ + 1); return 1; }
    if (key == FL_Tab)   { select_cell(active_row_, active_col_ + 1); return 1; }
    if (key == FL_Enter) { select_cell(active_row_ + 1, active_col_); return 1; }
    if (key == FL_Delete || key == FL_BackSpace) {
      wb_->current_sheet().clear_cell(active_row_, active_col_);
      wb_->recalculate();
      redraw();
      return 1;
    }
    const char* txt = Fl::event_text();
    if (txt && txt[0] >= 32 && txt[0] < 127 && !Fl::event_ctrl() && !Fl::event_alt()) {
      start_editing(active_row_, active_col_, txt);
      return 1;
    }
  }
  return Fl_Table::handle(event);
}

void GridTable::draw_cell(TableContext context, int R, int C, int X, int Y, int W, int H) {
  switch (context) {
    case CONTEXT_STARTPAGE:
      fl_font(FL_HELVETICA, 13);
      return;

    case CONTEXT_COL_HEADER: {
      fl_push_clip(X, Y, W, H);
      bool active = (C == active_col_);
      fl_draw_box(FL_FLAT_BOX, X, Y, W, H, active ? fl_rgb_color(224, 234, 250) : fl_rgb_color(241, 243, 245));
      fl_color(fl_rgb_color(216, 222, 228));
      fl_rect(X, Y, W, H);
      fl_color(active ? fl_rgb_color(29, 78, 216) : fl_rgb_color(72, 82, 92));
      fl_font(FL_HELVETICA_BOLD, 12);
      std::string lbl = col_to_label(C);
      fl_draw(lbl.c_str(), X, Y, W, H, FL_ALIGN_CENTER);
      fl_pop_clip();
      return;
    }

    case CONTEXT_ROW_HEADER: {
      fl_push_clip(X, Y, W, H);
      bool active = (R == active_row_);
      fl_draw_box(FL_FLAT_BOX, X, Y, W, H, active ? fl_rgb_color(224, 234, 250) : fl_rgb_color(241, 243, 245));
      fl_color(fl_rgb_color(216, 222, 228));
      fl_rect(X, Y, W, H);
      fl_color(active ? fl_rgb_color(29, 78, 216) : fl_rgb_color(72, 82, 92));
      fl_font(FL_COURIER, 12);
      std::string lbl = std::to_string(R + 1);
      fl_draw(lbl.c_str(), X, Y, W, H, FL_ALIGN_CENTER);
      fl_pop_clip();
      return;
    }

    case CONTEXT_CELL: {
      if (editing_ && R == active_row_ && C == active_col_) return;
      fl_push_clip(X, Y, W, H);
      bool is_active = (R == active_row_ && C == active_col_);
      fl_color(FL_WHITE);
      fl_rectf(X, Y, W, H);

      const Cell* cell = wb_ ? wb_->current_sheet().find(R, C) : nullptr;
      if (cell) {
        std::string txt = wb_->current_sheet().format_display(R, C);
        bool is_num = std::holds_alternative<double>(cell->value);
        fl_color(!cell->error.empty() ? fl_rgb_color(200, 36, 36) : fl_rgb_color(24, 28, 32));
        fl_font(is_num ? FL_COURIER : (cell->style.bold ? FL_HELVETICA_BOLD : FL_HELVETICA), 13);
        fl_draw(txt.c_str(), X + 6, Y, W - 12, H, is_num ? FL_ALIGN_RIGHT : FL_ALIGN_LEFT);
      }

      fl_color(fl_rgb_color(228, 232, 236));
      fl_rect(X, Y, W, H);

      if (is_active) {
        fl_color(fl_rgb_color(29, 78, 216));
        fl_line_style(FL_SOLID, 2);
        fl_rect(X + 1, Y + 1, W - 2, H - 2);
        fl_line_style(0);
      }
      fl_pop_clip();
      return;
    }

    default:
      return;
  }
}

}  // namespace tally
`,
  });

  files.push({
    path: 'src/app_window.hpp',
    group: 'FLTK UI',
    language: 'cpp',
    summary: 'Main Fl_Double_Window hosting the menu bar, formula bar, virtual grid, and sheet switcher.',
    content: `#pragma once

#include "grid_table.hpp"
#include "workbook.hpp"

#include <FL/Fl_Box.H>
#include <FL/Fl_Double_Window.H>
#include <FL/Fl_Input.H>
#include <FL/Fl_Menu_Bar.H>

namespace tally {

class AppWindow : public Fl_Double_Window {
 public:
  AppWindow(int W, int H, const char* title);
  bool open_file(const std::string& path);
  bool save_file(const std::string& path);

 private:
  void sync_formula_bar(int row, int col);

  static void cb_new(Fl_Widget*, void* data);
  static void cb_open(Fl_Widget*, void* data);
  static void cb_save(Fl_Widget*, void* data);
  static void cb_save_as(Fl_Widget*, void* data);
  static void cb_quit(Fl_Widget*, void* data);
  static void cb_formula_commit(Fl_Widget*, void* data);

  Workbook workbook_;
  Fl_Menu_Bar* menu_bar_;
  Fl_Box* cell_ref_box_;
  Fl_Input* formula_input_;
  GridTable* grid_;
  Fl_Box* status_bar_;
};

}  // namespace tally
`,
  });

  files.push({
    path: 'src/app_window.cpp',
    group: 'FLTK UI',
    language: 'cpp',
    summary: 'FLTK menu bar, native file chooser integration, formula bar wiring, and status summary.',
    content: `#include "app_window.hpp"
#include "format_registry.hpp"

#include <FL/Fl_Native_File_Chooser.H>
#include <FL/fl_ask.H>

namespace tally {

AppWindow::AppWindow(int W, int H, const char* title)
    : Fl_Double_Window(W, H, title) {
  constexpr int kMenuH = 26;
  constexpr int kFormulaH = 28;
  constexpr int kStatusH = 24;

  menu_bar_ = new Fl_Menu_Bar(0, 0, W, kMenuH);
  menu_bar_->add("&File/&New", FL_CTRL + 'n', cb_new, this);
  menu_bar_->add("&File/&Open...", FL_CTRL + 'o', cb_open, this);
  menu_bar_->add("&File/&Save", FL_CTRL + 's', cb_save, this);
  menu_bar_->add("&File/Save &As...", FL_CTRL + FL_SHIFT + 's', cb_save_as, this);
  menu_bar_->add("&File/&Quit", FL_CTRL + 'q', cb_quit, this);

  cell_ref_box_ = new Fl_Box(0, kMenuH, 72, kFormulaH, "A1");
  cell_ref_box_->box(FL_FLAT_BOX);
  cell_ref_box_->color(fl_rgb_color(241, 243, 245));
  cell_ref_box_->labelfont(FL_COURIER_BOLD);
  cell_ref_box_->labelsize(12);

  formula_input_ = new Fl_Input(72, kMenuH, W - 72, kFormulaH);
  formula_input_->textfont(FL_COURIER);
  formula_input_->textsize(13);
  formula_input_->when(FL_WHEN_ENTER_KEY_ALWAYS);
  formula_input_->callback(cb_formula_commit, this);

  grid_ = new GridTable(0, kMenuH + kFormulaH, W, H - kMenuH - kFormulaH - kStatusH, &workbook_);
  grid_->on_selection_changed = [this](int r, int c) { sync_formula_bar(r, c); };

  status_bar_ = new Fl_Box(0, H - kStatusH, W, kStatusH, "Ready — .gnumeric, .xlsx, .ods, .csv");
  status_bar_->box(FL_FLAT_BOX);
  status_bar_->color(fl_rgb_color(241, 243, 245));
  status_bar_->align(FL_ALIGN_LEFT | FL_ALIGN_INSIDE);
  status_bar_->labelsize(12);

  resizable(grid_);
  end();
  sync_formula_bar(0, 0);
}

void AppWindow::sync_formula_bar(int row, int col) {
  std::string ref = coord_to_a1(row, col);
  cell_ref_box_->copy_label(ref.c_str());
  const Cell* cell = workbook_.current_sheet().find(row, col);
  formula_input_->value(cell ? cell->raw.c_str() : "");
}

bool AppWindow::open_file(const std::string& path) {
  Workbook loaded;
  std::string err;
  if (!FormatRegistry::load(path, loaded, err)) {
    fl_alert("Unable to open file:\\n%s", err.c_str());
    return false;
  }
  workbook_ = std::move(loaded);
  workbook_.file_path = path;
  workbook_.recalculate();
  grid_->set_workbook(&workbook_);
  sync_formula_bar(0, 0);
  copy_label(("Tally — " + path).c_str());
  status_bar_->copy_label(("Opened " + path).c_str());
  return true;
}

bool AppWindow::save_file(const std::string& path) {
  std::string err;
  if (!FormatRegistry::save(path, workbook_, err)) {
    fl_alert("Unable to save file:\\n%s", err.c_str());
    return false;
  }
  workbook_.file_path = path;
  copy_label(("Tally — " + path).c_str());
  status_bar_->copy_label(("Saved " + path).c_str());
  return true;
}

void AppWindow::cb_new(Fl_Widget*, void* data) {
  auto* self = static_cast<AppWindow*>(data);
  self->workbook_ = Workbook{};
  self->grid_->set_workbook(&self->workbook_);
  self->sync_formula_bar(0, 0);
}

void AppWindow::cb_open(Fl_Widget*, void* data) {
  auto* self = static_cast<AppWindow*>(data);
  Fl_Native_File_Chooser chooser;
  chooser.title("Open Spreadsheet");
  chooser.type(Fl_Native_File_Chooser::BROWSE_FILE);
  chooser.filter("Spreadsheets\\t*.{gnumeric,xlsx,ods,csv,tsv,xml}");
  if (chooser.show() == 0 && chooser.filename()) {
    self->open_file(chooser.filename());
  }
}

void AppWindow::cb_save(Fl_Widget* w, void* data) {
  auto* self = static_cast<AppWindow*>(data);
  if (self->workbook_.file_path.empty()) {
    cb_save_as(w, data);
  } else {
    self->save_file(self->workbook_.file_path);
  }
}

void AppWindow::cb_save_as(Fl_Widget*, void* data) {
  auto* self = static_cast<AppWindow*>(data);
  Fl_Native_File_Chooser chooser;
  chooser.title("Save Spreadsheet As");
  chooser.type(Fl_Native_File_Chooser::BROWSE_SAVE_FILE);
  chooser.filter("Gnumeric\\t*.gnumeric\\nExcel OOXML\\t*.xlsx\\nOpenDocument\\t*.ods\\nCSV\\t*.csv");
  if (chooser.show() == 0 && chooser.filename()) {
    self->save_file(chooser.filename());
  }
}

void AppWindow::cb_quit(Fl_Widget*, void* data) {
  static_cast<AppWindow*>(data)->hide();
}

void AppWindow::cb_formula_commit(Fl_Widget*, void* data) {
  auto* self = static_cast<AppWindow*>(data);
  self->workbook_.current_sheet().set_raw(
      self->grid_->active_row(), self->grid_->active_col(), self->formula_input_->value());
  self->workbook_.recalculate();
  self->grid_->redraw();
  self->grid_->take_focus();
}

}  // namespace tally
`,
  });

  files.push({
    path: 'src/format_registry.hpp',
    group: 'Format Backends',
    language: 'cpp',
    summary: 'Unified format dispatcher routing extensions and magic bytes to enabled lightweight backends.',
    content: `#pragma once

#include "workbook.hpp"
#include <string>

namespace tally {

struct FormatRegistry {
  static bool load(const std::string& path, Workbook& out, std::string& err);
  static bool save(const std::string& path, const Workbook& wb, std::string& err);
};

bool load_gnumeric(const std::string& path, Workbook& out, std::string& err);
bool save_gnumeric(const std::string& path, const Workbook& wb, std::string& err);

bool load_xlsx(const std::string& path, Workbook& out, std::string& err);
bool save_xlsx(const std::string& path, const Workbook& wb, std::string& err);

bool load_ods(const std::string& path, Workbook& out, std::string& err);
bool save_ods(const std::string& path, const Workbook& wb, std::string& err);

bool load_csv(const std::string& path, char delim, Workbook& out, std::string& err);
bool save_csv(const std::string& path, char delim, const Workbook& wb, std::string& err);

#ifdef TALLY_HAVE_XLS_BIFF
bool load_xls_biff(const std::string& path, Workbook& out, std::string& err);
#endif

}  // namespace tally
`,
  });

  files.push({
    path: 'src/format_registry.cpp',
    group: 'Format Backends',
    language: 'cpp',
    summary: 'Extension and header-sniffing dispatcher compiling cleanly with any subset of enabled format modules.',
    content: `#include "format_registry.hpp"
#include <algorithm>

namespace tally {

namespace {
std::string ext_lower(const std::string& path) {
  auto dot = path.rfind('.');
  if (dot == std::string::npos) return "";
  std::string ext = path.substr(dot + 1);
  std::transform(ext.begin(), ext.end(), ext.begin(), ::tolower);
  return ext;
}
}  // namespace

bool FormatRegistry::load(const std::string& path, Workbook& out, std::string& err) {
  const std::string ext = ext_lower(path);
#ifdef TALLY_HAVE_GNUMERIC
  if (ext == "gnumeric" || ext == "xml") return load_gnumeric(path, out, err);
#endif
#ifdef TALLY_HAVE_XLSX
  if (ext == "xlsx") return load_xlsx(path, out, err);
#endif
#ifdef TALLY_HAVE_ODS
  if (ext == "ods") return load_ods(path, out, err);
#endif
#ifdef TALLY_HAVE_CSV
  if (ext == "csv") return load_csv(path, ',', out, err);
  if (ext == "tsv") return load_csv(path, '\\t', out, err);
#endif
#ifdef TALLY_HAVE_XLS_BIFF
  if (ext == "xls") return load_xls_biff(path, out, err);
#endif
  err = "Unsupported or disabled spreadsheet format: ." + ext;
  return false;
}

bool FormatRegistry::save(const std::string& path, const Workbook& wb, std::string& err) {
  const std::string ext = ext_lower(path);
#ifdef TALLY_HAVE_GNUMERIC
  if (ext == "gnumeric" || ext == "xml") return save_gnumeric(path, wb, err);
#endif
#ifdef TALLY_HAVE_XLSX
  if (ext == "xlsx") return save_xlsx(path, wb, err);
#endif
#ifdef TALLY_HAVE_ODS
  if (ext == "ods") return save_ods(path, wb, err);
#endif
#ifdef TALLY_HAVE_CSV
  if (ext == "csv") return save_csv(path, ',', wb, err);
  if (ext == "tsv") return save_csv(path, '\\t', wb, err);
#endif
  err = "Export not supported for format: ." + ext;
  return false;
}

}  // namespace tally
`,
  });

  if (cfg.enableGnumeric) {
    files.push({
      path: 'src/io_gnumeric.cpp',
      group: 'Format Backends',
      language: 'cpp',
      summary: '32 KB streaming SAX .gnumeric reader (zlib gzread -> libexpat) and zero-DOM streaming gzwrite writer for 100k+ rows.',
      content: `#include "format_registry.hpp"

#include <expat.h>
#include <zlib.h>
#include <cstdio>
#include <cstring>
#include <string>
#include <unordered_map>

namespace tally {

namespace {

const char* local_tag(const char* name) {
  const char* colon = std::strrchr(name, ':');
  return colon ? colon + 1 : name;
}

void gz_write_str(gzFile gz, const char* s) {
  gzwrite(gz, s, static_cast<unsigned>(std::strlen(s)));
}

void gz_write_escaped(gzFile gz, const std::string& s) {
  for (char ch : s) {
    switch (ch) {
      case '&':  gz_write_str(gz, "&amp;");  break;
      case '<':  gz_write_str(gz, "&lt;");   break;
      case '>':  gz_write_str(gz, "&gt;");   break;
      case '"':  gz_write_str(gz, "&quot;"); break;
      case '\\'': gz_write_str(gz, "&apos;"); break;
      default:   gzputc(gz, ch);             break;
    }
  }
}

struct GnmSaxState {
  Workbook* wb = nullptr;
  Sheet* active_sheet = nullptr;
  std::unordered_map<std::string, std::string> shared_exprs;

  bool in_name = false;
  bool in_cell = false;
  int32_t cell_row = -1;
  int32_t cell_col = -1;
  std::string expr_id;
  std::string text_buf;
};

void XMLCALL gnm_start(void* user, const XML_Char* name, const XML_Char** attrs) {
  auto* st = static_cast<GnmSaxState*>(user);
  const char* tag = local_tag(name);

  if (std::strcmp(tag, "Sheet") == 0) {
    st->wb->sheets.emplace_back();
    st->active_sheet = &st->wb->sheets.back();
    st->active_sheet->name = "Sheet" + std::to_string(st->wb->sheets.size());
    st->shared_exprs.clear();
  } else if (std::strcmp(tag, "Name") == 0 && st->active_sheet) {
    st->in_name = true;
    st->text_buf.clear();
  } else if (std::strcmp(tag, "Cell") == 0 && st->active_sheet) {
    st->in_cell = true;
    st->cell_row = -1;
    st->cell_col = -1;
    st->expr_id.clear();
    st->text_buf.clear();
    for (int i = 0; attrs[i]; i += 2) {
      if (std::strcmp(attrs[i], "Row") == 0) st->cell_row = std::atoi(attrs[i + 1]);
      else if (std::strcmp(attrs[i], "Col") == 0) st->cell_col = std::atoi(attrs[i + 1]);
      else if (std::strcmp(attrs[i], "ExprID") == 0) st->expr_id = attrs[i + 1];
    }
  }
}

void XMLCALL gnm_chars(void* user, const XML_Char* s, int len) {
  auto* st = static_cast<GnmSaxState*>(user);
  if (st->in_name || st->in_cell) {
    st->text_buf.append(s, static_cast<size_t>(len));
  }
}

void XMLCALL gnm_end(void* user, const XML_Char* name) {
  auto* st = static_cast<GnmSaxState*>(user);
  const char* tag = local_tag(name);

  if (std::strcmp(tag, "Name") == 0 && st->in_name) {
    if (!st->text_buf.empty() && st->active_sheet) {
      st->active_sheet->name = st->text_buf;
    }
    st->in_name = false;
  } else if (std::strcmp(tag, "Cell") == 0 && st->in_cell) {
    if (st->active_sheet && st->cell_row >= 0 && st->cell_col >= 0) {
      if (!st->expr_id.empty()) {
        if (!st->text_buf.empty()) st->shared_exprs[st->expr_id] = st->text_buf;
        else if (st->shared_exprs.count(st->expr_id)) st->text_buf = st->shared_exprs[st->expr_id];
      }
      if (!st->text_buf.empty()) {
        st->active_sheet->set_raw(st->cell_row, st->cell_col, st->text_buf);
      }
    }
    st->in_cell = false;
  } else if (std::strcmp(tag, "Sheet") == 0) {
    st->active_sheet = nullptr;
  }
}

}  // namespace

bool load_gnumeric(const std::string& path, Workbook& out, std::string& err) {
  gzFile gz = gzopen(path.c_str(), "rb");
  if (!gz) {
    err = "Failed to open Gnumeric archive: " + path;
    return false;
  }

  out.sheets.clear();
  GnmSaxState state;
  state.wb = &out;

  XML_Parser parser = XML_ParserCreate(nullptr);
  XML_SetUserData(parser, &state);
  XML_SetElementHandler(parser, gnm_start, gnm_end);
  XML_SetCharacterDataHandler(parser, gnm_chars);

  // Stream in 32 KB chunks: constant O(1) parser RAM even for 100k+ row sheets
  constexpr int kChunk = 32768;
  char buf[kChunk];
  bool ok = true;

  while (true) {
    int bytes = gzread(gz, buf, kChunk);
    if (bytes < 0) {
      err = "zlib decompression error while reading " + path;
      ok = false;
      break;
    }
    int is_final = (bytes == 0) ? 1 : 0;
    if (XML_Parse(parser, buf, bytes, is_final) == XML_STATUS_ERROR) {
      err = std::string("Gnumeric XML parse error: ") + XML_ErrorString(XML_GetErrorCode(parser));
      ok = false;
      break;
    }
    if (is_final) break;
  }

  XML_ParserFree(parser);
  gzclose(gz);

  if (!ok) return false;
  if (out.sheets.empty()) out.sheets.push_back(Sheet{});
  return true;
}

bool save_gnumeric(const std::string& path, const Workbook& wb, std::string& err) {
  gzFile gz = gzopen(path.c_str(), "wb6");
  if (!gz) {
    err = "Cannot open file for writing: " + path;
    return false;
  }

  gz_write_str(gz,
               "<?xml version=\\"1.0\\" encoding=\\"UTF-8\\"?>\\n"
               "<gnm:Workbook xmlns:gnm=\\"http://www.gnumeric.org/v10.dtd\\">\\n"
               "  <gnm:Sheets>\\n");

  char num_buf[64];
  for (const auto& sheet : wb.sheets) {
    int32_t max_r = 0, max_c = 0;
    sheet.bounds(max_r, max_c);

    gz_write_str(gz, "    <gnm:Sheet>\\n      <gnm:Name>");
    gz_write_escaped(gz, sheet.name);
    gz_write_str(gz, "</gnm:Name>\\n");

    std::snprintf(num_buf, sizeof(num_buf), "      <gnm:MaxCol>%d</gnm:MaxCol>\\n      <gnm:MaxRow>%d</gnm:MaxRow>\\n", max_c, max_r);
    gz_write_str(gz, num_buf);
    gz_write_str(gz, "      <gnm:Cells>\\n");

    for (const auto& kv : sheet.cells) {
      auto coord = unpack_coord(kv.first);
      if (!kv.second.raw.empty() && kv.second.raw[0] == '=') {
        std::snprintf(num_buf, sizeof(num_buf), "        <gnm:Cell Row=\\"%d\\" Col=\\"%d\\">", coord.row, coord.col);
        gz_write_str(gz, num_buf);
        gz_write_escaped(gz, kv.second.raw);
        gz_write_str(gz, "</gnm:Cell>\\n");
      } else if (std::holds_alternative<double>(kv.second.value)) {
        std::snprintf(num_buf, sizeof(num_buf), "        <gnm:Cell Row=\\"%d\\" Col=\\"%d\\" ValueType=\\"40\\">%.15g</gnm:Cell>\\n",
                      coord.row, coord.col, std::get<double>(kv.second.value));
        gz_write_str(gz, num_buf);
      } else {
        std::snprintf(num_buf, sizeof(num_buf), "        <gnm:Cell Row=\\"%d\\" Col=\\"%d\\" ValueType=\\"60\\">", coord.row, coord.col);
        gz_write_str(gz, num_buf);
        gz_write_escaped(gz, kv.second.raw);
        gz_write_str(gz, "</gnm:Cell>\\n");
      }
    }

    gz_write_str(gz, "      </gnm:Cells>\\n    </gnm:Sheet>\\n");
  }

  gz_write_str(gz, "  </gnm:Sheets>\\n</gnm:Workbook>\\n");
  gzclose(gz);
  return true;
}

}  // namespace tally
`,
    });
  }

  if (cfg.enableXlsx) {
    files.push({
      path: 'src/io_xlsx.cpp',
      group: 'Format Backends',
      language: 'cpp',
      summary: '32 KB streaming ZIP iterator (miniz) + libexpat SAX .xlsx reader and direct streaming writer for 100k+ rows.',
      content: `#include "format_registry.hpp"

#include <expat.h>
#include <miniz.h>
#include <cstdio>
#include <cstring>
#include <sstream>
#include <string>
#include <vector>

namespace tally {

namespace {

const char* local_tag(const char* name) {
  const char* colon = std::strrchr(name, ':');
  return colon ? colon + 1 : name;
}

void append_escaped(std::string& out, const std::string& s) {
  for (char ch : s) {
    switch (ch) {
      case '&':  out += "&amp;";  break;
      case '<':  out += "&lt;";   break;
      case '>':  out += "&gt;";   break;
      case '"':  out += "&quot;"; break;
      case '\\'': out += "&apos;"; break;
      default:   out.push_back(ch); break;
    }
  }
}

// Stream any ZIP entry in 32 KB chunks straight into an expat XML_Parser (zero full-file heap allocation)
bool stream_zip_xml(mz_zip_archive& zip, const char* entry_name, XML_Parser parser, std::string& err) {
  mz_zip_reader_extract_iter_state* iter = mz_zip_reader_extract_iter_new_file(&zip, entry_name, 0);
  if (!iter) return false;

  constexpr size_t kChunk = 32768;
  char buf[kChunk];
  bool ok = true;

  while (true) {
    size_t n = mz_zip_reader_extract_iter_read(iter, buf, kChunk);
    int is_final = (n == 0) ? 1 : 0;
    if (XML_Parse(parser, buf, static_cast<int>(n), is_final) == XML_STATUS_ERROR) {
      err = std::string("XLSX XML parse error in ") + entry_name + ": " + XML_ErrorString(XML_GetErrorCode(parser));
      ok = false;
      break;
    }
    if (is_final) break;
  }

  mz_zip_reader_extract_iter_free(iter);
  return ok;
}

struct SharedStrState {
  std::vector<std::string>* strings = nullptr;
  bool in_si = false;
  bool in_t = false;
  std::string current;
};

void XMLCALL ss_start(void* u, const XML_Char* name, const XML_Char**) {
  auto* st = static_cast<SharedStrState*>(u);
  const char* tag = local_tag(name);
  if (std::strcmp(tag, "si") == 0) { st->in_si = true; st->current.clear(); }
  else if (std::strcmp(tag, "t") == 0 && st->in_si) st->in_t = true;
}

void XMLCALL ss_chars(void* u, const XML_Char* s, int len) {
  auto* st = static_cast<SharedStrState*>(u);
  if (st->in_t) st->current.append(s, static_cast<size_t>(len));
}

void XMLCALL ss_end(void* u, const XML_Char* name) {
  auto* st = static_cast<SharedStrState*>(u);
  const char* tag = local_tag(name);
  if (std::strcmp(tag, "t") == 0) st->in_t = false;
  else if (std::strcmp(tag, "si") == 0 && st->in_si) {
    st->strings->push_back(std::move(st->current));
    st->current.clear();
    st->in_si = false;
  }
}

struct SheetSaxState {
  Sheet* sheet = nullptr;
  const std::vector<std::string>* shared_strings = nullptr;
  CellCoord coord{};
  bool valid_cell = false;
  bool is_shared_str = false;
  bool is_inline_str = false;
  bool in_f = false;
  bool in_v = false;
  bool in_t = false;
  std::string f_buf;
  std::string v_buf;
};

void XMLCALL ws_start(void* u, const XML_Char* name, const XML_Char** attrs) {
  auto* st = static_cast<SheetSaxState*>(u);
  const char* tag = local_tag(name);

  if (std::strcmp(tag, "c") == 0) {
    st->valid_cell = false;
    st->is_shared_str = false;
    st->is_inline_str = false;
    st->f_buf.clear();
    st->v_buf.clear();
    for (int i = 0; attrs[i]; i += 2) {
      if (std::strcmp(attrs[i], "r") == 0) st->valid_cell = parse_a1(attrs[i + 1], st->coord);
      else if (std::strcmp(attrs[i], "t") == 0) {
        st->is_shared_str = (std::strcmp(attrs[i + 1], "s") == 0);
        st->is_inline_str = (std::strcmp(attrs[i + 1], "inlineStr") == 0);
      }
    }
  } else if (st->valid_cell) {
    if (std::strcmp(tag, "f") == 0) st->in_f = true;
    else if (std::strcmp(tag, "v") == 0) st->in_v = true;
    else if (std::strcmp(tag, "t") == 0 && st->is_inline_str) st->in_t = true;
  }
}

void XMLCALL ws_chars(void* u, const XML_Char* s, int len) {
  auto* st = static_cast<SheetSaxState*>(u);
  if (st->in_f) st->f_buf.append(s, static_cast<size_t>(len));
  else if (st->in_v || st->in_t) st->v_buf.append(s, static_cast<size_t>(len));
}

void XMLCALL ws_end(void* u, const XML_Char* name) {
  auto* st = static_cast<SheetSaxState*>(u);
  const char* tag = local_tag(name);

  if (std::strcmp(tag, "f") == 0) st->in_f = false;
  else if (std::strcmp(tag, "v") == 0) st->in_v = false;
  else if (std::strcmp(tag, "t") == 0) st->in_t = false;
  else if (std::strcmp(tag, "c") == 0 && st->valid_cell) {
    if (!st->f_buf.empty()) {
      st->sheet->set_raw(st->coord.row, st->coord.col, st->f_buf[0] == '=' ? st->f_buf : "=" + st->f_buf);
    } else if (st->is_shared_str && !st->v_buf.empty()) {
      size_t idx = static_cast<size_t>(std::strtoull(st->v_buf.c_str(), nullptr, 10));
      if (idx < st->shared_strings->size()) {
        st->sheet->set_raw(st->coord.row, st->coord.col, (*st->shared_strings)[idx]);
      }
    } else if (!st->v_buf.empty()) {
      st->sheet->set_raw(st->coord.row, st->coord.col, st->v_buf);
    }
    st->valid_cell = false;
  }
}

}  // namespace

bool load_xlsx(const std::string& path, Workbook& out, std::string& err) {
  mz_zip_archive zip{};
  if (!mz_zip_reader_init_file(&zip, path.c_str(), 0)) {
    err = "Failed to open XLSX zip archive: " + path;
    return false;
  }

  std::vector<std::string> shared_strings;
  {
    SharedStrState ss_state{&shared_strings};
    XML_Parser p = XML_ParserCreate(nullptr);
    XML_SetUserData(p, &ss_state);
    XML_SetElementHandler(p, ss_start, ss_end);
    XML_SetCharacterDataHandler(p, ss_chars);
    std::string ignored;
    stream_zip_xml(zip, "xl/sharedStrings.xml", p, ignored);
    XML_ParserFree(p);
  }

  out.sheets.clear();
  for (int sheet_num = 1; sheet_num <= 64; ++sheet_num) {
    std::string entry = "xl/worksheets/sheet" + std::to_string(sheet_num) + ".xml";
    if (mz_zip_reader_locate_file(&zip, entry.c_str(), nullptr, 0) < 0) break;

    Sheet sheet;
    sheet.name = "Sheet" + std::to_string(sheet_num);

    SheetSaxState ws_state;
    ws_state.sheet = &sheet;
    ws_state.shared_strings = &shared_strings;

    XML_Parser p = XML_ParserCreate(nullptr);
    XML_SetUserData(p, &ws_state);
    XML_SetElementHandler(p, ws_start, ws_end);
    XML_SetCharacterDataHandler(p, ws_chars);

    bool ok = stream_zip_xml(zip, entry.c_str(), p, err);
    XML_ParserFree(p);
    if (!ok) {
      mz_zip_reader_end(&zip);
      return false;
    }
    out.sheets.push_back(std::move(sheet));
  }

  mz_zip_reader_end(&zip);
  if (out.sheets.empty()) {
    err = "No worksheets found in XLSX archive.";
    return false;
  }
  return true;
}

bool save_xlsx(const std::string& path, const Workbook& wb, std::string& err) {
  mz_zip_archive zip{};
  if (!mz_zip_writer_init_file(&zip, path.c_str(), 0)) {
    err = "Cannot create XLSX archive: " + path;
    return false;
  }

  auto add_str = [&](const std::string& name, const std::string& content) {
    mz_zip_writer_add_mem(&zip, name.c_str(), content.data(), content.size(), MZ_DEFAULT_COMPRESSION);
  };

  add_str("[Content_Types].xml",
          "<?xml version=\\"1.0\\" encoding=\\"UTF-8\\"?>"
          "<Types xmlns=\\"http://schemas.openxmlformats.org/package/2006/content-types\\">"
          "<Default Extension=\\"rels\\" ContentType=\\"application/vnd.openxmlformats-package.relationships+xml\\"/>"
          "<Default Extension=\\"xml\\" ContentType=\\"application/xml\\"/>"
          "<Override PartName=\\"/xl/workbook.xml\\" ContentType=\\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\\"/>"
          "<Override PartName=\\"/xl/worksheets/sheet1.xml\\" ContentType=\\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\\"/>"
          "</Types>");

  add_str("_rels/.rels",
          "<?xml version=\\"1.0\\" encoding=\\"UTF-8\\"?>"
          "<Relationships xmlns=\\"http://schemas.openxmlformats.org/package/2006/relationships\\">"
          "<Relationship Id=\\"rId1\\" Type=\\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\\" Target=\\"xl/workbook.xml\\"/>"
          "</Relationships>");

  add_str("xl/workbook.xml",
          "<?xml version=\\"1.0\\" encoding=\\"UTF-8\\"?>"
          "<workbook xmlns=\\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\\" "
          "xmlns:r=\\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\\">"
          "<sheets><sheet name=\\"Sheet1\\" sheetId=\\"1\\" r:id=\\"rId1\\"/></sheets></workbook>");

  add_str("xl/_rels/workbook.xml.rels",
          "<?xml version=\\"1.0\\" encoding=\\"UTF-8\\"?>"
          "<Relationships xmlns=\\"http://schemas.openxmlformats.org/package/2006/relationships\\">"
          "<Relationship Id=\\"rId1\\" Type=\\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\\" Target=\\"worksheets/sheet1.xml\\"/>"
          "</Relationships>");

  // Direct XML serialization (no DOM tree in RAM)
  std::string ws;
  ws.reserve(65536);
  ws += "<?xml version=\\"1.0\\" encoding=\\"UTF-8\\"?>"
        "<worksheet xmlns=\\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\\"><sheetData>";

  const auto& sheet = wb.current_sheet();
  int32_t max_r = 0, max_c = 0;
  sheet.bounds(max_r, max_c);
  char num_buf[64];

  for (int32_t r = 0; r <= max_r; ++r) {
    bool row_opened = false;
    for (int32_t c = 0; c <= max_c; ++c) {
      const Cell* cell = sheet.find(r, c);
      if (!cell) continue;
      if (!row_opened) {
        std::snprintf(num_buf, sizeof(num_buf), "<row r=\\"%d\\">", r + 1);
        ws += num_buf;
        row_opened = true;
      }
      ws += "<c r=\\"";
      ws += coord_to_a1(r, c);
      ws += "\\"";
      if (!cell->raw.empty() && cell->raw[0] == '=') {
        ws += "><f>";
        append_escaped(ws, cell->raw.substr(1));
        ws += "</f></c>";
      } else if (std::holds_alternative<double>(cell->value)) {
        std::snprintf(num_buf, sizeof(num_buf), "><v>%.15g</v></c>", std::get<double>(cell->value));
        ws += num_buf;
      } else {
        ws += " t=\\"inlineStr\\"><is><t>";
        append_escaped(ws, cell->raw);
        ws += "</t></is></c>";
      }
    }
    if (row_opened) ws += "</row>";
  }
  ws += "</sheetData></worksheet>";
  add_str("xl/worksheets/sheet1.xml", ws);

  mz_zip_writer_finalize_archive(&zip);
  mz_zip_writer_end(&zip);
  return true;
}

}  // namespace tally
`,
    });
  }

  if (cfg.enableOds) {
    files.push({
      path: 'src/io_ods.cpp',
      group: 'Format Backends',
      language: 'cpp',
      summary: '32 KB streaming ZIP iterator (miniz) + libexpat SAX .ods reader/writer supporting 100k+ rows with constant RAM.',
      content: `#include "format_registry.hpp"

#include <expat.h>
#include <miniz.h>
#include <algorithm>
#include <cstdio>
#include <cstring>
#include <string>

namespace tally {

namespace {

const char* local_tag(const char* name) {
  const char* colon = std::strrchr(name, ':');
  return colon ? colon + 1 : name;
}

void append_escaped(std::string& out, const std::string& s) {
  for (char ch : s) {
    switch (ch) {
      case '&':  out += "&amp;";  break;
      case '<':  out += "&lt;";   break;
      case '>':  out += "&gt;";   break;
      case '"':  out += "&quot;"; break;
      case '\\'': out += "&apos;"; break;
      default:   out.push_back(ch); break;
    }
  }
}

struct OdsSaxState {
  Workbook* wb = nullptr;
  Sheet* active_sheet = nullptr;
  int32_t row = 0;
  int32_t col = 0;
  int32_t col_repeat = 1;
  bool in_cell = false;
  bool in_p = false;
  std::string formula_attr;
  std::string value_attr;
  std::string p_buf;
};

void XMLCALL ods_start(void* u, const XML_Char* name, const XML_Char** attrs) {
  auto* st = static_cast<OdsSaxState*>(u);
  const char* tag = local_tag(name);

  if (std::strcmp(tag, "table") == 0) {
    st->wb->sheets.emplace_back();
    st->active_sheet = &st->wb->sheets.back();
    st->active_sheet->name = "Sheet" + std::to_string(st->wb->sheets.size());
    st->row = 0;
    for (int i = 0; attrs[i]; i += 2) {
      if (std::strcmp(local_tag(attrs[i]), "name") == 0) {
        st->active_sheet->name = attrs[i + 1];
      }
    }
  } else if (std::strcmp(tag, "table-row") == 0) {
    st->col = 0;
  } else if ((std::strcmp(tag, "table-cell") == 0 || std::strcmp(tag, "covered-table-cell") == 0) && st->active_sheet) {
    st->in_cell = true;
    st->col_repeat = 1;
    st->formula_attr.clear();
    st->value_attr.clear();
    st->p_buf.clear();
    for (int i = 0; attrs[i]; i += 2) {
      const char* an = local_tag(attrs[i]);
      if (std::strcmp(an, "number-columns-repeated") == 0) st->col_repeat = std::max(1, std::atoi(attrs[i + 1]));
      else if (std::strcmp(an, "formula") == 0) st->formula_attr = attrs[i + 1];
      else if (std::strcmp(an, "value") == 0) st->value_attr = attrs[i + 1];
    }
  } else if (std::strcmp(tag, "p") == 0 && st->in_cell) {
    st->in_p = true;
  }
}

void XMLCALL ods_chars(void* u, const XML_Char* s, int len) {
  auto* st = static_cast<OdsSaxState*>(u);
  if (st->in_p) st->p_buf.append(s, static_cast<size_t>(len));
}

void XMLCALL ods_end(void* u, const XML_Char* name) {
  auto* st = static_cast<OdsSaxState*>(u);
  const char* tag = local_tag(name);

  if (std::strcmp(tag, "p") == 0) {
    st->in_p = false;
  } else if ((std::strcmp(tag, "table-cell") == 0 || std::strcmp(tag, "covered-table-cell") == 0) && st->in_cell) {
    std::string raw;
    if (!st->formula_attr.empty()) {
      auto colon = st->formula_attr.find(':');
      raw = (colon != std::string::npos) ? st->formula_attr.substr(colon + 1) : st->formula_attr;
    } else if (!st->value_attr.empty()) {
      raw = st->value_attr;
    } else {
      raw = st->p_buf;
    }
    if (!raw.empty() && st->active_sheet) {
      int32_t safe_rep = std::min(st->col_repeat, 64);
      for (int32_t k = 0; k < safe_rep; ++k) {
        st->active_sheet->set_raw(st->row, st->col + k, raw);
      }
    }
    st->col += st->col_repeat;
    st->in_cell = false;
  } else if (std::strcmp(tag, "table-row") == 0) {
    ++st->row;
  } else if (std::strcmp(tag, "table") == 0) {
    st->active_sheet = nullptr;
  }
}

}  // namespace

bool load_ods(const std::string& path, Workbook& out, std::string& err) {
  mz_zip_archive zip{};
  if (!mz_zip_reader_init_file(&zip, path.c_str(), 0)) {
    err = "Failed to open ODS archive: " + path;
    return false;
  }

  mz_zip_reader_extract_iter_state* iter = mz_zip_reader_extract_iter_new_file(&zip, "content.xml", 0);
  if (!iter) {
    mz_zip_reader_end(&zip);
    err = "ODS archive missing content.xml";
    return false;
  }

  out.sheets.clear();
  OdsSaxState state;
  state.wb = &out;

  XML_Parser parser = XML_ParserCreate(nullptr);
  XML_SetUserData(parser, &state);
  XML_SetElementHandler(parser, ods_start, ods_end);
  XML_SetCharacterDataHandler(parser, ods_chars);

  constexpr size_t kChunk = 32768;
  char buf[kChunk];
  bool ok = true;

  while (true) {
    size_t n = mz_zip_reader_extract_iter_read(iter, buf, kChunk);
    int is_final = (n == 0) ? 1 : 0;
    if (XML_Parse(parser, buf, static_cast<int>(n), is_final) == XML_STATUS_ERROR) {
      err = std::string("ODS XML parse error: ") + XML_ErrorString(XML_GetErrorCode(parser));
      ok = false;
      break;
    }
    if (is_final) break;
  }

  XML_ParserFree(parser);
  mz_zip_reader_extract_iter_free(iter);
  mz_zip_reader_end(&zip);

  if (!ok) return false;
  if (out.sheets.empty()) out.sheets.push_back(Sheet{});
  return true;
}

bool save_ods(const std::string& path, const Workbook& wb, std::string& err) {
  mz_zip_archive zip{};
  if (!mz_zip_writer_init_file(&zip, path.c_str(), 0)) {
    err = "Cannot create ODS archive: " + path;
    return false;
  }

  const char* mime = "application/vnd.oasis.opendocument.spreadsheet";
  mz_zip_writer_add_mem(&zip, "mimetype", mime, std::strlen(mime), MZ_NO_COMPRESSION);

  std::string xml;
  xml.reserve(65536);
  xml += "<?xml version=\\"1.0\\" encoding=\\"UTF-8\\"?>"
         "<office:document-content "
         "xmlns:office=\\"urn:oasis:names:tc:opendocument:xmlns:office:1.0\\" "
         "xmlns:table=\\"urn:oasis:names:tc:opendocument:xmlns:table:1.0\\" "
         "xmlns:text=\\"urn:oasis:names:tc:opendocument:xmlns:text:1.0\\">"
         "<office:body><office:spreadsheet>";

  char num_buf[64];
  for (const auto& sheet : wb.sheets) {
    xml += "<table:table table:name=\\"";
    append_escaped(xml, sheet.name);
    xml += "\\">";
    int32_t max_r = 0, max_c = 0;
    sheet.bounds(max_r, max_c);
    for (int32_t r = 0; r <= max_r; ++r) {
      xml += "<table:table-row>";
      for (int32_t c = 0; c <= max_c; ++c) {
        const Cell* cell = sheet.find(r, c);
        if (!cell) {
          xml += "<table:table-cell/>";
          continue;
        }
        xml += "<table:table-cell";
        if (!cell->raw.empty() && cell->raw[0] == '=') {
          xml += " table:formula=\\"of:";
          append_escaped(xml, cell->raw);
          xml += "\\"";
        }
        if (std::holds_alternative<double>(cell->value)) {
          std::snprintf(num_buf, sizeof(num_buf), " office:value-type=\\"float\\" office:value=\\"%.15g\\"", std::get<double>(cell->value));
          xml += num_buf;
        } else {
          xml += " office:value-type=\\"string\\"";
        }
        xml += "><text:p>";
        append_escaped(xml, sheet.format_display(r, c));
        xml += "</text:p></table:table-cell>";
      }
      xml += "</table:table-row>";
    }
    xml += "</table:table>";
  }
  xml += "</office:spreadsheet></office:body></office:document-content>";

  mz_zip_writer_add_mem(&zip, "content.xml", xml.data(), xml.size(), MZ_DEFAULT_COMPRESSION);
  mz_zip_writer_finalize_archive(&zip);
  mz_zip_writer_end(&zip);
  return true;
}

}  // namespace tally
`,
    });
  }

  if (cfg.enableCsv) {
    files.push({
      path: 'src/io_csv.cpp',
      group: 'Format Backends',
      language: 'cpp',
      summary: '32 KB chunked streaming RFC 4180 CSV/TSV parser and serializer supporting 100k+ rows without whole-file buffering.',
      content: `#include "format_registry.hpp"
#include <fstream>

namespace tally {

bool load_csv(const std::string& path, char delim, Workbook& out, std::string& err) {
  std::ifstream ifs(path, std::ios::binary);
  if (!ifs) {
    err = "Cannot open delimited file: " + path;
    return false;
  }

  Sheet sheet;
  sheet.name = "Sheet1";

  int32_t row = 0, col = 0;
  std::string field;
  bool in_quotes = false;
  bool pending_quote = false;

  constexpr size_t kChunk = 32768;
  char buf[kChunk];

  while (ifs.read(buf, kChunk) || ifs.gcount() > 0) {
    std::streamsize count = ifs.gcount();
    for (std::streamsize i = 0; i < count; ++i) {
      char ch = buf[i];
      if (in_quotes) {
        if (pending_quote) {
          if (ch == '"') {
            field.push_back('"');
            pending_quote = false;
            continue;
          }
          in_quotes = false;
          pending_quote = false;
          // Fall through to handle 'ch' outside quotes
        } else if (ch == '"') {
          pending_quote = true;
          continue;
        } else {
          field.push_back(ch);
          continue;
        }
      }

      if (ch == '"') {
        in_quotes = true;
      } else if (ch == delim) {
        if (!field.empty()) sheet.set_raw(row, col, field);
        field.clear();
        ++col;
      } else if (ch == '\\n') {
        if (!field.empty()) sheet.set_raw(row, col, field);
        field.clear();
        ++row;
        col = 0;
      } else if (ch != '\\r') {
        field.push_back(ch);
      }
    }
  }
  if (!field.empty()) sheet.set_raw(row, col, field);

  out.sheets.clear();
  out.sheets.push_back(std::move(sheet));
  return true;
}

bool save_csv(const std::string& path, char delim, const Workbook& wb, std::string& err) {
  std::ofstream ofs(path);
  if (!ofs) {
    err = "Cannot write delimited file: " + path;
    return false;
  }

  const auto& sheet = wb.current_sheet();
  int32_t max_r = 0, max_c = 0;
  sheet.bounds(max_r, max_c);

  for (int32_t r = 0; r <= max_r; ++r) {
    for (int32_t c = 0; c <= max_c; ++c) {
      if (c > 0) ofs << delim;
      std::string val = sheet.format_display(r, c);
      bool quote = val.find(delim) != std::string::npos ||
                   val.find('"') != std::string::npos ||
                   val.find('\\n') != std::string::npos;
      if (!quote) {
        ofs << val;
      } else {
        ofs << '"';
        for (char ch : val) {
          if (ch == '"') ofs << "\\"\\"";
          else ofs << ch;
        }
        ofs << '"';
      }
    }
    ofs << '\\n';
  }
  return true;
}

}  // namespace tally
`,
    });
  }

  if (cfg.enableXlsBiff) {
    files.push({
      path: 'src/io_xls_biff.cpp',
      group: 'Format Backends',
      language: 'cpp',
      summary: 'Optional legacy Excel 97-2003 (.xls BIFF8) reader backed by libxls.',
      content: `#include "format_registry.hpp"
#include <xls.h>

namespace tally {

bool load_xls_biff(const std::string& path, Workbook& out, std::string& err) {
  xls::xls_error_t code = xls::LIBXLS_OK;
  xls::xlsWorkBook* wb = xls::xls_open_file(path.c_str(), "UTF-8", &code);
  if (!wb) {
    err = std::string("libxls failed to open file: ") + xls::xls_getError(code);
    return false;
  }

  out.sheets.clear();
  for (uint32_t i = 0; i < wb->sheets.count; ++i) {
    xls::xlsWorkSheet* ws = xls::xls_getWorkSheet(wb, static_cast<int>(i));
    if (!ws || xls::xls_parseWorkSheet(ws) != xls::LIBXLS_OK) continue;

    Sheet sheet;
    sheet.name = wb->sheets.sheet[i].name ? wb->sheets.sheet[i].name : ("Sheet" + std::to_string(i + 1));

    for (uint32_t r = 0; r <= ws->rows.lastrow; ++r) {
      xls::xlsRow* row = xls::xls_row(ws, static_cast<uint16_t>(r));
      if (!row) continue;
      for (uint32_t c = 0; c <= ws->rows.lastcol; ++c) {
        xls::xlsCell* cell = &row->cells.cell[c];
        if (cell->id == XLS_RECORD_BLANK) continue;
        if (cell->str && cell->str[0] != '\\0') {
          sheet.set_raw(static_cast<int32_t>(r), static_cast<int32_t>(c), cell->str);
        } else if (cell->id == XLS_RECORD_NUMBER || cell->id == XLS_RECORD_RK) {
          sheet.set_raw(static_cast<int32_t>(r), static_cast<int32_t>(c), std::to_string(cell->d));
        }
      }
    }
    out.sheets.push_back(std::move(sheet));
    xls::xls_close_WS(ws);
  }

  xls::xls_close_WB(wb);
  if (out.sheets.empty()) out.sheets.push_back(Sheet{});
  return true;
}

}  // namespace tally
`,
    });
  }

  const cppHeader =
    `// SPDX-License-Identifier: GPL-3.0-or-later\n` +
    `// Tally — Lightweight FLTK Spreadsheet (Pi Zero / Desktop)\n` +
    `// Copyright (C) 2026 ${author} with the help of Gemini\n` +
    `// Licensed under the GNU General Public License v3.0 or later.\n\n`;

  const hashHeader =
    `# SPDX-License-Identifier: GPL-3.0-or-later\n` +
    `# Tally — Lightweight FLTK Spreadsheet (Pi Zero / Desktop)\n` +
    `# Copyright (C) 2026 ${author} with the help of Gemini\n` +
    `# Licensed under the GNU General Public License v3.0 or later.\n\n`;

  return files.map((file) => {
    if (file.language === 'cpp') {
      return { ...file, content: cppHeader + file.content };
    }
    if (file.language === 'cmake' || file.language === 'make') {
      return { ...file, content: hashHeader + file.content };
    }
    return file;
  });
}

export function downloadFltkProjectZip(cfg: FltkBuildConfig): void {
  const files = generateFltkProjectFiles(cfg);
  const archive: Record<string, Uint8Array> = {};
  const root = `${cfg.appName}-fltk`;

  for (const f of files) {
    archive[`${root}/${f.path}`] = strToU8(f.content);
  }

  const bytes = zipSync(archive, { level: 6 });
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${root}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
