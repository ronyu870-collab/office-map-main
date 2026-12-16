import { normalizePitchSlideSource, quarterlyPitchSource } from './provenance';
import { pitchLocationFromCandidates, refreshPitchLocation } from './location-catalog';
import { editPlainPitchText, pitchTextRuns, plainPitchText, replacePitchSelection, slicePitchRuns, type PitchTextRun } from './emphasis';
import { DAYS_PER_RENT_MONTH } from './cost-model';
import { pitchCopy } from './locale';
import { localizedNameForms, localizedTerm } from './localized-copy';
import { matchPitchPhoto, pitchMediaCatalog } from './media-catalog';
import type { RecordPitchMarketUse } from './market-request';
import type { PitchMarketSnapshot } from './outline-types';
import type { PitchBuilding } from './server-data';
import { pitchDeckSchema, type LeaseCostCandidate, type PitchDeck, type PitchSlide } from './types';

const pending = '待核实';
const numFmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const pctFmt = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 });
const measure = (value: number | null | undefined, unit = '') =>
  value == null ? pending : `${numFmt.format(value)}${unit ? ` ${unit}` : ''}`;
const gradeName = (grade?: string) =>
  grade ? ({ A: '甲级', P: '超甲级', B: '乙级' } as Record<string, string>)[grade] ?? grade : pending;

const officialComparisonKeys = new Set(['market', 'rent', 'vacancy', 'area', 'grade', 'quarter']);
const scenarioFee = 30;
const scenarioDailyRent = 6;

function rentRef(row: PitchBuilding, market?: PitchMarketSnapshot, record?: RecordPitchMarketUse) {
  if (row.effectiveRent != null) return { value: row.effectiveRent / DAYS_PER_RENT_MONTH, basis: '楼宇净有效租金折算' };
  const series = market?.series.find(s => s.name === row.submarket && (s.metric ?? 'rent') === 'rent');
  const marketRent = series?.values.at(-1), period = series?.categories.at(-1);
  if (series && marketRent != null && period) {
    record?.({ name: series.name, metric: 'rent', periods: [period] });
    return { value: marketRent / DAYS_PER_RENT_MONTH, basis: '商圈净有效租金折算' };
  }
  return { value: scenarioDailyRent, basis: `情景价 ${scenarioDailyRent} 元/㎡/天` };
}

function officialValues(row: PitchBuilding): Record<string, string | number> {
  return {
    market: row.submarket,
    rent: row.effectiveRent ?? pending,
    vacancy: row.vacancyRate == null ? pending : pctFmt.format(row.vacancyRate),
    area: row.totalArea ?? pending,
    grade: gradeName(row.grade),
    quarter: row.quarterLabel ?? pending,
  };
}

function syncCoverSummary(value: string, candidates: readonly PitchBuilding[]) {
  const plain = plainPitchText(value);
  const match = /^本轮核验[^\S\n]*([^\n。]+)。/.exec(plain);
  if (!match) return value;
  const names = candidates.slice(0, 3).map(row => row.name);
  const suffix = candidates.length > 3 ? `等 ${candidates.length} 栋楼宇` : '';
  if (names.join('、') + suffix === match[1]) return value;

  const runs = pitchTextRuns(value);
  const start = match[0].length - match[1].length - 1;
  const end = match[0].length - 1;
  const oldSuffix = /等 \d+ 栋楼宇$/.exec(match[1])?.[0] ?? '';
  const namesEnd = end - oldSuffix.length;
  const nameRuns = slicePitchRuns(runs, start, namesEnd);
  const listEmphasized: PitchTextRun['emphasis'] = nameRuns.every(run => run.emphasis || !run.text.trim()) ? true : undefined;
  let offset = start;
  const separators: PitchTextRun[][] = [];
  const prior = new Map(plain.slice(start, namesEnd).split('、').map(name => {
    const styled = slicePitchRuns(runs, offset, offset + name.length);
    offset += name.length;
    if (offset < namesEnd) separators.push(slicePitchRuns(runs, offset, offset + 1));
    offset++;
    return [name, styled] as const;
  }));
  const replacement = names.flatMap<PitchTextRun>((name, index) => [
    ...(index ? separators[index - 1] ?? [{ text: '、', emphasis: listEmphasized }] : []),
    ...(prior.get(name) ?? [{ text: name, emphasis: listEmphasized }]),
  ]);
  if (suffix) replacement.push(...(suffix === oldSuffix ? slicePitchRuns(runs, namesEnd, end) : [{ text: suffix, emphasis: listEmphasized }]));
  return replacePitchSelection(value, start, end, replacement);
}

