import { afterEach, expect, it } from 'vitest';
import { readDrafts, restoreQuestion } from '@/src/features/colliers-ai/client/drafts';
import { parseLeaseDraft } from '@/src/app/lease-submission/leaseDraftShape';
import { getLeaseResume } from '@/src/app/lease-submission/leaseResume';
import { readLeaseRecovery } from '@/src/services/leaseTransactionDraftService';
import { emptySubmarketProfile } from '@/src/app/map/model/submarketProfile';
import { recoverResearch } from '@/src/app/map/model/recoverResearch';

afterEach(() => { sessionStorage.clear(); });

it.each([{}, [], 12, null, 'new:----', 'new:' + '-'.repeat(36), 'null', '../', 'invalid'])(
  'rejects malformed lease navigation without crossing accounts %#', value => {
    sessionStorage.setItem('lease-transaction:resume:old', String(value));
    expect(getLeaseResume('old')).toBeNull();
    expect(getLeaseResume('another')).toBeNull();
  });

it.each(['create', crypto.randomUUID(), 'new:' + crypto.randomUUID()])('restores a real lease target %s', target => {
  sessionStorage.setItem('lease-transaction:resume:old', target);
  expect(getLeaseResume('old')).toBe(target);
});

const slot = 'lease-transaction:recovery:old';
const draft = { version: 1, values: { company: '本机成交', face_rent: '0', area_sqm: '311.25' }, ui: { faceRentUnit: 'daily' } };
it.each([{draft: {...draft, values: []}}, {draft:{ ...draft, values:{company:13}}},
  {draft:{ ...draft, values:{face_rent:'Infinity'}}}, {draft:{...draft, values:{is_lease_start_unknown:'yes'}}},
  {draft:{ ...draft, ui:{faceRentUnit:'yearly'}}}, {draft:{ ...draft, ui:{behalfUserId:1}}},
  {baseline:[]}, {updatedAt:'bad'}, {saved:'no'}, {uiBaseline:{oldGradeUnknown:'yes'}}])(
  'isolates malformed lease data while keeping the damaged copy %#', patch => {
    const raw = JSON.stringify({ draft, updatedAt:null, ...patch });
    sessionStorage.setItem(slot, raw);
    expect(readLeaseRecovery('old')).toBeNull();
    expect(sessionStorage.getItem(slot)).toEqual(raw);
  });

it('retains old daily rent units, missing fields, numeric strings and explicit zero', () => {
  sessionStorage.setItem(slot, JSON.stringify({ draft, updatedAt:null }));
  expect(readLeaseRecovery('old')?.draft).toMatchObject({
    values: { company:'本机成交', face_rent:0, area_sqm:311.25 },
    ui: { faceRentUnit:'daily', effectiveRentUnit:'monthly', floorUnknown:false },
  });
  const saved = parseLeaseDraft({version:1, values:{lease_start_month:'2026-09-01', industry:'历史分类', is_manual_building:true}});
  expect(saved?.values).toEqual({lease_start_month:'2026-09',is_manual_building:true});
  expect(saved?.ui.manualBuilding).toBe(true);
});

it.each([{id:5}, {id:'wrong#'}, {id:'ok',conversationId:[]}, {id:'ok',sourceKey:[]},
  {id:'ok',conversationId:'bad-id'}, {id:'ok',sourceKey:'bad-key'}])(
  'one corrupt AI turn does not hide another valid question %#', pending => {
    const id = crypto.randomUUID();
    sessionStorage.setItem('colliers-ai-v2:drafts:old',JSON.stringify({
      selected: ['new'], slots:{ new: {text:'本次输入'},[id]:{text:'错误会话',pending} },
    }));
    expect(readDrafts('old')).toEqual({selected:undefined,slots:{new:{text:'本次输入'}}});
    expect(() => restoreQuestion({text:'重新发送',buildingSelection:null,pending:pending as never})).toThrow();
  });

it.each([null, {}, {policies:'bad'}, {insights:[null]}, {research:{version:1, projects:[]}},
  {research:{version:2,tags:[],highlights:[],projects:[],guide:{}}}])(
  'bad market drafts cannot invalidate the open editor %#', broken => {
    const original=emptySubmarketProfile();
    expect(() => recoverResearch(broken,original)).toThrow();
    expect(original).toEqual(emptySubmarketProfile());
  });
it('keeps the older summary and editable incomplete rows without publishing',()=>{
  const original=emptySubmarketProfile();
  expect(recoverResearch({overview:'草稿正文',demographics:[{label:'尚未写完'}]},original))
    .toMatchObject({overview:'草稿正文',demographics:[{label:'尚未写完'}], policies:[], insights:[]});
});
