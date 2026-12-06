import { DAYS_PER_RENT_MONTH } from './cost-model';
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

function quarterNote(buildings: readonly PitchBuilding[]) {
  const quarters = [...new Set(buildings.flatMap(row => row.quarterLabel ?? []))].sort();
  return quarters.length ? `高力国际正式季度数据 · ${quarters.join('、')}` : undefined;
}

function rentRef(row: PitchBuilding, market?: PitchMarketSnapshot) {
  const marketRent = market?.series.find(s => s.name === row.submarket && (s.metric ?? 'rent') === 'rent')?.values.at(-1);
  if (row.effectiveRent != null) return { value: row.effectiveRent / DAYS_PER_RENT_MONTH, basis: '楼宇净有效租金折算' };
  if (marketRent != null) return { value: marketRent / DAYS_PER_RENT_MONTH, basis: '商圈正式净有效租金折算' };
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

/**
 * Syncs all building-linked slides in an active deck when the consultant adds,
 * removes, or swaps candidate buildings—while preserving hand-written titles,
 * custom comparison columns, custom cell notes, custom photos, and lease terms.
 */
export function syncDeckWithCandidates(
  deck: PitchDeck,
  candidates: readonly PitchBuilding[],
  market?: PitchMarketSnapshot,
): { deck: PitchDeck; summary: string } {
  if (!candidates.length) {
    return { deck, summary: '至少保留 1 栋候选楼宇后再同步方案。' };
  }
  const byName = new Map(candidates.map(b => [b.name, b]));
  const updatedAreas = new Set<string>();

  const nextSlides: PitchSlide[] = deck.slides.map(slide => {
    switch (slide.kind) {
      case 'cover': {
        const namesText = candidates.slice(0, 3).map(b => b.name).join('、')
          + (candidates.length > 3 ? `等 ${candidates.length} 栋楼宇` : '');
        const nextRec = slide.recommendation.replace(
          /^本轮核验\s+[^\n。]+。/,
          `本轮核验 ${namesText}。`,
        );
        if (nextRec !== slide.recommendation) updatedAreas.add('封面候选摘要');
        return nextRec === slide.recommendation ? slide : { ...slide, recommendation: nextRec };
      }

      case 'comparison': {
        if (candidates.length < 2) return slide;
        const previousByName = new Map(slide.options.map(opt => [opt.name, opt]));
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
            name: row.name,
            values,
            ...(prev?.score !== undefined && { score: prev.score }),
            ...(prev?.recommended !== undefined && { recommended: prev.recommended }),
          };
        });
        updatedAreas.add('对比表');
        return { ...slide, options };
      }

      case 'property-gallery': {
        if (candidates.length < 2) return slide;
        const prevPhotoByName = new Map(slide.properties.map(p => [p.name, p.image]));
        const properties = candidates.slice(0, 4).map((row, idx) => ({
          name: row.name,
          ...(idx === 0 && slide.properties[0]?.recommended ? { recommended: true } : {}),
          image: prevPhotoByName.get(row.name) ?? (row.photoSrc ? { src: row.photoSrc, alt: row.name } : undefined),
          facts: [
            { label: '商圈', value: row.submarket },
            { label: '楼宇等级', value: gradeName(row.grade) },
            { label: '净有效租金', value: measure(row.effectiveRent, '元/㎡/月') },
          ],
        }));
        updatedAreas.add('楼宇画廊');
        return { ...slide, properties, sourceNote: quarterNote(candidates.slice(0, 4)) ?? slide.sourceNote };
      }

      case 'spotlight': {
        const matched = byName.get(slide.buildingName) ?? candidates[0];
        const renamed = matched.name !== slide.buildingName;
        const nextTitle = renamed && slide.title.includes(slide.buildingName)
          ? slide.title.replace(slide.buildingName, matched.name)
          : slide.title;
        const nextImage = renamed
          ? (matched.photoSrc ? { src: matched.photoSrc, alt: matched.name } : undefined)
          : slide.image;
        updatedAreas.add('单楼精讲');
        return {
          ...slide,
          title: nextTitle,
          buildingName: matched.name,
          variant: nextImage ? slide.variant : 'data-only',
          image: nextImage,
          facts: [
            { label: '商圈', value: matched.submarket },
            { label: '楼宇等级', value: gradeName(matched.grade) },
            { label: '净有效租金', value: measure(matched.effectiveRent, '元/㎡/月') },
            { label: '空置率', value: matched.vacancyRate == null ? pending : pctFmt.format(matched.vacancyRate) },
            { label: '季度总面积', value: measure(matched.totalArea, '㎡') },
          ],
          sourceNote: quarterNote([matched]) ?? slide.sourceNote,
        };
      }

      case 'cost-model': {
        const prevByName = new Map(slide.candidates.map(c => [c.buildingName, c]));
        const bases = new Set<string>();
        const nextCandidates: LeaseCostCandidate[] = candidates.slice(0, 6).map(row => {
          const prev = prevByName.get(row.name);
          const ref = rentRef(row, market);
          if (row.rentPerSqmDay == null) bases.add(ref.basis);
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
          quarterNote(candidates.slice(0, 6)),
          bases.size ? `缺报价用${[...bases].join('、')}估算` : null,
          candidates.slice(0, 6).some(r => r.managementFee == null) ? `缺物业费按 ${scenarioFee} 元/㎡/月估算` : null,
        ].filter(Boolean).join('；') + '。';
        updatedAreas.add('成本测算');
        return { ...slide, candidates: nextCandidates, sourceNote };
      }

      default:
        return slide;
    }
  });

  const summary = updatedAreas.size
    ? `已同步更新${[...updatedAreas].join('、')}，并保留手改列、条款与自定义内容。`
    : '候选楼宇清单已更新。';

  return {
    deck: pitchDeckSchema.parse({ ...deck, slides: nextSlides }),
    summary,
  };
}
