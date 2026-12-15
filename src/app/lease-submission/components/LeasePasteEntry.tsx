import * as React from 'react';
import { useSystemConfig } from '@/src/lib/system-config/client';
import { parseLeasePaste, pasteLabels, type PasteValue, type PasteField } from '../parseLeasePaste';
import { searchLeaseCompanies } from '@/src/services/leaseCompanyLookupClient';
import { Button } from '@/src/components/ui';

type Props = {
  text: string;
  setText: (value: string) => void;
  buildings: Parameters<typeof parseLeasePaste>[1];
  current: (field: PasteField) => string;
  apply: (values: PasteValue[]) => void;
};

export function LeasePasteEntry({ text, setText, buildings, current, apply }: Props) {
  const { demand_types } = useSystemConfig().industry_dictionary;
  const panel = React.useRef<HTMLDetailsElement>(null);
  const resumePaste = React.useRef(Boolean(text));
  React.useEffect(() => { if (resumePaste.current && panel.current) panel.current.open = true; }, []);
  const [review, setReview] = React.useState<ReturnType<typeof parseLeasePaste> | null>(null);
  const [selected, setSelected] = React.useState<PasteField[]>([]);
  const reviewed = React.useRef(new Map<PasteField, string>());
  const lookup = React.useRef<AbortController | null>(null);
  const [matching, setMatching] = React.useState(false);
  React.useEffect(() => () => lookup.current?.abort(), []);
  const preview = async () => {
    const next = parseLeasePaste(text, buildings, new Date(), demand_types);
    const source = next.values.find(item => item.field === 'company');
    const controller = new AbortController();
    lookup.current?.abort(); lookup.current = controller;
    if (source) {
      setMatching(true);
      const query = String(source.value);
      try {
        const result = await searchLeaseCompanies(query, AbortSignal.any([controller.signal, AbortSignal.timeout(2000)]));
        const matches = (result.suggestions ?? []).filter(item => item.company === query || item.matchedFullName === query || item.relation === 'same_company');
        const names = [...new Set(matches.map(item => item.company))];
        if (names.length === 1) { source.value = names[0]; source.display = names[0]; }
        else if (names.length > 1 || result.suggestions?.length) next.notes.push('企业名称有相似项，暂保留原文，请核对。');
      } catch { if (!controller.signal.aborted) next.notes.push('暂时无法核对企业库，企业名称沿用原文。'); }
      if (controller.signal.aborted) return;
      setMatching(false);
    }
    reviewed.current = new Map(next.values.map(item => [item.field, current(item.field)]));
    setReview(next);
    setSelected(next.values.filter(item => !current(item.field)).map(item => item.field));
  };
  return <details ref={panel} className="border-b border-slate-200 bg-white px-4 py-2.5 text-sm sm:px-5">
    <summary className="w-fit cursor-pointer font-medium text-[var(--cd-color-brand)]">粘贴成交信息</summary>
    <div className="mt-2 space-y-2">
      <label className="block text-xs text-slate-600" htmlFor="lease-paste-input">粘贴一条消息或一行成交数据，可附表头</label>
      <textarea id="lease-paste-input" rows={3} maxLength={12000} value={text}
        placeholder="企业：远景科技；楼宇：国贸中心；面积：1,200㎡"
        onChange={e => { lookup.current?.abort(); setMatching(false); setText(e.target.value); setReview(null); }}
        className="block w-full rounded-md border border-slate-300 p-2" />
      {!review && <Button type="button" size="sm" variant="secondary" disabled={!text.trim() || matching} onClick={() => void preview()}>{matching ? '正在核对企业…' : '识别字段'}</Button>}
      {review && <div className="space-y-2">
        {review.values.length > 0 && <fieldset><legend className="mb-1 font-medium">核对后填入</legend>
          {review.values.map(item => {
            const old = current(item.field);
            return <label key={item.field} className="flex items-start gap-2 border-b border-slate-100 py-1.5 text-xs leading-5">
              <input type="checkbox" className="mt-1" checked={selected.includes(item.field)} onChange={e => setSelected(keys => e.target.checked ? [...keys, item.field] : keys.filter(k => k !== item.field))} />
              <span className="w-16 shrink-0 text-slate-500">{pasteLabels[item.field]}</span>
              <span className="min-w-0 break-words">{old && old !== item.display && <><del className="text-slate-500">{old}</del> → </>}{item.display}</span>
            </label>;
          })}
        </fieldset>}
        {review.notes.map(note => <p key={note} className="text-xs text-amber-800">{note}</p>)}
        {!!review.values.length && <Button type="button" size="sm" disabled={!selected.length} onClick={() => {
          const changed = selected.filter(field => reviewed.current.get(field) !== current(field));
          if (changed.length) {
            for (const field of changed) reviewed.current.set(field, current(field));
            setSelected(fields => fields.filter(field => !changed.includes(field)));
            const note = changed.map(field => pasteLabels[field]).join('、') + '刚在表单内修改，请重新核对。';
            setReview({ ...review, notes: [...new Set([...review.notes, note])] });
            return;
          }
          apply(review.values.filter(item => selected.includes(item.field)));
          setText(''); setReview(null); if (panel.current) panel.current.open = false;
        }}>填入所选字段</Button>}
      </div>}
    </div>
  </details>;
}
