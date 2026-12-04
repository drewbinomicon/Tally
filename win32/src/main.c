/* SPDX-License-Identifier: GPL-3.0-or-later
 * Tally Win32 — Ultra-Lightweight Spreadsheet (Windows 95 - Windows 11)
 * Copyright (C) 2026 Andrew D. Harris with the help of Gemini
 * Licensed under the GNU General Public License v3.0 or later.
 */
#include <windows.h>
#include <commdlg.h>
#include <shellapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "resource.h"
#include "workbook.h"
#include "io_formats.h"

#ifndef WM_DPICHANGED
#define WM_DPICHANGED 0x02E0
#endif

/* Base 96-DPI metrics scaled dynamically on Win10/11 while staying 1:1 on Win95/98 */
#define BASE_TOOLBAR_H    28
#define BASE_FORMULABAR_H 24
#define BASE_SHEETBAR_H   22
#define BASE_STATUSBAR_H  20
#define BASE_ROW_HDR_W    54
#define BASE_COL_HDR_H    22
#define BASE_CELL_W       92
#define BASE_CELL_H       21
#define MAX_GRID_R        1048576
#define MAX_GRID_C        16384

typedef struct {
    TallyWorkbook wb;
    HWND hwnd_main;
    HWND hwnd_btn_open;
    HWND hwnd_btn_save;
    HWND hwnd_btn_export;
    HWND hwnd_btn_addsheet;
    HWND hwnd_cell_ref;
    HWND hwnd_formula;
    HWND hwnd_inline;

    HFONT hfont_ui;
    HFONT hfont_bold;
    HFONT hfont_italic;
    HFONT hfont_bi;
    HFONT hfont_mono;
    WNDPROC orig_formula_proc;
    WNDPROC orig_inline_proc;

    /* Single-row scratch Memory DC (~180 KB) eliminates Win95/98 scroll flicker without a 4 MB backbuffer */
    HDC     row_dc;
    HBITMAP row_bmp;
    int     row_bmp_w;
    int     row_bmp_h;

    int     dpi;
    int32_t top_row;
    int32_t left_col;
    int32_t cur_row;
    int32_t cur_col;
    int     editing;
    int     grid_rows;
    int     grid_cols;
    char    status_msg[256];
} AppState;

static AppState g_app;

static int S(int px) {
    return MulDiv(px, g_app.dpi > 0 ? g_app.dpi : 96, 96);
}

static int query_window_dpi(HWND hwnd) {
    HMODULE hUser = GetModuleHandleA("user32.dll");
    if (hUser) {
        typedef UINT (WINAPI *GetDpiForWindowFn)(HWND);
        GetDpiForWindowFn fn = (GetDpiForWindowFn)GetProcAddress(hUser, "GetDpiForWindow");
        if (fn && hwnd) {
            UINT d = fn(hwnd);
            if (d >= 72 && d <= 480) return (int)d;
        }
    }
    {
        HDC hdc = GetDC(hwnd);
        int d = hdc ? GetDeviceCaps(hdc, LOGPIXELSX) : 96;
        if (hdc) ReleaseDC(hwnd, hdc);
        return d > 0 ? d : 96;
    }
}

/* Dynamic DPI awareness for Vista/7/10/11 while staying 100% safe on Windows 95/98 */
static void try_enable_dpi_awareness(void) {
    HMODULE hUser = GetModuleHandleA("user32.dll");
    if (!hUser) return;
    {
        typedef BOOL (WINAPI *SetDpiCtxFn)(HANDLE);
        SetDpiCtxFn fn = (SetDpiCtxFn)GetProcAddress(hUser, "SetProcessDpiAwarenessContext");
        if (fn) { fn((HANDLE)-4); return; }
    }
    {
        typedef BOOL (WINAPI *SetDpiAwareFn)(void);
        SetDpiAwareFn fn = (SetDpiAwareFn)GetProcAddress(hUser, "SetProcessDPIAware");
        if (fn) fn();
    }
}

static void rebuild_fonts(void) {
    LOGFONTA lf;
    HFONT def = (HFONT)GetStockObject(DEFAULT_GUI_FONT);
    if (g_app.hfont_ui)     DeleteObject(g_app.hfont_ui);
    if (g_app.hfont_bold)   DeleteObject(g_app.hfont_bold);
    if (g_app.hfont_italic) DeleteObject(g_app.hfont_italic);
    if (g_app.hfont_bi)     DeleteObject(g_app.hfont_bi);
    if (g_app.hfont_mono)   DeleteObject(g_app.hfont_mono);

    GetObjectA(def, sizeof(lf), &lf);
    lf.lfHeight = -MulDiv(9, g_app.dpi, 72);
    lf.lfWeight = FW_NORMAL; lf.lfItalic = FALSE;
    g_app.hfont_ui = CreateFontIndirectA(&lf);
    lf.lfWeight = FW_BOLD;
    g_app.hfont_bold = CreateFontIndirectA(&lf);
    lf.lfWeight = FW_NORMAL; lf.lfItalic = TRUE;
    g_app.hfont_italic = CreateFontIndirectA(&lf);
    lf.lfWeight = FW_BOLD; lf.lfItalic = TRUE;
    g_app.hfont_bi = CreateFontIndirectA(&lf);

    memset(&lf, 0, sizeof(lf));
    lf.lfHeight = -MulDiv(9, g_app.dpi, 72);
    lf.lfPitchAndFamily = FIXED_PITCH | FF_MODERN;
    strcpy(lf.lfFaceName, "Courier New");
    g_app.hfont_mono = CreateFontIndirectA(&lf);
}

static void ensure_row_scratch_dc(HDC hdc, int w, int h) {
    if (w < 1) w = 1;
    if (h < 1) h = 1;
    if (g_app.row_dc && g_app.row_bmp && g_app.row_bmp_w >= w && g_app.row_bmp_h == h) return;
    if (g_app.row_bmp) { DeleteObject(g_app.row_bmp); g_app.row_bmp = NULL; }
    if (!g_app.row_dc) g_app.row_dc = CreateCompatibleDC(hdc);
    g_app.row_bmp = CreateCompatibleBitmap(hdc, w, h);
    g_app.row_bmp_w = w;
    g_app.row_bmp_h = h;
    if (g_app.row_dc && g_app.row_bmp) SelectObject(g_app.row_dc, g_app.row_bmp);
}

static void get_grid_rect(HWND hwnd, RECT *rc) {
    GetClientRect(hwnd, rc);
    rc->top = S(BASE_TOOLBAR_H) + S(BASE_FORMULABAR_H);
    rc->bottom -= (S(BASE_SHEETBAR_H) + S(BASE_STATUSBAR_H));
    if (rc->bottom < rc->top) rc->bottom = rc->top;
}

static void update_title(void) {
    char title[320];
    if (g_app.wb.file_path[0]) {
        _snprintf(title, sizeof(title) - 1, "Tally — %s", g_app.wb.file_path);
    } else {
        strcpy(title, "Tally — Untitled (Win32)");
    }
    title[sizeof(title) - 1] = '\0';
    SetWindowTextA(g_app.hwnd_main, title);
}

static void sync_formula_bar(void) {
    char a1[24], raw_buf[1024];
    TallySheet *s = wb_active_sheet(&g_app.wb);
    TallyCell *c = sheet_find(s, g_app.cur_row, g_app.cur_col);
    const TallyComment *cmt = sheet_find_comment(s, g_app.cur_row, g_app.cur_col);
    coord_to_a1(g_app.cur_row, g_app.cur_col, a1, sizeof(a1));
    SetWindowTextA(g_app.hwnd_cell_ref, a1);
    sheet_get_raw_text(c, raw_buf, sizeof(raw_buf));
    SetWindowTextA(g_app.hwnd_formula, raw_buf);
    if (cmt && cmt->text) {
        _snprintf(g_app.status_msg, sizeof(g_app.status_msg) - 1, "Note [%s]: %s", a1, cmt->text);
    }
}

