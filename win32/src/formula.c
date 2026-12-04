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
#include <time.h>

typedef struct {
    uint8_t type;    /* CellValType */
    double  num;
    char    str[256];
} EvalVal;

typedef struct {
    int     is_range;
    size_t  sheet_idx;
    int32_t r1, c1, r2, c2;
    EvalVal val;
} FnArg;

typedef struct {
    TallyWorkbook *wb;
    size_t         sheet_idx;
    const char    *p;
} EvalCtx;

static EvalVal ev_num(double v) {
    EvalVal e;
    e.type = VAL_NUMBER;
    e.num = v;
    e.str[0] = '\0';
    return e;
}

static EvalVal ev_bool(int b) {
    EvalVal e;
    e.type = VAL_BOOL;
    e.num = b ? 1.0 : 0.0;
    strcpy(e.str, b ? "TRUE" : "FALSE");
    return e;
}

static EvalVal ev_str(const char *s) {
    EvalVal e;
    e.type = VAL_STRING;
    e.num = 0.0;
    if (s) {
        strncpy(e.str, s, sizeof(e.str) - 1);
        e.str[sizeof(e.str) - 1] = '\0';
    } else {
        e.str[0] = '\0';
    }
    return e;
}

static EvalVal ev_err(const char *code) {
    EvalVal e;
    e.type = VAL_ERROR;
    e.num = 0.0;
    strncpy(e.str, code ? code : "#ERR!", sizeof(e.str) - 1);
    e.str[sizeof(e.str) - 1] = '\0';
    return e;
}

static EvalVal ev_empty(void) {
    EvalVal e;
    e.type = VAL_EMPTY;
    e.num = 0.0;
    e.str[0] = '\0';
    return e;
}

static double ev_to_num(const EvalVal *v, int *ok) {
    if (ok) *ok = 1;
    if (v->type == VAL_NUMBER || v->type == VAL_BOOL) return v->num;
    if (v->type == VAL_EMPTY) return 0.0;
    if (v->type == VAL_STRING) {
        char *endp = NULL;
        double d;
        if (v->str[0] == '\0') return 0.0;
        d = strtod(v->str, &endp);
        if (endp && endp != v->str && *endp == '\0') return d;
    }
    if (ok) *ok = 0;
    return 0.0;
}

static void ev_to_str(const EvalVal *v, char *buf, size_t sz) {
    if (v->type == VAL_STRING || v->type == VAL_ERROR) {
        strncpy(buf, v->str, sz - 1);
        buf[sz - 1] = '\0';
    } else if (v->type == VAL_BOOL) {
        strncpy(buf, v->num != 0.0 ? "TRUE" : "FALSE", sz - 1);
        buf[sz - 1] = '\0';
    } else if (v->type == VAL_NUMBER) {
        if (floor(v->num) == v->num && fabs(v->num) < 1e12) _snprintf(buf, sz - 1, "%.0f", v->num);
        else _snprintf(buf, sz - 1, "%.6g", v->num);
        buf[sz - 1] = '\0';
    } else {
        buf[0] = '\0';
    }
}

static int ev_to_bool(const EvalVal *v) {
    if (v->type == VAL_BOOL || v->type == VAL_NUMBER) return v->num != 0.0;
    if (v->type == VAL_STRING) {
        if (_stricmp(v->str, "FALSE") == 0 || v->str[0] == '\0') return 0;
        return 1;
    }
    return 0;
}

static void skip_ws(EvalCtx *ctx) {
    while (*ctx->p && isspace((unsigned char)*ctx->p)) ctx->p++;
}

static EvalVal parse_comparison(EvalCtx *ctx);
static EvalVal eval_cell_at(TallyWorkbook *wb, size_t sheet_idx, int32_t row, int32_t col);

static void eval_cell(TallyWorkbook *wb, size_t sheet_idx, TallyCell *c) {
    TallySheet *s = &wb->sheets[sheet_idx];
    if (!c) return;
    if (c->flags & CELL_FLAG_EVALUATED) return;
    if (c->flags & CELL_FLAG_VISITING) {
        c->str_val = "#CIRC!";
        c->val_type = VAL_ERROR;
        c->flags |= CELL_FLAG_EVALUATED;
        return;
    }

    c->flags |= CELL_FLAG_VISITING;

    if (!c->raw) {
        /* Plain numeric or boolean literal already stored with raw=NULL */
        c->flags &= (uint8_t)(~CELL_FLAG_VISITING);
        c->flags |= CELL_FLAG_EVALUATED;
        return;
    }

    if (c->raw[0] == '=') {
        EvalCtx ctx;
        EvalVal res;
        ctx.wb = wb;
        ctx.sheet_idx = sheet_idx;
        ctx.p = c->raw + 1;
        res = parse_comparison(&ctx);
        c->val_type = res.type;
        c->num_val = res.num;
        if (res.type == VAL_STRING || res.type == VAL_ERROR) {
            c->str_val = arena_strdup(&s->arena, res.str);
        } else {
            c->str_val = NULL;
        }
    } else {
        c->str_val = c->raw;
        c->val_type = VAL_STRING;
    }

    c->flags &= (uint8_t)(~CELL_FLAG_VISITING);
    c->flags |= CELL_FLAG_EVALUATED;
}

