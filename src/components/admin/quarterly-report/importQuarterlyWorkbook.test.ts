import { describe, expect, it, vi } from 'vitest';
import { createWorkbook } from '@/src/lib/excel';
import { buildReport, futureRows, type MetricRow } from './model';
import { reportBytes, type FutureSupplyReport } from './workbook';
import {
  commitQuarterlyImport, reviseCandidate, importReviewIndex, reviewCheckpoint, recheckImportRows,
  diffQuarterlyWorkbook,
  parseQuarterlyWorkbook,
  type LiveImportState,
} from './importQuarterlyWorkbook';

const send = vi.hoisted(() => vi.fn());
vi.mock('@/src/services/adminSubmission', () => ({ adminSubmission: send }));

const IDS = {
  bA: '11111111-1111-4111-8111-111111111111',
  bUn: '22222222-2222-4222-8222-222222222222',
  f1: '33333333-3333-4333-8333-333333333333',
  subA: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  subF1: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
};

function fixtureData() {
  const period = { year: 2026, quarter: 3 };
  const stockSubs: MetricRow[] = [
    {
      id: IDS.subA,
      building_id: IDS.bA,
      record_year: 2026,
      record_quarter: 3,
      created_at: '2026-10-10T01:00:00Z',
      total_area: 10000,
      asking_rent: 300,
      management_fee: 30,
      face_rent: 270,
      rent_free_period: 4,
      net_effective_rent: 240,
      vacant_area: 1000,
      vacancy_rate: 10,
      owner: '原业主甲',
      property_management: '原物业甲',
      notes: '原备注',
      user_name: '顾问甲',
    },
  ];
  const futureSubs = [
    {
      id: IDS.subF1,
      future_supply_id: IDS.f1,
      record_year: 2026,
      record_quarter: 3,
      created_at: '2026-10-10T01:30:00Z',
      total_area: 50000,
      asking_rent: 350,
      management_fee: 35,
      face_rent: 315,
      rent_free_period: 4,
      net_effective_rent: 280,
      vacant_area: 50000,
      owner: '未来业主',
      property_management: '未来物业',
      notes: '预计入市',
      user_name: '顾问甲',
    },
  ];
  const report = buildReport({
    period,
    capturedAt: '2026-10-10T02:00:00Z',
    users: [{ user_id: 'u1', chinese_name: '顾问甲' }],
    assignments: [{ building_id: IDS.bA, user_id: 'u1' }],
    buildings: [
      { id: IDS.bA, name: '国贸测试座', grade: 'P', submarket: 'CBD', leasable_area: 10000, owner: '原业主甲', property_management: '原物业甲' },
      { id: IDS.bUn, name: '未交测试座', grade: 'A', submarket: 'CBD', leasable_area: 20000, owner: '未交业主', property_management: '未交物业' },
    ],
    submissions: stockSubs,
    previousMetrics: [
      {
        id: 'prev-a',
        building_id: IDS.bA,
        record_year: 2026,
        record_quarter: 2,
        created_at: '2026-07-10T00:00:00Z',
        total_area: 10000,
        net_effective_rent: 245,
        vacant_area: 1000,
        vacancy_rate: 0.1,
      },
    ],
  });
  const future: FutureSupplyReport = {
    period,
    capturedAt: '2026-10-10T02:00:00Z',
    submissions: futureSubs,
    rows: futureRows(
      period,
      [{ id: IDS.f1, name: '未来中心', grade: 'A', submarket: 'CBD', launch_year: 2026, launch_quarter: 'Q4', total_area: 50000, owner: '未来业主', property_management: '未来物业' }],
      futureSubs,
      [],
      [],
    ),
  };
  const live: LiveImportState = {
    stockProjects: [
      { id: IDS.bA, name: '国贸测试座', grade: 'P', submarket: 'CBD', leasable_area: 10000, owner: '原业主甲', property_management: '原物业甲' },
      { id: IDS.bUn, name: '未交测试座', grade: 'A', submarket: 'CBD', leasable_area: 20000, owner: '未交业主', property_management: '未交物业' },
    ],
    futureProjects: [
      { id: IDS.f1, name: '未来中心', grade: 'A', submarket: 'CBD', total_area: 50000, owner: '未来业主', property_management: '未来物业' },
    ],
    stockSubmissions: stockSubs.map(s => ({ ...s, id: String(s.id) })),
    futureSubmissions: futureSubs.map(s => ({ ...s, id: String(s.id) })),
    priorMetrics: [
      { building_id: IDS.bA, total_area: 10000, net_effective_rent: 245, vacant_area: 1000, vacancy_rate: 0.1 },
    ],
  };
  return { period, report, future, live };
}