static void update_scrollbars(void) {
    RECT rc;
    SCROLLINFO si;
    int vis_rows, vis_cols;
    get_grid_rect(g_app.hwnd_main, &rc);
    vis_rows = (rc.bottom - rc.top - S(BASE_COL_HDR_H)) / S(BASE_CELL_H);
    vis_cols = (rc.right - rc.left - S(BASE_ROW_HDR_W)) / S(BASE_CELL_W);
    if (vis_rows < 1) vis_rows = 1;
    if (vis_cols < 1) vis_cols = 1;

    memset(&si, 0, sizeof(si));
    si.cbSize = sizeof(si);
    si.fMask = SIF_RANGE | SIF_PAGE | SIF_POS;
    si.nMin = 0;
    si.nMax = g_app.grid_rows - 1;
    si.nPage = (UINT)vis_rows;
    si.nPos = g_app.top_row;
    SetScrollInfo(g_app.hwnd_main, SB_VERT, &si, TRUE);

    si.nMax = g_app.grid_cols - 1;
    si.nPage = (UINT)vis_cols;
    si.nPos = g_app.left_col;
    SetScrollInfo(g_app.hwnd_main, SB_HORZ, &si, TRUE);
}

static void ensure_active_visible(void) {
    RECT rc;
    int vis_rows, vis_cols;
    get_grid_rect(g_app.hwnd_main, &rc);
    vis_rows = (rc.bottom - rc.top - S(BASE_COL_HDR_H)) / S(BASE_CELL_H);
    vis_cols = (rc.right - rc.left - S(BASE_ROW_HDR_W)) / S(BASE_CELL_W);
    if (vis_rows < 1) vis_rows = 1;
    if (vis_cols < 1) vis_cols = 1;

    if (g_app.cur_row < g_app.top_row) g_app.top_row = g_app.cur_row;
    if (g_app.cur_row >= g_app.top_row + vis_rows) g_app.top_row = g_app.cur_row - vis_rows + 1;
    if (g_app.cur_col < g_app.left_col) g_app.left_col = g_app.cur_col;
    if (g_app.cur_col >= g_app.left_col + vis_cols) g_app.left_col = g_app.cur_col - vis_cols + 1;
    if (g_app.top_row < 0) g_app.top_row = 0;
    if (g_app.left_col < 0) g_app.left_col = 0;
    update_scrollbars();
}

static void resize_grid_bounds(void) {
    TallySheet *s = wb_active_sheet(&g_app.wb);
    g_app.grid_rows = s->max_row + 100;
    if (g_app.grid_rows < 200) g_app.grid_rows = 200;
    if (g_app.grid_rows > MAX_GRID_R) g_app.grid_rows = MAX_GRID_R;

    g_app.grid_cols = s->max_col + 16;
    if (g_app.grid_cols < 26) g_app.grid_cols = 26;
    if (g_app.grid_cols > MAX_GRID_C) g_app.grid_cols = MAX_GRID_C;
    update_scrollbars();
}

static void commit_inline_edit(int commit) {
    if (!g_app.editing) return;
    g_app.editing = 0;
    if (commit) {
        char buf[1024];
        GetWindowTextA(g_app.hwnd_inline, buf, sizeof(buf));
        sheet_set_raw(wb_active_sheet(&g_app.wb), g_app.cur_row, g_app.cur_col, buf);
        wb_recalculate(&g_app.wb);
        resize_grid_bounds();
    }
    ShowWindow(g_app.hwnd_inline, SW_HIDE);
    SetFocus(g_app.hwnd_main);
    sync_formula_bar();
    InvalidateRect(g_app.hwnd_main, NULL, FALSE);
}

static void start_inline_edit(const char *initial_char) {
    RECT rc;
    int x, y;
    get_grid_rect(g_app.hwnd_main, &rc);
    ensure_active_visible();

    x = S(BASE_ROW_HDR_W) + (g_app.cur_col - g_app.left_col) * S(BASE_CELL_W);
    y = rc.top + S(BASE_COL_HDR_H) + (g_app.cur_row - g_app.top_row) * S(BASE_CELL_H);

    if (initial_char) {
        SetWindowTextA(g_app.hwnd_inline, initial_char);
    } else {
        char raw_buf[1024];
        TallyCell *c = sheet_find(wb_active_sheet(&g_app.wb), g_app.cur_row, g_app.cur_col);
        sheet_get_raw_text(c, raw_buf, sizeof(raw_buf));
        SetWindowTextA(g_app.hwnd_inline, raw_buf);
    }

    MoveWindow(g_app.hwnd_inline, x + 1, y + 1, S(BASE_CELL_W) - 2, S(BASE_CELL_H) - 2, TRUE);
    ShowWindow(g_app.hwnd_inline, SW_SHOW);
    SetFocus(g_app.hwnd_inline);
    SendMessageA(g_app.hwnd_inline, EM_SETSEL, 32767, 32767);
    g_app.editing = 1;
}

static void move_selection(int32_t row, int32_t col) {
    if (row < 0) row = 0;
    if (col < 0) col = 0;
    if (row >= g_app.grid_rows) row = g_app.grid_rows - 1;
    if (col >= g_app.grid_cols) col = g_app.grid_cols - 1;
    g_app.cur_row = row;
    g_app.cur_col = col;
    ensure_active_visible();
    sync_formula_bar();
    InvalidateRect(g_app.hwnd_main, NULL, FALSE);
}

static void do_open_path(const char *path) {
    char err[256] = {0};
    if (!tally_load_file(path, &g_app.wb, err, sizeof(err))) {
        MessageBoxA(g_app.hwnd_main, err[0] ? err : "Failed to open spreadsheet.", "Tally", MB_OK | MB_ICONERROR);
        return;
    }
    strncpy(g_app.wb.file_path, path, sizeof(g_app.wb.file_path) - 1);
    wb_recalculate(&g_app.wb);
    g_app.top_row = g_app.left_col = g_app.cur_row = g_app.cur_col = 0;
    resize_grid_bounds();
    sync_formula_bar();
    update_title();
    _snprintf(g_app.status_msg, sizeof(g_app.status_msg) - 1, "Opened %s (%u cells, %.1f MB heap)",
              path, (unsigned)wb_active_sheet(&g_app.wb)->count,
              (double)wb_estimate_ram_bytes(&g_app.wb) / (1024.0 * 1024.0));
    InvalidateRect(g_app.hwnd_main, NULL, FALSE);
}

static void do_open_dialog(void) {
    OPENFILENAMEA ofn;
    char file_buf[260] = {0};
    memset(&ofn, 0, sizeof(ofn));
    ofn.lStructSize = sizeof(OPENFILENAMEA);
    ofn.hwndOwner = g_app.hwnd_main;
    ofn.lpstrFilter =
        "All Spreadsheets (*.gnumeric;*.xlsx;*.ods;*.csv;*.tsv;*.xml)\0*.gnumeric;*.xlsx;*.ods;*.csv;*.tsv;*.xml\0"
        "Gnumeric (*.gnumeric;*.xml)\0*.gnumeric;*.xml\0"
        "Excel OOXML (*.xlsx)\0*.xlsx\0"
        "OpenDocument (*.ods)\0*.ods\0"
        "CSV / TSV (*.csv;*.tsv)\0*.csv;*.tsv\0"
        "All Files (*.*)\0*.*\0";
    ofn.lpstrFile = file_buf;
    ofn.nMaxFile = sizeof(file_buf);
    ofn.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_HIDEREADONLY;
    if (GetOpenFileNameA(&ofn)) do_open_path(file_buf);
}

