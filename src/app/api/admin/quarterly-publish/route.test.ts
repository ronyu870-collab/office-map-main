// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from './route';
const mocks = vi.hoisted(()=>({ rpc:vi.fn(),access:vi.fn() }));
vi.mock('../managementAccess',()=>({managementClient:mocks.access}));
const id = '91cdf64f-f2e3-4a95-936d-8807c932df74';
const other = '7ccb6aab-b1bd-4edb-9993-cd71ac0369ea';
const period = {year:2026,quarter:4};
const url = 'https://example.test/api/admin/quarterly-publish';
const stamp = '2026-12-15T02:00:00+00:00';
const fingerprint = 'a'.repeat(64);
const publish = { action:'publish', expectedIds:[id], expectedEventId:null, expectedMetricsFingerprint:fingerprint };
const summary = {
  quarterKey:'2026Q4', lockedCount:12, fullSnapshotId:id, fullPublishedAt:stamp, rolledBack:false, lastPatchAt:stamp, releaseUpdatedAt:stamp,
  live:{visibility:'all',updatedAt:stamp,sourceSnapshotId:id,sourceKind:'full_publish',sourceSnapshotAt:stamp,sourceChanged:true},
  draft:{visibility:'draft',updatedAt:stamp,sourceSnapshotId:other,sourceKind:'single_patch',sourceSnapshotAt:stamp,sourceChanged:false},
};
const patch = {action:'patch_buildings',snapshotId:id,buildingIds:[id,other],expectedIds:[other,id],expectedRevisions:['451:312','455:-']};
const post = (payload:object)=>POST(new Request(url,{method:'POST',body:JSON.stringify({...period,...payload})}));
beforeEach(()=>{vi.clearAllMocks();mocks.access.mockResolvedValue({rpc:mocks.rpc});});

describe('quarterly publication API',()=>{
  it('requires the real management session before reads and writes',async()=>{
    mocks.access.mockResolvedValue(null);
    expect((await GET(new Request(url+'?year=2026&quarter=4'))).status).toBe(403);
    expect((await post({action:'publish'})).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('returns uncached full state with pending attribution, even when the most recent snapshot is a patch',async()=>{
    const data={metricsFingerprint:fingerprint,summary:{...summary,archived:false},published:true,snapshotId:id,publishedAt:'2026-12-15T02:00:00+00:00',
      snapshots:[{id:other,snapshot_kind:'single_patch',published_at:stamp,building_count:1}],
      history:[{building_id:id,snapshot_id:other,name:'甲楼',changed_at:stamp,old_rent:120,new_rent:120,old_vacancy:0.125,new_vacancy:0.175}],
      pending:[{building_id:id,name:'甲楼',revision:'451:312',changes:[{field:'vacancy_rate',before:12.5,after:17.5}],submitted_at:'2026-12-15T03:00:00Z',submission_id:other,operator_name:'管理员甲',source:'admin_override'}]};
    mocks.rpc.mockResolvedValue({data});
    const response=await GET(new Request(url+'?year=2026&quarter=4'));
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual(data);
    expect(mocks.rpc).toHaveBeenCalledWith('quarterly_publish_status_v2',{p_year:2026,p_quarter:4});
    for (const result of [{...data,metricsFingerprint:undefined}, {...data,history:[{}]}, {...data,summary:{...summary,releaseUpdatedAt:null}},
      {...data,pending:[{...data.pending[0],submitted_at:'not-a-timestamp'}]}]) {
      mocks.rpc.mockResolvedValueOnce({data:result});
      expect((await GET(new Request(url+'?year=2026&quarter=4'))).status).toBe(503);
    }
  });
  it('keeps lock coverage independent from map status and rejects a response for another quarter',async()=>{
    mocks.rpc.mockResolvedValue({data:{...summary,fullSnapshotId:null,fullPublishedAt:null,lastPatchAt:null,rolledBack:true}});
    const response=await GET(new Request(url+'?year=2026&quarter=4&summary=1'));
    expect(await response.json()).toMatchObject({lockedCount:12,fullSnapshotId:null,rolledBack:true,live:{sourceChanged:true}});
    expect(mocks.rpc).toHaveBeenCalledWith('quarterly_status_summary_v1',{p_year:2026,p_quarter:4});
    expect((await GET(new Request(url+'?year=2026&quarter=3&summary=1'))).status).toBe(503);
    mocks.rpc.mockResolvedValue({data:{...summary,lockedCount:-1}});
    expect((await GET(new Request(url+'?year=2026&quarter=4&summary=1'))).status).toBe(503);
  });
  it('rejects ambiguous requests and partial receipts',async()=>{
    for (const body of [{action:'publish',quarter:0},{action:'publish',actor:id},{action:'patch_buildings',buildingIds:[id,id]},
      {action:'patch_buildings',buildingIds:[]},{action:'rollback',snapshotId:id,reason:'错误'}, {action:'rollback',snapshotId:id,expectedEventId:other,reason:' '},{action:'publish'},
      {action:'publish',expectedIds:[id]}, {...publish,expectedEventId:undefined}, {...publish,expectedMetricsFingerprint:'invalid'},
      {action:'rollback',snapshotId:id,expectedEventId:other,reason:'旧版缺指纹'}, {...patch,expectedRevisions:['451:312']},{...patch,snapshotId:null},{...patch,expectedIds:[]}]) expect((await post(body)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValue({data:{action:'patch_buildings',snapshotIds:[id]}});
    expect((await post(patch)).status).toBe(503);
  });
  it('passes the quarter and version checks through one database transaction and rejects hard errors',async()=>{
    mocks.rpc.mockResolvedValueOnce({error:{message:'VACANCY_AREA_MISMATCH building='+id,code:'P0001'}})
      .mockResolvedValueOnce({error:{message:'REVIEW_CHANGED',code:'40001'}});
    expect((await post(publish)).status).toBe(422);
    expect((await post(publish)).status).toBe(409);
    const undo = { action:'rollback',snapshotId:id,expectedEventId:other,expectedMetricsFingerprint:fingerprint,reason:'源数据有误' };
    mocks.rpc.mockResolvedValueOnce({error:{message:'REVIEW_CHANGED',code:'40001'}});
    expect((await post(undo)).status).toBe(409);
    for (const body of [publish, {...publish,expectedEventId:other}, undo,
      patch]) {
      const correction = 'buildingIds' in body ? body : null;
      mocks.rpc.mockResolvedValueOnce({data:{action:body.action,snapshotIds:correction?.buildingIds??[id]}});
      expect((await post(body)).status).toBe(200);
      expect(mocks.rpc).toHaveBeenLastCalledWith('apply_quarterly_review_v1',expect.objectContaining({
        p_action:body.action,p_year:2026,p_quarter:4,p_snapshot_id:'snapshotId' in body ? body.snapshotId : null,
        p_building_ids:correction?.buildingIds??null,p_expected_ids:'expectedIds' in body ? body.expectedIds : null,
        p_expected_event_id:'expectedEventId' in body ? body.expectedEventId : null,
        p_expected_metrics_fingerprint:correction ? null : fingerprint,
        p_expected_revisions:correction?.expectedRevisions??null,
      }));
    }
  });
});
