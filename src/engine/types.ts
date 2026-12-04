export type NumberFormat = 'general' | 'number' | 'currency' | 'percent' | 'integer';

export type HorizontalAlign = 'auto' | 'left' | 'center' | 'right';

export interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  align?: HorizontalAlign;
  numFormat?: NumberFormat;
  bgColor?: string;
  textColor?: string;
}

export type FormulaScalar = number | string | boolean | null;

export interface CellImage {
  /** Base64 data URL (e.g. data:image/png;base64,...) */
  dataUrl: string;
  /** MIME type such as image/png, image/jpeg, image/bmp, image/gif */
  mime: string;
  /** File extension without dot: png, jpg, bmp, gif, webp */
  ext: string;
  /** Original filename */
  name: string;
}

export interface CellData {
  /** Raw user entry, e.g. "42", "Revenue", or "=SUM(B2:B6)" */
  raw: string;
  /** Evaluated value after formula calculation */
  value: FormulaScalar;
  /** Optional error tag such as "#DIV/0!", "#REF!", "#CIRC!", "#NAME?", "#VALUE!" */
  error?: string;
  style?: CellStyle;
  /** Optional embedded in-cell image (sparse — omitted on normal cells) */
  image?: CellImage;
}

export interface SheetData {
  id: string;
  name: string;
  rows: number;
  cols: number;
  /** Sparse map keyed by "r,c" (0-indexed) */
  cells: Record<string, CellData>;
  colWidths: Record<number, number>;
}

export interface WorkbookData {
  name: string;
  sourceFormat: SpreadsheetFormat;
  activeSheetId: string;
  sheets: SheetData[];
}

export type SpreadsheetFormat = 'gnumeric' | 'xlsx' | 'ods' | 'csv' | 'tsv' | 'xml';

export interface CellCoord {
  row: number;
  col: number;
}

export interface CellRange {
  start: CellCoord;
  end: CellCoord;
}

export function coordKey(row: number, col: number): string {
  return `${row},${col}`;
}

export function parseCoordKey(key: string): CellCoord {
  const [r, c] = key.split(',').map(Number);
  return { row: r, col: c };
}

export function colIndexToLabel(col: number): string {
  let n = col;
  let label = '';
  while (n >= 0) {
    label = String.fromCharCode((n % 26) + 65) + label;
    n = Math.floor(n / 26) - 1;
  }
  return label;
}

export function colLabelToIndex(label: string): number {
  const clean = label.replace(/\$/g, '').toUpperCase();
  let result = 0;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    if (code < 65 || code > 90) return -1;
    result = result * 26 + (code - 64);
  }
  return result - 1;
}

export function coordToA1(row: number, col: number): string {
  return `${colIndexToLabel(col)}${row + 1}`;
}

export function parseA1(ref: string): CellCoord | null {
  const match = ref.trim().match(/^\$?([A-Za-z]{1,3})\$?(\d+)$/);
  if (!match) return null;
  const col = colLabelToIndex(match[1]);
  const row = parseInt(match[2], 10) - 1;
  if (col < 0 || row < 0 || Number.isNaN(row)) return null;
  return { row, col };
}

export function normalizeRange(range: CellRange): {
  minRow: number;
  maxRow: number;
  minCol: number;
  maxCol: number;
} {
  return {
    minRow: Math.min(range.start.row, range.end.row),
    maxRow: Math.max(range.start.row, range.end.row),
    minCol: Math.min(range.start.col, range.end.col),
    maxCol: Math.max(range.start.col, range.end.col),
  };
}

export function formatCellValue(cell: CellData | undefined): string {
  if (!cell) return '';
  if (cell.error) return cell.error;
  if (cell.value === null || cell.value === undefined) return '';
  if (typeof cell.value === 'boolean') return cell.value ? 'TRUE' : 'FALSE';
  if (typeof cell.value === 'string') return cell.value;

  const num = cell.value;
  if (!Number.isFinite(num)) return '#NUM!';

  const fmt = cell.style?.numFormat ?? 'general';
  switch (fmt) {
    case 'currency':
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(num);
    case 'percent':
      return `${(num * 100).toFixed(1)}%`;
    case 'integer':
      return new Intl.NumberFormat('en-US', {
        maximumFractionDigits: 0,
      }).format(num);
    case 'number':
      return new Intl.NumberFormat('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(num);
    case 'general':
    default: {
      if (Number.isInteger(num)) return String(num);
      const rounded = Number(num.toFixed(6));
      return String(rounded);
    }
  }
}

export function parseLiteralRaw(raw: string): FormulaScalar {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (trimmed.toUpperCase() === 'TRUE') return true;
  if (trimmed.toUpperCase() === 'FALSE') return false;

  // Allow plain numbers, currency strings like $1,234.50, or percentages like 12.5%
  if (/^-?\$?\d{1,3}(,\d{3})*(\.\d+)?$/.test(trimmed) || /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(trimmed)) {
    const cleaned = trimmed.replace(/[$,]/g, '');
    const n = Number(cleaned);
    if (!Number.isNaN(n)) return n;
  }
  if (/^-?\d+(\.\d+)?%$/.test(trimmed)) {
    const n = Number(trimmed.slice(0, -1));
    if (!Number.isNaN(n)) return n / 100;
  }
  return raw;
}
