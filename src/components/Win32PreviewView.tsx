import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import {
  CellCoord,
  NumberFormat,
  SheetData,
  SpreadsheetFormat,
  WorkbookData,
  colIndexToLabel,
  coordKey,
  coordToA1,
  formatCellValue,
} from '../engine/types';
import { recalculateWorkbook } from '../engine/formulaEngine';
import {
  exportAllCompatibleFormatsZip,
  exportWorkbookAsDownload,
  importSpreadsheetFile,
  readImageFileAsCellImage,
} from '../engine/formatIo';
import { createBlankWorkbook } from '../engine/sampleWorkbook';
import {
  downloadWin32PowerShellInstaller,
  downloadWin32ProjectZip,
} from '../win32/win32ProjectBundle';

interface Win32PreviewViewProps {
  workbook: WorkbookData;
  onWorkbookChange: (next: WorkbookData) => void;
  authorName: string;
  onInspectWin32Source: () => void;
}

type WinOsTheme = 'win95' | 'win11';
type OpenMenuKey = 'file' | 'edit' | 'format' | 'sheets' | 'help' | 'export' | null;
type InstallerStep = 'welcome' | 'license' | 'components' | 'done';

const WIN95_RAISED =
  'border-t border-l border-t-white border-l-white border-r border-b border-r-[#404040] border-b-[#404040] shadow-[inset_-1px_-1px_0_#808080,inset_1px_1px_0_#dfdfdf]';
const WIN95_SUNKEN =
  'border-t border-l border-t-[#808080] border-l-[#808080] border-r border-b border-r-white border-b-white shadow-[inset_1px_1px_0_#404040,inset_-1px_-1px_0_#dfdfdf]';
const WIN95_WINDOW =
  'border-2 border-t-[#dfdfdf] border-l-[#dfdfdf] border-r-[#000000] border-b-[#000000] shadow-[inset_1px_1px_0_#ffffff,inset_-1px_-1px_0_#808080,4px_6px_18px_rgba(0,0,0,0.35)]';

const VISIBLE_COLS = 10;
const VISIBLE_ROWS = 18;

