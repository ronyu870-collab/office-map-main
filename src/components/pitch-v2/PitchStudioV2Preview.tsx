'use client';

import { ArrowDown, ArrowUp, ChevronDown, Download, LayoutTemplate, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  MAX_LEASE_TERM_MONTHS, pitchDeckSchema, pitchThemeIds, pitchVariants,
  type LeaseCostAssumptions, type LeaseCostCandidate, type PitchDeck, type PitchSlide, type PitchThemeId, type SlideKind,
} from '@/src/lib/pitch-v2/types';
import { samplePhotos, SlideCanvas } from './SlideCanvas';
import styles from './pitch-v2.module.css';

const themeNames: Record<PitchThemeId, string> = {
  'warm-editorial': '暖纸咨询风',
  'modern-slate': '现代清爽灰',
  'executive-navy': '沉稳商务蓝灰',
};

const slideNames: Record<SlideKind, string> = {
  cover: '方案封面',
  'key-points': '关键要点',
  'chart-insight': '图表洞察',
  spotlight: '楼宇精讲',
  comparison: '候选对比',
  'cost-model': '成本测算',
  timeline: '执行时间轴',
  freeform: '自由图文',
};
const slideKinds = Object.keys(slideNames) as SlideKind[];
type CostSlide = Extract<PitchSlide, { kind: 'cost-model' }>;
type ExportFormat = 'pptx' | 'pdf';

function slideSummary(slide: PitchSlide) {
  if (slide.subtitle?.trim()) return slide.subtitle;
  switch (slide.kind) {
    case 'cover': return slide.recommendation;
    case 'key-points': return slide.points[0].heading;
    case 'chart-insight': return slide.chart.unit;
    case 'spotlight': return slide.buildingName;
    case 'comparison': return slide.options.map(({ name }) => name).join(' · ');
    case 'cost-model': return `${slide.candidates.length} 个方案 · ${slide.assumptions.termMonths} 个月`;
    case 'timeline': return `${slide.milestones.length} 个关键节点`;
    case 'freeform': return slide.sections[0].heading;
  }
}

function createSlide(kind: SlideKind): PitchSlide {
  const base = { id: crypto.randomUUID(), title: slideNames[kind] };
  const note = { heading: '要点标题', body: '在此填写内容。' };
  switch (kind) {
    case 'cover': return {
      ...base, kind, variant: 'editorial-split', subtitle: '填写提案日期或项目名称',
      recommendation: '填写本次提案的核心建议。', image: samplePhotos[3],
    };
    case 'key-points': return { ...base, kind, variant: 'structured-grid', points: [note, { ...note }] };
    case 'chart-insight': return {
      ...base, kind, variant: 'dual-split', insights: [note],
      chart: { type: 'bar', unit: '数量', categories: ['项目一'], series: [{ name: '数量', values: [0] }] },
    };
    case 'spotlight': return {
      ...base, kind, variant: 'data-only', buildingName: '楼宇名称',
      facts: [{ label: '区位', value: '—' }, { label: '目标单元', value: '—' }], highlights: [note],
    };
    case 'comparison': return {
      ...base, kind, variant: 'matrix-table',
      columns: [{ key: 'location', label: '商圈' }, { key: 'notes', label: '现场重点' }],
      options: [{ name: '楼宇一', values: {} }, { name: '楼宇二', values: {} }],
    };
    case 'cost-model': return {
      ...base, kind, variant: 'summary-breakdown',
      assumptions: { areaSqm: 900, termMonths: 36, fitOutPerSqm: 0, depositMonths: 3 },
      candidates: ['方案一', '方案二'].map(buildingName => ({
        buildingName, submarket: '—', quoteRentPerSqmDay: 0, managementFeePerSqmMonth: 0, rentFreeMonths: 0, annualEscalationPct: 0,
      })),
    };
    case 'timeline': return {
      ...base, kind, variant: 'horizontal-milestones',
      milestones: [{ period: '第 1 周', ...note }, { period: '第 2 周', ...note }],
    };
    case 'freeform': return { ...base, kind, variant: 'two-column-story', sections: [note, { ...note }] };
  }
}

