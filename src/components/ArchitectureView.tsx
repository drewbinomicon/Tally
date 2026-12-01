import React from 'react';
import { Download } from 'lucide-react';
import { FltkBuildConfig, downloadFltkProjectZip } from '../fltk/fltkProjectGenerator';

interface ArchitectureViewProps {
  config: FltkBuildConfig;
  onJumpToSource: () => void;
}

const STACK_ROWS = [
  {
    layer: 'Windowing & Widgets',
    gnumeric: 'GTK3 + GDK + ATK + Pango + Cairo',
    tally: 'FLTK 1.4 (Fl_Double_Window, Fl_Table, Fl_Menu_Bar)',
    benefit: 'Sub-40 ms startup, zero GLib mainloop bloat',
  },
  {
    layer: 'Grid Rendering',
    gnumeric: 'GocCanvas (libgoffice scene graph)',
    tally: 'Virtual Fl_Table::draw_cell() with fl_push_clip',
    benefit: 'Only visible ~40×12 cells draw per frame',
  },
  {
    layer: 'Cell Memory Model',
    gnumeric: 'Chunked SheetTile + GObject styles',
    tally: 'Sparse std::unordered_map<uint64_t, Cell>',
    benefit: 'Scales to 1,048,576 rows; 0 bytes for empty cells',
  },
  {
    layer: 'Formula Evaluation',
    gnumeric: 'Yacc/Bison GnmExpr + dependency buckets',
    tally: 'Recursive-descent C++17 evaluator + cycle guard',
    benefit: 'Readable single-file engine, easy to extend',
  },
  {
    layer: 'Archive & XML I/O',
    gnumeric: 'libgsf + libxml2 + dynamically loaded .so plugins',
    tally: '32 KB streaming zlib / miniz iterators -> libexpat SAX',
    benefit: 'Zero XML DOM RAM spike; loads 100k+ rows on Pi Zero',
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
              Built in the Spirit of Folio: Lightweight FLTK for Pi Zero &amp; Desktop
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[#525B66]">
              Designed as an extremely lightweight replacement for Gnumeric and LibreOffice Calc on 512 MB devices like the{' '}
              <span className="font-medium text-[#181C20]">Raspberry Pi Zero</span> and{' '}
              <span className="font-medium text-[#181C20]">Pi Zero 2 W</span>. Released under{' '}
              <span className="font-mono text-xs text-[#181C20]">GPL-3.0-or-later</span> by{' '}
              {config.authorName.trim() || 'Andrew D. Harris'} with the help of Gemini.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onJumpToSource}
              className="rounded border border-[#CFD6DE] bg-white px-4 py-2 text-xs font-medium text-[#181C20] whitespace-nowrap shrink-0 transition-colors hover:bg-[#F1F3F5]"
            >
              Read README &amp; Source
            </button>
            <button
              type="button"
              onClick={() => downloadFltkProjectZip(config)}
              className="inline-flex items-center gap-1.5 rounded bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1E40AF]"
            >
              <Download className="h-3.5 w-3.5" />
              Download FLTK Project
            </button>
          </div>
        </div>

        {/* Stack Comparison Table */}
        <div className="mt-6 overflow-x-auto rounded-md border border-[#DCE1E7] bg-white">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#DCE1E7] bg-[#F4F6F8] text-[#495462]">
                <th className="px-4 py-3 font-semibold">Subsystem</th>
                <th className="px-4 py-3 font-semibold">Gnumeric / LibreOffice Calc</th>
                <th className="px-4 py-3 font-semibold">Tally (FLTK C++17)</th>
                <th className="px-4 py-3 font-semibold">Pi Zero Benefit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEFF3]">
              {STACK_ROWS.map((row) => (
                <tr key={row.layer} className="hover:bg-[#FAFBFC]">
                  <td className="px-4 py-3 font-semibold text-[#181C20] whitespace-nowrap">
                    {row.layer}
                  </td>
                  <td className="px-4 py-3 text-[#5C6672]">{row.gnumeric}</td>
                  <td className="px-4 py-3 font-mono text-[#181C20]">{row.tally}</td>
                  <td className="px-4 py-3 text-[#374151]">{row.benefit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Widget Tree & Build Steps */}
        <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-md border border-[#DCE1E7] bg-white p-5">
            <h2 className="text-sm font-semibold text-[#181C20]">
              01. FLTK Widget Hierarchy
            </h2>
            <p className="mt-1 text-xs text-[#5C6672]">
              Flat widget tree with a single resizable virtual table so 512 MB ARM boards stay responsive.
            </p>
            <pre className="mt-4 overflow-x-auto rounded border border-[#E6EAEF] bg-[#FAFBFC] p-3.5 font-mono text-xs leading-5 text-[#1E242B]">
{`Fl_Double_Window (AppWindow)
 ├── Fl_Menu_Bar         [0, 0, W, 26]      File / Edit / Format
 ├── Fl_Box              [0, 26, 72, 28]    Active Cell Ref (A1)
 ├── Fl_Input            [72, 26, W-72, 28] Formula Bar (fx)
 ├── GridTable:Fl_Table  [0, 54, W, H-78]   Resizable Virtual Grid
 │    └── Fl_Input       (repositioned on F2 / double-click / type)
 └── Fl_Box              [0, H-24, W, 24]   Sheet & File Status`}
            </pre>
          </div>

          <div className="rounded-md border border-[#DCE1E7] bg-white p-5">
            <h2 className="text-sm font-semibold text-[#181C20]">
              02. Debian Trixie / Pi Zero / Ubuntu Build
            </h2>
            <p className="mt-1 text-xs text-[#5C6672]">
              Use <span className="font-mono">-j1</span> on Pi Zero or <span className="font-mono">-j2</span> on Pi Zero 2 W to keep compilation comfortably within 512 MB RAM.
            </p>
            <pre className="mt-4 overflow-x-auto rounded border border-[#E6EAEF] bg-[#FAFBFC] p-3.5 font-mono text-xs leading-5 text-[#1E242B]">
{`# Debian 13 (Trixie), Raspberry Pi OS, or Ubuntu
sudo apt update && sudo apt install -y \\
  build-essential cmake pkg-config libfltk1.${config.fltkVersion === '1.4' ? '4' : '3'}-dev zlib1g-dev libexpat1-dev

# Extract and build stripped release binary (~1.8 MB)
unzip ${config.appName}-fltk.zip && cd ${config.appName}-fltk
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j1   # use -j2 on Pi Zero 2 W

# Open Gnumeric, LibreOffice Calc, Excel, or CSV files
./build/${config.appName} budget.gnumeric`}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
