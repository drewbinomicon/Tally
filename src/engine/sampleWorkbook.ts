import { CellData, SheetData, WorkbookData, coordKey } from './types';
import { recalculateWorkbook } from './formulaEngine';

function cell(
  raw: string,
  style?: CellData['style']
): CellData {
  return { raw, value: null, style };
}

export function createBudgetSampleWorkbook(): WorkbookData {
  const budgetCells: Record<string, CellData> = {
    [coordKey(0, 0)]: cell('Tally FLTK — Q1 Engineering & Hardware Budget', { bold: true }),
    [coordKey(2, 0)]: cell('Line Item', { bold: true, bgColor: '#EEF2F6' }),
    [coordKey(2, 1)]: cell('Category', { bold: true, bgColor: '#EEF2F6' }),
    [coordKey(2, 2)]: cell('Planned', { bold: true, align: 'right', bgColor: '#EEF2F6' }),
    [coordKey(2, 3)]: cell('Actual', { bold: true, align: 'right', bgColor: '#EEF2F6' }),
    [coordKey(2, 4)]: cell('Variance', { bold: true, align: 'right', bgColor: '#EEF2F6' }),
    [coordKey(2, 5)]: cell('Share', { bold: true, align: 'right', bgColor: '#EEF2F6' }),
    [coordKey(2, 6)]: cell('Status', { bold: true, align: 'center', bgColor: '#EEF2F6' }),

    [coordKey(3, 0)]: cell('Linux Build Server (ARM64 + x86)'),
    [coordKey(3, 1)]: cell('Infrastructure'),
    [coordKey(3, 2)]: cell('1450', { numFormat: 'currency' }),
    [coordKey(3, 3)]: cell('1380', { numFormat: 'currency' }),
    [coordKey(3, 4)]: cell('=C4-D4', { numFormat: 'currency' }),
    [coordKey(3, 5)]: cell('=D4/$D$10', { numFormat: 'percent' }),
    [coordKey(3, 6)]: cell('=IF(E4>=0,"Under","Over")', { align: 'center' }),

    [coordKey(4, 0)]: cell('FLTK HiDPI Test Display'),
    [coordKey(4, 1)]: cell('Hardware'),
    [coordKey(4, 2)]: cell('680', { numFormat: 'currency' }),
    [coordKey(4, 3)]: cell('715', { numFormat: 'currency' }),
    [coordKey(4, 4)]: cell('=C5-D5', { numFormat: 'currency' }),
    [coordKey(4, 5)]: cell('=D5/$D$10', { numFormat: 'percent' }),
    [coordKey(4, 6)]: cell('=IF(E5>=0,"Under","Over")', { align: 'center' }),

    [coordKey(5, 0)]: cell('Spreadsheet Fuzzing Corpus'),
    [coordKey(5, 1)]: cell('QA'),
    [coordKey(5, 2)]: cell('420', { numFormat: 'currency' }),
    [coordKey(5, 3)]: cell('390', { numFormat: 'currency' }),
    [coordKey(5, 4)]: cell('=C6-D6', { numFormat: 'currency' }),
    [coordKey(5, 5)]: cell('=D6/$D$10', { numFormat: 'percent' }),
    [coordKey(5, 6)]: cell('=IF(E6>=0,"Under","Over")', { align: 'center' }),

    [coordKey(6, 0)]: cell('Code Signing Certificate'),
    [coordKey(6, 1)]: cell('Release'),
    [coordKey(6, 2)]: cell('320', { numFormat: 'currency' }),
    [coordKey(6, 3)]: cell('320', { numFormat: 'currency' }),
    [coordKey(6, 4)]: cell('=C7-D7', { numFormat: 'currency' }),
    [coordKey(6, 5)]: cell('=D7/$D$10', { numFormat: 'percent' }),
    [coordKey(6, 6)]: cell('=IF(E7>=0,"Under","Over")', { align: 'center' }),

    [coordKey(7, 0)]: cell('Documentation & Packaging'),
    [coordKey(7, 1)]: cell('Release'),
    [coordKey(7, 2)]: cell('550', { numFormat: 'currency' }),
    [coordKey(7, 3)]: cell('485', { numFormat: 'currency' }),
    [coordKey(7, 4)]: cell('=C8-D8', { numFormat: 'currency' }),
    [coordKey(7, 5)]: cell('=D8/$D$10', { numFormat: 'percent' }),
    [coordKey(7, 6)]: cell('=IF(E8>=0,"Under","Over")', { align: 'center' }),

    [coordKey(8, 0)]: cell('Cross-Platform CI Runners'),
    [coordKey(8, 1)]: cell('Infrastructure'),
    [coordKey(8, 2)]: cell('290', { numFormat: 'currency' }),
    [coordKey(8, 3)]: cell('264', { numFormat: 'currency' }),
    [coordKey(8, 4)]: cell('=C9-D9', { numFormat: 'currency' }),
    [coordKey(8, 5)]: cell('=D9/$D$10', { numFormat: 'percent' }),
    [coordKey(8, 6)]: cell('=IF(E9>=0,"Under","Over")', { align: 'center' }),

    [coordKey(9, 0)]: cell('Total', { bold: true, bgColor: '#F3F6FA' }),
    [coordKey(9, 1)]: cell('=COUNTA(A4:A9)&" items"', { italic: true, bgColor: '#F3F6FA' }),
    [coordKey(9, 2)]: cell('=SUM(C4:C9)', { bold: true, numFormat: 'currency', bgColor: '#F3F6FA' }),
    [coordKey(9, 3)]: cell('=SUM(D4:D9)', { bold: true, numFormat: 'currency', bgColor: '#F3F6FA' }),
    [coordKey(9, 4)]: cell('=SUM(E4:E9)', { bold: true, numFormat: 'currency', bgColor: '#F3F6FA' }),
    [coordKey(9, 5)]: cell('=SUM(F4:F9)', { bold: true, numFormat: 'percent', bgColor: '#F3F6FA' }),
    [coordKey(9, 6)]: cell('=IF(E10>=0,"On Track","Over")', { bold: true, align: 'center', bgColor: '#F3F6FA' }),

    [coordKey(11, 0)]: cell('Summary Metrics', { bold: true }),
    [coordKey(12, 0)]: cell('Average Line Spend'),
    [coordKey(12, 1)]: cell('=AVERAGE(D4:D9)', { numFormat: 'currency' }),
    [coordKey(13, 0)]: cell('Infrastructure Subtotal'),
    [coordKey(13, 1)]: cell('=SUMIF(B4:B9,"Infrastructure",D4:D9)', { numFormat: 'currency' }),
    [coordKey(14, 0)]: cell('Largest Single Item'),
    [coordKey(14, 1)]: cell('=MAX(D4:D9)', { numFormat: 'currency' }),
    [coordKey(15, 0)]: cell('Target RAM Footprint (from Benchmarks)'),
    [coordKey(15, 1)]: cell('=Benchmarks!C4&" MB"'),
  };

  const benchmarkCells: Record<string, CellData> = {
    [coordKey(0, 0)]: cell('Gnumeric (GTK3) vs Tally (FLTK 1.4) Footprint Targets', { bold: true }),
    [coordKey(2, 0)]: cell('Metric', { bold: true, bgColor: '#EEF2F6' }),
    [coordKey(2, 1)]: cell('Gnumeric (GTK3)', { bold: true, align: 'right', bgColor: '#EEF2F6' }),
    [coordKey(2, 2)]: cell('Tally (FLTK 1.4)', { bold: true, align: 'right', bgColor: '#EEF2F6' }),
    [coordKey(2, 3)]: cell('Reduction', { bold: true, align: 'right', bgColor: '#EEF2F6' }),
    [coordKey(2, 4)]: cell('Unit', { bold: true, bgColor: '#EEF2F6' }),

    [coordKey(3, 0)]: cell('Idle Resident Memory (RSS)'),
    [coordKey(3, 1)]: cell('48.5', { numFormat: 'number' }),
    [coordKey(3, 2)]: cell('6.4', { numFormat: 'number' }),
    [coordKey(3, 3)]: cell('=(B4-C4)/B4', { numFormat: 'percent' }),
    [coordKey(3, 4)]: cell('MB'),

    [coordKey(4, 0)]: cell('Cold Launch Time'),
    [coordKey(4, 1)]: cell('410', { numFormat: 'integer' }),
    [coordKey(4, 2)]: cell('38', { numFormat: 'integer' }),
    [coordKey(4, 3)]: cell('=(B5-C5)/B5', { numFormat: 'percent' }),
    [coordKey(4, 4)]: cell('ms'),

    [coordKey(5, 0)]: cell('Shared Library Dependencies'),
    [coordKey(5, 1)]: cell('114', { numFormat: 'integer' }),
    [coordKey(5, 2)]: cell('14', { numFormat: 'integer' }),
    [coordKey(5, 3)]: cell('=(B6-C6)/B6', { numFormat: 'percent' }),
    [coordKey(5, 4)]: cell('libraries'),

    [coordKey(6, 0)]: cell('Stripped Binary + Plugins'),
    [coordKey(6, 1)]: cell('32.0', { numFormat: 'number' }),
    [coordKey(6, 2)]: cell('1.8', { numFormat: 'number' }),
    [coordKey(6, 3)]: cell('=(B7-C7)/B7', { numFormat: 'percent' }),
    [coordKey(6, 4)]: cell('MB'),

    [coordKey(8, 0)]: cell('Average Reduction Across Metrics', { bold: true }),
    [coordKey(8, 3)]: cell('=AVERAGE(D4:D7)', { bold: true, numFormat: 'percent' }),
  };

  const budgetSheet: SheetData = {
    id: 'sheet-budget',
    name: 'Budget',
    rows: 45,
    cols: 16,
    cells: budgetCells,
    colWidths: { 0: 250, 1: 140, 2: 112, 3: 112, 4: 112, 5: 92, 6: 96 },
  };

  const benchmarksSheet: SheetData = {
    id: 'sheet-benchmarks',
    name: 'Benchmarks',
    rows: 45,
    cols: 16,
    cells: benchmarkCells,
    colWidths: { 0: 240, 1: 130, 2: 130, 3: 110, 4: 96 },
  };

  return recalculateWorkbook({
    name: 'tally-budget.gnumeric',
    sourceFormat: 'gnumeric',
    activeSheetId: budgetSheet.id,
    sheets: [budgetSheet, benchmarksSheet],
  });
}

export function createBlankWorkbook(): WorkbookData {
  const sheet: SheetData = {
    id: 'sheet-1',
    name: 'Sheet1',
    rows: 45,
    cols: 16,
    cells: {},
    colWidths: {},
  };
  return {
    name: 'untitled.gnumeric',
    sourceFormat: 'gnumeric',
    activeSheetId: sheet.id,
    sheets: [sheet],
  };
}
