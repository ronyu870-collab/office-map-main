import { PROTOCOL, slideContentSchema } from '../contracts/content';
import type { DesignTheme } from '../design/theme';
import type { ProposalAudience } from '../integration-contracts';
import { layoutSlides } from '../layout/engine';
import type { PitchContext } from '../../pitch-shared/data/store';
import { readPitchStackingPlan } from '../../pitch-shared/visual-data/derived-assets';
import type { StackingSelection } from '../../pitch-shared/visual-data/stacking';

/** A dedicated administrator appendix stays outside general-purpose proposal and AI composition. */
export async function readStackingAppendix(ctx: PitchContext, buildingId: string,
  selection: StackingSelection, audience: ProposalAudience, theme: DesignTheme) {
  if (audience !== 'internal') throw new Error('QUERY_DENIED');
  const visual = await readPitchStackingPlan(ctx, buildingId, selection);
  if (!visual) return null;
  const { reference, document } = visual;
  const title = `${document.building.name}历史楼层分布`;
  const dataAsOf = document.businessDate ?? reference.source.dataAsOf;
  const content = slideContentSchema.parse({
    protocol: PROTOCOL, locale: 'zh', title,
    subtitle: document.businessDate ? `历史来源数据截至 ${document.businessDate}` : `目录观察日 ${dataAsOf} · 资料日期见各来源`,
    disclosure: 'restricted', isTestData: false, dataAsOf, sources: [reference.source],
    blocks: [
      { kind: 'image', mediaAssetId: reference.id, mediaVersion: reference.version,
        alt: title, sourceIds: [reference.source.id] },
      { kind: 'paragraph', text: document.notice, sourceIds: [reference.source.id] },
    ],
  });
  const layoutId = 'hero-caption' as const;
  const scenes = await layoutSlides(content, theme, layoutId);
  return { content, layoutId, reference, scenes: scenes.map(scene => ({ ...scene,
    elements: scene.elements.map(element => element.kind === 'image' && element.mediaAssetId === reference.id
      ? { ...element, fit: 'contain' as const } : element),
  })) };
}
