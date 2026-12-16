import { createRoot } from 'react-dom/client';
import React from 'react';
import { AdminOperatorContext } from '@/src/app/admin/adminOperatorEmail';
import { AdminEditProtection } from '@/src/components/admin/AdminEditProtection';
import { QuarterlyReportPublishPanel } from '@/src/components/admin/quarterly-report/QuarterlyReportPublishPanel';
import { LeaseTransactionForm } from '@/src/app/lease-submission/components/LeaseTransactionWorkspaceForm';
import BuildingCompareWorkspace from '@/src/app/compare/BuildingCompareWorkspace';
import { StackingPlanWorkspace } from '@/src/components/stacking-plan/StackingPlanWorkspace';
import { LeaseExpiryTimeline } from '@/src/components/lease/LeaseExpiryTimeline';
import PitchSharesPage from '@/src/app/intelligence/pitch/shares/page';
import '@/src/app/globals.css';
import { leasePage, plan, shares } from './phase6-fixtures.mjs';

const userId=shares.advisors[0].id;
window.fetch=async (url,options={})=>{
  if(url.startsWith('/api/stacking-plan/'))return Response.json(plan);
  if(url.startsWith('/api/lease-transactions/expiry'))return Response.json(leasePage);
  if(url.startsWith('/api/intelligence/pitch/v2/shares'))return Response.json(shares);
  if(url.startsWith('/api/notifications')){
    const booking=shares.bookings[0];
    if(options.method==='PATCH' && JSON.parse(options.body).id===booking.id)sessionStorage.setItem('read','1');
    const read=!!sessionStorage.getItem('read');
    return Response.json({notifications:[{id:booking.id,category:'tour_request',title:'收到客户看房预约',summary:'慧谷中心',
      is_read:read,target_href:'/intelligence/pitch/shares?requestId='+booking.id,created_at:booking.createdAt}],unreadCount:read?0:1});
  }
  if(url.startsWith('/api/company-registry')){
    const action=options.body?JSON.parse(options.body).action:'local';
    return Response.json(action==='local'?{lookupEnabled:true,candidates:[{canonicalName:'北京云杉网络科技有限公司'},{canonicalName:'北京云杉数字技术有限公司'}]}:{});
  }
  throw Error(String(url));
};
const pages={
  '/intelligence/pitch/shares':await PitchSharesPage({searchParams:Promise.resolve(Object.fromEntries(new URLSearchParams(location.search)))}),
  '/lease-submission':<LeaseTransactionForm isOpen userId={userId} userName="陈雪" onClose={()=>{}} onSubmitSuccess={()=>{}}/>,
  '/admin':<AdminOperatorContext.Provider value={{ userId,sessionId:userId,email:'admin@example.test' }}>
    <AdminEditProtection><div style={{height:'100dvh',display:'flex',flexDirection:'column'}}>
      <QuarterlyReportPublishPanel initialQuarter="2026Q4" />
    </div></AdminEditProtection></AdminOperatorContext.Provider>,
  '/compare':<BuildingCompareWorkspace/>,
  '/stacking-plan/10':<StackingPlanWorkspace buildingId={plan.building.id}/>,
  '/lease-submission/expiry':<LeaseExpiryTimeline/>,
};
createRoot(document.getElementById('root')).render(pages[location.pathname]);