static EvalVal eval_cell_at(TallyWorkbook *wb, size_t sheet_idx, int32_t row, int32_t col) {
    TallyCell *c;
    if (sheet_idx >= wb->sheet_count) return ev_err("#REF!");
    c = sheet_find(&wb->sheets[sheet_idx], row, col);
    if (!c) return ev_empty();
    eval_cell(wb, sheet_idx, c);
    if (c->val_type == VAL_ERROR) return ev_err(c->str_val ? c->str_val : "#ERR!");
    if (c->val_type == VAL_NUMBER) return ev_num(c->num_val);
    if (c->val_type == VAL_BOOL) return ev_bool(c->num_val != 0.0);
    if (c->val_type == VAL_STRING) return ev_str(c->str_val ? c->str_val : "");
    return ev_empty();
}

static int find_sheet_idx(const TallyWorkbook *wb, const char *name, size_t *out_idx) {
    size_t i;
    for (i = 0; i < wb->sheet_count; ++i) {
        if (_stricmp(wb->sheets[i].name, name) == 0) {
            *out_idx = i;
            return 1;
        }
    }
    return 0;
}

static int matches_criteria(const EvalVal *val, const EvalVal *crit) {
    char cbuf[256], vbuf[256];
    const char *p;
    int op = 0; /* 1=>, 2=>=, 3=<, 4=<=, 5==, 6=<> */
    ev_to_str(crit, cbuf, sizeof(cbuf));
    p = cbuf;
    while (*p == ' ') p++;
    if (p[0] == '>' && p[1] == '=') { op = 2; p += 2; }
    else if (p[0] == '<' && p[1] == '=') { op = 4; p += 2; }
    else if ((p[0] == '<' && p[1] == '>') || (p[0] == '!' && p[1] == '=')) { op = 6; p += 2; }
    else if (p[0] == '>') { op = 1; p++; }
    else if (p[0] == '<') { op = 3; p++; }
    else if (p[0] == '=') { op = 5; p++; }

    if (op != 0) {
        char *endp = NULL;
        double rhs = strtod(p, &endp);
        int ok_v = 0;
        double lhs = ev_to_num(val, &ok_v);
        int is_num = (endp && endp != p && *endp == '\0' && ok_v && val->type != VAL_EMPTY);
        if (is_num) {
            if (op == 1) return lhs > rhs;
            if (op == 2) return lhs >= rhs;
            if (op == 3) return lhs < rhs;
            if (op == 4) return lhs <= rhs;
            if (op == 5) return fabs(lhs - rhs) < 1e-9;
            if (op == 6) return fabs(lhs - rhs) >= 1e-9;
        } else {
            ev_to_str(val, vbuf, sizeof(vbuf));
            if (op == 5) return _stricmp(vbuf, p) == 0;
            if (op == 6) return _stricmp(vbuf, p) != 0;
            return 0;
        }
    }

    if (val->type == VAL_NUMBER && crit->type == VAL_NUMBER) {
        return fabs(val->num - crit->num) < 1e-9;
    }
    ev_to_str(val, vbuf, sizeof(vbuf));
    return _stricmp(vbuf, cbuf) == 0;
}

static int cmp_double(const void *a, const void *b) {
    double da = *(const double *)a, db = *(const double *)b;
    return (da < db) ? -1 : (da > db ? 1 : 0);
}

static int parse_range_arg(EvalCtx *ctx, FnArg *out) {
    const char *save = ctx->p;
    size_t target_sheet = ctx->sheet_idx;
    char tok1[64], tok2[32];
    int i = 0;

    skip_ws(ctx);
    if (*ctx->p == '\'') {
        ctx->p++;
        while (*ctx->p && *ctx->p != '\'' && i < 63) tok1[i++] = *ctx->p++;
        tok1[i] = '\0';
        if (*ctx->p == '\'') ctx->p++;
    } else if (isalpha((unsigned char)*ctx->p) || *ctx->p == '$') {
        while (*ctx->p && (isalnum((unsigned char)*ctx->p) || *ctx->p == '$' || *ctx->p == '_') && i < 63) {
            tok1[i++] = *ctx->p++;
        }
        tok1[i] = '\0';
    } else {
        ctx->p = save;
        return 0;
    }

    if (*ctx->p == '!') {
        if (!find_sheet_idx(ctx->wb, tok1, &target_sheet)) {
            ctx->p = save;
            return 0;
        }
        ctx->p++;
        i = 0;
        while (*ctx->p && (isalnum((unsigned char)*ctx->p) || *ctx->p == '$') && i < 63) {
            tok1[i++] = *ctx->p++;
        }
        tok1[i] = '\0';
    }

    if (*ctx->p != ':') {
        ctx->p = save;
        return 0;
    }
    ctx->p++;
    i = 0;
    while (*ctx->p && (isalnum((unsigned char)*ctx->p) || *ctx->p == '$') && i < 31) {
        tok2[i++] = *ctx->p++;
    }
    tok2[i] = '\0';

    {
        int32_t r1, c1, r2, c2;
        if (parse_a1(tok1, &r1, &c1) && parse_a1(tok2, &r2, &c2)) {
            out->is_range = 1;
            out->sheet_idx = target_sheet;
            out->r1 = r1 < r2 ? r1 : r2;
            out->r2 = r1 > r2 ? r1 : r2;
            out->c1 = c1 < c2 ? c1 : c2;
            out->c2 = c1 > c2 ? c1 : c2;
            return 1;
        }
    }

    ctx->p = save;
    return 0;
}

static EvalVal arg_scalar(EvalCtx *ctx, const FnArg *a) {
    if (!a->is_range) return a->val;
    return eval_cell_at(ctx->wb, a->sheet_idx, a->r1, a->c1);
}

