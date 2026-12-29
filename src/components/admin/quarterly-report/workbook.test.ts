import { describe, expect, it } from 'vitest';
import { createWorkbook } from '@/src/lib/excel';
import JSZip from 'jszip';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildReport, futureRows, type MetricRow } from './model';
import { buildUnifiedWorkbook, reportBytes, WORKBOOK_TEMPLATE_ID, type FutureSupplyReport } from './workbook';

function sample(empty = false, quarter = 3) {
  const row = (id: string, building_id: string, extra: Partial<MetricRow> = {}): MetricRow => ({
    id,
    building_id,
    record_year: 2026,
    record_quarter: quarter,
    created_at: '2026-10-10T01:00:00.123456Z',
    total_area: 100,
    net_effective_rent: 240,
    vacant_area: 0.5,
    vacancy_rate: 0.5,
    asking_rent: 300,
    management_fee: 30,
    face_rent: 270,
    rent_free_period: 4,
    owner: '测试业主',
    property_management: '测试物业',
    user_name: '测试提交人',
    notes: '=1+1',
    ...extra,
  });
  return buildReport({
    period: { year: 2026, quarter },
    capturedAt: '2026-10-10T02:00:00Z',
    users: [
      { user_id: 'u1', chinese_name: '顾问甲', full_name: 'Advisor A', is_offboarded: false },
      { user_id: 'u-off', chinese_name: '陆明', full_name: 'Ming Lu', is_offboarded: true },
    ],
    assignments: [
      { building_id: 'a', user_id: 'u1' },
      { building_id: 'd', user_id: 'u-off' },
    ],
    buildings: [
      { id: 'a', name: '测试楼宇甲', grade: 'P', submarket: 'CBD', district: '朝阳区', completion_year: '2018', leasable_area: 100 },
      { id: 'd', name: '未交楼宇丁', grade: 'A', submarket: 'CBD', district: '朝阳区', completion_year: '2020', leasable_area: 200 },
      { id: 'b', name: '测试楼宇乙', grade: 'B', submarket: '金融街', leasable_area: 100 },
      { id: 'c', name: '测试园区', grade: 'BP', submarket: '上地', leasable_area: 100 },
    ],
    submissions: empty
      ? []
      : [
          row('old', 'a', { created_at: '2026-10-09T00:00:00Z', net_effective_rent: 245 }),
          row('new', 'a'),
          row('b', 'b', { vacant_area: 0, vacancy_rate: 0 }),
          row('c', 'c', { face_rent: null, rent_free_period: null, net_effective_rent: null, vacant_area: null, vacancy_rate: null }),
        ],
    previousMetrics: [
      row('p-a', 'a', { record_quarter: 2, face_rent: 281.25, rent_free_period: 4, net_effective_rent: 250, vacant_area: 1, vacancy_rate: 0.01 }),
      row('p-d', 'd', { record_quarter: 2, total_area: 200, face_rent: 225, rent_free_period: 4, net_effective_rent: 200, vacant_area: 20, vacancy_rate: 0.1 }),
      row('p-b', 'b', { record_quarter: 2, net_effective_rent: 245, vacant_area: 0, vacancy_rate: 0 }),
    ],
    yoyMetrics: [
      row('y-a', 'a', { record_year: 2025, record_quarter: 3, net_effective_rent: 260, vacant_area: 2, vacancy_rate: 0.02 }),
    ],
  });
}

function sampleFuture(quarter = 3): FutureSupplyReport {
  const period = { year: 2026, quarter };
  const submissions = [
    {
      id: 'fs-1',
      future_supply_id: 'f1',
      record_year: 2026,
      record_quarter: quarter,
      created_at: '2026-10-10T01:30:00Z',
      total_area: 50000,
      asking_rent: 350,
      management_fee: 35,
      face_rent: 315,
      rent_free_period: 4,
      net_effective_rent: 280,
      vacant_area: 50000,
      user_name: '顾问甲',
      notes: '预计四季度入市',
    },
  ];
  return {
    period,
    capturedAt: '2026-10-10T02:00:00Z',
    submissions,
    rows: futureRows(
      period,
      [
        { id: 'f1', name: '未来中心', grade: 'A', submarket: 'CBD', district: '朝阳区', launch_year: 2026, launch_quarter: 'Q4', total_area: 50000 },
        { id: 'f2', name: '未来园区', grade: 'BP', submarket: '上地', launch_year: 2027, launch_quarter: 'H1', total_area: 30000 },
      ],
      submissions,
      [{ future_supply_id: 'f1', user_id: 'u1' }, { future_supply_id: 'f2', user_id: 'u-off' }],
      [
        { user_id: 'u1', chinese_name: '顾问甲', full_name: 'Advisor A', is_offboarded: false },
        { user_id: 'u-off', chinese_name: '陆明', full_name: 'Ming Lu', is_offboarded: true },
      ],
    ),
  };
}

