// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from './route';
const mocks = vi.hoisted(()=>({ rpc:vi.fn(),access:vi.fn() }));
vi.mock('../managementAccess',()=>({managementClient:mocks.access}));
const id = '91cdf64f-f2e3-4a95-936d-8807c932df74';
const other = '7ccb6aab-b1bd-4edb-9993-cd71ac0369ea';
const period = {year:2026,quarter:4};
const url = 'https://example.test/api/admin/quarterly-publish';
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
    const data={published:true,snapshotId:id,publishedAt:'2026-12-15T02:00:00+00:00',
      snapshots:[{id:other,snapshot_kind:'single_patch'}],history:[{building_id:id,snapshot_id:other}],
      pending:[{building_id:id,name:'甲楼',submitted_at:'2026-12-15T03:00:00Z',submission_id:other,operator_name:'管理员甲',source:'admin_override'}]};
    mocks.rpc.mockResolvedValue({data});
    const response=await GET(new Request(url+'?year=2026&quarter=4'));
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual(data);
    expect(mocks.rpc).toHaveBeenCalledWith('quarterly_publish_status_v1',{p_year:2026,p_quarter:4});
  });
  it('rejects ambiguous requests and partial receipts',async()=>{
    for (const body of [{action:'publish',quarter:0},{action:'publish',actor:id},{action:'patch_buildings',buildingIds:[id,id]},
      {action:'patch_buildings',buildingIds:[]},{action:'rollback',snapshotId:id,reason:' '}]) expect((await post(body)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValue({data:{action:'patch_buildings',snapshotIds:[id]}});
    expect((await post({action:'patch_buildings',buildingIds:[id,other]})).status).toBe(503);
  });
  it('passes the quarter and version checks through one database transaction and rejects hard errors',async()=>{
    mocks.rpc.mockResolvedValueOnce({error:{message:'VACANCY_AREA_MISMATCH building='+id,code:'P0001'}})
      .mockResolvedValueOnce({error:{message:'REVIEW_CHANGED',code:'40001'}});
    expect((await post({action:'publish'})).status).toBe(422);
    expect((await post({action:'publish'})).status).toBe(409);
    for (const body of [{action:'publish',expectedIds:[id]},{action:'rollback',snapshotId:id,reason:'源数据有误'},
      {action:'patch_buildings',buildingIds:[id,other],expectedIds:[other,id]}]) {
      mocks.rpc.mockResolvedValueOnce({data:{action:body.action,snapshotIds:body.buildingIds??[id]}});
      expect((await post(body)).status).toBe(200);
      expect(mocks.rpc).toHaveBeenLastCalledWith('apply_quarterly_review_v1',expect.objectContaining({
        p_action:body.action,p_year:2026,p_quarter:4,p_snapshot_id:body.snapshotId??null,
        p_building_ids:body.buildingIds??null,p_expected_ids:body.expectedIds??null,
      }));
    }
  });
});
