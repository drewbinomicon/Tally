import React from 'react';
import { Download } from 'lucide-react';
import { FltkBuildConfig, downloadFltkProjectZip } from '../fltk/fltkProjectGenerator';
import { downloadWin32ProjectZip } from '../win32/win32ProjectBundle';
import { SourceTarget } from './FltkSourceView';

interface ArchitectureViewProps {
  config: FltkBuildConfig;
  onJumpToSource: (target?: SourceTarget) => void;
}

const STACK_ROWS = [
  {
    layer: 'Windowing & Widgets',
    gnumeric: 'GTK3 + GDK + ATK + Pango + Cairo',
    fltk: 'FLTK 1.4 (Fl_Double_Window, Fl_Table)',
    win32: 'Pure Win32 GDI32 / User32 (PE 4.00, Win95–11)',
  },
  {
    layer: 'Grid Rendering',
    gnumeric: 'GocCanvas (libgoffice scene graph)',
    fltk: 'Virtual Fl_Table::draw_cell()',
    win32: 'Custom WM_PAINT virtual viewport + DrawEdge',
  },
  {
    layer: 'Cell Memory Model',
    gnumeric: 'Chunked SheetTile + GObject styles',
    fltk: 'Sparse std::unordered_map<uint64_t, Cell>',
    win32: 'Open-addressed C99 hash table (~40 B/cell)',
  },
  {
    layer: 'Formula Evaluation',
    gnumeric: 'Yacc/Bison GnmExpr + dep buckets',
    fltk: 'Recursive-descent C++17 evaluator',
    win32: 'Recursive-descent C99 evaluator (zero STL)',
  },
  {
    layer: 'Archive & XML I/O',
    gnumeric: 'libgsf + libxml2 DOM + .so plugins',
    fltk: '32 KB streaming zlib / miniz -> expat SAX',
    win32: '32 KB streaming zlib / miniz -> expat SAX',
  },
  {
    layer: 'Typical Idle RAM',
    gnumeric: '~45–65 MB (Calc: ~140–220 MB)',
    fltk: '~6–8 MB RSS (Pi Zero / Linux)',
    win32: '~1.5–2.8 MB Working Set (Win95–11)',
  },
];

