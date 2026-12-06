import Image from 'next/image';
import { ImagePlus, Plus, Upload, X } from 'lucide-react';
import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { computeLeaseCostModel } from '@/src/lib/pitch-v2/cost-model';
import {
  pitchChartScale, pitchCostChart, pitchCostDecimal, pitchCostWan, pitchDecisionScores, pitchHeroShade, pitchThemes,
  pitchTypography, resolveSpotlightVariant,
} from '@/src/lib/pitch-v2/themes';
import type { PitchChart, PitchMedia, PitchSlide, PitchThemeId } from '@/src/lib/pitch-v2/types';
import styles from './pitch-v2.module.css';

export interface AuthorizedBuildingPhoto {
  id: string;
  buildingId: string;
  buildingName: string;
  caption: string;
  dataUrl: string;
}

type Note = { heading: string; body: string };
type Fact = { label: string; value: string };
type SlideOf<K extends PitchSlide['kind']> = Extract<PitchSlide, { kind: K }>;
type Update<S> = (slide: S) => void;

export const samplePhotos = [
  { src: '/occupier-insights/office-skyline.webp', alt: '城市天际线' },
  { src: '/occupier-insights/office-district.webp', alt: '商圈街景' },
  { src: '/occupier-insights/office-interior.webp', alt: '办公空间' },
  { src: '/occupier-insights/office-cover.webp', alt: '办公楼外观' },
  { src: '/occupier-insights/office-ecosystem-panorama.webp', alt: '办公园区全景' },
  { src: '/occupier-insights/office-network-panorama.webp', alt: '办公楼连廊' },
  { src: '/occupier-insights/office-workplace-panorama.webp', alt: '办公空间全景' },
] as const;

const numberText = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 });

export function InlineText({ label, value = '', placeholder, onChange, inputRef }: {
  label: string;
  value?: string;
  placeholder?: string;
  onChange: (value: string) => void;
  inputRef?: (element: HTMLTextAreaElement | null) => void;
}) {
  return <span className={styles.inlineText}>
    <span className={styles.textMeasure} aria-hidden="true">{value || placeholder}{'\u200b'}</span>
    <textarea
      ref={inputRef}
      rows={1}
      aria-label={label}
      spellCheck={false}
      placeholder={placeholder}
      value={value}
      onChange={event => onChange(event.target.value)}
    />
  </span>;
}

function Notes({ items, onChange, className, numbered }: {
  items: Note[];
  onChange: (items: Note[]) => void;
  className?: string;
  numbered?: boolean;
}) {
  return <div className={className}>{items.map((item, index) => {
    const edit = (patch: Partial<Note>) => onChange(items.map((note, i) => i === index ? { ...note, ...patch } : note));
    return <section className={styles.note} key={index}>
      {numbered && <span className={styles.noteNumber}>{String(index + 1).padStart(2, '0')}</span>}
      <div>
        <h3><InlineText label={`要点 ${index + 1} 标题`} value={item.heading} onChange={heading => edit({ heading })} /></h3>
        <p><InlineText label={`要点 ${index + 1} 正文`} value={item.body} onChange={body => edit({ body })} /></p>
      </div>
    </section>;
  })}</div>;
}

function Photo({ media, className }: { media: PitchMedia; className?: string }) {
  return <div className={`${styles.photo} ${className ?? ''}`}>
    <Image
      src={media.src}
      alt={media.alt}
      fill
      unoptimized
      sizes="(max-width: 740px) 90vw, 650px"
      style={{ objectFit: media.fit ?? 'cover' }}
    />
  </div>;
}

const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const ALLOWED_UPLOAD_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

async function fileToPitchDataUrl(file: File): Promise<string> {
  if (!ALLOWED_UPLOAD_TYPES.has(file.type)) throw new Error('请上传 PNG、JPG 或 WebP 格式的图片。');
  if (file.size > MAX_UPLOAD_BYTES) throw new Error('图片体积超过 12MB，请压缩后重试。');
  const raw = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('无法读取本地图片，请重试。'));
    reader.readAsDataURL(file);
  });
  if (typeof window === 'undefined' || file.size <= 1.2 * 1024 * 1024) return raw;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new window.Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode'));
      el.src = raw;
    });
    const maxEdge = 1600;
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return raw;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const compressed = canvas.toDataURL('image/jpeg', 0.86);
    return compressed.startsWith('data:image/') && compressed.length < raw.length ? compressed : raw;
  } catch {
    return raw;
  }
}

