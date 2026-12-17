import fs from 'node:fs';
import path from 'node:path';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BRAND_TITLE,
  formatDocumentTitle,
  formatEditionLabel,
  formatTitleSegment,
  resolveAdminTitleSegments,
  truncateTitleSegment,
} from '../pageTitle';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { setInterfaceLanguage } from '@/src/i18n/useLanguage';
import { metadata as rootMetadata } from '@/src/app/layout';
import { metadata as homeMetadata } from '@/src/app/page';
import { metadata as loginMetadata } from '@/src/app/login/layout';
import { metadata as settingsMetadata } from '@/src/app/settings/layout';
import { metadata as ossMetadata } from '@/src/app/oss/layout';
import { metadata as searchMetadata } from '@/src/app/search/layout';
import { metadata as updateMetadata } from '@/src/app/update/layout';
import { metadata as compareMetadata } from '@/src/app/compare/layout';
import { metadata as aiMetadata } from '@/src/app/ai/page';
import { metadata as auditMetadata } from '@/src/app/intelligence/audit/page';
import { metadata as pitchMetadata } from '@/src/app/intelligence/pitch/page';
import { metadata as presenterMetadata } from '@/src/app/intelligence/pitch/presenter/page';
import { metadata as pitchSharesMetadata } from '@/src/app/intelligence/pitch/shares/page';
import { metadata as researchMetadata } from '@/src/app/research/page';
import { metadata as buildingDossierMetadata } from '@/src/app/research/buildings/[id]/page';
import { metadata as aiReportMetadata } from '@/src/app/research/ai/[id]/page';
import { metadata as occupierMetadata } from '@/src/app/occupier-insights/v2/page';
import { metadata as stackingMetadata } from '@/src/app/stacking-plan/[buildingId]/page';
import { metadata as leaseHistoryMetadata } from '@/src/app/lease-submission/history/layout';
import { metadata as leaseMonitoringMetadata } from '@/src/app/lease-submission/monitoring/layout';
import { generateMetadata as generateAdminMetadata } from '@/src/app/admin/page';
import { generateMetadata as generateMapMetadata } from '@/src/app/map/page';
import { generateMetadata as generateSubmarketsMetadata } from '@/src/app/research/submarkets/page';
import { generateMetadata as generateQuarterlyV2Metadata } from '@/src/app/quarterly-research/v2/page';
import { generateMetadata as generateQuarterlyCompareMetadata } from '@/src/app/quarterly-research/compare/page';
import { generateMetadata as generateLeaseExpiryMetadata } from '@/src/app/lease-submission/expiry/page';
import { generateMetadata as generateSharedPitchMetadata } from '@/src/app/intelligence/pitch/shared/[shareId]/page';
import { readV2ClientShare } from '@/src/lib/pitch-shared/workspace/sharing-v2';

vi.mock('@/src/lib/pitch-shared/workspace/sharing-v2', () => ({
  readV2ClientShare: vi.fn(),
}));

function renderRouteTitle(title: unknown): string {
  if (typeof title === 'object' && title && 'absolute' in title && typeof (title as { absolute?: unknown }).absolute === 'string') {
    return (title as { absolute: string }).absolute;
  }
  const template = typeof rootMetadata.title === 'object' && rootMetadata.title && 'template' in rootMetadata.title
    ? rootMetadata.title.template
    : null;
  const fallback = typeof rootMetadata.title === 'object' && rootMetadata.title && 'default' in rootMetadata.title
    ? rootMetadata.title.default
    : BRAND_TITLE;
  if (typeof title === 'string' && template) {
    return template.replace('%s', title);
  }
  return fallback;
}

function TitleProbe({ segments, enabled = true }: { segments: readonly (string | null | undefined)[]; enabled?: boolean }) {
  useDocumentTitle(segments, { enabled });
  return null;
}

afterEach(() => {
  setInterfaceLanguage('zh-CN');
  document.title = '';
  vi.resetAllMocks();
});

