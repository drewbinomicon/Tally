import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, Folder } from 'lucide-react';
import {
  FltkBuildConfig,
  GeneratedSourceFile,
  downloadFltkProjectZip,
  generateFltkProjectFiles,
} from '../fltk/fltkProjectGenerator';
import {
  Win32SourceFile,
  downloadWin32PowerShellInstaller,
  downloadWin32ProjectZip,
  getWin32ProjectFiles,
} from '../win32/win32ProjectBundle';

export type SourceTarget = 'fltk' | 'win32';

interface FltkSourceViewProps {
  config: FltkBuildConfig;
  onConfigChange: (next: FltkBuildConfig) => void;
  target: SourceTarget;
  onTargetChange: (next: SourceTarget) => void;
}

const FLTK_GROUPS: GeneratedSourceFile['group'][] = [
  'Build',
  'FLTK UI',
  'Core Engine',
  'Format Backends',
];

const WIN32_GROUPS: Win32SourceFile['group'][] = [
  'Build & Installer',
  'Win32 UI',
  'Core C99 Engine',
  'Format Backends',
];

export const FltkSourceView: React.FC<FltkSourceViewProps> = ({
  config,
  onConfigChange,
  target,
  onTargetChange,
}) => {
  const fltkFiles = useMemo(() => generateFltkProjectFiles(config), [config]);
  const win32Files = useMemo(
    () => getWin32ProjectFiles(config.authorName),
    [config.authorName]
  );

  const [selectedFltkPath, setSelectedFltkPath] = useState<string>('README.md');
  const [selectedWin32Path, setSelectedWin32Path] = useState<string>('README.md');
  const [copied, setCopied] = useState(false);

  const isWin32 = target === 'win32';
  const activeFiles = isWin32 ? win32Files : fltkFiles;
  const activePath = isWin32 ? selectedWin32Path : selectedFltkPath;
  const setActivePath = isWin32 ? setSelectedWin32Path : setSelectedFltkPath;

  const activeFile = useMemo(
    () => activeFiles.find((f) => f.path === activePath) ?? activeFiles[0],
    [activeFiles, activePath]
  );

  const lines = useMemo(() => activeFile.content.split('\n'), [activeFile]);
  const totalLines = useMemo(
    () => activeFiles.reduce((sum, f) => sum + f.content.split('\n').length, 0),
    [activeFiles]
  );

  const handleCopyFile = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const toggle = (key: keyof FltkBuildConfig) => {
    onConfigChange({ ...config, [key]: !config[key] });
  };

  return (
    <div className="flex h-full overflow-hidden bg-white">
      {/* Left Sidebar: Target Selector + Configurator + Project Tree */}
      <aside className="tally-scroll flex w-76 shrink-0 flex-col overflow-y-auto border-r border-[#DCE1E7] bg-[#F8F9FA]">
        <div className="border-b border-[#E2E6EA] p-4">
          <div className="grid grid-cols-2 gap-1 rounded border border-[#D4DBE3] bg-[#EAEFF4] p-0.5">
            <button
              type="button"
              onClick={() => onTargetChange('fltk')}
              className={`rounded py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                !isWin32
                  ? 'bg-white text-[#181C20] shadow-xs'
                  : 'text-[#525B66] hover:text-[#181C20]'
              }`}
            >
              FLTK (Pi Zero)
            </button>
            <button
              type="button"
              onClick={() => onTargetChange('win32')}
              className={`rounded py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                isWin32
                  ? 'bg-white text-[#181C20] shadow-xs'
                  : 'text-[#525B66] hover:text-[#181C20]'
              }`}
            >
              Win32 (95–11)
            </button>
          </div>

          <h2 className="mt-3.5 text-xs font-semibold text-[#181C20]">
            {isWin32 ? 'Win32 C99 & NSIS Installer' : 'FLTK C++17 Build Configuration'}
          </h2>
          <p className="mt-1 text-xs text-[#5C6672]">
            {isWin32
              ? 'Stored in win32/ in the repository. Pure C99 GDI32/User32 targeting Windows 95 through Windows 11.'
              : 'Changes update GPL headers, README.md, CMakeLists.txt, and Makefile live.'}
          </p>

          <div className="mt-3.5 space-y-3">
            <div>
              <label
                htmlFor="gpl-author-name"
                className="block text-[11px] font-medium text-[#525B66]"
              >
                GPL Copyright Author
              </label>
              <input
                id="gpl-author-name"
                type="text"
                value={config.authorName}
                onChange={(e) =>
                  onConfigChange({ ...config, authorName: e.target.value })
                }
                placeholder="Andrew D. Harris"
                className="mt-1 w-full rounded border border-[#CFD6DE] bg-white px-2.5 py-1.5 text-xs text-[#181C20] focus:border-[#1D4ED8] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-[#667280]">
                With the help of Gemini under GPL-3.0-or-later
              </p>
            </div>

            {isWin32 ? (
              <div className="space-y-1.5 rounded border border-[#DCE1E7] bg-white p-2.5 text-[11px] text-[#495462]">
                <div className="flex items-center justify-between">
                  <span>PE Subsystem</span>
                  <span className="font-mono font-medium text-[#181C20]">4.00 (Win95–11)</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Idle Working Set</span>
                  <span className="font-mono font-medium text-[#181C20] tabular-nums">~1.5–2.8 MB</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Binary Size</span>
                  <span className="font-mono font-medium text-[#181C20] tabular-nums">~180–340 KB</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Installer</span>
                  <span className="font-mono font-medium text-[#181C20]">NSIS (.exe)</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Export Formats</span>
                  <span className="font-mono font-medium text-[#181C20]">All 6 formats</span>
                </div>
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-[11px] font-medium text-[#525B66]">
                    FLTK Target
                  </label>
                  <div className="mt-1 grid grid-cols-2 gap-1 rounded border border-[#DCE1E7] bg-[#EEF1F4] p-0.5">
                    {(['1.4', '1.3'] as const).map((ver) => (
                      <button
                        key={ver}
                        type="button"
                        onClick={() => onConfigChange({ ...config, fltkVersion: ver })}
                        className={`rounded py-1 text-xs font-medium transition-colors ${
                          config.fltkVersion === ver
                            ? 'bg-white text-[#181C20] shadow-xs'
                            : 'text-[#525B66] hover:text-[#181C20]'
                        }`}
                      >
                        FLTK {ver}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="fltk-scheme"
                    className="block text-[11px] font-medium text-[#525B66]"
                  >
                    FLTK Scheme
                  </label>
                  <select
                    id="fltk-scheme"
                    value={config.fltkScheme}
                    onChange={(e) =>
                      onConfigChange({
                        ...config,
                        fltkScheme: e.target.value as FltkBuildConfig['fltkScheme'],
                      })
                    }
                    className="mt-1 w-full rounded border border-[#CFD6DE] bg-white px-2.5 py-1.5 text-xs text-[#181C20] focus:border-[#1D4ED8] focus:outline-none"
                  >
                    <option value="gtk+">gtk+ (Clean flat desktop)</option>
                    <option value="gleam">gleam (Soft contrast)</option>
                    <option value="oxy">oxy (Modern light)</option>
                    <option value="base">base (Classic FLTK)</option>
                  </select>
                </div>

                <div className="space-y-1.5 pt-1">
                  <span className="block text-[11px] font-medium text-[#525B66]">
                    Format Backends
                  </span>
                  {(
                    [
                      ['enableGnumeric', '.gnumeric / .xml (zlib + expat SAX)'],
                      ['enableXlsx', '.xlsx OOXML (miniz + expat SAX)'],
                      ['enableOds', '.ods OpenDocument (miniz + expat)'],
                      ['enableCsv', '.csv / .tsv (32 KB stream RFC 4180)'],
                      ['enableXlsBiff', '.xls Legacy BIFF8 (libxls)'],
                      ['useVendoredDeps', 'Vendor single-file miniz'],
                    ] as Array<[keyof FltkBuildConfig, string]>
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center gap-2 text-xs text-[#2B333D]"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(config[key])}
                        onChange={() => toggle(key)}
                        className="h-3.5 w-3.5 rounded border-[#B8C2CC] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {/* File Tree */}
        <div className="p-3">
          <div className="mb-2 flex items-center justify-between px-1 text-xs text-[#5C6672]">
            <span className="font-mono font-medium text-[#181C20]">
              {isWin32 ? 'win32/' : `${config.appName}-fltk/`}
            </span>
            <span className="font-mono tabular-nums">
              {activeFiles.length} files · {totalLines} LOC
            </span>
          </div>

          <div className="space-y-3">
            {(isWin32 ? WIN32_GROUPS : FLTK_GROUPS).map((group) => {
              const groupFiles = activeFiles.filter((f) => f.group === group);
              if (groupFiles.length === 0) return null;
              return (
                <div key={group}>
                  <div className="flex items-center gap-1.5 px-1.5 py-1 text-[11px] font-semibold text-[#5C6672]">
                    <Folder className="h-3 w-3 text-[#7C8794]" />
                    {group}
                  </div>
                  <div className="mt-0.5 space-y-0.5">
                    {groupFiles.map((file) => {
                      const active = file.path === activeFile.path;
                      return (
                        <button
                          key={file.path}
                          type="button"
                          onClick={() => setActivePath(file.path)}
                          className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left font-mono text-xs transition-colors ${
                            active
                              ? 'bg-[#E8F0FE] font-medium text-[#1D4ED8]'
                              : 'text-[#333D47] hover:bg-[#ECEFF3]'
                          }`}
                        >
                          <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                          <span className="truncate">{file.path}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </aside>

      {/* Main Code Panel */}
      <div className="flex min-w-0 flex-1 flex-col bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE1E7] bg-white px-5 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="font-mono text-sm font-semibold text-[#181C20]">
                {isWin32 ? `win32/${activeFile.path}` : activeFile.path}
              </h3>
              <span className="text-xs text-[#667280] font-mono tabular-nums">
                · {lines.length} lines
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#5C6672]">{activeFile.summary}</p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyFile}
              className="inline-flex items-center gap-1.5 rounded border border-[#CFD6DE] bg-white px-3 py-1.5 text-xs font-medium text-[#181C20] whitespace-nowrap shrink-0 transition-colors hover:bg-[#F1F3F5]"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-[#16A34A]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied ? 'Copied' : 'Copy File'}
            </button>
            {isWin32 && (
              <button
                type="button"
                onClick={() => downloadWin32PowerShellInstaller(config.authorName)}
                title="Download self-extracting install-tally-win32.ps1 with build_vs.bat for Visual Studio Community"
                className="inline-flex items-center gap-1.5 rounded border border-[#CFD6DE] bg-white px-3 py-1.5 text-xs font-medium text-[#181C20] whitespace-nowrap shrink-0 transition-colors hover:bg-[#F1F3F5] cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-[#1D4ED8]" />
                Download .ps1
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                isWin32
                  ? downloadWin32ProjectZip(config.authorName)
                  : downloadFltkProjectZip(config)
              }
              className="inline-flex items-center gap-1.5 rounded bg-[#1D4ED8] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1E40AF] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              {isWin32 ? 'Download Win32 .zip' : 'Download FLTK .zip'}
            </button>
          </div>
        </div>

        <div className="tally-scroll flex-1 overflow-auto bg-[#FAFBFC] py-3">
          <table className="w-full border-collapse font-mono text-[12.5px] leading-5">
            <tbody>
              {lines.map((line, idx) => (
                <tr key={idx} className="hover:bg-[#EEF2F6]/70">
                  <td className="w-12 select-none pr-4 pl-4 text-right text-[11px] text-[#94A0AE] tabular-nums align-top">
                    {idx + 1}
                  </td>
                  <td className="pr-6 text-[#1E242B] whitespace-pre">{line}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