describe('quarterly workbook round-trip import', () => {
  it('imports notes after a historical restore without synchronizing the restored owner or manager', async () => {
    const { period, report, future, live } = fixtureData()
    live.stockProjects[0] = { ...live.stockProjects[0], owner:'当前主档', property_management:'当前物业', master_version:IDS.bA }
    const workbook = createWorkbook()
    await workbook.xlsx.load(new Uint8Array(await reportBytes(report, future)).buffer)
    workbook.getWorksheet('全部楼宇最新汇总')!.getCell('AH8').value = '仅改备注'
    const parsed = await parseQuarterlyWorkbook(new Uint8Array(await workbook.xlsx.writeBuffer()))
    const { candidates } = diffQuarterlyWorkbook(parsed,live,period)
    expect(candidates[0].master).toEqual({ fields:{},notice:'' })
    send.mockReset().mockResolvedValue({ regular_count: 1, future_count: 0, submitted_at: '2026-12-01T00:00:00Z' });
    await commitQuarterlyImport(candidates,period,'合成备注')
    const row = send.mock.calls[0][1].p_regular_rows[0]
    expect(row).toMatchObject({expected_id:IDS.subA,notes:'仅改备注'})
    expect(row).not.toHaveProperty('owner')
    expect(row).not.toHaveProperty('property_management')
    expect(row).not.toHaveProperty('master_expected')
  })

  it('distinguishes edits from master changes made after export even with no submission id',async()=>{
    const { report, future, live, period } = fixtureData();
    const workbook = createWorkbook();
    await workbook.xlsx.load(new Uint8Array(await reportBytes(report,future)).buffer);
    live.stockProjects[1] = { ...live.stockProjects[1], owner:'更新后的业主', property_management:'更新后的物业' };
    const parse = async () => diffQuarterlyWorkbook(await parseQuarterlyWorkbook(
      new Uint8Array(await workbook.xlsx.writeBuffer())),live,period);
    expect((await parse()).candidates.some(c=>c.id===IDS.bUn)).toBe(false);
    workbook.getWorksheet('全部楼宇最新汇总')!.getCell('AH9').value = '仅改备注';
    expect((await parse()).candidates.find(c=>c.id===IDS.bUn)?.master.fields).toEqual({});
  });

  it('detects only genuine edits across Sheet 1 stock and Sheet 3 future supply, skips submarket headers and untouched rows', async () => {
    const { period, report, future, live } = fixtureData();
    const bytes = await reportBytes(report, future);

    // Simulate user editing Excel: change stock building A face_rent + owner, fill unsubmitted building, and edit future supply property_management + notes
    const wb = createWorkbook();
    await wb.xlsx.load(new Uint8Array(bytes).buffer);
    const s1 = wb.getWorksheet('全部楼宇最新汇总')!;
    // Row 6 is blank spacer, Row 7 is CBD submarket summary header, Row 8 is 国贸测试座, Row 9 is 未交测试座
    s1.getCell('H8').value = '新业主集团';
    s1.getCell('V8').value = 306; // face_rent 270 -> 306 => net = 306*(36-4)/36 = 272
    s1.getCell('T9').value = 260;
    s1.getCell('U9').value = 28;
    s1.getCell('V9').value = 234;
    s1.getCell('W9').value = 3;
    s1.getCell('Y9').value = 2000;

    const s3 = wb.getWorksheet('未来供应')!;
    s3.getCell('J14').value = '仲量联行物业';
    s3.getCell('U14').value = '已预租 30%';

    const editedBytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const parsed = await parseQuarterlyWorkbook(editedBytes);
    const analysis = diffQuarterlyWorkbook(parsed, live, period);

    expect(parsed.scope).toBe('all');
    expect(analysis.scope).toBe('all');
    expect(analysis.scannedStock).toBe(2); // Submarket header row skipped cleanly
    expect(analysis.scannedFuture).toBe(1);
    expect(analysis.candidates).toHaveLength(3);

    const cA = analysis.candidates.find(c => c.id === IDS.bA)!;
    expect(cA.isNewSubmission).toBe(false);
    expect(cA.conflict).toBe(false);
    expect(cA.defaultSelected).toBe(true);
    expect(cA.diffs.map(d => d.field).sort()).toEqual(['face_rent', 'owner']);
    expect(cA.master.fields).toMatchObject({ owner:'新业主集团', master_expected:{ owner:'原业主甲' } })
    expect(cA.master.fields).not.toHaveProperty('property_management')
    expect(cA.master.notice).toContain('原业主甲 → 新业主集团')
    expect(cA.computedRent).toBe(272);
    expect(cA.computedVacancyRate).toBe(10);

    const cUn = analysis.candidates.find(c => c.id === IDS.bUn)!;
    expect(cUn.isNewSubmission).toBe(true);
    expect(cUn.computedRent).toBe(214.5);
    expect(cUn.computedVacancyRate).toBe(10);

    const cF1 = analysis.candidates.find(c => c.id === IDS.f1)!;
    expect(cF1.kind).toBe('future');
    expect(cF1.diffs.map(d => d.field).sort()).toEqual(['notes', 'property_management']);
  });

  it.each([false, true])('首次导入忽略未改动的主档默认值，修改业主 %s', async edited => {
    const { period, report, future, live } = fixtureData();
    const parsed = await parseQuarterlyWorkbook(await reportBytes(report, future));
    const first = parsed.stockRows.find(row => row.id === IDS.bUn)!;
    first.asking_rent = '260';
    if (edited) first.owner = '手改业主';
    const analysis = diffQuarterlyWorkbook(parsed, live, period);
    Object.assign(live.stockProjects[1], { owner: '期间新业主', property_management: '期间新物业' });
    send.mockReset().mockResolvedValue({ regular_count: 1, future_count: 0, submitted_at: '2026-12-01T00:00:00Z' });
    await commitQuarterlyImport(analysis.candidates, period, '复核');
    const row = send.mock.calls[0][1].p_regular_rows[0];
    expect(row).toMatchObject({ expected_id: null, asking_rent: 260 });
    expect(row).not.toHaveProperty('property_management');
    if (edited) expect(row.owner).toBe('手改业主');
    else expect(row).not.toHaveProperty('owner');
  });

  it('导出后、分析前主档和未来供应更新，未动的原值不产生差异也不回写', async () => {
    const { period, report, future, live } = fixtureData();
    const wb = createWorkbook();
    await wb.xlsx.load(new Uint8Array(await reportBytes(report, future)).buffer);
    const stock = wb.getWorksheet('全部楼宇最新汇总')!;
    stock.getCell('T9').value = 260;
    const supply = wb.getWorksheet('未来供应')!;
    supply.getCell('J14').value = '手改物业';
    const parsed = await parseQuarterlyWorkbook(new Uint8Array(await wb.xlsx.writeBuffer()));
    Object.assign(live.stockProjects[1], { owner: '期间新业主', property_management: '期间新物业' });
    Object.assign(live.futureSubmissions[0], { owner: '最新业主', property_management: '最新物业' });
    const { candidates } = diffQuarterlyWorkbook(parsed, live, period);
    expect(candidates.map(c => c.diffs.map(d => d.field))).toEqual([['asking_rent'], ['property_management']]);
    expect(candidates[1].diffs[0].before).toBe('最新物业');
    send.mockReset().mockResolvedValue({ regular_count: 1, future_count: 1, submitted_at: '2026-12-01T00:00:00Z' });
    await commitQuarterlyImport(candidates, period, '复核');
    const { p_regular_rows, p_future_rows } = send.mock.calls[0][1];
    expect(p_regular_rows[0]).not.toHaveProperty('owner');
    expect(p_regular_rows[0]).not.toHaveProperty('property_management');
    expect(p_future_rows[0]).not.toHaveProperty('owner');
    expect(p_future_rows[0].property_management).toBe('手改物业');
  });

  it('空白原值也能保护主档，缺列时仅该字段回退到实时比对', async () => {
    const { period, report, future, live } = fixtureData();
    const wb = createWorkbook();
    await wb.xlsx.load(new Uint8Array(await reportBytes(report, future, 'grade_a')).buffer);
    const stock = wb.getWorksheet('甲级楼宇最新汇总')!;
    stock.getCell('H9').value = null;
    stock.getCell('AX9').value = null;
    stock.getCell('AY5').value = null;
    live.stockProjects[1].property_management = '主档新物业';
    const parsed = await parseQuarterlyWorkbook(new Uint8Array(await wb.xlsx.writeBuffer()));
    const { candidates } = diffQuarterlyWorkbook(parsed, live, period);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].diffs.map(d => d.field)).toEqual(['property_management']);
  });

  it('flags concurrency conflicts as unchecked by default and blocks hard numeric errors', async () => {
    const { period, report, future, live } = fixtureData();
    const bytes = await reportBytes(report, future);

    const wb = createWorkbook();
    await wb.xlsx.load(new Uint8Array(bytes).buffer);
    const s1 = wb.getWorksheet('全部楼宇最新汇总')!;
    s1.getCell('V8').value = 280; // valid edit, but live DB has newer submission ID
    s1.getCell('Y9').value = 999999; // exceeds total_area 20000 -> hard error

    const editedBytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const parsed = await parseQuarterlyWorkbook(editedBytes);

    // Simulate someone else submitting a newer version online after export
    live.stockSubmissions[0] = {
      ...live.stockSubmissions[0],
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      created_at: '2026-10-10T03:00:00Z',
    };

    const analysis = diffQuarterlyWorkbook(parsed, live, period);
    const cA = analysis.candidates.find(c => c.id === IDS.bA)!;
    expect(cA.conflict).toBe(true);
    expect(cA.defaultSelected).toBe(false);

    const cUn = analysis.candidates.find(c => c.id === IDS.bUn)!;
    expect(cUn.errors.length).toBeGreaterThan(0);
    expect(cUn.defaultSelected).toBe(false);
  });

  it('rejects importing a workbook from a different quarter than the currently open period', async () => {
    const { report, future, live } = fixtureData();
    const bytes = await reportBytes(report, future);
    const parsed = await parseQuarterlyWorkbook(bytes);
    expect(() => diffQuarterlyWorkbook(parsed, live, { year: 2026, quarter: 4 })).toThrow(
      /只能导入到当前开放填报的 2026 Q4/,
    );
  });

  it('auto-detects Grade A only workbooks on import and only diffs Grade A stock edits without touching future supply', async () => {
    const { period, report, future, live } = fixtureData();
    const bytes = await reportBytes(report, future, 'grade_a');

    const wb = createWorkbook();
    await wb.xlsx.load(new Uint8Array(bytes).buffer);
    expect(wb.getWorksheet('未来供应')).toBeUndefined();
    const s1 = wb.getWorksheet('甲级楼宇最新汇总')!;
    s1.getCell('V8').value = 306; // face_rent 270 -> 306

    const editedBytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const parsed = await parseQuarterlyWorkbook(editedBytes);
    expect(parsed.scope).toBe('grade_a');
    expect(parsed.futureRows).toHaveLength(0);

    const analysis = diffQuarterlyWorkbook(parsed, live, period);
    live.stockProjects[0].leasable_area = 20000;
    const refreshed = diffQuarterlyWorkbook(parsed, live, period);
    send.mockReset().mockResolvedValue({ regular_count: 1, future_count: 0, submitted_at: '2026-12-01T00:00:00Z' });
    await commitQuarterlyImport(refreshed.candidates, period, '复核');
    const row = send.mock.calls[0][1].p_regular_rows[0];
    expect(row).toMatchObject({ total_area: 20000, vacancy_rate: 5 });
    expect(row).not.toHaveProperty('owner');
    expect(row).not.toHaveProperty('property_management');
    expect(analysis.scope).toBe('grade_a');
    expect(analysis.scannedStock).toBe(2);
    expect(analysis.scannedFuture).toBe(0);
    expect(analysis.candidates).toHaveLength(1);
    expect(analysis.candidates[0].id).toBe(IDS.bA);
    expect(analysis.candidates[0].diffs.map(d => d.field)).toEqual(['face_rent']);
  });
});

