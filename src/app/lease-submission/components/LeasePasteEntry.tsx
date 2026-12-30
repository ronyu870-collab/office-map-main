'use client';

import * as React from 'react';
import { BookOpen, ChevronDown, FileText, Loader2, ScanText } from 'lucide-react';
import { Button } from '@/src/components/ui';
import { useSystemConfig } from '@/src/lib/system-config/client';
import {
  displayValue,
  fields,
  invalidItem,
  labels,
  matchBuilding,
  type DealItem,
  type Field,
} from '../dealExtraction';
import { recognizeDeal } from '../recognizeDeal';

type Review = Awaited<ReturnType<typeof recognizeDeal>>;
export type PasteReviewDraft = {
  review: Review | null; selected: Field[]; filter: string; original: boolean; editing?: Field;
  baseline: [Field, string][];
};
type Props = Pick<Parameters<typeof recognizeDeal>[1], 'buildings'> & {
  initialReview?: PasteReviewDraft | null;
  onReview?: (value: PasteReviewDraft | null) => void;
  text: string;
  setText: (value: string) => void;
  current: (field: Field) => string;
  apply: (items: DealItem[]) => string | undefined;
};
const dependencies: Partial<Record<Field, Field[]>> = {
  new_building: ['sub_market', 'district', 'building_grade', 'is_manual_building'],
  old_address: ['old_sub_market', 'old_district', 'old_building_grade', 'is_manual_old_building', 'demand_type'],
  demand_type: ['old_address', 'old_district', 'old_sub_market', 'old_building_grade', 'relocation_area_change'],
  transaction_date: ['transaction_year', 'transaction_quarter'],
  transaction_year: ['transaction_quarter', 'transaction_date'],
  transaction_quarter: ['transaction_year', 'transaction_date'],
  sub_market: ['new_building'],
  district: ['new_building'],
  building_grade: ['new_building'],
  old_sub_market: ['old_address', 'demand_type'],
  old_district: ['old_address', 'demand_type'],
  old_building_grade: ['old_address', 'demand_type'],
  relocation_area_change: ['demand_type'],
  is_face_rent_estimated: ['face_rent'],
  is_effective_rent_estimated: ['effective_rent'],
};
const example = '星澜科技是民企，刚从云桥大厦搬到晴川中心 A 座 16 层，扩到一千二百平。面租每天八块五，签了三年，免租两个月，2026 年 12 月 8 日成交，2027 年 2 月起租。';
const template = ['企业：', '企业类型：', '楼宇：', '楼座：', '楼层：', '面积：', '面租：', '有效租金：',
  '需求类型：', '原址：', '搬迁面积变化：', '成交日期：', '起租月：', '租期：', '免租期：', '装修期：', '备注：'].join('\n');
const control =
  'min-h-9 rounded-md px-2 text-sm font-medium text-[#003e7e] hover:bg-blue-50 max-sm:min-h-11 pointer-coarse:min-h-11';
const input =
  'w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-sm focus:border-[#003e7e] focus:outline-none focus:ring-2 focus:ring-[#003e7e]/15 max-sm:text-base';

