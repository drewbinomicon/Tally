/* SPDX-License-Identifier: GPL-3.0-or-later
 * Tally Win32 — Ultra-Lightweight Spreadsheet (Windows 95 - Windows 11)
 * Copyright (C) 2026 Andrew D. Harris with the help of Gemini
 * Licensed under the GNU General Public License v3.0 or later.
 */
#ifndef TALLY_WIN32_RESOURCE_H
#define TALLY_WIN32_RESOURCE_H

#define IDR_MAINMENU       101
#define IDR_ACCEL          102

/* File menu commands */
#define IDM_FILE_NEW       1001
#define IDM_FILE_OPEN      1002
#define IDM_FILE_SAVE      1003
#define IDM_FILE_SAVEAS    1004
#define IDM_FILE_EXIT      1009

/* Export submenu & Export button commands (all compatible formats) */
#define IDM_EXPORT_GNUMERIC 1101
#define IDM_EXPORT_XLSX     1102
#define IDM_EXPORT_ODS      1103
#define IDM_EXPORT_CSV      1104
#define IDM_EXPORT_TSV      1105
#define IDM_EXPORT_XML      1106

/* Edit / Sheet commands */
#define IDM_EDIT_CLEAR        1201
#define IDM_EDIT_RECALC       1202
#define IDM_EDIT_COMMENT      1203
#define IDM_EDIT_INSERT_IMAGE 1204
#define IDM_EDIT_REMOVE_IMAGE 1205
#define IDM_SHEET_ADD         1301
#define IDM_SHEET_NEXT        1302
#define IDM_SHEET_PREV        1303

/* Format commands (interned style palette, 0 extra bytes per cell) */
#define IDM_FMT_GENERAL     1401
#define IDM_FMT_NUMBER      1402
#define IDM_FMT_CURRENCY    1403
#define IDM_FMT_PERCENT     1404
#define IDM_FMT_INTEGER     1405
#define IDM_FMT_DATE        1406
#define IDM_FMT_BOLD        1407
#define IDM_FMT_ITALIC      1408
#define IDM_FMT_BORDERS     1409
#define IDM_FMT_FILL_YELLOW 1410
#define IDM_FMT_FILL_CLEAR  1411
#define IDM_FMT_MERGE_ROW   1412
#define IDM_FMT_UNMERGE     1413
#define IDM_FMT_COND_NEG    1414

/* Help */
#define IDM_HELP_ABOUT      1501

/* Child control IDs */
#define IDC_BTN_OPEN        2001
#define IDC_BTN_SAVE        2002
#define IDC_BTN_EXPORT      2003
#define IDC_BTN_ADDSHEET    2004
#define IDC_CELL_REF        2005
#define IDC_FORMULA_EDIT    2006
#define IDC_INLINE_EDIT     2007

#endif /* TALLY_WIN32_RESOURCE_H */
