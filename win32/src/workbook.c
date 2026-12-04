/* SPDX-License-Identifier: GPL-3.0-or-later
 * Tally Win32 — Ultra-Lightweight Spreadsheet (Windows 95 - Windows 11)
 * Copyright (C) 2026 Andrew D. Harris with the help of Gemini
 * Licensed under the GNU General Public License v3.0 or later.
 */
#include "workbook.h"

#include <ctype.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef TALLY_HAVE_STB_IMAGE
#define STB_IMAGE_IMPLEMENTATION
#define STBI_ONLY_PNG
#define STBI_ONLY_JPEG
#define STBI_ONLY_BMP
#define STBI_ONLY_GIF
#define STBI_NO_STDIO
#include "stb_image.h"
#endif

/* ============================================================================
 * 64 KB BUMP-ALLOCATED STRING ARENA (ZERO PER-CELL MALLOC HEADERS)
 * ========================================================================== */

const char *arena_strndup(TallyArena *a, const char *s, size_t n) {
    size_t need = n + 1;
    TallyArenaBlock *blk;
    char *dst;
    if (!s) return NULL;
    if (!a->head || a->head->used + need > a->head->cap) {
        size_t cap = need > TALLY_ARENA_BLOCK_SZ ? need : TALLY_ARENA_BLOCK_SZ;
        blk = (TallyArenaBlock *)malloc(sizeof(TallyArenaBlock) + cap);
        if (!blk) return NULL;
        blk->next = a->head;
        blk->used = 0;
        blk->cap = cap;
        a->head = blk;
        a->total_bytes += sizeof(TallyArenaBlock) + cap;
    }
    blk = a->head;
    dst = blk->data + blk->used;
    memcpy(dst, s, n);
    dst[n] = '\0';
    blk->used += need;
    return dst;
}

const char *arena_strdup(TallyArena *a, const char *s) {
    if (!s) return NULL;
    return arena_strndup(a, s, strlen(s));
}

void arena_free(TallyArena *a) {
    TallyArenaBlock *blk = a->head;
    while (blk) {
        TallyArenaBlock *next = blk->next;
        free(blk);
        blk = next;
    }
    a->head = NULL;
    a->total_bytes = 0;
}

/* ============================================================================
 * SPARSE SHEET & WORKBOOK LIFECYCLE
 * ========================================================================== */

static size_t hash_key(uint64_t k) {
    k ^= k >> 33;
    k *= 0xff51afd7ed558ccdULL;
    k ^= k >> 33;
    return (size_t)k;
}

static void sheet_init(TallySheet *s, const char *name) {
    memset(s, 0, sizeof(*s));
    strncpy(s->name, name ? name : "Sheet1", sizeof(s->name) - 1);
}

static void sheet_free(TallySheet *s) {
    size_t i;
    for (i = 0; i < s->image_count; ++i) {
        free(s->images[i].raw_bytes);
        free(s->images[i].dib_bgr);
    }
    free(s->images);
    free(s->slots);
    free(s->merges);
    free(s->comments);
    free(s->cond_rules);
    arena_free(&s->arena);
    memset(s, 0, sizeof(*s));
}

static int sheet_grow(TallySheet *s, size_t new_cap) {
    TallyCell *new_slots;
    size_t i, mask;

    new_slots = (TallyCell *)malloc(new_cap * sizeof(TallyCell));
    if (!new_slots) return 0;

    for (i = 0; i < new_cap; ++i) {
        new_slots[i].key = CELL_KEY_EMPTY;
        new_slots[i].num_val = 0.0;
        new_slots[i].raw = NULL;
        new_slots[i].str_val = NULL;
        new_slots[i].style_id = 0;
        new_slots[i].val_type = VAL_EMPTY;
        new_slots[i].flags = 0;
    }

    mask = new_cap - 1;
    if (s->slots) {
        for (i = 0; i < s->capacity; ++i) {
            uint64_t k = s->slots[i].key;
            if (k != CELL_KEY_EMPTY && k != CELL_KEY_TOMBSTONE) {
                size_t idx = hash_key(k) & mask;
                while (new_slots[idx].key != CELL_KEY_EMPTY) {
                    idx = (idx + 1) & mask;
                }
                new_slots[idx] = s->slots[i];
            }
        }
        free(s->slots);
    }

    s->slots = new_slots;
    s->capacity = new_cap;
    return 1;
}

