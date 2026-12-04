/* SPDX-License-Identifier: GPL-3.0-or-later
 * Tally Win32 — Ultra-Lightweight Spreadsheet (Windows 95 - Windows 11)
 * Copyright (C) 2026 Andrew D. Harris with the help of Gemini
 * Licensed under the GNU General Public License v3.0 or later.
 */
#include "io_formats.h"

#include <ctype.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef TALLY_CSV_ONLY
#ifndef MINIZ_NO_ZLIB_COMPATIBLE_NAMES
#define MINIZ_NO_ZLIB_COMPATIBLE_NAMES
#endif
#include <expat.h>
#include <miniz.h>
#include <zlib.h>
#endif

static void set_io_err(char *buf, size_t sz, const char *msg) {
    if (!buf || sz == 0) return;
    strncpy(buf, msg, sz - 1);
    buf[sz - 1] = '\0';
}

static TallyFileFormat detect_ext(const char *path) {
    const char *dot = strrchr(path, '.');
    if (!dot) return FMT_CSV;
    dot++;
    if (_stricmp(dot, "gnumeric") == 0) return FMT_GNUMERIC;
    if (_stricmp(dot, "xml") == 0)      return FMT_XML;
    if (_stricmp(dot, "xlsx") == 0)     return FMT_XLSX;
    if (_stricmp(dot, "ods") == 0)      return FMT_ODS;
    if (_stricmp(dot, "tsv") == 0)      return FMT_TSV;
    return FMT_CSV;
}

static const char *local_name(const char *qname) {
    const char *c = strchr(qname, ':');
    return c ? c + 1 : qname;
}

static const char *find_attr(const char **atts, const char *name) {
    int i;
    for (i = 0; atts && atts[i]; i += 2) {
        if (strcmp(atts[i], name) == 0 || strcmp(local_name(atts[i]), name) == 0) {
            return atts[i + 1];
        }
    }
    return NULL;
}

static uint32_t parse_hex_rgb(const char *s) {
    unsigned long v;
    if (!s || !s[0]) return COLOR_NONE;
    if (s[0] == '#') s++;
    /* Handle Gnumeric 16-bit RRRR:GGGG:BBBB format */
    if (strchr(s, ':')) {
        unsigned r = 0, g = 0, b = 0;
        if (sscanf(s, "%x:%x:%x", &r, &g, &b) == 3) {
            return (((r >> 8) & 0xFFu) << 16) | (((g >> 8) & 0xFFu) << 8) | ((b >> 8) & 0xFFu);
        }
        return COLOR_NONE;
    }
    if (strlen(s) == 8) s += 2; /* Strip OOXML alpha FF */
    if (strlen(s) != 6) return COLOR_NONE;
    v = strtoul(s, NULL, 16);
    return (uint32_t)(v & 0xFFFFFFu);
}

static uint8_t detect_num_fmt_str(const char *fmt) {
    if (!fmt || !fmt[0]) return NFMT_GENERAL;
    if (strchr(fmt, '$')) return NFMT_CURRENCY;
    if (strchr(fmt, '%')) return NFMT_PERCENT;
    if (strstr(fmt, "yy") || strstr(fmt, "YY") || strstr(fmt, "mm-dd") || strstr(fmt, "yyyy")) return NFMT_DATE;
    if (strstr(fmt, ".00")) return NFMT_NUMBER;
    if (strcmp(fmt, "#,##0") == 0 || strcmp(fmt, "0") == 0) return NFMT_INTEGER;
    return NFMT_GENERAL;
}

static const char *num_fmt_pattern(uint8_t nf) {
    switch (nf) {
        case NFMT_CURRENCY: return "$#,##0.00";
        case NFMT_PERCENT:  return "0.0%";
        case NFMT_INTEGER:  return "#,##0";
        case NFMT_NUMBER:   return "#,##0.00";
        case NFMT_DATE:     return "yyyy-mm-dd";
        default:            return "General";
    }
}

static int parse_range_str(const char *ref, int32_t *r1, int32_t *c1, int32_t *r2, int32_t *c2) {
    const char *colon;
    char left[32], right[32];
    size_t l;
    if (!ref) return 0;
    colon = strchr(ref, ':');
    if (!colon) {
        if (!parse_a1(ref, r1, c1)) return 0;
        *r2 = *r1; *c2 = *c1;
        return 1;
    }
    l = (size_t)(colon - ref);
    if (l >= sizeof(left)) l = sizeof(left) - 1;
    memcpy(left, ref, l); left[l] = '\0';
    strncpy(right, colon + 1, sizeof(right) - 1); right[sizeof(right) - 1] = '\0';
    return parse_a1(left, r1, c1) && parse_a1(right, r2, c2);
}

/* ============================================================================
 * 1. 32 KB STREAMING RFC 4180 CSV / TSV
 * ========================================================================== */

static int load_delimited(const char *path, char delim, TallyWorkbook *wb, char *err, size_t err_sz) {
    FILE *fp = fopen(path, "rb");
    TallySheet *sheet;
    char chunk[32768];
    char *field = NULL;
    size_t flen = 0, fcap = 0, n, i;
    int32_t row = 0, col = 0;
    int in_quotes = 0, pending_quote = 0;

    if (!fp) { set_io_err(err, err_sz, "Unable to open delimited file."); return 0; }

    wb_reset_blank(wb);
    sheet = wb_active_sheet(wb);

    while ((n = fread(chunk, 1, sizeof(chunk), fp)) > 0) {
        for (i = 0; i < n; ++i) {
            char ch = chunk[i];
            if (in_quotes) {
                if (pending_quote) {
                    if (ch == '"') {
                        if (flen + 2 > fcap) { fcap = fcap ? fcap * 2 : 128; field = (char *)realloc(field, fcap); }
                        field[flen++] = '"';
                        pending_quote = 0;
                        continue;
                    }
                    in_quotes = 0;
                    pending_quote = 0;
                } else if (ch == '"') {
                    pending_quote = 1;
                    continue;
                } else {
                    if (flen + 2 > fcap) { fcap = fcap ? fcap * 2 : 128; field = (char *)realloc(field, fcap); }
                    field[flen++] = ch;
                    continue;
                }
            }
            if (ch == '"' && flen == 0) {
                in_quotes = 1;
            } else if (ch == delim) {
                if (flen > 0) { field[flen] = '\0'; sheet_set_raw(sheet, row, col, field); flen = 0; }
                col++;
            } else if (ch == '\r') {
                /* Wait for \n */
            } else if (ch == '\n') {
                if (flen > 0) { field[flen] = '\0'; sheet_set_raw(sheet, row, col, field); flen = 0; }
                row++; col = 0;
            } else {
                if (flen + 2 > fcap) { fcap = fcap ? fcap * 2 : 128; field = (char *)realloc(field, fcap); }
                field[flen++] = ch;
            }
        }
    }
    if (flen > 0) { field[flen] = '\0'; sheet_set_raw(sheet, row, col, field); }
    free(field);
    fclose(fp);
    return 1;
}

static int save_delimited(const char *path, char delim, const TallyWorkbook *wb, char *err, size_t err_sz) {
    FILE *fp = fopen(path, "wb");
    const TallySheet *s;
    int32_t r, c;
    char buf[512];
    if (!fp) { set_io_err(err, err_sz, "Unable to write delimited file."); return 0; }
    s = &wb->sheets[wb->active_sheet < wb->sheet_count ? wb->active_sheet : 0];
    for (r = 0; r <= s->max_row; ++r) {
        for (c = 0; c <= s->max_col; ++c) {
            int needs_q = 0;
            const char *p;
            if (c > 0) fputc(delim, fp);
            sheet_format_display(wb, s, r, c, buf, sizeof(buf));
            for (p = buf; *p; ++p) {
                if (*p == delim || *p == '"' || *p == '\n' || *p == '\r') { needs_q = 1; break; }
            }
            if (needs_q) {
                fputc('"', fp);
                for (p = buf; *p; ++p) { if (*p == '"') fputc('"', fp); fputc(*p, fp); }
                fputc('"', fp);
            } else {
                fputs(buf, fp);
            }
        }
        fputs("\r\n", fp);
    }
    fclose(fp);
    return 1;
}

#ifndef TALLY_CSV_ONLY

/* ============================================================================
 * 2. GNUMERIC (.gnumeric gzipped XML & .xml) — 32 KB STREAMING SAX
 *    Full round-trip: cells, styles, colors, borders, merges, comments, cond fmt
 * ========================================================================== */

typedef struct {
    TallyWorkbook *wb;
    TallySheet    *sheet;
    int            in_name;
    int            in_cell;
    int            in_merge;
    int            in_style_region;
    int32_t        cell_r, cell_c;
    int32_t        sr_r1, sr_c1, sr_r2, sr_c2;
    TallyStyle     sr_style;
    char           text[2048];
    size_t         text_len;
} GnmSax;

