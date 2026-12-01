import {
  CellData,
  FormulaScalar,
  SheetData,
  WorkbookData,
  coordKey,
  parseA1,
  parseLiteralRaw,
} from './types';

class FormulaError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

type TokenType =
  | 'NUMBER'
  | 'STRING'
  | 'IDENT'
  | 'OP'
  | 'LPAREN'
  | 'RPAREN'
  | 'COMMA'
  | 'COLON'
  | 'BANG'
  | 'EOF';

interface Token {
  type: TokenType;
  value: string;
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // String literal
    if (ch === '"') {
      i++;
      let str = '';
      while (i < len) {
        if (input[i] === '"' && input[i + 1] === '"') {
          str += '"';
          i += 2;
        } else if (input[i] === '"') {
          i++;
          break;
        } else {
          str += input[i++];
        }
      }
      tokens.push({ type: 'STRING', value: str });
      continue;
    }

    // Quoted sheet name e.g. 'Budget Q4'!A1
    if (ch === "'") {
      i++;
      let ident = '';
      while (i < len) {
        if (input[i] === "'" && input[i + 1] === "'") {
          ident += "'";
          i += 2;
        } else if (input[i] === "'") {
          i++;
          break;
        } else {
          ident += input[i++];
        }
      }
      tokens.push({ type: 'IDENT', value: ident });
      continue;
    }

    // Number
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(input[i + 1] || ''))) {
      let num = '';
      while (i < len && /[\d.]/.test(input[i])) {
        num += input[i++];
      }
      if (i < len && /[eE]/.test(input[i])) {
        num += input[i++];
        if (i < len && /[+-]/.test(input[i])) {
          num += input[i++];
        }
        while (i < len && /\d/.test(input[i])) {
          num += input[i++];
        }
      }
      if (i < len && input[i] === '%') {
        i++;
        tokens.push({ type: 'NUMBER', value: String(Number(num) / 100) });
      } else {
        tokens.push({ type: 'NUMBER', value: num });
      }
      continue;
    }

    // Two-character comparison operators
    const two = input.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '<>' || two === '!=') {
      tokens.push({ type: 'OP', value: two });
      i += 2;
      continue;
    }

    if ('+-*/^&=< >'.includes(ch) && ch !== ' ') {
      tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: ch });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ch });
      i++;
      continue;
    }
    if (ch === ',' || ch === ';') {
      tokens.push({ type: 'COMMA', value: ',' });
      i++;
      continue;
    }
    if (ch === ':') {
      tokens.push({ type: 'COLON', value: ':' });
      i++;
      continue;
    }
    if (ch === '!') {
      tokens.push({ type: 'BANG', value: '!' });
      i++;
      continue;
    }

    // Identifier / Cell Ref ($A$1, SUM, Sheet2, etc.)
    if (/[A-Za-z_$]/.test(ch)) {
      let ident = '';
      while (i < len && /[A-Za-z0-9_$.]/.test(input[i])) {
        ident += input[i++];
      }
      tokens.push({ type: 'IDENT', value: ident });
      continue;
    }

    throw new FormulaError('#SYNTAX!');
  }

  tokens.push({ type: 'EOF', value: '' });
  return tokens;
}

type EvalArg = FormulaScalar | FormulaScalar[][];

interface EvalContext {
  workbook: WorkbookData;
  currentSheet: SheetData;
  getCellValue: (sheetId: string, row: number, col: number) => FormulaScalar;
}

function toNumber(v: FormulaScalar): number {
  if (v === null || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(v);
  if (Number.isNaN(n)) throw new FormulaError('#VALUE!');
  return n;
}

function toStringVal(v: FormulaScalar): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}

function toBool(v: FormulaScalar): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    if (v.toUpperCase() === 'TRUE') return true;
    if (v.toUpperCase() === 'FALSE' || v === '') return false;
    return true;
  }
  return false;
}

function flattenNumeric(args: EvalArg[]): number[] {
  const out: number[] = [];
  for (const arg of args) {
    if (Array.isArray(arg)) {
      for (const row of arg) {
        for (const v of row) {
          if (typeof v === 'number' && Number.isFinite(v)) out.push(v);
        }
      }
    } else if (typeof arg === 'number' && Number.isFinite(arg)) {
      out.push(arg);
    } else if (typeof arg === 'string' && arg.trim() !== '') {
      const n = Number(arg);
      if (!Number.isNaN(n)) out.push(n);
    }
  }
  return out;
}

