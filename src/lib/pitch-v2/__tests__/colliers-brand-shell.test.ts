// @vitest-environment node
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COLLIERS_LOGO_PATH, COLLIERS_TAGLINE, colliersBidKinds, colliersBrandAssetList, colliersBrandAssets,
  colliersDefaultMedia, colliersIconIds, colliersIconPath, createColliersBidSlide,
} from '@/src/lib/presentation/colliers-brand';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { refinePitchDeck } from '../refine';
import { isFlagshipTheme, layoutPitchPage, pitchThemes } from '../themes';
import { pitchDeckSchema, pitchThemeIds, type PitchDeck } from '../types';
import { auditPitchDeck } from '../visual-audit';

function createColliersShellDeck(): PitchDeck {
  return pitchDeckSchema.parse({
    title: '北京核心区总部办公选址与成本优化方案',
    themeId: 'colliers-official',
    slides: [
      {
        id: 'cover-a', kind: 'cover', variant: 'colliers-editorial',
        title: '北京核心区总部办公选址与成本优化方案',
        subtitle: '2026 年 12 月',
        recommendation: '国贸 CBD 与金融街三栋甲级地标综合比选及租赁策略',
        image: colliersDefaultMedia('cover-editorial'),
        meta: [{ label: '目标面积', value: '1,800 ㎡' }, { label: '计划迁入', value: '2027 Q2' }],
      },
      {
        id: 'cover-b', kind: 'cover', variant: 'colliers-midnight',
        title: '北京甲级写字楼资产定位与招商代理策略提案',
        subtitle: '2026 年 12 月',
        recommendation: '围绕目标客群重构、租金让利节奏与竞品差异化去化路径',
        image: colliersDefaultMedia('cover-midnight'),
      },
      {
        id: 'cover-c', kind: 'cover', variant: 'colliers-horizon',
        title: '2026 年第三季度北京写字楼市场季度洞察',
        subtitle: '2026 年 12 月',
        recommendation: '净吸纳回暖与租金触底周期下的租户议价窗口研判',
        image: colliersDefaultMedia('cover-horizon'),
      },
      {
        id: 'agenda-1', kind: 'agenda', variant: 'colliers-agenda',
        title: '方案目录',
        subtitle: '北京核心区总部办公选址与成本优化',
        activeIndex: 0,
        image: colliersDefaultMedia('agenda'),
        items: [
          { title: '项目理解与核心诉求', summary: '对齐总部面积配置、通勤半径、交付时间与预算红线' },
          { title: '市场洞察与议价窗口', summary: '拆解核心商圈净有效租金走势、空置格局与新增供给' },
          { title: '候选楼宇与空间比选', summary: '三栋短名单楼宇硬件标准、通勤可达性与楼层交付核验' },
          { title: '全周期租赁成本测算', summary: '统一口径对比原址续租与搬迁的三年总成本及现金流' },
          { title: '谈判策略与推进计划', summary: '明确比价筹码、免租与装修补贴诉求及六周落地里程碑' },
        ],
      },
      {
        id: 'divider-a', kind: 'chapter-divider', variant: 'colliers-midnight',
        chapter: 1,
        title: '市场洞察与议价窗口',
        verdict: '核心商圈有效租金仍处低位窗口，高空置楼宇正集中释放免租期与装修补贴弹性',
        agenda: ['净有效租金走势', '核心商圈空置格局'],
        image: colliersDefaultMedia('divider-midnight'),
      },
      {
        id: 'divider-b', kind: 'chapter-divider', variant: 'colliers-light',
        chapter: 2,
        title: '核心策略与方案比选',
        verdict: '通过原址续租与双备选楼宇同步比价，在不牺牲核心地段形象的前提下压降三年总支出',
        agenda: ['短名单硬件对标', '三年总成本模型'],
        image: colliersDefaultMedia('divider-light'),
      },
      {
        id: 'closing-a', kind: 'closing-contact', variant: 'colliers-signature',
        title: '高力国际商业地产顾问团队',
        message: '释放商业地产与实物资产潜能，加速客户与城市成功',
        contacts: [],
        image: colliersDefaultMedia('closing-signature'),
      },
      {
        id: 'closing-b', kind: 'closing-contact', variant: 'colliers-advisory',
        title: '期待与您携手推进实地踏勘与商务谈判',
        message: '欢迎与北京办公楼服务部项目顾问直接联系',
        contacts: [
          { label: '陈明远 · 董事总经理', value: '+86 10 8518 1633\nmingyuan.chen@colliers.com' },
          { label: '林思琪 · 高级经理', value: '+86 10 8518 1688\nsiqi.lin@colliers.com' },
        ],
        image: colliersDefaultMedia('closing-advisory'),
      },
    ],
  });
}