void wb_init(TallyWorkbook *wb) {
    TallyStyle def_style;
    memset(wb, 0, sizeof(*wb));
    def_style.fg_rgb = COLOR_NONE;
    def_style.bg_rgb = COLOR_NONE;
    def_style.font_flags = 0;
    def_style.num_fmt = NFMT_GENERAL;
    def_style.align = ALIGN_AUTO;
    def_style.borders = 0;
    wb_intern_style(wb, &def_style); /* style_id 0 = default */
    wb_add_sheet(wb, "Sheet1");
}

void wb_free(TallyWorkbook *wb) {
    size_t i;
    for (i = 0; i < wb->sheet_count; ++i) {
        sheet_free(&wb->sheets[i]);
    }
    free(wb->sheets);
    free(wb->styles);
    memset(wb, 0, sizeof(*wb));
}

void wb_reset_blank(TallyWorkbook *wb) {
    wb_free(wb);
    wb_init(wb);
}

uint16_t wb_intern_style(TallyWorkbook *wb, const TallyStyle *st) {
    size_t i;
    if (!wb || !st) return 0;
    for (i = 0; i < wb->style_count; ++i) {
        if (memcmp(&wb->styles[i], st, sizeof(TallyStyle)) == 0) {
            return (uint16_t)i;
        }
    }
    if (wb->style_count >= 65534) return 0;
    if (wb->style_count >= wb->style_cap) {
        size_t ncap = wb->style_cap ? wb->style_cap * 2 : 32;
        TallyStyle *ns = (TallyStyle *)realloc(wb->styles, ncap * sizeof(TallyStyle));
        if (!ns) return 0;
        wb->styles = ns;
        wb->style_cap = ncap;
    }
    wb->styles[wb->style_count] = *st;
    return (uint16_t)(wb->style_count++);
}

TallyStyle wb_get_style(const TallyWorkbook *wb, uint16_t style_id) {
    TallyStyle def;
    if (wb && style_id < wb->style_count) return wb->styles[style_id];
    def.fg_rgb = COLOR_NONE;
    def.bg_rgb = COLOR_NONE;
    def.font_flags = 0;
    def.num_fmt = NFMT_GENERAL;
    def.align = ALIGN_AUTO;
    def.borders = 0;
    return def;
}

size_t wb_estimate_ram_bytes(const TallyWorkbook *wb) {
    size_t total = sizeof(TallyWorkbook) + wb->style_cap * sizeof(TallyStyle);
    size_t i;
    for (i = 0; i < wb->sheet_count; ++i) {
        const TallySheet *s = &wb->sheets[i];
        size_t j;
        total += sizeof(TallySheet);
        total += s->capacity * sizeof(TallyCell);
        total += s->arena.total_bytes;
        total += s->merge_count * sizeof(TallyMergeRange);
        total += s->comment_count * sizeof(TallyComment);
        total += s->cond_count * sizeof(TallyCondRule);
        total += s->image_count * sizeof(TallyImage);
        for (j = 0; j < s->image_count; ++j) {
            total += s->images[j].raw_size;
            if (s->images[j].dib_bgr && s->images[j].dib_w > 0 && s->images[j].dib_h > 0) {
                size_t stride = (size_t)(((s->images[j].dib_w * 3) + 3) & ~3);
                total += stride * (size_t)s->images[j].dib_h;
            }
        }
    }
    return total;
}

TallySheet *wb_add_sheet(TallyWorkbook *wb, const char *name) {
    TallySheet *grown = (TallySheet *)realloc(wb->sheets, (wb->sheet_count + 1) * sizeof(TallySheet));
    if (!grown) return NULL;
    wb->sheets = grown;
    sheet_init(&wb->sheets[wb->sheet_count], name);
    wb->sheet_count++;
    return &wb->sheets[wb->sheet_count - 1];
}

TallySheet *wb_active_sheet(TallyWorkbook *wb) {
    if (wb->sheet_count == 0) return wb_add_sheet(wb, "Sheet1");
    if (wb->active_sheet >= wb->sheet_count) wb->active_sheet = 0;
    return &wb->sheets[wb->active_sheet];
}

TallySheet *wb_find_sheet(TallyWorkbook *wb, const char *name) {
    size_t i;
    for (i = 0; i < wb->sheet_count; ++i) {
        if (_stricmp(wb->sheets[i].name, name) == 0) return &wb->sheets[i];
    }
    return NULL;
}