function flattenAll(args: EvalArg[]): FormulaScalar[] {
  const out: FormulaScalar[] = [];
  for (const arg of args) {
    if (Array.isArray(arg)) {
      for (const row of arg) {
        for (const v of row) out.push(v);
      }
    } else {
      out.push(arg);
    }
  }
  return out;
}

function matchesCriteria(val: FormulaScalar, criteria: FormulaScalar): boolean {
  if (criteria === null) return val === null || val === '';
  const critStr = String(criteria).trim();
  const opMatch = critStr.match(/^(>=|<=|<>|!=|>|<|=)(.*)$/);
  if (opMatch) {
    const [, op, rhsRaw] = opMatch;
    const rhsNum = Number(rhsRaw);
    const valNum = typeof val === 'number' ? val : Number(val);
    const numeric = !Number.isNaN(rhsNum) && !Number.isNaN(valNum) && val !== null && val !== '';
    switch (op) {
      case '>':
        return numeric && valNum > rhsNum;
      case '>=':
        return numeric && valNum >= rhsNum;
      case '<':
        return numeric && valNum < rhsNum;
      case '<=':
        return numeric && valNum <= rhsNum;
      case '=':
        return numeric ? valNum === rhsNum : toStringVal(val).toLowerCase() === rhsRaw.toLowerCase();
      case '<>':
      case '!=':
        return numeric ? valNum !== rhsNum : toStringVal(val).toLowerCase() !== rhsRaw.toLowerCase();
    }
  }
  if (typeof val === 'number' && !Number.isNaN(Number(critStr)) && critStr !== '') {
    return val === Number(critStr);
  }
  return toStringVal(val).toLowerCase() === critStr.toLowerCase();
}