describe('高力国际官方品牌底座与八款外衣集成', () => {
  it('官方徽标与全部提取素材均在 public 目录下真实可用', () => {
    const publicDir = path.join(process.cwd(), 'public');
    expect(existsSync(path.join(publicDir, COLLIERS_LOGO_PATH.replace(/^\//, '')))).toBe(true);
    expect(colliersBrandAssetList).toHaveLength(22);
    for (const asset of Object.values(colliersBrandAssets)) {
      expect(existsSync(path.join(publicDir, asset.src.replace(/^\//, '')))).toBe(true);
    }
    expect(colliersIconIds).toHaveLength(20);
    for (const iconId of colliersIconIds) {
      expect(existsSync(path.join(publicDir, colliersIconPath(iconId, 'cobalt').replace(/^\//, '')))).toBe(true);
      expect(existsSync(path.join(publicDir, colliersIconPath(iconId, 'ink').replace(/^\//, '')))).toBe(true);
    }
    expect(pitchThemeIds[0]).toBe('colliers-official');
    expect(isFlagshipTheme('colliers-official')).toBe(true);
    expect(pitchThemes['colliers-official'].accent).toBe('#1C54F4');
  });

  it('八款官方外衣布局包含官方徽标、Accelerating success. 与极简数字且零溢出', () => {
    const deck = createColliersShellDeck();
    expect(auditPitchDeck(deck)).toEqual([]);

    deck.slides.forEach((slide, index) => {
      const page = layoutPitchPage(deck, slide, index);
      const hasLogo = page.marks.some(mark => mark.kind === 'image' && mark.media.src === COLLIERS_LOGO_PATH);
      const hasTagline = page.marks.some(mark => mark.kind === 'text' && mark.text.includes(COLLIERS_TAGLINE));
      expect(hasLogo).toBe(true);
      expect(hasTagline).toBe(true);
      if (slide.kind === 'chapter-divider') {
        const expected = String(slide.chapter).padStart(2, '0');
        expect(page.marks.some(mark => mark.kind === 'text' && mark.text === expected)).toBe(true);
      }
      if (slide.kind === 'agenda') {
        expect(page.marks.some(mark => mark.kind === 'text' && mark.text === '01')).toBe(true);
        expect(page.marks.some(mark => mark.kind === 'text' && mark.text === '05')).toBe(true);
      }
    });
  });

  it('支持通过改稿指令插入官方目录页', async () => {
    const deck = createColliersShellDeck();
    const res = await refinePitchDeck({
      deck: { ...deck, slides: [deck.slides[0], deck.slides[6]] },
      activeSlideId: deck.slides[0].id,
      scope: 'slide',
      instruction: '加一页目录',
    });
    expect(res.deck.slides.map(s => s.kind)).toEqual(['cover', 'agenda', 'closing-contact']);
  });

  it('八款官方外衣可端到端导出真实原生 PPTX 与 PDF', async () => {
    const deck = createColliersShellDeck();
    const [pptxBytes, pdfBytes] = await Promise.all([
      exportPitchV2Pptx(deck),
      exportPitchV2Pdf(deck),
    ]);
    // Valid ZIP header (PK..) for PPTX and %PDF- header for PDF
    expect(pptxBytes.length).toBeGreaterThan(50_000);
    expect(pptxBytes[0]).toBe(0x50);
    expect(pptxBytes[1]).toBe(0x4b);
    expect(pdfBytes.length).toBeGreaterThan(50_000);
    expect(Buffer.from(pdfBytes.slice(0, 5)).toString('ascii')).toBe('%PDF-');
  }, 30_000);

  it('四款竞标业务内页及其全部变体零溢出、支持改稿插入并可端到端导出 PPTX 与 PDF', async () => {
    const slides = [
      createColliersBidSlide('scenario-options', 'sc-1'),
      { ...createColliersBidSlide('scenario-options', 'sc-2'), variant: 'decision-table' as const },
      createColliersBidSlide('case-study', 'cs-1'),
      { ...createColliersBidSlide('case-study', 'cs-2'), variant: 'track-record' as const },
      createColliersBidSlide('fee-structure', 'fee-1'),
      { ...createColliersBidSlide('fee-structure', 'fee-2'), variant: 'incentive-tiers' as const },
      createColliersBidSlide('workstream-roadmap', 'ws-1'),
      { ...createColliersBidSlide('workstream-roadmap', 'ws-2'), variant: 'phased-workstreams' as const },
    ];
    const bidDeck = pitchDeckSchema.parse({
      title: '高力国际租户代表竞标提案',
      themeId: 'colliers-official',
      slides,
    });
    expect(colliersBidKinds).toHaveLength(8);
    expect(auditPitchDeck(bidDeck)).toEqual([]);

    for (const [instruction, expectedKind] of [
      ['加一页三情景策略', 'scenario-options'],
      ['加一页案例卡', 'case-study'],
      ['加一页收费方案', 'fee-structure'],
      ['加一页跨条线协同', 'workstream-roadmap'],
    ] as const) {
      const res = await refinePitchDeck({
        deck: { ...bidDeck, slides: [slides[0]] },
        activeSlideId: slides[0].id,
        scope: 'slide',
        instruction,
      });
      expect(res.deck.slides[1]?.kind).toBe(expectedKind);
    }

    const [pptxBytes, pdfBytes] = await Promise.all([
      exportPitchV2Pptx(bidDeck),
      exportPitchV2Pdf(bidDeck),
    ]);
    expect(pptxBytes.length).toBeGreaterThan(40_000);
    expect(pptxBytes[0]).toBe(0x50);
    expect(pdfBytes.length).toBeGreaterThan(40_000);
    expect(Buffer.from(pdfBytes.slice(0, 5)).toString('ascii')).toBe('%PDF-');
  }, 30_000);

  it('第二批四款常用官方业务页型（市场概览、项目亮点、专属团队、项目理解与优势）零溢出且支持改稿与导出', async () => {
    const slides = [
      createColliersBidSlide('market-overview', 'mo-1'),
      { ...createColliersBidSlide('market-overview', 'mo-2'), variant: 'trend-implications' as const },
      createColliersBidSlide('project-highlights', 'ph-1'),
      { ...createColliersBidSlide('project-highlights', 'ph-2'), variant: 'spec-cards' as const },
      createColliersBidSlide('team-roster', 'tr-1'),
      { ...createColliersBidSlide('team-roster', 'tr-2'), variant: 'governance-split' as const },
      createColliersBidSlide('value-proposition', 'vp-1'),
      { ...createColliersBidSlide('value-proposition', 'vp-2'), variant: 'colliers-difference' as const },
    ];
    const bizDeck = pitchDeckSchema.parse({
      title: '高力国际通用商业业务提案',
      themeId: 'colliers-official',
      slides,
    });
    expect(auditPitchDeck(bizDeck)).toEqual([]);

    for (const [instruction, expectedKind] of [
      ['加一页市场概览', 'market-overview'],
      ['加一页项目亮点', 'project-highlights'],
      ['加一页专属团队', 'team-roster'],
      ['加一页项目理解与高力优势', 'value-proposition'],
    ] as const) {
      const res = await refinePitchDeck({
        deck: { ...bizDeck, slides: [slides[0]] },
        activeSlideId: slides[0].id,
        scope: 'slide',
        instruction,
      });
      expect(res.deck.slides[1]?.kind).toBe(expectedKind);
    }

    const [pptxBytes, pdfBytes] = await Promise.all([
      exportPitchV2Pptx(bizDeck),
      exportPitchV2Pdf(bizDeck),
    ]);
    expect(pptxBytes.length).toBeGreaterThan(50_000);
    expect(pptxBytes[0]).toBe(0x50);
    expect(pptxBytes[1]).toBe(0x4b);
    expect(pdfBytes.length).toBeGreaterThan(50_000);
    expect(Buffer.from(pdfBytes.slice(0, 5)).toString('ascii')).toBe('%PDF-');
  }, 30_000);
});