static EvalVal eval_function(EvalCtx *ctx, const char *fn) {
    FnArg args[24];
    int argc = 0, i;

    skip_ws(ctx);
    while (*ctx->p && *ctx->p != ')' && argc < 24) {
        memset(&args[argc], 0, sizeof(FnArg));
        if (!parse_range_arg(ctx, &args[argc])) {
            args[argc].is_range = 0;
            args[argc].val = parse_comparison(ctx);
        }
        argc++;
        skip_ws(ctx);
        if (*ctx->p == ',' || *ctx->p == ';') {
            ctx->p++;
            skip_ws(ctx);
        }
    }
    if (*ctx->p == ')') ctx->p++;

    /* IFERROR short-circuits error propagation */
    if (_stricmp(fn, "IFERROR") == 0) {
        EvalVal v0 = (argc >= 1) ? arg_scalar(ctx, &args[0]) : ev_empty();
        if (v0.type == VAL_ERROR) {
            return (argc >= 2) ? arg_scalar(ctx, &args[1]) : ev_empty();
        }
        return v0;
    }

    /* Logical & Type Checks */
    if (_stricmp(fn, "IF") == 0) {
        EvalVal cond = (argc >= 1) ? arg_scalar(ctx, &args[0]) : ev_bool(0);
        if (cond.type == VAL_ERROR) return cond;
        if (ev_to_bool(&cond)) return (argc >= 2) ? arg_scalar(ctx, &args[1]) : ev_bool(1);
        return (argc >= 3) ? arg_scalar(ctx, &args[2]) : ev_bool(0);
    }
    if (_stricmp(fn, "ISBLANK") == 0) {
        EvalVal v = (argc >= 1) ? arg_scalar(ctx, &args[0]) : ev_empty();
        return ev_bool(v.type == VAL_EMPTY || (v.type == VAL_STRING && v.str[0] == '\0'));
    }
    if (_stricmp(fn, "ISNUMBER") == 0) {
        EvalVal v = (argc >= 1) ? arg_scalar(ctx, &args[0]) : ev_empty();
        return ev_bool(v.type == VAL_NUMBER);
    }
    if (_stricmp(fn, "ISTEXT") == 0) {
        EvalVal v = (argc >= 1) ? arg_scalar(ctx, &args[0]) : ev_empty();
        return ev_bool(v.type == VAL_STRING);
    }
    if (_stricmp(fn, "NOT") == 0) {
        EvalVal v = (argc >= 1) ? arg_scalar(ctx, &args[0]) : ev_bool(0);
        return ev_bool(!ev_to_bool(&v));
    }
    if (_stricmp(fn, "AND") == 0 || _stricmp(fn, "OR") == 0) {
        int is_and = (_stricmp(fn, "AND") == 0);
        int res = is_and ? 1 : 0;
        for (i = 0; i < argc; ++i) {
            if (args[i].is_range) {
                int32_t r, c;
                for (r = args[i].r1; r <= args[i].r2; ++r) {
                    for (c = args[i].c1; c <= args[i].c2; ++c) {
                        EvalVal v = eval_cell_at(ctx->wb, args[i].sheet_idx, r, c);
                        if (v.type == VAL_EMPTY) continue;
                        if (is_and && !ev_to_bool(&v)) return ev_bool(0);
                        if (!is_and && ev_to_bool(&v)) return ev_bool(1);
                    }
                }
            } else {
                if (is_and && !ev_to_bool(&args[i].val)) return ev_bool(0);
                if (!is_and && ev_to_bool(&args[i].val)) return ev_bool(1);
            }
        }
        return ev_bool(res);
    }

    /* Aggregates & Statistics */
    if (_stricmp(fn, "SUM") == 0 || _stricmp(fn, "AVERAGE") == 0 || _stricmp(fn, "AVG") == 0 ||
        _stricmp(fn, "MIN") == 0 || _stricmp(fn, "MAX") == 0 || _stricmp(fn, "COUNT") == 0 ||
        _stricmp(fn, "COUNTA") == 0 || _stricmp(fn, "COUNTBLANK") == 0 ||
        _stricmp(fn, "PRODUCT") == 0 || _stricmp(fn, "STDEV") == 0 || _stricmp(fn, "VAR") == 0 ||
        _stricmp(fn, "MEDIAN") == 0) {
        double sum = 0.0, sum_sq = 0.0, prod = 1.0, min_v = 1e308, max_v = -1e308;
        int n_num = 0, n_nonempty = 0, n_blank = 0;
        double *med_buf = NULL;
        size_t med_cap = 0;
        int need_med = (_stricmp(fn, "MEDIAN") == 0);

        for (i = 0; i < argc; ++i) {
            if (args[i].is_range) {
                int32_t r, c;
                for (r = args[i].r1; r <= args[i].r2; ++r) {
                    for (c = args[i].c1; c <= args[i].c2; ++c) {
                        EvalVal v = eval_cell_at(ctx->wb, args[i].sheet_idx, r, c);
                        if (v.type == VAL_ERROR) { free(med_buf); return v; }
                        if (v.type == VAL_EMPTY || (v.type == VAL_STRING && v.str[0] == '\0')) {
                            n_blank++;
                            continue;
                        }
                        n_nonempty++;
                        if (v.type == VAL_NUMBER) {
                            sum += v.num;
                            sum_sq += v.num * v.num;
                            prod *= v.num;
                            if (v.num < min_v) min_v = v.num;
                            if (v.num > max_v) max_v = v.num;
                            if (need_med) {
                                if ((size_t)n_num >= med_cap) {
                                    med_cap = med_cap ? med_cap * 2 : 64;
                                    med_buf = (double *)realloc(med_buf, med_cap * sizeof(double));
                                }
                                if (med_buf) med_buf[n_num] = v.num;
                            }
                            n_num++;
                        }
                    }
                }
            } else {
                EvalVal v = args[i].val;
                if (v.type == VAL_ERROR) { free(med_buf); return v; }
                if (v.type == VAL_EMPTY || (v.type == VAL_STRING && v.str[0] == '\0')) {
                    n_blank++;
                } else {
                    n_nonempty++;
                    if (v.type == VAL_NUMBER || v.type == VAL_BOOL) {
                        sum += v.num;
                        sum_sq += v.num * v.num;
                        prod *= v.num;
                        if (v.num < min_v) min_v = v.num;
                        if (v.num > max_v) max_v = v.num;
                        if (need_med) {
                            if ((size_t)n_num >= med_cap) {
                                med_cap = med_cap ? med_cap * 2 : 64;
                                med_buf = (double *)realloc(med_buf, med_cap * sizeof(double));
                            }
                            if (med_buf) med_buf[n_num] = v.num;
                        }
                        n_num++;
                    }
                }
            }
        }

        if (need_med) {
            double res = 0.0;
            if (n_num == 0 || !med_buf) { free(med_buf); return ev_err("#NUM!"); }
            qsort(med_buf, (size_t)n_num, sizeof(double), cmp_double);
            res = (n_num % 2 == 0) ? (med_buf[n_num / 2 - 1] + med_buf[n_num / 2]) * 0.5 : med_buf[n_num / 2];
            free(med_buf);
            return ev_num(res);
        }
        if (_stricmp(fn, "SUM") == 0) return ev_num(sum);
        if (_stricmp(fn, "PRODUCT") == 0) return ev_num(n_num > 0 ? prod : 0.0);
        if (_stricmp(fn, "COUNT") == 0) return ev_num((double)n_num);
        if (_stricmp(fn, "COUNTA") == 0) return ev_num((double)n_nonempty);
        if (_stricmp(fn, "COUNTBLANK") == 0) return ev_num((double)n_blank);
        if (_stricmp(fn, "MIN") == 0) return ev_num(n_num > 0 ? min_v : 0.0);
        if (_stricmp(fn, "MAX") == 0) return ev_num(n_num > 0 ? max_v : 0.0);
        if (_stricmp(fn, "AVERAGE") == 0 || _stricmp(fn, "AVG") == 0) {
            return n_num == 0 ? ev_err("#DIV/0!") : ev_num(sum / (double)n_num);
        }
        if (_stricmp(fn, "VAR") == 0 || _stricmp(fn, "STDEV") == 0) {
            double mean, var;
            if (n_num < 2) return ev_err("#DIV/0!");
            mean = sum / (double)n_num;
            var = (sum_sq - (double)n_num * mean * mean) / (double)(n_num - 1);
            if (var < 0.0) var = 0.0;
            return _stricmp(fn, "VAR") == 0 ? ev_num(var) : ev_num(sqrt(var));
        }
    }

    /* Conditional Aggregates: SUMIF, COUNTIF, AVERAGEIF, SUMIFS, COUNTIFS */
    if (_stricmp(fn, "SUMIF") == 0 || _stricmp(fn, "COUNTIF") == 0 || _stricmp(fn, "AVERAGEIF") == 0) {
        double total = 0.0;
        int matched = 0;
        int32_t r, c, rows, cols;
        EvalVal crit;
        const FnArg *rng, *sum_rng;
        if (argc < 2 || !args[0].is_range) return ev_err("#VALUE!");
        rng = &args[0];
        crit = arg_scalar(ctx, &args[1]);
        sum_rng = (argc >= 3 && args[2].is_range) ? &args[2] : rng;
        rows = rng->r2 - rng->r1 + 1;
        cols = rng->c2 - rng->c1 + 1;
        for (r = 0; r < rows; ++r) {
            for (c = 0; c < cols; ++c) {
                EvalVal v = eval_cell_at(ctx->wb, rng->sheet_idx, rng->r1 + r, rng->c1 + c);
                if (matches_criteria(&v, &crit)) {
                    EvalVal sv = eval_cell_at(ctx->wb, sum_rng->sheet_idx, sum_rng->r1 + r, sum_rng->c1 + c);
                    matched++;
                    if (sv.type == VAL_NUMBER) total += sv.num;
                }
            }
        }
        if (_stricmp(fn, "COUNTIF") == 0) return ev_num((double)matched);
        if (_stricmp(fn, "AVERAGEIF") == 0) return matched == 0 ? ev_err("#DIV/0!") : ev_num(total / (double)matched);
        return ev_num(total);
    }
    if (_stricmp(fn, "SUMIFS") == 0 || _stricmp(fn, "COUNTIFS") == 0) {
        int is_sum = (_stricmp(fn, "SUMIFS") == 0);
        int pair_start = is_sum ? 1 : 0;
        const FnArg *base_rng;
        int32_t r, c, rows, cols;
        double total = 0.0;
        int matched = 0;
        if (argc < pair_start + 2 || !args[0].is_range) return ev_err("#VALUE!");
        base_rng = &args[0];
        rows = base_rng->r2 - base_rng->r1 + 1;
        cols = base_rng->c2 - base_rng->c1 + 1;
        for (r = 0; r < rows; ++r) {
            for (c = 0; c < cols; ++c) {
                int all_ok = 1, p;
                for (p = pair_start; p + 1 < argc; p += 2) {
                    EvalVal cv, crit;
                    if (!args[p].is_range) { all_ok = 0; break; }
                    cv = eval_cell_at(ctx->wb, args[p].sheet_idx, args[p].r1 + r, args[p].c1 + c);
                    crit = arg_scalar(ctx, &args[p + 1]);
                    if (!matches_criteria(&cv, &crit)) { all_ok = 0; break; }
                }
                if (all_ok) {
                    matched++;
                    if (is_sum) {
                        EvalVal sv = eval_cell_at(ctx->wb, base_rng->sheet_idx, base_rng->r1 + r, base_rng->c1 + c);
                        if (sv.type == VAL_NUMBER) total += sv.num;
                    }
                }
            }
        }
        return is_sum ? ev_num(total) : ev_num((double)matched);
    }

    /* Lookups: VLOOKUP, HLOOKUP, INDEX, MATCH, CHOOSE */
    if (_stricmp(fn, "VLOOKUP") == 0) {
        EvalVal needle, col_v;
        int32_t r, col_idx;
        if (argc < 3 || !args[1].is_range) return ev_err("#VALUE!");
        needle = arg_scalar(ctx, &args[0]);
        col_v = arg_scalar(ctx, &args[2]);
        col_idx = (int32_t)ev_to_num(&col_v, NULL);
        if (col_idx < 1 || args[1].c1 + col_idx - 1 > args[1].c2) return ev_err("#REF!");
        for (r = args[1].r1; r <= args[1].r2; ++r) {
            EvalVal k = eval_cell_at(ctx->wb, args[1].sheet_idx, r, args[1].c1);
            if (matches_criteria(&k, &needle)) {
                return eval_cell_at(ctx->wb, args[1].sheet_idx, r, args[1].c1 + col_idx - 1);
            }
        }
        return ev_err("#N/A");
    }
    if (_stricmp(fn, "HLOOKUP") == 0) {
        EvalVal needle, row_v;
        int32_t c, row_idx;
        if (argc < 3 || !args[1].is_range) return ev_err("#VALUE!");
        needle = arg_scalar(ctx, &args[0]);
        row_v = arg_scalar(ctx, &args[2]);
        row_idx = (int32_t)ev_to_num(&row_v, NULL);
        if (row_idx < 1 || args[1].r1 + row_idx - 1 > args[1].r2) return ev_err("#REF!");
        for (c = args[1].c1; c <= args[1].c2; ++c) {
            EvalVal k = eval_cell_at(ctx->wb, args[1].sheet_idx, args[1].r1, c);
            if (matches_criteria(&k, &needle)) {
                return eval_cell_at(ctx->wb, args[1].sheet_idx, args[1].r1 + row_idx - 1, c);
            }
        }
        return ev_err("#N/A");
    }
    if (_stricmp(fn, "INDEX") == 0) {
        int32_t row_off, col_off = 1;
        if (argc < 2 || !args[0].is_range) return ev_err("#REF!");
        row_off = (int32_t)ev_to_num(&args[1].val, NULL);
        if (argc >= 3) col_off = (int32_t)ev_to_num(&args[2].val, NULL);
        if (row_off < 1 || col_off < 1 ||
            args[0].r1 + row_off - 1 > args[0].r2 ||
            args[0].c1 + col_off - 1 > args[0].c2) return ev_err("#REF!");
        return eval_cell_at(ctx->wb, args[0].sheet_idx, args[0].r1 + row_off - 1, args[0].c1 + col_off - 1);
    }
    if (_stricmp(fn, "MATCH") == 0) {
        EvalVal needle;
        int32_t r, c, idx = 1;
        if (argc < 2 || !args[1].is_range) return ev_err("#N/A");
        needle = arg_scalar(ctx, &args[0]);
        for (r = args[1].r1; r <= args[1].r2; ++r) {
            for (c = args[1].c1; c <= args[1].c2; ++c) {
                EvalVal v = eval_cell_at(ctx->wb, args[1].sheet_idx, r, c);
                if (matches_criteria(&v, &needle)) return ev_num((double)idx);
                idx++;
            }
        }
        return ev_err("#N/A");
    }
    if (_stricmp(fn, "CHOOSE") == 0) {
        int idx;
        if (argc < 2) return ev_err("#VALUE!");
        idx = (int)ev_to_num(&args[0].val, NULL);
        if (idx < 1 || idx >= argc) return ev_err("#VALUE!");
        return arg_scalar(ctx, &args[idx]);
    }

    /* Math Functions */
    if (_stricmp(fn, "PI") == 0) return ev_num(3.14159265358979323846);
    if (argc >= 1) {
        EvalVal a0 = arg_scalar(ctx, &args[0]);
        EvalVal a1 = (argc >= 2) ? arg_scalar(ctx, &args[1]) : ev_num(0.0);
        if (a0.type == VAL_ERROR) return a0;
        if (a1.type == VAL_ERROR) return a1;
        if (_stricmp(fn, "ABS") == 0) return ev_num(fabs(ev_to_num(&a0, NULL)));
        if (_stricmp(fn, "INT") == 0) return ev_num(floor(ev_to_num(&a0, NULL)));
        if (_stricmp(fn, "SQRT") == 0) {
            double v = ev_to_num(&a0, NULL);
            return v < 0.0 ? ev_err("#NUM!") : ev_num(sqrt(v));
        }
        if (_stricmp(fn, "POWER") == 0 || _stricmp(fn, "POW") == 0) {
            return ev_num(pow(ev_to_num(&a0, NULL), ev_to_num(&a1, NULL)));
        }
        if (_stricmp(fn, "MOD") == 0) {
            double a = ev_to_num(&a0, NULL), b = ev_to_num(&a1, NULL);
            return b == 0.0 ? ev_err("#DIV/0!") : ev_num(fmod(a, b));
        }
        if (_stricmp(fn, "ROUND") == 0 || _stricmp(fn, "ROUNDUP") == 0 || _stricmp(fn, "ROUNDDOWN") == 0) {
            double v = ev_to_num(&a0, NULL), f = pow(10.0, ev_to_num(&a1, NULL));
            if (_stricmp(fn, "ROUNDUP") == 0) return ev_num((v >= 0 ? ceil(v * f) : floor(v * f)) / f);
            if (_stricmp(fn, "ROUNDDOWN") == 0) return ev_num((v >= 0 ? floor(v * f) : ceil(v * f)) / f);
            return ev_num(floor(v * f + (v >= 0 ? 0.5 : -0.5)) / f);
        }
        if (_stricmp(fn, "LN") == 0) {
            double v = ev_to_num(&a0, NULL);
            return v <= 0.0 ? ev_err("#NUM!") : ev_num(log(v));
        }
        if (_stricmp(fn, "LOG") == 0 || _stricmp(fn, "LOG10") == 0) {
            double v = ev_to_num(&a0, NULL);
            return v <= 0.0 ? ev_err("#NUM!") : ev_num(log10(v));
        }
        if (_stricmp(fn, "EXP") == 0) return ev_num(exp(ev_to_num(&a0, NULL)));
    }

    /* Date & Time Functions (Excel/Gnumeric Serial Dates) */
    if (_stricmp(fn, "TODAY") == 0) {
        time_t now = time(NULL);
        struct tm *lt = localtime(&now);
        if (!lt) return ev_num(0.0);
        return ev_num(ymd_to_serial(lt->tm_year + 1900, lt->tm_mon + 1, lt->tm_mday));
    }
    if (_stricmp(fn, "DATE") == 0 && argc >= 3) {
        int y = (int)ev_to_num(&args[0].val, NULL);
        int m = (int)ev_to_num(&args[1].val, NULL);
        int d = (int)ev_to_num(&args[2].val, NULL);
        return ev_num(ymd_to_serial(y, m, d));
    }
    if (_stricmp(fn, "YEAR") == 0 || _stricmp(fn, "MONTH") == 0 || _stricmp(fn, "DAY") == 0) {
        int y, m, d;
        EvalVal a0 = (argc >= 1) ? arg_scalar(ctx, &args[0]) : ev_num(0.0);
        serial_to_ymd(ev_to_num(&a0, NULL), &y, &m, &d);
        if (_stricmp(fn, "YEAR") == 0) return ev_num((double)y);
        if (_stricmp(fn, "MONTH") == 0) return ev_num((double)m);
        return ev_num((double)d);
    }
    if (_stricmp(fn, "WEEKDAY") == 0 && argc >= 1) {
        EvalVal a0 = arg_scalar(ctx, &args[0]);
        long s = (long)floor(ev_to_num(&a0, NULL));
        return ev_num((double)(((s + 6) % 7 + 7) % 7 + 1)); /* 1=Sun..7=Sat */
    }
    if (_stricmp(fn, "DAYS") == 0 && argc >= 2) {
        EvalVal a0 = arg_scalar(ctx, &args[0]), a1 = arg_scalar(ctx, &args[1]);
        return ev_num(floor(ev_to_num(&a0, NULL)) - floor(ev_to_num(&a1, NULL)));
    }
    if (_stricmp(fn, "EDATE") == 0 && argc >= 2) {
        int y, m, d, add_m;
        EvalVal a0 = arg_scalar(ctx, &args[0]), a1 = arg_scalar(ctx, &args[1]);
        serial_to_ymd(ev_to_num(&a0, NULL), &y, &m, &d);
        add_m = (int)ev_to_num(&a1, NULL);
        m += add_m;
        while (m > 12) { m -= 12; y++; }
        while (m < 1) { m += 12; y--; }
        if (d > 28 && m == 2) d = 28;
        return ev_num(ymd_to_serial(y, m, d));
    }
    if (_stricmp(fn, "DATEDIF") == 0 && argc >= 3) {
        EvalVal a0 = arg_scalar(ctx, &args[0]), a1 = arg_scalar(ctx, &args[1]), a2 = arg_scalar(ctx, &args[2]);
        double s1 = floor(ev_to_num(&a0, NULL)), s2 = floor(ev_to_num(&a1, NULL));
        int y1, m1, d1, y2, m2, d2;
        if (s2 < s1) return ev_err("#NUM!");
        serial_to_ymd(s1, &y1, &m1, &d1);
        serial_to_ymd(s2, &y2, &m2, &d2);
        if (_stricmp(a2.str, "Y") == 0) return ev_num((double)((y2 - y1) - (m2 < m1 || (m2 == m1 && d2 < d1) ? 1 : 0)));
        if (_stricmp(a2.str, "M") == 0) return ev_num((double)((y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0)));
        return ev_num(s2 - s1);
    }

    /* Text Functions */
    if (_stricmp(fn, "CONCAT") == 0 || _stricmp(fn, "CONCATENATE") == 0) {
        char out[256] = {0};
        for (i = 0; i < argc; ++i) {
            if (args[i].is_range) {
                int32_t r, c;
                for (r = args[i].r1; r <= args[i].r2; ++r) {
                    for (c = args[i].c1; c <= args[i].c2; ++c) {
                        char piece[128];
                        EvalVal v = eval_cell_at(ctx->wb, args[i].sheet_idx, r, c);
                        ev_to_str(&v, piece, sizeof(piece));
                        strncat(out, piece, sizeof(out) - strlen(out) - 1);
                    }
                }
            } else {
                char piece[128];
                ev_to_str(&args[i].val, piece, sizeof(piece));
                strncat(out, piece, sizeof(out) - strlen(out) - 1);
            }
        }
        return ev_str(out);
    }
    if (argc >= 1) {
        char s0[256];
        EvalVal a0 = arg_scalar(ctx, &args[0]);
        ev_to_str(&a0, s0, sizeof(s0));
        if (_stricmp(fn, "LEN") == 0) return ev_num((double)strlen(s0));
        if (_stricmp(fn, "UPPER") == 0) {
            size_t k; for (k = 0; s0[k]; ++k) s0[k] = (char)toupper((unsigned char)s0[k]);
            return ev_str(s0);
        }
        if (_stricmp(fn, "LOWER") == 0) {
            size_t k; for (k = 0; s0[k]; ++k) s0[k] = (char)tolower((unsigned char)s0[k]);
            return ev_str(s0);
        }
        if (_stricmp(fn, "TRIM") == 0) {
            char *start = s0, *end;
            while (*start == ' ') start++;
            end = start + strlen(start);
            while (end > start && end[-1] == ' ') *(--end) = '\0';
            return ev_str(start);
        }
        if (_stricmp(fn, "LEFT") == 0) {
            int n = (argc >= 2) ? (int)ev_to_num(&args[1].val, NULL) : 1;
            if (n < 0) n = 0;
            if ((size_t)n < strlen(s0)) s0[n] = '\0';
            return ev_str(s0);
        }
        if (_stricmp(fn, "RIGHT") == 0) {
            int n = (argc >= 2) ? (int)ev_to_num(&args[1].val, NULL) : 1;
            size_t len = strlen(s0);
            if (n <= 0) return ev_str("");
            return ev_str((size_t)n >= len ? s0 : s0 + (len - (size_t)n));
        }
        if (_stricmp(fn, "MID") == 0 && argc >= 3) {
            int start = (int)ev_to_num(&args[1].val, NULL) - 1;
            int cnt = (int)ev_to_num(&args[2].val, NULL);
            size_t len = strlen(s0);
            char out[256] = {0};
            if (start < 0 || (size_t)start >= len || cnt <= 0) return ev_str("");
            if ((size_t)cnt >= sizeof(out)) cnt = (int)sizeof(out) - 1;
            strncpy(out, s0 + start, (size_t)cnt);
            return ev_str(out);
        }
        if (_stricmp(fn, "FIND") == 0 && argc >= 2) {
            char hay[256];
            EvalVal a1 = arg_scalar(ctx, &args[1]);
            const char *pos;
            ev_to_str(&a1, hay, sizeof(hay));
            pos = strstr(hay, s0);
            return pos ? ev_num((double)(pos - hay + 1)) : ev_err("#VALUE!");
        }
        if (_stricmp(fn, "SUBSTITUTE") == 0 && argc >= 3) {
            char old_s[128], new_s[128], out[256] = {0};
            EvalVal a1 = arg_scalar(ctx, &args[1]), a2 = arg_scalar(ctx, &args[2]);
            const char *cur = s0, *hit;
            size_t old_len;
            ev_to_str(&a1, old_s, sizeof(old_s));
            ev_to_str(&a2, new_s, sizeof(new_s));
            old_len = strlen(old_s);
            if (old_len == 0) return ev_str(s0);
            while ((hit = strstr(cur, old_s)) != NULL) {
                size_t chunk = (size_t)(hit - cur);
                if (strlen(out) + chunk < sizeof(out) - 1) strncat(out, cur, chunk);
                strncat(out, new_s, sizeof(out) - strlen(out) - 1);
                cur = hit + old_len;
            }
            strncat(out, cur, sizeof(out) - strlen(out) - 1);
            return ev_str(out);
        }
    }

    return ev_err("#NAME?");
}

