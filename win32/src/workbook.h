/* SPDX-License-Identifier: GPL-3.0-or-later
 * Tally Win32 — Ultra-Lightweight Spreadsheet (Windows 95 - Windows 11)
 * Copyright (C) 2026 Andrew D. Harris with the help of Gemini
 * Licensed under the GNU General Public License v3.0 or later.
 */
#ifndef TALLY_WIN32_WORKBOOK_H
#define TALLY_WIN32_WORKBOOK_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    VAL_EMPTY = 0,
    VAL_NUMBER,
    VAL_STRING,
    VAL_BOOL,
    VAL_ERROR
} CellValType;

typedef enum {
    NFMT_GENERAL = 0,
    NFMT_NUMBER,
    NFMT_CURRENCY,
    NFMT_PERCENT,
    NFMT_INTEGER,
    NFMT_DATE
} NumFormat;

typedef enum {
    ALIGN_AUTO = 0,
    ALIGN_LEFT,
    ALIGN_CENTER,
    ALIGN_RIGHT
} CellAlign;

#define STYLE_BOLD      0x01
#define STYLE_ITALIC    0x02
#define STYLE_UNDERLINE 0x04

#define BORDER_TOP      0x01
#define BORDER_BOTTOM   0x02
#define BORDER_LEFT     0x04
#define BORDER_RIGHT    0x08

#define COLOR_NONE      0xFFFFFFFFu

/* Deduplicated style record (~16 bytes; shared via 16-bit style_id on cells) */
typedef struct {
    uint32_t fg_rgb;     /* 0x00RRGGBB or COLOR_NONE */
    uint32_t bg_rgb;     /* 0x00RRGGBB or COLOR_NONE */
    uint8_t  font_flags; /* STYLE_BOLD | STYLE_ITALIC | STYLE_UNDERLINE */
    uint8_t  num_fmt;    /* NumFormat */
    uint8_t  align;      /* CellAlign */
    uint8_t  borders;    /* BORDER_* bitmask */
} TallyStyle;

/* 64 KB bump-allocated string arena — eliminates per-cell malloc() heap headers */
#define TALLY_ARENA_BLOCK_SZ 65536

typedef struct TallyArenaBlock {
    struct TallyArenaBlock *next;
    size_t used;
    size_t cap;
    char   data[1];
} TallyArenaBlock;

typedef struct {
    TallyArenaBlock *head;
    size_t total_bytes;
} TallyArena;

/* Compact cell record: strictly 32 bytes on 32-bit x86 (zero extra bytes for rich styles!).
 * Plain numeric & boolean literals store raw = NULL and str_val = NULL to save ~15 MB on 500k cells. */
typedef struct {
    uint64_t    key;      /* (row << 32) | col; CELL_KEY_EMPTY / CELL_KEY_TOMBSTONE */
    double      num_val;  /* Evaluated numeric / Excel serial date / boolean value */
    const char *raw;      /* Arena-owned formula/text, or NULL for plain numeric/bool literals */
    const char *str_val;  /* Arena-owned string or error text, or NULL for numeric/empty */
    uint16_t    style_id; /* Index into wb->styles[] (0 = default style) */
    uint8_t     val_type; /* CellValType */
    uint8_t     flags;    /* CELL_FLAG_* */
} TallyCell;

#define CELL_FLAG_VISITING    0x01
#define CELL_FLAG_EVALUATED   0x02
#define CELL_FLAG_HAS_COMMENT 0x04

#define CELL_KEY_EMPTY      0xFFFFFFFFFFFFFFFFULL
#define CELL_KEY_TOMBSTONE  0xFFFFFFFFFFFFFFFEULL

/* Sparse auxiliary features (0 bytes per cell unless actually used) */
typedef struct {
    int32_t r1, c1, r2, c2;
} TallyMergeRange;

typedef struct {
    int32_t     row;
    int32_t     col;
    const char *author;
    const char *text;
} TallyComment;

typedef enum {
    COND_GT = 0,
    COND_LT,
    COND_GE,
    COND_LE,
    COND_EQ,
    COND_NE,
    COND_BETWEEN,
    COND_CONTAINS
} CondOp;

typedef struct {
    int32_t     r1, c1, r2, c2;
    uint8_t     op;        /* CondOp */
    uint16_t    style_id;  /* Style applied when rule matches */
    double      val1;
    double      val2;
    const char *text_match;
} TallyCondRule;

typedef struct {
    int32_t  row;
    int32_t  col;
    char     ext[8];      /* "bmp", "png", "jpg", "gif" */
    uint8_t *raw_bytes;   /* Original compressed bytes for lossless export */
    size_t   raw_size;
    uint8_t *dib_bgr;     /* Compact bottom-up 24-bit BGR DIB thumbnail (<= 256x256, ~16-192 KB) */
    int      dib_w;
    int      dib_h;
} TallyImage;

