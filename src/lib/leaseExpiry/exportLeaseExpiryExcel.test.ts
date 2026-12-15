import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { assertWpsCompatibleFormula, workbookBytes } from '../excel';
import type { ExpiryCandidate, ExpiryPage } from './contracts';
import { buildLeaseExpiryWorkbook } from './exportLeaseExpiryExcel';

const candidate: ExpiryCandidate = {
  source_kind: 'history', source_available: true, source_fingerprint: 'b'.repeat(32),
  source: {
    id: '10000000-1111-4111-8111-111111111111', company: '方舟科技', building: '嘉里中心',
    period_start: '2024-01-01', period_end: '2024-03-31', period_source: 'quarter', precision: 'quarter',
    lease_term_months: 36, source_lease_term_raw: null, source_file: null, source_sheet: null,
    source_row: null, source_info_date: null, quality_status: null, building_match_scope: 'exact',
  },
  proxy_start: '2027-01-01', proxy_end: '2027-03-31', has_later_name_match: false, review: null,
};

const window = (items: ExpiryCandidate[]): ExpiryPage => ({
  items, total: items.length, page: 1, page_size: 25, as_of: '2026-12-15', window_end: '2027-06-15',
});

const line = (area: number | null, rent: number | null): ExpiryCandidate => ({
  ...candidate, details: { area_sqm: area, face_rent: rent, industry: null, sub_industry: null, sub_market: null },
});

async function workbookXml(page: ExpiryPage) {
  const book = buildLeaseExpiryWorkbook(page);
  const zip = await JSZip.loadAsync(await workbookBytes(book));
  const xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  expect(xml).not.toMatch(/#DIV\/0!|#VALUE!|#NAME\?|_xlfn\./);
  return new DOMParser().parseFromString(xml, 'application/xml');
}

describe('lease expiry lead workbook', () => {
  it('writes cached count and area-weighted rent and leaves absent data as true blanks', async () => {
    const xml = await workbookXml(window([line(200, 100), line(100, 40), line(400, null), line(0, 900), line(null, null)]));
    expect(xml.querySelectorAll('f')).toHaveLength(3);
    for (const [address, value] of [['B11', '5'], ['C11', '700'], ['D11', '80']]) {
      const cell = xml.querySelector(`c[r="${address}"]`)!;
      const formula = cell.querySelector('f')!.textContent!;
      expect(formula).toMatch(/^IFERROR\(/);
      assertWpsCompatibleFormula(formula);
      expect(cell.querySelector('v')?.textContent).toBe(value);
    }
    for (const address of ['D6', 'C7', 'C8', 'D8']) {
      expect(xml.querySelector(`c[r="${address}"] v`)).toBeNull();
    }
  });

  it('caches blanks when no numeric area or rentable denominator exists', async () => {
    for (const rows of [[], [line(0, 500)], [line(null, null)]]) {
      const xml = await workbookXml(window(rows));
      for (const column of ['C', 'D']) {
        const cell = xml.querySelector(`c[r="${column}${rows.length + 6}"]`)!;
        expect(cell.querySelector('f')).toBeTruthy();
        expect(cell.getAttribute('t')).toBe('str');
        expect(cell.querySelector('v')?.textContent).toBe('');
      }
    }
  });
});