static EvalVal parse_primary(EvalCtx *ctx) {
    skip_ws(ctx);
    if (*ctx->p == '\0') return ev_empty();

    if (*ctx->p == '"') {
        char buf[256];
        int i = 0;
        ctx->p++;
        while (*ctx->p) {
            if (*ctx->p == '"' && ctx->p[1] == '"') {
                if (i < 255) buf[i++] = '"';
                ctx->p += 2;
            } else if (*ctx->p == '"') {
                ctx->p++;
                break;
            } else {
                if (i < 255) buf[i++] = *ctx->p;
                ctx->p++;
            }
        }
        buf[i] = '\0';
        return ev_str(buf);
    }

    if (*ctx->p == '(') {
        EvalVal v;
        ctx->p++;
        v = parse_comparison(ctx);
        skip_ws(ctx);
        if (*ctx->p == ')') ctx->p++;
        else return ev_err("#SYNTAX!");
        return v;
    }

    if (*ctx->p == '-') {
        EvalVal v;
        ctx->p++;
        v = parse_primary(ctx);
        if (v.type == VAL_ERROR) return v;
        return ev_num(-ev_to_num(&v, NULL));
    }
    if (*ctx->p == '+') {
        ctx->p++;
        return parse_primary(ctx);
    }

    if (isdigit((unsigned char)*ctx->p) || *ctx->p == '.') {
        char *endp = NULL;
        double v = strtod(ctx->p, &endp);
        ctx->p = endp;
        if (*ctx->p == '%') { ctx->p++; v /= 100.0; }
        return ev_num(v);
    }

    if (isalpha((unsigned char)*ctx->p) || *ctx->p == '$' || *ctx->p == '\'') {
        char ident[64];
        int i = 0;
        if (*ctx->p == '\'') {
            ctx->p++;
            while (*ctx->p && *ctx->p != '\'' && i < 63) ident[i++] = *ctx->p++;
            if (*ctx->p == '\'') ctx->p++;
        } else {
            while (*ctx->p && (isalnum((unsigned char)*ctx->p) || *ctx->p == '$' || *ctx->p == '_' || *ctx->p == '.') && i < 63) {
                ident[i++] = *ctx->p++;
            }
        }
        ident[i] = '\0';
        skip_ws(ctx);

        if (*ctx->p == '(') {
            ctx->p++;
            return eval_function(ctx, ident);
        }

        if (*ctx->p == '!') {
            char ref[32];
            int32_t r, c;
            size_t si;
            ctx->p++;
            i = 0;
            while (*ctx->p && (isalnum((unsigned char)*ctx->p) || *ctx->p == '$') && i < 31) {
                ref[i++] = *ctx->p++;
            }
            ref[i] = '\0';
            if (!parse_a1(ref, &r, &c)) return ev_err("#REF!");
            if (!find_sheet_idx(ctx->wb, ident, &si)) return ev_err("#REF!");
            return eval_cell_at(ctx->wb, si, r, c);
        }

        if (_stricmp(ident, "TRUE") == 0) return ev_bool(1);
        if (_stricmp(ident, "FALSE") == 0) return ev_bool(0);

        {
            int32_t r, c;
            if (parse_a1(ident, &r, &c)) {
                return eval_cell_at(ctx->wb, ctx->sheet_idx, r, c);
            }
        }
        return ev_err("#NAME?");
    }

    return ev_err("#SYNTAX!");
}

