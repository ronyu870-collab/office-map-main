import { describe, expect, it } from 'vitest';
import { pitchPhotos } from '@/src/lib/pitch-v2/media-catalog';
import { resolveResearchCoverPhoto } from './coverPhoto';

describe('resolveResearchCoverPhoto', () => {
  it('honors an explicit coverImage and records it in usedSrcs', () => {
    const used = new Set<string>();
    const cover = resolveResearchCoverPhoto(
      {
        coverImage: '/occupier-insights/office-workplace-panorama.webp',
        coverImageAlt: '企业办公空间场景',
        title: '中国企业办公需求洞察报告',
      },
      used,
    );

    expect(cover).toEqual({
      src: '/occupier-insights/office-workplace-panorama.webp',
      alt: '企业办公空间场景',
    });
    expect(used.has('/occupier-insights/office-workplace-panorama.webp')).toBe(true);
  });

  it('matches thematic and composition cues to Pitch Studio photography', () => {
    expect(
      resolveResearchCoverPhoto({ title: '北京写字楼 ESG 低碳改造专题' }).src,
    ).toBe(pitchPhotos.terrace.src);

    expect(
      resolveResearchCoverPhoto({ title: '北京重点产业园市场租赁成本与空置对比', tag: '产业园对比' }).src,
    ).toBe(pitchPhotos.tech.src);

    expect(
      resolveResearchCoverPhoto({ title: '北京未来办公供应区域分布与体量结构', composition: 'supply_outlook' }).src,
    ).toBe(pitchPhotos.facade.src);

    expect(
      resolveResearchCoverPhoto({ title: 'CBD 与望京-酒仙桥租金及空置分化对比', composition: 'submarket_comparison' }).src,
    ).toBe(pitchPhotos.dawn.src);

    expect(
      resolveResearchCoverPhoto({ title: '核心片区企业办公选址候选研究报告', composition: 'site_selection' }).src,
    ).toBe(pitchPhotos.boardroom.src);

    expect(
      resolveResearchCoverPhoto({ title: '北京重点办公资产多项目综合对比研究', composition: 'asset_comparison' }).src,
    ).toBe(pitchPhotos.lobby.src);

    expect(
      resolveResearchCoverPhoto({ title: '我的定制租金测算', isPersonal: true }).src,
    ).toBe(pitchPhotos.lounge.src);
  });

  it('deduplicates covers across a multi-report gallery and avoids reserved hero/atlas photos', () => {
    const used = new Set<string>([
      '/occupier-insights/office-district.webp',
      pitchPhotos.closing.src,
    ]);

    const galleryInputs = [
      { title: 'CBD 租金跟踪 1', composition: 'submarket_comparison' as const },
      { title: 'CBD 租金跟踪 2', composition: 'submarket_comparison' as const },
      { title: '未来供应 1', composition: 'supply_outlook' as const },
      { title: '未来供应 2', composition: 'supply_outlook' as const },
      { title: '选址清单 1', composition: 'site_selection' as const },
      { title: '产业园分析', tag: '产业园对比' },
      { title: '重点资产对比', composition: 'asset_comparison' as const },
      { title: '金融街季度复盘', tag: '金融' },
      { title: '个人研报 A', isPersonal: true },
      { title: '个人研报 B', isPersonal: true },
    ];

    const resolved = galleryInputs.map(input => resolveResearchCoverPhoto(input, used).src);

    expect(new Set(resolved).size).toBe(galleryInputs.length);
    expect(resolved).not.toContain('/occupier-insights/office-district.webp');
    expect(resolved).not.toContain(pitchPhotos.closing.src);
    for (const src of resolved) {
      expect(src.startsWith('/pitch-studio/')).toBe(true);
    }
  });
});
