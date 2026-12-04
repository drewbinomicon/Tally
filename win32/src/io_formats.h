/* SPDX-License-Identifier: GPL-3.0-or-later
 * Tally Win32 — Ultra-Lightweight Spreadsheet (Windows 95 - Windows 11)
 * Copyright (C) 2026 Andrew D. Harris with the help of Gemini
 * Licensed under the GNU General Public License v3.0 or later.
 */
#ifndef TALLY_WIN32_IO_FORMATS_H
#define TALLY_WIN32_IO_FORMATS_H

#include "workbook.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    FMT_AUTO = 0,
    FMT_GNUMERIC,
    FMT_XLSX,
    FMT_ODS,
    FMT_CSV,
    FMT_TSV,
    FMT_XML
} TallyFileFormat;

int tally_load_file(const char *path, TallyWorkbook *wb, char *err_buf, size_t err_sz);
int tally_save_file(const char *path, TallyFileFormat fmt, const TallyWorkbook *wb, char *err_buf, size_t err_sz);

#ifdef __cplusplus
}
#endif

#endif /* TALLY_WIN32_IO_FORMATS_H */