function callFunction(name: string, args: EvalArg[]): FormulaScalar {
  const fn = name.toUpperCase();
  const scalar = (idx: number): FormulaScalar => {
    const a = args[idx];
    if (a === undefined) return null;
    if (Array.isArray(a)) return a[0]?.[0] ?? null;
    return a;
  };

  switch (fn) {
    case 'SUM': {
      return flattenNumeric(args).reduce((acc, n) => acc + n, 0);
    }
    case 'AVERAGE':
    case 'AVG': {
      const nums = flattenNumeric(args);
      if (nums.length === 0) throw new FormulaError('#DIV/0!');
      return nums.reduce((a, b) => a + b, 0) / nums.length;
    }
    case 'MIN': {
      const nums = flattenNumeric(args);
      return nums.length === 0 ? 0 : Math.min(...nums);
    }
    case 'MAX': {
      const nums = flattenNumeric(args);
      return nums.length === 0 ? 0 : Math.max(...nums);
    }
    case 'COUNT': {
      return flattenNumeric(args).length;
    }
    case 'COUNTA': {
      return flattenAll(args).filter((v) => v !== null && v !== '').length;
    }
    case 'MEDIAN': {
      const nums = flattenNumeric(args).sort((a, b) => a - b);
      if (nums.length === 0) throw new FormulaError('#NUM!');
      const mid = Math.floor(nums.length / 2);
      return nums.length % 2 === 0 ? (nums[mid - 1] + nums[mid]) / 2 : nums[mid];
    }
    case 'STDEV':
    case 'STDEV.S': {
      const nums = flattenNumeric(args);
      if (nums.length < 2) throw new FormulaError('#DIV/0!');
      const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
      const variance = nums.reduce((acc, n) => acc + (n - mean) ** 2, 0) / (nums.length - 1);
      return Math.sqrt(variance);
    }
    case 'PRODUCT': {
      const nums = flattenNumeric(args);
      return nums.length === 0 ? 0 : nums.reduce((a, b) => a * b, 1);
    }
    case 'IF': {
      const cond = toBool(scalar(0));
      return cond ? scalar(1) : args.length >= 3 ? scalar(2) : false;
    }
    case 'AND': {
      const vals = flattenAll(args);
      return vals.every((v) => toBool(v));
    }
    case 'OR': {
      const vals = flattenAll(args);
      return vals.some((v) => toBool(v));
    }
    case 'NOT': {
      return !toBool(scalar(0));
    }
    case 'ABS':
      return Math.abs(toNumber(scalar(0)));
    case 'SQRT': {
      const n = toNumber(scalar(0));
      if (n < 0) throw new FormulaError('#NUM!');
      return Math.sqrt(n);
    }
    case 'POW':
    case 'POWER':
      return Math.pow(toNumber(scalar(0)), toNumber(scalar(1)));
    case 'ROUND': {
      const n = toNumber(scalar(0));
      const digits = args.length > 1 ? toNumber(scalar(1)) : 0;
      const factor = Math.pow(10, digits);
      return Math.round(n * factor) / factor;
    }
    case 'FLOOR':
      return Math.floor(toNumber(scalar(0)));
    case 'CEIL':
    case 'CEILING':
      return Math.ceil(toNumber(scalar(0)));
    case 'MOD': {
      const a = toNumber(scalar(0));
      const b = toNumber(scalar(1));
      if (b === 0) throw new FormulaError('#DIV/0!');
      return a % b;
    }
    case 'LN': {
      const n = toNumber(scalar(0));
      if (n <= 0) throw new FormulaError('#NUM!');
      return Math.log(n);
    }
    case 'LOG':
    case 'LOG10': {
      const n = toNumber(scalar(0));
      if (n <= 0) throw new FormulaError('#NUM!');
      return Math.log10(n);
    }
    case 'EXP':
      return Math.exp(toNumber(scalar(0)));
    case 'PI':
      return Math.PI;
    case 'COUNTIF': {
      const vals = flattenAll([args[0] ?? null]);
      const crit = scalar(1);
      return vals.filter((v) => matchesCriteria(v, crit)).length;
    }
    case 'SUMIF': {
      const rangeVals = flattenAll([args[0] ?? null]);
      const crit = scalar(1);
      const sumVals = args.length >= 3 ? flattenAll([args[2]]) : rangeVals;
      let total = 0;
      for (let i = 0; i < rangeVals.length; i++) {
        if (matchesCriteria(rangeVals[i], crit)) {
          const s = sumVals[i];
          if (typeof s === 'number') total += s;
        }
      }
      return total;
    }
    case 'CONCAT':
    case 'CONCATENATE':
      return flattenAll(args).map(toStringVal).join('');
    case 'LEN':
      return toStringVal(scalar(0)).length;
    case 'UPPER':
      return toStringVal(scalar(0)).toUpperCase();
    case 'LOWER':
      return toStringVal(scalar(0)).toLowerCase();
    case 'TRIM':
      return toStringVal(scalar(0)).trim();
    case 'LEFT': {
      const s = toStringVal(scalar(0));
      const n = args.length > 1 ? toNumber(scalar(1)) : 1;
      return s.slice(0, Math.max(0, n));
    }
    case 'RIGHT': {
      const s = toStringVal(scalar(0));
      const n = args.length > 1 ? toNumber(scalar(1)) : 1;
      return n <= 0 ? '' : s.slice(-n);
    }
    case 'VLOOKUP': {
      const lookup = scalar(0);
      const table = args[1];
      const colIdx = Math.floor(toNumber(scalar(2)));
      if (!Array.isArray(table) || colIdx < 1) throw new FormulaError('#REF!');
      for (const row of table) {
        if (row[0] === lookup || toStringVal(row[0]).toLowerCase() === toStringVal(lookup).toLowerCase()) {
          if (colIdx > row.length) throw new FormulaError('#REF!');
          return row[colIdx - 1] ?? null;
        }
      }
      throw new FormulaError('#N/A');
    }
    case 'TODAY': {
      return new Date().toISOString().slice(0, 10);
    }
    default:
      throw new FormulaError('#NAME?');
  }
}

class Parser {
  private tokens: Token[];
  private pos = 0;
  private ctx: EvalContext;

  constructor(tokens: Token[], ctx: EvalContext) {
    this.tokens = tokens;
    this.ctx = ctx;
  }

  private peek(offset = 0): Token {
    return this.tokens[this.pos + offset] ?? { type: 'EOF', value: '' };
  }

  private consume(): Token {
    return this.tokens[this.pos++] ?? { type: 'EOF', value: '' };
  }

  parseExpression(): FormulaScalar {
    const val = this.parseComparison();
    if (this.peek().type !== 'EOF') {
      throw new FormulaError('#SYNTAX!');
    }
    return val;
  }

