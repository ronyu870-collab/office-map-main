import { expect, it } from 'vitest';
import { syncDeckWithCandidates } from '../deck-sync';
import { buildVerifiedFactLedger } from '../fact-ledger';
import { notePageLedger } from '../refine-notes-evidence';
import type { PitchBuilding } from '../server-data';
import type { PitchSlide } from '../types';

const buildings: PitchBuilding[] = [
  { id: 'first', name: 'Tower North', submarket: 'CBD', totalArea: 21000, vacantArea: 7000, quarterLabel: '2026-Q3' },
  { id: 'second', name: 'Tower South', submarket: 'CBD', totalArea: 27000, quarterLabel: '2026-Q3' },
];
const base: Extract<PitchSlide, { kind: 'comparison' }> = { id: 'compare', kind: 'comparison', variant: 'matrix-table', title: 'Review shortlist',
  columns: [], options: buildings.map(row => ({ name: row.name, values: {} })) };

it.each([['zh', '季度总面积'], ['en', 'Total area'], ['bilingual', '总面积 / Total area']] as const)(
  '同步后的 %s 表格只给讲稿提供合法面积列', async (language, label) => {
    const slide = { ...base, columns: [{ key: 'area', label, numeric: true }] };
    const synced = await syncDeckWithCandidates({ title: 'Shortlist', themeId: 'colliers-official', language, slides: [slide] }, buildings);
    const ledger = buildVerifiedFactLedger({ buildings, language });
    expect(notePageLedger(synced.deck.slides[0], ledger, language).facts).toMatchObject([
      expect.objectContaining({ subject: 'Tower North', period: '2026-Q3', value: expect.stringMatching(/^21000 /) }),
      expect.objectContaining({ subject: 'Tower South', period: '2026-Q3', value: expect.stringMatching(/^27000 /) }),
    ]);
    const fake = { ...slide, columns: [{ key: 'custom', label }], options: [{ name: 'Tower North', values: { custom: 21000 } }] };
    expect(notePageLedger(fake, ledger, language).facts).toEqual([]);
    const mislabel = { ...slide, options: [{ name: 'Tower North', values: { area: '21000 万元' } }] };
    expect(notePageLedger(mislabel, ledger, language).facts).toEqual([]);
  },
);

it('同步候选画册区分季度空置面积与总面积', async () => {
  const slide: PitchSlide = { id: 'showcase', kind: 'dual-showcase', variant: 'side-by-side', title: 'Review alternatives',
    properties: buildings.map(row => ({ name: row.name, submarket: row.submarket, tagline: 'Compare options',
      facts: [{ label: 'Area', value: '—' }, { label: 'Eff. rent', value: '—' }, { label: 'Mgmt fee', value: '—' }] })),
    takeaway: 'Verify availability' };
  const { deck } = await syncDeckWithCandidates({ title: 'Shortlist', themeId: 'colliers-official', language: 'bilingual', slides: [slide] }, buildings);
  const ledger = buildVerifiedFactLedger({ buildings, language: 'bilingual' });
  expect(notePageLedger(deck.slides[0], ledger, 'bilingual').facts).toMatchObject([
    expect.objectContaining({ subject: 'Tower North', label: '季度空置面积', value: '7000 ㎡' }),
    expect.objectContaining({ subject: 'Tower South', label: '季度总面积', value: '27000 ㎡' }),
  ]);
});
