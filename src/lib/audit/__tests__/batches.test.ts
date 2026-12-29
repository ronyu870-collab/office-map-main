import { describe, expect, it } from 'vitest';
import { auditBatchLabel, auditEvidence, auditObject, auditPage, auditQuarter, auditSource, groupAuditRows, type AuditLog } from '../batches';
import { auditPrincipal, displayAuditActor } from '@/src/utils/auditActor';

function row(id: number, batch = 'tx:7', fields: Partial<AuditLog> = {}): AuditLog {
  return { id, user_id: 'editor', action_type: 'QUARTERLY_RECORD_INSERT', details: {},
    created_at: '2026-12-01T10:17:23Z', batch_id: batch, object_id: 'project-' + id,
    object_type: 'building', request_source: 'database_trigger', quarter: '2026 Q4', ...fields };
}

describe('audit batches and truthful fallbacks', () => {
  it('retains every member and never mixes another actor or a client observation with a server batch', () => {
    const seven = Array.from({ length: 7 }, (_, n) => row(n+1));
    const result = groupAuditRows([...seven, row(8,'tx:7',{user_id:'admin'}),row(9,'tx:7',{request_source:'frontend'}),row(10,'')]);
    expect(result).toHaveLength(4);
    expect(result[0].members?.map(record=>record.id)).toEqual([1,2,3,4,5,6,7]);
    expect(auditBatchLabel(result[0].members!)).toBe('批量新增季度记录 · 2026 Q4 · 7 个项目');
    expect(auditEvidence(result[0])).toBe('服务端权威');
    expect(auditEvidence(result[2])).toBe('前端行为');
    expect(seven[0].members).toBeUndefined();
    expect(groupAuditRows([row(11,'',{operation_id:'rpc:42'}),row(12,'',{operation_id:'rpc:42'})])).toHaveLength(1);
  });

  it('paginates by logical group even across concurrent, noncontiguous physical pages', async()=>{
    const all = [row(9,'a'),row(8,'a'),row(7,'b'),row(6,'c'),row(5,'a'),row(4,'c'),row(3,'b'),row(2,''),row(1,'')];
    const load: Parameters<typeof auditPage>[0] = async (cursor,count,filter) =>
      all.filter(item=>(!cursor || item.id < cursor.id) && (!filter || filter.identifiers.includes(item[filter.field]!))).slice(0,count);
    const first=await auditPage(load,null,2);
    expect(first.rows.map(head=>head.id)).toEqual([9,7]);
    expect(first.rows[0].members?.map(record=>record.id)).toEqual([9,8,5]);
    expect(first.rows[1].members?.map(record=>record.id)).toEqual([7,3]);
    const second=await auditPage(load,first.next,2);
    expect(second.rows.map(head=>head.id)).toEqual([6,2]);
    const third=await auditPage(load,second.next,2);
    expect(third.rows.map(head=>head.id)).toEqual([1]);
    expect(third.next).toBeNull();
  });

  it('prefers the immutable name, then type, quarter and shortened business key, never a bare dash',()=>{
    expect(auditObject(row(1,'',{ target_name:'旧名',object_name:'楼宇快照' }))).toBe('楼宇快照');
    expect(auditObject(row(2,'',{ target_name:'—',object_id:'aabbccdd-1234' }))).toBe('楼宇 · 2026 Q4 · aabbccdd');
    expect(auditObject(row(3,'',{ object_id:undefined, object_type:'future_supply',quarter:undefined }))).toBe('未来供应 · 3');
    expect(auditQuarter(row(4,'',{ quarter:undefined,details:{ record_year:2026,record_quarter:4 } }))).toBe('2026 Q4');
    expect(auditSource(row(5,'',{ audit_source:'historical_backfill' }))).toBe('历史补录');
    expect(auditEvidence(row(6,'',{ request_source:undefined }))).toBe('历史记录');
  });

  it('retains the true operator and shows delegated ownership independently',()=>{
    const event={ actor_kind:'user',actor_name:'管理员甲',on_behalf_of:'user-1234',details:{owner_user_name:'编辑乙'} };
    expect(displayAuditActor(event)).toBe('管理员甲');
    expect(auditPrincipal(event)).toBe('编辑乙');
    expect(displayAuditActor({actor_kind:'user',user_id:'1234567890'})).toBe('用户 · 12345678');
    expect(displayAuditActor({actor_kind:'unknown',actor_name:'伪造姓名',user_name:'今日目录'})).toBe('身份待核验');
    expect(displayAuditActor({actor_kind:'tool'})).toBe('授权工具');
    expect(displayAuditActor({actor_kind:'system'})).toBe('系统任务');
  });
});

it('keeps the two lease transfer facts together while retaining the business request identifier',()=>{
 const changes=[row(1,'tx:lease',{action_type:'LEASE_TRANSACTION_UPDATE',object_id:'family'}),
   row(2,'tx:lease',{action_type:'TRANSFER_SUBMISSION',object_id:'family',operation_id:'transfer-2'})];
 const groups=groupAuditRows(changes);
 expect(groups).toHaveLength(1);
 expect(groups[0].members?.[1].operation_id).toBe('transfer-2');
 expect(auditBatchLabel(groups[0].members!)).toBe('转交租赁记录 · 2026 Q4 · 2 条明细');
});
