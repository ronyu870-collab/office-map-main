// @vitest-environment node
import JSZip from 'jszip';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { createBusinessSlide } from '../business-slides';
import { createDocumentPage } from '../document-page';
import { renderDownload } from '../download';
import { preparePitchExportDeck } from '../export-content';
import { exportPitchV2Pptx, readPitchImage } from '../export-pptx';
import { isPlausiblePitchImage, pitchImageFormat } from '../image-source';
import { createSampleSiteSelectionDeck } from '../sample-deck';
import { applyPitchTheme, themeCoverPhoto } from '../theme-covers';
import { layoutPitchPage } from '../themes';
import type { PitchDeck, PitchSlide } from '../types';
import { auditPitchDeck, fitGeneratedPitchDeck } from '../visual-audit';

vi.mock('server-only', () => ({}));
const deckOf = (...slides: PitchSlide[]): PitchDeck => ({
  title: '试点安排', scenario: 'general-business', themeId: 'colliers-official', slides,
});
const sample = createSampleSiteSelectionDeck();
const overflows = (deck: PitchDeck) => auditPitchDeck(deck).filter(issue => issue.kind === 'text-overflow');

it('为完整的右栏结论预留足够行高，后续动作不覆盖结论', () => {
  const original = sample.slides.find(slide => slide.kind === 'executive-summary')!;
  const verdict = '建议先看北京银泰中心。按 1,200 ㎡、36 个月模拟报价，预计少花 99,687.60 元。看房前向业主确认同层可租面积和交付标准。';
  const page = { ...original, verdict };
  const deck = { ...sample, slides: [page] };
  const marks = layoutPitchPage(deck, page, 0).marks.filter(mark => mark.kind === 'text');
  const box = marks.find(mark => mark.text === verdict)!.box;
  expect(box.h).toBeGreaterThan(64);
  expect(marks.find(mark => mark.text === page.actions[0].heading)!.box.y).toBeGreaterThan(box.y + box.h);
  expect(overflows(deck)).toHaveLength(0);
});

it('长文只取完整句，保留数字和备注。锁页无法排下时两种格式均明确拒绝', async () => {
  const summary = '本次试点覆盖 36 人。' + '请在各组完成实践任务后汇总导师反馈和岗位评估依据。'.repeat(19);
  const page: PitchSlide = { kind: 'freeform', id: 'checks', title: '试点准备', variant: 'two-column-story',
    subtitle: summary, sections: [{ heading: '准备', body: '安排会议。' }] };
  expect(overflows(deckOf(page))).toHaveLength(1);
  const fitted = fitGeneratedPitchDeck(deckOf(page));
  expect(fitted.slides[0].subtitle).toMatch(/^本次试点覆盖 36 人。.*$/);
  expect(fitted.slides[0].subtitle).toMatch(/。$/);
  expect(fitted.slides[0].speakerNotes).toContain(summary);
  expect(overflows(fitted)).toEqual([]);
  const locked = deckOf({ ...page, locked: true });
  expect(() => preparePitchExportDeck(locked)).toThrow('PITCH_TEXT_OVERFLOW:1');
  for (const format of ['pptx', 'pdf'] as const) {
    const response = await renderDownload(locked, format);
    expect(response.status).toBe(422);
    expect((await response.json()).error).toContain('第 1 页');
  }
});

it.each([
  '不含物业费和空调费。', '空调另计。', '物业费另行计费。', '仅限高区。', '仅适用于低区。',
  '只计算实际出勤人员。', 'Excluding service charges.', 'HVAC is not included.', 'Low zone only.',
])('精简报价时在正文保留独立限定句 %s', qualification => {
  const quote = '挂牌租金 350 元。';
  const subtitle = quote + '楼宇周边配套齐全，建议实地考察。'.repeat(24) + qualification;
  const deck = deckOf({ kind: 'freeform', id: 'price', title: '报价', variant: 'two-column-story',
    subtitle, sections: [{ heading: '准备', body: '安排会议。' }] });
  expect(overflows(deck)).toHaveLength(1);
  const fitted = preparePitchExportDeck(deck);
  expect(fitted.slides[0].subtitle).toContain(quote);
  expect(fitted.slides[0].subtitle).toContain(qualification);
  expect(overflows(fitted)).toHaveLength(0);
});

it('无法容纳限定句时不得回退为只有价格的前缀', () => {
  const subtitle = '挂牌租金 350 元。仅限' + '业主书面确认并已完成物业交接手续的'.repeat(21) + '楼层。';
  const deck = deckOf({ kind: 'freeform', id: 'price', title: '报价', variant: 'two-column-story',
    subtitle, sections: [{ heading: '准备', body: '安排会议。' }] });
  expect(fitGeneratedPitchDeck(deck).slides[0].subtitle).toBe(subtitle);
  expect(() => preparePitchExportDeck(deck)).toThrow('PITCH_TEXT_OVERFLOW:1');
});