/* ============================================================================
 * SPARSE CELL OPERATIONS WITH NUMERIC RAW-STRING ELISION
 * ========================================================================== */

TallyCell *sheet_find(const TallySheet *s, int32_t row, int32_t col) {
    uint64_t k;
    size_t mask, idx;
    if (!s || !s->slots || s->capacity == 0 || row < 0 || col < 0) return NULL;

    k = pack_rc(row, col);
    mask = s->capacity - 1;
    idx = hash_key(k) & mask;

    while (1) {
        uint64_t sk = s->slots[idx].key;
        if (sk == k) return &s->slots[idx];
        if (sk == CELL_KEY_EMPTY) return NULL;
        idx = (idx + 1) & mask;
    }
}

static TallyCell *sheet_upsert_slot(TallySheet *s, int32_t row, int32_t col) {
    uint64_t k;
    size_t mask, idx, first_tomb = (size_t)-1;

    if (!s || row < 0 || col < 0) return NULL;

    /* Load factor <= 70% keeps 500k cells inside 2^20 slots (~33.5 MB) with O(1) lookup */
    if (s->capacity == 0) {
        if (!sheet_grow(s, 64)) return NULL;
    } else if ((s->count + 1) * 10 >= s->capacity * 7) {
        if (!sheet_grow(s, s->capacity * 2)) return NULL;
    }

    k = pack_rc(row, col);
    mask = s->capacity - 1;
    idx = hash_key(k) & mask;

    while (1) {
        uint64_t sk = s->slots[idx].key;
        if (sk == k) return &s->slots[idx];
        if (sk == CELL_KEY_TOMBSTONE && first_tomb == (size_t)-1) first_tomb = idx;
        if (sk == CELL_KEY_EMPTY) {
            size_t target = (first_tomb != (size_t)-1) ? first_tomb : idx;
            s->slots[target].key = k;
            s->slots[target].num_val = 0.0;
            s->slots[target].raw = NULL;
            s->slots[target].str_val = NULL;
            s->slots[target].style_id = 0;
            s->slots[target].val_type = VAL_EMPTY;
            s->slots[target].flags = 0;
            s->count++;
            if (row > s->max_row) s->max_row = row;
            if (col > s->max_col) s->max_col = col;
            return &s->slots[target];
        }
        idx = (idx + 1) & mask;
    }
}

TallyCell *sheet_set_number(TallySheet *s, int32_t row, int32_t col, double val) {
    TallyCell *c = sheet_upsert_slot(s, row, col);
    if (!c) return NULL;
    c->raw = NULL;     /* Numeric literal: 0 extra string bytes! */
    c->str_val = NULL;
    c->num_val = val;
    c->val_type = VAL_NUMBER;
    c->flags &= (uint8_t)(~(CELL_FLAG_EVALUATED | CELL_FLAG_VISITING));
    return c;
}

TallyCell *sheet_set_raw(TallySheet *s, int32_t row, int32_t col, const char *raw) {
    TallyCell *c;
    if (!s || row < 0 || col < 0) return NULL;
    if (!raw || raw[0] == '\0') {
        sheet_clear_cell(s, row, col);
        return NULL;
    }

    /* Fast path: elide raw string allocation for plain numbers & booleans */
    if (raw[0] != '=') {
        if (_stricmp(raw, "TRUE") == 0) {
            c = sheet_upsert_slot(s, row, col);
            if (!c) return NULL;
            c->raw = NULL;
            c->str_val = NULL;
            c->num_val = 1.0;
            c->val_type = VAL_BOOL;
            c->flags &= (uint8_t)(~(CELL_FLAG_EVALUATED | CELL_FLAG_VISITING));
            return c;
        }
        if (_stricmp(raw, "FALSE") == 0) {
            c = sheet_upsert_slot(s, row, col);
            if (!c) return NULL;
            c->raw = NULL;
            c->str_val = NULL;
            c->num_val = 0.0;
            c->val_type = VAL_BOOL;
            c->flags &= (uint8_t)(~(CELL_FLAG_EVALUATED | CELL_FLAG_VISITING));
            return c;
        }
        if ((isdigit((unsigned char)raw[0]) || raw[0] == '-' || raw[0] == '+' || raw[0] == '.')) {
            char *endp = NULL;
            double v = strtod(raw, &endp);
            if (endp && endp != raw && *endp == '\0' && isfinite(v)) {
                return sheet_set_number(s, row, col, v);
            }
        }
    }

    c = sheet_upsert_slot(s, row, col);
    if (!c) return NULL;
    c->raw = arena_strdup(&s->arena, raw);
    c->str_val = (raw[0] == '=') ? NULL : c->raw;
    c->num_val = 0.0;
    c->val_type = (raw[0] == '=') ? VAL_EMPTY : VAL_STRING;
    c->flags &= (uint8_t)(~(CELL_FLAG_EVALUATED | CELL_FLAG_VISITING));
    return c;
}