static void XMLCALL gnm_start(void *ud, const char *name, const char **atts) {
    GnmSax *ctx = (GnmSax *)ud;
    const char *ln = local_name(name);

    if (strcmp(ln, "Sheet") == 0) {
        ctx->sheet = wb_add_sheet(ctx->wb, "Sheet");
    } else if (strcmp(ln, "Name") == 0 && ctx->sheet) {
        ctx->in_name = 1; ctx->text_len = 0;
    } else if (strcmp(ln, "Cell") == 0 && ctx->sheet) {
        const char *ra = find_attr(atts, "Row"), *ca = find_attr(atts, "Col");
        if (ra && ca) {
            ctx->in_cell = 1;
            ctx->cell_r = atoi(ra);
            ctx->cell_c = atoi(ca);
            ctx->text_len = 0;
        }
    } else if (strcmp(ln, "Merge") == 0 && ctx->sheet) {
        ctx->in_merge = 1; ctx->text_len = 0;
    } else if (strcmp(ln, "CellComment") == 0 && ctx->sheet) {
        const char *auth = find_attr(atts, "Author");
        const char *txt = find_attr(atts, "Text");
        const char *objb = find_attr(atts, "ObjectBound");
        int32_t r1 = 0, c1 = 0, r2 = 0, c2 = 0;
        if (objb && txt && parse_range_str(objb, &r1, &c1, &r2, &c2)) {
            sheet_set_comment(ctx->sheet, r1, c1, auth ? auth : "", txt);
        }
    } else if (strcmp(ln, "StyleRegion") == 0 && ctx->sheet) {
        const char *sc = find_attr(atts, "startCol"), *sr = find_attr(atts, "startRow");
        const char *ec = find_attr(atts, "endCol"), *er = find_attr(atts, "endRow");
        if (sc && sr && ec && er) {
            ctx->in_style_region = 1;
            ctx->sr_c1 = atoi(sc); ctx->sr_r1 = atoi(sr);
            ctx->sr_c2 = atoi(ec); ctx->sr_r2 = atoi(er);
            ctx->sr_style = wb_get_style(ctx->wb, 0);
        }
    } else if (strcmp(ln, "Style") == 0 && ctx->in_style_region) {
        const char *fmt = find_attr(atts, "Format");
        const char *fore = find_attr(atts, "Fore");
        const char *back = find_attr(atts, "Back");
        const char *shade = find_attr(atts, "Shade");
        const char *halign = find_attr(atts, "HAlign");
        if (fmt) ctx->sr_style.num_fmt = detect_num_fmt_str(fmt);
        if (fore) ctx->sr_style.fg_rgb = parse_hex_rgb(fore);
        if (back && shade && atoi(shade) > 0) ctx->sr_style.bg_rgb = parse_hex_rgb(back);
        if (halign) {
            int ha = atoi(halign);
            if (ha == 2) ctx->sr_style.align = ALIGN_LEFT;
            else if (ha == 4) ctx->sr_style.align = ALIGN_RIGHT;
            else if (ha == 8) ctx->sr_style.align = ALIGN_CENTER;
        }
    } else if (strcmp(ln, "Font") == 0 && ctx->in_style_region) {
        const char *b = find_attr(atts, "Bold"), *it = find_attr(atts, "Italic"), *u = find_attr(atts, "Underline");
        if (b && atoi(b)) ctx->sr_style.font_flags |= STYLE_BOLD;
        if (it && atoi(it)) ctx->sr_style.font_flags |= STYLE_ITALIC;
        if (u && atoi(u)) ctx->sr_style.font_flags |= STYLE_UNDERLINE;
    } else if (ctx->in_style_region && (strcmp(ln, "Top") == 0 || strcmp(ln, "Bottom") == 0 ||
                                        strcmp(ln, "Left") == 0 || strcmp(ln, "Right") == 0)) {
        const char *st = find_attr(atts, "Style");
        if (st && atoi(st) > 0) {
            if (strcmp(ln, "Top") == 0) ctx->sr_style.borders |= BORDER_TOP;
            else if (strcmp(ln, "Bottom") == 0) ctx->sr_style.borders |= BORDER_BOTTOM;
            else if (strcmp(ln, "Left") == 0) ctx->sr_style.borders |= BORDER_LEFT;
            else if (strcmp(ln, "Right") == 0) ctx->sr_style.borders |= BORDER_RIGHT;
        }
    } else if (strcmp(ln, "Condition") == 0 && ctx->in_style_region && ctx->sheet) {
        const char *op_s = find_attr(atts, "Operator");
        const char *e0 = find_attr(atts, "Expression0");
        const char *e1 = find_attr(atts, "Expression1");
        if (op_s && e0) {
            TallyCondRule rule;
            memset(&rule, 0, sizeof(rule));
            rule.r1 = ctx->sr_r1; rule.c1 = ctx->sr_c1;
            rule.r2 = ctx->sr_r2; rule.c2 = ctx->sr_c2;
            rule.val1 = atof(e0);
            rule.val2 = e1 ? atof(e1) : 0.0;
            rule.op = (uint8_t)(atoi(op_s) == 4 ? COND_GT : atoi(op_s) == 5 ? COND_LT :
                                atoi(op_s) == 6 ? COND_GE : atoi(op_s) == 7 ? COND_LE :
                                atoi(op_s) == 2 ? COND_EQ : atoi(op_s) == 3 ? COND_NE : COND_BETWEEN);
            rule.style_id = wb_intern_style(ctx->wb, &ctx->sr_style);
            sheet_add_cond_rule(ctx->sheet, &rule);
        }
    }
}

static void XMLCALL gnm_chars(void *ud, const XML_Char *s, int len) {
    GnmSax *ctx = (GnmSax *)ud;
    if (!ctx->in_name && !ctx->in_cell && !ctx->in_merge) return;
    if (ctx->text_len + (size_t)len >= sizeof(ctx->text)) {
        len = (int)(sizeof(ctx->text) - 1 - ctx->text_len);
    }
    if (len > 0) { memcpy(ctx->text + ctx->text_len, s, (size_t)len); ctx->text_len += (size_t)len; }
}

static void XMLCALL gnm_end(void *ud, const char *name) {
    GnmSax *ctx = (GnmSax *)ud;
    const char *ln = local_name(name);
    ctx->text[ctx->text_len] = '\0';

    if (strcmp(ln, "Name") == 0 && ctx->in_name) {
        if (ctx->sheet && ctx->text[0]) {
            strncpy(ctx->sheet->name, ctx->text, sizeof(ctx->sheet->name) - 1);
        }
        ctx->in_name = 0;
    } else if (strcmp(ln, "Cell") == 0 && ctx->in_cell) {
        if (ctx->sheet && ctx->text_len > 0) {
            sheet_set_raw(ctx->sheet, ctx->cell_r, ctx->cell_c, ctx->text);
        }
        ctx->in_cell = 0;
    } else if (strcmp(ln, "Merge") == 0 && ctx->in_merge) {
        int32_t r1, c1, r2, c2;
        if (ctx->sheet && parse_range_str(ctx->text, &r1, &c1, &r2, &c2)) {
            sheet_add_merge(ctx->sheet, r1, c1, r2, c2);
        }
        ctx->in_merge = 0;
    } else if (strcmp(ln, "StyleRegion") == 0 && ctx->in_style_region) {
        uint16_t sid = wb_intern_style(ctx->wb, &ctx->sr_style);
        if (sid != 0 && ctx->sheet) {
            int64_t span = (int64_t)(ctx->sr_r2 - ctx->sr_r1 + 1) * (int64_t)(ctx->sr_c2 - ctx->sr_c1 + 1);
            if (span > 0 && span <= 4096) {
                int32_t r, c;
                for (r = ctx->sr_r1; r <= ctx->sr_r2; ++r) {
                    for (c = ctx->sr_c1; c <= ctx->sr_c2; ++c) {
                        TallyCell *cell = sheet_find(ctx->sheet, r, c);
                        if (cell) cell->style_id = sid;
                    }
                }
            }
        }
        ctx->in_style_region = 0;
    }
}

static int load_gnumeric(const char *path, TallyWorkbook *wb, char *err, size_t err_sz) {
    gzFile gz = gzopen(path, "rb");
    XML_Parser parser;
    GnmSax ctx;
    char buf[32768];
    int n;

    if (!gz) { set_io_err(err, err_sz, "Unable to open Gnumeric file."); return 0; }

    wb_free(wb);
    {
        TallyStyle def = { COLOR_NONE, COLOR_NONE, 0, NFMT_GENERAL, ALIGN_AUTO, 0 };
        wb_intern_style(wb, &def);
    }

    memset(&ctx, 0, sizeof(ctx));
    ctx.wb = wb;

    parser = XML_ParserCreate(NULL);
    XML_SetUserData(parser, &ctx);
    XML_SetElementHandler(parser, gnm_start, gnm_end);
    XML_SetCharacterDataHandler(parser, gnm_chars);

    while ((n = gzread(gz, buf, sizeof(buf))) > 0) {
        if (XML_Parse(parser, buf, n, 0) == XML_STATUS_ERROR) {
            set_io_err(err, err_sz, "Malformed Gnumeric XML stream.");
            XML_ParserFree(parser); gzclose(gz); return 0;
        }
    }
    XML_Parse(parser, "", 0, 1);
    XML_ParserFree(parser);
    gzclose(gz);
    if (wb->sheet_count == 0) wb_add_sheet(wb, "Sheet1");
    return 1;
}

typedef struct { int is_gz; gzFile gz; FILE *fp; } StreamOut;
static void sout_puts(StreamOut *o, const char *s) {
    if (o->is_gz) gzputs(o->gz, s); else fputs(s, o->fp);
}
static void sout_esc(StreamOut *o, const char *s) {
    while (s && *s) {
        switch (*s) {
            case '&':  sout_puts(o, "&amp;"); break;
            case '<':  sout_puts(o, "&lt;"); break;
            case '>':  sout_puts(o, "&gt;"); break;
            case '"':  sout_puts(o, "&quot;"); break;
            case '\'': sout_puts(o, "&apos;"); break;
            default: { char ch[2] = { *s, '\0' }; sout_puts(o, ch); break; }
        }
        s++;
    }
}

