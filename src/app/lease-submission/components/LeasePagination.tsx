import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationProps {
  page: number;
  total: number;
  count: number;
  size: number;
  fullscreen: boolean;
  avoidFloatingAction?: boolean;
  onPage: (page: number) => void;
  onSize: (size: number) => void;
}

function pageWindow(page: number, total: number) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const start = page <= 4 ? 2 : page >= total - 3 ? total - 4 : page - 1;
  const end = page <= 4 ? 5 : page >= total - 3 ? total - 1 : page + 1;
  const items: (number | 'back' | 'forward')[] = [1];
  if (start > 2) items.push('back');
  for (let n = start; n <= end; n++) items.push(n);
  if (end < total - 1) items.push('forward');
  return [...items, total];
}

const button = 'grid h-7 min-w-7 place-items-center rounded-md px-1 enabled:hover:bg-blue-50 disabled:opacity-35 aria-[current=page]:bg-[#003e7e] aria-[current=page]:text-white aria-[current=page]:enabled:hover:bg-[#003e7e] max-sm:min-h-11 max-sm:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11';
const control = 'h-7 rounded-md border border-zinc-200 bg-white px-1 max-sm:h-11 pointer-coarse:h-11 max-sm:text-base pointer-coarse:text-base';

export function LeasePagination({ page, total, count, size, fullscreen, avoidFloatingAction = false, onPage, onSize }: PaginationProps) {
  function jump(input: HTMLInputElement) {
    const value = input.value.trim();
    const target = /^[0-9]+$/.test(value) ? Math.max(1, Math.min(total, Number(value))) : page;
    input.value = String(target);
    if (target !== page) onPage(target);
  }

  return (
    <div className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-slate-50 px-3 py-2 text-xs tabular-nums text-slate-600 ${fullscreen ? '' : 'rounded-b-lg'} ${avoidFloatingAction && !fullscreen ? 'pb-16 sm:pb-2 sm:pr-[126px]' : ''}`}>
      <p aria-live="polite" className="max-sm:w-full">显示 {(page - 1) * size + 1}–{Math.min(page * size, count)} 条，共 {count} 条</p>
      <select aria-label="每页条数" className={control} value={size} onChange={event => onSize(Number(event.target.value))}>
        {[20, 50, 100].map(n => <option key={n} value={n}>每页 {n} 条</option>)}
      </select>
      <div role="group" aria-label="成交记录分页" className="flex flex-wrap items-center gap-0.5 max-sm:order-last max-sm:w-full max-sm:justify-center">
        <button type="button" aria-label="上一页" disabled={page === 1} className={button} onClick={() => onPage(page - 1)}>
          <ChevronLeft size={15} strokeWidth={1.75} />
        </button>
        {pageWindow(page, total).map(item => typeof item === 'number' ? (
          <button key={item} type="button" aria-current={page === item ? 'page' : undefined}
            className={`${button} ${item === page ? '' : 'max-sm:hidden'}`} onClick={() => onPage(item)}>
            {item}
          </button>
        ) : (
          <button key={item} type="button" className={`group ${button}`}
            aria-label={item === 'back' ? '向前跳5页' : '向后跳5页'}
            onClick={() => onPage(Math.max(1, Math.min(total, page + (item === 'back' ? -5 : 5))))}>
            <span className="group-hover:hidden group-focus-visible:hidden">…</span>
            <span className="hidden group-hover:inline group-focus-visible:inline">{item === 'back' ? '«' : '»'}</span>
          </button>
        ))}
        <button type="button" aria-label="下一页" disabled={page === total} className={button} onClick={() => onPage(page + 1)}>
          <ChevronRight size={15} strokeWidth={1.75} />
        </button>
      </div>
      <label className="flex items-center gap-1">跳至
        <input key={page + "-" + size} className={`${control} w-12 text-center`} aria-label="跳至页码" inputMode="numeric"
          defaultValue={page} onFocus={event => event.target.select()} onBlur={event => jump(event.currentTarget)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              jump(event.currentTarget);
            }
          }} />
        页
      </label>
    </div>
  );
}
