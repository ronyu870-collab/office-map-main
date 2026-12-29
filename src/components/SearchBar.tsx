'use client';

import * as React from 'react';

import { Search, X } from 'lucide-react';
import { Button } from '@/src/components/ui/Button';
import { Input } from '@/src/components/ui/Input';

export interface SearchBarProps {
  /** 输入框占位符 */
  placeholder?: string;
  /** Optional accessible name; existing callers keep their current behavior. */
  inputLabel?: string;
  /** Explicit, touch-accessible clear control for the map workspace. */
  clearLabel?: string;
  /** Invalidate a retained input's pending search when its workspace changes. */
  searchContextKey?: string | number;
  /**
   * 搜索回调：把用户输入的“当前值”抛给父组件
   * - 组件内部不做任何请求逻辑
   */
  onSearch: (value: string) => void;
  /** Explicit Enter/button submission, independent of debounced input. */
  onSubmit?: (value: string) => void;
  /** Optional map-only keyboard entry into the result choices. */
  onArrowDown?: () => void;
  /**
   * 防抖时间（毫秒）
   * - 默认 250ms：输入流畅且不会过于频繁触发
   * - 设为 0：禁用防抖（每次输入都立即触发）
   */
  debounceMs?: number;
  /** 可选：受控值（不传则组件内部自维护） */
  value?: string;
  /** 可选：受控模式下的 onChange */
  onChange?: (value: string) => void;
}

function useDebouncedCallback<T extends (...args: any[]) => void>(cb: T, delayMs: number) {
  const cbRef = React.useRef(cb);
  React.useEffect(() => {
    cbRef.current = cb;
  }, [cb]);

  const timerRef = React.useRef<number | null>(null);

  const cancel = React.useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const flush = React.useCallback(
    (...args: Parameters<T>) => {
      cancel();
      cbRef.current(...args);
    },
    [cancel],
  );

  const debounced = React.useCallback(
    (...args: Parameters<T>) => {
      cancel();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        cbRef.current(...args);
      }, Math.max(0, delayMs));
    },
    [cancel, delayMs],
  );

  React.useEffect(() => cancel, [cancel]);

  return { debounced, flush, cancel };
}

export function SearchBar({
  placeholder = '搜索…',
  inputLabel,
  clearLabel,
  searchContextKey,
  onSearch,
  onSubmit,
  onArrowDown,
  debounceMs = 250,
  value,
  onChange,
}: SearchBarProps) {
  const isControlled = typeof value === 'string';
  const [inner, setInner] = React.useState('');
  const currentValue = isControlled ? value : inner;
  const composing = React.useRef(false);
  const inputWrap = React.useRef<HTMLDivElement>(null);

  const { debounced, flush, cancel } = useDebouncedCallback((v: string, requestedContext: string | number | undefined) => {
    if (searchContextKey !== undefined && (
      requestedContext !== searchContextKey || (isControlled && v.trim() !== currentValue.trim())
    )) return;
    onSearch(v);
  }, debounceMs);

  function setValue(next: string) {
    if (!isControlled) setInner(next);
    onChange?.(next);
  }

  function scheduleSearch(next: string) {
    if (debounceMs > 0) debounced(next, searchContextKey);
    else onSearch(next);
  }

  function submitSearch() {
    const submitted = currentValue.trim();
    if (onSubmit) {
      cancel();
      onSubmit(submitted);
    } else {
      flush(submitted, searchContextKey);
    }
  }

  return (
    <div className="flex w-full items-center gap-2">
      <div ref={inputWrap} className="relative flex w-full items-center">
        <span className="pointer-events-none absolute left-3 inline-flex h-5 w-5 items-center justify-center text-[var(--cd-color-text-secondary)]">
          <Search size={16} strokeWidth={1.75} aria-hidden="true" />
        </span>

        <Input
          aria-label={inputLabel}
          value={currentValue}
          onChange={e => {
            const v = e.target.value;
            setValue(v);
            if (!composing.current) scheduleSearch(v);
          }}
          onCompositionStart={() => {
            composing.current = true;
            cancel();
          }}
          onCompositionEnd={e => {
            composing.current = false;
            const v = e.currentTarget.value;
            if (v !== currentValue) setValue(v);
            scheduleSearch(v);
          }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' && onArrowDown && !composing.current && !e.nativeEvent.isComposing) {
              e.preventDefault();
              onArrowDown();
              return;
            }
            // Some browsers report keyCode 229 when Enter confirms an IME candidate.
            if (e.key === 'Enter' && !composing.current && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
              submitSearch();
            }
          }}
          placeholder={placeholder}
          className={clearLabel ? "pl-10 pr-10" : "pl-10"}
          type="search"
          inputMode="search"
          autoComplete="off"
        />
        {clearLabel && currentValue ? <button type="button" className="search-bar-clear" aria-label={clearLabel} onClick={() => {
          cancel(); composing.current = false; setValue(''); onSearch('');
          inputWrap.current?.querySelector('input')?.focus({ preventScroll: true });
        }}><X size={16} strokeWidth={1.75} aria-hidden="true" /></button> : null}
      </div>

      <Button
        type="button"
        onClick={submitSearch}
        variant="secondary"
      >
        搜索
      </Button>
    </div>
  );
}
