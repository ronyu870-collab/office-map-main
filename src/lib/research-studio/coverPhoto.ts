import { mediaTermsMatch, searchMediaCatalog, type MediaAsset, type MediaCategory } from '@/src/lib/media-library/catalog';
import { pitchMediaCatalog, pitchPhotos } from '@/src/lib/pitch-v2/media-catalog';
import type { AiReportComposition, ResearchPublicationCategory } from './aiReportTypes';

export type ResolvedCoverPhoto = {
  src: string;
  alt: string;
  fallbackSrc?: string;
};

const CURATED_FALLBACK_ORDER: readonly ResolvedCoverPhoto[] = [
  pitchPhotos.dawn,
  pitchPhotos.facade,
  pitchPhotos.boardroom,
  pitchPhotos.tech,
  pitchPhotos.lobby,
  pitchPhotos.cbd,
  pitchPhotos.lize,
  pitchPhotos.wangjing,
  pitchPhotos.headquarters,
  pitchPhotos.terrace,
  pitchPhotos.finance,
  pitchPhotos.lounge,
  pitchPhotos.yansha,
  pitchPhotos.law,
  pitchPhotos.lifeScience,
  pitchPhotos.twilight,
  pitchPhotos.elevators,
  pitchPhotos.divider,
  pitchPhotos.closing,
];

function preferredCandidates(input: {
  title?: string;
  summary?: string;
  tag?: string;
  category?: ResearchPublicationCategory;
  composition?: AiReportComposition;
  isPersonal?: boolean;
}): ResolvedCoverPhoto[] {
  const text = `${input.title ?? ''} ${input.summary ?? ''} ${input.tag ?? ''}`;
  const picks: ResolvedCoverPhoto[] = [];

  // Specific thematic / industry / submarket cues first
  if (/ESG|绿色|低碳|碳中和|LEED|可持续/i.test(text)) picks.push(pitchPhotos.terrace);
  if (/产业园|园区|亦庄|上地|北清路|研发|科技/i.test(text)) {
    picks.push(pitchPhotos.tech, pitchPhotos.wangjing);
  }
  if (/金融街|金融|投行|基金|资本|大宗|投资/i.test(text)) {
    picks.push(pitchPhotos.finance, pitchPhotos.twilight);
  }
  if (/律所|律师|法律|专业服务/i.test(text)) picks.push(pitchPhotos.law);
  if (/医药|生物|生命科学|医疗/i.test(text)) picks.push(pitchPhotos.lifeScience);
  if (/丽泽/i.test(text)) picks.push(pitchPhotos.lize);
  if (/燕莎|使馆/i.test(text)) picks.push(pitchPhotos.yansha);
  if (/未来.*供应|供应.*结构|供应预测|新增供应|待入市/i.test(text)) {
    picks.push(pitchPhotos.facade, pitchPhotos.lize, pitchPhotos.dawn);
  }
  if (/CBD|国贸|建国门/i.test(text)) picks.push(pitchPhotos.dawn, pitchPhotos.cbd);
  if (/望京|酒仙桥/i.test(text)) picks.push(pitchPhotos.wangjing, pitchPhotos.tech);

  // Composition / category defaults
  if (input.isPersonal) {
    picks.push(pitchPhotos.lounge, pitchPhotos.boardroom, pitchPhotos.lobby, pitchPhotos.dawn);
  } else if (input.composition === 'supply_outlook') {
    picks.push(pitchPhotos.facade, pitchPhotos.lize);
  } else if (input.composition === 'site_selection') {
    picks.push(pitchPhotos.boardroom, pitchPhotos.lounge, pitchPhotos.headquarters);
  } else if (input.composition === 'asset_comparison') {
    picks.push(pitchPhotos.lobby, pitchPhotos.headquarters, pitchPhotos.facade);
  } else if (input.composition === 'submarket_comparison') {
    picks.push(pitchPhotos.dawn, pitchPhotos.cbd, pitchPhotos.twilight);
  } else if (input.category === 'quarterly') {
    picks.push(pitchPhotos.dawn, pitchPhotos.twilight);
  } else if (input.category === 'atlas') {
    picks.push(pitchPhotos.closing, pitchPhotos.cbd);
  }

  // Always end with the full Pitch Studio curated pool so arbitrary future reports never run out
  return [...picks, ...CURATED_FALLBACK_ORDER, ...pitchMediaCatalog];
}

/**
 * 为研究报告匹配主题插图，原刊封面优先保留。
 * 支持通过 usedSrcs 自动去重，保证同一画面内不出现重复封面。
 */
export function resolveResearchCoverPhoto(
  input: {
    coverImage?: string;
    stockCover?: boolean;
    period?: string;
    submarket?: string;
    coverImageAlt?: string;
    title?: string;
    summary?: string;
    tag?: string;
    category?: ResearchPublicationCategory;
    composition?: AiReportComposition;
    isPersonal?: boolean;
  },
  usedSrcs?: Set<string>,
  assets: readonly MediaAsset[] = [],
): ResolvedCoverPhoto {
  if (input.coverImage && !input.stockCover) {
    usedSrcs?.add(input.coverImage);
    return {
      src: input.coverImage,
      alt: input.coverImageAlt || input.title || '研究报告封面',
    };
  }

  const candidates = preferredCandidates(input);
  const chosen =
    (usedSrcs ? candidates.find(item => !usedSrcs.has(item.src)) : undefined)
    ?? candidates[0]
    ?? pitchPhotos.dawn;

  const keywords = [input.title, input.summary, input.tag].filter(Boolean).join(' ');
  const submarket = input.submarket ?? keywords;
  const marketAssets = assets.filter(asset => asset.submarkets.some(name => mediaTermsMatch(submarket, name)));
  const category: MediaCategory | readonly MediaCategory[] = /ESG|低碳|可持续|绿色/i.test(keywords) ? 'esg-sustainability'
    : /金融|律所|法律/i.test(keywords) ? 'industry-finance-law'
      : /科技|研发|互联网/i.test(keywords) ? 'industry-tech-ai'
        : /医药|生命科学|消费/i.test(keywords) ? 'industry-life-consumer'
          : input.category === 'quarterly' ? 'cover-hero' : input.category === 'insights'
            ? 'workplace-interior' : ['cover-hero', 'workplace-interior', 'architecture-details'];
  const query = { module: 'research', slideUse: 'cover', submarket, keywords, aspect: '16:9' as const, excludeUrls: usedSrcs };
  const ranked = searchMediaCatalog(marketAssets, { ...query, category: input.submarket ? 'beijing-submarkets' : undefined });
  const covers = ranked.length ? ranked : searchMediaCatalog(assets, {
    ...query, category: input.submarket ? 'architecture-details' : category,
  });
  const quarter = input.period?.match(/(20\d{2}).*?[Qq]([1-4])/);
  const index = quarter ? (+quarter[1] * 4 + +quarter[2]) % Math.min(4, covers.length || 1) : 0;
  const asset = covers[index];
  if (asset) {
    usedSrcs?.add(asset.publicUrl);
    return { src: asset.publicUrl, alt: asset.altZh, fallbackSrc: input.coverImage ?? chosen.src };
  }
  if (input.coverImage) {
    usedSrcs?.add(input.coverImage);
    return { src: input.coverImage, alt: input.coverImageAlt || input.title || '研究报告封面' };
  }
  usedSrcs?.add(chosen.src);
  return { src: chosen.src, alt: chosen.alt };
}