static EvalVal parse_mul(EvalCtx *ctx) {
    EvalVal left = parse_primary(ctx);
    while (left.type != VAL_ERROR) {
        char op;
        EvalVal right;
        double a, b;
        skip_ws(ctx);
        if (*ctx->p != '*' && *ctx->p != '/' && *ctx->p != '^') break;
        op = *ctx->p++;
        right = parse_primary(ctx);
        if (right.type == VAL_ERROR) return right;
        a = ev_to_num(&left, NULL);
        b = ev_to_num(&right, NULL);
        if (op == '*') left = ev_num(a * b);
        else if (op == '^') left = ev_num(pow(a, b));
        else {
            if (b == 0.0) return ev_err("#DIV/0!");
            left = ev_num(a / b);
        }
    }
    return left;
}

static EvalVal parse_add(EvalCtx *ctx) {
    EvalVal left = parse_mul(ctx);
    while (left.type != VAL_ERROR) {
        char op;
        EvalVal right;
        skip_ws(ctx);
        if (*ctx->p != '+' && *ctx->p != '-') break;
        op = *ctx->p++;
        right = parse_mul(ctx);
        if (right.type == VAL_ERROR) return right;
        left = ev_num(op == '+' ? (ev_to_num(&left, NULL) + ev_to_num(&right, NULL))
                                : (ev_to_num(&left, NULL) - ev_to_num(&right, NULL)));
    }
    return left;
}

