# SPDX-License-Identifier: GPL-3.0-or-later
# Tally Win32 — Ultra-Lightweight Spreadsheet (Windows 95 - Windows 11)
# Copyright (C) 2026 Andrew D. Harris with the help of Gemini
# Licensed under the GNU General Public License v3.0 or later.

CC       ?= i686-w64-mingw32-gcc
WINDRES  ?= i686-w64-mingw32-windres
MAKENSIS ?= makensis

BUILD_DIR := build
TARGET    := $(BUILD_DIR)/tally.exe
INSTALLER := $(BUILD_DIR)/Tally-Win32-Setup.exe

# Windows 95 (0x0400) ABI target + aggressive size optimization
CFLAGS := -std=c99 -Os -Wall -Wextra -fno-ident -ffunction-sections -fdata-sections \
          -DWINVER=0x0400 -D_WIN32_WINNT=0x0400 -DWIN32_LEAN_AND_MEAN \
          -Isrc -I. -Ithird_party

# PE subsystem 4.00 ensures native execution on Windows 95 through Windows 11
LDFLAGS := -mwindows -s -Wl,--gc-sections -Wl,--subsystem,windows:4.00
LIBS    := -lgdi32 -luser32 -lkernel32 -lcomdlg32 -lshell32

ifeq ($(STATIC_DEPS),1)
  LDFLAGS += -static
endif

SRCS := src/main.c src/workbook.c src/formula.c src/io_formats.c

ifeq ($(MINIMAL_CSV_ONLY),1)
  CFLAGS += -DTALLY_CSV_ONLY=1
else
  CFLAGS += -DTALLY_HAVE_GNUMERIC=1 -DTALLY_HAVE_XLSX=1 -DTALLY_HAVE_ODS=1 -DXML_STATIC -DMINIZ_NO_ZLIB_COMPATIBLE_NAMES
  SRCS   += third_party/miniz.c
  LIBS   += -lexpat -lz
endif

ifeq ($(ENABLE_XLS),1)
  CFLAGS += -DTALLY_HAVE_XLS_BIFF=1
  LIBS   += -lxlsreader
endif

# Optional single-header stb_image.h in third_party/ for PNG/JPG/GIF (~45 KB, zero web engine).
# 24/32-bit BMP images work natively on Windows 95-11 even without stb_image.h.
ifeq ($(ENABLE_STB_IMAGE),1)
  CFLAGS += -DTALLY_HAVE_STB_IMAGE=1
endif

OBJS := $(patsubst %.c,$(BUILD_DIR)/%.o,$(SRCS)) $(BUILD_DIR)/tally_res.o

.PHONY: all clean installer nsis-installer

all: $(TARGET)

$(BUILD_DIR):
	mkdir -p $(BUILD_DIR)/src $(BUILD_DIR)/third_party $(BUILD_DIR)/installer

$(BUILD_DIR)/%.o: %.c | $(BUILD_DIR)
	$(CC) $(CFLAGS) -c $< -o $@

$(BUILD_DIR)/tally_res.o: tally.rc resource.h | $(BUILD_DIR)
	$(WINDRES) -I. $< -o $@

$(TARGET): $(OBJS)
	$(CC) $(OBJS) -o $@ $(LDFLAGS) $(LIBS)

$(BUILD_DIR)/setup_res.o: installer/setup.rc installer/setup_res.h $(TARGET) LICENSE README.md | $(BUILD_DIR)
	$(WINDRES) -I. -Iinstaller installer/setup.rc -o $@

$(INSTALLER): installer/setup.c $(BUILD_DIR)/setup_res.o
	$(CC) -std=c99 -Os -Wall -Wextra -fno-ident -ffunction-sections -fdata-sections \
	      -DWINVER=0x0400 -D_WIN32_WINNT=0x0400 -I. -Iinstaller \
	      installer/setup.c $(BUILD_DIR)/setup_res.o -o $@ \
	      $(LDFLAGS) -luser32 -lgdi32 -lshell32 -ladvapi32 -lole32 -luuid

installer: $(INSTALLER)

nsis-installer: $(TARGET)
	$(MAKENSIS) installer/tally_setup.nsi

clean:
	rm -rf $(BUILD_DIR)