const assumptionFields: { key: keyof LeaseCostAssumptions; label: string; positive?: boolean; max?: number }[] = [
  { key: 'areaSqm', label: '面积 ㎡', positive: true },
  { key: 'termMonths', label: '租期 月', positive: true, max: MAX_LEASE_TERM_MONTHS },
  { key: 'fitOutPerSqm', label: '默认装修 元/㎡' },
  { key: 'depositMonths', label: '押金 月' },
];

type CandidateRate = Exclude<keyof LeaseCostCandidate, 'buildingName' | 'submarket' | 'fitOutPerSqm'>;
const candidateFields: { key: CandidateRate; label: string; min?: number }[] = [
  { key: 'quoteRentPerSqmDay', label: '租金 元/㎡/天' },
  { key: 'managementFeePerSqmMonth', label: '物业 元/㎡/月' },
  { key: 'rentFreeMonths', label: '免租 月' },
  { key: 'annualEscalationPct', label: '递增 %/年', min: -100 },
];

function NumberField({ label, name, value, min = 0, positive, max, placeholder, onChange }: {
  label: string;
  name?: string;
  value?: number;
  min?: number;
  positive?: boolean;
  max?: number;
  placeholder?: string;
  onChange: (value: number | undefined) => void;
}) {
  const [draft, setDraft] = useState(String(value ?? ''));
  return <label className={styles.numberField}>
    <span>{label}</span>
    <input type="number" inputMode={min < 0 ? undefined : 'decimal'}
      aria-label={name ?? label} value={draft} min={min} max={max} step="any" placeholder={placeholder}
      onChange={event => {
        const input = event.currentTarget;
        setDraft(input.value);
        if (!input.value && !input.validity.badInput && placeholder) {
          onChange(undefined);
          return;
        }
        const next = input.valueAsNumber;
        if (Number.isFinite(next) && input.validity.valid && (!positive || next > 0)) onChange(next);
      }}
      onBlur={() => setDraft(String(value ?? ''))}
    />
  </label>;
}

function CostParameters({ slide, onChange }: { slide: CostSlide; onChange: (slide: CostSlide) => void }) {
  function editCandidate(index: number, patch: Partial<LeaseCostCandidate>) {
    onChange({ ...slide, candidates: slide.candidates.map((candidate, i) => i === index ? { ...candidate, ...patch } : candidate) });
  }

  return <div className={styles.costControls}>
    <div className={styles.parameters} role="group" aria-label="成本测算参数">
      {assumptionFields.map(({ key, label, positive, max }) => (
        <NumberField key={key} label={label} positive={positive} max={max} value={slide.assumptions[key]}
          onChange={value => {
            if (value !== undefined) onChange({ ...slide, assumptions: { ...slide.assumptions, [key]: value } });
          }} />
      ))}
    </div>
    <details className={styles.candidateEditor}>
      <summary className={styles.textButton}>调整楼宇条款<ChevronDown size={15} aria-hidden="true" /></summary>
      <div className={styles.candidateFields}>
        {slide.candidates.map((candidate, index) => <fieldset key={index}>
          <legend>{candidate.buildingName || `方案 ${index + 1}`}</legend>
          <label className={styles.numberField}>
            <span>楼宇名称</span>
            <input aria-label={`测算楼宇 ${index + 1} 名称`} defaultValue={candidate.buildingName}
              onChange={event => {
                if (event.target.value.trim()) editCandidate(index, { buildingName: event.target.value });
              }}
              onBlur={event => { event.currentTarget.value = candidate.buildingName; }} />
          </label>
          {candidateFields.map(({ key, label, min }) => <NumberField key={key} label={label}
            name={`${candidate.buildingName} ${label}`} min={min} value={candidate[key]}
            onChange={value => {
              if (value !== undefined) editCandidate(index, { [key]: value });
            }} />)}
          <NumberField label="装修 元/㎡" name={`${candidate.buildingName} 装修 元/㎡`}
            value={candidate.fitOutPerSqm} placeholder={String(slide.assumptions.fitOutPerSqm)}
            onChange={fitOutPerSqm => editCandidate(index, { fitOutPerSqm })} />
        </fieldset>)}
      </div>
    </details>
  </div>;
}