void sheet_clear_cell(TallySheet *s, int32_t row, int32_t col) {
    TallyCell *c = sheet_find(s, row, col);
    if (!c) return;
    c->raw = NULL;
    c->str_val = NULL;
    c->key = CELL_KEY_TOMBSTONE;
    c->val_type = VAL_EMPTY;
    c->style_id = 0;
    c->flags = 0;
    if (s->count > 0) s->count--;
}

void sheet_recompute_bounds(TallySheet *s) {
    size_t i;
    s->max_row = 0;
    s->max_col = 0;
    for (i = 0; i < s->capacity; ++i) {
        uint64_t k = s->slots[i].key;
        if (k != CELL_KEY_EMPTY && k != CELL_KEY_TOMBSTONE) {
            int32_t r = unpack_row(k);
            int32_t c = unpack_col(k);
            if (r > s->max_row) s->max_row = r;
            if (c > s->max_col) s->max_col = c;
        }
    }
}

void sheet_get_raw_text(const TallyCell *c, char *buf, size_t buf_sz) {
    if (!buf || buf_sz == 0) return;
    buf[0] = '\0';
    if (!c) return;
    if (c->raw) {
        strncpy(buf, c->raw, buf_sz - 1);
        buf[buf_sz - 1] = '\0';
        return;
    }
    if (c->val_type == VAL_NUMBER) {
        if (floor(c->num_val) == c->num_val && fabs(c->num_val) < 1e14) {
            _snprintf(buf, buf_sz - 1, "%.0f", c->num_val);
        } else {
            _snprintf(buf, buf_sz - 1, "%.15g", c->num_val);
        }
        buf[buf_sz - 1] = '\0';
    } else if (c->val_type == VAL_BOOL) {
        strncpy(buf, c->num_val != 0.0 ? "TRUE" : "FALSE", buf_sz - 1);
        buf[buf_sz - 1] = '\0';
    }
}

/* ============================================================================
 * MERGED CELLS, COMMENTS & CONDITIONAL FORMATTING (ZERO COST IF UNUSED)
 * ========================================================================== */

int sheet_add_merge(TallySheet *s, int32_t r1, int32_t c1, int32_t r2, int32_t c2) {
    TallyMergeRange *nm;
    size_t i;
    if (!s) return 0;
    if (r1 > r2) { int32_t t = r1; r1 = r2; r2 = t; }
    if (c1 > c2) { int32_t t = c1; c1 = c2; c2 = t; }
    if (r1 == r2 && c1 == c2) return 0;
    for (i = 0; i < s->merge_count; ++i) {
        if (s->merges[i].r1 == r1 && s->merges[i].c1 == c1 &&
            s->merges[i].r2 == r2 && s->merges[i].c2 == c2) {
            return 1;
        }
    }
    nm = (TallyMergeRange *)realloc(s->merges, (s->merge_count + 1) * sizeof(TallyMergeRange));
    if (!nm) return 0;
    s->merges = nm;
    s->merges[s->merge_count].r1 = r1;
    s->merges[s->merge_count].c1 = c1;
    s->merges[s->merge_count].r2 = r2;
    s->merges[s->merge_count].c2 = c2;
    s->merge_count++;
    return 1;
}

void sheet_remove_merge_at(TallySheet *s, int32_t row, int32_t col) {
    size_t i;
    if (!s) return;
    for (i = 0; i < s->merge_count; ++i) {
        if (row >= s->merges[i].r1 && row <= s->merges[i].r2 &&
            col >= s->merges[i].c1 && col <= s->merges[i].c2) {
            s->merges[i] = s->merges[s->merge_count - 1];
            s->merge_count--;
            return;
        }
    }
}