describe('pageTitle helpers', () => {
  it('formats single and nested segments with Colliers Beijing brand suffix', () => {
    expect(formatDocumentTitle()).toBe('Colliers Beijing');
    expect(formatDocumentTitle('主页')).toBe('主页 | Colliers Beijing');
    expect(formatDocumentTitle('楼宇档案', '管理平台')).toBe('楼宇档案 · 管理平台 | Colliers Beijing');
    expect(formatDocumentTitle('Colliers Beijing', '主页', '主页', null, '  ')).toBe('主页 | Colliers Beijing');
    expect(formatTitleSegment('提词屏', 'PPT Studio')).toBe('提词屏 · PPT Studio');
  });

  it('truncates long dynamic titles cleanly and formats quarterly edition labels', () => {
    expect(truncateTitleSegment('  北京核心商圈写字楼  ')).toBe('北京核心商圈写字楼');
    expect(truncateTitleSegment('一二三四五六七八九十', 6)).toBe('一二三四五…');
    expect(formatEditionLabel('2026Q3')).toBe('2026 Q3');
    expect(formatEditionLabel('2026q4')).toBe('2026 Q4');
    expect(formatEditionLabel(null)).toBeNull();
  });

  it('resolves every admin section, tab, legacy alias and sub-view under 管理平台', () => {
    expect(resolveAdminTitleSegments({})).toEqual(['收数总览', '管理平台']);
    expect(resolveAdminTitleSegments({ section: 'submissions', tab: 'review' })).toEqual(['核查与发布', '管理平台']);
    expect(resolveAdminTitleSegments({ section: 'users' })).toEqual(['用户与权限', '管理平台']);
    expect(resolveAdminTitleSegments({ section: 'buildings-materials', tab: 'pipeline' })).toEqual(['准入市清单', '管理平台']);
    expect(resolveAdminTitleSegments({ section: 'oss' })).toEqual(['资料与知识库', '管理平台']);
    expect(resolveAdminTitleSegments({ filter: 'missing_coords' })).toEqual(['楼宇档案', '管理平台']);
    expect(resolveAdminTitleSegments({ section: 'settings' })).toEqual(['系统设置', '管理平台']);
    expect(resolveAdminTitleSegments({ section: 'logs', auditView: 'ai' })).toEqual(['AI 使用审计', '管理平台']);
    expect(resolveAdminTitleSegments({ section: 'ai-management', aiTab: '路由策略' })).toEqual(['AI 路由策略', '管理平台']);
    expect(resolveAdminTitleSegments({ section: 'operations', tab: 'notice' })).toEqual(['首页公告', '管理平台']);
    expect(resolveAdminTitleSegments({ section: 'database', tab: 'display-overrides' })).toEqual(['显示覆盖', '管理平台']);
    expect(resolveAdminTitleSegments({ section: 'pm', tab: 'roadmap' })).toEqual(['项目总览', '管理平台']);
  });
});

