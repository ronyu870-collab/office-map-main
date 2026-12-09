import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { COLLIERS_LOGO_ASPECT } from '@/src/lib/presentation/colliers-brand';
import { buildDocumentPresentation } from '@/src/lib/pitch-v2/guided-outline';
import type { PitchDeck, PitchSlide } from '@/src/lib/pitch-v2/types';
import { craftFourSectionMarkdown, craftFourSections, craftHr, craftKpis, craftOperations, craftPolicy, craftPrivateTable, craftRoles, craftTimeline } from '@/src/lib/pitch-v2/__tests__/craft-foundation-fixtures';
import { SlideCanvas } from '../SlideCanvas';

afterEach(cleanup);

const css = readFileSync(resolve('src/components/pitch-v2/pitch-v2.module.css'), 'utf8');
const presentation = (prompt: string) => buildDocumentPresentation({ prompt, language: 'zh', themeId: 'colliers-official' }).slides;
const onChange = vi.fn();
const canvas = (slide: PitchSlide, clientLogo?: PitchDeck['clientLogo']) => render(
  <SlideCanvas slide={slide} deckTitle="演示" themeId="colliers-official" scenario="general-document" pageNumber={1} onChange={onChange} clientLogo={clientLogo} />,
);

it('locks every shell badge to the same intrinsic aspect ratio and top-start anchor', () => {
  const common = css.match(/\.colliersBadge,\s*\.colliersBadgeSm,\s*\.colliersBadgeLg,[^{]*\{([^}]+)\}/u);
  expect(common?.[0]).toMatch(/\.colliersDividerLeft > img,\s*\.colliersAgendaRight > img/u);
  for (const declaration of ['align-self: flex-start', 'flex-shrink: 0', 'object-fit: contain', 'width: auto', 'max-width: 100%', 'aspect-ratio: 296 / 169']) {
    expect(common?.[1]).toContain(declaration);
  }
  expect(css).toMatch(/\.canvas h2[^}]*text-wrap: balance/u);
  const deck = presentation(craftPolicy);
  const agenda = deck.find(slide => slide.kind === 'agenda')!;
  const divider = deck.find(slide => slide.kind === 'chapter-divider')!;
  if (agenda.kind !== 'agenda' || divider.kind !== 'chapter-divider') throw new Error('Missing shell views');
  for (const slide of [deck[0], agenda, { ...agenda, variant: 'clean-index' }, divider,
    { ...divider, variant: 'colliers-light' }, deck.at(-1)!] satisfies PitchSlide[]) {
    const { unmount } = canvas(slide);
    const badge = screen.getByRole('img', { name: 'Colliers' });
    expect(Number(badge.getAttribute('width')) / Number(badge.getAttribute('height'))).toBe(COLLIERS_LOGO_ASPECT);
    unmount();
  }
});

it('clears duplicate prefixes and old placeholders while keeping their edit controls', () => {
  const agenda: PitchSlide = { id: 'agenda', kind: 'agenda', title: '目录', variant: 'clean-index', subtitle: '—',
    items: [{ title: '一、执行方法', summary: ' — ' }, { title: 'Part 2: 存档' }] };
  const view = canvas(agenda);
  expect(screen.getByRole('button', { name: '高亮第 1 项' })).toHaveTextContent('01');
  expect(screen.getByLabelText('目录第 1 项标题')).toHaveValue('执行方法');
  expect(screen.getByLabelText('目录第 2 项标题')).toHaveValue('存档');
  expect(screen.getByLabelText('目录副标题')).toHaveValue('');
  expect(screen.getByLabelText('目录第 1 项摘要')).toHaveValue('');
  view.unmount();
  canvas({ id: 'division', kind: 'chapter-divider', title: '四、跨团队培养机制', variant: 'colliers-light',
    chapter: 4, verdict: '—', agenda: ['—'] });
  expect(screen.getByLabelText('章节标题')).toHaveValue('跨团队培养机制');
  const verdict = screen.getByLabelText('章节导语');
  expect(verdict).toHaveValue('');
  fireEvent.change(verdict, { target: { value: '按新标准复核' } });
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ verdict: '按新标准复核' }));
});