static void do_insert_image_dialog(void) {
    OPENFILENAMEA ofn;
    char file_buf[260] = {0};
    memset(&ofn, 0, sizeof(ofn));
    ofn.lStructSize = sizeof(OPENFILENAMEA);
    ofn.hwndOwner = g_app.hwnd_main;
    ofn.lpstrFilter =
        "Images (*.bmp;*.png;*.jpg;*.jpeg;*.gif)\0*.bmp;*.png;*.jpg;*.jpeg;*.gif\0"
        "Windows Bitmap (*.bmp)\0*.bmp\0"
        "PNG / JPEG / GIF (*.png;*.jpg;*.gif)\0*.png;*.jpg;*.jpeg;*.gif\0";
    ofn.lpstrFile = file_buf;
    ofn.nMaxFile = sizeof(file_buf);
    ofn.lpstrTitle = "Insert Image in Cell";
    ofn.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_HIDEREADONLY;
    if (GetOpenFileNameA(&ofn)) {
        if (sheet_set_image_file(wb_active_sheet(&g_app.wb), g_app.cur_row, g_app.cur_col, file_buf)) {
            _snprintf(g_app.status_msg, sizeof(g_app.status_msg) - 1, "Inserted image %s", file_buf);
            resize_grid_bounds();
            InvalidateRect(g_app.hwnd_main, NULL, FALSE);
        } else {
            MessageBoxA(g_app.hwnd_main, "Could not load image file.", "Tally", MB_OK | MB_ICONERROR);
        }
    }
}

static void do_export_format(TallyFileFormat fmt) {
    OPENFILENAMEA ofn;
    char file_buf[260] = {0}, err[256] = {0};
    const char *filter = "All Files (*.*)\0*.*\0", *def_ext = "gnumeric", *title = "Export Spreadsheet";

    switch (fmt) {
        case FMT_GNUMERIC: filter = "Gnumeric Workbook (*.gnumeric)\0*.gnumeric\0"; def_ext = "gnumeric"; title = "Export as Gnumeric"; strcpy(file_buf, "workbook.gnumeric"); break;
        case FMT_XLSX:     filter = "Excel OOXML (*.xlsx)\0*.xlsx\0"; def_ext = "xlsx"; title = "Export as Excel (.xlsx)"; strcpy(file_buf, "workbook.xlsx"); break;
        case FMT_ODS:      filter = "OpenDocument (*.ods)\0*.ods\0"; def_ext = "ods"; title = "Export as OpenDocument (.ods)"; strcpy(file_buf, "workbook.ods"); break;
        case FMT_CSV:      filter = "CSV Comma-Delimited (*.csv)\0*.csv\0"; def_ext = "csv"; title = "Export as CSV"; strcpy(file_buf, "workbook.csv"); break;
        case FMT_TSV:      filter = "TSV Tab-Delimited (*.tsv)\0*.tsv\0"; def_ext = "tsv"; title = "Export as TSV"; strcpy(file_buf, "workbook.tsv"); break;
        case FMT_XML:      filter = "Gnumeric XML (*.xml)\0*.xml\0"; def_ext = "xml"; title = "Export as Gnumeric XML"; strcpy(file_buf, "workbook.xml"); break;
        default:
            filter = "Gnumeric (*.gnumeric)\0*.gnumeric\0Excel OOXML (*.xlsx)\0*.xlsx\0OpenDocument (*.ods)\0*.ods\0CSV (*.csv)\0*.csv\0TSV (*.tsv)\0*.tsv\0Gnumeric XML (*.xml)\0*.xml\0";
            title = "Save Spreadsheet As";
            if (g_app.wb.file_path[0]) strncpy(file_buf, g_app.wb.file_path, sizeof(file_buf) - 1);
            else strcpy(file_buf, "workbook.gnumeric");
            break;
    }

    memset(&ofn, 0, sizeof(ofn));
    ofn.lStructSize = sizeof(OPENFILENAMEA);
    ofn.hwndOwner = g_app.hwnd_main;
    ofn.lpstrFilter = filter;
    ofn.lpstrFile = file_buf;
    ofn.nMaxFile = sizeof(file_buf);
    ofn.lpstrDefExt = def_ext;
    ofn.lpstrTitle = title;
    ofn.Flags = OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST;

    if (GetSaveFileNameA(&ofn)) {
        if (!tally_save_file(file_buf, fmt, &g_app.wb, err, sizeof(err))) {
            MessageBoxA(g_app.hwnd_main, err[0] ? err : "Export failed.", "Tally", MB_OK | MB_ICONERROR);
            return;
        }
        if (fmt == FMT_AUTO) { strncpy(g_app.wb.file_path, file_buf, sizeof(g_app.wb.file_path) - 1); update_title(); }
        _snprintf(g_app.status_msg, sizeof(g_app.status_msg) - 1, "Exported %s", file_buf);
        InvalidateRect(g_app.hwnd_main, NULL, FALSE);
    }
}

static void show_export_popup(void) {
    RECT rcBtn;
    HMENU hPop = CreatePopupMenu();
    if (!hPop) return;
    AppendMenuA(hPop, MF_STRING, IDM_EXPORT_GNUMERIC, "Gnumeric (&.gnumeric)...");
    AppendMenuA(hPop, MF_STRING, IDM_EXPORT_XLSX,     "Excel OOXML (&.xlsx)...");
    AppendMenuA(hPop, MF_STRING, IDM_EXPORT_ODS,      "OpenDocument (&.ods)...");
    AppendMenuA(hPop, MF_SEPARATOR, 0, NULL);
    AppendMenuA(hPop, MF_STRING, IDM_EXPORT_CSV,      "CSV Comma-Delimited (&.csv)...");
    AppendMenuA(hPop, MF_STRING, IDM_EXPORT_TSV,      "TSV Tab-Delimited (&.tsv)...");
    AppendMenuA(hPop, MF_STRING, IDM_EXPORT_XML,      "Gnumeric Plain XML (&.xml)...");
    GetWindowRect(g_app.hwnd_btn_export, &rcBtn);
    TrackPopupMenu(hPop, TPM_LEFTALIGN | TPM_TOPALIGN, rcBtn.left, rcBtn.bottom, 0, g_app.hwnd_main, NULL);
    DestroyMenu(hPop);
}

static LRESULT CALLBACK formula_edit_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg == WM_KEYDOWN) {
        if (wp == VK_RETURN) {
            char buf[1024];
            GetWindowTextA(hwnd, buf, sizeof(buf));
            sheet_set_raw(wb_active_sheet(&g_app.wb), g_app.cur_row, g_app.cur_col, buf);
            wb_recalculate(&g_app.wb);
            resize_grid_bounds();
            SetFocus(g_app.hwnd_main);
            move_selection(g_app.cur_row + 1, g_app.cur_col);
            return 0;
        }
        if (wp == VK_ESCAPE) { sync_formula_bar(); SetFocus(g_app.hwnd_main); return 0; }
    }
    return CallWindowProcA(g_app.orig_formula_proc, hwnd, msg, wp, lp);
}

static LRESULT CALLBACK inline_edit_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg == WM_KEYDOWN) {
        if (wp == VK_RETURN) { commit_inline_edit(1); move_selection(g_app.cur_row + 1, g_app.cur_col); return 0; }
        if (wp == VK_TAB)    { commit_inline_edit(1); move_selection(g_app.cur_row, g_app.cur_col + (GetKeyState(VK_SHIFT) < 0 ? -1 : 1)); return 0; }
        if (wp == VK_ESCAPE) { commit_inline_edit(0); return 0; }
    } else if (msg == WM_KILLFOCUS && g_app.editing) {
        commit_inline_edit(1);
    }
    return CallWindowProcA(g_app.orig_inline_proc, hwnd, msg, wp, lp);
}

static COLORREF rgb_to_colorref(uint32_t rgb) {
    return RGB((rgb >> 16) & 0xFF, (rgb >> 8) & 0xFF, rgb & 0xFF);
}