const TallyMergeRange *sheet_find_merge(const TallySheet *s, int32_t row, int32_t col) {
    size_t i;
    if (!s || s->merge_count == 0) return NULL;
    for (i = 0; i < s->merge_count; ++i) {
        if (row >= s->merges[i].r1 && row <= s->merges[i].r2 &&
            col >= s->merges[i].c1 && col <= s->merges[i].c2) {
            return &s->merges[i];
        }
    }
    return NULL;
}

int sheet_set_comment(TallySheet *s, int32_t row, int32_t col, const char *author, const char *text) {
    size_t i;
    TallyComment *nc;
    TallyCell *cell;
    if (!s) return 0;
    for (i = 0; i < s->comment_count; ++i) {
        if (s->comments[i].row == row && s->comments[i].col == col) {
            if (!text || text[0] == '\0') {
                s->comments[i] = s->comments[s->comment_count - 1];
                s->comment_count--;
                cell = sheet_find(s, row, col);
                if (cell) cell->flags &= (uint8_t)(~CELL_FLAG_HAS_COMMENT);
                return 1;
            }
            s->comments[i].author = arena_strdup(&s->arena, author ? author : "");
            s->comments[i].text = arena_strdup(&s->arena, text);
            return 1;
        }
    }
    if (!text || text[0] == '\0') return 1;
    nc = (TallyComment *)realloc(s->comments, (s->comment_count + 1) * sizeof(TallyComment));
    if (!nc) return 0;
    s->comments = nc;
    s->comments[s->comment_count].row = row;
    s->comments[s->comment_count].col = col;
    s->comments[s->comment_count].author = arena_strdup(&s->arena, author ? author : "");
    s->comments[s->comment_count].text = arena_strdup(&s->arena, text);
    s->comment_count++;
    cell = sheet_find(s, row, col);
    if (cell) cell->flags |= CELL_FLAG_HAS_COMMENT;
    return 1;
}

const TallyComment *sheet_find_comment(const TallySheet *s, int32_t row, int32_t col) {
    size_t i;
    if (!s || s->comment_count == 0) return NULL;
    for (i = 0; i < s->comment_count; ++i) {
        if (s->comments[i].row == row && s->comments[i].col == col) {
            return &s->comments[i];
        }
    }
    return NULL;
}

int sheet_add_cond_rule(TallySheet *s, const TallyCondRule *rule) {
    TallyCondRule *nr;
    if (!s || !rule) return 0;
    nr = (TallyCondRule *)realloc(s->cond_rules, (s->cond_count + 1) * sizeof(TallyCondRule));
    if (!nr) return 0;
    s->cond_rules = nr;
    s->cond_rules[s->cond_count] = *rule;
    if (rule->text_match) {
        s->cond_rules[s->cond_count].text_match = arena_strdup(&s->arena, rule->text_match);
    }
    s->cond_count++;
    return 1;
}

uint16_t sheet_effective_style_id(const TallySheet *s, const TallyCell *c, int32_t row, int32_t col) {
    uint16_t sid = c ? c->style_id : 0;
    size_t i;
    if (!s || !c || s->cond_count == 0) return sid;
    for (i = 0; i < s->cond_count; ++i) {
        const TallyCondRule *r = &s->cond_rules[i];
        int matched = 0;
        if (row < r->r1 || row > r->r2 || col < r->c1 || col > r->c2) continue;
        if (r->op == COND_CONTAINS && c->val_type == VAL_STRING && c->str_val && r->text_match) {
            matched = (strstr(c->str_val, r->text_match) != NULL);
        } else if (c->val_type == VAL_NUMBER) {
            double v = c->num_val;
            switch (r->op) {
                case COND_GT:      matched = (v > r->val1); break;
                case COND_LT:      matched = (v < r->val1); break;
                case COND_GE:      matched = (v >= r->val1); break;
                case COND_LE:      matched = (v <= r->val1); break;
                case COND_EQ:      matched = (fabs(v - r->val1) < 1e-9); break;
                case COND_NE:      matched = (fabs(v - r->val1) >= 1e-9); break;
                case COND_BETWEEN: matched = (v >= r->val1 && v <= r->val2); break;
                default: break;
            }
        }
        if (matched) return r->style_id;
    }
    return sid;
}

/* ============================================================================
 * SPARSE IN-CELL IMAGES (NATIVE WIN95-11 DIB + OPTIONAL STB_IMAGE PNG/JPG/GIF)
 * Zero web engine, zero GDI+, zero extra bytes on TallyCell.
 * Decoded thumbnails are capped at 256x256 (~192 KB max) to stay ultra-low RAM.
 * ========================================================================== */

