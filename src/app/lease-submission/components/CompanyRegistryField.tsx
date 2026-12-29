'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useController, type Control } from 'react-hook-form';
import { cleanCompanyName, validCompanyName, type CompanyCandidate, type CompanyRegistrySearch } from '@/src/lib/company-registry/names';
import { requestCompanyRegistry, searchRegistry } from '@/src/lib/company-registry/client';
import type { LeaseTransactionFormData } from '../schemas/leaseTransactionSchema';

const link = 'min-h-11 rounded-md px-2 text-left text-sm font-medium text-[var(--cd-color-brand)] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] aria-disabled:opacity-60 sm:min-h-9';
const optionClass = 'block min-h-11 w-full break-words rounded-md px-3 py-2 text-left hover:bg-[var(--cd-color-brand-soft)] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] aria-disabled:opacity-60';
type Lookup = { term: string; result: CompanyRegistrySearch | null };
type External = { term: string; candidates?: CompanyCandidate[]; keywords?: string[]; message?: string };
type Pending = 'official' | 'brand' | 'save';

// Only display names and the search context survive a restart. Provider grants,
// identifiers and pending confirmation requests must always be obtained afresh.
export type RegistryMatchDraft = {
  query: string; term: string; names: string[]; keywords: string[]; highlighted: number;
  brandSelection?: { brand: string; keyword: string };
};
export function CompanyRegistryField({ control, enabled, initial, onMatch }: {
  control: Control<LeaseTransactionFormData>; enabled: boolean;
  initial?: RegistryMatchDraft | null;
  onMatch?: (value: RegistryMatchDraft | null) => void;
}) {
  const { field, fieldState: { error } } = useController({ name: 'suspected_company_fullname', control });
  const [open, setOpen] = useState(false);
  const [composing, setComposing] = useState(false);
  const [highlighted, setHighlighted] = useState(initial?.highlighted ?? -1);
  const [lookup, setLookup] = useState<Lookup>();
  const [external, setExternal] = useState<External>();
  const [pending, setPending] = useState<Pending>();
  const [brandSelection, setBrandSelection] = useState<{ brand: string; keyword: string } | undefined>(initial?.brandSelection);
  const requestRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listId = useId();
  const value = field.value ?? '';
  const name = cleanCompanyName(value);
  const keyword = brandSelection?.brand === name ? brandSelection.keyword : undefined;
  const term = keyword ?? name;
  const searching = enabled && open && !composing && validCompanyName(term);
  const found = searching && lookup?.term === term ? lookup.result : undefined;
  const localOptions = found?.candidates ?? [];
  const supplemental = searching && external?.term === term ? external : undefined;
  useEffect(() => {
    if (!searching) return;
    const names = [...new Set([...(found?.candidates ?? []), ...(supplemental?.candidates ?? [])]
      .map(candidate => candidate.canonicalName))].slice(0, 30);
    onMatch?.({ query: name, term, highlighted, brandSelection,
      names: names.length ? names : (initial?.term === term ? initial.names : []),
      keywords: supplemental?.keywords ?? (initial?.term === term ? initial.keywords : []),
    });
  }, [name, term, highlighted, brandSelection, searching, found, supplemental, initial, onMatch]);
  const active = highlighted < localOptions.length ? highlighted : -1;

  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchRegistry(term, controller.signal).then(
        result => { if (!controller.signal.aborted) setLookup({ term, result }); },
        () => { if (!controller.signal.aborted) setLookup({ term, result: null }); },
      );
    }, 260);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [searching, term, value]);

  useEffect(() => () => requestRef.current?.abort(), []);
  useEffect(() => {
    if (active >= 0) document.getElementById(listId + '-' + active)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, listId]);

  function clearActions() {
    requestRef.current?.abort();
    requestRef.current = null;
    setExternal(undefined);
    setLookup(undefined);
    setPending(undefined);
    setHighlighted(-1);
  }

  function fill(canonicalName: string) {
    inputRef.current?.focus();
    onMatch?.(null);
    field.onChange(canonicalName);
    setBrandSelection(undefined);
    setOpen(false);
    clearActions();
  }

  async function act(kind: Pending, chosen?: CompanyCandidate) {
    if (requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setPending(kind);
    try {
      if (kind === 'official') {
        setExternal(undefined);
        const result = await requestCompanyRegistry<{ configured: boolean; candidates?: CompanyCandidate[]; message?: string }>({
          action: 'official_lookup', query: term,
        }, controller.signal);
        if (!controller.signal.aborted) setExternal({
          term, candidates: result.candidates,
          message: !result.configured
            ? '官方查询暂不可用，可先从标准库选填或手动填写。'
            : result.message ?? (!result.candidates?.length ? '未查到官方全称，您仍可手动填写。' : undefined),
        });
      } else if (kind === 'brand') {
        setExternal(undefined);
        const result = await requestCompanyRegistry<{ keywords: string[]; message?: string }>({
          action: 'brand_hints', brand: term,
        }, controller.signal);
        if (!controller.signal.aborted) setExternal({ term, ...result });
      } else if (chosen) {
        const result = await requestCompanyRegistry<{ canonicalName: string }>({
          action: 'confirm_save', canonicalName: chosen.canonicalName, taxId: chosen.taxId,
          candidateToken: chosen.candidateToken, source: 'aliyun_invoice',
          ...(keyword ? { brandKeyword: name } : { alias: term }),
        }, controller.signal);
        if (!controller.signal.aborted) fill(result.canonicalName);
      }
    } catch (error) {
      if (!controller.signal.aborted) setExternal(previous => ({
        ...previous, term, message: error instanceof Error ? error.message : '暂时无法完成，您仍可手动填写。',
      }));
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        setPending(undefined);
      }
    }
  }

  return (
    <div className="relative min-w-0" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) { setOpen(false); clearActions(); }
    }}>
      <label htmlFor={field.name} className="mb-1 block text-sm font-medium text-slate-700">疑似企业全称</label>
      <input
        {...field}
        ref={(node) => { inputRef.current = node; field.ref(node); }}
        id={field.name} value={value} placeholder="可选" autoComplete="off" role="combobox"
        aria-autocomplete="list" aria-expanded={localOptions.length > 0}
        aria-controls={localOptions.length ? listId : undefined}
        aria-activedescendant={active >= 0 ? listId + '-' + active : undefined}
        aria-invalid={Boolean(error)} aria-describedby={error ? listId + '-error' : undefined}
        className="min-h-11 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-base text-slate-900 outline-none hover:border-slate-400 focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-brand)]/20 sm:min-h-9 sm:text-sm"
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          onMatch?.(null);
          clearActions();
          setBrandSelection(undefined);
          field.onChange(event);
          setOpen(true);
        }}
        onCompositionStart={() => { setComposing(true); setHighlighted(-1); }}
        onCompositionEnd={(event) => { field.onChange(event.currentTarget.value); setComposing(false); }}
        onKeyDown={(event) => {
          if (composing || event.nativeEvent.isComposing || event.keyCode === 229) {
            if (event.key === 'Escape') event.stopPropagation();
            return;
          }
          if (event.key === 'Escape' && searching) {
            event.preventDefault(); event.stopPropagation();
            setOpen(false); clearActions();
          } else if (event.key === 'Enter' && searching) {
            event.preventDefault();
            if (active >= 0) fill(localOptions[active].canonicalName);
            else setOpen(false);
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (!open) { event.preventDefault(); setOpen(true); }
            else if (localOptions.length) {
              event.preventDefault();
              const step = event.key === 'ArrowDown' ? 1 : -1;
              setHighlighted((active < 0 ? (step > 0 ? 0 : localOptions.length - 1) : active + step + localOptions.length) % localOptions.length);
            }
          }
        }}
      />
      {error && <p id={listId + '-error'} role="alert" className="mt-1 text-sm text-rose-700">{error.message}</p>}
      {initial?.query === name && !searching && (initial.names.length > 0 || initial.keywords.length > 0) &&
        <details className="mt-1 break-words text-sm"><summary>上次匹配结果（重新查询后可选用）</summary>
          <p>{[...initial.names, ...initial.keywords].join('、')}</p>
        </details>}
      {searching && (
        <div className="absolute left-0 top-full z-20 mt-1 max-h-64 w-full min-w-0 overflow-y-auto overscroll-contain rounded-lg border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] p-1.5 text-sm text-slate-900 shadow-md">
          {keyword && <p className="break-words px-2 py-1.5 font-medium">查找 {keyword}</p>}
          {found === undefined && <p role="status" className="px-2 py-1.5 text-slate-700">正在查找企业名称…</p>}
          {found === null && <p role="status" className="px-2 py-1.5 text-slate-700">暂时无法联想，您仍可手动填写。</p>}
          {localOptions.length > 0 && (
            <ul id={listId} role="listbox" aria-label="企业名称选项">
              {localOptions.map((option, index) => (
                <li key={option.canonicalName} role="presentation">
                  <button type="button" id={listId + '-' + index} role="option" tabIndex={-1} aria-selected={index === active}
                    className={optionClass + (index === active ? ' bg-[var(--cd-color-brand-soft)]' : '')}
                    onMouseDown={(event) => event.preventDefault()} onClick={() => fill(option.canonicalName)}>
                    {option.canonicalName}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {found && !localOptions.length && (
            <>
              {!supplemental && !pending && <p role="status" className="px-2 py-1.5 text-slate-700">未找到匹配企业，您仍可手动填写。</p>}
              {found.lookupEnabled && (
                <div className="flex flex-wrap gap-x-1">
                  <button type="button" className={link} aria-disabled={Boolean(pending)} onMouseDown={(event) => event.preventDefault()} onClick={() => void act('official')}>
                    {pending === 'official' ? '正在查官方全称…' : '查官方全称'}
                  </button>
                  {!keyword && (
                    <button type="button" className={link} aria-disabled={Boolean(pending)} onMouseDown={(event) => event.preventDefault()} onClick={() => void act('brand')}>
                      {pending === 'brand' ? '正在查找母公司…' : '只记得品牌？AI 提示母公司'}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          {supplemental?.message && <p role="status" className="break-words px-2 py-1.5 text-slate-700">{supplemental.message}</p>}
          {Boolean(supplemental?.candidates?.length) && (
            <ul aria-label="官方全称" className="mt-1 border-t border-[var(--cd-color-border)] pt-1">
              {supplemental?.candidates?.map(candidate => (
                <li key={candidate.canonicalName + (candidate.taxId ?? '')}>
                  <button type="button" className={optionClass} aria-disabled={Boolean(pending)} onMouseDown={(event) => event.preventDefault()} onClick={() => void act('save', candidate)}>
                    <span className="font-medium">{candidate.canonicalName}</span>
                    {candidate.taxId && <span className="block text-slate-700">税号 {candidate.taxId}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {Boolean(supplemental?.keywords?.length) && (
            <ul aria-label="可能的母公司" className="mt-1 border-t border-[var(--cd-color-border)] pt-1">
              {supplemental?.keywords?.map(related => (
                <li key={related}>
                  <button type="button" className={optionClass} onMouseDown={(event) => event.preventDefault()} onClick={() => {
                    inputRef.current?.focus();
                    clearActions();
                    setBrandSelection({ brand: name, keyword: related });
                  }}>{related}</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
