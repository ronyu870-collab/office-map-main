import { isOutlineSourcePage, pitchOutlinePlanSchema, type OutlineSlideDraft, type PitchOutlinePlan } from './outline-types';
import type { SlideKind } from './types';

export function pageGroups<T>(kind: SlideKind, buildings: T[]) {
  const size = kind === 'cost-model' ? 6 : ['comparison', 'property-gallery', 'decision-matrix'].includes(kind) ? 4 : 0;
  if (!size || buildings.length <= size) return [buildings];
  const groups: T[][] = [];
  for (let i = 0; i < buildings.length; i += size) groups.push(buildings.slice(i, i + size));
  const last = groups.at(-1)!;
  if (last.length === 1 && kind !== 'cost-model') last.unshift(groups.at(-2)!.pop()!);
  return groups;
}

const paged = (page: OutlineSlideDraft) => !isOutlineSourcePage(page)
  && (page.kind === 'comparison' || page.kind === 'cost-model');

// Only store page relationships. Membership always comes from the ordered, reauthorized shortlist.
export function paginateCandidatePages(plan: PitchOutlinePlan): PitchOutlinePlan {
  if (!plan.candidates.length || !plan.slides.some(paged)) return plan;
  const reserved = new Set(plan.slides.map(page => page.id));
  const roots = new Map(plan.slides.filter(page => paged(page) && !page.continuationOf).map(page => [page.id, page.kind]));
  const slides = plan.slides.flatMap(page => {
    if (!paged(page)) return [page];
    if (page.continuationOf && roots.get(page.continuationOf) === page.kind) return [];
    const parts = pageGroups(page.kind, plan.candidates);
    const previous = plan.slides.filter(other => paged(other) && other.kind === page.kind && other.continuationOf === page.id);
    if (previous.slice(parts.length - 1).some(other => other.locked)) throw Error('PITCH_LOCKED_PAGE_POSITION');
    return parts.map((_, index) => {
      if (!index) return page.continuationOf ? { ...page, continuationOf: undefined } : page;
      if (previous[index - 1]) return previous[index - 1];
      let suffix = index + 1;
      let id = page.id.slice(0, 110) + '-part-' + suffix;
      while (reserved.has(id)) id = page.id.slice(0, 110) + '-part-' + ++suffix;
      reserved.add(id);
      const title = page.title.slice(0, 140) + (plan.language === 'en' ? ' · Part ' + (index + 1) : '（续 ' + (index + 1) + '）');
      return { ...page, id, title, continuationOf: page.id, locked: undefined };
    });
  });
  return pitchOutlinePlanSchema.parse({ ...plan, slides });
}

export function candidatesForPage<T>(plan: PitchOutlinePlan, draft: OutlineSlideDraft, buildings: T[]) {
  if (!paged(draft)) return buildings;
  const part = draft.continuationOf ? plan.slides.filter(page => page.continuationOf === draft.continuationOf
    && page.kind === draft.kind && paged(page)).findIndex(page => page.id === draft.id) + 1 : 0;
  return pageGroups(draft.kind, buildings)[part];
}
