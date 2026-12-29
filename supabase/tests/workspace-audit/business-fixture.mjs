// Isolated UI fixtures. The real form, editor state, validation, network
// draft client, IndexedDB queue and submit handlers are bundled into Chrome.
// Only identity, downstream business services and navigation are synthetic.
export const owner = '10000000-0000-4000-8000-000000000001';
export const leaseId = '20000000-0000-4000-8000-000000000001';
const towerId = '30000000-0000-4000-8000-000000000001';

export const application = `
  import {QuarterlyUpdateWorkspace} from "@/src/app/update/components/QuarterlyUpdateWorkspace";
  import {AdminQuarterlyEditor} from "@/src/app/update/components/AdminQuarterlyEditor";
  import {BuildingForm} from "@/src/components/admin/buildings/BuildingForm";
  import {GridPanel} from "@/src/components/admin/grid/GridPanel";
  import AiPage from "@/src/app/ai/page";
  const noop=()=>{};
  const user={id:'${owner}',email:'synthetic@example.invalid',user_metadata:{full_name:'合成顾问'}};
  const auth={user,role:'editor',displayName:'合成顾问',session:{user,access_token:'fixture'}};
  const tower={id:'${towerId}',name:'国贸一期',grade:'A',submarket:'金融街',sort_order:1,total_area:100000,
    owner:'业主甲',property_management:'物业甲',revision:'r1',project_type:'stock',former_names:[],assignee:null,
    location_lng:116.4,location_lat:39.9,leasable_area:7000,quarterly_reporting_enabled:true,
    brochure_revision:'b1',address:'原地址',city:'北京'};
  const config={table:'synthetic',label:'合成记录',cols:[
    {key:'id',label:'ID',type:'uuid',hidden:true,readOnly:true},
    {key:'name',label:'名称',type:'text',required:true},
    {key:'amount',label:'面积',type:'number'}]};
  const record={...legacy,id:'${leaseId}',updated_at:'2026-12-12T09:00:00Z',user_id:user.id,
    created_by:user.id,submitter_id:user.id,family_id:'${leaseId}',version_no:1,record_status:'active',
    lease_start_month:null,is_lease_start_unknown:true};
  const leaseProps={isOpen:true,onClose:noop,onSubmitSuccess:()=>window.finished=true,userId:user.id,userName:'合成顾问'};
  window.account=auth;
  window.appSession={status:'authenticated',session:auth};
  window.towers=[tower];
  window.record=record;
  window.finished=false;
  window.writes=[];
  window.done=(value)=>{window.writes.push(value);};
  window.receipt={regular_count:1,future_count:0,submitted_at:'2026-12-12T09:00:00Z'};
  window.openBusiness=kind=>{
    window.kind=kind;
    if (kind==='admin' || kind==='building' || kind==='grid') auth.role='admin';
    try {localStorage.setItem('quarterly-client-ack:20261008-v2:'+user.id,'saved-closed-legacy-pages');}catch{}
    const settings={
      quarter:[QuarterlyUpdateWorkspace,{}],
      admin:[AdminQuarterlyEditor,{year:2026,quarter:4,actorId:user.id,target:null,returnTo:null,lag:false}],
      building:[BuildingForm,{row:tower,people:[],onSave:async()=>{window.finished=true},onDirty:noop}],
      grid:[GridPanel,{config,dicts:{}}],
      market:[SubmarketProfileEditor,{...props,onSave:async(value,publish)=>{if(publish)window.done(value.overview);window.finished=true;return true;}}],
      newLease:[LeaseTransactionForm,leaseProps],
      editLease:[LeaseTransactionForm,{...leaseProps,mode:'edit',initialData:record}],
      ai:[AiPage,{}],
    };
    document.querySelector('main').style.maxWidth='none';
    document.querySelector('main').style.height='95vh';
    editor.render(createElement(...settings[kind]));
  };
`;