it('anchors the client logo at the top left of the cover brand row', () => {
  const logo = { src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF1sAAAAASUVORK5CYII=', alt: '客户联名' };
  canvas(presentation(craftPolicy)[0], logo);
  expect(screen.getByRole('img', { name: logo.alt })).toHaveAttribute('src', logo.src);
  const rule = css.match(/^\.clientLogo\s*\{([^}]+)\}/mu)?.[1];
  expect(rule).toMatch(/align-self:\s*flex-start\s*;/u);
  expect(rule).toMatch(/object-position:\s*left center\s*;/u);
});

it('keeps public values and omits the full-width table’s private column and standalone name from the canvas', () => {
  for (const slide of presentation(craftPrivateTable)) {
    const { container, unmount } = canvas(slide);
    const edits = [...container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].map(element => element.value).join(' ');
    const copy = `${container.textContent} ${edits}`;
    expect(copy).not.toMatch(/候选人姓名|李小花|员工姓名|陈小红|孙小绿/u);
    if (slide.kind === 'comparison') expect(copy).toMatch(/申请表.*复核中.*评价表.*已登记/u);
    unmount();
  }
});

it('shows the complete copy of five HR nodes, three role cards and four operating metrics', () => {
  const hr = presentation(craftHr);
  const timeline = canvas(hr.find(slide => slide.kind === 'timeline')!);
  expect(timeline.container.querySelector('ol')).toHaveAttribute('data-vertical', 'true');
  craftTimeline.forEach(([, heading, body], i) => {
    expect(screen.getByLabelText(`第 ${i + 1} 项标题`)).toHaveValue(heading);
    expect(screen.getByLabelText(`第 ${i + 1} 项正文`)).toHaveValue(body);
  });
  timeline.unmount();
  const roster = canvas(hr.find(slide => slide.kind === 'team-roster')!);
  craftRoles.forEach(([name, body], i) => {
    expect(screen.getByLabelText(`成员 ${i + 1} 姓名`)).toHaveValue(name);
    expect(screen.getByLabelText(`成员 ${i + 1} 分工`)).toHaveValue(body);
  });
  expect(screen.queryByLabelText('成员 4 姓名')).toBeNull();
  roster.unmount();
  canvas(presentation(craftOperations).find(slide => slide.kind === 'kpi-showcase')!);
  craftKpis.forEach(([name, value, detail], i) => {
    expect(screen.getByLabelText(`指标 ${i + 1} 名称`)).toHaveValue(name);
    expect(screen.getByLabelText(`指标 ${i + 1} 数值`)).toHaveValue(value);
    expect(screen.getByLabelText(`指标 ${i + 1} 说明`)).toHaveValue(detail);
  });
  expect(screen.getByLabelText('页面结论')).toHaveValue('');
});

it('renders the four-section page with two open rows and a readable type hierarchy', () => {
  const { container } = canvas(presentation(craftFourSectionMarkdown)[1]);
  const grid = container.querySelector('[data-points-layout="grid"]');
  expect(grid?.querySelectorAll('section')).toHaveLength(4);
  expect(['01', '02', '03', '04'].map(number => screen.getByText(number, { selector: 'section > span' }).textContent)).toEqual(['01', '02', '03', '04']);
  for (const [index, [title, body]] of craftFourSections.entries()) {
    expect(screen.getByLabelText(`要点 ${index + 1} 标题`)).toHaveValue(title);
    expect(screen.getByLabelText(`要点 ${index + 1} 正文`)).toHaveValue(body);
  }
  expect(css).toMatch(/\.pointsComposition\[data-points-layout\^="grid"\][^{]*\{[^}]*repeat\(2, minmax\(0, 1fr\)\)[^}]*grid-auto-rows: 1fr/u);
  expect(css).toMatch(/\.timeline\[data-vertical="true"\][^{]*\{[^}]*min-block-size: 36\.55cqw/u);
  expect(css).toMatch(/\.kpiComposition > \.itemGroup[^}]*align-content: center/u);
});