function PhotoPicker({ images, multiple = false, preview, label, buildingPhotos, buildingName, onSelect }: {
  images: PitchMedia[];
  multiple?: boolean;
  preview?: ReactNode;
  label?: string;
  buildingPhotos?: AuthorizedBuildingPhoto[];
  buildingName?: string;
  onSelect: (image?: PitchMedia) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState('');

  function select(image?: PitchMedia) {
    setUploadError('');
    onSelect(image);
    if (menu.current) {
      menu.current.open = false;
      menu.current.querySelector('summary')?.focus();
    }
  }

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await fileToPitchDataUrl(file);
      const cleanName = file.name.replace(/\.[^.]+$/, '').trim() || '本地实拍图';
      select({ src: dataUrl, alt: cleanName });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '图片上传失败，请重试。');
    }
  }

  const scopedPhotos = (buildingPhotos ?? []).filter(item =>
    !buildingName || item.buildingName === buildingName,
  );
  const realPhotos = scopedPhotos.length ? scopedPhotos : (buildingPhotos ?? []);

  return <details ref={menu} className={styles.photoPicker} data-preview={Boolean(preview)} onKeyDown={event => {
    if (event.key === 'Escape' && menu.current?.open) {
      menu.current.open = false;
      menu.current.querySelector('summary')?.focus();
    }
  }}>
    <summary className={preview ? styles.photoTrigger : styles.textButton} aria-label={label}>
      {preview ?? <><ImagePlus size={16} aria-hidden="true" />{images.length ? '换图片' : '加图片'}</>}
    </summary>
    <div className={styles.photoOptions}>
      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" hidden
        aria-label="选择本地图片文件" onChange={event => void handleFileChange(event)} />
      <button type="button" className={styles.uploadPhotoBtn} onClick={() => fileInput.current?.click()}>
        <Upload size={15} aria-hidden="true" />上传本地图片
      </button>
      {uploadError && <p role="alert" className={styles.photoError}>{uploadError}</p>}
      {realPhotos.length > 0 && <>
        <div className={styles.photoGroupLabel}>{buildingName && scopedPhotos.length ? `${buildingName}实景照` : '候选楼宇实景照'}</div>
        {realPhotos.slice(0, 6).map(photo => (
          <button type="button" key={photo.id} aria-pressed={images.some(item => item.src === photo.dataUrl)}
            onClick={() => select({ src: photo.dataUrl, alt: photo.caption })}>
            {photo.caption}
          </button>
        ))}
      </>}
      <div className={styles.photoGroupLabel}>建筑配图</div>
      {samplePhotos.map(image => (
        <button type="button" key={image.src} aria-pressed={images.some(item => item.src === image.src)} onClick={() => select(image)}>
          {image.alt}
        </button>
      ))}
      {images.length > 0 && <button type="button" className={styles.danger} onClick={() => select()}>
        {multiple ? '移除全部图片' : '移除图片'}
      </button>}
    </div>
  </details>;
}

const percent = (value: number) => `${value}%`;