export const ArchitectureView: React.FC<ArchitectureViewProps> = ({
  config,
  onJumpToSource,
}) => {
  return (
    <div className="tally-scroll h-full overflow-y-auto bg-[#F8F9FA]">
      <div className="mx-auto max-w-6xl px-8 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#DCE1E7] pb-6">
          <div className="max-w-2xl">
            <h1 className="text-2xl font-semibold tracking-tight text-[#181C20] [text-wrap:balance]">
              Built in the Spirit of Folio &amp; Crummium-98: FLTK for Pi Zero and Pure Win32 for Windows 95–11
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[#525B66]">
              Designed as an extremely lightweight replacement for Gnumeric and LibreOffice Calc on 512 MB Linux boards (
              <span className="font-medium text-[#181C20]">Raspberry Pi Zero / Zero 2 W</span>) and classic-to-modern Windows machines (
              <span className="font-medium text-[#181C20]">Windows 95 through Windows 11</span>). Released under{' '}
              <span className="font-mono text-xs text-[#181C20]">GPL-3.0-or-later</span> by{' '}
              {config.authorName.trim() || 'Andrew D. Harris'} with the help of Gemini.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onJumpToSource('win32')}
              className="rounded border border-[#CFD6DE] bg-white px-3.5 py-2 text-xs font-medium text-[#181C20] whitespace-nowrap shrink-0 transition-colors hover:bg-[#F1F3F5]"
            >
              Inspect win32/ Source
            </button>
            <button
              type="button"
              onClick={() => downloadWin32ProjectZip(config.authorName)}
              className="inline-flex items-center gap-1.5 rounded border border-[#1D4ED8] bg-white px-3.5 py-2 text-xs font-medium text-[#1D4ED8] whitespace-nowrap shrink-0 transition-colors hover:bg-[#EFF6FF]"
            >
              <Download className="h-3.5 w-3.5" />
              Download Win32 .zip
            </button>
            <button
              type="button"
              onClick={() => downloadFltkProjectZip(config)}
              className="inline-flex items-center gap-1.5 rounded bg-[#1D4ED8] px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1E40AF]"
            >
              <Download className="h-3.5 w-3.5" />
              Download FLTK .zip
            </button>
          </div>
        </div>

        {/* Stack Comparison Table */}
        <div className="mt-6 overflow-x-auto rounded-md border border-[#DCE1E7] bg-white">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#DCE1E7] bg-[#F4F6F8] text-[#495462]">
                <th className="px-4 py-3 font-semibold">Subsystem</th>
                <th className="px-4 py-3 font-semibold">Gnumeric / Calc</th>
                <th className="px-4 py-3 font-semibold">Tally FLTK (Pi Zero / Linux)</th>
                <th className="px-4 py-3 font-semibold">Tally Win32 (Win 95–11)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEFF3]">
              {STACK_ROWS.map((row) => (
                <tr key={row.layer} className="hover:bg-[#FAFBFC]">
                  <td className="px-4 py-3 font-semibold text-[#181C20] whitespace-nowrap">
                    {row.layer}
                  </td>
                  <td className="px-4 py-3 text-[#5C6672]">{row.gnumeric}</td>
                  <td className="px-4 py-3 font-mono text-[#181C20]">{row.fltk}</td>
                  <td className="px-4 py-3 font-mono text-[#1D4ED8]">{row.win32}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Build Steps: Pi Zero FLTK & Win32 95-11 + NSIS Installer */}
        <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-md border border-[#DCE1E7] bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#181C20]">
                01. Debian Trixie / Pi Zero / Ubuntu (FLTK)
              </h2>
              <button
                type="button"
                onClick={() => onJumpToSource('fltk')}
                className="text-xs font-medium text-[#1D4ED8] hover:underline"
              >
                Open FLTK files
              </button>
            </div>
            <p className="mt-1 text-xs text-[#5C6672]">
              Use <span className="font-mono">-j1</span> on Pi Zero or <span className="font-mono">-j2</span> on Pi Zero 2 W to stay inside 512 MB RAM.
            </p>
            <pre className="mt-4 overflow-x-auto rounded border border-[#E6EAEF] bg-[#FAFBFC] p-3.5 font-mono text-xs leading-5 text-[#1E242B]">
{`# Debian 13 (Trixie), Raspberry Pi OS, or Ubuntu
sudo apt update && sudo apt install -y \\
  build-essential cmake pkg-config libfltk1.${config.fltkVersion === '1.4' ? '4' : '3'}-dev zlib1g-dev libexpat1-dev

# Extract and build stripped release binary (~1.8 MB)
unzip ${config.appName}-fltk.zip && cd ${config.appName}-fltk
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j1   # use -j2 on Pi Zero 2 W
./build/${config.appName} budget.gnumeric`}
            </pre>
          </div>

          <div className="rounded-md border border-[#DCE1E7] bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#181C20]">
                02. Windows 95–11 Build &amp; NSIS Installer (<span className="font-mono">win32/</span>)
              </h2>
              <button
                type="button"
                onClick={() => onJumpToSource('win32')}
                className="text-xs font-medium text-[#1D4ED8] hover:underline"
              >
                Open win32/ files
              </button>
            </div>
            <p className="mt-1 text-xs text-[#5C6672]">
              Pure C99 targeting <span className="font-mono">subsystem,windows:4.00</span> with a dedicated <span className="font-medium text-[#181C20]">Export Format</span> toolbar button for all 6 formats.
            </p>
            <pre className="mt-4 overflow-x-auto rounded border border-[#E6EAEF] bg-[#FAFBFC] p-3.5 font-mono text-xs leading-5 text-[#1E242B]">
{`# Cross-compile from Debian Trixie / Ubuntu (or build via MSYS2 MinGW32)
sudo apt install -y gcc-mingw-w64-i686 binutils-mingw-w64-i686 nsis

cd win32
make                     # builds build/tally.exe (~180-340 KB)
make installer           # builds build/tally-win32-setup.exe (Win95-11)

# Optional ultra-minimal CSV/TSV-only build (~65 KB, zero external libs):
make MINIMAL_CSV_ONLY=1`}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
