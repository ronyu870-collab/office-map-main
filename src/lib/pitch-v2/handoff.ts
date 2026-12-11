import { pitchHandoffPrefix, readPitchHandoff, type PitchHandoffNavigation } from '@/src/lib/pitch/handoff-navigation';
import { planRequestSchema } from './outline-types';
import { pitchCopy, pitchLanguageSchema, type PitchLanguage } from './locale';

export function pitchEntryInput(url: URL) {
  const handoff = readPitchHandoff(url.hash);
  const legacyProject = planRequestSchema.shape.projectId.safeParse(url.searchParams.get('project') ?? undefined).data;
  const fromProject = planRequestSchema.shape.projectId.safeParse(url.searchParams.get('fromProject') ?? undefined).data;
  const projectId = fromProject ?? handoff?.caseProject ?? legacyProject;
  const language = handoff?.language ?? pitchLanguageSchema.safeParse(url.searchParams.get('language')).data;
  const classic = url.searchParams.get('classic') === '1' || url.searchParams.get('panel') === 'admin'
    || Boolean(legacyProject && !fromProject && !handoff)
    || (url.hash.startsWith('#add-to-pitch=') && !handoff);
  return { handoff, projectId, language, classic };
}

export function classicPitchHref(projectId?: string, handoff?: PitchHandoffNavigation | null) {
  const query = new URLSearchParams({ classic: '1', ...(projectId && { project: projectId }) });
  const hash = handoff ? pitchHandoffPrefix + encodeURIComponent(JSON.stringify(handoff)) : '';
  return `/intelligence/pitch?${query}${hash}`;
}

export function pitchHandoffPrompt(handoff: PitchHandoffNavigation | null | undefined, projectId?: string, language?: PitchLanguage) {
  const source = handoff?.source;
  const copy = (zh: string, en: string) => pitchCopy(language === 'bilingual' ? 'zh' : language, zh, en);
  switch (source?.kind) {
    case 'buildings': return source.comparison
      ? copy('比较地图选中的楼宇，保留已选指标与各楼季度。', 'Compare the selected buildings using the matched fields and reporting periods.')
      : copy(`请比较所选的 ${source.buildingIds.length} 栋楼，整理租赁成本与带看建议。`, `Compare the ${source.buildingIds.length} selected buildings and recommend tours.`);
    case 'submarket': return copy(`为 ${source.key} 做季度市场简报，比较租金与空置率。`, `Prepare a quarterly market brief for ${source.key}, focusing on rent and vacancy.`);
    case 'quarterly-research': return copy(`用 ${source.edition} 研究口径制作季度市场简报。`, `Prepare a quarterly market brief using the ${source.edition} research edition.`);
    case 'analysis-result': return copy('沿用分析结果和查询口径，制作办公选址提案。', 'Prepare an office proposal from the original analysis and scope.');
    case 'ai-evidence': return copy('请用这次对话中的研究结果，做一份四页的选址简报。', 'Turn the research from this conversation into a four-page office brief.');
    case 'lease-search': return copy('沿用成交检索范围，整理租赁议价参照。', 'Summarize the selected transactions as lease negotiation benchmarks.');
    case 'stacking-plan': return copy('制作单楼提案，重点呈现所选楼层销控和交付窗口。', 'Prepare a building proposal focused on the selected floors and handover window.');
    default: return projectId ? copy('沿用项目的候选清单与租期条件，制作办公提案。', 'Use the saved shortlist and lease assumptions to prepare an office proposal.') : '';
  }
}