export const Win32PreviewView: React.FC<Win32PreviewViewProps> = ({
  workbook,
  onWorkbookChange,
  authorName,
  onInspectWin32Source,
}) => {
  const [osTheme, setOsTheme] = useState<WinOsTheme>('win95');
  const [curCoord, setCurCoord] = useState<CellCoord>({ row: 3, col: 0 });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [formulaText, setFormulaText] = useState('');
  const [openMenu, setOpenMenu] = useState<OpenMenuKey>(null);
  const [statusMsg, setStatusMsg] = useState('Ready');
  const [showAbout, setShowAbout] = useState(false);
  const [showInstaller, setShowInstaller] = useState(false);
  const [installerStep, setInstallerStep] = useState<InstallerStep>('license');
  const [licenseAccepted, setLicenseAccepted] = useState(false);
  const [assocGnumeric, setAssocGnumeric] = useState(true);
  const [assocOffice, setAssocOffice] = useState(true);
  const [assocCsv, setAssocCsv] = useState(true);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const inlineRef = useRef<HTMLInputElement>(null);
  const gridFocusRef = useRef<HTMLDivElement>(null);
  const chromeRef = useRef<HTMLDivElement>(null);

  const cleanAuthor = authorName.trim() || 'Andrew D. Harris';
  const isWin95 = osTheme === 'win95';

  const activeSheet = useMemo<SheetData>(
    () => workbook.sheets.find((s) => s.id === workbook.activeSheetId) ?? workbook.sheets[0],
    [workbook]
  );

  const activeCell = activeSheet.cells[coordKey(curCoord.row, curCoord.col)];
  const populatedCount = Object.keys(activeSheet.cells).length;

  useEffect(() => {
    setFormulaText(activeCell?.raw ?? '');
  }, [activeCell, curCoord.row, curCoord.col, activeSheet.id]);

  useEffect(() => {
    if (!openMenu) return;
    const onOutside = (e: MouseEvent) => {
      if (chromeRef.current && !chromeRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [openMenu]);

  const updateWorkbook = useCallback(
    (next: WorkbookData) => {
      onWorkbookChange(recalculateWorkbook(next));
    },
    [onWorkbookChange]
  );

  const commitCell = useCallback(
    (row: number, col: number, raw: string) => {
      const key = coordKey(row, col);
      const nextSheets = workbook.sheets.map((s) => {
        if (s.id !== activeSheet.id) return s;
        const existing = s.cells[key];
        const nextCells = { ...s.cells };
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
        return { ...s, cells: nextCells };
      });
      updateWorkbook({ ...workbook, sheets: nextSheets });
    },
    [workbook, activeSheet.id, updateWorkbook]
  );

  const handleInsertImageFile = async (file: File) => {
    try {
      const img = await readImageFileAsCellImage(file);
      const key = coordKey(curCoord.row, curCoord.col);
      const nextSheets = workbook.sheets.map((s) => {
        if (s.id !== activeSheet.id) return s;
        const existing = s.cells[key] ?? { raw: '', value: null };
        return {
          ...s,
          cells: {
            ...s.cells,
            [key]: { ...existing, image: img },
          },
        };
      });
      updateWorkbook({ ...workbook, sheets: nextSheets });
      setStatusMsg(`Inserted image (${file.name}) in ${coordToA1(curCoord.row, curCoord.col)}`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Unable to insert image.');
    }
  };

  const handleRemoveCellImage = () => {
    const key = coordKey(curCoord.row, curCoord.col);
    const nextSheets = workbook.sheets.map((s) => {
      if (s.id !== activeSheet.id) return s;
      const existing = s.cells[key];
      if (!existing?.image) return s;
      const nextCells = { ...s.cells };
      if (!existing.raw && !existing.style) {
        delete nextCells[key];
      } else {
        nextCells[key] = { ...existing, image: undefined };
      }
      return { ...s, cells: nextCells };
    });
    updateWorkbook({ ...workbook, sheets: nextSheets });
    setStatusMsg(`Removed image from ${coordToA1(curCoord.row, curCoord.col)}`);
    setOpenMenu(null);
  };

  const startInlineEdit = useCallback(
    (row: number, col: number, initial?: string) => {
      const existing = activeSheet.cells[coordKey(row, col)];
      const val = initial !== undefined ? initial : existing?.raw ?? '';
      setCurCoord({ row, col });
      setDraft(val);
      setFormulaText(val);
      setEditing(true);
      requestAnimationFrame(() => inlineRef.current?.focus());
    },
    [activeSheet]
  );

  const finishInlineEdit = useCallback(
    (commit: boolean, move?: { dr: number; dc: number }) => {
      if (!editing) return;
      if (commit) {
        commitCell(curCoord.row, curCoord.col, draft);
      } else {
        setFormulaText(activeCell?.raw ?? '');
      }
      setEditing(false);
      if (move) {
        setCurCoord((prev) => ({
          row: Math.max(0, Math.min(VISIBLE_ROWS - 1, prev.row + move.dr)),
          col: Math.max(0, Math.min(VISIBLE_COLS - 1, prev.col + move.dc)),
        }));
      }
      gridFocusRef.current?.focus();
    },
    [editing, commitCell, curCoord, draft, activeCell]
  );

  const handleExport = (fmt: SpreadsheetFormat) => {
    exportWorkbookAsDownload(workbook, fmt);
    setOpenMenu(null);
    const baseName = workbook.name.replace(/\.(gnumeric|xlsx|ods|csv|tsv|xml)$/i, '') || 'workbook';
    setStatusMsg(`Exported ${baseName}.${fmt}`);
  };

  const handleExportAll = () => {
    exportAllCompatibleFormatsZip(workbook);
    setOpenMenu(null);
    setStatusMsg('Exported all 6 compatible formats (.zip)');
  };

  const handleOpenFile = async (file: File) => {
    try {
      const loaded = await importSpreadsheetFile(file);
      updateWorkbook(loaded);
      setCurCoord({ row: 0, col: 0 });
      setEditing(false);
      const count = Object.keys(loaded.sheets[0]?.cells ?? {}).length;
      setStatusMsg(`Opened ${file.name} (${count} cells)`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to open spreadsheet.');
    }
  };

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
    updateWorkbook({
      ...workbook,
      activeSheetId: newSheet.id,
      sheets: [...workbook.sheets, newSheet],
    });
    setCurCoord({ row: 0, col: 0 });
    setStatusMsg(`Added ${newSheet.name}`);
    setOpenMenu(null);
  };

  const handleSwitchSheet = (idx: number) => {
    if (idx < 0 || idx >= workbook.sheets.length) return;
    onWorkbookChange({ ...workbook, activeSheetId: workbook.sheets[idx].id });
    setCurCoord({ row: 0, col: 0 });
    setEditing(false);
    setOpenMenu(null);
  };

  const applyFormat = (patch: { bold?: boolean; numFormat?: NumberFormat }) => {
    const key = coordKey(curCoord.row, curCoord.col);
    const nextSheets = workbook.sheets.map((s) => {
      if (s.id !== activeSheet.id) return s;
      const existing = s.cells[key] ?? { raw: '', value: null };
      const nextBold =
        patch.bold !== undefined ? !existing.style?.bold : existing.style?.bold;
      return {
        ...s,
        cells: {
          ...s.cells,
          [key]: {
            ...existing,
            style: {
              ...(existing.style ?? {}),
              ...(patch.bold !== undefined ? { bold: nextBold } : {}),
              ...(patch.numFormat !== undefined ? { numFormat: patch.numFormat } : {}),
            },
          },
        },
      };
    });
    updateWorkbook({ ...workbook, sheets: nextSheets });
    setOpenMenu(null);
  };

  const handleClearCell = () => {
    const key = coordKey(curCoord.row, curCoord.col);
    const nextSheets = workbook.sheets.map((s) => {
      if (s.id !== activeSheet.id) return s;
      const existing = s.cells[key];
      if (!existing) return s;
      const nextCells = { ...s.cells };
      if (existing.style) {
        nextCells[key] = { raw: '', value: null, style: existing.style };
      } else {
        delete nextCells[key];
      }
      return { ...s, cells: nextCells };
    });
    updateWorkbook({ ...workbook, sheets: nextSheets });
    setStatusMsg(`Cleared ${coordToA1(curCoord.row, curCoord.col)}`);
    setOpenMenu(null);
  };

  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (editing) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      setOpenMenu((m) => (m === 'export' ? null : 'export'));
      return;
    }
    if (mod && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      applyFormat({ bold: true });
      return;
    }
    if (mod && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      fileInputRef.current?.click();
      return;
    }

    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault();
        setCurCoord((c) => ({ row: Math.max(0, c.row - 1), col: c.col }));
        return;
      case 'ArrowDown':
      case 'Enter':
        e.preventDefault();
        setCurCoord((c) => ({ row: Math.min(VISIBLE_ROWS - 1, c.row + 1), col: c.col }));
        return;
      case 'ArrowLeft':
        e.preventDefault();
        setCurCoord((c) => ({ row: c.row, col: Math.max(0, c.col - 1) }));
        return;
      case 'ArrowRight':
      case 'Tab':
        e.preventDefault();
        setCurCoord((c) => ({
          row: c.row,
          col: Math.max(0, Math.min(VISIBLE_COLS - 1, c.col + (e.shiftKey ? -1 : 1))),
        }));
        return;
      case 'F2':
        e.preventDefault();
        startInlineEdit(curCoord.row, curCoord.col);
        return;
      case 'Delete':
      case 'Backspace':
        e.preventDefault();
        handleClearCell();
        return;
      default:
        if (!mod && !e.altKey && e.key.length === 1) {
          e.preventDefault();
          startInlineEdit(curCoord.row, curCoord.col, e.key);
        }
    }
  };

  const activeSheetIndex = workbook.sheets.findIndex((s) => s.id === activeSheet.id);
  const surfaceBg = isWin95 ? 'bg-[#C0C0C0]' : 'bg-[#F0F0F0]';
  const btnClass = isWin95
    ? `${WIN95_RAISED} bg-[#C0C0C0] text-[#000000] active:border-t-[#404040] active:border-l-[#404040] active:border-r-white active:border-b-white`
    : 'border border-[#ADADAD] bg-[#E1E1E1] text-[#111111] hover:border-[#0078D7] hover:bg-[#E5F1FB]';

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
    <div className="flex h-full flex-col overflow-hidden bg-[#F4F6F8]">
      <input
        ref={fileInputRef}
        type="file"
        accept=".gnumeric,.xml,.xlsx,.ods,.csv,.tsv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleOpenFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/bmp,image/gif,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleInsertImageFile(f);
          e.target.value = '';
        }}
      />

      {/* Preview Controls Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D5DCE4] bg-white px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded border border-[#CFD6DE] bg-[#EEF1F4] p-0.5">
            <button
              type="button"
              onClick={() => setOsTheme('win95')}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                isWin95
                  ? 'bg-white text-[#181C20] shadow-xs'
                  : 'text-[#525B66] hover:text-[#181C20]'
              }`}
            >
              Windows 95 / 98
            </button>
            <button
              type="button"
              onClick={() => setOsTheme('win11')}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                !isWin95
                  ? 'bg-white text-[#181C20] shadow-xs'
                  : 'text-[#525B66] hover:text-[#181C20]'
              }`}
            >
              Windows 11 (Classic GDI)
            </button>
          </div>
          <span className="text-xs text-[#5C6672] font-mono tabular-nums">
            tally.exe · PE 4.00 · ~1.5–2.8 MB idle RAM · Live interactive grid
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setInstallerStep('license');
              setLicenseAccepted(false);
              setShowInstaller(true);
            }}
            className="rounded border border-[#CFD6DE] bg-white px-3 py-1.5 text-xs font-medium text-[#181C20] whitespace-nowrap shrink-0 transition-colors hover:bg-[#F1F3F5] cursor-pointer"
          >
            Preview Setup.exe
          </button>
          <button
            type="button"
            onClick={onInspectWin32Source}
            className="rounded border border-[#CFD6DE] bg-white px-3 py-1.5 text-xs font-medium text-[#181C20] whitespace-nowrap shrink-0 transition-colors hover:bg-[#F1F3F5] cursor-pointer"
          >
            Inspect win32/ Source
          </button>
          <button
            type="button"
            onClick={() => downloadWin32PowerShellInstaller(authorName)}
            title="Download self-extracting install-tally-win32.ps1 with build_vs.bat for Visual Studio Community"
            className="inline-flex items-center gap-1.5 rounded border border-[#CFD6DE] bg-white px-3 py-1.5 text-xs font-medium text-[#181C20] whitespace-nowrap shrink-0 transition-colors hover:bg-[#F1F3F5] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[#1D4ED8]" />
            Download .ps1
          </button>
          <button
            type="button"
            onClick={() => downloadWin32ProjectZip(authorName)}
            className="inline-flex items-center gap-1.5 rounded bg-[#1D4ED8] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1E40AF] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Download Win32 .zip
          </button>
        </div>
      </div>

      {/* Simulated Windows Desktop Viewport */}
      <div
        className={`relative flex flex-1 flex-col items-center justify-center overflow-auto p-4 sm:p-6 ${
          isWin95
            ? 'bg-[#008080]'
            : 'bg-gradient-to-br from-[#DCE8F7] via-[#EEF3FA] to-[#D8E5F4]'
        }`}
      >
        {/* Main tally.exe Win32 Application Window */}
        <div
          ref={chromeRef}
          className={`relative flex w-full max-w-[980px] flex-col select-none ${
            isWin95
              ? `${WIN95_WINDOW} bg-[#C0C0C0] p-[2px]`
              : 'overflow-hidden rounded-lg border border-[#8E9AA8] bg-[#F0F0F0] shadow-[0_18px_42px_rgba(15,23,42,0.22)]'
          }`}
        >
          {/* Title Bar */}
          <div
            className={`flex items-center justify-between px-2 ${
              isWin95
                ? 'h-[22px] bg-gradient-to-r from-[#000080] to-[#1084D0] text-white'
                : 'h-[30px] border-b border-[#D8DDE3] bg-white text-[#181C20]'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center border text-[9px] font-bold font-mono leading-none ${
                  isWin95
                    ? 'border-white/70 bg-[#1848B8] text-white'
                    : 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                }`}
              >
                T
              </span>
              <span className="truncate text-[11px] font-bold tracking-normal">
                Tally — {workbook.name} (Win32)
              </span>
            </div>

            {isWin95 ? (
              <div className="flex items-center gap-[2px] shrink-0">
                <span className={`${WIN95_RAISED} flex h-[14px] w-[16px] items-center justify-center bg-[#C0C0C0] text-[10px] font-bold text-black leading-none`}>
                  _
                </span>
                <span className={`${WIN95_RAISED} flex h-[14px] w-[16px] items-center justify-center bg-[#C0C0C0] text-[10px] font-bold text-black leading-none`}>
                  □
                </span>
                <span className={`${WIN95_RAISED} ml-[2px] flex h-[14px] w-[16px] items-center justify-center bg-[#C0C0C0] text-[10px] font-bold text-black leading-none`}>
                  ×
                </span>
              </div>
            ) : (
              <div className="flex items-center shrink-0 text-xs text-[#374151]">
                <span className="flex h-[30px] w-10 items-center justify-center hover:bg-[#E5E7EB]">─</span>
                <span className="flex h-[30px] w-10 items-center justify-center hover:bg-[#E5E7EB]">□</span>
                <span className="flex h-[30px] w-10 items-center justify-center hover:bg-[#E81123] hover:text-white">×</span>
              </div>
            )}
          </div>

          {/* Classic Win32 Menu Bar (IDR_MAINMENU from win32/tally.rc) */}
          <div
            className={`relative flex h-[22px] items-center gap-0.5 border-b px-1 text-[11px] ${
              isWin95
                ? 'border-[#808080] bg-[#C0C0C0] text-black'
                : 'border-[#D4D4D4] bg-[#F5F5F5] text-[#111111]'
            }`}
          >
            {(
              [
                ['file', 'File'],
                ['edit', 'Edit'],
                ['format', 'Format'],
                ['sheets', 'Sheets'],
                ['help', 'Help'],
              ] as Array<[Exclude<OpenMenuKey, 'export' | null>, string]>
            ).map(([key, label]) => {
              const active = openMenu === key;
              return (
                <div key={key} className="relative">
                  <button
                    type="button"
                    onClick={() => setOpenMenu(active ? null : key)}
                    className={`px-2 py-0.5 text-[11px] leading-tight cursor-pointer ${
                      active
                        ? 'bg-[#000080] text-white'
                        : isWin95
                        ? 'hover:bg-[#000080] hover:text-white'
                        : 'hover:bg-[#DCEBFC]'
                    }`}
                  >
                    <span className="underline">{label[0]}</span>
                    {label.slice(1)}
                  </button>

                  {active && (
                    <div
                      className={`absolute left-0 top-full z-40 mt-[1px] min-w-[210px] py-0.5 text-[11px] ${
                        isWin95
                          ? `${WIN95_RAISED} bg-[#C0C0C0] text-black`
                          : 'border border-[#B0B0B0] bg-[#F8F8F8] text-[#111111] shadow-md'
                      }`}
                    >
                      {key === 'file' && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              updateWorkbook(createBlankWorkbook());
                              setCurCoord({ row: 0, col: 0 });
                              setStatusMsg('New workbook');
                              setOpenMenu(null);
                            }}
                            className="flex w-full items-center justify-between px-4 py-1 text-left hover:bg-[#000080] hover:text-white"
                          >
                            <span>New</span>
                            <span className="opacity-75">Ctrl+N</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenu(null);
                              fileInputRef.current?.click();
                            }}
                            className="flex w-full items-center justify-between px-4 py-1 text-left hover:bg-[#000080] hover:text-white"
                          >
                            <span>Open...</span>
                            <span className="opacity-75">Ctrl+O</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExport('gnumeric')}
                            className="flex w-full items-center justify-between px-4 py-1 text-left hover:bg-[#000080] hover:text-white"
                          >
                            <span>Save</span>
                            <span className="opacity-75">Ctrl+S</span>
                          </button>
                          <div className="my-1 border-t border-[#808080]" />
                          <div className="px-4 py-0.5 text-[10px] font-bold uppercase tracking-wide opacity-70">
                            Export Format
                          </div>
                          {(
                            [
                              ['gnumeric', 'Gnumeric (.gnumeric)...'],
                              ['xlsx', 'Excel OOXML (.xlsx)...'],
                              ['ods', 'OpenDocument (.ods)...'],
                              ['csv', 'CSV Comma-Delimited (.csv)...'],
                              ['tsv', 'TSV Tab-Delimited (.tsv)...'],
                              ['xml', 'Gnumeric Plain XML (.xml)...'],
                            ] as Array<[SpreadsheetFormat, string]>
                          ).map(([fmt, lbl]) => (
                            <button
                              key={fmt}
                              type="button"
                              onClick={() => handleExport(fmt)}
                              className="flex w-full items-center justify-between px-6 py-1 text-left hover:bg-[#000080] hover:text-white"
                            >
                              <span>{lbl}</span>
                            </button>
                          ))}
                        </>
                      )}

                      {key === 'edit' && (
                        <>
                          <button
                            type="button"
                            onClick={handleClearCell}
                            className="flex w-full items-center justify-between px-4 py-1 text-left hover:bg-[#000080] hover:text-white"
                          >
                            <span>Clear Cell</span>
                            <span className="opacity-75">Del</span>
                          </button>
                          <div className="my-1 border-t border-[#808080]" />
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenu(null);
                              imageInputRef.current?.click();
                            }}
                            className="flex w-full items-center justify-between px-4 py-1 text-left hover:bg-[#000080] hover:text-white"
                          >
                            <span>Insert Image in Cell...</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleRemoveCellImage}
                            disabled={!activeCell?.image}
                            className="flex w-full items-center justify-between px-4 py-1 text-left hover:bg-[#000080] hover:text-white disabled:opacity-45"
                          >
                            <span>Remove Cell Image</span>
                          </button>
                          <div className="my-1 border-t border-[#808080]" />
                          <button
                            type="button"
                            onClick={() => {
                              updateWorkbook({ ...workbook });
                              setStatusMsg('Recalculated workbook');
                              setOpenMenu(null);
                            }}
                            className="flex w-full items-center justify-between px-4 py-1 text-left hover:bg-[#000080] hover:text-white"
                          >
                            <span>Recalculate All</span>
                            <span className="opacity-75">F9</span>
                          </button>
                        </>
                      )}

                      {key === 'format' && (
                        <>
                          <button
                            type="button"
                            onClick={() => applyFormat({ bold: true })}
                            className="flex w-full items-center justify-between px-4 py-1 text-left hover:bg-[#000080] hover:text-white"
                          >
                            <span>Bold</span>
                            <span className="opacity-75">Ctrl+B</span>
                          </button>
                          <div className="my-1 border-t border-[#808080]" />
                          {(
                            [
                              ['general', 'General'],
                              ['number', 'Number (0.00)'],
                              ['currency', 'Currency ($0.00)'],
                              ['percent', 'Percent (0.0%)'],
                              ['integer', 'Integer (0)'],
                            ] as Array<[NumberFormat, string]>
                          ).map(([fmt, lbl]) => (
                            <button
                              key={fmt}
                              type="button"
                              onClick={() => applyFormat({ numFormat: fmt })}
                              className="flex w-full items-center justify-between px-4 py-1 text-left hover:bg-[#000080] hover:text-white"
                            >
                              <span>{lbl}</span>
                            </button>
                          ))}
                        </>
                      )}

                      {key === 'sheets' && (
                        <>
                          <button
                            type="button"
                            onClick={handleAddSheet}
                            className="flex w-full items-center justify-between px-4 py-1 text-left hover:bg-[#000080] hover:text-white"
                          >
                            <span>Add Sheet</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSwitchSheet(activeSheetIndex - 1)}
                            disabled={activeSheetIndex <= 0}
                            className="flex w-full items-center justify-between px-4 py-1 text-left hover:bg-[#000080] hover:text-white disabled:opacity-45"
                          >
                            <span>Previous Sheet</span>
                            <span className="opacity-75">Ctrl+PgUp</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSwitchSheet(activeSheetIndex + 1)}
                            disabled={activeSheetIndex >= workbook.sheets.length - 1}
                            className="flex w-full items-center justify-between px-4 py-1 text-left hover:bg-[#000080] hover:text-white disabled:opacity-45"
                          >
                            <span>Next Sheet</span>
                            <span className="opacity-75">Ctrl+PgDn</span>
                          </button>
                        </>
                      )}

                      {key === 'help' && (
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenu(null);
                            setShowAbout(true);
                          }}
                          className="flex w-full items-center justify-between px-4 py-1 text-left hover:bg-[#000080] hover:text-white"
                        >
                          <span>About Tally...</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Classic 28px Win32 Toolbar (exact controls from win32/src/main.c) */}
          <div className={`relative flex h-[30px] items-center gap-1.5 px-1.5 ${surfaceBg}`}>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={`h-[22px] px-2.5 text-[11px] leading-none cursor-pointer ${btnClass}`}
            >
              Open...
            </button>
            <button
              type="button"
              onClick={() => handleExport('gnumeric')}
              className={`h-[22px] px-2.5 text-[11px] leading-none cursor-pointer ${btnClass}`}
            >
              Save
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenMenu(openMenu === 'export' ? null : 'export')}
                className={`h-[22px] px-2.5 text-[11px] font-bold leading-none cursor-pointer ${btnClass}`}
                title="Ctrl+E — Export to any compatible spreadsheet format"
              >
                Export Format... ▾
              </button>

              {openMenu === 'export' && (
                <div
                  className={`absolute left-0 top-full z-40 mt-[2px] w-[228px] py-0.5 text-[11px] ${
                    isWin95
                      ? `${WIN95_RAISED} bg-[#C0C0C0] text-black`
                      : 'border border-[#B0B0B0] bg-[#F8F8F8] text-[#111111] shadow-md'
                  }`}
                >
                  {(
                    [
                      ['gnumeric', 'Gnumeric (.gnumeric)...'],
                      ['xlsx', 'Excel OOXML (.xlsx)...'],
                      ['ods', 'OpenDocument (.ods)...'],
                    ] as Array<[SpreadsheetFormat, string]>
                  ).map(([fmt, label]) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => handleExport(fmt)}
                      className="block w-full px-3.5 py-1 text-left hover:bg-[#000080] hover:text-white cursor-pointer"
                    >
                      {label}
                    </button>
                  ))}
                  <div className="my-1 border-t border-[#808080]" />
                  {(
                    [
                      ['csv', 'CSV Comma-Delimited (.csv)...'],
                      ['tsv', 'TSV Tab-Delimited (.tsv)...'],
                      ['xml', 'Gnumeric Plain XML (.xml)...'],
                    ] as Array<[SpreadsheetFormat, string]>
                  ).map(([fmt, label]) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => handleExport(fmt)}
                      className="block w-full px-3.5 py-1 text-left hover:bg-[#000080] hover:text-white cursor-pointer"
                    >
                      {label}
                    </button>
                  ))}
                  <div className="my-1 border-t border-[#808080]" />
                  <button
                    type="button"
                    onClick={handleExportAll}
                    className="block w-full px-3.5 py-1 text-left font-bold hover:bg-[#000080] hover:text-white cursor-pointer"
                  >
                    Export All 6 Formats (.zip)...
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleAddSheet}
              className={`h-[22px] px-2.5 text-[11px] leading-none cursor-pointer ${btnClass}`}
            >
              + Sheet
            </button>
            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              title="Insert Image in Selected Cell (pure GDI32 StretchDIBits in native Win32)"
              className={`h-[22px] px-2.5 text-[11px] leading-none cursor-pointer ${btnClass}`}
            >
              Image...
            </button>
            {activeCell?.image && (
              <button
                type="button"
                onClick={handleRemoveCellImage}
                className={`h-[22px] px-2 text-[11px] leading-none cursor-pointer ${btnClass}`}
              >
                Remove Img
              </button>
            )}
          </div>

          {/* Classic 24px Name Box & Formula Bar (WS_EX_CLIENTEDGE) */}
          <div className={`flex h-[26px] items-center gap-1.5 px-1.5 pb-1 ${surfaceBg}`}>
            <div
              className={`flex h-[21px] w-[54px] shrink-0 items-center justify-center font-mono text-[11px] font-bold tabular-nums ${
                isWin95
                  ? `${WIN95_SUNKEN} bg-[#C0C0C0] text-black`
                  : 'border border-[#ADADAD] bg-white text-[#111111]'
              }`}
            >
              {coordToA1(curCoord.row, curCoord.col)}
            </div>
            <input
              type="text"
              aria-label="Win32 formula bar"
              value={editing ? draft : formulaText}
              onChange={(e) => {
                if (editing) setDraft(e.target.value);
                else setFormulaText(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitCell(curCoord.row, curCoord.col, e.currentTarget.value);
                  setEditing(false);
                  setCurCoord((c) => ({
                    row: Math.min(VISIBLE_ROWS - 1, c.row + 1),
                    col: c.col,
                  }));
                  gridFocusRef.current?.focus();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setFormulaText(activeCell?.raw ?? '');
                  setEditing(false);
                  gridFocusRef.current?.focus();
                }
              }}
              className={`h-[21px] flex-1 bg-white px-1.5 font-mono text-[11px] text-[#14181C] focus:outline-none ${
                isWin95 ? WIN95_SUNKEN : 'border border-[#ADADAD] focus:border-[#0078D7]'
              }`}
            />
          </div>

          {/* Direct GDI32 Virtual Grid Canvas */}
          <div
            ref={gridFocusRef}
            tabIndex={0}
            onKeyDown={handleGridKeyDown}
            className="overflow-auto bg-white focus:outline-none"
          >
            <table className="w-full border-collapse table-fixed">
              <thead>
                <tr className="h-[22px]">
                  <th
                    className={`w-[50px] ${
                      isWin95
                        ? `${WIN95_RAISED} bg-[#C0C0C0]`
                        : 'border-r border-b border-[#C8CDD3] bg-[#F0F0F0]'
                    }`}
                  />
                  {Array.from({ length: VISIBLE_COLS }, (_, colIdx) => {
                    const isActiveCol = colIdx === curCoord.col;
                    return (
                      <th
                        key={colIdx}
                        onClick={() => {
                          setCurCoord((c) => ({ row: c.row, col: colIdx }));
                          gridFocusRef.current?.focus();
                        }}
                        className={`w-[92px] text-center text-[11px] font-bold cursor-pointer ${
                          isWin95
                            ? `${WIN95_RAISED} ${
                                isActiveCol
                                  ? 'bg-[#DAE7F8] text-[#1848B8]'
                                  : 'bg-[#C0C0C0] text-black'
                              }`
                            : `border-r border-b border-[#C8CDD3] ${
                                isActiveCol
                                  ? 'bg-[#DAE7F8] text-[#1848B8]'
                                  : 'bg-[#F0F0F0] text-[#1F2429]'
                              }`
                        }`}
                      >
                        {colIndexToLabel(colIdx)}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: VISIBLE_ROWS }, (_, rowIdx) => {
                  const isActiveRow = rowIdx === curCoord.row;
                  const hasImg = rowsWithImages.has(rowIdx);
                  return (
                    <tr key={rowIdx} className={hasImg ? 'h-[52px]' : 'h-[21px]'}>
                      <th
                        onClick={() => {
                          setCurCoord((c) => ({ row: rowIdx, col: c.col }));
                          gridFocusRef.current?.focus();
                        }}
                        className={`text-center font-mono text-[11px] font-normal tabular-nums cursor-pointer ${
                          isWin95
                            ? `${WIN95_RAISED} ${
                                isActiveRow
                                  ? 'bg-[#DAE7F8] text-[#1848B8] font-bold'
                                  : 'bg-[#C0C0C0] text-black'
                              }`
                            : `border-r border-b border-[#C8CDD3] ${
                                isActiveRow
                                  ? 'bg-[#DAE7F8] text-[#1848B8] font-bold'
                                  : 'bg-[#F0F0F0] text-[#1F2429]'
                              }`
                        }`}
                      >
                        {rowIdx + 1}
                      </th>

                      {Array.from({ length: VISIBLE_COLS }, (_, colIdx) => {
                        const cell = activeSheet.cells[coordKey(rowIdx, colIdx)];
                        const isSelected = curCoord.row === rowIdx && curCoord.col === colIdx;
                        const isEditingThis = isSelected && editing;
                        const isNumeric = typeof cell?.value === 'number';
                        const isError = Boolean(cell?.error);
                        const disp = formatCellValue(cell);

                        return (
                          <td
                            key={colIdx}
                            onMouseDown={() => {
                              if (editing && !isSelected) {
                                finishInlineEdit(true);
                              }
                              setCurCoord({ row: rowIdx, col: colIdx });
                              gridFocusRef.current?.focus();
                            }}
                            onDoubleClick={() => startInlineEdit(rowIdx, colIdx)}
                            className={`relative border-r border-b border-[#D6DAE0] bg-white p-0 ${
                              isSelected && !isEditingThis
                                ? 'z-10 outline-2 -outline-offset-2 outline-[#1848B8]'
                                : ''
                            }`}
                          >
                            {isEditingThis ? (
                              <input
                                ref={inlineRef}
                                type="text"
                                value={draft}
                                onChange={(e) => {
                                  setDraft(e.target.value);
                                  setFormulaText(e.target.value);
                                }}
                                onBlur={() => finishInlineEdit(true)}
                                onKeyDown={(e) => {
                                  e.stopPropagation();
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    finishInlineEdit(true, { dr: 1, dc: 0 });
                                  } else if (e.key === 'Tab') {
                                    e.preventDefault();
                                    finishInlineEdit(true, { dr: 0, dc: e.shiftKey ? -1 : 1 });
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    finishInlineEdit(false);
                                  }
                                }}
                                className="h-[20px] w-full bg-white px-1 font-mono text-[11px] text-[#14181C] focus:outline-none"
                              />
                            ) : cell?.image ? (
                              <div
                                title={`${cell.image.name}${cell.raw ? ` — ${cell.raw}` : ''}`}
                                className="flex h-[51px] w-full items-center gap-1 overflow-hidden px-1 py-0.5"
                              >
                                <img
                                  src={cell.image.dataUrl}
                                  alt={cell.image.name}
                                  className="max-h-full max-w-full shrink-0 object-contain"
                                />
                                {disp && (
                                  <span
                                    className={`truncate ${
                                      isNumeric
                                        ? 'font-mono tabular-nums text-[11px]'
                                        : 'text-[11px]'
                                    } ${cell?.style?.bold ? 'font-bold' : 'font-normal'} ${
                                      isError ? 'text-[#C41C1C]' : 'text-[#14181C]'
                                    }`}
                                  >
                                    {disp}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <div
                                title={cell?.raw || undefined}
                                className={`h-[20px] truncate px-1 leading-[20px] ${
                                  isNumeric ? 'text-right font-mono tabular-nums text-[11px]' : 'text-left text-[11px]'
                                } ${cell?.style?.bold ? 'font-bold' : 'font-normal'} ${
                                  isError ? 'text-[#C41C1C]' : 'text-[#14181C]'
                                }`}
                              >
                                {disp}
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
          </div>

          {/* Classic 22px Sheet Tab Strip (EDGE_SUNKEN active, EDGE_RAISED inactive) */}
          <div
            className={`flex h-[24px] items-center gap-1 border-t px-1.5 ${
              isWin95
                ? 'border-[#808080] bg-[#C0C0C0]'
                : 'border-[#D4D4D4] bg-[#F0F0F0]'
            }`}
          >
            {workbook.sheets.map((sheet, idx) => {
              const active = sheet.id === activeSheet.id;
              return (
                <button
                  key={sheet.id}
                  type="button"
                  onClick={() => handleSwitchSheet(idx)}
                  className={`h-[19px] min-w-[86px] max-w-[120px] truncate px-2 text-[11px] leading-none cursor-pointer ${
                    active
                      ? isWin95
                        ? `${WIN95_SUNKEN} bg-white font-bold text-[#1848B8]`
                        : 'border border-[#0078D7] bg-white font-semibold text-[#1848B8]'
                      : isWin95
                      ? `${WIN95_RAISED} bg-[#C0C0C0] text-black`
                      : 'border border-[#C4C4C4] bg-[#E4E4E4] text-[#333333] hover:bg-[#ECECEC]'
                  }`}
                >
                  {sheet.name}
                </button>
              );
            })}
          </div>

          {/* Classic 20px Sunken Status Bar */}
          <div
            className={`flex h-[21px] items-center px-2 text-[11px] truncate ${
              isWin95
                ? `${WIN95_SUNKEN} bg-[#C0C0C0] text-black`
                : 'border-t border-[#D4D4D4] bg-[#F0F0F0] text-[#333333]'
            }`}
          >
            {statusMsg} &nbsp;|&nbsp; Sheet: {activeSheet.name} ({populatedCount} populated cells) &nbsp;|&nbsp; Tally Win32 (GPL-3.0-or-later)
          </div>

          {/* Classic Win32 MessageBoxA: About Tally */}
          {showAbout && (
            <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/25 p-4">
              <div
                className={`w-full max-w-[410px] ${
                  isWin95
                    ? `${WIN95_WINDOW} bg-[#C0C0C0] p-[2px]`
                    : 'overflow-hidden rounded-md border border-[#8E9AA8] bg-[#F0F0F0] shadow-xl'
                }`}
              >
                <div
                  className={`flex items-center justify-between px-2 ${
                    isWin95
                      ? 'h-[22px] bg-[#000080] text-white'
                      : 'h-[28px] border-b border-[#D8DDE3] bg-white text-[#181C20]'
                  }`}
                >
                  <span className="text-[11px] font-bold">About Tally Win32</span>
                  <button
                    type="button"
                    onClick={() => setShowAbout(false)}
                    className={`flex h-[15px] w-[16px] items-center justify-center text-[10px] font-bold leading-none cursor-pointer ${
                      isWin95 ? `${WIN95_RAISED} bg-[#C0C0C0] text-black` : 'text-[#495462] hover:text-black'
                    }`}
                  >
                    ×
                  </button>
                </div>
                <div className="p-4 text-[11px] leading-relaxed text-[#111111]">
                  <p className="font-bold">
                    Tally Win32 — Ultra-Lightweight Spreadsheet (Windows 95 - 11)
                  </p>
                  <p className="mt-2">
                    Supports .gnumeric, .xlsx, .ods, .csv, .tsv, and .xml via 32 KB streaming SAX I/O with minimal RAM overhead.
                  </p>
                  <p className="mt-2">
                    Copyright (C) 2026 {cleanAuthor} with the help of Gemini.
                    <br />
                    Licensed under the GNU General Public License v3.0 or later (GPL-3.0-or-later).
                  </p>
                  <div className="mt-4 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setShowAbout(false)}
                      className={`h-[24px] w-[78px] text-[11px] font-medium cursor-pointer ${btnClass}`}
                    >
                      OK
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Classic Win32 NSIS Installer Preview Modal */}
          {showInstaller && (
            <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
              <div
                className={`w-full max-w-[490px] ${
                  isWin95
                    ? `${WIN95_WINDOW} bg-[#C0C0C0] p-[2px]`
                    : 'overflow-hidden rounded-md border border-[#8E9AA8] bg-[#F0F0F0] shadow-xl'
                }`}
              >
                <div
                  className={`flex items-center justify-between px-2 ${
                    isWin95
                      ? 'h-[22px] bg-gradient-to-r from-[#000080] to-[#1084D0] text-white'
                      : 'h-[28px] border-b border-[#D8DDE3] bg-white text-[#181C20]'
                  }`}
                >
                  <span className="text-[11px] font-bold">Tally Win32 Spreadsheet 0.2.0 Setup (Tally-Win32-Setup.exe)</span>
                  <button
                    type="button"
                    onClick={() => setShowInstaller(false)}
                    className={`flex h-[15px] w-[16px] items-center justify-center text-[10px] font-bold leading-none cursor-pointer ${
                      isWin95 ? `${WIN95_RAISED} bg-[#C0C0C0] text-black` : 'text-[#495462] hover:text-black'
                    }`}
                  >
                    ×
                  </button>
                </div>

                {/* Custom C99 Setup Header */}
                <div className="border-b border-[#808080] bg-white px-4 py-3 text-[#111111]">
                  <p className="text-xs font-bold text-[#103080]">
                    {installerStep === 'license' && 'GNU General Public License v3.0 Agreement'}
                    {installerStep === 'components' && 'Choose Install Location & Components'}
                    {installerStep === 'done' && 'Installation Complete'}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#495462]">
                    {installerStep === 'license' && 'You must read and accept the GPL-3.0-or-later license to install Tally Win32.'}
                    {installerStep === 'components' && 'Select where to install Tally Win32 and which Windows integrations to enable.'}
                    {installerStep === 'done' && 'Tally Win32 Spreadsheet is ready to use and registered in Add/Remove Programs.'}
                  </p>
                </div>

                {/* Custom C99 Setup Body */}
                <div className={`p-4 text-[11px] text-[#111111] ${surfaceBg}`}>
                  {installerStep === 'license' && (
                    <div className="space-y-2.5">
                      <div
                        className={`h-[136px] overflow-y-auto bg-white p-2.5 font-mono text-[10.5px] leading-4 ${
                          isWin95 ? WIN95_SUNKEN : 'border border-[#ADADAD]'
                        }`}
                      >
                        <p>Tally Win32 — Ultra-Lightweight Spreadsheet (Windows 95 - 11)</p>
                        <p>Copyright (C) 2026 {cleanAuthor} with the help of Gemini.</p>
                        <p className="mt-2">
                          This program is free software under the GNU General Public License v3.0 or later (SPDX: GPL-3.0-or-later).
                        </p>
                        <p className="mt-2">
                          Official license text: https://www.gnu.org/licenses/gpl-3.0.en.html
                        </p>
                      </div>
                      <label className="flex items-center gap-2 font-bold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={licenseAccepted}
                          onChange={(e) => setLicenseAccepted(e.target.checked)}
                        />
                        <span>I accept the terms of the GNU General Public License v3.0 or later (Required)</span>
                      </label>
                    </div>
                  )}

                  {installerStep === 'components' && (
                    <div className="space-y-2">
                      <div
                        className={`space-y-1.5 bg-white p-3 ${
                          isWin95 ? WIN95_SUNKEN : 'border border-[#ADADAD]'
                        }`}
                      >
                        <label className="flex items-center gap-2 font-medium">
                          <input type="checkbox" checked readOnly />
                          <span>Tally Win32 Core (tally.exe, LICENSE, README.md, uninstall.exe) — required</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={assocGnumeric}
                            onChange={(e) => setAssocGnumeric(e.target.checked)}
                          />
                          <span>Create Start Menu shortcuts (Tally + Uninstall)</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={assocOffice}
                            onChange={(e) => setAssocOffice(e.target.checked)}
                          />
                          <span>Create Desktop shortcut</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={assocCsv}
                            onChange={(e) => setAssocCsv(e.target.checked)}
                          />
                          <span>Register file associations (.gnumeric, .xlsx, .ods, .csv, .tsv)</span>
                        </label>
                      </div>
                      <p className="text-[10.5px] text-[#495462] font-mono">
                        Destination: C:\Program Files\Tally &nbsp;·&nbsp; Registers Windows Add/Remove Programs
                      </p>
                    </div>
                  )}

                  {installerStep === 'done' && (
                    <div
                      className={`h-[146px] overflow-y-auto bg-white p-2.5 font-mono text-[10.5px] leading-4 ${
                        isWin95 ? WIN95_SUNKEN : 'border border-[#ADADAD]'
                      }`}
                    >
                      <p>[OK] Installed tally.exe (embedded RCDATA payload)</p>
                      <p>[OK] Installed LICENSE (GPL-3.0-or-later) &amp; README.md</p>
                      <p>[OK] Created C:\Program Files\Tally\uninstall.exe</p>
                      <p>[OK] Registered in Windows Add/Remove Programs (HKLM\...\Uninstall\TallyWin32)</p>
                      <p>[OK] Created Start Menu &amp; Desktop shortcuts</p>
                      <p>[OK] Registered .gnumeric, .xlsx, .ods, .csv, .tsv associations</p>
                      <p className="mt-1 font-bold text-[#1848B8]">Ready — uninstall anytime via Windows Add/Remove Programs.</p>
                    </div>
                  )}

                  {/* Footer Buttons */}
                  <div className="mt-4 flex items-center justify-between border-t border-[#808080] pt-3">
                    <span className="text-[10px] text-[#555555]">Pure C99 Win32 Setup (No NSIS)</span>
                    <div className="flex items-center gap-2">
                      {installerStep === 'components' && (
                        <button
                          type="button"
                          onClick={() => setInstallerStep('license')}
                          className={`h-[23px] px-3 text-[11px] cursor-pointer ${btnClass}`}
                        >
                          &lt; Back
                        </button>
                      )}
                      {installerStep === 'license' && (
                        <button
                          type="button"
                          disabled={!licenseAccepted}
                          onClick={() => setInstallerStep('components')}
                          className={`h-[23px] px-3 text-[11px] font-bold ${btnClass} ${
                            licenseAccepted ? 'cursor-pointer' : 'opacity-45 cursor-not-allowed'
                          }`}
                        >
                          Next &gt;
                        </button>
                      )}
                      {installerStep === 'components' && (
                        <button
                          type="button"
                          onClick={() => setInstallerStep('done')}
                          className={`h-[23px] px-3 text-[11px] font-bold cursor-pointer ${btnClass}`}
                        >
                          Install
                        </button>
                      )}
                      {installerStep === 'done' && (
                        <button
                          type="button"
                          onClick={() => setShowInstaller(false)}
                          className={`h-[23px] px-3 text-[11px] font-bold cursor-pointer ${btnClass}`}
                        >
                          Close
                        </button>
                      )}
                      {installerStep !== 'done' && (
                        <button
                          type="button"
                          onClick={() => setShowInstaller(false)}
                          className={`h-[23px] px-3 text-[11px] cursor-pointer ${btnClass}`}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Classic Windows 95/98 Bottom Taskbar when Win95 theme is active */}
        {isWin95 && (
          <div className="mt-4 flex h-[28px] w-full max-w-[980px] items-center justify-between border-t-2 border-white bg-[#C0C0C0] px-1 shadow-[0_2px_8px_rgba(0,0,0,0.3)]">
            <div className="flex items-center gap-1.5">
              <span className={`${WIN95_RAISED} flex h-[22px] items-center gap-1 bg-[#C0C0C0] px-2 text-[11px] font-bold text-black`}>
                <span className="inline-block h-2.5 w-2.5 bg-[#000080]" />
                Start
              </span>
              <span className={`${WIN95_SUNKEN} flex h-[22px] items-center gap-1.5 bg-[#DFDFDF] px-2.5 text-[11px] font-bold text-black`}>
                Tally — {workbook.name}
              </span>
            </div>
            <span className={`${WIN95_SUNKEN} flex h-[20px] items-center bg-[#C0C0C0] px-2 font-mono text-[10px] text-black tabular-nums`}>
              12:00 PM
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