static uint32_t rd_u32le(const uint8_t *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}
static uint16_t rd_u16le(const uint8_t *p) {
    return (uint16_t)p[0] | ((uint16_t)p[1] << 8);
}

static void build_thumbnail_dib(const uint8_t *src, int sw, int sh, int src_bgr, int src_bottom_up, int src_bpp,
                                int src_stride, uint8_t **out_dib, int *out_w, int *out_h) {
    int dw = sw, dh = sh, y, x, dst_stride;
    uint8_t *dst;
    if (sw <= 0 || sh <= 0) return;
    if (dw > 256 || dh > 256) {
        if (dw >= dh) { dh = (dh * 256) / dw; dw = 256; }
        else          { dw = (dw * 256) / dh; dh = 256; }
        if (dw < 1) dw = 1;
        if (dh < 1) dh = 1;
    }
    dst_stride = ((dw * 3) + 3) & ~3;
    dst = (uint8_t *)calloc((size_t)dst_stride, (size_t)dh);
    if (!dst) return;

    for (y = 0; y < dh; ++y) {
        int sy = (y * sh) / dh;
        int src_row = src_bottom_up ? (sh - 1 - sy) : sy;
        const uint8_t *sp = src + (size_t)src_row * (size_t)src_stride;
        uint8_t *dp = dst + (size_t)(dh - 1 - y) * (size_t)dst_stride; /* Bottom-up Win32 DIB */
        for (x = 0; x < dw; ++x) {
            int sx = (x * sw) / dw;
            const uint8_t *px = sp + (size_t)sx * (size_t)src_bpp;
            if (src_bgr) {
                dp[x * 3 + 0] = px[0];
                dp[x * 3 + 1] = px[1];
                dp[x * 3 + 2] = px[2];
            } else {
                dp[x * 3 + 0] = px[2]; /* R -> B */
                dp[x * 3 + 1] = px[1]; /* G -> G */
                dp[x * 3 + 2] = px[0]; /* B -> R */
            }
        }
    }
    *out_dib = dst;
    *out_w = dw;
    *out_h = dh;
}

static void decode_image_to_dib(const uint8_t *bytes, size_t size, uint8_t **out_dib, int *out_w, int *out_h) {
    *out_dib = NULL; *out_w = 0; *out_h = 0;
    if (!bytes || size < 16) return;

    /* 1. Built-in zero-dependency 24-bit / 32-bit uncompressed BMP decoder (Win95-11 native) */
    if (size >= 54 && bytes[0] == 'B' && bytes[1] == 'M') {
        uint32_t pix_off = rd_u32le(bytes + 10);
        int32_t w = (int32_t)rd_u32le(bytes + 18);
        int32_t h = (int32_t)rd_u32le(bytes + 22);
        uint16_t bpp = rd_u16le(bytes + 28);
        uint32_t comp = rd_u32le(bytes + 30);
        int bottom_up = 1;
        if (h < 0) { bottom_up = 0; h = -h; }
        if (comp == 0 && (bpp == 24 || bpp == 32) && w > 0 && h > 0 && w <= 8192 && h <= 8192) {
            int bytes_pp = bpp / 8;
            int stride = ((w * bytes_pp) + 3) & ~3;
            if ((size_t)pix_off + (size_t)stride * (size_t)h <= size) {
                build_thumbnail_dib(bytes + pix_off, w, h, 1, bottom_up, bytes_pp, stride, out_dib, out_w, out_h);
                return;
            }
        }
    }

#ifdef TALLY_HAVE_STB_IMAGE
    /* 2. Single-header stb_image.h for PNG / JPEG / GIF (~45 KB code, zero web engine) */
    {
        int w = 0, h = 0, comp = 0;
        unsigned char *rgba = stbi_load_from_memory(bytes, (int)size, &w, &h, &comp, 3);
        if (rgba) {
            build_thumbnail_dib(rgba, w, h, 0, 0, 3, w * 3, out_dib, out_w, out_h);
            stbi_image_free(rgba);
        }
    }
#endif
}