const supabase = `
  const state=()=>window.account;
  const from=table=>{
    const query={};
    const read=async()=>{
      const tower=window.towers[0];
      const rows={
        buildings:window.towers,
        synthetic:[{id:'a',name:'合成甲',amount:10,updated_at:'v1'}],
        user_roles:{role:state().role},
        building_assignments:[{building_id:tower.id}],
        app_settings:[{key:'current_submission_year',value:'2026'},{key:'current_submission_quarter',value:'4'}],
        building_metrics:[{building_id:tower.id,record_year:2026,record_quarter:3,asking_rent:444,total_area:120000}],
        quarterly_submissions:window.kind!=='admin'?[]:[{
          id:'sub-a1',building_id:tower.id,asking_rent:420,management_fee:40,face_rent:360,
          rent_free_period:4,net_effective_rent:320,vacant_area:2000,vacancy_rate:2,total_area:100000,
          notes:'本季备注',actual_operator_name:'顾问甲',created_at:'2026-12-10T02:00:00Z'}],
        update_drafts:query.singleRow?null:[],
        lease_transaction_drafts:{updated_at:'2026-12-12',draft_data:window.legacyDraft},
        lease_transactions:query.singleRow?window.record:[],
        lease_transactions_active_v1:query.singleRow?window.record:[],
      };
      let data=Object.hasOwn(rows,table)?rows[table]:window.kind?.endsWith('Lease')
        ?[{industry_level1:'专业服务',sub_industry:'咨询',sort_order:1,is_active:true,aliases:[]}]:[];
      if (Array.isArray(data) && query.singleRow) data=data[0]??null;
      if (Array.isArray(data) && query.slice) data=data.slice(...query.slice);
      return {data,count:Array.isArray(data)?data.length:1,error:null};
    };
    for (const name of ['select','eq','neq','gt','gte','lt','lte','in','not','order','or','is','limit','abortSignal','ilike'])
      query[name]=()=>query;
    query.range=(first,last)=>{query.slice=[first,last+1];return query};
    query.then=(yes,no)=>read().then(yes,no);
    query.maybeSingle=query.single=()=>{query.singleRow=true;return query};
    query.update=query.insert=patch=>{if(table==='synthetic') window.done(patch.name);return query;};
    return query;
  };
  async function rpc(name,args){
    if (name==='submit_quarterly_batch_v2') {
      window.done(args.p_regular_rows[0].vacant_area);
      return {data:[window.receipt]};
    }
    if (name==='save_quarterly_draft_v2') return {data:[{revision:1,updated_at:window.receipt.submitted_at}]};
    if (name==='submit_lease_transaction_draft_v1') {
      window.done(args.p_transaction.company);
      return {data:{id:'${leaseId}',...args.p_transaction}};
    }
    if (name==='revise_lease_transaction_v1') {
      window.done(args.p_patch.company);
      return {data:{...window.record,...args.p_patch,id:crypto.randomUUID(),supersedes_id:args.p_source_id,
        modification_reason:args.p_reason,version_no:window.record.version_no+1,
        updated_at:new Date(Date.parse(args.p_expected_updated_at)+1000).toISOString()}};
    }
    return {data:{projects:[{id:'${towerId}',owners:[state().user.id]}],people:[{id:state().user.id,name:'合成顾问'}]}};
  }
  export const supabase={from,rpc,auth:{
    getSession:async()=>({data:{session:state().session}}),
    getUser:async()=>({data:{user:state().user}}),
    onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),
  }};
`;

export const fixture = {
  useRealDraftClient:true,
  modules:{
    '/src/components/SessionProvider.tsx':'export const useAppSession=()=>window.appSession;',
    '/src/services/Auth.ts':`export const getSessionFast=async()=>window.account,
      getSession=getSessionFast,clearImpersonationCache=()=>{},clearSessionCache=()=>{};`,
    '/src/services/supabaseClient.ts':supabase,
    '/src/services/adminSubmission.ts':`export const adminSubmission=async(path,body)=>{
      if(path==='update/admin-override'){
        window.done(body.p_regular_rows[0].asking_rent);
        return window.receipt;
      }
      throw Error('Unexpected admin write');
    };`,
    '/src/components/admin/adminRequest.ts':`export const authFetch=async(path,init)=>{
      const body=JSON.parse(init.body);window.done(body.name);return {id:body.id};};`,
    '/src/lib/system-config/client.tsx':`
      import {DEFAULT_SYSTEM_CONFIG} from './defaults';
      const permissions={active:false};
      export const useSystemConfig=()=>DEFAULT_SYSTEM_CONFIG,usePermissionContext=()=>permissions;`,
    '/src/app/update/components/useAssignedBuildings.ts':`
      const mutate=async()=>{};
      export const useAssignedBuildings=()=>({buildings:window.towers,error:null,mutate});`,
    '/src/contexts/ImpersonationContext.tsx':`
      const state={isImpersonating:false,targetUserId:null};
      export const useImpersonation=()=>state;`,
  },
  dependencies:{
    'next/navigation':`
      const router={replace(){},push(){},refresh(){},prefetch(){},back(){}};
      const search=new URLSearchParams();
      export const useRouter=()=>router,usePathname=()=>'/update',useSearchParams=()=>search;`,
    'next/link':`import React from 'react';export default props=>React.createElement('a',props);`,
    'next/image':`export default ()=>null;`,
    'next/dynamic':`export default ()=>()=>null;`,
    'ag-grid-react':`export const AgGridReact=()=>null,useGridCellEditor=()=>{};`,
    'ag-grid-community':`export const ModuleRegistry={registerModules:()=>{}},AllCommunityModule={},
      themeQuartz={withParams:()=>({})};`,
  },
};