it('重新分析时先应用校对值，原表等于最新正式值也不漏掉手改字段', async () => {
  const { period, report, future, live } = fixtureData();
  const parsed = await parseQuarterlyWorkbook(await reportBytes(report, future));
  const key = 'stock:' + IDS.bA;
  const review = diffQuarterlyWorkbook(parsed, live, period, undefined, { [key]: { asking_rent: '368' } });
  const row = review.candidates.find(item => item.key === key)!;
  expect(row.draft.qQuote).toBe('368');
  expect(row.diffs).toMatchObject([{ field: 'asking_rent', before: '300', after: '368' }]);
  expect(reviewCheckpoint(review)).toEqual({ analysis: review });
  const index = reviewCheckpoint({ ...review, candidates: Array.from({ length: 1300 }, () => row) });
  expect(index.analysis).toBeNull();
  expect(index.index).toHaveLength(1300);
  expect(recheckImportRows([{ ...row, diffs: [...row.diffs,
    { field: 'owner', before: '前值', after: '新值', label: '业主' }] }], index.index!)).toEqual([row]);
});

it('大表按字节分组，每组核对真实数量，只有最后一组关闭任务', async () => {
  const { period, report, future, live } = fixtureData();
  const parsed = await parseQuarterlyWorkbook(await reportBytes(report, future));
  const key = 'stock:' + IDS.bA;
  const row = diffQuarterlyWorkbook(parsed, live, period, undefined, { [key]: { asking_rent: '368' } }).candidates[0];
  const rows = Array.from({ length: 470 }, (_, i) => ({
    ...row, key: 'stock:' + i, id: String(i), draft: { ...row.draft, qRemark: '数据复核。'.repeat(100) },
  }));
  send.mockReset().mockImplementation(async (_, command) => ({
    regular_count: command.p_regular_rows.length, future_count: 0, submitted_at: '2026-12-01T00:00:00Z',
  }));
  const checkpoint = vi.fn<(tab: string, body: string, final: boolean) => Promise<{ id: string }>>(async () => ({ id: crypto.randomUUID() }));
  const done: string[] = [];
  await commitQuarterlyImport(rows, period, '核对', undefined, (_, group) => {
    done.push(...group.map(r => r.key));
  }, checkpoint);
  expect(done).toEqual(rows.map(r => r.key));
  expect(checkpoint.mock.calls.length).toBeGreaterThan(1);
  expect(checkpoint.mock.calls.map(call => call[2]).filter(Boolean)).toHaveLength(1);
  expect(checkpoint.mock.lastCall?.[2]).toBe(true);
  for (const [, body] of checkpoint.mock.calls) expect(new TextEncoder().encode(body).length).toBeLessThan(500_000);
});

