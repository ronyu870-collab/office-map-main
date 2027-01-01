'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, ChevronDown, Filter, Search, X } from 'lucide-react';
import {
  LEASE_TABLE_FIELDS, isLeaseFilterActive,
  type LeaseColumnKey, type LeaseColumnFilter, type LeaseFilterOption, type LeaseTableSort,
} from '../leaseTableQuery';

import { formatLeaseStartMonth } from '../leaseEntryModel';
import styles from './LeaseColumnMenu.module.css';

interface LeaseColumnMenuProps {
  columnKey: LeaseColumnKey;
  filter?: LeaseColumnFilter;
  sort: LeaseTableSort;
  options: LeaseFilterOption[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFilter: (filter: LeaseColumnFilter) => void;
  onSort: (sort: LeaseTableSort) => void;
  variant?: 'header' | 'toolbar';
}

export function LeaseColumnMenu({ columnKey, filter, sort, options, open, onOpenChange, onFilter, onSort, variant = 'header' }: LeaseColumnMenuProps) {
  const { label, type } = LEASE_TABLE_FIELDS[columnKey];
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [draft, setDraft] = React.useState<LeaseColumnFilter>({});
  const [optionSearch, setOptionSearch] = React.useState('');
  const [position, setPosition] = React.useState({ top: 0, left: 0, maxHeight: 640, width: 268, transform: 'none' });
  const dialogId = React.useId();
  const active = isLeaseFilterActive(filter);
  const sorted = sort?.key === columnKey;
  const close = () => {
    onOpenChange(false);
    triggerRef.current?.focus({ preventScroll: true });
  };
  const dismissOutside = React.useEffectEvent(() => onOpenChange(false));

  React.useLayoutEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    const update = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const edge = (viewport?.offsetLeft ?? 0) + 8;
      const top = (viewport?.offsetTop ?? 0) + 8;
      const space = (viewport?.height ?? window.innerHeight) - 16;
      const right = edge + (viewport?.width ?? window.innerWidth) - 16;
      const width = Math.min(columnKey === 'leaseStart' ? 308 : 268, right - edge);
      const below = top + space - rect.bottom - 4;
      const above = rect.top - top - 4;
      // Leave room for a usable list even when the trigger is mid-screen.
      const overlay = Math.max(below, above) < 500;
      const maxHeight = Math.min(640, space, overlay ? space : Math.max(above, below));
      const opensAbove = !overlay && above > below;
      const anchor = opensAbove ? Math.min(rect.top - 4, top + space) : Math.max(top, rect.bottom + 4);
      setPosition({
        left: Math.max(edge, Math.min(rect.left, right - width)),
        top: overlay ? top + (space - maxHeight) / 2 : anchor,
        transform: opensAbove ? 'translateY(-100%)' : 'none',
        width, maxHeight,
      });
    };
    update();
    menuRef.current?.querySelector<HTMLElement>('input, select')?.focus({ preventScroll: true });
    const outsideClick = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node) && !triggerRef.current?.contains(event.target as Node)) dismissOutside();
    };
    const scroll = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) update();
    };
    document.addEventListener('pointerdown', outsideClick);
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', scroll, true);
    return () => {
      document.removeEventListener('pointerdown', outsideClick);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [open, columnKey]);

  const numericRangeError = type === 'number' && [draft.min, draft.max].some((value) => value && (!Number.isFinite(Number(value)) || Number(value) < 0));
  const invertedRange = draft.min && draft.max && (type === 'number' ? Number(draft.min) > Number(draft.max) : draft.min > draft.max);
  const periodUnit = columnKey === 'leaseStart' ? '月份' : '季度';
  const rangeError = numericRangeError ? '请输入有效的非负数' : !invertedRange ? ''
    : type === 'period' ? '起始' + periodUnit + '不能晚于结束' + periodUnit : '最小值不能大于最大值';
  const apply = () => {
    if (rangeError) return;
    onFilter(draft);
    close();
  };
  const chooseSort = (direction: 'asc' | 'desc') => {
    onSort(sorted && sort.direction === direction ? null : { key: columnKey, direction });
  };
  const toggleValue = (value: string) => {
    setDraft((previous) => {
      const selected = previous.values ?? options.map((option) => option.value);
      return { ...previous, values: selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value] };
    });
  };
  const filteredOptions = options.filter((option) => option.label.toLocaleLowerCase('zh-CN').includes(optionSearch.trim().toLocaleLowerCase('zh-CN')));
  const selectedValues = draft.values && new Set(draft.values);
  const selectedCount = selectedValues ? options.filter(option => selectedValues.has(option.value)).length : options.length;
  const conditionCount = [draft.search?.trim(), draft.min || draft.max, draft.values !== undefined].filter(Boolean).length;
  const inputClass = styles.input;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={`${label}${variant === 'header' ? '筛选和排序' : '快捷筛选'}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        title={label}
        onClick={() => {
          if (!open) { setDraft({ ...filter }); setOptionSearch(''); }
          onOpenChange(!open);
        }}
        className={`flex min-w-0 items-center gap-1 rounded max-sm:min-h-11 pointer-coarse:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003e7e]/40 ${variant === 'toolbar' ? 'border px-2 py-1 text-xs' : 'w-full py-0.5 text-left text-xs font-semibold lg:gap-0.5'} ${active || sorted ? 'border-[#003e7e] bg-blue-50 text-[#003e7e]' : 'border-zinc-200 text-zinc-500 hover:bg-zinc-100'}`}
      >
        <span className={variant === 'header' ? 'truncate lg:text-balance lg:whitespace-normal lg:[overflow-wrap:anywhere]' : 'truncate'}>{label}</span>
        {(active || sorted) && (
          <span className="flex shrink-0 flex-col items-center">
            {active && <Filter strokeWidth={1.75} size={12} />}
            {sorted && (sort.direction === 'asc'
              ? <ArrowUp strokeWidth={1.75} size={13} />
              : <ArrowDown strokeWidth={1.75} size={13} />)}
          </span>
        )}
        {!sorted && !active && <ChevronDown strokeWidth={1.75} size={12} className="shrink-0" />}
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          id={dialogId}
          role="dialog"
          aria-label={`${label}筛选菜单`}
          style={{ position: 'fixed', ...position, zIndex: 9999 }}
          className={styles.menu}
          data-short={position.maxHeight < 510 || undefined}
          data-tiny={position.maxHeight < 190 || undefined}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') { event.stopPropagation(); close(); }
            if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT' && (event.target as HTMLInputElement).type !== 'checkbox') { event.preventDefault(); apply(); }
            if (event.key === 'Tab') {
              const controls = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('button, input, select')).filter(control => !control.disabled);
              const first = controls[0];
              const last = controls.at(-1);
              if (event.shiftKey && event.target === first) { event.preventDefault(); last?.focus(); }
              else if (!event.shiftKey && event.target === last) { event.preventDefault(); first?.focus(); }
            }
          }}
        >
          <header className={styles.header}>
            <h3>{label}</h3>
            <button type="button" onClick={close} aria-label="关闭筛选菜单"><X strokeWidth={1.75} size={14} /></button>
          </header>
          <div className={styles.body}>
            <div className={styles.sort} role="group" aria-label="排序">
              <button type="button" onClick={() => chooseSort('asc')} aria-pressed={sorted && sort.direction === 'asc'}><ArrowUp strokeWidth={1.75} size={13} />{type === 'period' ? '从远到近' : type === 'number' || columnKey === 'year' ? '从小到大' : '升序'}</button>
              <button type="button" onClick={() => chooseSort('desc')} aria-pressed={sorted && sort.direction === 'desc'}><ArrowDown strokeWidth={1.75} size={13} />{type === 'period' ? '从近到远' : type === 'number' || columnKey === 'year' ? '从大到小' : '降序'}</button>
            </div>
            {sorted && <button type="button" onClick={() => onSort(null)} className={styles.reset}>恢复默认顺序</button>}
            {type === 'number' ? (
              <div>
                <p className="mb-1 text-slate-600">{columnKey === 'area' ? '面积范围（㎡）' : '租金范围（元/㎡/月）'}</p>
                <div className={styles.range}>
                  <label>最小值<input type="number" min="0" step="any" aria-label={`${label}最小值`} value={draft.min ?? ''} onChange={(event) => setDraft({ ...draft, values: undefined, min: event.target.value })} className={inputClass} /></label>
                  <label>最大值<input type="number" min="0" step="any" aria-label={`${label}最大值`} value={draft.max ?? ''} onChange={(event) => setDraft({ ...draft, values: undefined, max: event.target.value })} className={inputClass} /></label>
                </div>
                <label className={styles.emptyOnly}><input type="checkbox" checked={draft.values?.includes('') ?? false} onChange={(event) => setDraft({ values: event.target.checked ? [''] : undefined })} />仅未填写</label>
              </div>
            ) : (
              <>
                {type === 'text' ? <label className={styles.keyword}>包含关键词<input aria-label={`${label}包含关键词`} value={draft.search ?? ''} onChange={(event) => setDraft({ ...draft, search: event.target.value })} className={inputClass} /></label> : null}
                {type === 'period' && <div className={styles.range}>
                  {(['min', 'max'] as const).map((bound) => {
                    const name = (bound === 'min' ? '起始' : '结束') + periodUnit;
                    const selected = draft[bound];
                    return <label key={bound}>{name}
                      <select aria-label={name} value={draft[bound] ?? ''}
                        onChange={(event) => setDraft({ ...draft, [bound]: event.target.value })} className={inputClass}>
                        <option value="">不限</option>
                        {selected && !options.some(option => option.value === selected) && (
                          <option value={selected}>{columnKey === 'leaseStart' ? formatLeaseStartMonth(selected) : selected}</option>
                        )}
                        {options.filter(option => option.value && option.value !== '未知').map(option =>
                          <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    </label>;
                  })}
                </div>}
                <div className={styles.search}>
                  <Search strokeWidth={1.75} size={14} aria-hidden="true" />
                  <input type="search" aria-label={`搜索${label}选项`} placeholder="搜索选项" value={optionSearch} onChange={(event) => setOptionSearch(event.target.value)} className={inputClass} />
                </div>
                <div className={styles.tools}>
                  <span aria-live="polite">已选 {selectedCount} / {options.length}</span>
                  <button type="button" onClick={() => setDraft({ ...draft, values: undefined })}>全选</button>
                  <button type="button" onClick={() => setDraft({ ...draft, values: [] })}>取消全选</button>
                </div>
                <div className={styles.list} role="group" aria-label={`${label}选项`}>
                  {filteredOptions.map((option) => <label key={option.value}>
                    <input type="checkbox" checked={!selectedValues || selectedValues.has(option.value)} onChange={() => toggleValue(option.value)} />
                    <span>{option.label}</span>
                  </label>)}
                  {filteredOptions.length === 0 && <p role="status">无匹配选项</p>}
                </div>
              </>
            )}
            {rangeError && <p role="alert" className="mt-2 text-red-700">{rangeError}</p>}
          </div>
          <footer className={styles.footer}>
            <button type="button" onClick={() => { onFilter({}); if (sorted) onSort(null); close(); }}>清除本列条件</button>
            <button type="button" aria-label="应用筛选" onClick={apply} disabled={Boolean(rangeError)}>
              应用筛选{conditionCount > 0 && <span> · {conditionCount}</span>}
            </button>
          </footer>
        </div>, document.body,
      )}
    </>
  );
}
