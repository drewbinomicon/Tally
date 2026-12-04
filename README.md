# Tally — Lightweight FLTK Spreadsheet

**Tally** is an extremely lightweight spreadsheet application modeled after **Folio**, designed as a fast, low-memory replacement for **Gnumeric** and **LibreOffice Calc** that reads and exports the same standard spreadsheet formats while running comfortably on constrained single-board computers such as the **Raspberry Pi Zero** (512 MB RAM, ARMv6) and **Raspberry Pi Zero 2 W** (512 MB RAM, ARMv8).

## Goal

- Replace heavy GTK3 / LibreOffice stacks on low-RAM hardware (512 MB Pi Zero & Zero 2 W) with a native **C++17 + FLTK** desktop binary (~6–8 MB idle RSS, ~1.8 MB stripped executable).
- Stream all XML and delimited files in **32 KB chunks** via `libexpat` SAX + `zlib`/`miniz` iterators (zero XML DOM allocation), enabling **100,000+ row workbooks** on a 512 MB Pi Zero.
- Maintain format interoperability with Gnumeric, LibreOffice Calc, and Microsoft Excel:
  - **Gnumeric** (`.gnumeric`, `.xml`) via `zlib` (`gzread`/`gzwrite`) + `libexpat` SAX
  - **Excel OOXML** (`.xlsx`) via `miniz` streaming ZIP iterator + `libexpat` SAX
  - **OpenDocument Spreadsheet** (`.ods`) via `miniz` streaming ZIP iterator + `libexpat` SAX
  - **CSV / TSV** (`.csv`, `.tsv`) 32 KB chunked streaming RFC 4180 parser & writer
  - **Legacy Excel BIFF8** (`.xls`) optional opt-in via `libxls`

## Required Packages (Native FLTK C++ Build)

### Debian 13 (Trixie) & Raspberry Pi OS (Trixie / Bookworm)
```bash
sudo apt update
sudo apt install -y build-essential cmake pkg-config libfltk1.4-dev zlib1g-dev libexpat1-dev
```
*(If `libfltk1.4-dev` is unavailable on Bookworm or your mirror, install `libfltk1.3-dev` instead.)*

### Ubuntu (24.04 LTS / 24.10 / 25.04+)
```bash
sudo apt update
sudo apt install -y build-essential cmake pkg-config libfltk1.3-dev zlib1g-dev libexpat1-dev
```
*(Use `libfltk1.4-dev` on Ubuntu releases that package FLTK 1.4.)*

### Fedora / RHEL
```bash
sudo dnf install -y gcc-c++ cmake pkgconf-pkg-config fltk-devel zlib-devel expat-devel
```

### Arch Linux / Manjaro
```bash
sudo pacman -S --needed base-devel cmake pkgconf fltk zlib expat
```

### Alpine Linux
```bash
sudo apk add build-base cmake pkgconf fltk-dev zlib-dev expat-dev
```

## Building on Raspberry Pi Zero & Zero 2 W

Download the generated C++17 FLTK source archive from the **Download FLTK Project** button in Tally, place single-file `miniz.h` and `miniz.c` into `third_party/`, and build with bounded parallelism so 512 MB RAM is not exhausted:

```bash
unzip tally-fltk.zip && cd tally-fltk
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j1   # Pi Zero (use -j2 on Pi Zero 2 W)
./build/tally budget.gnumeric
```

## Windows 95–11 Edition (`win32/`)

A dedicated pure C99 Win32 port (inspired by **Crummium-98** and **Folio**) lives in the separate [`win32/`](win32/README.md) directory. It links directly against classic `gdi32`, `user32`, `comdlg32`, and `shell32` targeting PE subsystem `4.00` (Windows 95 through Windows 11, ~1.5–2.8 MB idle RAM), includes a toolbar **Export Format** button for all 6 compatible formats (`.gnumeric`, `.xlsx`, `.ods`, `.csv`, `.tsv`, `.xml`), and ships with a classic NSIS installer (`win32/installer/tally_setup.nsi`).

```bash
cd win32
make            # builds build/tally.exe (PE subsystem 4.00, Win95–Win11)
make installer  # builds build/tally-win32-setup.exe via makensis
```

## License & Credits

Copyright (C) 2026 Andrew D. Harris with the help of Gemini.

Licensed under the **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)**.
Official license text: https://www.gnu.org/licenses/gpl-3.0.en.html