function nextLayout(slide: PitchSlide): PitchSlide {
  const variants: readonly string[] = pitchVariants[slide.kind];
  const variant = variants[(variants.indexOf(slide.variant) + 1) % variants.length];
  // The variant list is indexed by this slide's discriminant.
  return { ...slide, variant } as PitchSlide;
}

function LayoutButton({ slide, onChange, className }: {
  slide: PitchSlide;
  onChange: (slide: PitchSlide) => void;
  className?: string;
}) {
  const needsImage = slide.kind === 'spotlight' && !slide.image;
  return <button type="button" className={`${styles.button} ${className ?? ''}`} disabled={needsImage}
    title={needsImage ? '加图片后可切换图文排法' : undefined} onClick={() => onChange(nextLayout(slide))}>
    <LayoutTemplate size={17} aria-hidden="true" />换一种排法
  </button>;
}

function filenameFrom(response: Response, format: ExportFormat) {
  const encoded = response.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try { return decodeURIComponent(encoded); } catch { /* Use the fallback filename. */ }
  }
  return `客户提案.${format}`;
}

export function PitchStudioV2Preview({ initialDeck }: { initialDeck: PitchDeck }) {
  const [deck, setDeck] = useState(initialDeck);
  const [activeId, setActiveId] = useState(initialDeck.slides[0].id);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [message, setMessage] = useState('');
  const addMenu = useRef<HTMLDetailsElement>(null);
  const active = deck.slides.find(({ id }) => id === activeId) ?? deck.slides[0];

  function updateSlide(next: PitchSlide) {
    setDeck(current => ({ ...current, slides: current.slides.map(slide => slide.id === next.id ? next : slide) }));
  }

  function move(index: number, by: -1 | 1) {
    const target = index + by;
    if (target < 0 || target >= deck.slides.length) return;
    setDeck(current => {
      const slides = [...current.slides];
      [slides[index], slides[target]] = [slides[target], slides[index]];
      return { ...current, slides };
    });
  }

  function remove(index: number) {
    if (deck.slides.length <= 1) return;
    if (deck.slides[index].id === active.id) setActiveId((deck.slides[index + 1] ?? deck.slides[index - 1]).id);
    setDeck(current => ({ ...current, slides: current.slides.filter((_, i) => i !== index) }));
  }

  function insert(kind: SlideKind) {
    const slide = createSlide(kind);
    setDeck(current => ({ ...current, slides: [...current.slides, slide] }));
    setActiveId(slide.id);
    if (addMenu.current) {
      addMenu.current.open = false;
      addMenu.current.querySelector('summary')?.focus();
    }
  }

  function pageActions(index: number) {
    return <div className={styles.pageActions}>
      <button type="button" aria-label={`上移第 ${index + 1} 页`} title="上移" disabled={index === 0} onClick={() => move(index, -1)}>
        <ArrowUp size={16} aria-hidden="true" />
      </button>
      <button type="button" aria-label={`下移第 ${index + 1} 页`} title="下移" disabled={index === deck.slides.length - 1} onClick={() => move(index, 1)}>
        <ArrowDown size={16} aria-hidden="true" />
      </button>
      <button type="button" aria-label={`删除第 ${index + 1} 页`} title="删除" className={styles.danger}
        disabled={deck.slides.length === 1} onClick={() => remove(index)}>
        <Trash2 size={16} aria-hidden="true" />
      </button>
    </div>;
  }

  async function download(format: ExportFormat) {
    if (busy) return;
    setMessage('');
    const result = pitchDeckSchema.safeParse(deck);
    if (!result.success) {
      const path = result.error.issues[0]?.path;
      if (path?.[0] === 'slides' && typeof path[1] === 'number') {
        const index = path[1];
        setActiveId(deck.slides[index].id);
        setMessage(`请补全第 ${index + 1} 页内容后再下载。`);
      } else setMessage('请填写方案标题后再下载。');
      return;
    }

    setBusy(format);
    try {
      const response = await fetch('/api/intelligence/pitch/v2/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deck: result.data, format }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(typeof body?.error === 'string' ? body.error : '下载失败，请重试。');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = filenameFrom(response, format);
      document.body.appendChild(link);
      try { link.click(); } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '下载失败，请重试。');
    } finally {
      setBusy(null);
    }
  }

  return <main className={styles.studio}>
    <div className={styles.workspace}>
      <header className={styles.toolbar}>
        <input className={styles.deckTitle} aria-label="方案标题" value={deck.title} spellCheck={false}
          onChange={event => setDeck(current => ({ ...current, title: event.target.value }))} />
        <div className={styles.themes} role="group" aria-label="方案配色">
          {pitchThemeIds.map(themeId => <button type="button" key={themeId} aria-pressed={deck.themeId === themeId}
            onClick={() => setDeck(current => ({ ...current, themeId }))}>
            <span className={styles.swatch} style={{ '--swatch': themeId === 'warm-editorial' ? '#C6AB78'
              : themeId === 'modern-slate' ? '#91A4BB' : '#263D56' } as React.CSSProperties} />
            {themeNames[themeId]}
          </button>)}
        </div>
        <div className={styles.topActions} role="group" aria-label="排版与下载">
          <LayoutButton className={styles.desktopLayout} slide={active} onChange={updateSlide} />
          <button type="button" className={`${styles.button} ${styles.primary}`} onClick={() => void download('pptx')} disabled={busy !== null}>
            <Download size={16} aria-hidden="true" />{busy === 'pptx' ? '正在生成…' : '下载 PPT'}
          </button>
          <button type="button" className={styles.button} onClick={() => void download('pdf')} disabled={busy !== null}>
            {busy === 'pdf' ? '正在生成…' : '下载 PDF'}
          </button>
        </div>
      </header>
      {message && <p role="alert" className={styles.error}>{message}</p>}
      <div className={styles.editor}>
        <aside className={styles.sidebar} aria-label="方案页码">
          <div className={styles.directoryHeading}><h1>方案目录</h1><span>{deck.slides.length} 页</span></div>
          <nav className={styles.directory} aria-label="切换页面">
            <ol>
              {deck.slides.map((slide, index) => <li key={slide.id} data-active={slide.id === active.id}>
                <button type="button" className={styles.pageLink} aria-current={slide.id === active.id ? 'page' : undefined}
                  onClick={() => setActiveId(slide.id)}>
                  <span className={styles.pageIndex}>{String(index + 1).padStart(2, '0')}</span>
                  <span className={styles.pageDescription}>
                    <strong>{slide.title.replace(/\s+/g, ' ') || '未命名页面'}</strong>
                    <span>{slideSummary(slide)}</span>
                  </span>
                </button>
                <div className={styles.directoryActions}>{pageActions(index)}</div>
              </li>)}
            </ol>
          </nav>
          <details className={styles.addPage} ref={addMenu}>
            <summary className={styles.button}><Plus size={18} aria-hidden="true" />加一页<ChevronDown size={15} aria-hidden="true" /></summary>
            <div className={styles.addOptions}>
              {slideKinds.map(kind => <button type="button" key={kind} onClick={() => insert(kind)}>{slideNames[kind]}</button>)}
            </div>
          </details>
        </aside>
        <div className={styles.stage}>
          {deck.slides.map((slide, index) => <section key={slide.id} className={styles.sheet}
            data-active={slide.id === active.id} aria-label={`第 ${index + 1} 页`}>
            <div className={styles.mobileActions}>
              <LayoutButton slide={slide} onChange={updateSlide} />
              {pageActions(index)}
            </div>
            {slide.kind === 'cost-model' && <CostParameters slide={slide} onChange={updateSlide} />}
            <SlideCanvas slide={slide} themeId={deck.themeId} deckTitle={deck.title} pageNumber={index + 1} onChange={updateSlide} />
          </section>)}
        </div>
      </div>
    </div>
  </main>;
}
