import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AuditLogRecord, type AuditLog } from './AuditLogRecord';
import { groupAuditRows } from '@/src/lib/audit/batches';

const call = vi.hoisted(()=>vi.fn());
vi.mock('@/src/services/supabaseClient',()=>({supabase:{from:()=>({select:()=>({in:()=>({abortSignal:call})})})}}));
vi.mock('@/src/components/demo',()=>({MaskedText:({children}:{children:string})=>children}));
const seven: AuditLog[] = Array.from({length:7},(_,index)=>({
  id:index+1,user_id:'admin',actor_kind:'user',actor_name:'管理员甲', action_type:'QUARTERLY_RECORD_INSERT',
  request_source:'database_trigger',audit_source:'web_submission',evidence:'server_authoritative',
  batch_id:'test-batch',object_type:'building',object_id:'project-'+(index+1),object_name:'示例项目'+(index+1),
  quarter:'2026 Q4',created_at:'2026-12-28T05:06:45Z',details:{outcome:'success',record_id:'record-'+(index+1)},
  old_values:{asking_rent:130+index},new_values:{asking_rent:160+index},
}));

it('reads only the summary initially and expands all seven per-record differences in order',async()=>{
  call.mockResolvedValue({data:[...seven].reverse(),error:null});
  const timeline=vi.fn();
  render(<AuditLogRecord record={groupAuditRows(seven)[0]} isDemo={false} onPerson={vi.fn()} onObject={timeline}/>);
  expect(screen.getByText('服务端权威')).toBeInTheDocument();
  expect(screen.getByText(/13:06:45/)).toBeInTheDocument();
  expect(call).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'批量新增季度记录 · 2026 Q4 · 7 个项目'}));
  expect(await screen.findAllByText('改前')).toHaveLength(7);
  expect(await screen.findAllByText('改后')).toHaveLength(7);
  expect(screen.getAllByText('test-batch')).toHaveLength(7);
  expect(screen.getByText('record-7')).toBeVisible();
  fireEvent.click(screen.getAllByText('查看此对象时间线')[0]);
  expect(timeline).toHaveBeenCalledWith('building','project-1');
});
