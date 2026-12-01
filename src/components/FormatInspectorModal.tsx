import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import { SpreadsheetFormat, WorkbookData } from '../engine/types';
import { exportWorkbookAsDownload, getInspectableFormatText } from '../engine/formatIo';

interface FormatInspectorModalProps {
  workbook: WorkbookData;
  onClose: () => void;
}

const FORMAT_OPTIONS: Array<{ id: SpreadsheetFormat; label: string; note: string }> = [
  { id: 'gnumeric', label: '.gnumeric (XML)', note: 'Gnumeric v10 XML (gzipped on disk)' },
  { id: 'xlsx', label: '.xlsx (OOXML)', note: 'xl/worksheets/sheet1.xml + sharedStrings' },
  { id: 'ods', label: '.ods (OpenDocument)', note: 'content.xml with OpenFormula expressions' },
  { id: 'csv', label: '.csv (RFC 4180)', note: 'Comma-separated active sheet' },
  { id: 'tsv', label: '.tsv', note: 'Tab-separated active sheet' },
];

export const FormatInspectorModal: React.FC<FormatInspectorModalProps> = ({
  workbook,
  onClose,
}) => {
  const [selectedFormat, setSelectedFormat] = useState<SpreadsheetFormat>('gnumeric');
  const [copied, setCopied] = useState(false);

  const output = useMemo(
    () => getInspectableFormatText(workbook, selectedFormat),
    [workbook, selectedFormat]
  );

  const byteLength = useMemo(() => new TextEncoder().encode(output).length, [output]);
  const lineCount = useMemo(() => output.split('\n').length, [output]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(output);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in some iframe contexts
    }
  };

  const activeMeta = FORMAT_OPTIONS.find((f) => f.id === selectedFormat)!;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#181C20]/40 p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="format-inspector-title"
      onClick={onClose}
    >
      <div
        className="flex h-[82vh] w-full max-w-4xl flex-col overflow-hidden rounded-md border border-[#CFD6DE] bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E2E6EA] px-5 py-3.5">
          <div>
            <h2
              id="format-inspector-title"
              className="text-sm font-semibold text-[#181C20]"
            >
              Serialized Format Inspector
            </h2>
            <p className="mt-0.5 text-xs text-[#5C6672]">
              {activeMeta.note} · {lineCount.toLocaleString()} lines ·{' '}
              {(byteLength / 1024).toFixed(1)} KB uncompressed
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded text-[#5C6672] transition-colors hover:bg-[#F1F3F5] hover:text-[#181C20]"
            aria-label="Close inspector"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E6EA] bg-[#F8F9FA] px-5 py-2.5">
          <div className="flex items-center gap-1 rounded border border-[#DCE1E7] bg-[#EEF1F4] p-0.5">
            {FORMAT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSelectedFormat(opt.id)}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  selectedFormat === opt.id
                    ? 'bg-white text-[#181C20] shadow-xs'
                    : 'text-[#525B66] hover:text-[#181C20]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded border border-[#D4DBE2] bg-white px-3 py-1.5 text-xs font-medium text-[#181C20] whitespace-nowrap shrink-0 transition-colors hover:bg-[#F1F3F5]"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[#16A34A]" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy Output'}
            </button>
            <button
              type="button"
              onClick={() => exportWorkbookAsDownload(workbook, selectedFormat)}
              className="inline-flex items-center gap-1.5 rounded bg-[#1D4ED8] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1E40AF]"
            >
              <Download className="h-3.5 w-3.5" />
              Export {selectedFormat.toUpperCase()}
            </button>
          </div>
        </div>

        <div className="tally-scroll flex-1 overflow-auto bg-[#FAFBFC] p-4">
          <pre className="font-mono text-xs leading-5 text-[#1F2937] whitespace-pre">
            {output}
          </pre>
        </div>
      </div>
    </div>
  );
};