typedef struct {
    char             name[64];
    TallyCell       *slots;      /* Open-addressed linear-probing hash table */
    size_t           capacity;   /* Power of 2 */
    size_t           count;      /* Live populated cells */
    int32_t          max_row;
    int32_t          max_col;
    TallyArena       arena;      /* 64 KB bump allocator for cell text/formulas/comments */
    TallyMergeRange *merges;
    size_t           merge_count;
    TallyComment    *comments;
    size_t           comment_count;
    TallyCondRule   *cond_rules;
    size_t           cond_count;
    TallyImage      *images;     /* Sparse in-cell image list (0 bytes if sheet has no images) */
    size_t           image_count;
} TallySheet;

typedef struct {
    char        file_path[260];
    char        source_archive_path[260]; /* Preserves untouched charts/pivots/VBA on ZIP save */
    TallySheet *sheets;
    size_t      sheet_count;
    size_t      active_sheet;
    TallyStyle *styles;
    size_t      style_count;
    size_t      style_cap;
} TallyWorkbook;

static inline uint64_t pack_rc(int32_t row, int32_t col) {
    return ((uint64_t)(uint32_t)row << 32) | (uint32_t)col;
}

static inline int32_t unpack_row(uint64_t key) {
    return (int32_t)(key >> 32);
}

static inline int32_t unpack_col(uint64_t key) {
    return (int32_t)(key & 0xFFFFFFFFu);
}

/* Arena allocator */
const char *arena_strdup(TallyArena *a, const char *s);
const char *arena_strndup(TallyArena *a, const char *s, size_t n);
void        arena_free(TallyArena *a);

/* Workbook & style palette */
void        wb_init(TallyWorkbook *wb);
void        wb_free(TallyWorkbook *wb);
void        wb_reset_blank(TallyWorkbook *wb);
TallySheet *wb_add_sheet(TallyWorkbook *wb, const char *name);
TallySheet *wb_active_sheet(TallyWorkbook *wb);
TallySheet *wb_find_sheet(TallyWorkbook *wb, const char *name);
uint16_t    wb_intern_style(TallyWorkbook *wb, const TallyStyle *st);
TallyStyle  wb_get_style(const TallyWorkbook *wb, uint16_t style_id);
size_t      wb_estimate_ram_bytes(const TallyWorkbook *wb);

/* Sparse sheet cells & rich auxiliary features */
TallyCell       *sheet_find(const TallySheet *s, int32_t row, int32_t col);
TallyCell       *sheet_set_raw(TallySheet *s, int32_t row, int32_t col, const char *raw);
TallyCell       *sheet_set_number(TallySheet *s, int32_t row, int32_t col, double val);
void             sheet_clear_cell(TallySheet *s, int32_t row, int32_t col);
void             sheet_recompute_bounds(TallySheet *s);
void             sheet_get_raw_text(const TallyCell *c, char *buf, size_t buf_sz);
void             sheet_format_display(const TallyWorkbook *wb, const TallySheet *s,
                                      int32_t row, int32_t col, char *buf, size_t buf_sz);

int              sheet_add_merge(TallySheet *s, int32_t r1, int32_t c1, int32_t r2, int32_t c2);
void             sheet_remove_merge_at(TallySheet *s, int32_t row, int32_t col);
const TallyMergeRange *sheet_find_merge(const TallySheet *s, int32_t row, int32_t col);

int              sheet_set_comment(TallySheet *s, int32_t row, int32_t col,
                                   const char *author, const char *text);
const TallyComment *sheet_find_comment(const TallySheet *s, int32_t row, int32_t col);

int              sheet_add_cond_rule(TallySheet *s, const TallyCondRule *rule);
uint16_t         sheet_effective_style_id(const TallySheet *s, const TallyCell *c,
                                          int32_t row, int32_t col);

int              sheet_set_image_bytes(TallySheet *s, int32_t row, int32_t col,
                                       const char *ext, const uint8_t *bytes, size_t size);
int              sheet_set_image_file(TallySheet *s, int32_t row, int32_t col, const char *path);
const TallyImage *sheet_find_image(const TallySheet *s, int32_t row, int32_t col);
void             sheet_remove_image(TallySheet *s, int32_t row, int32_t col);

/* Coordinate & date helpers */
void    col_to_label(int32_t col, char *buf, size_t buf_sz);
int32_t label_to_col(const char *label);
void    coord_to_a1(int32_t row, int32_t col, char *buf, size_t buf_sz);
int     parse_a1(const char *ref, int32_t *out_row, int32_t *out_col);
double  ymd_to_serial(int year, int month, int day);
void    serial_to_ymd(double serial, int *year, int *month, int *day);

/* Formula evaluator (formula.c) */
void wb_recalculate(TallyWorkbook *wb);

#ifdef __cplusplus
}
#endif

#endif /* TALLY_WIN32_WORKBOOK_H */