int sheet_set_image_bytes(TallySheet *s, int32_t row, int32_t col,
                          const char *ext, const uint8_t *bytes, size_t size) {
    size_t i;
    uint8_t *copy;
    TallyImage *slot = NULL;
    if (!s || !bytes || size == 0 || row < 0 || col < 0) return 0;

    copy = (uint8_t *)malloc(size);
    if (!copy) return 0;
    memcpy(copy, bytes, size);

    for (i = 0; i < s->image_count; ++i) {
        if (s->images[i].row == row && s->images[i].col == col) {
            free(s->images[i].raw_bytes);
            free(s->images[i].dib_bgr);
            slot = &s->images[i];
            break;
        }
    }
    if (!slot) {
        TallyImage *ni = (TallyImage *)realloc(s->images, (s->image_count + 1) * sizeof(TallyImage));
        if (!ni) { free(copy); return 0; }
        s->images = ni;
        slot = &s->images[s->image_count++];
        memset(slot, 0, sizeof(*slot));
    }

    slot->row = row;
    slot->col = col;
    strncpy(slot->ext, ext && ext[0] ? ext : "png", sizeof(slot->ext) - 1);
    slot->ext[sizeof(slot->ext) - 1] = '\0';
    slot->raw_bytes = copy;
    slot->raw_size = size;
    decode_image_to_dib(copy, size, &slot->dib_bgr, &slot->dib_w, &slot->dib_h);
    if (row > s->max_row) s->max_row = row;
    if (col > s->max_col) s->max_col = col;
    return 1;
}

int sheet_set_image_file(TallySheet *s, int32_t row, int32_t col, const char *path) {
    FILE *fp;
    long fsz;
    uint8_t *buf;
    const char *dot;
    char ext[8] = "png";
    int ok;
    if (!s || !path) return 0;
    fp = fopen(path, "rb");
    if (!fp) return 0;
    fseek(fp, 0, SEEK_END);
    fsz = ftell(fp);
    fseek(fp, 0, SEEK_SET);
    if (fsz <= 0 || fsz > 16 * 1024 * 1024) { fclose(fp); return 0; }
    buf = (uint8_t *)malloc((size_t)fsz);
    if (!buf) { fclose(fp); return 0; }
    if (fread(buf, 1, (size_t)fsz, fp) != (size_t)fsz) { free(buf); fclose(fp); return 0; }
    fclose(fp);
    dot = strrchr(path, '.');
    if (dot && dot[1]) {
        size_t k;
        for (k = 0; k < sizeof(ext) - 1 && dot[1 + k]; ++k) {
            ext[k] = (char)tolower((unsigned char)dot[1 + k]);
        }
        ext[k] = '\0';
    }
    ok = sheet_set_image_bytes(s, row, col, ext, buf, (size_t)fsz);
    free(buf);
    return ok;
}

const TallyImage *sheet_find_image(const TallySheet *s, int32_t row, int32_t col) {
    size_t i;
    if (!s || s->image_count == 0) return NULL;
    for (i = 0; i < s->image_count; ++i) {
        if (s->images[i].row == row && s->images[i].col == col) return &s->images[i];
    }
    return NULL;
}

void sheet_remove_image(TallySheet *s, int32_t row, int32_t col) {
    size_t i;
    if (!s) return;
    for (i = 0; i < s->image_count; ++i) {
        if (s->images[i].row == row && s->images[i].col == col) {
            free(s->images[i].raw_bytes);
            free(s->images[i].dib_bgr);
            s->images[i] = s->images[s->image_count - 1];
            s->image_count--;
            return;
        }
    }
}

/* ============================================================================
 * DISPLAY FORMATTING, COORDINATES & EXCEL/GNUMERIC SERIAL DATES
 * ========================================================================== */

double ymd_to_serial(int year, int month, int day) {
    /* Howard Hinnant civil-from-days algorithm anchored to 1899-12-30 (Excel/Gnumeric epoch) */
    int y = year - (month <= 2);
    int era = (y >= 0 ? y : y - 399) / 400;
    unsigned yoe = (unsigned)(y - era * 400);
    unsigned doy = (153 * (unsigned)(month + (month > 2 ? -3 : 9)) + 2) / 5 + (unsigned)day - 1;
    unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    long days_since_1970 = era * 146097L + (long)doe - 719468L;
    return (double)(days_since_1970 + 25569L);
}

void serial_to_ymd(double serial, int *year, int *month, int *day) {
    long z = (long)floor(serial) - 25569L + 719468L;
    long era = (z >= 0 ? z : z - 146096L) / 146097L;
    unsigned doe = (unsigned)(z - era * 146097L);
    unsigned yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    int y = (int)yoe + (int)era * 400;
    unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    unsigned mp = (5 * doy + 2) / 153;
    unsigned d = doy - (153 * mp + 2) / 5 + 1;
    unsigned m = mp + (mp < 10 ? 3 : -9);
    y += (m <= 2);
    if (year)  *year = y;
    if (month) *month = (int)m;
    if (day)   *day = (int)d;
}

