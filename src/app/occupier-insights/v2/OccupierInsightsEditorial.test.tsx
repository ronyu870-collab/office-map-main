import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OccupierInsightsEditorial } from './OccupierInsightsEditorial';
import { surveyPlots } from '../reportContent';

const readingAudit = vi.hoisted(() => vi.fn());
vi.mock('@/src/utils/audit', () => ({ logAction: readingAudit }));

const app = vi.hoisted(() => ({
  status: 'authenticated' as 'authenticated' | 'unauthenticated' | 'loading',
  session: { user: { id: 'viewer-1' } } as { user: { id: string } } | null,
}));
vi.mock('@/src/components/SessionProvider', () => ({
  useAppSession: () => ({ status: app.status, session: app.session }),
}));

beforeEach(() => {
  history.replaceState(null, '', '/occupier-insights/v2');
  readingAudit.mockClear();
  app.status = 'authenticated';
  app.session = { user: { id: 'viewer-1' } };
});

afterEach(() => {
  cleanup();
});

describe('OccupierInsightsEditorial v2 second flagship benchmark', () => {
  it('stays publicly readable without leaking internal system links or logging anonymous audits', () => {
    app.status = 'unauthenticated';
    app.session = null;
    render(<OccupierInsightsEditorial />);

    expect(screen.getByRole('heading', { name: '优化与整合，比单纯扩张更常见。' })).toBeInTheDocument();
    expect(screen.getByText('71.6%')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /打开北京办公楼市场地图/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /返回平台/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /整体搬迁/ }));
    expect(readingAudit).not.toHaveBeenCalled();
  });

  it('uses catalog art for the report cover and panorama and falls back to local photos', () => {
    const { container } = render(<OccupierInsightsEditorial />);
    const cover = container.querySelector<HTMLImageElement>('#oi-opening img')!;
    const panorama = container.querySelector<HTMLImageElement>('img[class*="panoramaImg"]')!;
    expect(cover.src).toContain('/colliers-media-library/workplace-interior/');
    expect(panorama.src).toContain('/colliers-media-library/urban-transit-macro/');
    fireEvent.error(cover);
    fireEvent.error(panorama);
    expect(new URL(cover.src).pathname).toBe('/occupier-insights/office-workplace.webp');
    expect(new URL(panorama.src).pathname).toBe('/occupier-insights/office-ecosystem-panorama.webp');
  });

  it('focuses and selects the current checklist for manual copying without losing the chosen filters', () => {
    render(<OccupierInsightsEditorial />);
    fireEvent.click(screen.getByRole('tab', { name: /整体搬迁/ }));
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    const selectedUrl = window.location.href;
    fireEvent.click(screen.getByRole('button', { name: '复制核验清单' }));
    const text = screen.getByRole('textbox', { name: '可手动复制的核验清单' });
    const field = text as HTMLTextAreaElement;
    expect(field).toHaveFocus();
    expect(field.value).toContain('- [x]');
    expect(field.value).toContain('策略路径：整体搬迁');
    expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe(field.value);
    expect(window.location.href).toBe(selectedUrl);
    expect(screen.queryByRole('button', { name: '已复制清单' })).not.toBeInTheDocument();
  });

  it('supports all 5 occupier acceptance tasks, interactive checklist, full 62-datum appendix, and authenticated map link', () => {
    render(<OccupierInsightsEditorial />);

    expect(readingAudit).toHaveBeenCalledWith(
      undefined,
      'VIEW_RESEARCH_REPORT',
      expect.objectContaining({ edition: '2026-11', report_kind: 'occupier-editorial' }),
    );
    expect(screen.getByRole('link', { name: /打开北京办公楼市场地图/ })).toHaveAttribute('href', '/map');

    // Switch Beijing industry verification lens
    fireEvent.click(screen.getByRole('tab', { name: '金融与专业服务' }));
    expect(screen.getByText(/客户可达性、企业形象/)).toBeInTheDocument();

    // Switch strategy path & check interactive decision checklist
    fireEvent.click(screen.getByRole('tab', { name: /整体搬迁/ }));
    expect(screen.getByText(/当前路径：整体搬迁/)).toBeInTheDocument();

    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(9);
    fireEvent.click(boxes[0]);
    expect(screen.getByText('已勾选 1 / 9 项')).toBeInTheDocument();

    // Expand full 62-observation provenance appendix and verify every survey value is preserved
    fireEvent.click(screen.getByRole('button', { name: /展开样本口径与全量 62 项数据/ }));
    const appendix = document.getElementById('scene-appendix');
    expect(appendix).toContainElement(screen.getByText(/来源：中国内地企业租户独立调查/));
    const bodyText = appendix?.textContent || '';
    for (const rows of Object.values(surveyPlots)) {
      for (const [label, pct] of rows) {
        expect(bodyText).toContain(label);
        expect(bodyText).toContain(`${pct.toFixed(1)}%`);
      }
    }

    // Open and auto-close TOC drawer
    fireEvent.click(screen.getByRole('button', { name: '打开报告目录' }));
    expect(screen.getByRole('dialog', { name: '报告目录' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /04 租金、租约弹性与员工体验的平衡/ }));
    expect(screen.queryByRole('dialog', { name: '报告目录' })).not.toBeInTheDocument();
  });
});