  private parseComparison(): FormulaScalar {
    let left = this.parseConcat();
    while (
      this.peek().type === 'OP' &&
      ['=', '<>', '!=', '<', '<=', '>', '>='].includes(this.peek().value)
    ) {
      const op = this.consume().value;
      const right = this.parseConcat();
      if (op === '=') {
        left =
          typeof left === 'string' && typeof right === 'string'
            ? left.toLowerCase() === right.toLowerCase()
            : left === right;
      } else if (op === '<>' || op === '!=') {
        left = left !== right;
      } else {
        const a = toNumber(left);
        const b = toNumber(right);
        if (op === '<') left = a < b;
        else if (op === '<=') left = a <= b;
        else if (op === '>') left = a > b;
        else if (op === '>=') left = a >= b;
      }
    }
    return left;
  }

  private parseConcat(): FormulaScalar {
    let left = this.parseAdditive();
    while (this.peek().type === 'OP' && this.peek().value === '&') {
      this.consume();
      const right = this.parseAdditive();
      left = toStringVal(left) + toStringVal(right);
    }
    return left;
  }

  private parseAdditive(): FormulaScalar {
    let left = this.parseMultiplicative();
    while (this.peek().type === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const right = this.parseMultiplicative();
      const a = toNumber(left);
      const b = toNumber(right);
      left = op === '+' ? a + b : a - b;
    }
    return left;
  }

  private parseMultiplicative(): FormulaScalar {
    let left = this.parsePower();
    while (this.peek().type === 'OP' && (this.peek().value === '*' || this.peek().value === '/')) {
      const op = this.consume().value;
      const right = this.parsePower();
      const a = toNumber(left);
      const b = toNumber(right);
      if (op === '/') {
        if (b === 0) throw new FormulaError('#DIV/0!');
        left = a / b;
      } else {
        left = a * b;
      }
    }
    return left;
  }

  private parsePower(): FormulaScalar {
    let base = this.parseUnary();
    while (this.peek().type === 'OP' && this.peek().value === '^') {
      this.consume();
      const exp = this.parseUnary();
      base = Math.pow(toNumber(base), toNumber(exp));
    }
    return base;
  }

  private parseUnary(): FormulaScalar {
    if (this.peek().type === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const val = toNumber(this.parseUnary());
      return op === '-' ? -val : val;
    }
    return this.parsePrimary();
  }

  private resolveSheet(sheetName: string): SheetData {
    const found = this.ctx.workbook.sheets.find(
      (s) => s.name.toLowerCase() === sheetName.toLowerCase()
    );
    if (!found) throw new FormulaError('#REF!');
    return found;
  }

  private parseArgument(): EvalArg {
    // Check if this argument is a range: [Sheet!]A1:B2
    const savePos = this.pos;
    if (this.peek().type === 'IDENT') {
      let targetSheet = this.ctx.currentSheet;
      let startRefToken = this.peek();

      if (this.peek(1).type === 'BANG' && this.peek(2).type === 'IDENT') {
        targetSheet = this.resolveSheet(this.consume().value);
        this.consume(); // BANG
        startRefToken = this.peek();
      }

      if (this.peek(1).type === 'COLON' && this.peek(2).type === 'IDENT') {
        const startCoord = parseA1(startRefToken.value);
        this.consume(); // startRef
        this.consume(); // COLON
        const endCoord = parseA1(this.consume().value);
        if (!startCoord || !endCoord) throw new FormulaError('#REF!');

        const minR = Math.min(startCoord.row, endCoord.row);
        const maxR = Math.max(startCoord.row, endCoord.row);
        const minC = Math.min(startCoord.col, endCoord.col);
        const maxC = Math.max(startCoord.col, endCoord.col);

        const matrix: FormulaScalar[][] = [];
        for (let r = minR; r <= maxR; r++) {
          const rowVals: FormulaScalar[] = [];
          for (let c = minC; c <= maxC; c++) {
            rowVals.push(this.ctx.getCellValue(targetSheet.id, r, c));
          }
          matrix.push(rowVals);
        }
        return matrix;
      }
      this.pos = savePos;
    }

    return this.parseComparison();
  }

