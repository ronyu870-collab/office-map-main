import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';
import { buildReport, futureRows, type MetricRow } from './model';
import { QuarterlyReportPanel } from './QuarterlyReportPanel';
import { loadReport, loadFutureSupply } from './data';
import { authorizeCriticalExport } from '@/src/utils/criticalExport';
import { logAction } from '@/src/utils/audit';
import saveAs from 'file-saver';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/src/lib/system-config/client', async () => {
  const { adminPermissions } = await import('@/src/lib/permissions/testing');
  return { usePermissionContext: () => adminPermissions, useSystemConfig: () => DEFAULT_SYSTEM_CONFIG };
});
vi.mock('./data',()=>({loadReport:vi.fn(),loadFutureSupply:vi.fn()}));
vi.mock('@/src/services/supabaseClient',()=>({supabase:{auth:{getSession:async()=>({data:{session:{access_token:'synthetic'}}})}}}));
vi.mock('@/src/utils/criticalExport',()=>({authorizeCriticalExport:vi.fn()}));
vi.mock('@/src/utils/audit',()=>({logAction:vi.fn()}));
vi.mock('file-saver',()=>({default:vi.fn()}));
const period = {year:2026,quarter:4};
const stamp='2026-12-11T02:03:00Z';
const submission:MetricRow={building_id:'one',id:'first',record_year:2026,record_quarter:4,created_at:stamp,
  total_area:1000,vacant_area:125,vacancy_rate:12.5,net_effective_rent:115,owner_user_name:'原负责人',
  actual_operator_name:'管理员甲',submission_source:'admin_override'};
const buildings=[{id:'one',name:'核查一号楼',grade:'P',submarket:'CBD'}];
function snapshot(overrides:Partial<MetricRow>={},limits=DEFAULT_SYSTEM_CONFIG.anomaly_thresholds) {
  return buildReport({period,capturedAt:stamp,buildings,submissions:[{...submission,...overrides}],users:[],
    previousMetrics:[{...submission,record_quarter:3,net_effective_rent:100,vacant_area:25,vacancy_rate:0.025}]},
  {...DEFAULT_SYSTEM_CONFIG,anomaly_thresholds:limits});
}
const summary={quarterKey:'2026Q4',lockedCount:12,fullSnapshotId:null,fullPublishedAt:null,rolledBack:false,live:null,draft:null};
const live={updatedAt:stamp,sourceSnapshotId:'full',sourceSnapshotAt:stamp,sourceKind:'full_publish',visibility:'all',sourceChanged:false};
const fingerprint='d'.repeat(64);
const empty={metricsFingerprint:fingerprint,published:false,summary,snapshotId:null,publishedAt:null,history:[],pending:[],snapshots:[]};
const full={id:'full',snapshot_kind:'full_publish',published_at:stamp,building_count:1};
const lastPatch={...full,id:'patch',snapshot_kind:'single_patch'};
const published={...empty,snapshots:[full],published:true,snapshotId:'full',publishedAt:stamp,summary:{...summary,fullSnapshotId:'full',fullPublishedAt:stamp,live}};
const pending={revision:'451:321',changes:[{field:'vacancy_rate',before:9,after:12.5}],building_id:'one',submission_id:'first',name:'核查一号楼',operator_name:'管理员甲',submitted_at:stamp,source:'admin_override'};
const show=()=>render(<QuarterlyReportPanel period={{...period,ready:true,setYear:vi.fn(),setQuarter:vi.fn(),
  configured:{data:period,loading:false,error:undefined,reload:vi.fn()}}} history={null}/>);
const api=vi.fn();
beforeEach(()=>{
  vi.clearAllMocks();
  vi.mocked(loadReport).mockResolvedValue(snapshot());
  api.mockReset().mockImplementation(async()=>Response.json(empty));
  vi.stubGlobal('fetch',api);
});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});