it('keeps the supply sheet and audit names when every project moves to stock', () => {
  const future = sampleFuture(4);
  future.rows = future.rows.map(row => ({
    ...row, is_entered_market: true, buildingId: row.id === 'f1' ? 'a' : 'd',
  }));
  const { workbook } = buildUnifiedWorkbook(sample(false, 4), future);
  const sheet = workbook.getWorksheet('未来供应')!;
  expect(sheet.getCell('B13').value).toBe('项目名称');
  expect(sheet.getCell('B14').value).toBeNull();
  expect(sheet.getCell('C9').value).toBe(0);
  expect(sheet.getCell('G9').value).toBe(0);
  expect(workbook.getWorksheet('原始提交记录')!.getCell('B10').value).toBe('未来中心');
});

it.each([3, 4])('keeps all audit versions and names while deduplicating Q%s supply totals from Q4', quarter => {
  const future = sampleFuture(quarter);
  const project = future.rows.find(row => row.id === 'f1')!;
  Object.assign(project, { buildingId: 'a', is_entered_market: true });
  future.submissions!.push({ ...future.submissions![0], id: 'fs-2' });
  const { workbook } = buildUnifiedWorkbook(sample(false, quarter), future);
  const sheet = workbook.getWorksheet('未来供应')!;
  const retained = quarter === 3;
  expect(sheet.getCell('B14').value).toBe(retained ? '未来中心' : '未来园区');
  expect(sheet.getCell('C6').result).toBe(retained ? 1 : 0);
  expect(sheet.getCell('C9').result).toBe(retained ? 2 : 1);
  expect(sheet.getCell('D9').result).toBe(retained ? 80000 : 30000);
  expect(sheet.getCell('G9').result).toBe(retained ? 1 : 0);
  const raw = workbook.getWorksheet('原始提交记录')!;
  expect(raw.rowCount).toBe(11);
  expect(raw.getCell('A6').value).toBe('存量楼宇');
  for (const row of [10, 11]) {
    expect(raw.getCell('A' + row).value).toBe('未来供应');
    expect(raw.getCell('B' + row).value).toBe('未来中心');
  }
});

