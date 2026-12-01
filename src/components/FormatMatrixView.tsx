import React from 'react';
import { Download } from 'lucide-react';
import { SpreadsheetFormat, WorkbookData } from '../engine/types';
import { exportWorkbookAsDownload } from '../engine/formatIo';

interface FormatMatrixViewProps {
  workbook: WorkbookData;
  onJumpToSource: () => void;
}

interface FormatSpec {
  format: string;
  extensions: string;
  gnumericStack: string;
  tallyReplacement: string;
  readWrite: string;
  binaryImpact: string;
  testExport?: SpreadsheetFormat;
  notes: string;
}

const FORMAT_SPECS: FormatSpec[] = [
  {
    format: 'Gnumeric Native',
    extensions: '.gnumeric, .xml',
    gnumericStack: 'libgsf + libxml2 + libgoffice',
    tallyReplacement: 'zlib (gzread) + libexpat SAX',
    readWrite: 'Read & Write',
    binaryImpact: '+24 KB',
    testExport: 'gnumeric',
    notes: 'Streams 32 KB gzip chunks directly into SAX callbacks (zero DOM spike) and streams XML directly to gzwrite.',
  },
  {
    format: 'Excel OOXML',
    extensions: '.xlsx',
    gnumericStack: 'libgsf ZIP + libxml2 + excel plugin',
    tallyReplacement: 'miniz stream iter + libexpat SAX',
    readWrite: 'Read & Write',
    binaryImpact: '+55 KB',
    testExport: 'xlsx',
    notes: 'Uses miniz streaming ZIP iterators (32 KB chunks) into expat SAX for sharedStrings and 100k+ row sheets.',
  },
  {
    format: 'OpenDocument Spreadsheet',
    extensions: '.ods',
    gnumericStack: 'libgsf ZIP + libxml2 + openoffice plugin',
    tallyReplacement: 'miniz stream iter + libexpat SAX',
    readWrite: 'Read & Write',
    binaryImpact: '+16 KB (shared)',
    testExport: 'ods',
    notes: 'Streams content.xml tables, repeated column expansion, and OpenFormula (of:=) with O(1) parser RAM.',
  },
  {
    format: 'Delimited Text',
    extensions: '.csv, .tsv',
    gnumericStack: 'Gnumeric stf-parse / stf-export',
    tallyReplacement: '32 KB chunked C++17 RFC 4180',
    readWrite: 'Read & Write',
    binaryImpact: '+8 KB',
    testExport: 'csv',
    notes: 'Zero external dependencies; streams from disk in 32 KB blocks without buffering the whole CSV in RAM.',
  },
  {
    format: 'Legacy Excel BIFF8',
    extensions: '.xls',
    gnumericStack: 'libgsf OLE2 + ms-excel-read',
    tallyReplacement: 'Optional libxls (read-only)',
    readWrite: 'Read Only (Opt-in)',
    binaryImpact: '+95 KB',
    notes: 'Compile-time flag (-DTALLY_FMT_XLS_BIFF=ON) so users who do not need 1997-2003 binaries pay zero overhead.',
  },
  {
    format: 'SYLK & DIF Interchange',
    extensions: '.slk, .dif',
    gnumericStack: 'Gnumeric sylk / dif plugins',
    tallyReplacement: 'Lightweight line-streaming parser',
    readWrite: 'Planned (Phase 2)',
    binaryImpact: '+12 KB',
    notes: 'Line-oriented ASCII records; trivial to add as isolated C++ files without linking external libraries.',
  },
];