  private parsePrimary(): FormulaScalar {
    const tok = this.peek();

    if (tok.type === 'NUMBER') {
      this.consume();
      return Number(tok.value);
    }

    if (tok.type === 'STRING') {
      this.consume();
      return tok.value;
    }

    if (tok.type === 'LPAREN') {
      this.consume();
      const val = this.parseComparison();
      if (this.peek().type !== 'RPAREN') throw new FormulaError('#SYNTAX!');
      this.consume();
      return val;
    }

    if (tok.type === 'IDENT') {
      const ident = this.consume().value;

      // Function call: FUNC(arg1, arg2)
      if (this.peek().type === 'LPAREN') {
        this.consume();
        const args: EvalArg[] = [];
        if (this.peek().type !== 'RPAREN') {
          args.push(this.parseArgument());
          while (this.peek().type === 'COMMA') {
            this.consume();
            args.push(this.parseArgument());
          }
        }
        if (this.peek().type !== 'RPAREN') throw new FormulaError('#SYNTAX!');
        this.consume();
        return callFunction(ident, args);
      }

      // Cross-sheet reference: Sheet2!A1
      if (this.peek().type === 'BANG') {
        this.consume();
        const refTok = this.consume();
        if (refTok.type !== 'IDENT') throw new FormulaError('#REF!');
        const sheet = this.resolveSheet(ident);
        const coord = parseA1(refTok.value);
        if (!coord) throw new FormulaError('#REF!');
        return this.ctx.getCellValue(sheet.id, coord.row, coord.col);
      }

      if (ident.toUpperCase() === 'TRUE') return true;
      if (ident.toUpperCase() === 'FALSE') return false;

      // Local cell reference
      const coord = parseA1(ident);
      if (coord) {
        return this.ctx.getCellValue(this.ctx.currentSheet.id, coord.row, coord.col);
      }

      throw new FormulaError('#NAME?');
    }

    throw new FormulaError('#SYNTAX!');
  }
}

/**
 * Re-evaluates all formulas across all sheets in the workbook with cycle detection.
 */
export function recalculateWorkbook(workbook: WorkbookData): WorkbookData {
  const sheetMap = new Map<string, SheetData>();
  const newSheets: SheetData[] = workbook.sheets.map((s) => {
    const clonedCells: Record<string, CellData> = {};
    for (const [k, c] of Object.entries(s.cells)) {
      clonedCells[k] = { ...c, error: undefined };
    }
    const copy: SheetData = { ...s, cells: clonedCells };
    sheetMap.set(copy.id, copy);
    return copy;
  });

  const resultWorkbook: WorkbookData = { ...workbook, sheets: newSheets };
  const evaluated = new Set<string>();
  const visiting = new Set<string>();

  const evalCell = (sheetId: string, row: number, col: number): FormulaScalar => {
    const sheet = sheetMap.get(sheetId);
    if (!sheet) throw new FormulaError('#REF!');
    const key = coordKey(row, col);
    const cell = sheet.cells[key];
    if (!cell) return null;

    const fullId = `${sheetId}:${key}`;
    if (evaluated.has(fullId)) {
      if (cell.error) throw new FormulaError(cell.error);
      return cell.value;
    }

    if (visiting.has(fullId)) {
      cell.error = '#CIRC!';
      cell.value = null;
      throw new FormulaError('#CIRC!');
    }

    visiting.add(fullId);

    try {
      const raw = cell.raw.trim();
      if (raw.startsWith('=')) {
        const expr = raw.slice(1).trim();
        if (!expr) {
          cell.value = '';
        } else {
          const tokens = tokenize(expr);
          const parser = new Parser(tokens, {
            workbook: resultWorkbook,
            currentSheet: sheet,
            getCellValue: evalCell,
          });
          cell.value = parser.parseExpression();
          cell.error = undefined;
        }
      } else {
        cell.value = parseLiteralRaw(cell.raw);
        cell.error = undefined;
      }
    } catch (err) {
      if (err instanceof FormulaError) {
        cell.error = err.code;
      } else {
        cell.error = '#ERR!';
      }
      cell.value = null;
    } finally {
      visiting.delete(fullId);
      evaluated.add(fullId);
    }

    if (cell.error) throw new FormulaError(cell.error);
    return cell.value;
  };

  for (const sheet of newSheets) {
    for (const key of Object.keys(sheet.cells)) {
      const [r, c] = key.split(',').map(Number);
      try {
        evalCell(sheet.id, r, c);
      } catch {
        // Error already recorded on the cell
      }
    }
  }

  return resultWorkbook;
}
