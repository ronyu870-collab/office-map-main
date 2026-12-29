import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DraftSaveStatus } from './DraftSaveStatus';
import { DraftConflictDialog } from './DraftConflictDialog';
import { DraftCenter } from './DraftCenter';
import { DraftVersionHistory } from './DraftVersionHistory';
import { DraftRecoveryDialog } from './DraftRecoveryDialog';
import type { DraftDocument, DraftSyncState } from '@/src/lib/drafts/types';

const draft: DraftDocument = { id:'d', owner_id:'owner', organization_id:'colliers-china', module:'update', draft_id:'2026-Q4',
  updated_at:'2026-12-19T09:45:11Z', version:3, status:'active', conflict_count:0, data:{ amount:120 },
  files:[],conflicts:[] };
const state: DraftSyncState = { phase:'saved', savedAt:draft.updated_at, ready:true, pending:0, cloud:draft,data:draft.data };

it('only presents a cloud timestamp after the receipt and remaining edits agree',()=>{
  const { rerender } = render(<DraftSaveStatus state={{...state,cloud:null}}/>);
  expect(screen.queryByText(/已保存到云端/)).not.toBeInTheDocument();
  rerender(<DraftSaveStatus state={{...state,pending:1}}/>);
  expect(screen.queryByText(/已保存到云端/)).not.toBeInTheDocument();
  rerender(<DraftSaveStatus state={state}/>);
  expect(screen.getByText('已保存到云端 · 17:45')).toBeInTheDocument();
  rerender(<DraftSaveStatus state={{...state,phase:'quota'}} onExport={()=>'{}'}/>);
  expect(screen.getByRole('alert')).toHaveTextContent('本机空间不足');
  expect(screen.getByRole('button',{name:'导出本机草稿'})).toBeEnabled();
});

it('当前草稿已同步，超限原稿仍标明保存在本机并可单独导出', async () => {
  const exportOversized = vi.fn().mockRejectedValue(new Error('storage unavailable'));
  render(<DraftSaveStatus state={{ ...state, oversizedCount: 1, exportOversized }} />);
  expect(screen.getByText('已保存到云端 · 17:45')).toBeVisible();
  expect(screen.getByText(/超限原稿仅保留在本机/)).toBeVisible();
  expect(exportOversized).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '导出超限原稿' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('无法读取本机原稿');
  expect(exportOversized).toHaveBeenCalledTimes(1);
});

it('shows both field copies and sends the explicit conflict decision',async()=>{
  const onResolve=vi.fn().mockResolvedValue(undefined),close=vi.fn();
  render(<DraftConflictDialog open onOpenChange={close} data={draft.data} onResolve={onResolve}
    conflicts={[{ id:'conflict',path:['amount'],local_value:160,cloud_value:120,cloud_present:true,base_version:1,cloud_version:2,created_at:draft.updated_at }]}/>);
  expect(screen.getByText('160')).toBeVisible();
  expect(screen.getByText('120')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'保留本机修改'}));
  await waitFor(()=>expect(close).toHaveBeenCalledWith(false));
  expect(onResolve).toHaveBeenCalledWith('conflict',{resolution:'local'});
});

it('shows draft metadata and requires an explicit confirmation before restoring an earlier version',async()=>{
  const restore=vi.fn().mockResolvedValue(draft),visit=vi.fn(),filter=vi.fn();
  render(<><DraftCenter status="active" drafts={[draft]} onOpen={visit} onStatus={filter} onRetry={()=>{}}/>
    <DraftVersionHistory versions={[{version:1,status:'active',reason:'created',actor_id:'owner',created_at:draft.updated_at,data:null}]}
      current={draft.version} onRestore={restore}/></>);
  fireEvent.click(screen.getByRole('button',{name:'继续编辑'}));
  expect(visit).toHaveBeenCalledWith(draft);
  fireEvent.click(screen.getByRole('button',{name:'已归档'}));
  expect(filter).toHaveBeenCalledWith('archived');
  fireEvent.click(screen.getByRole('button',{name:'恢复此版'}));
  expect(restore).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'确认恢复'}));
  await waitFor(()=>expect(restore).toHaveBeenCalledWith(1));
});

it('keeps the recovery dialogue open on a failed restore so local work remains available',async()=>{
  const close=vi.fn();
  render(<DraftRecoveryDialog draft={draft} open onOpenChange={close} pending={2} onRecover={async()=>{ throw new Error('offline'); }}/>);
  expect(screen.getByText(/还有 2 次修改/)).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'继续编辑'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('无法恢复');
  expect(close).not.toHaveBeenCalled();
});
