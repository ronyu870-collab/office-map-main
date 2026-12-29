'use client';

import * as React from 'react';
import { ChevronDown, FileSpreadsheet, RotateCcw } from 'lucide-react';
import type { Period } from './model';
import type { QuarterlyExportScope } from './workbook';
import { QuarterlyImportControl } from './QuarterlyImportDialog';

interface Props {
  onExport: (scope: QuarterlyExportScope) => void | Promise<void>;
  exporting?: boolean;
  exportDisabled?: boolean;
  /** Open reporting period for Excel round-trip import; omit or pass exportOnly to hide upload */
  openPeriod?: Period | null;
  importDisabled?: boolean;
  actorId?: string;
  onImported?: (savedCount: number) => void;
  exportOnly?: boolean;
  menuAlign?: 'left' | 'right';
}

export function QuarterlyExcelActions({
  onExport,
  exporting = false,
  exportDisabled = false,
  openPeriod = null,
  importDisabled = false,
  actorId,
  onImported,
  exportOnly = false,
  menuAlign = 'right',
}: Props) {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const choose = (scope: QuarterlyExportScope) => {
    setMenuOpen(false);
    void onExport(scope);
  };

  const isExportDisabled = exportDisabled || exporting;

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label="Excel 总表导出与回传"
      className="relative inline-flex items-center rounded-[10px] border border-[#cfdbe8] bg-[#f3f6fa] p-[3px]"
    >
      <button
        type="button"
        disabled={isExportDisabled}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen(prev => !prev)}
        className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-white px-3 text-[13px] font-semibold text-[#0f2947] shadow-[0_1px_2px_rgba(15,23,42,0.08)] ring-1 ring-slate-900/5 transition hover:bg-[#fafcff] hover:text-[#003e7e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003e7e]/35 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {exporting ? (
          <RotateCcw size={14} className="animate-spin text-[#003e7e]" aria-hidden="true" />
        ) : (
          <FileSpreadsheet size={15} className="text-[#1d6f42]" aria-hidden="true" />
        )}
        <span>{exporting ? '正在导出…' : '导出总表'}</span>
        {!exporting ? (
          <ChevronDown
            size={14}
            aria-hidden="true"
            className={`text-slate-400 transition-transform duration-150 ${menuOpen ? 'rotate-180 text-[#003e7e]' : ''}`}
          />
        ) : null}
      </button>

      {menuOpen && !isExportDisabled ? (
        <div
          role="menu"
          aria-label="选择导出范围"
          className={`absolute top-full z-50 mt-1.5 w-[284px] rounded-xl border border-[#d5e0ec] bg-white p-1.5 shadow-[0_14px_34px_-10px_rgba(15,23,42,0.18)] ${
            menuAlign === 'left' ? 'left-0' : 'right-0'
          }`}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => choose('all')}
            className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2.5 text-left transition hover:bg-[#f2f6fb] focus-visible:bg-[#f2f6fb] focus-visible:outline-none"
          >
            <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#e9f5ee] text-[#1d6f42]">
              <FileSpreadsheet size={15} aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-[13.5px] font-semibold leading-5 text-[#0f2947]">
                导出全部楼宇总表
              </span>
              <span className="mt-0.5 block text-xs leading-4 text-[#52657a]">
                甲级、乙级、产业园及未来供应（4 张表）
              </span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => choose('grade_a')}
            className="mt-0.5 flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2.5 text-left transition hover:bg-[#f2f6fb] focus-visible:bg-[#f2f6fb] focus-visible:outline-none"
          >
            <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#e8f1fb] text-[#003e7e]">
              <FileSpreadsheet size={15} aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-[13.5px] font-semibold leading-5 text-[#0f2947]">
                仅导出甲级（含超甲）
              </span>
              <span className="mt-0.5 block text-xs leading-4 text-[#52657a]">
                仅含甲级明细、甲级汇总与提交记录
              </span>
            </span>
          </button>
        </div>
      ) : null}

      {!exportOnly ? (
        <>
          <span aria-hidden="true" className="mx-1 h-4 w-px bg-[#cfdbe8]" />
          <QuarterlyImportControl key={JSON.stringify([actorId, openPeriod])}
            openPeriod={openPeriod}
            disabled={importDisabled}
            actorId={actorId}
            onCommitted={onImported}
            triggerVariant="capsule"
          />
        </>
      ) : null}
    </div>
  );
}