function Chart({ chart, colors }: { chart: PitchChart; colors: readonly string[] }) {
  const { min, max, unit } = pitchChartScale(chart);
  const span = max - min;
  const y = (value: number) => 100 * (max - value) / span;
  const step = 100 / chart.categories.length;
  const x = (index: number) => step * (index + .5);
  const ticks = Array.from({ length: Math.min(10, Math.round(span / unit) + 1) }, (_, i) => min + i * unit);
  const groupWidth = step * .57;
  const barWidth = chart.stacked ? groupWidth : groupWidth / chart.series.length;
  const showValues = chart.type === 'line' && chart.series.length <= 2 && chart.categories.length <= 4
    && chart.series.every(series => series.values.every(value => numberText(value).length <= 6));

  return <figure className={styles.chart}>
    <figcaption>{chart.unit}</figcaption>
    <div className={styles.chartArea}>
      <div className={styles.chartAxis} style={{ '--axis-chars': Math.max(2, ...ticks.map(tick => numberText(tick).length)) } as CSSProperties}>
        {ticks.map(tick => <span key={tick} style={{ top: percent(y(tick)) }}>{numberText(tick)}</span>)}
      </div>
      <div className={styles.chartColumn}>
        <div className={styles.plot}>
          <svg role="img" aria-label={`${chart.unit}，${chart.series.map(({ name }) => name).join('、')}`}>
            {ticks.map(tick => <line key={tick} x1="0" x2="100%" y1={percent(y(tick))} y2={percent(y(tick))}
              stroke="var(--slide-line)" strokeWidth={1} />)}
            {chart.type === 'line' ? chart.series.map(({ name, values }, seriesIndex) => (
              <g key={seriesIndex} stroke={colors[seriesIndex]}>
                {values.slice(1).map((value, i) => <line key={i}
                  x1={percent(x(i))} y1={percent(y(values[i]))} x2={percent(x(i + 1))} y2={percent(y(value))}
                  strokeWidth={2.5} strokeLinecap="round" />)}
                {values.map((value, i) => <circle key={i}
                  cx={percent(x(i))} cy={percent(y(value))} r={4} fill="var(--slide-canvas)" strokeWidth={2.5}>
                  <title>{`${chart.categories[i]} · ${name} · ${numberText(value)}`}</title>
                </circle>)}
              </g>
            )) : chart.categories.map((category, i) => {
              let positive = 0;
              let negative = 0;
              return <g key={i}>{chart.series.map(({ name, values }, j) => {
                const value = values[i];
                const start = chart.stacked ? (value < 0 ? negative : positive) : 0;
                if (value >= 0) positive += value;
                else negative += value;
                return <rect key={j} fill={colors[j]}
                  x={percent(x(i) - groupWidth / 2 + (chart.stacked ? 0 : j * barWidth))}
                  y={percent(Math.min(y(start), y(start + value)))}
                  width={percent(barWidth)} height={percent(Math.abs(y(start) - y(start + value)))}>
                  <title>{`${category} · ${name} · ${numberText(value)}`}</title>
                </rect>;
              })}</g>;
            })}
          </svg>
          {showValues && chart.series.flatMap(({ values }, j) => values.map((value, i) => {
            const other = chart.series[1 - j]?.values[i];
            const below = other !== undefined && Math.abs(y(other) - y(value)) < 16
              && (value < other || (value === other && j === 1));
            return <span key={`${j}-${i}`} className={styles.pointValue}
              data-below={below} style={{ left: percent(x(i)), top: percent(y(value)) }}>{numberText(value)}</span>;
          }))}
        </div>
        <div className={styles.categories} style={{ '--categories': chart.categories.length } as CSSProperties}>
          {chart.categories.map((name, i) => <span key={i}>{name}</span>)}
        </div>
      </div>
    </div>
    <ul className={styles.legend}>{chart.series.map(({ name }, i) => (
      <li key={i}><span style={{ background: colors[i] }} />{name}</li>
    ))}</ul>
    {chart.type === 'line' && !showValues && <details className={styles.chartDetails}>
      <summary className={styles.textButton}>查看数值</summary>
      <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="图表数值">
        <table className={styles.table}>
          <thead><tr><th scope="col">期间</th>{chart.series.map(({ name }, i) => <th key={i} scope="col">{name}</th>)}</tr></thead>
          <tbody>{chart.categories.map((name, i) => <tr key={i}>
            <th scope="row">{name}</th>{chart.series.map(({ values }, j) => <td key={j}>{numberText(values[i])}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </details>}
  </figure>;
}

function FactList({ items, onChange, label, className, primary }: {
  items: Fact[];
  onChange: (items: Fact[]) => void;
  label: string;
  className?: string;
  primary?: boolean;
}) {
  return <dl className={className ?? styles.facts}>{items.map((item, index) => {
    const edit = (patch: Partial<typeof item>) => onChange(items.map((fact, i) => i === index ? { ...fact, ...patch } : fact));
    return <div key={index} data-primary={primary && index === items.length - 1}>
      <dt><InlineText label={`${label}参数 ${index + 1} 名称`} value={item.label} onChange={value => edit({ label: value })} /></dt>
      <dd><InlineText label={`${label}参数 ${index + 1} 数值`} value={item.value} onChange={value => edit({ value })} /></dd>
    </div>;
  })}</dl>;
}

function Spotlight({ slide, onChange, buildingPhotos }: {
  slide: SlideOf<'spotlight'>; onChange: Update<SlideOf<'spotlight'>>; buildingPhotos?: AuthorizedBuildingPhoto[];
}) {
  const variant = resolveSpotlightVariant(slide);
  const image = variant !== 'data-only' ? slide.image : undefined;
  const picker = <PhotoPicker images={slide.image ? [slide.image] : []}
    buildingPhotos={buildingPhotos} buildingName={slide.buildingName}
    preview={image && <Photo media={image} />} label={image ? '更换楼宇图片' : undefined}
    onSelect={next => onChange({
      ...slide, image: next,
      variant: !next ? 'data-only' : slide.variant === 'data-only' ? 'photo-left' : slide.variant,
    })} />;

  return <div className={styles.spotlight} data-layout={variant}>
    {image && <div className={styles.spotlightPhoto}>{picker}</div>}
    <div className={styles.spotlightText}>
      <section className={styles.factPanel}>
        {!image && <h3 className={styles.building}>
          <InlineText label="楼宇名称" value={slide.buildingName} onChange={buildingName => onChange({ ...slide, buildingName })} />
        </h3>}
        <FactList items={slide.facts} label="楼宇" primary={!image} onChange={facts => onChange({ ...slide, facts })} />
        {!image && picker}
      </section>
      <Notes items={slide.highlights} onChange={highlights => onChange({ ...slide, highlights })} className={styles.notesStack} />
    </div>
  </div>;
}

function ScoreBar({ value, color }: { value: number; color?: string }) {
  return <span className={styles.scoreBar} aria-hidden="true"><span style={{ width: percent(value), background: color }} /></span>;
}

function Comparison({ slide, onChange }: { slide: SlideOf<'comparison'>; onChange: Update<SlideOf<'comparison'>> }) {
  const focusColumn = useRef<string | null>(null);
  const { columns, options } = slide;

  function addColumn() {
    if (columns.length >= 6) return;
    const key = crypto.randomUUID();
    focusColumn.current = key;
    onChange({ ...slide, columns: [...columns, { key, label: '新项目' }] });
  }

  function editOption(index: number, patch: Partial<(typeof options)[number]>) {
    onChange({ ...slide, options: options.map((option, i) => i === index ? { ...option, ...patch } : option) });
  }

  function removeColumn(key: string) {
    if (columns.length <= 1) return;
    onChange({
      ...slide,
      columns: columns.filter(item => item.key !== key),
      options: options.map(option => {
        const nextValues = { ...option.values };
        delete nextValues[key];
        return { ...option, values: nextValues };
      }),
    });
  }

  function columnLabel(column: (typeof columns)[number]) {
    return <span className={styles.columnHeaderCell}>
      <InlineText label={`对比项目：${column.label}`} value={column.label}
        inputRef={element => {
          if (element && focusColumn.current === column.key) {
            focusColumn.current = null;
            element.focus();
            element.select();
          }
        }}
        onChange={label => onChange({
          ...slide, columns: columns.map(item => item.key === column.key ? { ...item, label } : item),
        })} />
      {columns.length > 1 && <button type="button" className={styles.removeColBtn}
        aria-label={`删除列 ${column.label}`} title="删除该列" onClick={() => removeColumn(column.key)}>
        <X size={13} aria-hidden="true" />
      </button>}
    </span>;
  }

  function building(index: number) {
    return <InlineText label={`楼宇名称 ${index + 1}`} value={options[index].name}
      onChange={name => editOption(index, { name })} />;
  }

  function cell(index: number, { key, label }: (typeof columns)[number]) {
    const option = options[index];
    return <InlineText label={`${option.name} · ${label.replace(/\n/g, ' ')}`}
      value={Object.hasOwn(option.values, key) ? String(option.values[key]) : ''} placeholder="—"
      onChange={value => {
        const values = { ...option.values, [key]: value };
        if (!value.trim()) delete values[key];
        editOption(index, { values });
      }} />;
  }

  const recommendation = <span className={styles.recommended}>首选推荐</span>;
  return <div className={styles.comparison}>
    {slide.variant === 'matrix-table' ? (
      <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="楼宇对比表">
        <table className={`${styles.table} ${styles.comparisonTable}`}>
          <thead><tr><th scope="col">楼宇</th>{columns.map(column =>
            <th key={column.key} scope="col" data-numeric={column.numeric}>{columnLabel(column)}</th>,
          )}</tr></thead>
          <tbody>{options.map(({ recommended }, index) => <tr key={index} data-recommended={recommended}>
            <th scope="row">{building(index)}{recommended && recommendation}</th>{columns.map(column =>
              <td key={column.key} data-numeric={column.numeric}>{cell(index, column)}</td>,
            )}
          </tr>)}</tbody>
        </table>
      </div>
    ) : <div className={styles.comparisonCards} data-count={options.length} data-layout={slide.variant}>
      {options.map(({ score, recommended }, index) => <section key={index} data-recommended={recommended}>
        <h3>{building(index)}</h3>
        {recommended && recommendation}
        {slide.variant === 'score-cards' && score !== undefined && <div className={styles.scoreLine}>
          <ScoreBar value={score} /><strong>{numberText(score)}</strong>
        </div>}
        <dl>{columns.map(column => <div key={column.key}>
          <dt>{columnLabel(column)}</dt><dd data-numeric={column.numeric}>{cell(index, column)}</dd>
        </div>)}</dl>
      </section>)}
    </div>}
    <button type="button" className={styles.textButton} onClick={addColumn} disabled={columns.length >= 6}
      title={columns.length >= 6 ? '每页最多对比六项' : undefined}>
      <Plus size={16} aria-hidden="true" />加一列
    </button>
  </div>;
}

function CostModel({ slide, colors }: { slide: SlideOf<'cost-model'>; colors: readonly string[] }) {
  const { assumptions } = slide;
  const { rows, summary } = computeLeaseCostModel(assumptions, slide.candidates);
  const ledger = slide.variant === 'assumption-ledger';
  const executive = slide.variant === 'executive-ledger';
  const assumptionText = `默认装修 ${numberText(assumptions.fitOutPerSqm)} 元/㎡ · 押金 ${numberText(assumptions.depositMonths)} 个月`;
  const headers = ledger
    ? ['报价\n元/㎡/天', '物业\n元/㎡/月', '免租\n月', '递增\n%/年', '装修\n元/㎡', '押金\n万元']
    : ['经常性\n万元', '装修\n万元', '合计\n万元', '月均\n万元', '较最低\n万元'];

  return <>
    {executive && summary.lowestTotalCost !== null ? (
      <dl className={`${styles.metrics} ${styles.darkPanel} ${styles.costBand}`}>
        <div><dt>最低总成本</dt><dd>{pitchCostWan(summary.lowestTotalCost)} 万元</dd><dd>{summary.lowestCostBuilding}</dd></div>
        <div><dt>方案最大差额</dt><dd>{pitchCostDecimal(summary.spreadWan)} 万元</dd></div>
        <div><dt>测算口径</dt><dd>{numberText(assumptions.areaSqm)} ㎡／{numberText(assumptions.termMonths)} 个月</dd><dd>{assumptionText}</dd></div>
      </dl>
    ) : <p className={styles.costAssumptions}>
      {numberText(assumptions.areaSqm)} ㎡ · {numberText(assumptions.termMonths)} 个月 · {assumptionText}
    </p>}
    <div className={styles.costGrid} data-layout={slide.variant}>
      <Chart chart={pitchCostChart(rows)} colors={colors} />
      <div className={styles.costResults}>
        {!executive && <h3>{ledger ? '楼宇条款' : '支出与排名'}</h3>}
        <div className={styles.tableScroll} tabIndex={0} role="region" aria-label={ledger ? '楼宇条款' : '支出与排名'}>
          <table className={`${styles.table} ${styles.costTable}`}>
            <thead><tr><th scope="col">楼宇</th>{headers.map(header =>
              <th key={header} scope="col" data-numeric="true">{header}</th>,
            )}</tr></thead>
            <tbody>{rows.map(row => {
              const cells = ledger
                ? [pitchCostDecimal(row.quoteRentPerSqmDay), pitchCostDecimal(row.managementFeePerSqmMonth),
                  numberText(row.rentFreeMonths), numberText(row.annualEscalationPct), pitchCostDecimal(row.appliedFitOutPerSqm),
                  pitchCostWan(row.estimatedDeposit)]
                : [pitchCostWan(row.recurringCost), pitchCostWan(row.fitOutCost), pitchCostWan(row.totalCost),
                  pitchCostWan(row.monthlyAverageCost), row.rank === 1 ? '—' : pitchCostDecimal(row.differenceToLowestWan)];
              return <tr key={row.rank} data-recommended={executive && row.rank === 1}>
                <th scope="row"><span className={styles.rank}>{row.rank}</span>{row.buildingName}</th>
                {cells.map((value, i) => <td key={i} data-numeric="true">{value}</td>)}
              </tr>;
            })}</tbody>
          </table>
        </div>
        {summary.lowestTotalCost !== null && <p className={executive ? styles.visuallyHidden : styles.lowest} aria-live="polite">
          {summary.lowestCostBuilding}最低，为 {pitchCostWan(summary.lowestTotalCost)} 万元
        </p>}
      </div>
    </div>
  </>;
}

function Timeline({ slide, onChange }: { slide: SlideOf<'timeline'>; onChange: Update<SlideOf<'timeline'>> }) {
  return <ol className={styles.timeline} data-layout={slide.variant}
    style={{ '--milestones': slide.milestones.length } as CSSProperties}>
    {slide.milestones.map((item, index) => {
      const edit = (patch: Partial<typeof item>) => onChange({
        ...slide, milestones: slide.milestones.map((milestone, i) => i === index ? { ...milestone, ...patch } : milestone),
      });
      return <li key={index}>
        <div className={styles.period}><InlineText label={`第 ${index + 1} 项时间`} value={item.period} onChange={period => edit({ period })} /></div>
        <h3><InlineText label={`第 ${index + 1} 项标题`} value={item.heading} onChange={heading => edit({ heading })} /></h3>
        <p><InlineText label={`第 ${index + 1} 项正文`} value={item.body} onChange={body => edit({ body })} /></p>
      </li>;
    })}
  </ol>;
}

function Freeform({ slide, onChange, buildingPhotos }: {
  slide: SlideOf<'freeform'>; onChange: Update<SlideOf<'freeform'>>; buildingPhotos?: AuthorizedBuildingPhoto[];
}) {
  const images = slide.images ?? [];
  const gallery = slide.variant === 'gallery-strip';
  const quote = slide.variant === 'dark-quote-split';
  const [lead, ...rest] = slide.sections;
  const photos = <div className={styles.freeformPhotos}>
    <div className={styles.photoGrid} style={{ '--items': Math.max(1, images.length) } as CSSProperties}>
      {images.map((image, index) => <Photo key={index} media={image} />)}
    </div>
    <PhotoPicker images={images} multiple buildingPhotos={buildingPhotos} onSelect={image => {
      const next = !image ? [] : images.some(item => item.src === image.src)
        ? images.filter(item => item.src !== image.src) : [...images.slice(-2), image];
      onChange({ ...slide, images: next });
    }} />
  </div>;

  return <div className={styles.freeform} data-layout={slide.variant} data-photos={images.length} data-aside={Boolean(images.length || rest.length)}>
    {gallery && photos}
    {quote ? <>
      <blockquote className={`${styles.darkPanel} ${styles.quote}`}>
        <span aria-hidden="true">“</span>
        <p><InlineText label="金句正文" value={lead.body} onChange={body => onChange({ ...slide, sections: [{ ...lead, body }, ...rest] })} /></p>
        <div><InlineText label="金句标题" value={lead.heading} onChange={heading => onChange({ ...slide, sections: [{ ...lead, heading }, ...rest] })} /></div>
      </blockquote>
      <div className={styles.quoteAside}>
        {photos}
        <Notes items={rest} onChange={items => onChange({ ...slide, sections: [lead, ...items] })} className={styles.freeformNotes} />
      </div>
    </> : <Notes items={slide.sections} onChange={sections => onChange({ ...slide, sections })} className={styles.freeformNotes} />}
    {!gallery && !quote && photos}
  </div>;
}

type Metric = SlideOf<'kpi-showcase'>['metrics'][number];

function Metrics({ items, onChange, layout }: {
  items: Metric[];
  onChange: (items: Metric[]) => void;
  layout?: string;
}) {
  return <dl className={styles.metrics} data-layout={layout} style={{ '--items': items.length } as CSSProperties}>
    {items.map((item, index) => {
      const edit = (patch: Partial<Metric>) => onChange(items.map((metric, i) => i === index ? { ...metric, ...patch } : metric));
      return <div key={index} className={layout === 'featured-metric' && !index ? styles.darkPanel : undefined}>
        <dt><InlineText label={`指标 ${index + 1} 名称`} value={item.label} onChange={label => edit({ label })} /></dt>
        <dd><InlineText label={`指标 ${index + 1} 数值`} value={item.value} onChange={value => edit({ value })} /></dd>
        {item.detail && <dd><InlineText label={`指标 ${index + 1} 说明`} value={item.detail} onChange={detail => edit({ detail: detail || undefined })} /></dd>}
      </div>;
    })}
  </dl>;
}

function Conclusion({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <p className={`${styles.darkPanel} ${styles.conclusion}`}>
    <InlineText label="页面结论" value={value} onChange={onChange} />
  </p>;
}

function InlineNumber({ label, value, min, max, integer, pad, onChange }: {
  label: string; value: number; min: number; max: number; integer?: boolean; pad?: boolean;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  return <input className={styles.inlineNumber} type="number" inputMode={integer ? 'numeric' : 'decimal'}
    aria-label={label} min={min} max={max} step={integer ? 1 : 'any'}
    value={draft ?? (pad ? String(value).padStart(2, '0') : value)}
    onChange={event => {
      const input = event.currentTarget;
      setDraft(input.value);
      if (input.validity.valid && Number.isFinite(input.valueAsNumber)) onChange(input.valueAsNumber);
    }}
    onBlur={() => setDraft(undefined)} />;
}

function PropertyGallery({ slide, onChange, buildingPhotos }: {
  slide: SlideOf<'property-gallery'>; onChange: Update<SlideOf<'property-gallery'>>; buildingPhotos?: AuthorizedBuildingPhoto[];
}) {
  const { properties } = slide;
  const featured = slide.variant === 'featured-plus-two';
  const lead = Math.max(0, properties.findIndex(({ recommended }) => recommended));
  const indexes = properties.map((_, i) => i);
  const order = featured ? [lead, ...indexes.filter(i => i !== lead)] : indexes;

  return <div className={styles.propertyGallery} data-featured={featured}
    style={{ '--items': properties.length, '--others': properties.length - 1 } as CSSProperties}>
    {order.map(index => {
      const item = properties[index];
      const edit = (patch: Partial<typeof item>) => onChange({ ...slide, properties: properties.map((property, i) =>
        i === index ? { ...property, ...patch } : property,
      ) });
      return <section key={index} className={styles.property} data-recommended={item.recommended}>
        <div className={styles.propertyPhoto}>
          <PhotoPicker images={item.image ? [item.image] : []} label={`更换${item.name}图片`}
            buildingPhotos={buildingPhotos} buildingName={item.name}
            preview={item.image && <Photo media={item.image} />} onSelect={image => edit({ image })} />
          {item.recommended && <span className={styles.recommended}>首选推荐</span>}
        </div>
        <div className={styles.propertyInfo}>
          <h3><InlineText label={`候选楼宇 ${index + 1} 名称`} value={item.name} onChange={name => edit({ name })} /></h3>
          <FactList items={item.facts} label={`候选楼宇 ${index + 1} `} className={styles.propertyFacts} onChange={facts => edit({ facts })} />
        </div>
      </section>;
    })}
  </div>;
}

function DecisionMatrix({ slide, onChange, colors }: {
  slide: SlideOf<'decision-matrix'>; onChange: Update<SlideOf<'decision-matrix'>>; colors: readonly string[];
}) {
  const { matrix, pillars } = slide;

  return <>
    {slide.variant === 'three-pillar-verdict' && pillars && <Notes items={pillars}
      className={styles.pillars} onChange={next => onChange({ ...slide, pillars: next })} />}
    {slide.variant === 'weighted-bars' && matrix && (() => {
      const { weights, totals } = pitchDecisionScores(matrix);
      return <div className={styles.tableScroll} role="region" aria-label="决策评分表" tabIndex={0}>
        <table className={`${styles.table} ${styles.decisionTable}`}>
          <thead><tr><th scope="col">维度／权重</th>{matrix.options.map(({ name }, index) => <th scope="col" key={index}>
            <InlineText label={`评分方案 ${index + 1} 名称`} value={name} onChange={next => onChange({
              ...slide, matrix: { ...matrix, options: matrix.options.map((option, i) => i === index ? { ...option, name: next } : option) },
            })} />
            <span className={styles.weight} aria-live="polite">综合 {totals[index].toLocaleString('en-US', { maximumFractionDigits: 1 })}</span>
          </th>)}</tr></thead>
          <tbody>{matrix.dimensions.map(({ label }, row) => <tr key={row}>
            <th scope="row">
              <InlineText label={`评分维度 ${row + 1} 名称`} value={label} onChange={next => onChange({
                ...slide, matrix: { ...matrix, dimensions: matrix.dimensions.map((dimension, i) => i === row ? { ...dimension, label: next } : dimension) },
              })} />
              <span className={styles.weight}>{numberText(weights[row] * 100)}%</span>
            </th>
            {matrix.options.map(({ name, scores }, col) => <td key={col} data-numeric="true">
              <div className={styles.scoreLine}>
                <ScoreBar value={scores[row]} color={colors[col]} />
                <InlineNumber label={`${name} · ${label}得分`} min={0} max={100} value={scores[row]} onChange={score => onChange({
                  ...slide, matrix: { ...matrix, options: matrix.options.map((option, i) => i === col
                    ? { ...option, scores: option.scores.map((value, j) => j === row ? score : value) } : option) },
                })} />
              </div>
            </td>)}
          </tr>)}</tbody>
        </table>
      </div>;
    })()}
    <Conclusion value={slide.conclusion} onChange={conclusion => onChange({ ...slide, conclusion })} />
  </>;
}

export function SlideCanvas({ slide, themeId, deckTitle, pageNumber, onChange, buildingPhotos }: {
  slide: PitchSlide;
  themeId: PitchThemeId;
  deckTitle: string;
  pageNumber: number;
  onChange: Update<PitchSlide>;
  buildingPhotos?: AuthorizedBuildingPhoto[];
}) {
  const theme = pitchThemes[themeId];
  const isDarkHeroCover = slide.kind === 'cover' && slide.variant === 'full-bleed-hero';
  const palette = isDarkHeroCover
    ? {
        canvas: theme.darkSurface,
        surface: theme.darkSurface,
        soft: theme.darkSurface,
        ink: theme.darkInk,
        secondary: theme.darkMuted,
        accent: theme.darkAccent,
        line: 'rgba(255, 255, 255, 0.30)',
      }
    : slide.kind === 'cover' ? theme.cover ?? theme : theme;
  const variables = {
    '--slide-canvas': palette.canvas, '--slide-surface': palette.surface, '--slide-soft': palette.soft,
    '--slide-ink': palette.ink, '--slide-secondary': palette.secondary, '--slide-accent': palette.accent,
    '--slide-line': palette.line, '--slide-font': pitchTypography.fonts.web,
    '--slide-dark': theme.darkSurface, '--slide-on-dark': theme.darkInk, '--slide-muted-dark': theme.darkMuted,
    '--slide-accent-dark': theme.darkAccent, '--slide-highlight': theme.highlightSoft,
    '--hero-shade': `linear-gradient(${pitchHeroShade.map(([stop, opacity]) => `${theme.darkSurface}${Math.round(opacity * 255).toString(16).padStart(2, '0')} ${stop}%`).join(', ')})`,
  } as CSSProperties;
  const heading = <header className={styles.slideHeading}>
    <h2><InlineText label="页面标题" value={slide.title} onChange={title => onChange({ ...slide, title })} /></h2>
    {slide.subtitle ? <div className={styles.subtitle}>
      <InlineText label="页面副标题" value={slide.subtitle}
        onChange={subtitle => onChange({ ...slide, subtitle: subtitle || undefined })} />
    </div> : null}
  </header>;
  let body: ReactNode;
  switch (slide.kind) {
    case 'cover': {
      const hero = slide.variant === 'full-bleed-hero';
      const image = slide.image;
      body = <div className={styles.cover} data-image={Boolean(image)}>
        {hero && image && <div className={styles.heroBackdrop}><Photo media={{ ...image, fit: 'cover' }} /></div>}
        <div className={styles.coverCopy}>
          {heading}
          <p className={styles.recommendation}>
            <InlineText label="方案建议" value={slide.recommendation}
              onChange={recommendation => onChange({ ...slide, recommendation })} />
          </p>
        </div>
        <div className={hero ? styles.heroPicker : styles.coverMedia}>
          <PhotoPicker images={image ? [image] : []} label={image ? '更换封面图片' : undefined}
            buildingPhotos={buildingPhotos}
            preview={!hero && image ? <Photo media={image} className={styles.coverPhoto} /> : undefined}
            onSelect={next => onChange({ ...slide, image: next })} />
        </div>
      </div>;
      break;
    }
    case 'key-points':
      body = <Notes items={slide.points} onChange={points => onChange({ ...slide, points })}
        className={slide.variant === 'numbered-brief' ? styles.numberedPoints : styles.pointsGrid}
        numbered={slide.variant === 'numbered-brief' || slide.variant === 'numbered-cards'} />;
      break;
    case 'chart-insight':
      body = <>
        {slide.variant === 'kpi-band-chart' && <Metrics layout="band" items={slide.metrics ?? slide.chart.series.slice(0, 3).map(({ name, values }) => ({
          label: name, value: numberText(values[values.length - 1]),
        }))} onChange={metrics => onChange({ ...slide, metrics })} />}
        <div className={styles.insight} data-layout={slide.variant}>
          <Chart chart={slide.chart} colors={theme.chart} />
          <Notes items={slide.insights} onChange={insights => onChange({ ...slide, insights })}
            className={`${styles.insightNotes} ${slide.variant === 'kpi-band-chart' ? styles.darkPanel : ''}`} />
        </div>
      </>;
      break;
    case 'spotlight': body = <Spotlight slide={slide} onChange={onChange} buildingPhotos={buildingPhotos} />; break;
    case 'comparison': body = <Comparison slide={slide} onChange={onChange} />; break;
    case 'cost-model': body = <CostModel slide={slide} colors={theme.chart} />; break;
    case 'timeline': body = <Timeline slide={slide} onChange={onChange} />; break;
    case 'freeform': body = <Freeform slide={slide} onChange={onChange} buildingPhotos={buildingPhotos} />; break;
    case 'chapter-divider':
      body = <div className={styles.chapter} data-layout={slide.variant}>
        <div className={styles.chapterNumber}>
          <InlineNumber label="章号" min={1} max={99} integer pad value={slide.chapter}
            onChange={chapter => onChange({ ...slide, chapter })} />
        </div>
        <div className={styles.chapterCopy}>
          {heading}
          <p className={styles.chapterVerdict}><InlineText label="章节主判断" value={slide.verdict}
            onChange={verdict => onChange({ ...slide, verdict })} /></p>
          <ul>{slide.agenda.map((value, index) => <li key={index}>
            <InlineText label={`章节要点 ${index + 1}`} value={value} onChange={next => onChange({
              ...slide, agenda: slide.agenda.map((item, i) => i === index ? next : item),
            })} />
          </li>)}</ul>
        </div>
      </div>;
      break;
    case 'kpi-showcase':
      body = <>
        <Metrics items={slide.metrics} layout={slide.variant} onChange={metrics => onChange({ ...slide, metrics })} />
        <Conclusion value={slide.conclusion} onChange={conclusion => onChange({ ...slide, conclusion })} />
      </>;
      break;
    case 'property-gallery': body = <PropertyGallery slide={slide} onChange={onChange} buildingPhotos={buildingPhotos} />; break;
    case 'decision-matrix': body = <DecisionMatrix slide={slide} onChange={onChange} colors={theme.chart} />; break;
  }
  const source = [
    slide.sourceNote,
    slide.kind === 'cost-model' ? '按 365 天/年测算，物业费计全租期。报价为情景假设，押金单列。' : undefined,
  ].filter(Boolean).join(' ');

  return <article className={styles.canvas} style={variables} data-kind={slide.kind} data-variant={slide.variant} aria-label={slide.title}>
    {slide.kind !== 'cover' && slide.kind !== 'chapter-divider' && heading}
    {body}
    <footer className={styles.slideFooter}>
      {source && <p>{source}</p>}
      <div><span>{deckTitle}</span><span>{String(pageNumber).padStart(2, '0')}</span></div>
    </footer>
  </article>;
}