void sheet_format_display(const TallyWorkbook *wb, const TallySheet *s,
                          int32_t row, int32_t col, char *buf, size_t buf_sz) {
    const TallyCell *c = sheet_find(s, row, col);
    TallyStyle st;
    if (!buf || buf_sz == 0) return;
    buf[0] = '\0';
    if (!c) return;

    st = wb_get_style(wb, sheet_effective_style_id(s, c, row, col));

    switch (c->val_type) {
        case VAL_ERROR:
        case VAL_STRING:
            if (c->str_val) {
                strncpy(buf, c->str_val, buf_sz - 1);
                buf[buf_sz - 1] = '\0';
            }
            break;
        case VAL_BOOL:
            strncpy(buf, c->num_val != 0.0 ? "TRUE" : "FALSE", buf_sz - 1);
            buf[buf_sz - 1] = '\0';
            break;
        case VAL_NUMBER:
            switch (st.num_fmt) {
                case NFMT_CURRENCY:
                    _snprintf(buf, buf_sz - 1, "$%.2f", c->num_val);
                    break;
                case NFMT_PERCENT:
                    _snprintf(buf, buf_sz - 1, "%.1f%%", c->num_val * 100.0);
                    break;
                case NFMT_INTEGER:
                    _snprintf(buf, buf_sz - 1, "%.0f", floor(c->num_val + 0.5));
                    break;
                case NFMT_NUMBER:
                    _snprintf(buf, buf_sz - 1, "%.2f", c->num_val);
                    break;
                case NFMT_DATE: {
                    int y, m, d;
                    serial_to_ymd(c->num_val, &y, &m, &d);
                    _snprintf(buf, buf_sz - 1, "%04d-%02d-%02d", y, m, d);
                    break;
                }
                case NFMT_GENERAL:
                default:
                    if (floor(c->num_val) == c->num_val && fabs(c->num_val) < 1e12) {
                        _snprintf(buf, buf_sz - 1, "%.0f", c->num_val);
                    } else {
                        _snprintf(buf, buf_sz - 1, "%.6g", c->num_val);
                    }
                    break;
            }
            buf[buf_sz - 1] = '\0';
            break;
        default:
            break;
    }
}

void col_to_label(int32_t col, char *buf, size_t buf_sz) {
    char tmp[16];
    int len = 0, i;
    int32_t n = col;
    while (n >= 0 && len < 15) {
        tmp[len++] = (char)('A' + (n % 26));
        n = (n / 26) - 1;
    }
    if ((size_t)len >= buf_sz) len = (int)buf_sz - 1;
    for (i = 0; i < len; ++i) buf[i] = tmp[len - 1 - i];
    buf[len] = '\0';
}

int32_t label_to_col(const char *label) {
    int32_t col = 0;
    while (*label) {
        if (*label != '$') {
            int ch = toupper((unsigned char)*label);
            if (ch < 'A' || ch > 'Z') return -1;
            col = col * 26 + (ch - 'A' + 1);
        }
        label++;
    }
    return col - 1;
}

void coord_to_a1(int32_t row, int32_t col, char *buf, size_t buf_sz) {
    char clbl[16];
    col_to_label(col, clbl, sizeof(clbl));
    _snprintf(buf, buf_sz - 1, "%s%d", clbl, (int)(row + 1));
    buf[buf_sz - 1] = '\0';
}

int parse_a1(const char *ref, int32_t *out_row, int32_t *out_col) {
    char letters[8];
    int li = 0;
    long rnum;
    char *endp;
    if (!ref) return 0;
    if (*ref == '$') ref++;
    while (isalpha((unsigned char)*ref) && li < 7) {
        letters[li++] = *ref++;
    }
    letters[li] = '\0';
    if (li == 0) return 0;
    if (*ref == '$') ref++;
    if (!isdigit((unsigned char)*ref)) return 0;
    rnum = strtol(ref, &endp, 10);
    if (*endp != '\0' || rnum < 1) return 0;
    *out_col = label_to_col(letters);
    *out_row = (int32_t)(rnum - 1);
    return (*out_col >= 0 && *out_row >= 0);
}