describe('unified quarterly Excel workbook', () => {
  it('outputs 4 visible business sheets plus hidden baseline sheet, airy spacers, submarket summary headers, and Grade A first on Sheet 2', () => {
    const report = sample();
    const future = sampleFuture();
    const { workbook } = buildUnifiedWorkbook(report, future);
    expect(workbook.worksheets.map(s => [s.name, s.state])).toEqual([
      ['全部楼宇最新汇总', 'visible'],
      ['市场汇总', 'visible'],
      ['未来供应', 'visible'],
      ['原始提交记录', 'visible'],
      ['基准期参考', 'hidden'],
    ]);
    expect(workbook.views[0].activeTab).toBe(0);

    const s1 = workbook.getWorksheet('全部楼宇最新汇总')!;
    expect(s1.getCell('A4').value).toBe('基础信息');
    expect(s1.getCell('L4').value).toBe('上季度对照（2026 Q2）');
    expect(s1.getCell('T4').value).toBe('本季度数据（2026 Q3）');
    expect(s1.getCell('AB4').value).toBe('环比变化与核查');
    expect(s1.getCell('AG4').value).toBe('填报与留痕');
    expect(s1.getCell('AL5').value).toBe('本表修改');

    // 5 header rows + (1 + 3 + 3) blank spacer rows across Grade A / B / BP + 3 submarket summary headers + 4 building rows = 19
    expect(s1.rowCount).toBe(19);
    expect(s1.getCell('BF6').value).toBe('E'); // 1 blank row above CBD (first block)
    expect(s1.getCell('B7').value).toBe('CBD（甲级）');
    expect(s1.getCell('BF7').value).toBe('S');
    expect(s1.getCell('G7').result).toBe(300); // 100 + 200
    expect(s1.getCell('AG7').result).toBe('已交 1/2');
    expect(s1.getCell('F8').value).toBe(2018); // numeric year
    expect(s1.getCell('J9').value).toBe('已离职人员（Ming Lu）');
    expect(s1.getCell('AG9').value).toBe('未提交');
    // 3 blank rows between Grade A (row 9) and Grade B (row 13 submarket header)
    expect(s1.getCell('BF10').value).toBe('E');
    expect(s1.getCell('BF11').value).toBe('E');
    expect(s1.getCell('BF12').value).toBe('E');
    expect(s1.getCell('B13').value).toBe('金融街（乙级）');
    // 3 blank rows between Grade B (row 14) and BP (row 18 submarket header)
    expect(s1.getCell('BF15').value).toBe('E');
    expect(s1.getCell('BF16').value).toBe('E');
    expect(s1.getCell('BF17').value).toBe('E');
    expect(s1.getCell('B18').value).toBe('上地（产业园）');

    // Sheet 2 puts Grade A FIRST at top, with Grade A total at bottom of Grade A block, separated by 3 blank rows
    const s2 = workbook.getWorksheet('市场汇总')!;
    expect(s2.getCell('A5').value).toBe('甲级（含超甲）');
    expect(s2.getCell('A7').value).toBe('CBD');
    expect(s2.getCell('A8').value).toBe('甲级合计');
    expect(s2.getCell('A9').value).toBeNull();
    expect(s2.getCell('A10').value).toBeNull();
    expect(s2.getCell('A11').value).toBeNull();
    expect(s2.getCell('A12').value).toBe('乙级写字楼');

    // Sheet 3 uses continuous numbering 1, 2... starting at row 14 and formats offboarded owner
    const s3 = workbook.getWorksheet('未来供应')!;
    expect(s3.getCell('A9').value).toBe('北京合计'); // summary total at bottom
    expect(s3.getCell('A14').value).toBe(1);
    expect(s3.getCell('A15').value).toBe(2);
    expect(s3.getCell('K15').value).toBe('已离职人员（Ming Lu）');
    expect(s3.getCell('X13').value).toBe('本表修改');

    const ref = workbook.getWorksheet('基准期参考')!;
    expect(ref.getCell('P2').value).toBe(WORKBOOK_TEMPLATE_ID);
    expect(ref.getCell('P3').value).toBe(2026);
    expect(ref.getCell('P4').value).toBe(3);

    const raw = workbook.getWorksheet('原始提交记录')!;
    expect(raw.rowCount).toBe(10);
    expect(raw.getCell('A6').value).toBe('存量楼宇');
    expect(raw.getCell('A10').value).toBe('未来供应');
    expect(JSON.stringify(raw.getRow(4).values)).not.toMatch(/UUID|user_id|building_id/);
  });

  it('keeps numbers, missing values, literal formula-like text, formulas, and sub-1% vacancy intact without double-counting summary rows', () => {
    const { workbook } = buildUnifiedWorkbook(sample(), sampleFuture());
    const s1 = workbook.getWorksheet('全部楼宇最新汇总')!;
    let rowA = -1;
    let rowD = -1;
    let rowB = -1;
    for (let r = 6; r <= s1.rowCount; r++) {
      if (s1.getCell(`B${r}`).value === '测试楼宇甲') rowA = r;
      if (s1.getCell(`B${r}`).value === '未交楼宇丁') rowD = r;
      if (s1.getCell(`B${r}`).value === '测试楼宇乙') rowB = r;
    }
    expect(rowA).toBe(8);
    expect(s1.getCell(`X${rowA}`).result).toBe(240);
    expect(s1.getCell(`Z${rowA}`).result).toBe(0.005);
    expect(s1.getCell(`Z${rowA}`).numFmt).toBe('0.0%');
    expect(s1.getCell(`AB${rowA}`).result).toBeCloseTo(-0.04, 6);
    expect(s1.getCell(`AC${rowA}`).result).toBe(-0.5);
    expect(s1.getCell(`AH${rowA}`).value).toBe('=1+1');
    expect(s1.getCell(`AH${rowA}`).formula).toBeUndefined();
    expect(s1.getCell(`AK${rowA}`).value).toBe('2026/10/10 09:00');
    const rawSheet = workbook.getWorksheet('原始提交记录')!;
    expect(rawSheet.getCell('R6').value).toContain('09:00:00.123456');
    expect(s1.getCell(`AL${rowA}`).formula).toContain('已修改');
    expect(s1.getCell(`AL${rowA}`).result).toBe('');

    // Unsubmitted row leaves current values empty
    expect(s1.getCell(`T${rowD}`).value).toBeNull();
    expect(s1.getCell(`X${rowD}`).result).toBe('');
    expect(s1.getCell(`Z${rowD}`).result).toBe('');
    expect(s1.getCell(`AB${rowD}`).result).toBe('');

    // Zero vacancy retained faithfully
    expect(s1.getCell(`Z${rowB}`).result).toBe(0);

    // Sheet 2 Market Summary: Grade A row 8 (甲级合计), Beijing Overall at bottom
    const s2 = workbook.getWorksheet('市场汇总')!;
    expect(s2.getCell('D8').result).toBe(300);
    expect(s2.getCell('D8').formula).toContain('SUMIFS(');
    expect(s2.getCell('D8').formula).toContain('"B"');
    expect(s2.getCell('K8').result).toBe(240);
    // Find 北京整体 row
    let cityRow = -1;
    for (let r = 6; r <= s2.rowCount; r++) {
      if (s2.getCell(`A${r}`).value === '北京整体') cityRow = r;
    }
    expect(cityRow).toBeGreaterThan(8);
    expect(s2.getCell(`B${cityRow}`).value).toBe(3);
    expect(s2.getCell(`C${cityRow}`).value).toBe(4);
    expect(s2.getCell(`D${cityRow}`).result).toBe(500);
    expect(s2.getCell(`M${cityRow}`).formula).toContain('IFERROR');
  });

  it('handles no current submissions without inventing current values or changes', () => {
    const { workbook } = buildUnifiedWorkbook(sample(true), sampleFuture());
    const s1 = workbook.getWorksheet('全部楼宇最新汇总')!;
    expect(s1.rowCount).toBe(19);
    expect(s1.getCell('X7').result).toBe(''); // CBD submarket summary stays blank, never 0 or -100%
    expect(s1.getCell('AB7').result).toBe('');
    for (let r = 6; r <= 19; r++) {
      if (s1.getCell(`BF${r}`).value === 'B') {
        expect(s1.getCell(`AG${r}`).value).toBe('未提交');
        expect(s1.getCell(`X${r}`).result).toBe('');
      }
    }
    const s2 = workbook.getWorksheet('市场汇总')!;
    let cityRow = -1;
    for (let r = 6; r <= s2.rowCount; r++) {
      if (s2.getCell(`A${r}`).value === '北京整体') cityRow = r;
    }
    expect(s2.getCell(`B${cityRow}`).value).toBe(0);
    expect(s2.getCell(`K${cityRow}`).result).toBe('');
  });

  it('exports Grade A only workbook with Grade A stock, Grade A summary only, no future supply sheet, and Grade A raw submissions only', async () => {
    const { workbook } = buildUnifiedWorkbook(sample(), sampleFuture(), 'grade_a');
    expect(workbook.worksheets.map(s => [s.name, s.state])).toEqual([
      ['甲级楼宇最新汇总', 'visible'],
      ['市场汇总', 'visible'],
      ['原始提交记录', 'visible'],
      ['基准期参考', 'hidden'],
    ]);
    expect(workbook.getWorksheet('未来供应')).toBeUndefined();

    const s1 = workbook.getWorksheet('甲级楼宇最新汇总')!;
    // 5 header + 1 spacer + 1 submarket (CBD) + 2 Grade A/P buildings = 9
    expect(s1.rowCount).toBe(9);
    expect(s1.getCell('B7').value).toBe('CBD（甲级）');
    expect(s1.getCell('B8').value).toBe('测试楼宇甲');
    expect(s1.getCell('B9').value).toBe('未交楼宇丁');

    const s2 = workbook.getWorksheet('市场汇总')!;
    expect(s2.rowCount).toBe(8);
    expect(s2.getCell('A5').value).toBe('甲级（含超甲）');
    expect(s2.getCell('A7').value).toBe('CBD');
    expect(s2.getCell('A8').value).toBe('甲级合计');
    expect(s2.getCell('D8').formula).toContain("'甲级楼宇最新汇总'!");
    expect(s2.getCell('D8').result).toBe(300);

    const raw = workbook.getWorksheet('原始提交记录')!;
    // 5 header + 2 Grade A raw submissions only (no Grade B, no BP, no future supply)
    expect(raw.rowCount).toBe(7);
    expect(raw.getCell('A6').value).toBe('存量楼宇');
    expect(raw.getCell('B6').value).toBe('测试楼宇甲');
    expect(raw.getCell('B7').value).toBe('测试楼宇甲');

    const ref = workbook.getWorksheet('基准期参考')!;
    expect(ref.getCell('O6').value).toBe('scope');
    expect(ref.getCell('P6').value).toBe('grade_a');

    const bytes = await reportBytes(sample(), sampleFuture(), 'grade_a');
    const zip = await JSZip.loadAsync(new Uint8Array(bytes));
    const sheet1Xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    const sheet3Xml = await zip.file('xl/worksheets/sheet3.xml')!.async('string');
    expect(sheet1Xml).toContain('hiddenButton="1"');
    expect(sheet3Xml).toContain('hiddenButton="1"');
  });

  it('round-trips independently copied XLSX bytes and validates XML, hidden spacer filter buttons, styles, panes, formulas, and conditional formatting', async () => {
    const bytes = await reportBytes(sample(), sampleFuture());
    const artifactDir = process.env.QUARTERLY_REPORT_ARTIFACT_DIR;
    if (artifactDir) {
      mkdirSync(artifactDir, { recursive: true });
      writeFileSync(join(artifactDir, 'synthetic-quarterly-report.xlsx'), bytes);
    }
    const zip = await JSZip.loadAsync(new Uint8Array(bytes));
    const xml = async (name: string) => {
      const entry = zip.file(name);
      expect(entry, name).not.toBeNull();
      return new DOMParser().parseFromString(await entry!.async('string'), 'application/xml');
    };
    for (const name of Object.keys(zip.files).filter(n => n.endsWith('.xml'))) {
      expect((await xml(name)).querySelector('parsererror'), name).toBeNull();
    }
    const styles = await xml('xl/styles.xml');
    const xfs = styles.querySelector('cellXfs')!;
    expect(xfs.children.length).toBe(Number(xfs.getAttribute('count')));

    const expectedYSplit = ['5', '3', '13', '5', '1'];
    for (let i = 1; i <= 5; i++) {
      const doc = await xml(`xl/worksheets/sheet${i}.xml`);
      expect(doc.querySelector('pane')?.getAttribute('state')).toBe('frozen');
      expect(doc.querySelector('pane')?.getAttribute('ySplit')).toBe(expectedYSplit[i - 1]);
      for (const cell of doc.querySelectorAll('c[s]')) {
        expect(Number(cell.getAttribute('s'))).toBeLessThan(xfs.children.length);
      }
      const formulas = doc.querySelectorAll('f');
      if (i !== 4) expect(formulas.length).toBeGreaterThan(0);
      else expect(formulas).toHaveLength(0);
      for (const f of formulas) {
        expect(f.textContent).toContain('IFERROR');
        expect(f.parentElement?.querySelector('v')).toBeTruthy();
      }
      if (i === 1 || i === 3) {
        expect(doc.querySelectorAll('conditionalFormatting').length).toBe(9);
        expect(doc.querySelectorAll('autoFilter filterColumn[hiddenButton="1"]').length).toBeGreaterThan(0);
      }
    }
    expect((await xml('xl/workbook.xml')).querySelector('workbookView')?.getAttribute('activeTab')).toBe('0');

    const reloaded = createWorkbook();
    await reloaded.xlsx.load(new Uint8Array(bytes).buffer);
    const s1 = reloaded.getWorksheet('全部楼宇最新汇总')!;
    let rowA = -1;
    for (let r = 6; r <= s1.rowCount; r++) {
      if (s1.getCell(`B${r}`).value === '测试楼宇甲') rowA = r;
    }
    expect(s1.getCell(`Z${rowA}`).result).toBe(0.005);
    expect(s1.getCell(`Z${rowA}`).numFmt).toBe('0.0%');
    expect(s1.getCell(`AH${rowA}`).value).toBe('=1+1');
    expect(s1.getCell(`AB${rowA}`).result).toBeCloseTo(-0.04, 6);

    const s3 = reloaded.getWorksheet('未来供应')!;
    expect(s3.getCell('C9').result).toBe(2);
    expect(s3.getCell('G9').result).toBe(1);
    expect(s3.getCell('Q14').result).toBe(280);
  });
});