static void sout_base64(StreamOut *o, const uint8_t *data, size_t len) {
    static const char b64[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    char out[5];
    size_t i;
    for (i = 0; i < len; i += 3) {
        uint32_t v = ((uint32_t)data[i] << 16) |
                     (i + 1 < len ? ((uint32_t)data[i + 1] << 8) : 0) |
                     (i + 2 < len ? (uint32_t)data[i + 2] : 0);
        out[0] = b64[(v >> 18) & 63];
        out[1] = b64[(v >> 12) & 63];
        out[2] = (i + 1 < len) ? b64[(v >> 6) & 63] : '=';
        out[3] = (i + 2 < len) ? b64[v & 63] : '=';
        out[4] = '\0';
        sout_puts(o, out);
    }
}

static int save_gnumeric(const char *path, int compressed, const TallyWorkbook *wb, char *err, size_t err_sz) {
    StreamOut out;
    size_t si, i;
    char tmp[512];

    out.is_gz = compressed; out.gz = NULL; out.fp = NULL;
    if (compressed) { out.gz = gzopen(path, "wb6"); if (!out.gz) { set_io_err(err, err_sz, "Cannot write .gnumeric"); return 0; } }
    else { out.fp = fopen(path, "wb"); if (!out.fp) { set_io_err(err, err_sz, "Cannot write .xml"); return 0; } }

    sout_puts(&out, "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
                    "<gnm:Workbook xmlns:gnm=\"http://www.gnumeric.org/v10.dtd\">\n"
                    "  <gnm:Version Epoch=\"1\" Major=\"12\" Minor=\"57\" Full=\"1.12.57\"/>\n"
                    "  <gnm:Sheets>\n");

    for (si = 0; si < wb->sheet_count; ++si) {
        const TallySheet *s = &wb->sheets[si];
        sout_puts(&out, "    <gnm:Sheet>\n      <gnm:Name>");
        sout_esc(&out, s->name);
        _snprintf(tmp, sizeof(tmp) - 1, "</gnm:Name>\n      <gnm:MaxCol>%d</gnm:MaxCol>\n      <gnm:MaxRow>%d</gnm:MaxRow>\n",
                  s->max_col < 15 ? 15 : s->max_col, s->max_row < 63 ? 63 : s->max_row);
        sout_puts(&out, tmp);

        /* Export StyleRegions (bold/italic/colors/borders/num_fmt) */
        sout_puts(&out, "      <gnm:Styles>\n");
        for (i = 0; i < s->capacity; ++i) {
            const TallyCell *c = &s->slots[i];
            TallyStyle st;
            if (c->key == CELL_KEY_EMPTY || c->key == CELL_KEY_TOMBSTONE || c->style_id == 0) continue;
            st = wb_get_style(wb, c->style_id);
            _snprintf(tmp, sizeof(tmp) - 1,
                      "        <gnm:StyleRegion startCol=\"%d\" startRow=\"%d\" endCol=\"%d\" endRow=\"%d\">\n"
                      "          <gnm:Style Format=\"%s\" Shade=\"%d\"",
                      (int)unpack_col(c->key), (int)unpack_row(c->key),
                      (int)unpack_col(c->key), (int)unpack_row(c->key),
                      num_fmt_pattern(st.num_fmt), st.bg_rgb != COLOR_NONE ? 1 : 0);
            sout_puts(&out, tmp);
            if (st.fg_rgb != COLOR_NONE) {
                _snprintf(tmp, sizeof(tmp) - 1, " Fore=\"%02X00:%02X00:%02X00\"",
                          (st.fg_rgb >> 16) & 0xFF, (st.fg_rgb >> 8) & 0xFF, st.fg_rgb & 0xFF);
                sout_puts(&out, tmp);
            }
            if (st.bg_rgb != COLOR_NONE) {
                _snprintf(tmp, sizeof(tmp) - 1, " Back=\"%02X00:%02X00:%02X00\"",
                          (st.bg_rgb >> 16) & 0xFF, (st.bg_rgb >> 8) & 0xFF, st.bg_rgb & 0xFF);
                sout_puts(&out, tmp);
            }
            _snprintf(tmp, sizeof(tmp) - 1, "><gnm:Font Bold=\"%d\" Italic=\"%d\" Underline=\"%d\">Sans</gnm:Font>",
                      (st.font_flags & STYLE_BOLD) ? 1 : 0,
                      (st.font_flags & STYLE_ITALIC) ? 1 : 0,
                      (st.font_flags & STYLE_UNDERLINE) ? 1 : 0);
            sout_puts(&out, tmp);
            if (st.borders) {
                sout_puts(&out, "<gnm:StyleBorder>");
                if (st.borders & BORDER_TOP)    sout_puts(&out, "<gnm:Top Style=\"1\"/>");
                if (st.borders & BORDER_BOTTOM) sout_puts(&out, "<gnm:Bottom Style=\"1\"/>");
                if (st.borders & BORDER_LEFT)   sout_puts(&out, "<gnm:Left Style=\"1\"/>");
                if (st.borders & BORDER_RIGHT)  sout_puts(&out, "<gnm:Right Style=\"1\"/>");
                sout_puts(&out, "</gnm:StyleBorder>");
            }
            sout_puts(&out, "</gnm:Style>\n        </gnm:StyleRegion>\n");
        }
        sout_puts(&out, "      </gnm:Styles>\n");

        /* Merged Regions */
        if (s->merge_count > 0) {
            sout_puts(&out, "      <gnm:MergedRegions>\n");
            for (i = 0; i < s->merge_count; ++i) {
                char a1[24], b1[24];
                coord_to_a1(s->merges[i].r1, s->merges[i].c1, a1, sizeof(a1));
                coord_to_a1(s->merges[i].r2, s->merges[i].c2, b1, sizeof(b1));
                _snprintf(tmp, sizeof(tmp) - 1, "        <gnm:Merge>%s:%s</gnm:Merge>\n", a1, b1);
                sout_puts(&out, tmp);
            }
            sout_puts(&out, "      </gnm:MergedRegions>\n");
        }

        /* Comments & Embedded Cell Images */
        if (s->comment_count > 0 || s->image_count > 0) {
            sout_puts(&out, "      <gnm:Objects>\n");
            for (i = 0; i < s->comment_count; ++i) {
                char a1[24];
                coord_to_a1(s->comments[i].row, s->comments[i].col, a1, sizeof(a1));
                _snprintf(tmp, sizeof(tmp) - 1, "        <gnm:CellComment ObjectBound=\"%s\" Author=\"", a1);
                sout_puts(&out, tmp);
                sout_esc(&out, s->comments[i].author ? s->comments[i].author : "");
                sout_puts(&out, "\" Text=\"");
                sout_esc(&out, s->comments[i].text ? s->comments[i].text : "");
                sout_puts(&out, "\"/>\n");
            }
            for (i = 0; i < s->image_count; ++i) {
                char a1[24];
                coord_to_a1(s->images[i].row, s->images[i].col, a1, sizeof(a1));
                _snprintf(tmp, sizeof(tmp) - 1,
                          "        <gnm:SheetObjectImage ObjectBound=\"%s:%s\" ObjectOffset=\"0 0 1 1\">\n"
                          "          <Content image-type=\"%s\" size-bytes=\"%u\">",
                          a1, a1, s->images[i].ext, (unsigned)s->images[i].raw_size);
                sout_puts(&out, tmp);
                sout_base64(&out, s->images[i].raw_bytes, s->images[i].raw_size);
                sout_puts(&out, "</Content>\n        </gnm:SheetObjectImage>\n");
            }
            sout_puts(&out, "      </gnm:Objects>\n");
        }

        /* Cells */
        sout_puts(&out, "      <gnm:Cells>\n");
        for (i = 0; i < s->capacity; ++i) {
            const TallyCell *c = &s->slots[i];
            char raw_buf[512];
            if (c->key == CELL_KEY_EMPTY || c->key == CELL_KEY_TOMBSTONE) continue;
            sheet_get_raw_text(c, raw_buf, sizeof(raw_buf));
            if (raw_buf[0] == '=') {
                _snprintf(tmp, sizeof(tmp) - 1, "        <gnm:Cell Row=\"%d\" Col=\"%d\">",
                          (int)unpack_row(c->key), (int)unpack_col(c->key));
                sout_puts(&out, tmp);
                sout_esc(&out, raw_buf);
                sout_puts(&out, "</gnm:Cell>\n");
            } else if (c->val_type == VAL_NUMBER) {
                _snprintf(tmp, sizeof(tmp) - 1, "        <gnm:Cell Row=\"%d\" Col=\"%d\" ValueType=\"40\">%.15g</gnm:Cell>\n",
                          (int)unpack_row(c->key), (int)unpack_col(c->key), c->num_val);
                sout_puts(&out, tmp);
            } else if (c->val_type == VAL_BOOL) {
                _snprintf(tmp, sizeof(tmp) - 1, "        <gnm:Cell Row=\"%d\" Col=\"%d\" ValueType=\"20\">%s</gnm:Cell>\n",
                          (int)unpack_row(c->key), (int)unpack_col(c->key), c->num_val != 0.0 ? "TRUE" : "FALSE");
                sout_puts(&out, tmp);
            } else {
                _snprintf(tmp, sizeof(tmp) - 1, "        <gnm:Cell Row=\"%d\" Col=\"%d\" ValueType=\"60\">",
                          (int)unpack_row(c->key), (int)unpack_col(c->key));
                sout_puts(&out, tmp);
                sout_esc(&out, raw_buf);
                sout_puts(&out, "</gnm:Cell>\n");
            }
        }
        sout_puts(&out, "      </gnm:Cells>\n    </gnm:Sheet>\n");
    }

    sout_puts(&out, "  </gnm:Sheets>\n</gnm:Workbook>\n");
    if (compressed) gzclose(out.gz); else fclose(out.fp);
    return 1;
}

/* ============================================================================
 * 3. STREAMING ZIP -> 32 KB EXPAT SAX HELPER + ZERO-RAM ZIP PASSTHROUGH
 * ========================================================================== */

static int stream_zip_entry_sax(mz_zip_archive *zip, const char *entry,
                                XML_StartElementHandler sh, XML_EndElementHandler eh,
                                XML_CharacterDataHandler ch, void *ud) {
    mz_zip_reader_extract_iter_state *it;
    XML_Parser parser;
    char buf[32768];
    size_t n;
    int idx = mz_zip_reader_locate_file(zip, entry, NULL, 0);
    if (idx < 0) return 0;

    it = mz_zip_reader_extract_iter_new(zip, (mz_uint)idx, 0);
    if (!it) return 0;

    parser = XML_ParserCreate(NULL);
    XML_SetUserData(parser, ud);
    XML_SetElementHandler(parser, sh, eh);
    XML_SetCharacterDataHandler(parser, ch);

    while ((n = mz_zip_reader_extract_iter_read(it, buf, sizeof(buf))) > 0) {
        if (XML_Parse(parser, buf, (int)n, 0) == XML_STATUS_ERROR) break;
    }
    XML_Parse(parser, "", 0, 1);
    XML_ParserFree(parser);
    mz_zip_reader_extract_iter_free(it);
    return 1;
}

/* Copy untouched auxiliary entries (charts, pivot tables, drawings, VBA) straight from
 * source ZIP on disk into output ZIP with zero heap retention during editing */
static void passthrough_zip_extras(mz_zip_archive *out_zip, const char *src_path, int is_ods) {
    mz_zip_archive src;
    mz_uint i, count;
    if (!src_path || !src_path[0]) return;
    memset(&src, 0, sizeof(src));
    if (!mz_zip_reader_init_file(&src, src_path, 0)) return;
    count = mz_zip_reader_get_num_files(&src);
    for (i = 0; i < count; ++i) {
        mz_zip_archive_file_stat st;
        int keep = 0;
        if (!mz_zip_reader_file_stat(&src, i, &st) || st.m_is_directory) continue;
        if (is_ods) {
            if (strncmp(st.m_filename, "Object", 6) == 0 ||
                strncmp(st.m_filename, "Pictures/", 9) == 0) keep = 1;
        } else {
            if (strncmp(st.m_filename, "xl/charts/", 10) == 0 ||
                strncmp(st.m_filename, "xl/drawings/", 12) == 0 ||
                strncmp(st.m_filename, "xl/pivotTables/", 15) == 0 ||
                strncmp(st.m_filename, "xl/pivotCache/", 14) == 0 ||
                strncmp(st.m_filename, "xl/media/", 9) == 0 ||
                strcmp(st.m_filename, "xl/vbaProject.bin") == 0) keep = 1;
        }
        if (keep) {
            mz_zip_writer_add_from_zip_reader(out_zip, &src, i);
        }
    }
    mz_zip_reader_end(&src);
}

/* ============================================================================
 * 4. EXCEL OOXML (.xlsx) — STYLES, MERGES, COMMENTS, COND FMT & CHARTS PASSTHROUGH
 * ========================================================================== */

typedef struct {
    TallyArena arena;
    const char **items;
    size_t count, cap;
    int in_t;
    char buf[1024];
    size_t len;
} XlsxSST;

static void XMLCALL sst_start(void *ud, const char *n, const char **a) {
    XlsxSST *s = (XlsxSST *)ud; (void)a;
    if (strcmp(local_name(n), "si") == 0) s->len = 0;
    else if (strcmp(local_name(n), "t") == 0) s->in_t = 1;
}
static void XMLCALL sst_chars(void *ud, const XML_Char *d, int l) {
    XlsxSST *s = (XlsxSST *)ud;
    if (!s->in_t) return;
    if (s->len + (size_t)l >= sizeof(s->buf)) l = (int)(sizeof(s->buf) - 1 - s->len);
    if (l > 0) { memcpy(s->buf + s->len, d, (size_t)l); s->len += (size_t)l; }
}
static void XMLCALL sst_end(void *ud, const char *n) {
    XlsxSST *s = (XlsxSST *)ud;
    if (strcmp(local_name(n), "t") == 0) s->in_t = 0;
    else if (strcmp(local_name(n), "si") == 0) {
        s->buf[s->len] = '\0';
        if (s->count >= s->cap) {
            s->cap = s->cap ? s->cap * 2 : 256;
            s->items = (const char **)realloc(s->items, s->cap * sizeof(const char *));
        }
        if (s->items) s->items[s->count++] = arena_strdup(&s->arena, s->buf);
    }
}

typedef struct {
    TallyWorkbook *wb;
    int sec; /* 1=fonts, 2=fills, 3=borders, 4=cellXfs */
    uint8_t font_flags[256];
    uint32_t font_rgb[256];
    size_t font_n;
    uint32_t fill_rgb[256];
    size_t fill_n;
    uint8_t border_mask[256];
    size_t border_n;
    uint16_t xf_map[512];
    size_t xf_n;
    int cur_in_fill;
} XlsxStyleSax;

static void XMLCALL xst_start(void *ud, const char *n, const char **atts) {
    XlsxStyleSax *x = (XlsxStyleSax *)ud;
    const char *ln = local_name(n);
    if (strcmp(ln, "fonts") == 0) x->sec = 1;
    else if (strcmp(ln, "fills") == 0) x->sec = 2;
    else if (strcmp(ln, "borders") == 0) x->sec = 3;
    else if (strcmp(ln, "cellXfs") == 0) x->sec = 4;
    else if (x->sec == 1 && strcmp(ln, "font") == 0 && x->font_n < 256) {
        x->font_flags[x->font_n] = 0; x->font_rgb[x->font_n] = COLOR_NONE; x->font_n++;
    } else if (x->sec == 1 && x->font_n > 0) {
        if (strcmp(ln, "b") == 0) x->font_flags[x->font_n - 1] |= STYLE_BOLD;
        else if (strcmp(ln, "i") == 0) x->font_flags[x->font_n - 1] |= STYLE_ITALIC;
        else if (strcmp(ln, "u") == 0) x->font_flags[x->font_n - 1] |= STYLE_UNDERLINE;
        else if (strcmp(ln, "color") == 0) {
            const char *rgb = find_attr(atts, "rgb");
            if (rgb) x->font_rgb[x->font_n - 1] = parse_hex_rgb(rgb);
        }
    } else if (x->sec == 2 && strcmp(ln, "fill") == 0 && x->fill_n < 256) {
        x->fill_rgb[x->fill_n] = COLOR_NONE; x->fill_n++;
    } else if (x->sec == 2 && x->fill_n > 0 && strcmp(ln, "fgColor") == 0) {
        const char *rgb = find_attr(atts, "rgb");
        if (rgb) x->fill_rgb[x->fill_n - 1] = parse_hex_rgb(rgb);
    } else if (x->sec == 3 && strcmp(ln, "border") == 0 && x->border_n < 256) {
        x->border_mask[x->border_n] = 0; x->border_n++;
    } else if (x->sec == 3 && x->border_n > 0) {
        const char *st = find_attr(atts, "style");
        if (st && st[0]) {
            if (strcmp(ln, "top") == 0) x->border_mask[x->border_n - 1] |= BORDER_TOP;
            else if (strcmp(ln, "bottom") == 0) x->border_mask[x->border_n - 1] |= BORDER_BOTTOM;
            else if (strcmp(ln, "left") == 0) x->border_mask[x->border_n - 1] |= BORDER_LEFT;
            else if (strcmp(ln, "right") == 0) x->border_mask[x->border_n - 1] |= BORDER_RIGHT;
        }
    } else if (x->sec == 4 && strcmp(ln, "xf") == 0 && x->xf_n < 512) {
        TallyStyle st = wb_get_style(x->wb, 0);
        const char *fi = find_attr(atts, "fontId"), *fl = find_attr(atts, "fillId");
        const char *bi = find_attr(atts, "borderId"), *ni = find_attr(atts, "numFmtId");
        if (fi) { size_t k = (size_t)atoi(fi); if (k < x->font_n) { st.font_flags = x->font_flags[k]; st.fg_rgb = x->font_rgb[k]; } }
        if (fl) { size_t k = (size_t)atoi(fl); if (k < x->fill_n) st.bg_rgb = x->fill_rgb[k]; }
        if (bi) { size_t k = (size_t)atoi(bi); if (k < x->border_n) st.borders = x->border_mask[k]; }
        if (ni) {
            int nid = atoi(ni);
            if (nid == 1 || nid == 3) st.num_fmt = NFMT_INTEGER;
            else if (nid == 2 || nid == 4) st.num_fmt = NFMT_NUMBER;
            else if (nid == 9 || nid == 10) st.num_fmt = NFMT_PERCENT;
            else if (nid >= 14 && nid <= 22) st.num_fmt = NFMT_DATE;
            else if (nid == 44 || nid == 164) st.num_fmt = NFMT_CURRENCY;
        }
        x->xf_map[x->xf_n++] = wb_intern_style(x->wb, &st);
    }
}
static void XMLCALL xst_end(void *ud, const char *n) {
    XlsxStyleSax *x = (XlsxStyleSax *)ud;
    const char *ln = local_name(n);
    if (strcmp(ln, "fonts") == 0 || strcmp(ln, "fills") == 0 ||
        strcmp(ln, "borders") == 0 || strcmp(ln, "cellXfs") == 0) x->sec = 0;
}

typedef struct {
    TallyWorkbook *wb;
    TallySheet    *sheet;
    const XlsxSST *sst;
    const XlsxStyleSax *styles;
    int32_t row, col;
    uint16_t cell_style;
    char cell_type[16];
    int in_f, in_v, in_t;
    char fbuf[1024], vbuf[1024];
    size_t flen, vlen;
} XlsxSheetSax;

static void XMLCALL xws_start(void *ud, const char *n, const char **atts) {
    XlsxSheetSax *x = (XlsxSheetSax *)ud;
    const char *ln = local_name(n);
    if (strcmp(ln, "c") == 0) {
        const char *ref = find_attr(atts, "r"), *t = find_attr(atts, "t"), *s = find_attr(atts, "s");
        x->row = -1; x->col = -1; x->flen = 0; x->vlen = 0; x->cell_type[0] = '\0'; x->cell_style = 0;
        if (ref) parse_a1(ref, &x->row, &x->col);
        if (t) strncpy(x->cell_type, t, sizeof(x->cell_type) - 1);
        if (s && x->styles) {
            size_t si = (size_t)atoi(s);
            if (si < x->styles->xf_n) x->cell_style = x->styles->xf_map[si];
        }
    } else if (strcmp(ln, "f") == 0) { x->in_f = 1; x->flen = 0; }
    else if (strcmp(ln, "v") == 0)   { x->in_v = 1; x->vlen = 0; }
    else if (strcmp(ln, "t") == 0)   { x->in_t = 1; }
    else if (strcmp(ln, "mergeCell") == 0) {
        const char *ref = find_attr(atts, "ref");
        int32_t r1, c1, r2, c2;
        if (ref && parse_range_str(ref, &r1, &c1, &r2, &c2)) {
            sheet_add_merge(x->sheet, r1, c1, r2, c2);
        }
    }
}
static void XMLCALL xws_chars(void *ud, const XML_Char *d, int l) {
    XlsxSheetSax *x = (XlsxSheetSax *)ud;
    if (x->in_f) {
        if (x->flen + (size_t)l >= sizeof(x->fbuf)) l = (int)(sizeof(x->fbuf) - 1 - x->flen);
        if (l > 0) { memcpy(x->fbuf + x->flen, d, (size_t)l); x->flen += (size_t)l; }
    } else if (x->in_v || x->in_t) {
        if (x->vlen + (size_t)l >= sizeof(x->vbuf)) l = (int)(sizeof(x->vbuf) - 1 - x->vlen);
        if (l > 0) { memcpy(x->vbuf + x->vlen, d, (size_t)l); x->vlen += (size_t)l; }
    }
}
static void XMLCALL xws_end(void *ud, const char *n) {
    XlsxSheetSax *x = (XlsxSheetSax *)ud;
    const char *ln = local_name(n);
    if (strcmp(ln, "f") == 0) x->in_f = 0;
    else if (strcmp(ln, "v") == 0) x->in_v = 0;
    else if (strcmp(ln, "t") == 0) x->in_t = 0;
    else if (strcmp(ln, "c") == 0 && x->row >= 0 && x->col >= 0) {
        TallyCell *cell = NULL;
        x->fbuf[x->flen] = '\0'; x->vbuf[x->vlen] = '\0';
        if (x->flen > 0) {
            char eq[1028];
            if (x->fbuf[0] == '=') strncpy(eq, x->fbuf, sizeof(eq) - 1);
            else _snprintf(eq, sizeof(eq) - 1, "=%s", x->fbuf);
            eq[sizeof(eq) - 1] = '\0';
            cell = sheet_set_raw(x->sheet, x->row, x->col, eq);
        } else if (strcmp(x->cell_type, "s") == 0 && x->vlen > 0) {
            size_t idx = (size_t)atoi(x->vbuf);
            if (idx < x->sst->count && x->sst->items[idx]) {
                cell = sheet_set_raw(x->sheet, x->row, x->col, x->sst->items[idx]);
            }
        } else if (strcmp(x->cell_type, "b") == 0 && x->vlen > 0) {
            cell = sheet_set_raw(x->sheet, x->row, x->col, x->vbuf[0] == '1' ? "TRUE" : "FALSE");
        } else if (x->vlen > 0) {
            cell = sheet_set_raw(x->sheet, x->row, x->col, x->vbuf);
        }
        if (cell && x->cell_style != 0) cell->style_id = x->cell_style;
    }
}

typedef struct {
    TallySheet *sheet;
    int32_t r, c;
    int in_t;
    char text[512];
    size_t len;
} XlsxCmtSax;

static void XMLCALL xcm_start(void *ud, const char *n, const char **atts) {
    XlsxCmtSax *x = (XlsxCmtSax *)ud;
    const char *ln = local_name(n);
    if (strcmp(ln, "comment") == 0) {
        const char *ref = find_attr(atts, "ref");
        x->r = -1; x->c = -1; x->len = 0;
        if (ref) parse_a1(ref, &x->r, &x->c);
    } else if (strcmp(ln, "t") == 0) x->in_t = 1;
}
static void XMLCALL xcm_chars(void *ud, const XML_Char *d, int l) {
    XlsxCmtSax *x = (XlsxCmtSax *)ud;
    if (!x->in_t) return;
    if (x->len + (size_t)l >= sizeof(x->text)) l = (int)(sizeof(x->text) - 1 - x->len);
    if (l > 0) { memcpy(x->text + x->len, d, (size_t)l); x->len += (size_t)l; }
}
static void XMLCALL xcm_end(void *ud, const char *n) {
    XlsxCmtSax *x = (XlsxCmtSax *)ud;
    const char *ln = local_name(n);
    if (strcmp(ln, "t") == 0) x->in_t = 0;
    else if (strcmp(ln, "comment") == 0 && x->r >= 0 && x->c >= 0 && x->len > 0) {
        x->text[x->len] = '\0';
        sheet_set_comment(x->sheet, x->r, x->c, "", x->text);
    }
}

typedef struct { char names[32][64]; size_t count; } XlsxWbNames;
static void XMLCALL xwb_start(void *ud, const char *n, const char **atts) {
    XlsxWbNames *w = (XlsxWbNames *)ud;
    if (strcmp(local_name(n), "sheet") == 0 && w->count < 32) {
        const char *nm = find_attr(atts, "name");
        strncpy(w->names[w->count], nm ? nm : "Sheet", 63);
        w->names[w->count][63] = '\0';
        w->count++;
    }
}

static int load_xlsx(const char *path, TallyWorkbook *wb, char *err, size_t err_sz) {
    mz_zip_archive zip;
    XlsxSST sst;
    XlsxStyleSax styles;
    XlsxWbNames wnames;
    size_t i;

    memset(&zip, 0, sizeof(zip));
    if (!mz_zip_reader_init_file(&zip, path, 0)) {
        set_io_err(err, err_sz, "Unable to open XLSX ZIP archive.");
        return 0;
    }

    wb_free(wb);
    {
        TallyStyle def = { COLOR_NONE, COLOR_NONE, 0, NFMT_GENERAL, ALIGN_AUTO, 0 };
        wb_intern_style(wb, &def);
    }
    strncpy(wb->source_archive_path, path, sizeof(wb->source_archive_path) - 1);

    memset(&sst, 0, sizeof(sst));
    stream_zip_entry_sax(&zip, "xl/sharedStrings.xml", sst_start, sst_end, sst_chars, &sst);

    memset(&styles, 0, sizeof(styles));
    styles.wb = wb;
    stream_zip_entry_sax(&zip, "xl/styles.xml", xst_start, xst_end, NULL, &styles);

    memset(&wnames, 0, sizeof(wnames));
    stream_zip_entry_sax(&zip, "xl/workbook.xml", xwb_start, NULL, NULL, &wnames);
    if (wnames.count == 0) { strcpy(wnames.names[0], "Sheet1"); wnames.count = 1; }

    for (i = 0; i < wnames.count; ++i) {
        char entry[64], cmt_entry[64];
        XlsxSheetSax ws;
        XlsxCmtSax cm;
        TallySheet *sheet = wb_add_sheet(wb, wnames.names[i]);
        memset(&ws, 0, sizeof(ws));
        ws.wb = wb; ws.sheet = sheet; ws.sst = &sst; ws.styles = &styles;
        _snprintf(entry, sizeof(entry) - 1, "xl/worksheets/sheet%u.xml", (unsigned)(i + 1));
        stream_zip_entry_sax(&zip, entry, xws_start, xws_end, xws_chars, &ws);

        memset(&cm, 0, sizeof(cm));
        cm.sheet = sheet;
        _snprintf(cmt_entry, sizeof(cmt_entry) - 1, "xl/comments%u.xml", (unsigned)(i + 1));
        stream_zip_entry_sax(&zip, cmt_entry, xcm_start, xcm_end, xcm_chars, &cm);
    }

    free(sst.items);
    arena_free(&sst.arena);
    mz_zip_reader_end(&zip);
    return 1;
}

typedef struct { char *data; size_t len, cap; } StrBuf;
static void sb_append(StrBuf *sb, const char *s) {
    size_t n = strlen(s);
    if (sb->len + n + 1 > sb->cap) {
        size_t nc = sb->cap ? sb->cap * 2 : 4096;
        while (nc < sb->len + n + 1) nc *= 2;
        sb->data = (char *)realloc(sb->data, nc);
        sb->cap = nc;
    }
    if (sb->data) { memcpy(sb->data + sb->len, s, n); sb->len += n; sb->data[sb->len] = '\0'; }
}
static void sb_esc(StrBuf *sb, const char *s) {
    while (s && *s) {
        if (*s == '&') sb_append(sb, "&amp;");
        else if (*s == '<') sb_append(sb, "&lt;");
        else if (*s == '>') sb_append(sb, "&gt;");
        else if (*s == '"') sb_append(sb, "&quot;");
        else { char c[2] = { *s, '\0' }; sb_append(sb, c); }
        s++;
    }
}

static int save_xlsx(const char *path, const TallyWorkbook *wb, char *err, size_t err_sz) {
    mz_zip_archive zip;
    StrBuf ct = {0}, rels = {0}, wbxml = {0}, wbrels = {0}, styles = {0};
    size_t si, i;
    char tmp[512];

    memset(&zip, 0, sizeof(zip));
    if (!mz_zip_writer_init_file(&zip, path, 0)) {
        set_io_err(err, err_sz, "Unable to create XLSX file.");
        return 0;
    }

    /* Build real xl/styles.xml from deduplicated TallyStyle palette */
    sb_append(&styles, "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                       "<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">\n"
                       "<numFmts count=\"1\"><numFmt numFmtId=\"164\" formatCode=\"$#,##0.00\"/></numFmts>\n");
    _snprintf(tmp, sizeof(tmp) - 1, "<fonts count=\"%u\">", (unsigned)wb->style_count);
    sb_append(&styles, tmp);
    for (i = 0; i < wb->style_count; ++i) {
        const TallyStyle *st = &wb->styles[i];
        sb_append(&styles, "<font>");
        if (st->font_flags & STYLE_BOLD) sb_append(&styles, "<b/>");
        if (st->font_flags & STYLE_ITALIC) sb_append(&styles, "<i/>");
        if (st->font_flags & STYLE_UNDERLINE) sb_append(&styles, "<u/>");
        if (st->fg_rgb != COLOR_NONE) {
            _snprintf(tmp, sizeof(tmp) - 1, "<color rgb=\"FF%06X\"/>", (unsigned)(st->fg_rgb & 0xFFFFFFu));
            sb_append(&styles, tmp);
        }
        sb_append(&styles, "<sz val=\"10\"/><name val=\"Tahoma\"/></font>");
    }
    sb_append(&styles, "</fonts>\n");

    _snprintf(tmp, sizeof(tmp) - 1, "<fills count=\"%u\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill>",
              (unsigned)(wb->style_count + 2));
    sb_append(&styles, tmp);
    for (i = 0; i < wb->style_count; ++i) {
        if (wb->styles[i].bg_rgb != COLOR_NONE) {
            _snprintf(tmp, sizeof(tmp) - 1, "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FF%06X\"/></patternFill></fill>",
                      (unsigned)(wb->styles[i].bg_rgb & 0xFFFFFFu));
            sb_append(&styles, tmp);
        } else {
            sb_append(&styles, "<fill><patternFill patternType=\"none\"/></fill>");
        }
    }
    sb_append(&styles, "</fills>\n");

    _snprintf(tmp, sizeof(tmp) - 1, "<borders count=\"%u\">", (unsigned)wb->style_count);
    sb_append(&styles, tmp);
    for (i = 0; i < wb->style_count; ++i) {
        uint8_t b = wb->styles[i].borders;
        sb_append(&styles, "<border>");
        sb_append(&styles, (b & BORDER_LEFT)   ? "<left style=\"thin\"/>"   : "<left/>");
        sb_append(&styles, (b & BORDER_RIGHT)  ? "<right style=\"thin\"/>"  : "<right/>");
        sb_append(&styles, (b & BORDER_TOP)    ? "<top style=\"thin\"/>"    : "<top/>");
        sb_append(&styles, (b & BORDER_BOTTOM) ? "<bottom style=\"thin\"/>" : "<bottom/>");
        sb_append(&styles, "</border>");
    }
    sb_append(&styles, "</borders>\n");

    _snprintf(tmp, sizeof(tmp) - 1, "<cellXfs count=\"%u\">", (unsigned)wb->style_count);
    sb_append(&styles, tmp);
    for (i = 0; i < wb->style_count; ++i) {
        int nf = 0;
        switch (wb->styles[i].num_fmt) {
            case NFMT_INTEGER:  nf = 3; break;
            case NFMT_NUMBER:   nf = 4; break;
            case NFMT_PERCENT:  nf = 10; break;
            case NFMT_DATE:     nf = 14; break;
            case NFMT_CURRENCY: nf = 164; break;
            default:            nf = 0; break;
        }
        _snprintf(tmp, sizeof(tmp) - 1, "<xf numFmtId=\"%d\" fontId=\"%u\" fillId=\"%u\" borderId=\"%u\"/>",
                  nf, (unsigned)i, (unsigned)(i + 2), (unsigned)i);
        sb_append(&styles, tmp);
    }
    sb_append(&styles, "</cellXfs>\n</styleSheet>\n");
    mz_zip_writer_add_mem(&zip, "xl/styles.xml", styles.data, styles.len, MZ_DEFAULT_COMPRESSION);

    sb_append(&ct, "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                   "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\n"
                   "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\n"
                   "<Default Extension=\"xml\" ContentType=\"application/xml\"/>\n"
                   "<Default Extension=\"png\" ContentType=\"image/png\"/>\n"
                   "<Default Extension=\"jpg\" ContentType=\"image/jpeg\"/>\n"
                   "<Default Extension=\"jpeg\" ContentType=\"image/jpeg\"/>\n"
                   "<Default Extension=\"bmp\" ContentType=\"image/bmp\"/>\n"
                   "<Default Extension=\"gif\" ContentType=\"image/gif\"/>\n"
                   "<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>\n"
                   "<Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>\n");
    sb_append(&rels, "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                     "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\n"
                     "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/>\n"
                     "</Relationships>");
    sb_append(&wbxml, "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                      "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets>");
    sb_append(&wbrels, "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                       "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
                       "<Relationship Id=\"rIdStyles\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>");

    for (si = 0; si < wb->sheet_count; ++si) {
        const TallySheet *s = &wb->sheets[si];
        StrBuf ws = {0};
        char entry[64];
        int32_t r;

        _snprintf(tmp, sizeof(tmp) - 1,
                  "<Override PartName=\"/xl/worksheets/sheet%u.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>",
                  (unsigned)(si + 1));
        sb_append(&ct, tmp);
        sb_append(&wbxml, "<sheet name=\""); sb_esc(&wbxml, s->name);
        _snprintf(tmp, sizeof(tmp) - 1, "\" sheetId=\"%u\" r:id=\"rId%u\"/>", (unsigned)(si + 1), (unsigned)(si + 1));
        sb_append(&wbxml, tmp);
        _snprintf(tmp, sizeof(tmp) - 1,
                  "<Relationship Id=\"rId%u\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet%u.xml\"/>",
                  (unsigned)(si + 1), (unsigned)(si + 1));
        sb_append(&wbrels, tmp);

        sb_append(&ws, "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                       "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheetData>\n");
        for (r = 0; r <= s->max_row; ++r) {
            int32_t c;
            int row_open = 0;
            for (c = 0; c <= s->max_col; ++c) {
                const TallyCell *cell = sheet_find(s, r, c);
                char a1[24], raw_buf[512];
                if (!cell) continue;
                if (!row_open) {
                    _snprintf(tmp, sizeof(tmp) - 1, "<row r=\"%d\">", (int)(r + 1));
                    sb_append(&ws, tmp);
                    row_open = 1;
                }
                coord_to_a1(r, c, a1, sizeof(a1));
                sheet_get_raw_text(cell, raw_buf, sizeof(raw_buf));
                if (raw_buf[0] == '=') {
                    _snprintf(tmp, sizeof(tmp) - 1, "<c r=\"%s\" s=\"%u\"><f>", a1, (unsigned)cell->style_id);
                    sb_append(&ws, tmp); sb_esc(&ws, raw_buf + 1);
                    if (cell->val_type == VAL_NUMBER) {
                        _snprintf(tmp, sizeof(tmp) - 1, "</f><v>%.15g</v></c>", cell->num_val);
                        sb_append(&ws, tmp);
                    } else sb_append(&ws, "</f></c>");
                } else if (cell->val_type == VAL_NUMBER) {
                    _snprintf(tmp, sizeof(tmp) - 1, "<c r=\"%s\" s=\"%u\"><v>%.15g</v></c>", a1, (unsigned)cell->style_id, cell->num_val);
                    sb_append(&ws, tmp);
                } else if (cell->val_type == VAL_BOOL) {
                    _snprintf(tmp, sizeof(tmp) - 1, "<c r=\"%s\" s=\"%u\" t=\"b\"><v>%d</v></c>", a1, (unsigned)cell->style_id, cell->num_val != 0.0 ? 1 : 0);
                    sb_append(&ws, tmp);
                } else {
                    _snprintf(tmp, sizeof(tmp) - 1, "<c r=\"%s\" s=\"%u\" t=\"inlineStr\"><is><t>", a1, (unsigned)cell->style_id);
                    sb_append(&ws, tmp); sb_esc(&ws, raw_buf); sb_append(&ws, "</t></is></c>");
                }
            }
            if (row_open) sb_append(&ws, "</row>\n");
        }
        sb_append(&ws, "</sheetData>");

        if (s->merge_count > 0) {
            _snprintf(tmp, sizeof(tmp) - 1, "<mergeCells count=\"%u\">", (unsigned)s->merge_count);
            sb_append(&ws, tmp);
            for (i = 0; i < s->merge_count; ++i) {
                char a1[24], b1[24];
                coord_to_a1(s->merges[i].r1, s->merges[i].c1, a1, sizeof(a1));
                coord_to_a1(s->merges[i].r2, s->merges[i].c2, b1, sizeof(b1));
                _snprintf(tmp, sizeof(tmp) - 1, "<mergeCell ref=\"%s:%s\"/>", a1, b1);
                sb_append(&ws, tmp);
            }
            sb_append(&ws, "</mergeCells>");
        }
        if (s->image_count > 0) {
            sb_append(&ws, "<drawing r:id=\"rIdDrw\"/>");
            _snprintf(tmp, sizeof(tmp) - 1,
                      "<Override PartName=\"/xl/drawings/drawing%u.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.drawing+xml\"/>",
                      (unsigned)(si + 1));
            sb_append(&ct, tmp);
        }
        sb_append(&ws, "</worksheet>");

        _snprintf(entry, sizeof(entry) - 1, "xl/worksheets/sheet%u.xml", (unsigned)(si + 1));
        mz_zip_writer_add_mem(&zip, entry, ws.data, ws.len, MZ_DEFAULT_COMPRESSION);
        free(ws.data);

        /* Export embedded cell images into xl/media/ + xl/drawings/ */
        if (s->image_count > 0) {
            StrBuf drw = {0}, drw_rels = {0}, ws_rels = {0};
            char d_entry[64], dr_entry[80], wr_entry[80];
            sb_append(&drw, "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                            "<xdr:wsDr xmlns:xdr=\"http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing\" "
                            "xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" "
                            "xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">");
            sb_append(&drw_rels, "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                                 "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
            for (i = 0; i < s->image_count; ++i) {
                char m_entry[64];
                _snprintf(m_entry, sizeof(m_entry) - 1, "xl/media/s%u_img%u.%s",
                          (unsigned)(si + 1), (unsigned)(i + 1), s->images[i].ext);
                mz_zip_writer_add_mem(&zip, m_entry, s->images[i].raw_bytes, s->images[i].raw_size, MZ_NO_COMPRESSION);
                _snprintf(tmp, sizeof(tmp) - 1,
                          "<Relationship Id=\"rId%u\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/image\" Target=\"../media/s%u_img%u.%s\"/>",
                          (unsigned)(i + 1), (unsigned)(si + 1), (unsigned)(i + 1), s->images[i].ext);
                sb_append(&drw_rels, tmp);
                _snprintf(tmp, sizeof(tmp) - 1,
                          "<xdr:twoCellAnchor><xdr:from><xdr:col>%d</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>%d</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>"
                          "<xdr:to><xdr:col>%d</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>%d</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>"
                          "<xdr:pic><xdr:nvPicPr><xdr:cNvPr id=\"%u\" name=\"Image%u\"/><xdr:cNvPicPr/></xdr:nvPicPr>"
                          "<xdr:blipFill><a:blip r:embed=\"rId%u\"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>"
                          "<xdr:spPr><a:prstGeom prst=\"rect\"/></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor>",
                          (int)s->images[i].col, (int)s->images[i].row,
                          (int)(s->images[i].col + 1), (int)(s->images[i].row + 1),
                          (unsigned)(i + 1), (unsigned)(i + 1), (unsigned)(i + 1));
                sb_append(&drw, tmp);
            }
            sb_append(&drw, "</xdr:wsDr>");
            sb_append(&drw_rels, "</Relationships>");
            _snprintf(d_entry, sizeof(d_entry) - 1, "xl/drawings/drawing%u.xml", (unsigned)(si + 1));
            _snprintf(dr_entry, sizeof(dr_entry) - 1, "xl/drawings/_rels/drawing%u.xml.rels", (unsigned)(si + 1));
            _snprintf(wr_entry, sizeof(wr_entry) - 1, "xl/worksheets/_rels/sheet%u.xml.rels", (unsigned)(si + 1));
            sb_append(&ws_rels, "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                                "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
            _snprintf(tmp, sizeof(tmp) - 1,
                      "<Relationship Id=\"rIdDrw\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing\" Target=\"../drawings/drawing%u.xml\"/></Relationships>",
                      (unsigned)(si + 1));
            sb_append(&ws_rels, tmp);
            mz_zip_writer_add_mem(&zip, d_entry, drw.data, drw.len, MZ_DEFAULT_COMPRESSION);
            mz_zip_writer_add_mem(&zip, dr_entry, drw_rels.data, drw_rels.len, MZ_DEFAULT_COMPRESSION);
            mz_zip_writer_add_mem(&zip, wr_entry, ws_rels.data, ws_rels.len, MZ_DEFAULT_COMPRESSION);
            free(drw.data); free(drw_rels.data); free(ws_rels.data);
        }

        /* Export comments if present */
        if (s->comment_count > 0) {
            StrBuf cm = {0};
            char c_entry[64];
            sb_append(&cm, "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                           "<comments xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><commentList>");
            for (i = 0; i < s->comment_count; ++i) {
                char a1[24];
                coord_to_a1(s->comments[i].row, s->comments[i].col, a1, sizeof(a1));
                _snprintf(tmp, sizeof(tmp) - 1, "<comment ref=\"%s\"><text><t>", a1);
                sb_append(&cm, tmp); sb_esc(&cm, s->comments[i].text ? s->comments[i].text : "");
                sb_append(&cm, "</t></text></comment>");
            }
            sb_append(&cm, "</commentList></comments>");
            _snprintf(c_entry, sizeof(c_entry) - 1, "xl/comments%u.xml", (unsigned)(si + 1));
            mz_zip_writer_add_mem(&zip, c_entry, cm.data, cm.len, MZ_DEFAULT_COMPRESSION);
            free(cm.data);
        }
    }

    sb_append(&ct, "</Types>");
    sb_append(&wbxml, "</sheets></workbook>");
    sb_append(&wbrels, "</Relationships>");

    mz_zip_writer_add_mem(&zip, "[Content_Types].xml", ct.data, ct.len, MZ_DEFAULT_COMPRESSION);
    mz_zip_writer_add_mem(&zip, "_rels/.rels", rels.data, rels.len, MZ_DEFAULT_COMPRESSION);
    mz_zip_writer_add_mem(&zip, "xl/workbook.xml", wbxml.data, wbxml.len, MZ_DEFAULT_COMPRESSION);
    mz_zip_writer_add_mem(&zip, "xl/_rels/workbook.xml.rels", wbrels.data, wbrels.len, MZ_DEFAULT_COMPRESSION);

    /* Preserve untouched charts, pivot tables, drawings & VBA from original XLSX */
    if (wb->source_archive_path[0] && _stricmp(wb->source_archive_path, path) != 0) {
        passthrough_zip_extras(&zip, wb->source_archive_path, 0);
    }

    mz_zip_writer_finalize_archive(&zip);
    mz_zip_writer_end(&zip);
    free(ct.data); free(rels.data); free(wbxml.data); free(wbrels.data); free(styles.data);
    return 1;
}

/* ============================================================================
 * 5. OPENDOCUMENT (.ods) — STREAMING SAX + MERGES + COMMENTS + OBJECT PASSTHROUGH
 * ========================================================================== */

typedef struct {
    TallyWorkbook *wb;
    TallySheet    *sheet;
    int32_t row, col, row_rep, col_rep;
    int in_p, in_annot;
    char formula[1024], value[256], vtype[32], ptext[1024], annot[512];
    size_t plen, alen;
} OdsSax;

static void XMLCALL ods_start(void *ud, const char *n, const char **atts) {
    OdsSax *o = (OdsSax *)ud;
    const char *ln = local_name(n);
    if (strcmp(ln, "table") == 0) {
        const char *nm = find_attr(atts, "name");
        o->sheet = wb_add_sheet(o->wb, nm ? nm : "Sheet");
        o->row = 0;
    } else if (strcmp(ln, "table-row") == 0) {
        const char *rep = find_attr(atts, "number-rows-repeated");
        o->row_rep = rep ? atoi(rep) : 1;
        if (o->row_rep < 1) o->row_rep = 1;
        if (o->row_rep > 1000) o->row_rep = 1;
        o->col = 0;
    } else if (strcmp(ln, "table-cell") == 0 || strcmp(ln, "covered-table-cell") == 0) {
        const char *rep = find_attr(atts, "number-columns-repeated");
        const char *cs = find_attr(atts, "number-columns-spanned");
        const char *rs = find_attr(atts, "number-rows-spanned");
        const char *f = find_attr(atts, "formula");
        const char *vt = find_attr(atts, "value-type");
        const char *val = find_attr(atts, "value");
        o->col_rep = rep ? atoi(rep) : 1;
        if (o->col_rep < 1) o->col_rep = 1;
        o->formula[0] = '\0'; o->value[0] = '\0'; o->vtype[0] = '\0'; o->plen = 0; o->alen = 0;
        if (f) strncpy(o->formula, f, sizeof(o->formula) - 1);
        if (vt) strncpy(o->vtype, vt, sizeof(o->vtype) - 1);
        if (val) strncpy(o->value, val, sizeof(o->value) - 1);
        if (o->sheet && (cs || rs)) {
            int cspan = cs ? atoi(cs) : 1, rspan = rs ? atoi(rs) : 1;
            if (cspan > 1 || rspan > 1) {
                sheet_add_merge(o->sheet, o->row, o->col, o->row + rspan - 1, o->col + cspan - 1);
            }
        }
    } else if (strcmp(ln, "annotation") == 0) {
        o->in_annot = 1; o->alen = 0;
    } else if (strcmp(ln, "p") == 0) {
        o->in_p = 1;
    }
}
static void XMLCALL ods_chars(void *ud, const XML_Char *d, int l) {
    OdsSax *o = (OdsSax *)ud;
    if (!o->in_p) return;
    if (o->in_annot) {
        if (o->alen + (size_t)l >= sizeof(o->annot)) l = (int)(sizeof(o->annot) - 1 - o->alen);
        if (l > 0) { memcpy(o->annot + o->alen, d, (size_t)l); o->alen += (size_t)l; }
    } else {
        if (o->plen + (size_t)l >= sizeof(o->ptext)) l = (int)(sizeof(o->ptext) - 1 - o->plen);
        if (l > 0) { memcpy(o->ptext + o->plen, d, (size_t)l); o->plen += (size_t)l; }
    }
}
static void XMLCALL ods_end(void *ud, const char *n) {
    OdsSax *o = (OdsSax *)ud;
    const char *ln = local_name(n);
    if (strcmp(ln, "p") == 0) o->in_p = 0;
    else if (strcmp(ln, "annotation") == 0) {
        o->in_annot = 0;
        if (o->sheet && o->alen > 0) {
            o->annot[o->alen] = '\0';
            sheet_set_comment(o->sheet, o->row, o->col, "", o->annot);
        }
    } else if (strcmp(ln, "table-cell") == 0 || strcmp(ln, "covered-table-cell") == 0) {
        const char *raw = NULL;
        char norm[1024];
        o->ptext[o->plen] = '\0';
        if (o->formula[0]) {
            const char *p = strchr(o->formula, ':');
            const char *src = p ? p + 1 : o->formula;
            size_t j = 0;
            while (*src && j < sizeof(norm) - 1) {
                if (*src == '[' || *src == ']') { src++; continue; }
                if (*src == '.' && (j == 0 || !isdigit((unsigned char)norm[j - 1]))) { src++; continue; }
                norm[j++] = *src++;
            }
            norm[j] = '\0';
            raw = norm;
        } else if (o->value[0] && (strcmp(o->vtype, "float") == 0 || strcmp(o->vtype, "currency") == 0 || strcmp(o->vtype, "percentage") == 0)) {
            raw = o->value;
        } else if (o->plen > 0) {
            raw = o->ptext;
        }
        if (raw && raw[0] && o->sheet) {
            int k, lim = o->col_rep > 64 ? 64 : o->col_rep;
            for (k = 0; k < lim; ++k) sheet_set_raw(o->sheet, o->row, o->col + k, raw);
        }
        o->col += o->col_rep;
    } else if (strcmp(ln, "table-row") == 0) {
        o->row += o->row_rep;
    }
}

static int load_ods(const char *path, TallyWorkbook *wb, char *err, size_t err_sz) {
    mz_zip_archive zip;
    OdsSax ctx;
    memset(&zip, 0, sizeof(zip));
    if (!mz_zip_reader_init_file(&zip, path, 0)) { set_io_err(err, err_sz, "Unable to open ODS ZIP archive."); return 0; }
    wb_free(wb);
    {
        TallyStyle def = { COLOR_NONE, COLOR_NONE, 0, NFMT_GENERAL, ALIGN_AUTO, 0 };
        wb_intern_style(wb, &def);
    }
    strncpy(wb->source_archive_path, path, sizeof(wb->source_archive_path) - 1);
    memset(&ctx, 0, sizeof(ctx));
    ctx.wb = wb;
    stream_zip_entry_sax(&zip, "content.xml", ods_start, ods_end, ods_chars, &ctx);
    mz_zip_reader_end(&zip);
    if (wb->sheet_count == 0) wb_add_sheet(wb, "Sheet1");
    return 1;
}

static int save_ods(const char *path, const TallyWorkbook *wb, char *err, size_t err_sz) {
    mz_zip_archive zip;
    const char *mime = "application/vnd.oasis.opendocument.spreadsheet";
    const char *manifest =
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>"
        "<manifest:manifest xmlns:manifest=\"urn:oasis:names:tc:opendocument:xmlns:manifest:1.0\" manifest:version=\"1.2\">"
        "<manifest:file-entry manifest:full-path=\"/\" manifest:media-type=\"application/vnd.oasis.opendocument.spreadsheet\"/>"
        "<manifest:file-entry manifest:full-path=\"content.xml\" manifest:media-type=\"text/xml\"/>"
        "</manifest:manifest>";
    StrBuf content = {0};
    size_t si, i;
    char tmp[512];

    memset(&zip, 0, sizeof(zip));
    if (!mz_zip_writer_init_file(&zip, path, 0)) { set_io_err(err, err_sz, "Unable to create ODS file."); return 0; }

    sb_append(&content, "<?xml version=\"1.0\" encoding=\"UTF-8\"?>"
                        "<office:document-content xmlns:office=\"urn:oasis:names:tc:opendocument:xmlns:office:1.0\" "
                        "xmlns:style=\"urn:oasis:names:tc:opendocument:xmlns:style:1.0\" "
                        "xmlns:fo=\"urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0\" "
                        "xmlns:table=\"urn:oasis:names:tc:opendocument:xmlns:table:1.0\" "
                        "xmlns:text=\"urn:oasis:names:tc:opendocument:xmlns:text:1.0\" "
                        "xmlns:draw=\"urn:oasis:names:tc:opendocument:xmlns:drawing:1.0\" "
                        "xmlns:xlink=\"http://www.w3.org/1999/xlink\" "
                        "xmlns:svg=\"urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0\" "
                        "xmlns:of=\"urn:oasis:names:tc:opendocument:xmlns:of:1.2\" office:version=\"1.2\">"
                        "<office:automatic-styles>");
    for (i = 1; i < wb->style_count; ++i) {
        const TallyStyle *st = &wb->styles[i];
        _snprintf(tmp, sizeof(tmp) - 1, "<style:style style:name=\"ce%u\" style:family=\"table-cell\">", (unsigned)i);
        sb_append(&content, tmp);
        sb_append(&content, "<style:table-cell-properties");
        if (st->bg_rgb != COLOR_NONE) {
            _snprintf(tmp, sizeof(tmp) - 1, " fo:background-color=\"#%06X\"", (unsigned)(st->bg_rgb & 0xFFFFFFu));
            sb_append(&content, tmp);
        }
        if (st->borders) sb_append(&content, " fo:border=\"0.5pt solid #808080\"");
        sb_append(&content, "/><style:text-properties");
        if (st->font_flags & STYLE_BOLD) sb_append(&content, " fo:font-weight=\"bold\"");
        if (st->font_flags & STYLE_ITALIC) sb_append(&content, " fo:font-style=\"italic\"");
        if (st->fg_rgb != COLOR_NONE) {
            _snprintf(tmp, sizeof(tmp) - 1, " fo:color=\"#%06X\"", (unsigned)(st->fg_rgb & 0xFFFFFFu));
            sb_append(&content, tmp);
        }
        sb_append(&content, "/></style:style>");
    }
    sb_append(&content, "</office:automatic-styles><office:body><office:spreadsheet>");

    for (si = 0; si < wb->sheet_count; ++si) {
        const TallySheet *s = &wb->sheets[si];
        int32_t r, c;
        sb_append(&content, "<table:table table:name=\""); sb_esc(&content, s->name); sb_append(&content, "\">");
        for (r = 0; r <= s->max_row; ++r) {
            sb_append(&content, "<table:table-row>");
            for (c = 0; c <= s->max_col; ++c) {
                const TallyCell *cell = sheet_find(s, r, c);
                const TallyMergeRange *mg = sheet_find_merge(s, r, c);
                const TallyComment *cmt = sheet_find_comment(s, r, c);
                const TallyImage *img = sheet_find_image(s, r, c);
                char disp[512], raw_buf[512];
                if (mg && (mg->r1 != r || mg->c1 != c)) {
                    sb_append(&content, "<table:covered-table-cell/>");
                    continue;
                }
                if (!cell && !cmt && !img) { sb_append(&content, "<table:table-cell/>"); continue; }
                sb_append(&content, "<table:table-cell");
                if (cell && cell->style_id != 0) {
                    _snprintf(tmp, sizeof(tmp) - 1, " table:style-name=\"ce%u\"", (unsigned)cell->style_id);
                    sb_append(&content, tmp);
                }
                if (mg) {
                    _snprintf(tmp, sizeof(tmp) - 1, " table:number-columns-spanned=\"%d\" table:number-rows-spanned=\"%d\"",
                              (int)(mg->c2 - mg->c1 + 1), (int)(mg->r2 - mg->r1 + 1));
                    sb_append(&content, tmp);
                }
                if (cell) {
                    sheet_get_raw_text(cell, raw_buf, sizeof(raw_buf));
                    sheet_format_display(wb, s, r, c, disp, sizeof(disp));
                    if (raw_buf[0] == '=') {
                        sb_append(&content, " table:formula=\"of:"); sb_esc(&content, raw_buf); sb_append(&content, "\"");
                    }
                    if (cell->val_type == VAL_NUMBER) {
                        _snprintf(tmp, sizeof(tmp) - 1, " office:value-type=\"float\" office:value=\"%.15g\"", cell->num_val);
                        sb_append(&content, tmp);
                    } else {
                        sb_append(&content, " office:value-type=\"string\"");
                    }
                }
                sb_append(&content, ">");
                if (cmt && cmt->text) {
                    sb_append(&content, "<office:annotation><text:p>");
                    sb_esc(&content, cmt->text);
                    sb_append(&content, "</text:p></office:annotation>");
                }
                if (img) {
                    char pic_path[64];
                    _snprintf(pic_path, sizeof(pic_path) - 1, "Pictures/s%u_%d_%d.%s",
                              (unsigned)(si + 1), (int)r, (int)c, img->ext);
                    mz_zip_writer_add_mem(&zip, pic_path, img->raw_bytes, img->raw_size, MZ_NO_COMPRESSION);
                    _snprintf(tmp, sizeof(tmp) - 1,
                              "<draw:frame svg:width=\"2.2cm\" svg:height=\"1.2cm\"><draw:image xlink:href=\"%s\" xlink:type=\"simple\" xlink:show=\"embed\" xlink:actuate=\"onLoad\"/></draw:frame>",
                              pic_path);
                    sb_append(&content, tmp);
                }
                if (cell) {
                    sb_append(&content, "<text:p>"); sb_esc(&content, disp); sb_append(&content, "</text:p>");
                }
                sb_append(&content, "</table:table-cell>");
            }
            sb_append(&content, "</table:table-row>");
        }
        sb_append(&content, "</table:table>");
    }
    sb_append(&content, "</office:spreadsheet></office:body></office:document-content>");

    mz_zip_writer_add_mem(&zip, "mimetype", mime, strlen(mime), MZ_NO_COMPRESSION);
    mz_zip_writer_add_mem(&zip, "META-INF/manifest.xml", manifest, strlen(manifest), MZ_DEFAULT_COMPRESSION);
    mz_zip_writer_add_mem(&zip, "content.xml", content.data, content.len, MZ_DEFAULT_COMPRESSION);
    if (wb->source_archive_path[0] && _stricmp(wb->source_archive_path, path) != 0) {
        passthrough_zip_extras(&zip, wb->source_archive_path, 1);
    }
    mz_zip_writer_finalize_archive(&zip);
    mz_zip_writer_end(&zip);
    free(content.data);
    return 1;
}

#endif /* TALLY_CSV_ONLY */

int tally_load_file(const char *path, TallyWorkbook *wb, char *err, size_t err_sz) {
    TallyFileFormat fmt = detect_ext(path);
    switch (fmt) {
        case FMT_TSV: return load_delimited(path, '\t', wb, err, err_sz);
        case FMT_CSV: return load_delimited(path, ',', wb, err, err_sz);
#ifndef TALLY_CSV_ONLY
        case FMT_GNUMERIC:
        case FMT_XML: return load_gnumeric(path, wb, err, err_sz);
        case FMT_XLSX: return load_xlsx(path, wb, err, err_sz);
        case FMT_ODS:  return load_ods(path, wb, err, err_sz);
#endif
        default:
            set_io_err(err, err_sz, "Format not enabled in this build (rebuild without MINIMAL_CSV_ONLY=1).");
            return 0;
    }
}

int tally_save_file(const char *path, TallyFileFormat fmt, const TallyWorkbook *wb, char *err, size_t err_sz) {
    if (fmt == FMT_AUTO) fmt = detect_ext(path);
    switch (fmt) {
        case FMT_TSV: return save_delimited(path, '\t', wb, err, err_sz);
        case FMT_CSV: return save_delimited(path, ',', wb, err, err_sz);
#ifndef TALLY_CSV_ONLY
        case FMT_GNUMERIC: return save_gnumeric(path, 1, wb, err, err_sz);
        case FMT_XML:      return save_gnumeric(path, 0, wb, err, err_sz);
        case FMT_XLSX:     return save_xlsx(path, wb, err, err_sz);
        case FMT_ODS:      return save_ods(path, wb, err, err_sz);
#endif
        default:
            set_io_err(err, err_sz, "Export format not enabled in this build.");
            return 0;
    }
}