describe('quarterly review workflow',()=>{
  it('warns at both default thresholds, honors live configuration, and drills into the correct market',async()=>{
    expect(snapshot().latest[0].warnings).toHaveLength(2);
    expect(snapshot({net_effective_rent:85}, {...DEFAULT_SYSTEM_CONFIG.anomaly_thresholds,rent_qoq_pct:16,vacancy_pp_delta:11}).latest[0].warnings).toHaveLength(0);
    expect(snapshot({net_effective_rent:85}).latest[0].warnings).toHaveLength(2);
    expect(snapshot().latest[0]).toMatchObject({operator:'管理员甲',submitter:'原负责人'});
    show();
    const button=await screen.findByRole('button',{name:'CBD'});
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded','true');
    expect(within(button.closest('table')!).getByRole('link',{name:/去填报页直改/})).toHaveAttribute('href','/update?mode=all&buildingId=one&year=2026&quarter=4&returnYear=2026&returnQuarter=4&returnTo=%2Fadmin%3Fsection%3Dsubmissions%26tab%3Dreview%26returnYear%3D2026%26returnQuarter%3D4');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded','false');
  });
  it('blocks every hard error, reloads after returning from direct edit, and requires a second confirmation',async()=>{
    for (const changes of [{net_effective_rent:null},{total_area:0},{vacancy_rate:null},{vacant_area:1001},{vacancy_rate:12}])
      expect(snapshot(changes).latest[0].values.issues.length).toBeGreaterThan(0);
    vi.mocked(loadReport).mockResolvedValueOnce(snapshot({vacant_area:1001}));
    show();
    expect(await screen.findByRole('button',{name:/一键正式发布/})).toBeDisabled();
    expect(screen.queryByRole('link', { name: /去生成/ })).toBeNull();
    expect(screen.getByText('空置面积超过总面积')).toBeTruthy();
    fireEvent(window,new PageTransitionEvent('pageshow',{persisted:true}));
    const button=await screen.findByRole('button',{name:/一键正式发布/});
    await waitFor(()=>expect(button).not.toBeDisabled());
    api.mockImplementationOnce(async()=>Response.json({action:'publish',snapshotIds:['full']})).mockImplementation(async()=>Response.json(published));
    fireEvent.click(button);
    expect(screen.getByText(/1 栋.*快照/)).toBeTruthy();
    expect(api.mock.calls.every(([,options])=>options.method==='GET')).toBe(true);
    fireEvent.click(screen.getByRole('button',{name:'取消'}));
    await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button',{name:'确认发布'}));
    expect(await screen.findByText('2026 Q4 已发布')).toBeTruthy();
    expect(screen.getByRole('link', { name: '去生成/发布本季季报 →' }))
      .toHaveAttribute('href', '/admin?section=buildings-materials&tab=quarterly-reports&quarter=2026Q4');
    expect(JSON.parse(api.mock.calls.find(([,options])=>options.method==='POST')![1].body)).toEqual({...period,action:'publish',expectedIds:['first'],expectedEventId:null,expectedMetricsFingerprint:fingerprint});
  });
  it.each(['同步此栋','一键增量同步至正式地图与看板'])('clears one post-publish correction through %s and rolls back the full snapshot',async label=>{
    api.mockImplementationOnce(async()=>Response.json({...published,pending:[pending]}))
      .mockImplementationOnce(async()=>Response.json({action:'patch_buildings',snapshotIds:['patch']}))
      .mockImplementationOnce(async()=>Response.json({...published,snapshots:[lastPatch,full],summary:{...published.summary,live:{...live,sourceChanged:true}}}))
      .mockImplementationOnce(async()=>Response.json({action:'rollback',snapshotIds:['rollback']}))
      .mockImplementationOnce(async()=>Response.json({...empty,summary:{...summary,rolledBack:true,live:{...live,sourceChanged:true}}}));
    show();
    await screen.findByText('已有 1 栋发布后新修订');
    fireEvent.click(screen.getByRole('button',{name:label}));
    expect(api).toHaveBeenCalledTimes(1);
    expect(screen.getByText('9% → 12.5%')).toBeTruthy();
    expect(screen.getByText(/线上季报将保留/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'确认同步'}));
    await waitFor(()=>expect(api).toHaveBeenCalledTimes(3));
    expect(await screen.findByText(/线上季报与地图来源不一致/)).toBeTruthy();
    expect(screen.queryByText('已有 1 栋发布后新修订')).toBeNull();
    expect(JSON.parse(api.mock.calls[1][1].body)).toEqual({...period,action:'patch_buildings',snapshotId:'full',buildingIds:['one'],expectedIds:['first'],expectedRevisions:['451:321']});
    fireEvent.click(await screen.findByRole('button',{name:'回滚至发布前快照'}));
    expect(screen.getByText(/最近一次单栋勘误/)).toBeVisible();
    const rollback=screen.getByRole('button',{name:'确认回滚'});
    expect(rollback).toBeDisabled();
    fireEvent.change(screen.getByLabelText('回滚原因'),{target:{value:'核对原值'}});
    expect(api).toHaveBeenCalledTimes(3);
    fireEvent.click(rollback);
    await screen.findByText('2026 Q4 未发布');
    expect(screen.getByText('已回滚')).toBeTruthy();
    expect(screen.getByText('12 栋')).toBeTruthy();
    expect(screen.getByRole('link',{name:'处理本季季报'})).toHaveAttribute('href',expect.stringContaining('quarter=2026Q4'));
    expect(JSON.parse(api.mock.calls[3][1].body)).toEqual({...period,action:'rollback',snapshotId:'full',expectedEventId:'patch',expectedMetricsFingerprint:fingerprint,reason:'核对原值'});
  });
  it('keeps the original rollback confirmation and reason when a newer correction arrives', async () => {
    api.mockImplementationOnce(async()=>Response.json(published))
      .mockImplementationOnce(async()=>Response.json({error:'其他管理员刚刚完成勘误，请刷新后重新核对'},{status:409}));
    show();
    fireEvent.click(await screen.findByRole('button',{name:'回滚至发布前快照'}));
    fireEvent.change(screen.getByLabelText('回滚原因'),{target:{value:'待重新核对'}});
    fireEvent.click(screen.getByRole('button',{name:'确认回滚'}));
    expect(await screen.findByText(/请刷新后重新核对/)).toBeVisible();
    expect(screen.getByLabelText('回滚原因')).toHaveValue('待重新核对');
    expect(JSON.parse(api.mock.calls[1][1].body)).toMatchObject({snapshotId:'full',expectedEventId:'full'});
    expect(screen.queryByText('已回滚')).toBeNull();
  });
  it('exports unified stock and future projects in one workbook with delivery authorization',async()=>{
    const rows=futureRows(period,[...buildings,{...buildings[0],id:'two',is_entered_market:true,launch_year:'2026',launch_quarter:'Q4'},
      {...buildings[0],id:'three',is_entered_market:true,launch_year:'2025'}],[],[],[]);
    expect(rows.map(p=>p.id)).toEqual(['one','two']);
    const transferred = { ...rows[1], id: 'linked', buildingId: 'one' };
    vi.mocked(loadFutureSupply).mockResolvedValue({period,capturedAt:stamp,rows:[...rows, transferred],
      submissions:[{ id: 'original', future_supply_id: transferred.id, created_at: stamp,
        record_year: period.year, record_quarter: period.quarter, owner_user_name: '原负责人',
        actual_operator_name: '管理员甲', user_name: '原负责人' }]});
    show();
    await screen.findByText('甲级写字楼');
    fireEvent.click(screen.getByRole('button',{name:/导出总表/}));
    fireEvent.click(screen.getByRole('menuitem',{name:/导出全部楼宇总表/}));
    await waitFor(()=>expect(saveAs).toHaveBeenCalledTimes(1),{timeout:4000});
    expect(authorizeCriticalExport).toHaveBeenCalledWith('EXPORT_DATA','quarterly_submissions',3);
    expect(logAction).toHaveBeenCalledWith(undefined, 'EXPORT_DATA', expect.objectContaining({
      future_supply_count: 2, stock_building_count: 1, record_count: 3, raw_submission_count: 2,
    }));
    expect(vi.mocked(saveAs).mock.calls[0][1]).toBe('季度总表_2026Q4.xlsx');
  });
});

it('只有打开整季回滚才读取对应快照的说明，找回后仍需主动确认', async () => {
  const ws = formHarness();
  try {
    const reason = '与备查底稿逐栋核对后修订';
    ws.seed(formDraft('quarterlyRollback', period.year, period.quarter, published.snapshotId),
      { reason, operationId: crypto.randomUUID() });
    api.mockImplementationOnce(async () => Response.json(published));
    const view = show();
    const button = await screen.findByRole('button', { name: '回滚至发布前快照' });
    expect(ws.actions).toEqual([]);
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(screen.getByLabelText(/回滚原因/)).toHaveValue(reason);
    expect(api.mock.calls.some(([, request]) => request?.method === 'POST')).toBe(false);
    view.unmount();
  } finally { ws.restore(); }
});