describe('route metadata coverage', () => {
  it('sets Colliers Beijing as the root title template and default', () => {
    expect(rootMetadata.title).toEqual({
      default: 'Colliers Beijing',
      template: '%s | Colliers Beijing',
    });
  });

  it('renders crisp Colliers Beijing titles for every static route', () => {
    const cases: Array<[string, unknown, string]> = [
      ['/', homeMetadata.title, '主页 | Colliers Beijing'],
      ['/login', loginMetadata.title, '登录 | Colliers Beijing'],
      ['/settings', settingsMetadata.title, '修改密码 | Colliers Beijing'],
      ['/oss', ossMetadata.title, '研究资料库 | Colliers Beijing'],
      ['/search', searchMetadata.title, '统一搜索 | Colliers Beijing'],
      ['/update', updateMetadata.title, '季度数据填报 | Colliers Beijing'],
      ['/compare', compareMetadata.title, '楼宇对比 | Colliers Beijing'],
      ['/ai', aiMetadata.title, 'Colliers AI | Colliers Beijing'],
      ['/intelligence/audit', auditMetadata.title, 'AI 提问审计 | Colliers Beijing'],
      ['/intelligence/pitch', pitchMetadata.title, 'PPT Studio | Colliers Beijing'],
      ['/intelligence/pitch/presenter', presenterMetadata.title, '提词屏 · PPT Studio | Colliers Beijing'],
      ['/intelligence/pitch/shares', pitchSharesMetadata.title, '分享与看房预约 · PPT Studio | Colliers Beijing'],
      ['/research', researchMetadata.title, '研究报告中心 | Colliers Beijing'],
      ['/research/buildings/[id]', buildingDossierMetadata.title, '办公资产研究档案 | Colliers Beijing'],
      ['/research/ai/[id]', aiReportMetadata.title, '专题研究报告 | Colliers Beijing'],
      ['/occupier-insights/v2', occupierMetadata.title, '企业办公需求洞察 | Colliers Beijing'],
      ['/stacking-plan/[buildingId]', stackingMetadata.title, '叠楼图 | Colliers Beijing'],
      ['/lease-submission/history', leaseHistoryMetadata.title, '成交数据库 · 租赁成交 | Colliers Beijing'],
      ['/lease-submission/monitoring', leaseMonitoringMetadata.title, '团队监控 · 租赁成交 | Colliers Beijing'],
    ];

    for (const [, title, expected] of cases) {
      expect(renderRouteTitle(title)).toBe(expected);
    }
  });

  it('renders query- and entity-aware titles for every dynamic route', async () => {
    expect(renderRouteTitle((await generateMapMetadata({ searchParams: Promise.resolve({}) })).title))
      .toBe('市场地图 | Colliers Beijing');
    expect(renderRouteTitle((await generateMapMetadata({ searchParams: Promise.resolve({ view: 'list' }) })).title))
      .toBe('楼宇列表 · 市场地图 | Colliers Beijing');

    expect(renderRouteTitle((await generateAdminMetadata({ searchParams: Promise.resolve({}) })).title))
      .toBe('收数总览 · 管理平台 | Colliers Beijing');
    expect(renderRouteTitle((await generateAdminMetadata({
      searchParams: Promise.resolve({ section: 'buildings-materials', tab: 'quarterly-reports' }),
    })).title)).toBe('季报发布管理 · 管理平台 | Colliers Beijing');

    expect(renderRouteTitle((await generateSubmarketsMetadata({ searchParams: Promise.resolve({}) })).title))
      .toBe('北京 16 区市场图鉴 | Colliers Beijing');
    expect(renderRouteTitle((await generateSubmarketsMetadata({ searchParams: Promise.resolve({ submarket: 'CBD' }) })).title))
      .toBe('CBD · 市场图鉴 | Colliers Beijing');

    expect(renderRouteTitle((await generateQuarterlyV2Metadata({ searchParams: Promise.resolve({}) })).title))
      .toBe('北京写字楼季度研究 | Colliers Beijing');
    expect(renderRouteTitle((await generateQuarterlyV2Metadata({ searchParams: Promise.resolve({ edition: '2026Q3' }) })).title))
      .toBe('2026 Q3 季度研究 | Colliers Beijing');

    expect(renderRouteTitle((await generateQuarterlyCompareMetadata({ searchParams: Promise.resolve({}) })).title))
      .toBe('新老季报对照 | Colliers Beijing');
    expect(renderRouteTitle((await generateQuarterlyCompareMetadata({
      searchParams: Promise.resolve({ reader: 'classic', edition: '2026Q3' }),
    })).title)).toBe('2026 Q3 季度研究（经典版） | Colliers Beijing');

    expect(renderRouteTitle((await generateLeaseExpiryMetadata({ searchParams: Promise.resolve({}) })).title))
      .toBe('租约到期 · 租赁成交 | Colliers Beijing');
    expect(renderRouteTitle((await generateLeaseExpiryMetadata({ searchParams: Promise.resolve({ source: 'history' }) })).title))
      .toBe('历史租约到期 · 租赁成交 | Colliers Beijing');

    const shareId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    vi.mocked(readV2ClientShare).mockResolvedValueOnce({ status: 'locked' });
    expect(renderRouteTitle((await generateSharedPitchMetadata({ params: Promise.resolve({ shareId }) })).title))
      .toBe('客户演示 | Colliers Beijing');

    vi.mocked(readV2ClientShare).mockResolvedValueOnce({
      status: 'ready',
      allowTourBooking: false,
      expiresAt: '2026-12-31T00:00:00.000Z',
      deck: { title: '国贸核心区选址方案', slides: [] } as never,
    });
    expect(renderRouteTitle((await generateSharedPitchMetadata({ params: Promise.resolve({ shareId }) })).title))
      .toBe('国贸核心区选址方案 | Colliers Beijing');
  });

  it('removes legacy platform/brand strings from all app route metadata definitions', () => {
    const appDir = path.join(process.cwd(), 'src/app');
    const routeFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name === 'page.tsx' || entry.name === 'layout.tsx') routeFiles.push(full);
      }
    };
    walk(appDir);

    for (const file of routeFiles) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, file).not.toContain('北京办公楼市场数据平台');
      expect(content, file).not.toContain('｜高力国际');
      expect(content, file).not.toContain('| 高力国际');
    }
  });
});

describe('useDocumentTitle', () => {
  it('updates document.title dynamically and adapts when switching interface language', async () => {
    const { rerender } = render(<TitleProbe segments={['主页']} />);
    await waitFor(() => expect(document.title).toBe('主页 | Colliers Beijing'));

    act(() => {
      setInterfaceLanguage('en-US');
    });
    await waitFor(() => expect(document.title).toBe('Home | Colliers Beijing'));

    rerender(<TitleProbe segments={['楼宇档案', '管理平台']} />);
    await waitFor(() => expect(document.title).toBe('楼宇档案 · Admin Console | Colliers Beijing'));

    act(() => {
      setInterfaceLanguage('zh-CN');
    });
    await waitFor(() => expect(document.title).toBe('楼宇档案 · 管理平台 | Colliers Beijing'));
  });

  it('does not overwrite document.title when disabled', async () => {
    document.title = '新老季报对照 | Colliers Beijing';
    render(<TitleProbe segments={['2026 Q3 季度研究']} enabled={false} />);
    await waitFor(() => expect(document.title).toBe('新老季报对照 | Colliers Beijing'));
  });
});