it('大表恢复保留原有勾选依据，主档或正式版本在复核后变化则重新确认', async () => {
  const { period, report, future, live } = fixtureData();
  const parsed = await parseQuarterlyWorkbook(await reportBytes(report, future));
  const key = 'stock:' + IDS.bA;
  const row = diffQuarterlyWorkbook(parsed, live, period, undefined, { [key]: { owner: '新业主' } }).candidates[0];
  expect(row.diffs.some(field => field.field === 'owner')).toBe(true);
  const reviewed = { ...row, conflict: true, defaultSelected: false };
  const index = importReviewIndex([reviewed]);
  expect(recheckImportRows([reviewed], index)).toEqual([reviewed]);
  for (const fresh of [
    { ...row, masterSource: { ...row.masterSource, owner: '另一管理人修改' } },
    { ...row, masterSource: { ...row.masterSource, master_version: crypto.randomUUID() } },
    { ...row, liveExpectedId: crypto.randomUUID() },
  ]) {
    expect(recheckImportRows([fresh], index)[0]).toMatchObject({
      key, conflict: true, baselineChanged: true, defaultSelected: false,
    });
  }
});

it('总表校对物业后同时更新确认文字、楼书版本和提交内容，刷新时不得新增主档变更', async () => {
  const { period, report, future, live } = fixtureData();
  const parsed = await parseQuarterlyWorkbook(await reportBytes(report, future));
  const key = 'stock:' + IDS.bA;
  const brochure = { id: IDS.f1, master_version: IDS.bUn, property_management: '楼书原值' };
  Object.assign(live.stockProjects[0], { master_version: IDS.bA, brochures: [brochure] });
  const edit = { asking_rent: '333', property_management: '导入物业' };
  const [row] = diffQuarterlyWorkbook(parsed, live, period, undefined, { [key]: edit }).candidates;
  const revised = reviseCandidate(row, 'property_management', '校对物业', period);
  expect(revised.master.notice).toContain('最新楼书物业 楼书原值 → 校对物业');
  send.mockReset().mockResolvedValue({ regular_count: 1, future_count: 0, submitted_at: '2026-12-01T00:00:00Z' });
  await commitQuarterlyImport([revised], period, '复核');
  expect(send.mock.calls[0][1].p_regular_rows[0]).toMatchObject({
    property_management: '校对物业', master: { before: { property_management: '原物业甲' } },
    master_expected: { master_version: IDS.bA, latest_brochure: brochure },
  });
  const saved = importReviewIndex([revised]);
  const updated = { ...revised, masterSource: { ...revised.masterSource,
    brochures: [{ ...brochure, master_version: crypto.randomUUID() }] } };
  expect(recheckImportRows([updated], saved)[0]).toMatchObject({ baselineChanged: true, defaultSelected: false });
  const [clean] = recheckImportRows([revised], [[key, false, false, row.liveExpectedId]]);
  expect(clean.master).toEqual({ fields: {}, notice: '' });
  await commitQuarterlyImport([clean], period, '复核');
  expect(send.mock.calls[1][1].p_regular_rows[0]).not.toHaveProperty('property_management');
  expect(send.mock.calls[1][1].p_regular_rows[0]).not.toHaveProperty('master');
});
