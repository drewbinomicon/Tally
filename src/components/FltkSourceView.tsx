import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, Folder } from 'lucide-react';
import {
  FltkBuildConfig,
  GeneratedSourceFile,
  downloadFltkProjectZip,
  generateFltkProjectFiles,
} from '../fltk/fltkProjectGenerator';

interface FltkSourceViewProps {
  config: FltkBuildConfig;
  onConfigChange: (next: FltkBuildConfig) => void;
}

const GROUPS: GeneratedSourceFile['group'][] = [
  'Build',
  'FLTK UI',
  'Core Engine',
  'Format Backends',
];

export const FltkSourceView: React.FC<FltkSourceViewProps> = ({
  config,
  onConfigChange,
}) => {
  const files = useMemo(() => generateFltkProjectFiles(config), [config]);
  const [selectedPath, setSelectedPath] = useState<string>('README.md');
  const [copied, setCopied] = useState(false);

  const activeFile = useMemo(
    () => files.find((f) => f.path === selectedPath) ?? files[0],
    [files, selectedPath]
  );

  const lines = useMemo(() => activeFile.content.split('\n'), [activeFile]);
  const totalLines = useMemo(
    () => files.reduce((sum, f) => sum + f.content.split('\n').length, 0),
    [files]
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
      {/* Left Sidebar: Build Configurator + Project Tree */}
      <aside className="tally-scroll flex w-72 shrink-0 flex-col overflow-y-auto border-r border-[#DCE1E7] bg-[#F8F9FA]">
        <div className="border-b border-[#E2E6EA] p-4">
          <h2 className="text-xs font-semibold text-[#181C20]">
            FLTK Build Configuration
          </h2>
          <p className="mt-1 text-xs text-[#5C6672]">
            Changes update GPL headers, README.md, CMakeLists.txt, and Makefile live.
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
          </div>
        </div>

        {/* File Tree */}
        <div className="p-3">
          <div className="mb-2 flex items-center justify-between px-1 text-xs text-[#5C6672]">
            <span className="font-medium text-[#181C20]">{config.appName}-fltk/</span>
            <span className="font-mono tabular-nums">
              {files.length} files · {totalLines} LOC
            </span>
          </div>

          <div className="space-y-3">
            {GROUPS.map((group) => {
              const groupFiles = files.filter((f) => f.group === group);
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
                          onClick={() => setSelectedPath(file.path)}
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
                {activeFile.path}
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
            <button
              type="button"
              onClick={() => downloadFltkProjectZip(config)}
              className="inline-flex items-center gap-1.5 rounded bg-[#1D4ED8] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1E40AF]"
            >
              <Download className="h-3.5 w-3.5" />
              Download .zip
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