it('HR 五项日期不把治理说明生成为阶段，标题与正文不重复', () => {
  const page = createDocumentPage({ id: 'dates', title: '时间安排', blocks: [
    ...['公布提名条件，接收提名。', '锁定 36 个名额并完成导师配对和前测。', '启动工作坊。', '第一轮复盘。', '完成评估。']
      .map((text, i) => ({ kind: 'bullet' as const, text: '2027-0' + (i + 1) + '-18：' + text })),
    { kind: 'text', text: '人力资源委员会在 5 月评估会议上决定是否扩围。' },
  ] });
  if (page.kind !== 'timeline') throw Error(page.kind);
  expect(page.milestones).toHaveLength(5);
  expect(page.milestones[1]).toMatchObject({ heading: '锁定 36 个名额', body: '完成导师配对和前测。' });
  expect(page.subtitle).toContain('5 月评估会议');
  expect(JSON.stringify(page)).not.toContain('阶段 6');
});

it('压缩段落时保留指标分母、排除项和原文，正文至多三条', () => {
  const baseline = '2026 年共有 24 名新任主管，任职后 90 天内完成必修任务的比例为 63%。收集每位导师的面谈反馈。';
  const goal = '本期计划覆盖 36 人，完成率提升到 85%。完成率只计算应完成的学员，期间停岗和离职另列。课程签到只作为出勤证据。';
  const page = createDocumentPage({ id: 'goals', title: '目标', blocks: [baseline, goal].map(text => ({ kind: 'text', text })) });
  if (page.kind !== 'key-points') throw Error(page.kind);
  expect(page.points.length).toBeLessThanOrEqual(3);
  expect(page.points.map(point => point.body).join('')).toContain('完成率只计算应完成的学员，期间停岗和离职另列。');
  expect(page.speakerNotes).toContain(goal);
});

it('切换主题和渲染旧自动封面时均使用与替代文字相符的几何图', () => {
  const cover = createBusinessSlide('cover', 'cover', 'colliers-official');
  if (cover.kind !== 'cover') throw Error(cover.kind);
  const deck = deckOf({ ...cover, image: { ...themeCoverPhoto('colliers-official'), origin: 'auto-library' } });
  for (const current of [deck, applyPitchTheme(deck, 'warm-atelier')]) {
    const pictures = layoutPitchPage(current, current.slides[0], 0).marks.flatMap(mark =>
      mark.kind === 'image' && !mark.logo ? [mark.media] : []);
    expect(pictures).toHaveLength(1);
    expect(pictures[0]).toMatchObject({ src: '/brand/colliers/brand-3d-blue.jpg', alt: expect.stringMatching(/几何/) });
  }
});

it('背景、伪标 PNG 的正文 JPEG 和 WebP 均以正确的媒体类型和有效关系写入 Office', async () => {
  const source = sharp({ create: { width: 64, height: 40, channels: 3, background: '#256598' } });
  const jpeg = await source.clone().jpeg().toBuffer();
  const webp = await source.clone().webp().toBuffer();
  const mislabeled = 'data:image/png;base64,' + jpeg.toString('base64');
  expect(isPlausiblePitchImage(mislabeled)).toBe(true);
  expect((await readPitchImage(mislabeled)).format).toBe('jpeg');
  expect(pitchImageFormat(webp)).toBe('webp');
  const body = sample.slides.find(slide => slide.kind === 'spotlight')!;
  const deck = deckOf(createBusinessSlide('cover', 'c', 'colliers-official'),
    createBusinessSlide('agenda', 'a', 'colliers-official'),
    { ...body, id: 'jpg', variant: 'photo-left', image: { src: mislabeled, alt: '实景甲' } },
    { ...body, id: 'webp', variant: 'photo-left', image: { src: 'data:image/webp;base64,' + webp.toString('base64'), alt: '实景乙' } },
    createBusinessSlide('closing-contact', 'end', 'colliers-official'));
  const zip = await JSZip.loadAsync(await exportPitchV2Pptx(deck));
  const types = await zip.file('[Content_Types].xml')!.async('string');
  const images = zip.file(/^ppt\/media\/[^/]+$/);
  expect(images.some(file => file.name.includes('Slide-2-image-'))).toBe(true);
  expect(images.length).toBeGreaterThanOrEqual(5);
  for (const file of images) {
    const bytes = await file.async('nodebuffer');
    const magic = bytes.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpeg' : 'png';
    if (magic === 'png') expect(bytes.subarray(0, 8).toString('hex')).toEqual('89504e470d0a1a0a');
    const extension = magic === 'jpeg' ? 'jpg' : 'png';
    expect(file.name.endsWith('.' + extension)).toBe(true);
    expect(types).toContain('Extension="' + extension + '" ContentType="image/' + magic + '"');
  }
  for (const rel of zip.file(/\.rels$/)) {
    for (const [, name] of (await rel.async('string')).matchAll(/Target="[^"]*\/media\/([^"]+)"/g)) {
      expect(zip.file('ppt/media/' + name)).not.toBeNull();
    }
  }
  for (const [index, alt] of [[3, '实景甲'], [4, '实景乙']] as const) {
    expect(await zip.file('ppt/slides/slide' + index + '.xml')!.async('string')).toContain(alt);
  }
});
