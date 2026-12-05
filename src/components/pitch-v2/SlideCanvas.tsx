import Image from 'next/image';
import { ImagePlus, Plus } from 'lucide-react';
import { useRef, type CSSProperties, type ReactNode } from 'react';
import { computeLeaseCostModel } from '@/src/lib/pitch-v2/cost-model';
import {
  pitchChartScale, pitchCostChart, pitchCostDecimal, pitchCostWan, pitchThemes,
  pitchTypography, resolveSpotlightVariant,
} from '@/src/lib/pitch-v2/themes';
import type { PitchChart, PitchMedia, PitchSlide, PitchThemeId } from '@/src/lib/pitch-v2/types';
import styles from './pitch-v2.module.css';

type Note = { heading: string; body: string };
type SlideOf<K extends PitchSlide['kind']> = Extract<PitchSlide, { kind: K }>;
type Update<S> = (slide: S) => void;

export const samplePhotos = [
  { src: '/occupier-insights/office-skyline.webp', alt: '城市天际线' },
  { src: '/occupier-insights/office-district.webp', alt: '商圈街景' },
  { src: '/occupier-insights/office-interior.webp', alt: '办公空间' },
  { src: '/occupier-insights/office-cover.webp', alt: '办公楼外观' },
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

function PhotoPicker({ images, multiple = false, onSelect }: {
  images: PitchMedia[];
  multiple?: boolean;
  onSelect: (image?: PitchMedia) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  function select(image?: PitchMedia) {
    onSelect(image);
    if (menu.current) menu.current.open = false;
  }

  return <details ref={menu} className={styles.photoPicker}>
    <summary className={styles.textButton}><ImagePlus size={16} aria-hidden="true" />{images.length ? '换图片' : '加图片'}</summary>
    <div className={styles.photoOptions}>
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

function Spotlight({ slide, onChange }: { slide: SlideOf<'spotlight'>; onChange: Update<SlideOf<'spotlight'>> }) {
  const variant = resolveSpotlightVariant(slide);
  const image = variant !== 'data-only' ? slide.image : undefined;
  const picker = <PhotoPicker images={slide.image ? [slide.image] : []} onSelect={next => onChange({
    ...slide,
    image: next,
    variant: next ? (variant === 'data-only' ? 'photo-left' : variant) : 'data-only',
  })} />;
  const facts = <dl className={styles.facts}>{slide.facts.map(({ label, value }, index) => (
    <div key={index}><dt>{label}</dt><dd>{value}</dd></div>
  ))}</dl>;

  return <div className={styles.spotlight} data-layout={variant}>
    {image && <div className={styles.spotlightPhoto}><Photo media={image} />{picker}</div>}
    <div className={styles.spotlightText}>
      <section className={styles.factPanel}>
        {!image && <h3 className={styles.building}>{slide.buildingName}</h3>}
        {facts}
        {!image && picker}
      </section>
      <Notes items={slide.highlights} onChange={highlights => onChange({ ...slide, highlights })} className={styles.notesStack} />
    </div>
  </div>;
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

  function columnLabel(column: (typeof columns)[number]) {
    return <InlineText label={`对比项目：${column.label}`} value={column.label}
      inputRef={element => {
        if (element && focusColumn.current === column.key) {
          focusColumn.current = null;
          element.focus();
          element.select();
        }
      }}
      onChange={label => onChange({
        ...slide, columns: columns.map(item => item.key === column.key ? { ...item, label } : item),
      })} />;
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

  return <div className={styles.comparison}>
    {slide.variant === 'matrix-table' ? (
      <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="楼宇对比表">
        <table className={`${styles.table} ${styles.comparisonTable}`}>
          <thead><tr><th scope="col">楼宇</th>{columns.map(column =>
            <th key={column.key} scope="col" data-numeric={column.numeric}>{columnLabel(column)}</th>,
          )}</tr></thead>
          <tbody>{options.map((_, index) => <tr key={index}>
            <th scope="row">{building(index)}</th>{columns.map(column =>
              <td key={column.key} data-numeric={column.numeric}>{cell(index, column)}</td>,
            )}
          </tr>)}</tbody>
        </table>
      </div>
    ) : <div className={styles.comparisonCards} data-count={options.length}>
      {options.map((_, index) => <section key={index}>
        <h3>{building(index)}</h3>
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
  const headers = ledger
    ? ['报价\n元/㎡/天', '物业\n元/㎡/月', '免租\n月', '递增\n%/年', '装修\n元/㎡', '押金\n万元']
    : ['租金与物业', '装修', '租期合计', '月均', '较最低'];

  return <>
    <p className={styles.costAssumptions}>
      {numberText(assumptions.areaSqm)} ㎡ · {numberText(assumptions.termMonths)} 个月 ·
      {' '}默认装修 {numberText(assumptions.fitOutPerSqm)} 元/㎡ · 押金 {numberText(assumptions.depositMonths)} 个月
    </p>
    <div className={styles.costGrid} data-layout={slide.variant}>
      <Chart chart={pitchCostChart(rows)} colors={colors} />
      <div className={styles.costResults}>
        <h3>{ledger ? '楼宇条款' : '支出与排名（万元）'}</h3>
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
              return <tr key={row.rank}>
                <th scope="row"><span className={styles.rank}>{row.rank}</span>{row.buildingName}</th>
                {cells.map((value, i) => <td key={i} data-numeric="true">{value}</td>)}
              </tr>;
            })}</tbody>
          </table>
        </div>
        {summary.lowestTotalCost !== null && <p className={styles.lowest} aria-live="polite">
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
        <div className={styles.period}>{item.period}</div>
        <h3><InlineText label={`第 ${index + 1} 项标题`} value={item.heading} onChange={heading => edit({ heading })} /></h3>
        <p><InlineText label={`第 ${index + 1} 项正文`} value={item.body} onChange={body => edit({ body })} /></p>
      </li>;
    })}
  </ol>;
}

function Freeform({ slide, onChange }: { slide: SlideOf<'freeform'>; onChange: Update<SlideOf<'freeform'>> }) {
  const images = slide.images ?? [];
  return <div className={styles.freeform} data-layout={slide.variant} data-photos={images.length}>
    <Notes items={slide.sections} onChange={sections => onChange({ ...slide, sections })} className={styles.freeformNotes} />
    <div className={styles.freeformPhotos}>
      {images.map(image => <Photo key={image.src} media={image} />)}
      <PhotoPicker images={images} multiple onSelect={image => {
        const next = !image ? [] : images.some(item => item.src === image.src)
          ? images.filter(item => item.src !== image.src) : [...images.slice(-1), image];
        onChange({ ...slide, images: next });
      }} />
    </div>
  </div>;
}

export function SlideCanvas({ slide, themeId, deckTitle, pageNumber, onChange }: {
  slide: PitchSlide;
  themeId: PitchThemeId;
  deckTitle: string;
  pageNumber: number;
  onChange: Update<PitchSlide>;
}) {
  const theme = pitchThemes[themeId];
  const palette = slide.kind === 'cover' ? theme.cover ?? theme : theme;
  const variables = {
    '--slide-canvas': palette.canvas, '--slide-surface': palette.surface, '--slide-soft': palette.soft,
    '--slide-ink': palette.ink, '--slide-secondary': palette.secondary, '--slide-accent': palette.accent,
    '--slide-line': palette.line, '--slide-font': pitchTypography.fonts.web,
  } as CSSProperties;
  const heading = <header className={styles.slideHeading}>
    <h2><InlineText label="页面标题" value={slide.title} onChange={title => onChange({ ...slide, title })} /></h2>
    {slide.subtitle ? <div className={styles.subtitle}>
      <InlineText label="页面副标题" value={slide.subtitle} placeholder="添加副标题"
        onChange={subtitle => onChange({ ...slide, subtitle: subtitle || undefined })} />
    </div> : null}
  </header>;
  let body: ReactNode;
  switch (slide.kind) {
    case 'cover': {
      const split = slide.variant === 'editorial-split' && Boolean(slide.image);
      body = <div className={styles.cover} data-split={split}>
        <div className={styles.coverCopy}>
          {heading}
          <p className={styles.recommendation}>
            <InlineText label="方案建议" value={slide.recommendation}
              onChange={recommendation => onChange({ ...slide, recommendation })} />
          </p>
        </div>
        {slide.image && <Photo media={slide.image} className={styles.coverPhoto} />}
      </div>;
      break;
    }
    case 'key-points':
      body = <Notes items={slide.points} onChange={points => onChange({ ...slide, points })}
        className={slide.variant === 'structured-grid' ? styles.pointsGrid : styles.numberedPoints}
        numbered={slide.variant === 'numbered-brief'} />;
      break;
    case 'chart-insight':
      body = <div className={styles.insight} data-layout={slide.variant}>
        <Chart chart={slide.chart} colors={theme.chart} />
        <Notes items={slide.insights} onChange={insights => onChange({ ...slide, insights })} className={styles.insightNotes} />
      </div>;
      break;
    case 'spotlight': body = <Spotlight slide={slide} onChange={onChange} />; break;
    case 'comparison': body = <Comparison slide={slide} onChange={onChange} />; break;
    case 'cost-model': body = <CostModel slide={slide} colors={theme.chart} />; break;
    case 'timeline': body = <Timeline slide={slide} onChange={onChange} />; break;
    case 'freeform': body = <Freeform slide={slide} onChange={onChange} />; break;
  }
  const source = [
    slide.sourceNote,
    slide.kind === 'cost-model' ? '按 365 天/年测算，物业费计全租期。报价为情景假设，押金单列。' : undefined,
  ].filter(Boolean).join(' ');

  return <article className={styles.canvas} style={variables} data-kind={slide.kind} aria-label={slide.title}>
    {slide.kind !== 'cover' && heading}
    {body}
    <footer className={styles.slideFooter}>
      {source && <p>{source}</p>}
      <div><span>{deckTitle}</span><span>{String(pageNumber).padStart(2, '0')}</span></div>
    </footer>
  </article>;
}