/* Flicker-free GDI32 painting using a tiny single-row scratch DC (~180 KB) */
static void paint_window(HWND hwnd) {
    PAINTSTRUCT ps;
    HDC hdc = BeginPaint(hwnd, &ps);
    RECT client, grid;
    TallySheet *sheet = wb_active_sheet(&g_app.wb);
    int row_hdr_w = S(BASE_ROW_HDR_W), col_hdr_h = S(BASE_COL_HDR_H);
    int cell_w = S(BASE_CELL_W), cell_h = S(BASE_CELL_H);
    int sheetbar_h = S(BASE_SHEETBAR_H), statusbar_h = S(BASE_STATUSBAR_H);

    HPEN pen_grid   = CreatePen(PS_SOLID, 1, RGB(214, 218, 224));
    HPEN pen_border = CreatePen(PS_SOLID, 1, RGB(40, 48, 56));
    HPEN pen_sel    = CreatePen(PS_SOLID, 2, RGB(24, 72, 184));
    HBRUSH br_face    = GetSysColorBrush(COLOR_BTNFACE);
    HBRUSH br_hdr_act = CreateSolidBrush(RGB(218, 231, 248));
    HBRUSH br_white   = (HBRUSH)GetStockObject(WHITE_BRUSH);
    HBRUSH br_cmt     = CreateSolidBrush(RGB(212, 36, 36));
    int y, x, r, c;

    GetClientRect(hwnd, &client);
    get_grid_rect(hwnd, &grid);
    ensure_row_scratch_dc(hdc, client.right, cell_h);

    /* Toolbar & Formula bar backdrop */
    { RECT top_bg = { 0, 0, client.right, grid.top }; FillRect(hdc, &top_bg, br_face); }

    /* Corner cell */
    {
        RECT corner = { 0, grid.top, row_hdr_w, grid.top + col_hdr_h };
        FillRect(hdc, &corner, br_face);
        DrawEdge(hdc, &corner, EDGE_RAISED, BF_RECT);
    }

    SetBkMode(hdc, TRANSPARENT);
    SelectObject(hdc, g_app.hfont_bold);
    for (c = g_app.left_col, x = row_hdr_w; x < grid.right && c < g_app.grid_cols; ++c, x += cell_w) {
        RECT hdr = { x, grid.top, x + cell_w, grid.top + col_hdr_h };
        char clbl[16];
        FillRect(hdc, &hdr, (c == g_app.cur_col) ? br_hdr_act : br_face);
        DrawEdge(hdc, &hdr, EDGE_RAISED, BF_RECT);
        col_to_label(c, clbl, sizeof(clbl));
        SetTextColor(hdc, (c == g_app.cur_col) ? RGB(24, 72, 184) : GetSysColor(COLOR_BTNTEXT));
        DrawTextA(hdc, clbl, -1, &hdr, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    }

    /* Render each visible row into the 1-row scratch DC, then BitBlt (zero flicker, ~180 KB RAM) */
    for (r = g_app.top_row, y = grid.top + col_hdr_h; y < grid.bottom && r < g_app.grid_rows; ++r, y += cell_h) {
        HDC rdc = g_app.row_dc ? g_app.row_dc : hdc;
        int dy = g_app.row_dc ? 0 : y;
        RECT rhdr = { 0, dy, row_hdr_w, dy + cell_h };
        char rlbl[16];

        SetBkMode(rdc, TRANSPARENT);
        FillRect(rdc, &rhdr, (r == g_app.cur_row) ? br_hdr_act : br_face);
        DrawEdge(rdc, &rhdr, EDGE_RAISED, BF_RECT);
        _snprintf(rlbl, sizeof(rlbl) - 1, "%d", (int)(r + 1));
        SelectObject(rdc, g_app.hfont_mono);
        SetTextColor(rdc, (r == g_app.cur_row) ? RGB(24, 72, 184) : GetSysColor(COLOR_BTNTEXT));
        DrawTextA(rdc, rlbl, -1, &rhdr, DT_CENTER | DT_VCENTER | DT_SINGLELINE);

        for (c = g_app.left_col, x = row_hdr_w; x < grid.right && c < g_app.grid_cols; ++c, x += cell_w) {
            const TallyMergeRange *mg = sheet_find_merge(sheet, r, c);
            int span_cols = 1;
            TallyCell *cell;
            TallyStyle st;
            RECT cr;

            if (mg && (mg->r1 != r || mg->c1 != c)) continue; /* Covered by merge anchor */
            if (mg) span_cols = (mg->c2 - mg->c1 + 1);

            cr.left = x; cr.top = dy; cr.right = x + cell_w * span_cols; cr.bottom = dy + cell_h;
            cell = sheet_find(sheet, r, c);
            st = wb_get_style(&g_app.wb, sheet_effective_style_id(sheet, cell, r, c));

            if (st.bg_rgb != COLOR_NONE) {
                HBRUSH br_bg = CreateSolidBrush(rgb_to_colorref(st.bg_rgb));
                FillRect(rdc, &cr, br_bg);
                DeleteObject(br_bg);
            } else {
                FillRect(rdc, &cr, br_white);
            }

            SelectObject(rdc, pen_grid);
            MoveToEx(rdc, cr.left, cr.bottom - 1, NULL); LineTo(rdc, cr.right, cr.bottom - 1);
            MoveToEx(rdc, cr.right - 1, cr.top, NULL);    LineTo(rdc, cr.right - 1, cr.bottom);

            if (st.borders) {
                SelectObject(rdc, pen_border);
                if (st.borders & BORDER_TOP)    { MoveToEx(rdc, cr.left, cr.top, NULL);        LineTo(rdc, cr.right, cr.top); }
                if (st.borders & BORDER_BOTTOM) { MoveToEx(rdc, cr.left, cr.bottom - 1, NULL); LineTo(rdc, cr.right, cr.bottom - 1); }
                if (st.borders & BORDER_LEFT)   { MoveToEx(rdc, cr.left, cr.top, NULL);        LineTo(rdc, cr.left, cr.bottom); }
                if (st.borders & BORDER_RIGHT)  { MoveToEx(rdc, cr.right - 1, cr.top, NULL);   LineTo(rdc, cr.right - 1, cr.bottom); }
            }

            /* Pure GDI32 StretchDIBits in-cell image rendering (Win95-11 native, zero web engine) */
            {
                const TallyImage *img = sheet_find_image(sheet, r, c);
                if (img && img->dib_bgr && img->dib_w > 0 && img->dib_h > 0) {
                    BITMAPINFO bmi;
                    int avail_w = (cr.right - cr.left) - 4;
                    int avail_h = (cr.bottom - cr.top) - 2;
                    int draw_w = avail_w, draw_h = avail_h, dx, dy_img;
                    if (avail_w > 2 && avail_h > 2) {
                        if (img->dib_w * avail_h > img->dib_h * avail_w) {
                            draw_h = (img->dib_h * avail_w) / img->dib_w;
                        } else {
                            draw_w = (img->dib_w * avail_h) / img->dib_h;
                        }
                        if (draw_w < 1) draw_w = 1;
                        if (draw_h < 1) draw_h = 1;
                        dx = cr.left + 2 + (avail_w - draw_w) / 2;
                        dy_img = cr.top + 1 + (avail_h - draw_h) / 2;
                        memset(&bmi, 0, sizeof(bmi));
                        bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
                        bmi.bmiHeader.biWidth = img->dib_w;
                        bmi.bmiHeader.biHeight = img->dib_h;
                        bmi.bmiHeader.biPlanes = 1;
                        bmi.bmiHeader.biBitCount = 24;
                        bmi.bmiHeader.biCompression = BI_RGB;
                        SetStretchBltMode(rdc, COLORONCOLOR);
                        StretchDIBits(rdc, dx, dy_img, draw_w, draw_h,
                                      0, 0, img->dib_w, img->dib_h,
                                      img->dib_bgr, &bmi, DIB_RGB_COLORS, SRCCOPY);
                    }
                } else if (img) {
                    RECT tr = { cr.left + S(4), cr.top + 1, cr.right - S(4), cr.bottom - 1 };
                    char tag[32];
                    _snprintf(tag, sizeof(tag) - 1, "[IMG:%s]", img->ext);
                    SelectObject(rdc, g_app.hfont_mono);
                    SetTextColor(rdc, RGB(24, 72, 184));
                    DrawTextA(rdc, tag, -1, &tr, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
                }
            }

            if (cell) {
                char disp[256];
                RECT tr = { cr.left + S(4), cr.top + 1, cr.right - S(4), cr.bottom - 1 };
                UINT align = (st.align == ALIGN_RIGHT) ? DT_RIGHT :
                             (st.align == ALIGN_CENTER) ? DT_CENTER :
                             (st.align == ALIGN_LEFT) ? DT_LEFT :
                             (cell->val_type == VAL_NUMBER ? DT_RIGHT : DT_LEFT);
                HFONT hf = g_app.hfont_ui;
                if (cell->val_type == VAL_NUMBER && !(st.font_flags & (STYLE_BOLD | STYLE_ITALIC))) hf = g_app.hfont_mono;
                else if ((st.font_flags & STYLE_BOLD) && (st.font_flags & STYLE_ITALIC)) hf = g_app.hfont_bi;
                else if (st.font_flags & STYLE_BOLD) hf = g_app.hfont_bold;
                else if (st.font_flags & STYLE_ITALIC) hf = g_app.hfont_italic;

                sheet_format_display(&g_app.wb, sheet, r, c, disp, sizeof(disp));
                SelectObject(rdc, hf);
                SetTextColor(rdc, (cell->val_type == VAL_ERROR) ? RGB(196, 28, 28) :
                                  (st.fg_rgb != COLOR_NONE ? rgb_to_colorref(st.fg_rgb) : RGB(20, 24, 28)));
                DrawTextA(rdc, disp, -1, &tr, align | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS | DT_NOPREFIX);
            }

            /* Red corner triangle for cell notes/comments */
            if (sheet_find_comment(sheet, r, c)) {
                POINT tri[3];
                int sz = S(5);
                tri[0].x = cr.right - sz; tri[0].y = cr.top + 1;
                tri[1].x = cr.right - 1;  tri[1].y = cr.top + 1;
                tri[2].x = cr.right - 1;  tri[2].y = cr.top + sz;
                SelectObject(rdc, br_cmt);
                SelectObject(rdc, GetStockObject(NULL_PEN));
                Polygon(rdc, tri, 3);
            }

            if (r == g_app.cur_row && c == g_app.cur_col && !g_app.editing) {
                SelectObject(rdc, pen_sel);
                SelectObject(rdc, GetStockObject(NULL_BRUSH));
                Rectangle(rdc, cr.left + 1, cr.top + 1, cr.right, cr.bottom);
            }
            if (span_cols > 1) { x += cell_w * (span_cols - 1); c += (span_cols - 1); }
        }

        if (g_app.row_dc) {
            int copy_h = (y + cell_h > grid.bottom) ? (grid.bottom - y) : cell_h;
            BitBlt(hdc, 0, y, client.right, copy_h, g_app.row_dc, 0, 0, SRCCOPY);
        }
    }

    /* Sheet tab strip */
    {
        RECT sbar = { 0, grid.bottom, client.right, grid.bottom + sheetbar_h };
        size_t si;
        int tx = S(6), tab_w = S(90);
        FillRect(hdc, &sbar, br_face);
        DrawEdge(hdc, &sbar, EDGE_ETCHED, BF_TOP);
        for (si = 0; si < g_app.wb.sheet_count; ++si) {
            RECT tab = { tx, sbar.top + 2, tx + tab_w, sbar.bottom - 2 };
            int active = (si == g_app.wb.active_sheet);
            FillRect(hdc, &tab, active ? br_white : br_face);
            DrawEdge(hdc, &tab, active ? EDGE_SUNKEN : EDGE_RAISED, BF_RECT);
            SelectObject(hdc, active ? g_app.hfont_bold : g_app.hfont_ui);
            SetTextColor(hdc, active ? RGB(24, 72, 184) : GetSysColor(COLOR_BTNTEXT));
            DrawTextA(hdc, g_app.wb.sheets[si].name, -1, &tab, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
            tx += tab_w + S(4);
        }
    }

    /* Status bar */
    {
        RECT st = { 0, client.bottom - statusbar_h, client.right, client.bottom };
        char info[320];
        FillRect(hdc, &st, br_face);
        DrawEdge(hdc, &st, EDGE_SUNKEN, BF_RECT);
        st.left += S(6);
        SelectObject(hdc, g_app.hfont_ui);
        SetTextColor(hdc, GetSysColor(COLOR_BTNTEXT));
        _snprintf(info, sizeof(info) - 1, "%s   |   Sheet: %s (%u cells, %.1f MB)   |   Tally Win32 (GPL-3.0-or-later)",
                  g_app.status_msg[0] ? g_app.status_msg : "Ready",
                  sheet->name, (unsigned)sheet->count,
                  (double)wb_estimate_ram_bytes(&g_app.wb) / (1024.0 * 1024.0));
        info[sizeof(info) - 1] = '\0';
        DrawTextA(hdc, info, -1, &st, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
    }

    DeleteObject(pen_grid);
    DeleteObject(pen_border);
    DeleteObject(pen_sel);
    DeleteObject(br_hdr_act);
    DeleteObject(br_cmt);
    EndPaint(hwnd, &ps);
}

static void layout_controls(HWND hwnd) {
    RECT rc;
    int tbh = S(BASE_TOOLBAR_H), fbh = S(BASE_FORMULABAR_H);
    GetClientRect(hwnd, &rc);
    MoveWindow(g_app.hwnd_btn_open,     S(6),   S(3), S(62), S(22), TRUE);
    MoveWindow(g_app.hwnd_btn_save,     S(72),  S(3), S(58), S(22), TRUE);
    MoveWindow(g_app.hwnd_btn_export,   S(134), S(3), S(104), S(22), TRUE);
    MoveWindow(g_app.hwnd_btn_addsheet, S(244), S(3), S(76), S(22), TRUE);

    MoveWindow(g_app.hwnd_cell_ref, S(4), tbh + S(2), S(54), fbh - S(4), TRUE);
    MoveWindow(g_app.hwnd_formula,  S(62), tbh + S(2), rc.right - S(66), fbh - S(4), TRUE);
    update_scrollbars();
}

static void apply_fonts_to_controls(void) {
    SendMessageA(g_app.hwnd_btn_open,     WM_SETFONT, (WPARAM)g_app.hfont_ui, TRUE);
    SendMessageA(g_app.hwnd_btn_save,     WM_SETFONT, (WPARAM)g_app.hfont_ui, TRUE);
    SendMessageA(g_app.hwnd_btn_export,   WM_SETFONT, (WPARAM)g_app.hfont_bold, TRUE);
    SendMessageA(g_app.hwnd_btn_addsheet, WM_SETFONT, (WPARAM)g_app.hfont_ui, TRUE);
    SendMessageA(g_app.hwnd_cell_ref,     WM_SETFONT, (WPARAM)g_app.hfont_bold, TRUE);
    SendMessageA(g_app.hwnd_formula,      WM_SETFONT, (WPARAM)g_app.hfont_mono, TRUE);
    SendMessageA(g_app.hwnd_inline,       WM_SETFONT, (WPARAM)g_app.hfont_mono, TRUE);
}

static void modify_active_style(int toggle_bold, int toggle_italic, int toggle_borders,
                                int set_num_fmt, uint8_t num_fmt, int set_bg, uint32_t bg_rgb) {
    TallySheet *s = wb_active_sheet(&g_app.wb);
    TallyCell *c = sheet_find(s, g_app.cur_row, g_app.cur_col);
    TallyStyle st;
    if (!c) c = sheet_set_raw(s, g_app.cur_row, g_app.cur_col, " ");
    if (!c) return;
    st = wb_get_style(&g_app.wb, c->style_id);
    if (toggle_bold)    st.font_flags ^= STYLE_BOLD;
    if (toggle_italic)  st.font_flags ^= STYLE_ITALIC;
    if (toggle_borders) st.borders = st.borders ? 0 : (BORDER_TOP | BORDER_BOTTOM | BORDER_LEFT | BORDER_RIGHT);
    if (set_num_fmt)    st.num_fmt = num_fmt;
    if (set_bg)         st.bg_rgb = bg_rgb;
    c->style_id = wb_intern_style(&g_app.wb, &st);
    InvalidateRect(g_app.hwnd_main, NULL, FALSE);
}

static LRESULT CALLBACK main_wnd_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    switch (msg) {
        case WM_CREATE: {
            g_app.hwnd_main = hwnd;
            g_app.dpi = query_window_dpi(hwnd);
            rebuild_fonts();

            g_app.hwnd_btn_open = CreateWindowExA(0, "BUTTON", "Open...", WS_CHILD | WS_VISIBLE | BS_PUSHBUTTON,
                                                  0, 0, 0, 0, hwnd, (HMENU)IDC_BTN_OPEN, NULL, NULL);
            g_app.hwnd_btn_save = CreateWindowExA(0, "BUTTON", "Save", WS_CHILD | WS_VISIBLE | BS_PUSHBUTTON,
                                                  0, 0, 0, 0, hwnd, (HMENU)IDC_BTN_SAVE, NULL, NULL);
            g_app.hwnd_btn_export = CreateWindowExA(0, "BUTTON", "Export Format...", WS_CHILD | WS_VISIBLE | BS_PUSHBUTTON,
                                                    0, 0, 0, 0, hwnd, (HMENU)IDC_BTN_EXPORT, NULL, NULL);
            g_app.hwnd_btn_addsheet = CreateWindowExA(0, "BUTTON", "+ Sheet", WS_CHILD | WS_VISIBLE | BS_PUSHBUTTON,
                                                      0, 0, 0, 0, hwnd, (HMENU)IDC_BTN_ADDSHEET, NULL, NULL);

            g_app.hwnd_cell_ref = CreateWindowExA(WS_EX_CLIENTEDGE, "STATIC", "A1",
                                                  WS_CHILD | WS_VISIBLE | SS_CENTER | SS_CENTERIMAGE,
                                                  0, 0, 0, 0, hwnd, (HMENU)IDC_CELL_REF, NULL, NULL);
            g_app.hwnd_formula = CreateWindowExA(WS_EX_CLIENTEDGE, "EDIT", "",
                                                 WS_CHILD | WS_VISIBLE | ES_AUTOHSCROLL,
                                                 0, 0, 0, 0, hwnd, (HMENU)IDC_FORMULA_EDIT, NULL, NULL);
            g_app.hwnd_inline = CreateWindowExA(0, "EDIT", "",
                                                WS_CHILD | ES_AUTOHSCROLL,
                                                0, 0, 0, 0, hwnd, (HMENU)IDC_INLINE_EDIT, NULL, NULL);

            apply_fonts_to_controls();
#ifdef _WIN64
            g_app.orig_formula_proc = (WNDPROC)SetWindowLongPtrA(g_app.hwnd_formula, GWLP_WNDPROC, (LONG_PTR)formula_edit_proc);
            g_app.orig_inline_proc  = (WNDPROC)SetWindowLongPtrA(g_app.hwnd_inline,  GWLP_WNDPROC, (LONG_PTR)inline_edit_proc);
#else
            g_app.orig_formula_proc = (WNDPROC)SetWindowLongA(g_app.hwnd_formula, GWL_WNDPROC, (LONG)formula_edit_proc);
            g_app.orig_inline_proc  = (WNDPROC)SetWindowLongA(g_app.hwnd_inline,  GWL_WNDPROC, (LONG)inline_edit_proc);
#endif

            DragAcceptFiles(hwnd, TRUE);
            resize_grid_bounds();
            sync_formula_bar();
            update_title();
            return 0;
        }

        case WM_DPICHANGED: {
            const RECT *suggested = (const RECT *)lp;
            g_app.dpi = HIWORD(wp);
            if (g_app.dpi < 72) g_app.dpi = 96;
            rebuild_fonts();
            apply_fonts_to_controls();
            if (suggested) {
                SetWindowPos(hwnd, NULL, suggested->left, suggested->top,
                             suggested->right - suggested->left, suggested->bottom - suggested->top,
                             SWP_NOZORDER | SWP_NOACTIVATE);
            }
            layout_controls(hwnd);
            InvalidateRect(hwnd, NULL, TRUE);
            return 0;
        }

        case WM_SIZE:
            layout_controls(hwnd);
            InvalidateRect(hwnd, NULL, FALSE);
            return 0;

        case WM_ERASEBKGND:
            return 1; /* Prevent flicker — paint_window paints full client area */

        case WM_PAINT:
            paint_window(hwnd);
            return 0;

        case WM_DROPFILES: {
            char path[260];
            HDROP hDrop = (HDROP)wp;
            if (DragQueryFileA(hDrop, 0, path, sizeof(path))) do_open_path(path);
            DragFinish(hDrop);
            return 0;
        }

        case WM_LBUTTONDOWN: {
            int mx = (int)(short)LOWORD(lp), my = (int)(short)HIWORD(lp);
            RECT grid;
            commit_inline_edit(1);
            get_grid_rect(hwnd, &grid);

            if (my >= grid.bottom && my < grid.bottom + S(BASE_SHEETBAR_H)) {
                int idx = (mx - S(6)) / S(94);
                if (idx >= 0 && (size_t)idx < g_app.wb.sheet_count) {
                    g_app.wb.active_sheet = (size_t)idx;
                    g_app.top_row = g_app.left_col = g_app.cur_row = g_app.cur_col = 0;
                    resize_grid_bounds();
                    sync_formula_bar();
                    InvalidateRect(hwnd, NULL, FALSE);
                }
                return 0;
            }
            if (mx >= S(BASE_ROW_HDR_W) && my >= grid.top + S(BASE_COL_HDR_H) && my < grid.bottom) {
                int32_t c = g_app.left_col + (mx - S(BASE_ROW_HDR_W)) / S(BASE_CELL_W);
                int32_t r = g_app.top_row + (my - (grid.top + S(BASE_COL_HDR_H))) / S(BASE_CELL_H);
                SetFocus(hwnd);
                move_selection(r, c);
            }
            return 0;
        }

        case WM_LBUTTONDBLCLK: {
            int mx = (int)(short)LOWORD(lp), my = (int)(short)HIWORD(lp);
            RECT grid;
            get_grid_rect(hwnd, &grid);
            if (mx >= S(BASE_ROW_HDR_W) && my >= grid.top + S(BASE_COL_HDR_H) && my < grid.bottom) {
                start_inline_edit(NULL);
            }
            return 0;
        }

        case WM_KEYDOWN: {
            if (g_app.editing) break;
            switch (wp) {
                case VK_UP:     move_selection(g_app.cur_row - 1, g_app.cur_col); return 0;
                case VK_DOWN:   move_selection(g_app.cur_row + 1, g_app.cur_col); return 0;
                case VK_LEFT:   move_selection(g_app.cur_row, g_app.cur_col - 1); return 0;
                case VK_RIGHT:  move_selection(g_app.cur_row, g_app.cur_col + 1); return 0;
                case VK_PRIOR:  move_selection(g_app.cur_row - 20, g_app.cur_col); return 0;
                case VK_NEXT:   move_selection(g_app.cur_row + 20, g_app.cur_col); return 0;
                case VK_TAB:    move_selection(g_app.cur_row, g_app.cur_col + (GetKeyState(VK_SHIFT) < 0 ? -1 : 1)); return 0;
                case VK_RETURN: move_selection(g_app.cur_row + 1, g_app.cur_col); return 0;
                case VK_F2:     start_inline_edit(NULL); return 0;
                case VK_DELETE:
                    sheet_clear_cell(wb_active_sheet(&g_app.wb), g_app.cur_row, g_app.cur_col);
                    wb_recalculate(&g_app.wb);
                    sync_formula_bar();
                    InvalidateRect(hwnd, NULL, FALSE);
                    return 0;
            }
            return 0;
        }

        case WM_CHAR:
            if (!g_app.editing && wp >= 32 && wp < 127) {
                char s[2] = { (char)wp, '\0' };
                start_inline_edit(s);
            }
            return 0;

        case WM_VSCROLL: {
            SCROLLINFO si;
            si.cbSize = sizeof(si); si.fMask = SIF_ALL;
            GetScrollInfo(hwnd, SB_VERT, &si);
            switch (LOWORD(wp)) {
                case SB_LINEUP:     si.nPos -= 1; break;
                case SB_LINEDOWN:   si.nPos += 1; break;
                case SB_PAGEUP:     si.nPos -= (int)si.nPage; break;
                case SB_PAGEDOWN:   si.nPos += (int)si.nPage; break;
                case SB_THUMBTRACK: si.nPos = si.nTrackPos; break;
            }
            if (si.nPos < 0) si.nPos = 0;
            if (si.nPos > g_app.grid_rows - 1) si.nPos = g_app.grid_rows - 1;
            g_app.top_row = si.nPos;
            update_scrollbars();
            InvalidateRect(hwnd, NULL, FALSE);
            return 0;
        }

        case WM_HSCROLL: {
            SCROLLINFO si;
            si.cbSize = sizeof(si); si.fMask = SIF_ALL;
            GetScrollInfo(hwnd, SB_HORZ, &si);
            switch (LOWORD(wp)) {
                case SB_LINELEFT:   si.nPos -= 1; break;
                case SB_LINERIGHT:  si.nPos += 1; break;
                case SB_PAGELEFT:   si.nPos -= (int)si.nPage; break;
                case SB_PAGERIGHT:  si.nPos += (int)si.nPage; break;
                case SB_THUMBTRACK: si.nPos = si.nTrackPos; break;
            }
            if (si.nPos < 0) si.nPos = 0;
            if (si.nPos > g_app.grid_cols - 1) si.nPos = g_app.grid_cols - 1;
            g_app.left_col = si.nPos;
            update_scrollbars();
            InvalidateRect(hwnd, NULL, FALSE);
            return 0;
        }

        case WM_MOUSEWHEEL: {
            int delta = (short)HIWORD(wp);
            g_app.top_row -= (delta / 120) * 3;
            if (g_app.top_row < 0) g_app.top_row = 0;
            if (g_app.top_row > g_app.grid_rows - 1) g_app.top_row = g_app.grid_rows - 1;
            update_scrollbars();
            InvalidateRect(hwnd, NULL, FALSE);
            return 0;
        }

        case WM_COMMAND: {
            WORD id = LOWORD(wp);
            switch (id) {
                case IDM_FILE_NEW:
                    commit_inline_edit(0);
                    wb_reset_blank(&g_app.wb);
                    g_app.top_row = g_app.left_col = g_app.cur_row = g_app.cur_col = 0;
                    resize_grid_bounds(); sync_formula_bar(); update_title();
                    strcpy(g_app.status_msg, "New workbook");
                    InvalidateRect(hwnd, NULL, FALSE);
                    return 0;
                case IDC_BTN_OPEN:
                case IDM_FILE_OPEN:  commit_inline_edit(1); do_open_dialog(); return 0;
                case IDC_BTN_SAVE:
                case IDM_FILE_SAVE:
                    commit_inline_edit(1);
                    if (g_app.wb.file_path[0]) {
                        char err[256] = {0};
                        if (tally_save_file(g_app.wb.file_path, FMT_AUTO, &g_app.wb, err, sizeof(err))) {
                            _snprintf(g_app.status_msg, sizeof(g_app.status_msg) - 1, "Saved %s", g_app.wb.file_path);
                            InvalidateRect(hwnd, NULL, FALSE);
                        } else MessageBoxA(hwnd, err, "Tally", MB_OK | MB_ICONERROR);
                    } else do_export_format(FMT_AUTO);
                    return 0;
                case IDM_FILE_SAVEAS:     commit_inline_edit(1); do_export_format(FMT_AUTO); return 0;
                case IDC_BTN_EXPORT:      commit_inline_edit(1); show_export_popup(); return 0;
                case IDM_EXPORT_GNUMERIC: do_export_format(FMT_GNUMERIC); return 0;
                case IDM_EXPORT_XLSX:     do_export_format(FMT_XLSX);     return 0;
                case IDM_EXPORT_ODS:      do_export_format(FMT_ODS);      return 0;
                case IDM_EXPORT_CSV:      do_export_format(FMT_CSV);      return 0;
                case IDM_EXPORT_TSV:      do_export_format(FMT_TSV);      return 0;
                case IDM_EXPORT_XML:      do_export_format(FMT_XML);      return 0;
                case IDM_FILE_EXIT:       PostQuitMessage(0); return 0;
                case IDM_EDIT_CLEAR:
                    sheet_clear_cell(wb_active_sheet(&g_app.wb), g_app.cur_row, g_app.cur_col);
                    wb_recalculate(&g_app.wb); sync_formula_bar(); InvalidateRect(hwnd, NULL, FALSE); return 0;
                case IDM_EDIT_RECALC:
                    wb_recalculate(&g_app.wb); InvalidateRect(hwnd, NULL, FALSE); return 0;
                case IDM_EDIT_INSERT_IMAGE:
                    commit_inline_edit(1);
                    do_insert_image_dialog();
                    return 0;
                case IDM_EDIT_REMOVE_IMAGE:
                    sheet_remove_image(wb_active_sheet(&g_app.wb), g_app.cur_row, g_app.cur_col);
                    strcpy(g_app.status_msg, "Removed cell image");
                    InvalidateRect(hwnd, NULL, FALSE);
                    return 0;
                case IDM_EDIT_COMMENT: {
                    TallySheet *s = wb_active_sheet(&g_app.wb);
                    const TallyComment *existing = sheet_find_comment(s, g_app.cur_row, g_app.cur_col);
                    if (existing) {
                        sheet_set_comment(s, g_app.cur_row, g_app.cur_col, "", "");
                        strcpy(g_app.status_msg, "Cleared cell note");
                    } else {
                        char note[256];
                        GetWindowTextA(g_app.hwnd_formula, note, sizeof(note));
                        sheet_set_comment(s, g_app.cur_row, g_app.cur_col, "Tally", note[0] ? note : "Note");
                        strcpy(g_app.status_msg, "Added cell note (visible as red triangle)");
                    }
                    InvalidateRect(hwnd, NULL, FALSE);
                    return 0;
                }
                case IDC_BTN_ADDSHEET:
                case IDM_SHEET_ADD: {
                    char sname[32];
                    _snprintf(sname, sizeof(sname) - 1, "Sheet%u", (unsigned)(g_app.wb.sheet_count + 1));
                    wb_add_sheet(&g_app.wb, sname);
                    g_app.wb.active_sheet = g_app.wb.sheet_count - 1;
                    g_app.cur_row = g_app.cur_col = g_app.top_row = g_app.left_col = 0;
                    resize_grid_bounds(); sync_formula_bar(); InvalidateRect(hwnd, NULL, FALSE);
                    return 0;
                }
                case IDM_SHEET_PREV:
                    if (g_app.wb.active_sheet > 0) { g_app.wb.active_sheet--; resize_grid_bounds(); sync_formula_bar(); InvalidateRect(hwnd, NULL, FALSE); }
                    return 0;
                case IDM_SHEET_NEXT:
                    if (g_app.wb.active_sheet + 1 < g_app.wb.sheet_count) { g_app.wb.active_sheet++; resize_grid_bounds(); sync_formula_bar(); InvalidateRect(hwnd, NULL, FALSE); }
                    return 0;
                case IDM_FMT_BOLD:        modify_active_style(1, 0, 0, 0, 0, 0, 0); return 0;
                case IDM_FMT_ITALIC:      modify_active_style(0, 1, 0, 0, 0, 0, 0); return 0;
                case IDM_FMT_BORDERS:     modify_active_style(0, 0, 1, 0, 0, 0, 0); return 0;
                case IDM_FMT_FILL_YELLOW: modify_active_style(0, 0, 0, 0, 0, 1, 0xFFF9C4u); return 0;
                case IDM_FMT_FILL_CLEAR:  modify_active_style(0, 0, 0, 0, 0, 1, COLOR_NONE); return 0;
                case IDM_FMT_GENERAL:     modify_active_style(0, 0, 0, 1, NFMT_GENERAL, 0, 0); return 0;
                case IDM_FMT_NUMBER:      modify_active_style(0, 0, 0, 1, NFMT_NUMBER, 0, 0); return 0;
                case IDM_FMT_CURRENCY:    modify_active_style(0, 0, 0, 1, NFMT_CURRENCY, 0, 0); return 0;
                case IDM_FMT_PERCENT:     modify_active_style(0, 0, 0, 1, NFMT_PERCENT, 0, 0); return 0;
                case IDM_FMT_INTEGER:     modify_active_style(0, 0, 0, 1, NFMT_INTEGER, 0, 0); return 0;
                case IDM_FMT_DATE:        modify_active_style(0, 0, 0, 1, NFMT_DATE, 0, 0); return 0;
                case IDM_FMT_MERGE_ROW:
                    sheet_add_merge(wb_active_sheet(&g_app.wb), g_app.cur_row, g_app.cur_col, g_app.cur_row, g_app.cur_col + 1);
                    strcpy(g_app.status_msg, "Merged active cell with right neighbor");
                    InvalidateRect(hwnd, NULL, FALSE);
                    return 0;
                case IDM_FMT_UNMERGE:
                    sheet_remove_merge_at(wb_active_sheet(&g_app.wb), g_app.cur_row, g_app.cur_col);
                    strcpy(g_app.status_msg, "Unmerged cell");
                    InvalidateRect(hwnd, NULL, FALSE);
                    return 0;
                case IDM_FMT_COND_NEG: {
                    TallyStyle red = { 0xB91C1Cu, 0xFEE2E2u, STYLE_BOLD, NFMT_GENERAL, ALIGN_AUTO, 0 };
                    TallyCondRule rule;
                    memset(&rule, 0, sizeof(rule));
                    rule.r1 = 0; rule.c1 = g_app.cur_col; rule.r2 = MAX_GRID_R - 1; rule.c2 = g_app.cur_col;
                    rule.op = COND_LT; rule.val1 = 0.0;
                    rule.style_id = wb_intern_style(&g_app.wb, &red);
                    sheet_add_cond_rule(wb_active_sheet(&g_app.wb), &rule);
                    strcpy(g_app.status_msg, "Applied conditional formatting (< 0 highlighted red) to column");
                    InvalidateRect(hwnd, NULL, FALSE);
                    return 0;
                }
                case IDM_HELP_ABOUT:
                    MessageBoxA(hwnd,
                        "Tally Win32 v0.2 — Ultra-Lightweight Spreadsheet (Windows 95 - 11)\n\n"
                        "Supports .gnumeric, .xlsx, .ods, .csv, .tsv, and .xml via 32 KB streaming\n"
                        "SAX I/O with interned styles, merged cells, comments, conditional\n"
                        "formatting, and ZIP chart/pivot passthrough (~39-56 MB for 100k x 5 cells).\n\n"
                        "Copyright (C) 2026 Andrew D. Harris with the help of Gemini.\n"
                        "Licensed under the GNU General Public License v3.0 or later\n"
                        "(GPL-3.0-or-later).",
                        "About Tally Win32", MB_OK | MB_ICONINFORMATION);
                    return 0;
            }
            break;
        }

        case WM_DESTROY:
            if (g_app.row_bmp) DeleteObject(g_app.row_bmp);
            if (g_app.row_dc)  DeleteDC(g_app.row_dc);
            if (g_app.hfont_ui)     DeleteObject(g_app.hfont_ui);
            if (g_app.hfont_bold)   DeleteObject(g_app.hfont_bold);
            if (g_app.hfont_italic) DeleteObject(g_app.hfont_italic);
            if (g_app.hfont_bi)     DeleteObject(g_app.hfont_bi);
            if (g_app.hfont_mono)   DeleteObject(g_app.hfont_mono);
            wb_free(&g_app.wb);
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcA(hwnd, msg, wp, lp);
}

int WINAPI WinMain(HINSTANCE hInst, HINSTANCE hPrev, LPSTR lpCmdLine, int nShow) {
    WNDCLASSA wc;
    HWND hwnd;
    HACCEL hAccel;
    MSG msg;
    (void)hPrev;

    try_enable_dpi_awareness();
    memset(&g_app, 0, sizeof(g_app));
    g_app.dpi = 96;
    wb_init(&g_app.wb);

    memset(&wc, 0, sizeof(wc));
    wc.style = CS_DBLCLKS;
    wc.lpfnWndProc = main_wnd_proc;
    wc.hInstance = hInst;
    wc.hCursor = LoadCursorA(NULL, IDC_ARROW);
    wc.hIcon = LoadIconA(NULL, IDI_APPLICATION);
    wc.hbrBackground = NULL; /* Custom WM_ERASEBKGND + single-row scratch DC */
    wc.lpszMenuName = MAKEINTRESOURCEA(IDR_MAINMENU);
    wc.lpszClassName = "TallyWin32Class";

    if (!RegisterClassA(&wc)) return 1;

    hwnd = CreateWindowExA(0, wc.lpszClassName, "Tally — Win32",
                           WS_OVERLAPPEDWINDOW | WS_VSCROLL | WS_HSCROLL,
                           CW_USEDEFAULT, CW_USEDEFAULT, 940, 630,
                           NULL, NULL, hInst, NULL);
    if (!hwnd) return 1;

    ShowWindow(hwnd, nShow);
    UpdateWindow(hwnd);

    if (lpCmdLine && lpCmdLine[0]) {
        char path[260];
        const char *p = lpCmdLine;
        size_t len;
        while (*p == ' ' || *p == '"') p++;
        strncpy(path, p, sizeof(path) - 1);
        path[sizeof(path) - 1] = '\0';
        len = strlen(path);
        while (len > 0 && (path[len - 1] == ' ' || path[len - 1] == '"')) path[--len] = '\0';
        if (path[0]) do_open_path(path);
    }

    hAccel = LoadAcceleratorsA(hInst, MAKEINTRESOURCEA(IDR_ACCEL));
    while (GetMessageA(&msg, NULL, 0, 0) > 0) {
        if (!hAccel || !TranslateAcceleratorA(hwnd, hAccel, &msg)) {
            TranslateMessage(&msg);
            DispatchMessageA(&msg);
        }
    }
    return (int)msg.wParam;
}