/**
 * Syncs all building-linked slides in an active deck when the consultant adds,
 * removes, or swaps candidate buildings—while preserving hand-written titles,
 * custom comparison columns, custom cell notes, custom photos, and lease terms.
 */
export async function syncDeckWithCandidates(
  deck: PitchDeck,
  candidates: readonly PitchBuilding[],
  market?: PitchMarketSnapshot,
  recordMarket?: RecordPitchMarketUse,
): Promise<{ deck: PitchDeck; summary: string }> {
  if (!candidates.length) {
    return { deck, summary: '至少保留 1 栋候选楼宇后再同步方案。' };
  }
  const byName = new Map(candidates.map(b => [b.name, b]));
  const candidateByDisplayName = new Map(candidates.flatMap(row => [...localizedNameForms(row.name)].map(name => [name, row] as const)));
  const matchDisplayName = (name: string) => candidateByDisplayName.get(plainPitchText(name));
  const tr = (zh: string, en: string) => pitchCopy(deck.language, zh, en);
  const nameFor = (row: PitchBuilding) => localizedTerm(row.name, deck.language, 'name');
  const marketFor = (row: PitchBuilding) => localizedTerm(row.submarket, deck.language, 'submarket');
  const photoFor = (row: PitchBuilding) => row.photoSrc ? { src: row.photoSrc, alt: row.name } : undefined;
  const leaseTerms = deck.slides.filter(slide => slide.kind === 'cost-model').flatMap(slide => slide.candidates);
  const linkedNames = [...new Set(deck.slides.flatMap(slide => {
    switch (slide.kind) {
      case 'dual-showcase': return slide.properties.map(item => item.name);
      case 'property-gallery': return slide.properties.map(item => item.name);
      case 'comparison': return slide.options.map(item => item.name);
      case 'cost-model': return slide.candidates.map(item => item.buildingName);
      case 'spotlight': return [slide.buildingName];
      default: return [];
    }
  }).map(plainPitchText))];
  const updatedAreas = new Set<string>();

  function references(oldNames: string[], nextRows: readonly PitchBuilding[]) {
    const retained = new Set(oldNames.map(matchDisplayName));
    const additions = nextRows.filter(row => !retained.has(row));
    const replacements = new Map<string, string>();
    oldNames.filter(name => !nextRows.some(row => row === matchDisplayName(name))).forEach((name, index) => {
      const replacement = additions[index];
      for (const alias of localizedNameForms(name)) {
        const eastAsian = /\p{Script=Han}/u.test(alias);
        replacements.set(alias, replacement
          ? (eastAsian ? replacement.name : localizedTerm(replacement.name, 'en', 'name'))
          : (eastAsian ? '本轮候选楼宇' : 'current shortlist'));
      }
    });
    const patterns = [...replacements.keys()].sort((a, b) => b.length - a.length).map(name => {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return /\p{Script=Han}/u.test(name) ? escaped : `(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`;
    });
    const matcher = patterns.length ? new RegExp(patterns.join('|'), 'gu') : undefined;
    return (text: string) => {
      if (!matcher) return text;
      const plain = plainPitchText(text);
      const next = plain.replace(matcher, match => replacements.get(match) ?? match);
      return next === plain ? text : editPlainPitchText(text, next);
    };
  }

  const catalogLocation = deck.slides.some(slide => slide.kind === 'location-schematic' && slide.followCandidates)
    ? await pitchLocationFromCandidates(candidates, deck.language) : undefined;
  const nextSlides: PitchSlide[] = deck.slides.map(slide => {
    // Sync retains authored labels and notes. Only a previously confirmed official
    // slide can keep that attribution while some of its content is retained.
    const refreshSource = (rows: readonly PitchBuilding[], hasManualContent = false, note?: string) =>
      quarterlyPitchSource(rows.map(row => row.provenance === 'official_locked'
        && (hasManualContent || slide.provenance !== 'official_locked') ? { ...row, provenance: 'unverified' } : row),
      deck.language, 'building', note);
    switch (slide.kind) {
      case 'cover': {
        const nextRec = syncCoverSummary(slide.recommendation, candidates);
        if (nextRec !== slide.recommendation) updatedAreas.add('封面候选摘要');
        return nextRec === slide.recommendation ? slide : { ...slide, recommendation: nextRec };
      }

      case 'location-schematic':
        if (!slide.followCandidates || !catalogLocation) return slide;
        updatedAreas.add('区位图');
        return refreshPitchLocation(slide, catalogLocation, deck.language);

      case 'comparison': {
        if (candidates.length < 2) return slide;
        const previousByName = new Map(slide.options.map(opt => [plainPitchText(opt.name), opt]));
        const subset = candidates.slice(0, 4);
        const options = subset.map(row => {
          const prev = previousByName.get(row.name);
          const fresh = officialValues(row);
          const values: Record<string, string | number> = {};
          for (const col of slide.columns) {
            if (officialComparisonKeys.has(col.key) && col.key in fresh) {
              values[col.key] = fresh[col.key];
            } else if (prev && Object.hasOwn(prev.values, col.key)) {
              values[col.key] = prev.values[col.key];
            }
          }
          return {
            name: prev?.name ?? row.name,
            values,
            ...(prev?.score !== undefined && { score: prev.score }),
            ...(prev?.recommended !== undefined && { recommended: prev.recommended }),
          };
        });
        updatedAreas.add('对比表');
        const hasManualMetrics = slide.columns.some(column => !officialComparisonKeys.has(column.key))
          || slide.options.some(row => row.score !== undefined);
        const source = refreshSource(subset, hasManualMetrics);
        return { ...slide, options, ...source };
      }

      case 'dual-showcase': {
        const subset = candidates.slice(0, 3);
        const oldNames = slide.properties.map(item => plainPitchText(item.name));
        const replace = references(oldNames, subset);
        const previous = new Map(slide.properties.map(item => [matchDisplayName(item.name), item]));
        const priorPreferred = slide.properties.find(item => item.recommended);
        const priorPreferredRow = priorPreferred && matchDisplayName(priorPreferred.name);
        const preferred = priorPreferred && (priorPreferredRow && subset.includes(priorPreferredRow) ? priorPreferredRow : subset[0]);
        const changed = oldNames.length !== subset.length || subset.some(row => !previous.has(row));
        const properties = subset.map(row => {
          const prior = previous.get(row);
          const terms = leaseTerms.find(item => matchDisplayName(item.buildingName) === row);
          const area = row.vacantArea ?? row.totalArea;
          const knownArea = row.vacantArea != null
            ? (deck.language === 'bilingual' ? '空置 / Vacant area' : tr('空置面积', 'Vacant area'))
            : (deck.language === 'bilingual' ? '总面积 / Total area' : tr('季度总面积', 'Total area'));
          const rent = row.rentPerSqmDay == null
            ? measure(row.effectiveRent, deck.language === 'en' ? 'RMB/m²/mo' : '元/㎡/月')
            : measure(row.rentPerSqmDay, deck.language === 'en' ? 'RMB/m²/day' : '元/㎡/天');
          const freeRent = prior?.facts.find(fact => /免租|rent.free/i.test(fact.label))?.value;
          const facts = [
            { label: area == null ? tr('面积', 'Area') : knownArea, value: measure(area, deck.language === 'en' ? 'm²' : '㎡') },
            { label: row.rentPerSqmDay == null ? tr('净有效租金', 'Eff. rent') : tr('日租金', 'Daily rent'), value: rent },
            prior?.facts.find(fact => !/面积|area|租金|rent|物业费|mgmt fee/i.test(fact.label)) ??
              { label: tr('物业费', 'Mgmt fee'), value: measure(row.managementFee, deck.language === 'en' ? 'RMB/m²/mo' : '元/㎡/月') },
            { label: tr('免租期', 'Rent-free'), value: terms ? measure(terms.rentFreeMonths, deck.language === 'en' ? 'mo' : '个月') : freeRent ?? pending },
          ].map(fact => fact.value === pending ? { ...fact, value: tr(pending, 'Pending') } : fact);
          return {
            ...prior, name: prior?.name ?? nameFor(row), submarket: marketFor(row),
            tagline: prior?.tagline ?? marketFor(row), recommended: row === preferred,
            role: row === preferred && !prior?.recommended ? undefined : prior?.role,
            image: prior?.image ?? matchPitchPhoto({ use: 'market', submarket: row.submarket, authorized: photoFor(row) }),
            specs: [marketFor(row), row.metroSummary].filter(Boolean).join(' · '),
            headlineMetric: rent === pending ? undefined : rent,
            facts,
          };
        });
        updatedAreas.add('楼宇对标画册');
        const takeaway = replace(slide.takeaway);
        const hasCatalogPhoto = properties.some(item => pitchMediaCatalog.some(photo => photo.src === item.image.src));
        const hasManualTerms = leaseTerms.length || slide.properties.some(property =>
          property.facts.some(fact => !/商圈|楼宇等级|租金|rent|面积|area|物业费|mgmt fee/i.test(fact.label)));
        const source = refreshSource(subset, Boolean(hasManualTerms), hasCatalogPhoto ? tr('图库图片为环境参考', 'Reference photography') : undefined);
        return { ...slide, title: replace(slide.title), properties,
          takeaway: takeaway === slide.takeaway ? takeaway : tr('核对候选楼宇报价、免租期与交付条件', 'Verify asking rents, rent-free periods and handover terms'),
          takeawayMetric: changed ? undefined : slide.takeawayMetric,
          speakerNotes: slide.speakerNotes && replace(slide.speakerNotes) === slide.speakerNotes ? slide.speakerNotes : undefined,
          ...source };
      }

      case 'executive-summary': {
        const barNames = slide.bars?.map(item => plainPitchText(item.name)) ?? [];
        const oldNames = linkedNames.length ? linkedNames : barNames;
        const replace = references(oldNames, candidates);
        const title = replace(slide.title);
        const verdict = replace(slide.verdict);
        const rationale = slide.rationale.map(item => ({ heading: replace(item.heading), body: replace(item.body) }));
        const actions = slide.actions.map(item => ({ ...item, heading: replace(item.heading), body: replace(item.body) }));
        const metrics = slide.metrics.map(item => {
          const label = replace(item.label);
          const detail = item.detail && replace(item.detail);
          return label === item.label && detail === item.detail ? item : { ...item, label, detail, value: '—', delta: undefined };
        });
        const bars = slide.bars?.flatMap(item => {
          const row = matchDisplayName(item.name);
          if (row) return [{ ...item, name: plainPitchText(item.name) === nameFor(row) ? item.name : nameFor(row), sub: marketFor(row) }];
          // A previous building's cost cannot be attributed to its replacement.
          return oldNames.includes(plainPitchText(item.name)) ? [] : [item];
        });
        const speakerNotes = slide.speakerNotes && replace(slide.speakerNotes) === slide.speakerNotes ? slide.speakerNotes : undefined;
        const next = { ...slide, title, verdict, rationale, actions, metrics, speakerNotes, bars: bars?.length ? bars : undefined };
        if (JSON.stringify(next) === JSON.stringify(slide)) return slide;
        updatedAreas.add('执行摘要');
        return next;
      }

      case 'property-gallery': {
        if (candidates.length < 2) return slide;
        const prior = new Map(slide.properties.map(p => [plainPitchText(p.name), p]));
        const properties = candidates.slice(0, 4).map((row, idx) => ({
          name: prior.get(row.name)?.name ?? row.name,
          ...(idx === 0 && slide.properties[0]?.recommended ? { recommended: true } : {}),
          image: prior.get(row.name)?.image ?? (row.photoSrc ? { src: row.photoSrc, alt: row.name } : undefined),
          facts: [
            { label: '商圈', value: row.submarket },
            { label: '楼宇等级', value: gradeName(row.grade) },
            { label: '净有效租金', value: measure(row.effectiveRent, '元/㎡/月') },
          ],
        }));
        updatedAreas.add('楼宇画廊');
        return { ...slide, properties, ...refreshSource(candidates.slice(0, 4)) };
      }

      case 'spotlight': {
        const previousName = plainPitchText(slide.buildingName);
        const matched = byName.get(previousName) ?? candidates[0];
        const renamed = matched.name !== previousName;
        const nextTitle = renamed
          ? editPlainPitchText(slide.title, plainPitchText(slide.title).replace(previousName, matched.name))
          : slide.title;
        const nextImage = renamed
          ? (matched.photoSrc ? { src: matched.photoSrc, alt: matched.name } : undefined)
          : slide.image;
        updatedAreas.add('单楼精讲');
        return {
          ...slide,
          title: nextTitle,
          buildingName: renamed ? matched.name : slide.buildingName,
          variant: nextImage ? slide.variant : 'data-only',
          image: nextImage,
          facts: [
            { label: '商圈', value: matched.submarket },
            { label: '楼宇等级', value: gradeName(matched.grade) },
            { label: '净有效租金', value: measure(matched.effectiveRent, '元/㎡/月') },
            { label: '空置率', value: matched.vacancyRate == null ? pending : pctFmt.format(matched.vacancyRate) },
            { label: '季度总面积', value: measure(matched.totalArea, '㎡') },
          ],
          ...refreshSource([matched], renamed),
        };
      }

      case 'cost-model': {
        const prevByBuilding = new Map(slide.candidates.flatMap(candidate => {
          const row = byName.get(candidate.buildingName) ?? matchDisplayName(candidate.buildingName);
          return row ? [[row, candidate] as const] : [];
        }));
        const recommended = slide.recommendedBuilding
          ? byName.get(slide.recommendedBuilding) ?? matchDisplayName(slide.recommendedBuilding) : undefined;
        const bases = new Set<string>();
        const nextCandidates: LeaseCostCandidate[] = candidates.slice(0, 6).map(row => {
          const prev = prevByBuilding.get(row);
          const fromReference = !prev && row.rentPerSqmDay == null;
          const ref = rentRef(row, market, fromReference ? recordMarket : undefined);
          if (fromReference) bases.add(ref.basis);
          return {
            buildingName: row.name,
            submarket: row.submarket,
            quoteRentPerSqmDay: prev ? prev.quoteRentPerSqmDay : (row.rentPerSqmDay ?? ref.value),
            managementFeePerSqmMonth: prev ? prev.managementFeePerSqmMonth : (row.managementFee ?? scenarioFee),
            rentFreeMonths: prev?.rentFreeMonths ?? 0,
            annualEscalationPct: prev?.annualEscalationPct ?? 0,
            ...(prev?.fitOutPerSqm !== undefined && { fitOutPerSqm: prev.fitOutPerSqm }),
          };
        });
        const sourceNote = [
          bases.size ? tr(`缺报价用${[...bases].join('、')}估算`, 'Missing quotes are estimated') : null,
          candidates.slice(0, 6).some(r => r.managementFee == null)
            ? tr(`缺物业费按 ${scenarioFee} 元/㎡/月估算`, `Missing management fees assume RMB ${scenarioFee}/m²/mo`) : null,
        ].filter(Boolean).join(' · ');
        updatedAreas.add('成本测算');
        const recommendedBuilding = nextCandidates.find(candidate => candidate.buildingName === recommended?.name)?.buildingName;
        return { ...slide, candidates: nextCandidates, recommendedBuilding,
          ...quarterlyPitchSource([{ provenance: 'simulated' }], deck.language, undefined, sourceNote) };
      }

      default:
        return slide;
    }
  });

  const summary = updatedAreas.size
    ? `已同步更新${[...updatedAreas].join('、')}，并保留手改列、条款与自定义内容。`
    : '候选楼宇清单已更新。';

  return {
    deck: pitchDeckSchema.parse({ ...deck, slides: nextSlides.map(slide => normalizePitchSlideSource(slide, deck.language)) }),
    summary,
  };
}