export function LeasePasteEntry({ text, setText, buildings, current, apply, initialReview: saved, onReview }: Props) {
  const initialReview = React.useMemo(() => {
    if (!saved?.review) return;
    const values = saved.review.values.filter(({ field }) => fields.includes(field));
    if (!values.length) return;
    return {
      ...saved,
      review: { ...saved.review, values, notes: saved.review.notes.filter(note => !note.includes('行业')) },
      selected: saved.selected.filter(field => fields.includes(field)),
      editing: saved.editing && fields.includes(saved.editing) ? saved.editing : undefined,
      baseline: saved.baseline.filter(([field]) => fields.includes(field)),
    };
  }, [saved]);
  const { demand_types: demands } = useSystemConfig().industry_dictionary;
  const context = { buildings, demands };
  const [open, setOpen] = React.useState(true);
  const [guide, setGuide] = React.useState(false);
  const [examples, setExamples] = React.useState(false);
  const [original, setOriginal] = React.useState(initialReview?.original ?? true);
  const [review, setReview] = React.useState<Review | null>(initialReview?.review ?? null);
  const [selected, setSelected] = React.useState<Field[]>(initialReview?.selected ?? []);
  const [filter, setFilter] = React.useState(initialReview?.filter ?? '全部');
  const [message, setMessage] = React.useState('');
  const [editing, setEditing] = React.useState<Field | undefined>(initialReview?.editing);
  const [pending, setPending] = React.useState(false);
  const snapshot = React.useRef(new Map<Field, string>(initialReview?.baseline));
  React.useEffect(() => {
    onReview?.(review ? { review, selected, filter, original, editing, baseline: [...snapshot.current] } : null);
  }, [review, selected, filter, original, editing, onReview]);
  const job = React.useRef<AbortController | null>(null);
  const area = React.useRef<HTMLTextAreaElement>(null);
  React.useEffect(() => () => job.current?.abort(), []);
  const cancel = () => {
    job.current?.abort();
    setPending(false);
  };
  const conflict = (item: DealItem) => !!current(item.field) && current(item.field) !== item.display;
  const needs = (item: DealItem) => !!item.uncertainReason || item.confidence !== 'high' || conflict(item);
  const toggle = (field: Field, on: boolean) =>
    setSelected((list) => (on ? [...new Set([...list, field])] : list.filter((f) => f !== field)));
  const preview = async () => {
    cancel();
    const controller = new AbortController();
    job.current = controller;
    snapshot.current = new Map(fields.map((f) => [f, current(f)]));
    setPending(true);
    setMessage('');
    setEditing(undefined);
    try {
      const next = await recognizeDeal(text, context, controller.signal);
      if (controller.signal.aborted) return;
      next.values = next.values.filter((i) => !i.field.startsWith('is_manual'));
      for (const row of next.values) {
        const related = dependencies[row.field] ?? [];
        if (
          related.some((f) => !f.startsWith('is_manual') && f !== 'demand_type' && current(f)) &&
          ['new_building', 'old_address'].includes(row.field) &&
          current(row.field).trim() !== row.display.trim()
        )
          row.uncertainReason = row.buildingId ? '采用后将同步更新子市场、区域和等级，请核对'
            : '改用手录楼宇后将清空原子市场、区域和等级，请核对';
      }
      setSelected(
        next.values.filter((i) => !needs(i) && !current(i.field) && !invalidItem(i, context)).map((i) => i.field),
      );
      setFilter(next.values.some(needs) ? '待核对' : '全部');
      setOriginal(document.activeElement === area.current);
      setReview(next);
    } catch {
      if (!controller.signal.aborted) setMessage('识别暂不可用，原文已保留，可继续手动填报。');
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  };
  const rows = review?.values ?? [];
  const waiting = rows.filter((i) => needs(i) && !selected.includes(i.field));
  function commit() {
    const chosen = rows.filter((i) => selected.includes(i.field));
    const changed = chosen.filter((i) =>
      [i.field, ...(dependencies[i.field] ?? [])].some((f) => snapshot.current.get(f) !== current(f)),
    );
    if (changed.length) {
      for (const { field } of changed)
        for (const f of [field, ...(dependencies[field] ?? [])]) snapshot.current.set(f, current(f));
      setSelected((list) => list.filter((f) => !changed.some((i) => i.field === f)));
      setFilter('全部');
      setMessage(changed.map((i) => labels[i.field]).join('、') + '刚在表单内修改，请重新核对。');
      return;
    }
    const error = apply(chosen);
    if (error) {
      setFilter('全部');
      setMessage(error);
      return;
    }
    setText('');
    setReview(null);
    setOpen(false);
    setMessage('');
  }
  const edit = (row: DealItem, value: DealItem['value'], unit = row.unit) => {
    const updated = {
      ...row,
      value,
      unit,
      display: displayValue(row.field, value, unit),
      confidence: 'medium' as const,
      uncertainReason: '请确认修改后的值',
    };
    if (row.field === 'new_building' || row.field === 'old_address') {
      const match = matchBuilding(String(value), buildings);
      updated.candidates = undefined;
      updated.buildingId = match.building?.name === value ? match.building.id : undefined;
      if (!updated.buildingId) updated.uncertainReason = current(row.field).trim() !== String(value).trim() &&
        dependencies[row.field]?.some(f => !f.startsWith('is_manual') && f !== 'demand_type' && current(f))
        ? '改用手录楼宇后将清空原子市场、区域和等级，请核对' : '将按手录楼宇填入';
    }
    setReview((prev) => prev && { ...prev, values: prev.values.map((i) => (i === row ? updated : i)) });
    toggle(row.field, false);
  };
  return (
    <section className="border-b border-slate-200 bg-gradient-to-b from-blue-50/70 to-slate-50 px-3 text-sm text-[#172033] sm:px-4">
      <div className="flex items-center justify-between gap-1 py-1">
        <button type="button" aria-expanded={open} onClick={() => { cancel(); setOpen(!open); }}
          className="flex min-h-9 items-center gap-1.5 text-[#003e7e] pointer-coarse:min-h-11">
          <ScanText size={17} />
          <span className="font-semibold">AI 成交识别</span>
          <ChevronDown size={14} className={open ? 'rotate-180' : ''} />
        </button>
        <span className="mr-auto text-xs text-slate-600">每次限 1 笔成交。</span>
        {open && <button type="button" aria-expanded={guide} onClick={() => setGuide(!guide)}
          className="flex min-h-9 items-center gap-1 text-xs font-medium text-[#003e7e] pointer-coarse:min-h-11">
          填写指南 <ChevronDown size={14} className={guide ? 'rotate-180' : ''} />
        </button>}
      </div>
      {open && (
        <div className="space-y-2 pb-3">
          {guide && <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 pb-1 text-[13px] leading-relaxed text-slate-700 [&_dt]:font-semibold">
            <dt>企业与位置</dt><dd>企业名称、性质（国企、外企、民企）、楼宇、楼座和楼层</dd>
            <dt>面积与租金</dt><dd>面积、面租或有效租金，注明日租或月租</dd>
            <dt>成交与起租</dt><dd>新租、续租、扩租或搬迁，成交时间和起租月。搬迁请补充原址和面积变化。</dd>
            <dt>选填</dt><dd>租期、免租期、装修期和备注</dd>
          </dl>}
          {review && (
            <button
              type="button"
              className={control}
              aria-expanded={original}
              onClick={() => setOriginal(!original)}
            >
              查看原文{' '}
              <ChevronDown size={15} className={'inline transition-transform ' + (original ? 'rotate-180' : '')} />
            </button>
          )}
          <div hidden={!!review && !original} className="rounded-lg border border-[#b8cde3] bg-white focus-within:border-[#1766aa]">
          <textarea
            ref={area}
            hidden={!!review && !original}
            rows={text.includes('\n') ? 6 : 3}
            maxLength={12000}
            value={text}
            aria-label="粘贴一条消息或一行成交数据，可附表头"
            className="block w-full resize-y rounded-t-lg border-0 bg-transparent px-3 pt-2 text-sm leading-relaxed placeholder:text-slate-500 focus:outline-none focus:ring-0 max-sm:text-base"
            placeholder="粘贴聊天记录、语音转写或单行表格…"
            onChange={(e) => {
              cancel();
              setReview(null);
              setText(e.target.value);
              setMessage('');
            }}
          />
          {!review && (
            <div className="flex flex-wrap items-center gap-x-1 px-1.5 pb-1.5 text-xs text-[#003e7e] [&_button]:pointer-coarse:min-h-11">
              <button type="button" className="flex min-h-8 items-center gap-1 rounded px-1 hover:bg-blue-50" onClick={() => {
                if (text.trim()) return setMessage('已有内容，已保留原文。清空后可插入模板。');
                setText(template);
                setMessage('');
                area.current?.focus();
                requestAnimationFrame(() => area.current?.setSelectionRange(3, 3));
              }}><FileText size={15} />插入模板</button>
              <button type="button" aria-expanded={examples} onClick={() => setExamples(!examples)}
                className="flex min-h-8 items-center gap-1 rounded px-1 hover:bg-blue-50"><BookOpen size={15} />查看示例</button>
              <span className="flex-1" />
              <Button size="sm" type="button" disabled={!text.trim() || pending} onClick={() => void preview()}>
                {pending ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    正在识别…
                  </>
                ) : (
                  '开始识别'
                )}
              </Button>
              {pending && (
                <button type="button" className={control} onClick={cancel}>
                  取消
                </button>
              )}
            </div>
          )}
          </div>
          {!review && examples && <div className="space-y-1.5 text-[13px] leading-relaxed text-slate-700">
            <p><b>新租</b>　外企云帆商贸在星河中心新租 800 平，合同租金每月 210 元，签了三年。</p>
            <p><b>续租</b>　启明咨询在云桥大厦续租 950 平，面租每天 8 元。</p>
            <p><b>扩租</b>　远辰科技在星河中心扩租 500 平，面租每天 9 元。</p>
            <p><b>搬迁</b>　{example}</p>
          </div>}
          {review && (
            <>
              <p role="status" className="font-medium">
                {review.fallback ? '本地规则' : 'AI 识别'} · {rows.length} 项　待核对 {waiting.length} 项
              </p>
              {review.notes.map((note) => (
                <p key={note} role={review.scope === 'not_closed' || review.scope === 'multiple_deals' ? 'alert' : undefined} className="font-medium text-amber-900">
                  {note}
                </p>
              ))}
              {!!rows.length && (
                <>
                  <div className="grid grid-cols-3 rounded-md bg-[#f5f7fa] p-1">
                    {['待核对', '可填入', '全部'].map((f) => (
                      <button
                        type="button"
                        key={f}
                        aria-pressed={filter === f}
                        className={control + (filter === f ? ' bg-white shadow-sm' : '')}
                        onClick={() => setFilter(f)}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                  <fieldset
                    className="max-h-[42dvh] min-w-0 overflow-y-auto overscroll-contain"
                    aria-label="核对后填入"
                  >
                    {rows
                      .filter(
                        (i) =>
                          filter === '全部' ||
                          (filter === '待核对' ? needs(i) : !needs(i) || selected.includes(i.field)),
                      )
                      .map((row) => {
                        const { field, display, sourceSnippet, uncertainReason } = row;
                        const active = selected.includes(field);
                        const old = current(field);
                        const invalid = invalidItem(row, context);
                        return (
                          <div
                            key={field}
                            className={
                              'border-b border-slate-100 px-2 py-2 ' + (needs(row) && !active ? 'bg-amber-50' : '')
                            }
                          >
                            <div className="flex items-center gap-2">
                              <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={active}
                                  disabled={invalid}
                                  onChange={(e) => toggle(field, e.target.checked)}
                                  className="size-4 shrink-0 accent-[#003e7e]"
                                />
                                <span className="w-20 shrink-0 text-slate-600">{labels[field]}</span>
                                <span className="min-w-0 break-words font-medium tabular-nums">
                                  {conflict(row) && <span className="text-slate-600">当前 {old} → 建议 </span>}
                                  {display}
                                </span>
                              </label>
                              <button
                                type="button"
                                className={control}
                                onClick={() => setEditing(editing === field ? undefined : field)}
                              >
                                {editing === field ? '收起' : '修改'}
                              </button>
                            </div>
                            {row.candidates && row.candidates.length > 1 && (
                              <div className="flex flex-wrap gap-1">
                                {row.candidates.map(b => (
                                  <button type="button" className={control} key={b.id}
                                    onClick={() => {
                                      setReview(prev => prev && { ...prev, values: prev.values.map(i => i === row
                                        ? { ...i, value: b.name, display: b.name, buildingId: b.id, uncertainReason: '已选楼宇，请确认采用' } : i) });
                                      toggle(field, false);
                                    }}>{b.name}</button>
                                ))}
                              </div>
                            )}
                            {editing === field && (
                              <div className="flex gap-2">
                                {typeof row.value === 'boolean' ? (
                                  <select
                                    className={input}
                                    aria-label={labels[field]}
                                    value={String(row.value)}
                                    onChange={(e) => edit(row, e.target.value === 'true')}
                                  >
                                    <option value="true">是</option>
                                    <option value="false">否</option>
                                  </select>
                                ) : (
                                  <input
                                    className={input}
                                    type={
                                      field === 'transaction_date'
                                        ? 'date'
                                        : field === 'lease_start_month' ? 'month' : typeof row.value === 'number'
                                          ? 'number'
                                          : 'text'
                                    }
                                    aria-label={labels[field]}
                                    value={Number.isNaN(row.value) ? '' : row.value}
                                    onChange={(e) =>
                                      edit(
                                        row,
                                        typeof row.value === 'number' ? e.target.valueAsNumber : e.target.value,
                                      )
                                    }
                                  />
                                )}
                                {row.unit && (
                                  <select
                                    aria-label="租金单位"
                                    className="shrink-0"
                                    value={row.unit}
                                    onChange={(e) =>
                                      edit(row, row.value, e.target.value === 'daily' ? 'daily' : 'monthly')
                                    }
                                  >
                                    <option value="daily">日租</option>
                                    <option value="monthly">月租</option>
                                  </select>
                                )}
                              </div>
                            )}
                            {(needs(row) || editing === field) && (
                              <div className="ml-6 space-y-1">
                                <p className="break-words text-xs text-slate-600">
                                  原文 · {sourceSnippet.slice(0, 140)}
                                </p>
                                {uncertainReason && <p className="text-sm text-amber-900">{uncertainReason}</p>}
                                {invalid && <p className="text-rose-700">请修改为有效的{labels[field]}</p>}
                                {conflict(row) && (
                                  <button
                                    type="button"
                                    className={control + ' aria-pressed:bg-blue-100'}
                                    aria-pressed={!active}
                                    onClick={() => toggle(field, false)}
                                  >
                                    保留
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={invalid}
                                  className={control + ' aria-pressed:bg-blue-100 disabled:opacity-50'}
                                  aria-pressed={active}
                                  onClick={() => {
                                    toggle(field, true);
                                    setEditing(undefined);
                                  }}
                                >
                                  {conflict(row) ? '覆盖' : active ? '已确认' : '确认采用'}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    {filter === '待核对' && !rows.some(needs) && <p className="py-3">暂无待核对项</p>}
                  </fieldset>
                </>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  className={control}
                  type="button"
                  onClick={() => {
                    setReview(null);
                    setMessage('');
                    setOriginal(true);
                  }}
                >
                  重新识别
                </button>
                {!!rows.length && (
                  <Button type="button" disabled={!selected.length} onClick={commit}>
                    填入所选 {selected.length} 项
                  </Button>
                )}
              </div>
            </>
          )}
          {message && (
            <p role="alert" className="text-amber-900">
              {message}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