export const FormatMatrixView: React.FC<FormatMatrixViewProps> = ({
  workbook,
  onJumpToSource,
}) => {
  return (
    <div className="tally-scroll h-full overflow-y-auto bg-[#F8F9FA]">
      <div className="mx-auto max-w-6xl px-8 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#DCE1E7] pb-6">
          <div className="max-w-2xl">
            <h1 className="text-2xl font-semibold tracking-tight text-[#181C20] [text-wrap:balance]">
              Gnumeric Format Parity Without the GTK Stack
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[#525B66]">
              Gnumeric relies on <span className="font-mono text-xs text-[#181C20]">libgsf</span>,{' '}
              <span className="font-mono text-xs text-[#181C20]">libxml2</span>, and{' '}
              <span className="font-mono text-xs text-[#181C20]">libgoffice</span> to open spreadsheet formats.
              Tally streams the same formats in 32 KB chunks using only{' '}
              <span className="font-mono text-xs text-[#181C20]">zlib</span>,{' '}
              <span className="font-mono text-xs text-[#181C20]">miniz</span>, and{' '}
              <span className="font-mono text-xs text-[#181C20]">libexpat</span> — handling 100k+ rows on a 512 MB Pi Zero with zero DOM spike.
            </p>
          </div>
          <button
            type="button"
            onClick={onJumpToSource}
            className="rounded border border-[#CFD6DE] bg-white px-4 py-2 text-xs font-medium text-[#181C20] whitespace-nowrap shrink-0 transition-colors hover:bg-[#F1F3F5]"
          >
            Inspect C++ I/O Backends
          </button>
        </div>

        {/* Format Compatibility Table */}
        <div className="mt-6 overflow-x-auto rounded-md border border-[#DCE1E7] bg-white">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#DCE1E7] bg-[#F4F6F8] text-[#495462]">
                <th className="px-4 py-3 font-semibold">Format</th>
                <th className="px-4 py-3 font-semibold">Extensions</th>
                <th className="px-4 py-3 font-semibold">Gnumeric Dependency</th>
                <th className="px-4 py-3 font-semibold">Tally FLTK Backend</th>
                <th className="px-4 py-3 font-semibold">Access</th>
                <th className="px-4 py-3 text-right font-semibold">Size Cost</th>
                <th className="px-4 py-3 text-right font-semibold">Test Export</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEFF3]">
              {FORMAT_SPECS.map((row) => (
                <tr key={row.format} className="align-top hover:bg-[#FAFBFC]">
                  <td className="px-4 py-3.5">
                    <div className="font-semibold text-[#181C20]">{row.format}</div>
                    <div className="mt-1 max-w-xs leading-relaxed text-[#5C6672]">{row.notes}</div>
                  </td>
                  <td className="px-4 py-3.5 font-mono text-[#181C20] whitespace-nowrap">
                    {row.extensions}
                  </td>
                  <td className="px-4 py-3.5 font-mono text-[#5C6672]">{row.gnumericStack}</td>
                  <td className="px-4 py-3.5 font-mono text-[#181C20]">{row.tallyReplacement}</td>
                  <td className="px-4 py-3.5 text-[#374151] whitespace-nowrap">{row.readWrite}</td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#181C20] whitespace-nowrap">
                    {row.binaryImpact}
                  </td>
                  <td className="px-4 py-3.5 text-right whitespace-nowrap">
                    {row.testExport ? (
                      <button
                        type="button"
                        onClick={() => exportWorkbookAsDownload(workbook, row.testExport!)}
                        className="inline-flex items-center gap-1.5 rounded border border-[#CFD6DE] bg-white px-2.5 py-1 text-xs font-medium text-[#181C20] transition-colors hover:border-[#1D4ED8] hover:text-[#1D4ED8]"
                      >
                        <Download className="h-3 w-3" />
                        .{row.testExport}
                      </button>
                    ) : (
                      <span className="text-[#8792A0]">C++ only</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Format Design Principles */}
        <div className="mt-8 grid grid-cols-1 gap-8 border-t border-[#DCE1E7] pt-7 md:grid-cols-3">
          <div>
            <h2 className="text-sm font-semibold text-[#181C20]">
              01. Streaming 32 KB SAX Core
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#525B66]">
              Because .gnumeric, .xlsx, and .ods are all compressed XML dialects, streaming 32 KB blocks through{' '}
              <span className="font-mono">zlib</span>, <span className="font-mono">miniz</span>, and{' '}
              <span className="font-mono">libexpat</span> avoids DOM trees completely and keeps load-time RAM flat on a Pi Zero.
            </p>
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#181C20]">
              02. Lossless Formula Round-Tripping
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#525B66]">
              Every cell preserves its raw expression string alongside the cached numeric/string result.
              Opening a <span className="font-mono">.gnumeric</span> file, editing cells, and saving to{' '}
              <span className="font-mono">.xlsx</span> or <span className="font-mono">.ods</span> translates formula syntax cleanly.
            </p>
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#181C20]">
              03. Opt-In Legacy Binaries
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#525B66]">
              Compile-time CMake options strip unused backends cleanly. Enable{' '}
              <span className="font-mono">TALLY_FMT_XLS_BIFF</span> only if you need pre-2007 Excel OLE2 binary workbooks.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
