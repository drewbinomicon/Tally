import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Code2,
  Columns3,
  Download,
  FilePlus2,
  FolderOpen,
  ImagePlus,
  Italic,
  Plus,
  Redo2,
  Rows3,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  CellCoord,
  CellRange,
  CellStyle,
  HorizontalAlign,
  NumberFormat,
  SheetData,
  SpreadsheetFormat,
  WorkbookData,
  colIndexToLabel,
  coordKey,
  coordToA1,
  formatCellValue,
  normalizeRange,
} from '../engine/types';
import { recalculateWorkbook } from '../engine/formulaEngine';
import {
  exportAllCompatibleFormatsZip,
  exportWorkbookAsDownload,
  formatSelectionLabel,
  importSpreadsheetFile,
  readImageFileAsCellImage,
} from '../engine/formatIo';
import { createBlankWorkbook, createBudgetSampleWorkbook } from '../engine/sampleWorkbook';
import { FormatInspectorModal } from './FormatInspectorModal';

interface SpreadsheetWorkspaceProps {
  workbook: WorkbookData;
  onWorkbookChange: (next: WorkbookData) => void;
}

const DEFAULT_COL_WIDTH = 104;
const ROW_HEIGHT = 26;

export const SpreadsheetWorkspace: React.FC<SpreadsheetWorkspaceProps> = ({
  workbook,
  onWorkbookChange,
}) => {
  const [selection, setSelection] = useState<CellRange>({
    start: { row: 3, col: 0 },
    end: { row: 3, col: 0 },
  });
  const [editingCell, setEditingCell] = useState<CellCoord | null>(null);
  const [draftValue, setDraftValue] = useState<string>('');
  const [formulaBarValue, setFormulaBarValue] = useState<string>('');
  const [isDraggingSelect, setIsDraggingSelect] = useState(false);
  const [isDragOverFile, setIsDragOverFile] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [renamingSheetId, setRenamingSheetId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Undo / Redo stacks
  const [past, setPast] = useState<WorkbookData[]>([]);
  const [future, setFuture] = useState<WorkbookData[]>([]);

  const gridContainerRef = useRef<HTMLDivElement>(null);
  const inlineInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  const activeSheet = useMemo<SheetData>(
    () => workbook.sheets.find((s) => s.id === workbook.activeSheetId) ?? workbook.sheets[0],
    [workbook]
  );

  const activeCoord = selection.start;
  const activeCell = activeSheet.cells[coordKey(activeCoord.row, activeCoord.col)];

  useEffect(() => {
    setFormulaBarValue(activeCell?.raw ?? '');
  }, [activeCell, activeCoord.row, activeCoord.col, activeSheet.id]);

  useEffect(() => {
    if (!showExportMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [showExportMenu]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const pushWorkbook = useCallback(
    (next: WorkbookData, recordHistory = true) => {
      if (recordHistory) {
        setPast((prev) => [...prev.slice(-29), workbook]);
        setFuture([]);
      }
      onWorkbookChange(recalculateWorkbook(next));
    },
    [workbook, onWorkbookChange]
  );

  const handleUndo = useCallback(() => {
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [workbook, ...f.slice(0, 29)]);
    onWorkbookChange(previous);
  }, [past, workbook, onWorkbookChange]);

  const handleRedo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-29), workbook]);
    onWorkbookChange(next);
  }, [future, workbook, onWorkbookChange]);

  const updateActiveSheet = useCallback(
    (updater: (sheet: SheetData) => SheetData) => {
      const nextSheets = workbook.sheets.map((s) => (s.id === activeSheet.id ? updater(s) : s));
      pushWorkbook({ ...workbook, sheets: nextSheets });
    },
    [workbook, activeSheet.id, pushWorkbook]
  );

  const commitCellValue = useCallback(
    (row: number, col: number, raw: string) => {
      updateActiveSheet((sheet) => {
        const key = coordKey(row, col);
        const existing = sheet.cells[key];
        const nextCells = { ...sheet.cells };
        if (raw === '' && !existing?.style && !existing?.image) {
          delete nextCells[key];
        } else {
          nextCells[key] = {
            raw,
            value: null,
            style: existing?.style,
            image: existing?.image,
          };
        }
        return { ...sheet, cells: nextCells };
      });
    },
    [updateActiveSheet]
  );

  const handleInsertImageFile = useCallback(
    async (file: File) => {
      try {
        const img = await readImageFileAsCellImage(file);
        const targetRow = activeCoord.row;
        const targetCol = activeCoord.col;
        updateActiveSheet((sheet) => {
          const key = coordKey(targetRow, targetCol);
          const existing = sheet.cells[key] ?? { raw: '', value: null };
          return {
            ...sheet,
            cells: {
              ...sheet.cells,
              [key]: { ...existing, image: img },
            },
          };
        });
        setNotice({
          kind: 'info',
          text: `Inserted ${file.name} in ${coordToA1(targetRow, targetCol)}`,
        });
      } catch (err) {
        setNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Unable to insert image.',
        });
      }
    },
    [activeCoord.row, activeCoord.col, updateActiveSheet]
  );

  const handleRemoveActiveImage = useCallback(() => {
    const key = coordKey(activeCoord.row, activeCoord.col);
    updateActiveSheet((sheet) => {
      const existing = sheet.cells[key];
      if (!existing?.image) return sheet;
      const nextCells = { ...sheet.cells };
      if (!existing.raw && !existing.style) {
        delete nextCells[key];
      } else {
        nextCells[key] = { ...existing, image: undefined };
      }
      return { ...sheet, cells: nextCells };
    });
    setNotice({
      kind: 'info',
      text: `Removed image from ${coordToA1(activeCoord.row, activeCoord.col)}`,
    });
  }, [activeCoord.row, activeCoord.col, updateActiveSheet]);

  const startInlineEdit = useCallback(
    (row: number, col: number, initialOverride?: string) => {
      const existing = activeSheet.cells[coordKey(row, col)];
      setEditingCell({ row, col });
      const val = initialOverride !== undefined ? initialOverride : existing?.raw ?? '';
      setDraftValue(val);
      setFormulaBarValue(val);
      requestAnimationFrame(() => {
        inlineInputRef.current?.focus();
      });
    },
    [activeSheet]
  );

  const finishInlineEdit = useCallback(
    (commit: boolean, moveDelta?: { dr: number; dc: number }) => {
      if (!editingCell) return;
      const { row, col } = editingCell;
      if (commit) {
        commitCellValue(row, col, draftValue);
      } else {
        setFormulaBarValue(activeSheet.cells[coordKey(row, col)]?.raw ?? '');
      }
      setEditingCell(null);
      if (moveDelta) {
        const nextRow = Math.max(0, Math.min(activeSheet.rows - 1, row + moveDelta.dr));
        const nextCol = Math.max(0, Math.min(activeSheet.cols - 1, col + moveDelta.dc));
        setSelection({ start: { row: nextRow, col: nextCol }, end: { row: nextRow, col: nextCol } });
      }
      gridContainerRef.current?.focus();
    },
    [editingCell, draftValue, commitCellValue, activeSheet]
  );

  const applyStyleToSelection = useCallback(
    (patch: Partial<CellStyle>) => {
      const bounds = normalizeRange(selection);
      updateActiveSheet((sheet) => {
        const nextCells = { ...sheet.cells };
        for (let r = bounds.minRow; r <= bounds.maxRow; r++) {
          for (let c = bounds.minCol; c <= bounds.maxCol; c++) {
            const key = coordKey(r, c);
            const curr = nextCells[key] ?? { raw: '', value: null };
            nextCells[key] = {
              ...curr,
              style: { ...(curr.style ?? {}), ...patch },
            };
          }
        }
        return { ...sheet, cells: nextCells };
      });
    },
    [selection, updateActiveSheet]
  );

  const clearSelectionCells = useCallback(() => {
    const bounds = normalizeRange(selection);
    updateActiveSheet((sheet) => {
      const nextCells = { ...sheet.cells };
      for (let r = bounds.minRow; r <= bounds.maxRow; r++) {
        for (let c = bounds.minCol; c <= bounds.maxCol; c++) {
          const key = coordKey(r, c);
          if (nextCells[key]) {
            if (nextCells[key].style) {
              nextCells[key] = {
                ...nextCells[key],
                raw: '',
                value: null,
                error: undefined,
                image: undefined,
              };
            } else {
              delete nextCells[key];
            }
          }
        }
      }
      return { ...sheet, cells: nextCells };
    });
  }, [selection, updateActiveSheet]);

  const insertRowAtSelection = useCallback(() => {
    const insertAt = activeCoord.row;
    updateActiveSheet((sheet) => {
      const nextCells: typeof sheet.cells = {};
      for (const [k, cell] of Object.entries(sheet.cells)) {
        const [r, c] = k.split(',').map(Number);
        const nr = r >= insertAt ? r + 1 : r;
        nextCells[coordKey(nr, c)] = cell;
      }
      return { ...sheet, rows: sheet.rows + 1, cells: nextCells };
    });
  }, [activeCoord.row, updateActiveSheet]);

  const insertColAtSelection = useCallback(() => {
    const insertAt = activeCoord.col;
    updateActiveSheet((sheet) => {
      const nextCells: typeof sheet.cells = {};
      for (const [k, cell] of Object.entries(sheet.cells)) {
        const [r, c] = k.split(',').map(Number);
        const nc = c >= insertAt ? c + 1 : c;
        nextCells[coordKey(r, nc)] = cell;
      }
      return { ...sheet, cols: sheet.cols + 1, cells: nextCells };
    });
  }, [activeCoord.col, updateActiveSheet]);

  const handleOpenFile = useCallback(
    async (file: File) => {
      try {
        const loaded = await importSpreadsheetFile(file);
        pushWorkbook(loaded, true);
        setSelection({ start: { row: 0, col: 0 }, end: { row: 0, col: 0 } });
        setEditingCell(null);
        setNotice({
          kind: 'info',
          text: `Opened ${file.name} (${loaded.sheets.length} ${
            loaded.sheets.length === 1 ? 'sheet' : 'sheets'
          })`,
        });
      } catch (err) {
        setNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Unable to parse spreadsheet file.',
        });
      }
    },
    [pushWorkbook]
  );

  // Column resize drag
  const handleColResizeStart = (colIdx: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const initialW = activeSheet.colWidths[colIdx] ?? DEFAULT_COL_WIDTH;

    const onMove = (moveEvt: MouseEvent) => {
      const nextW = Math.max(52, Math.min(420, initialW + (moveEvt.clientX - startX)));
      const nextSheets = workbook.sheets.map((s) =>
        s.id === activeSheet.id ? { ...s, colWidths: { ...s.colWidths, [colIdx]: nextW } } : s
      );
      onWorkbookChange({ ...workbook, sheets: nextSheets });
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Keyboard navigation on grid
  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (editingCell) return;

    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) handleRedo();
      else handleUndo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      handleRedo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      applyStyleToSelection({ bold: !activeCell?.style?.bold });
      return;
    }
    if (mod && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      applyStyleToSelection({ italic: !activeCell?.style?.italic });
      return;
    }

    const move = (dr: number, dc: number, extend: boolean) => {
      e.preventDefault();
      if (extend) {
        const nextEnd = {
          row: Math.max(0, Math.min(activeSheet.rows - 1, selection.end.row + dr)),
          col: Math.max(0, Math.min(activeSheet.cols - 1, selection.end.col + dc)),
        };
        setSelection({ start: selection.start, end: nextEnd });
      } else {
        const next = {
          row: Math.max(0, Math.min(activeSheet.rows - 1, selection.start.row + dr)),
          col: Math.max(0, Math.min(activeSheet.cols - 1, selection.start.col + dc)),
        };
        setSelection({ start: next, end: next });
      }
    };

    switch (e.key) {
      case 'ArrowUp':
        move(-1, 0, e.shiftKey);
        return;
      case 'ArrowDown':
        move(1, 0, e.shiftKey);
        return;
      case 'ArrowLeft':
        move(0, -1, e.shiftKey);
        return;
      case 'ArrowRight':
        move(0, 1, e.shiftKey);
        return;
      case 'Tab':
        move(0, e.shiftKey ? -1 : 1, false);
        return;
      case 'Enter':
        e.preventDefault();
        move(e.shiftKey ? -1 : 1, 0, false);
        return;
      case 'F2':
        e.preventDefault();
        startInlineEdit(activeCoord.row, activeCoord.col);
        return;
      case 'Delete':
      case 'Backspace':
        e.preventDefault();
        clearSelectionCells();
        return;
      default:
        if (!mod && !e.altKey && e.key.length === 1) {
          e.preventDefault();
          startInlineEdit(activeCoord.row, activeCoord.col, e.key);
        }
    }
  };

  // Stop drag selection anywhere
  useEffect(() => {
    if (!isDraggingSelect) return;
    const stop = () => setIsDraggingSelect(false);
    window.addEventListener('mouseup', stop);
    return () => window.removeEventListener('mouseup', stop);
  }, [isDraggingSelect]);

  // Selection aggregates (real math on selected range)
  const selectionStats = useMemo(() => {
    const b = normalizeRange(selection);
    let count = 0;
    let numCount = 0;
    let sum = 0;
    for (let r = b.minRow; r <= b.maxRow; r++) {
      for (let c = b.minCol; c <= b.maxCol; c++) {
        const cell = activeSheet.cells[coordKey(r, c)];
        if (!cell || (cell.raw === '' && cell.value === null)) continue;
        count++;
        if (typeof cell.value === 'number' && Number.isFinite(cell.value)) {
          numCount++;
          sum += cell.value;
        }
      }
    }
    return {
      count,
      numCount,
      sum,
      avg: numCount > 0 ? sum / numCount : 0,
    };
  }, [selection, activeSheet]);

  const normSel = normalizeRange(selection);
  const selectionRefLabel = formatSelectionLabel(
    normSel.minRow,
    normSel.minCol,
    normSel.maxRow,
    normSel.maxCol
  );

  // Sheet tab operations
  const handleAddSheet = () => {
    const num = workbook.sheets.length + 1;
    const newSheet: SheetData = {
      id: `sheet-${Date.now()}`,
      name: `Sheet${num}`,
      rows: 45,
      cols: 16,
      cells: {},
      colWidths: {},
    };
    pushWorkbook({
      ...workbook,
      activeSheetId: newSheet.id,
      sheets: [...workbook.sheets, newSheet],
    });
    setSelection({ start: { row: 0, col: 0 }, end: { row: 0, col: 0 } });
  };

  const handleDeleteSheet = (sheetId: string) => {
    if (workbook.sheets.length <= 1) return;
    const remaining = workbook.sheets.filter((s) => s.id !== sheetId);
    const nextActive =
      workbook.activeSheetId === sheetId ? remaining[0].id : workbook.activeSheetId;
    pushWorkbook({
      ...workbook,
      activeSheetId: nextActive,
      sheets: remaining,
    });
  };

  const commitRenameSheet = () => {
    if (!renamingSheetId) return;
    const trimmed = renameDraft.trim();
    if (trimmed) {
      const nextSheets = workbook.sheets.map((s) =>
        s.id === renamingSheetId ? { ...s, name: trimmed } : s
      );
      pushWorkbook({ ...workbook, sheets: nextSheets });
    }
    setRenamingSheetId(null);
  };

  const currentNumFormat: NumberFormat = activeCell?.style?.numFormat ?? 'general';
  const currentAlign: HorizontalAlign = activeCell?.style?.align ?? 'auto';
  const populatedCellCount = Object.keys(activeSheet.cells).length;
  const rowsWithImages = useMemo(() => {
    const set = new Set<number>();
    for (const [k, cell] of Object.entries(activeSheet.cells)) {
      if (cell.image) {
        const r = parseInt(k.split(',')[0], 10);
        if (!Number.isNaN(r)) set.add(r);
      }
    }
    return set;
  }, [activeSheet.cells]);

  return (
    <div
      className="relative flex h-full flex-col bg-white"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOverFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragOverFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOverFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleOpenFile(file);
      }}
    >
      {/* Hidden native file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".gnumeric,.xml,.xlsx,.ods,.csv,.tsv"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleOpenFile(file);
          e.target.value = '';
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/bmp,image/gif,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleInsertImageFile(file);
          e.target.value = '';
        }}
      />

      {/* Compact FLTK-inspired Workspace Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE1E7] bg-[#F4F6F8] px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* File actions */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded border border-[#CFD6DE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#181C20] whitespace-nowrap shrink-0 transition-colors hover:bg-[#EDF0F3]"
          >
            <FolderOpen className="h-3.5 w-3.5 text-[#495462]" />
            Open File
          </button>

          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              onClick={() => setShowExportMenu((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded border border-[#CFD6DE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#181C20] whitespace-nowrap shrink-0 transition-colors hover:bg-[#EDF0F3]"
            >
              <Download className="h-3.5 w-3.5 text-[#495462]" />
              Export
            </button>
                {showExportMenu && (
              <div className="absolute left-0 top-full z-30 mt-1 w-60 rounded-md border border-[#CFD6DE] bg-white py-1 shadow-lg">
                {(
                  [
                    ['gnumeric', 'Gnumeric (.gnumeric)', 'Gzipped XML v10'],
                    ['xlsx', 'Excel OOXML (.xlsx)', 'Multi-sheet ZIP'],
                    ['ods', 'OpenDocument (.ods)', 'LibreOffice / Gnumeric'],
                    ['csv', 'CSV (.csv)', 'Active sheet RFC 4180'],
                    ['tsv', 'TSV (.tsv)', 'Tab-delimited'],
                    ['xml', 'Gnumeric XML (.xml)', 'Uncompressed XML'],
                  ] as Array<[SpreadsheetFormat, string, string]>
                ).map(([fmt, title, desc]) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => {
                      exportWorkbookAsDownload(workbook, fmt);
                      setShowExportMenu(false);
                      setNotice({ kind: 'info', text: `Exported workbook as .${fmt}` });
                    }}
                    className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition-colors hover:bg-[#F1F4F8]"
                  >
                    <span className="font-medium text-[#181C20]">{title}</span>
                    <span className="text-[11px] text-[#667280]">{desc}</span>
                  </button>
                ))}
                <div className="my-1 border-t border-[#E6EAEF]" />
                <button
                  type="button"
                  onClick={() => {
                    exportAllCompatibleFormatsZip(workbook);
                    setShowExportMenu(false);
                    setNotice({
                      kind: 'info',
                      text: 'Exported all 6 compatible formats (.zip)',
                    });
                  }}
                  className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition-colors hover:bg-[#EFF6FF]"
                >
                  <span className="font-semibold text-[#1D4ED8]">Export All Formats (.zip)</span>
                  <span className="text-[11px] text-[#5C6672]">All 6 files</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowInspector(true)}
            className="inline-flex items-center gap-1.5 rounded border border-[#CFD6DE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#181C20] whitespace-nowrap shrink-0 transition-colors hover:bg-[#EDF0F3]"
          >
            <Code2 className="h-3.5 w-3.5 text-[#495462]" />
            Inspect XML
          </button>

          <span className="mx-1 h-4 w-px bg-[#D3DAE2]" aria-hidden="true" />

          {/* Undo / Redo */}
          <button
            type="button"
            onClick={handleUndo}
            disabled={past.length === 0}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="flex h-7 w-7 items-center justify-center rounded border border-transparent text-[#374151] transition-colors hover:border-[#CFD6DE] hover:bg-white disabled:opacity-35"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={future.length === 0}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="flex h-7 w-7 items-center justify-center rounded border border-transparent text-[#374151] transition-colors hover:border-[#CFD6DE] hover:bg-white disabled:opacity-35"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <span className="mx-1 h-4 w-px bg-[#D3DAE2]" aria-hidden="true" />

          {/* Formatting */}
          <button
            type="button"
            onClick={() => applyStyleToSelection({ bold: !activeCell?.style?.bold })}
            title="Bold (Ctrl+B)"
            aria-label="Bold"
            className={`flex h-7 w-7 items-center justify-center rounded border text-xs transition-colors ${
              activeCell?.style?.bold
                ? 'border-[#1D4ED8]/40 bg-[#EFF6FF] text-[#1D4ED8]'
                : 'border-transparent text-[#374151] hover:border-[#CFD6DE] hover:bg-white'
            }`}
          >
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => applyStyleToSelection({ italic: !activeCell?.style?.italic })}
            title="Italic (Ctrl+I)"
            aria-label="Italic"
            className={`flex h-7 w-7 items-center justify-center rounded border text-xs transition-colors ${
              activeCell?.style?.italic
                ? 'border-[#1D4ED8]/40 bg-[#EFF6FF] text-[#1D4ED8]'
                : 'border-transparent text-[#374151] hover:border-[#CFD6DE] hover:bg-white'
            }`}
          >
            <Italic className="h-3.5 w-3.5" />
          </button>

          <div className="flex items-center rounded border border-[#CFD6DE] bg-white p-0.5">
            {(
              [
                ['left', AlignLeft, 'Align Left'],
                ['center', AlignCenter, 'Align Center'],
                ['right', AlignRight, 'Align Right'],
              ] as Array<[HorizontalAlign, typeof AlignLeft, string]>
            ).map(([alignKey, Icon, label]) => (
              <button
                key={alignKey}
                type="button"
                onClick={() => applyStyleToSelection({ align: alignKey })}
                title={label}
                aria-label={label}
                className={`flex h-6 w-6 items-center justify-center rounded-xs transition-colors ${
                  currentAlign === alignKey
                    ? 'bg-[#E8EEF8] text-[#1D4ED8]'
                    : 'text-[#525B66] hover:bg-[#F1F3F5]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            ))}
          </div>

          <select
            aria-label="Number format"
            value={currentNumFormat}
            onChange={(e) =>
              applyStyleToSelection({ numFormat: e.target.value as NumberFormat })
            }
            className="h-7 rounded border border-[#CFD6DE] bg-white px-2 text-xs text-[#181C20] focus:border-[#1D4ED8] focus:outline-none"
          >
            <option value="general">General</option>
            <option value="number">Number (0.00)</option>
            <option value="currency">Currency ($)</option>
            <option value="percent">Percent (%)</option>
            <option value="integer">Integer (#,##0)</option>
          </select>

          <span className="mx-1 h-4 w-px bg-[#D3DAE2]" aria-hidden="true" />

          {/* Grid structure */}
          <button
            type="button"
            onClick={insertRowAtSelection}
            title="Insert Row Above"
            className="inline-flex items-center gap-1 rounded border border-transparent px-2 py-1 text-xs font-medium text-[#374151] whitespace-nowrap shrink-0 transition-colors hover:border-[#CFD6DE] hover:bg-white"
          >
            <Rows3 className="h-3.5 w-3.5" />
            +Row
          </button>
          <button
            type="button"
            onClick={insertColAtSelection}
            title="Insert Column Left"
            className="inline-flex items-center gap-1 rounded border border-transparent px-2 py-1 text-xs font-medium text-[#374151] whitespace-nowrap shrink-0 transition-colors hover:border-[#CFD6DE] hover:bg-white"
          >
            <Columns3 className="h-3.5 w-3.5" />
            +Col
          </button>

          <span className="mx-1 h-4 w-px bg-[#D3DAE2]" aria-hidden="true" />

          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            title="Insert Image in Selected Cell (PNG, JPG, BMP, GIF)"
            className="inline-flex items-center gap-1 rounded border border-transparent px-2 py-1 text-xs font-medium text-[#374151] whitespace-nowrap shrink-0 transition-colors hover:border-[#CFD6DE] hover:bg-white"
          >
            <ImagePlus className="h-3.5 w-3.5 text-[#1D4ED8]" />
            Image
          </button>
          {activeCell?.image && (
            <button
              type="button"
              onClick={handleRemoveActiveImage}
              title="Remove image from selected cell"
              className="inline-flex items-center gap-1 rounded border border-[#FCA5A5] bg-[#FEF2F2] px-1.5 py-1 text-[11px] font-medium text-[#B91C1C] whitespace-nowrap shrink-0 hover:bg-[#FEE2E2]"
            >
              <X className="h-3 w-3" />
              Remove Img
            </button>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs text-[#5C6672]">
          <span className="font-mono text-[#181C20] truncate max-w-[200px]" title={workbook.name}>
            {workbook.name}
          </span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => pushWorkbook(createBudgetSampleWorkbook())}
            className="text-[#495462] underline-offset-2 hover:text-[#181C20] hover:underline whitespace-nowrap shrink-0"
          >
            Load Sample
          </button>
          <button
            type="button"
            onClick={() => {
              pushWorkbook(createBlankWorkbook());
              setSelection({ start: { row: 0, col: 0 }, end: { row: 0, col: 0 } });
            }}
            className="inline-flex items-center gap-1 text-[#495462] underline-offset-2 hover:text-[#181C20] hover:underline whitespace-nowrap shrink-0"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            New Blank
          </button>
        </div>
      </div>

      {/* Formula Bar */}
      <div className="flex items-center border-b border-[#DCE1E7] bg-white">
        <div className="flex h-8 w-20 shrink-0 items-center justify-center border-r border-[#DCE1E7] bg-[#F8F9FA] font-mono text-xs font-semibold text-[#181C20] tabular-nums">
          {selectionRefLabel}
        </div>
        <div className="flex h-8 w-9 shrink-0 items-center justify-center border-r border-[#EEF0F3] font-mono text-xs italic text-[#667280]">
          fx
        </div>
        <input
          type="text"
          aria-label="Formula input"
          value={editingCell ? draftValue : formulaBarValue}
          onChange={(e) => {
            if (editingCell) {
              setDraftValue(e.target.value);
            } else {
              setFormulaBarValue(e.target.value);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitCellValue(activeCoord.row, activeCoord.col, e.currentTarget.value);
              setEditingCell(null);
              const nextR = Math.min(activeSheet.rows - 1, activeCoord.row + 1);
              setSelection({
                start: { row: nextR, col: activeCoord.col },
                end: { row: nextR, col: activeCoord.col },
              });
              gridContainerRef.current?.focus();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setFormulaBarValue(activeCell?.raw ?? '');
              setEditingCell(null);
              gridContainerRef.current?.focus();
            }
          }}
          placeholder="Enter value or formula (e.g. =SUM(C4:C9), =IF(E4>=0,&quot;Under&quot;,&quot;Over&quot;))"
          className="h-8 flex-1 px-3 font-mono text-xs text-[#181C20] placeholder:text-[#9AA4B2] focus:bg-[#FAFCFF] focus:outline-none"
        />
        {notice && (
          <div
            className={`mr-3 text-xs font-medium whitespace-nowrap ${
              notice.kind === 'error' ? 'text-[#DC2626]' : 'text-[#1D4ED8]'
            }`}
          >
            {notice.text}
          </div>
        )}
      </div>

      {/* Main Virtual-Style Dense Spreadsheet Grid */}
      <div
        ref={gridContainerRef}
        tabIndex={0}
        onKeyDown={handleGridKeyDown}
        className="tally-scroll relative flex-1 overflow-auto bg-white focus:outline-none"
      >
        <table className="border-collapse select-none" style={{ tableLayout: 'fixed' }}>
          <thead className="sticky top-0 z-20">
            <tr>
              <th
                className="sticky left-0 z-30 border-b border-r border-[#CFD6DE] bg-[#ECEFF3]"
                style={{ width: 46, minWidth: 46, height: 24 }}
                aria-label="Corner header"
              />
              {Array.from({ length: activeSheet.cols }, (_, colIdx) => {
                const colW = activeSheet.colWidths[colIdx] ?? DEFAULT_COL_WIDTH;
                const isColSelected = colIdx >= normSel.minCol && colIdx <= normSel.maxCol;
                return (
                  <th
                    key={colIdx}
                    style={{ width: colW, minWidth: colW, height: 24 }}
                    onClick={() =>
                      setSelection({
                        start: { row: 0, col: colIdx },
                        end: { row: activeSheet.rows - 1, col: colIdx },
                      })
                    }
                    className={`relative border-b border-r border-[#CFD6DE] px-1 text-center font-sans text-[11px] font-semibold cursor-pointer ${
                      isColSelected
                        ? 'bg-[#E3ECFA] text-[#1D4ED8]'
                        : 'bg-[#F1F3F5] text-[#495462] hover:bg-[#E7EBEF]'
                    }`}
                  >
                    {colIndexToLabel(colIdx)}
                    <div
                      onMouseDown={(e) => handleColResizeStart(colIdx, e)}
                      className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-[#1D4ED8]/40"
                    />
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {Array.from({ length: activeSheet.rows }, (_, rowIdx) => {
              const isRowSelected = rowIdx >= normSel.minRow && rowIdx <= normSel.maxRow;
              const rowH = rowsWithImages.has(rowIdx) ? 56 : ROW_HEIGHT;
              return (
                <tr key={rowIdx} style={{ height: rowH }}>
                  <th
                    onClick={() =>
                      setSelection({
                        start: { row: rowIdx, col: 0 },
                        end: { row: rowIdx, col: activeSheet.cols - 1 },
                      })
                    }
                    className={`sticky left-0 z-10 border-b border-r border-[#CFD6DE] text-center font-mono text-[11px] font-medium tabular-nums cursor-pointer ${
                      isRowSelected
                        ? 'bg-[#E3ECFA] text-[#1D4ED8]'
                        : 'bg-[#F1F3F5] text-[#5C6672] hover:bg-[#E7EBEF]'
                    }`}
                    style={{ width: 46, minWidth: 46 }}
                  >
                    {rowIdx + 1}
                  </th>

                  {Array.from({ length: activeSheet.cols }, (_, colIdx) => {
                    const key = coordKey(rowIdx, colIdx);
                    const cell = activeSheet.cells[key];
                    const isAnchor = activeCoord.row === rowIdx && activeCoord.col === colIdx;
                    const inSelection =
                      rowIdx >= normSel.minRow &&
                      rowIdx <= normSel.maxRow &&
                      colIdx >= normSel.minCol &&
                      colIdx <= normSel.maxCol;
                    const isEditing =
                      editingCell?.row === rowIdx && editingCell?.col === colIdx;

                    const isNumeric = typeof cell?.value === 'number';
                    const align = cell?.style?.align ?? 'auto';
                    const textAlignClass =
                      align === 'right' || (align === 'auto' && isNumeric)
                        ? 'text-right'
                        : align === 'center'
                        ? 'text-center'
                        : 'text-left';

                    const formatted = formatCellValue(cell);
                    const isError = Boolean(cell?.error);

                    return (
                      <td
                        key={colIdx}
                        onMouseDown={(e) => {
                          if (e.button !== 0) return;
                          if (editingCell && (editingCell.row !== rowIdx || editingCell.col !== colIdx)) {
                            finishInlineEdit(true);
                          }
                          if (e.shiftKey) {
                            setSelection((prev) => ({ ...prev, end: { row: rowIdx, col: colIdx } }));
                          } else {
                            setSelection({
                              start: { row: rowIdx, col: colIdx },
                              end: { row: rowIdx, col: colIdx },
                            });
                            setIsDraggingSelect(true);
                          }
                          gridContainerRef.current?.focus();
                        }}
                        onMouseEnter={() => {
                          if (isDraggingSelect) {
                            setSelection((prev) => ({
                              ...prev,
                              end: { row: rowIdx, col: colIdx },
                            }));
                          }
                        }}
                        onDoubleClick={() => startInlineEdit(rowIdx, colIdx)}
                        style={{
                          backgroundColor:
                            inSelection && !isAnchor
                              ? '#EEF4FD'
                              : cell?.style?.bgColor || '#FFFFFF',
                        }}
                        className={`relative border-b border-r border-[#E4E8ED] p-0 text-xs ${
                          isAnchor ? 'z-10 outline-2 -outline-offset-2 outline-[#1D4ED8]' : ''
                        }`}
                      >
                        {isEditing ? (
                          <input
                            ref={inlineInputRef}
                            type="text"
                            value={draftValue}
                            onChange={(e) => {
                              setDraftValue(e.target.value);
                              setFormulaBarValue(e.target.value);
                            }}
                            onBlur={() => finishInlineEdit(true)}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                finishInlineEdit(true, { dr: e.shiftKey ? -1 : 1, dc: 0 });
                              } else if (e.key === 'Tab') {
                                e.preventDefault();
                                finishInlineEdit(true, { dr: 0, dc: e.shiftKey ? -1 : 1 });
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                finishInlineEdit(false);
                              }
                            }}
                            className="h-full w-full bg-white px-1.5 font-mono text-xs text-[#181C20] focus:outline-none"
                          />
                        ) : cell?.image ? (
                          <div
                            title={`${cell.image.name}${cell.raw ? ` — ${cell.raw}` : ''}`}
                            className="flex h-full w-full items-center gap-1.5 overflow-hidden px-1 py-0.5"
                          >
                            <img
                              src={cell.image.dataUrl}
                              alt={cell.image.name}
                              className="max-h-full max-w-full shrink-0 object-contain"
                            />
                            {formatted && (
                              <span
                                className={`truncate ${
                                  isNumeric || isError
                                    ? 'font-mono tabular-nums text-[12px]'
                                    : 'font-sans text-[12px]'
                                } ${cell?.style?.bold ? 'font-semibold' : 'font-normal'} ${
                                  cell?.style?.italic ? 'italic' : ''
                                } ${isError ? 'text-[#DC2626] font-medium' : 'text-[#181C20]'}`}
                              >
                                {formatted}
                              </span>
                            )}
                          </div>
                        ) : (
                          <div
                            title={cell?.raw || undefined}
                            className={`h-full w-full truncate px-1.5 leading-[25px] ${textAlignClass} ${
                              isNumeric || isError ? 'font-mono tabular-nums text-[12px]' : 'font-sans text-[12.5px]'
                            } ${cell?.style?.bold ? 'font-semibold' : 'font-normal'} ${
                              cell?.style?.italic ? 'italic' : ''
                            } ${isError ? 'text-[#DC2626] font-medium' : 'text-[#181C20]'}`}
                          >
                            {formatted}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>

        {populatedCellCount === 0 && (
          <div className="pointer-events-none sticky left-0 top-1/3 flex justify-center">
            <div className="pointer-events-auto rounded-md border border-[#DCE1E7] bg-white/95 px-6 py-4 text-center shadow-xs">
              <p className="text-sm font-medium text-[#181C20]">Empty worksheet</p>
              <p className="mt-1 text-xs text-[#5C6672]">
                Click any cell to type values or formulas, or drop a .gnumeric, .xlsx, .ods, or .csv file here.
              </p>
              <div className="mt-3 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded border border-[#CFD6DE] bg-white px-3 py-1.5 text-xs font-medium text-[#181C20] hover:bg-[#F1F3F5]"
                >
                  Open Spreadsheet
                </button>
                <button
                  type="button"
                  onClick={() => pushWorkbook(createBudgetSampleWorkbook())}
                  className="rounded bg-[#1D4ED8] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF]"
                >
                  Load Sample Budget
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Drag & Drop File Import Overlay */}
      {isDragOverFile && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-[#1D4ED8]/10 backdrop-blur-[1px]">
          <div className="flex flex-col items-center rounded-md border-2 border-dashed border-[#1D4ED8] bg-white px-10 py-8 shadow-md">
            <Upload className="h-7 w-7 text-[#1D4ED8]" />
            <p className="mt-2 text-sm font-semibold text-[#181C20]">
              Drop spreadsheet to open in Tally
            </p>
            <p className="mt-1 text-xs text-[#5C6672]">
              Supports .gnumeric · .xlsx · .ods · .csv · .tsv
            </p>
          </div>
        </div>
      )}

      {/* Bottom Sheet Tabs & Live Selection Math Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#CFD6DE] bg-[#F1F3F5] px-3 py-1.5">
        <div className="flex items-center gap-1 overflow-x-auto">
          {workbook.sheets.map((sheet) => {
            const isActive = sheet.id === activeSheet.id;
            const isRenaming = renamingSheetId === sheet.id;
            return (
              <div
                key={sheet.id}
                className={`group flex items-center rounded-xs border text-xs transition-colors ${
                  isActive
                    ? 'border-[#CFD6DE] bg-white font-semibold text-[#1D4ED8]'
                    : 'border-transparent bg-transparent text-[#495462] hover:bg-[#E6EAEE]'
                }`}
              >
                {isRenaming ? (
                  <input
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={commitRenameSheet}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRenameSheet();
                      if (e.key === 'Escape') setRenamingSheetId(null);
                    }}
                    className="w-24 px-2 py-1 text-xs text-[#181C20] focus:outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onWorkbookChange({ ...workbook, activeSheetId: sheet.id });
                      setSelection({ start: { row: 0, col: 0 }, end: { row: 0, col: 0 } });
                      setEditingCell(null);
                    }}
                    onDoubleClick={() => {
                      setRenamingSheetId(sheet.id);
                      setRenameDraft(sheet.name);
                    }}
                    className="px-3 py-1 whitespace-nowrap shrink-0"
                    title="Double-click to rename sheet"
                  >
                    {sheet.name}
                  </button>
                )}
                {workbook.sheets.length > 1 && isActive && !isRenaming && (
                  <button
                    type="button"
                    onClick={() => handleDeleteSheet(sheet.id)}
                    aria-label={`Delete ${sheet.name}`}
                    className="pr-1.5 text-[#8792A0] hover:text-[#DC2626]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={handleAddSheet}
            title="Add worksheet"
            aria-label="Add worksheet"
            className="ml-1 flex h-6 w-6 items-center justify-center rounded text-[#495462] hover:bg-[#E2E7EC] hover:text-[#181C20]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Real computed selection summary — strictly functional spreadsheet math */}
        <div className="flex items-center gap-4 text-xs text-[#525B66] font-mono tabular-nums">
          <span>
            Cell {coordToA1(activeCoord.row, activeCoord.col)}
          </span>
          {selectionStats.count > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>Count {selectionStats.count}</span>
            </>
          )}
          {selectionStats.numCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Sum{' '}
                {selectionStats.sum.toLocaleString('en-US', {
                  maximumFractionDigits: 2,
                })}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Avg{' '}
                {selectionStats.avg.toLocaleString('en-US', {
                  maximumFractionDigits: 2,
                })}
              </span>
            </>
          )}
        </div>
      </div>

      {showInspector && (
        <FormatInspectorModal workbook={workbook} onClose={() => setShowInspector(false)} />
      )}
    </div>
  );
};