static EvalVal parse_concat(EvalCtx *ctx) {
    EvalVal left = parse_add(ctx);
    while (left.type != VAL_ERROR) {
        EvalVal right;
        char a[256], b[256];
        skip_ws(ctx);
        if (*ctx->p != '&') break;
        ctx->p++;
        right = parse_add(ctx);
        if (right.type == VAL_ERROR) return right;
        ev_to_str(&left, a, sizeof(a));
        ev_to_str(&right, b, sizeof(b));
        strncat(a, b, sizeof(a) - strlen(a) - 1);
        left = ev_str(a);
    }
    return left;
}

static EvalVal parse_comparison(EvalCtx *ctx) {
    EvalVal left = parse_concat(ctx);
    skip_ws(ctx);
    if (left.type != VAL_ERROR && (*ctx->p == '>' || *ctx->p == '<' || *ctx->p == '=')) {
        char c1 = *ctx->p++;
        char c2 = (*ctx->p == '=' || *ctx->p == '>') ? *ctx->p++ : '\0';
        EvalVal right = parse_concat(ctx);
        if (right.type == VAL_ERROR) return right;
        if (c1 == '=' && left.type == VAL_STRING && right.type == VAL_STRING) {
            return ev_bool(_stricmp(left.str, right.str) == 0);
        }
        if (c1 == '<' && c2 == '>' && left.type == VAL_STRING && right.type == VAL_STRING) {
            return ev_bool(_stricmp(left.str, right.str) != 0);
        }
        {
            double a = ev_to_num(&left, NULL), b = ev_to_num(&right, NULL);
            if (c1 == '>' && c2 == '=') return ev_bool(a >= b);
            if (c1 == '<' && c2 == '=') return ev_bool(a <= b);
            if (c1 == '<' && c2 == '>') return ev_bool(fabs(a - b) >= 1e-9);
            if (c1 == '>') return ev_bool(a > b);
            if (c1 == '<') return ev_bool(a < b);
            if (c1 == '=') return ev_bool(fabs(a - b) < 1e-9);
        }
    }
    return left;
}

void wb_recalculate(TallyWorkbook *wb) {
    size_t si, i;
    for (si = 0; si < wb->sheet_count; ++si) {
        TallySheet *s = &wb->sheets[si];
        for (i = 0; i < s->capacity; ++i) {
            s->slots[i].flags &= (uint8_t)(~(CELL_FLAG_EVALUATED | CELL_FLAG_VISITING));
        }
    }
    for (si = 0; si < wb->sheet_count; ++si) {
        TallySheet *s = &wb->sheets[si];
        for (i = 0; i < s->capacity; ++i) {
            uint64_t k = s->slots[i].key;
            if (k != CELL_KEY_EMPTY && k != CELL_KEY_TOMBSTONE) {
                eval_cell(wb, si, &s->slots[i]);
            }
        }
    }
}
