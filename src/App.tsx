import { useState } from 'react';
import { createBudgetSampleWorkbook } from './engine/sampleWorkbook';
import { WorkbookData } from './engine/types';
import {
  DEFAULT_FLTK_CONFIG,
  FltkBuildConfig,
  downloadFltkProjectZip,
} from './fltk/fltkProjectGenerator';
import { SpreadsheetWorkspace } from './components/SpreadsheetWorkspace';
import { Win32PreviewView } from './components/Win32PreviewView';
import { FormatMatrixView } from './components/FormatMatrixView';
import { FltkSourceView, SourceTarget } from './components/FltkSourceView';
import { ArchitectureView } from './components/ArchitectureView';

type ActiveTab = 'spreadsheet' | 'win32-preview' | 'formats' | 'source' | 'architecture';

const NAV_ITEMS: Array<{ id: ActiveTab; label: string }> = [
  { id: 'spreadsheet', label: 'Spreadsheet' },
  { id: 'win32-preview', label: 'Win32 Preview' },
  { id: 'formats', label: 'Formats' },
  { id: 'source', label: 'Native Source' },
  { id: 'architecture', label: 'Architecture' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('win32-preview');
  const [sourceTarget, setSourceTarget] = useState<SourceTarget>('win32');
  const [workbook, setWorkbook] = useState<WorkbookData>(() => createBudgetSampleWorkbook());
  const [fltkConfig, setFltkConfig] = useState<FltkBuildConfig>(DEFAULT_FLTK_CONFIG);

  const jumpToSource = (target?: SourceTarget) => {
    if (target) setSourceTarget(target);
    setActiveTab('source');
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#F8F9FA] text-[#181C20]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-8 border-b border-[#D5DCE4] bg-white px-6">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => setActiveTab('spreadsheet')}
          className="text-base font-bold tracking-tight text-[#181C20] whitespace-nowrap shrink-0 cursor-pointer"
        >
          Tally
        </button>

        {/* Zone 2: 5 clean single-line text navigation links */}
        <nav className="flex items-center gap-6 overflow-x-auto" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative py-3.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isActive
                    ? 'text-[#181C20] after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-[#1D4ED8]'
                    : 'text-[#5C6672] hover:text-[#181C20]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => downloadFltkProjectZip(fltkConfig)}
            className="rounded-md bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1E40AF] cursor-pointer"
          >
            Download FLTK Project
          </button>
        </div>
      </header>

      {/* Main Workspace Viewport */}
      <main className="min-h-0 flex-1 overflow-hidden">
        {activeTab === 'spreadsheet' && (
          <SpreadsheetWorkspace workbook={workbook} onWorkbookChange={setWorkbook} />
        )}
        {activeTab === 'win32-preview' && (
          <Win32PreviewView
            workbook={workbook}
            onWorkbookChange={setWorkbook}
            authorName={fltkConfig.authorName}
            onInspectWin32Source={() => jumpToSource('win32')}
          />
        )}
        {activeTab === 'formats' && (
          <FormatMatrixView
            workbook={workbook}
            onJumpToSource={() => jumpToSource()}
          />
        )}
        {activeTab === 'source' && (
          <FltkSourceView
            config={fltkConfig}
            onConfigChange={setFltkConfig}
            target={sourceTarget}
            onTargetChange={setSourceTarget}
          />
        )}
        {activeTab === 'architecture' && (
          <ArchitectureView
            config={fltkConfig}
            onJumpToSource={jumpToSource}
          />
        )}
      </main>
    </div>
  );
}
