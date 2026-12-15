// Synthetic data shared by the offline browser checks and Excel audit.
const uuid = index => '10000000-0000-4000-8000-' + String(index).padStart(12, '0');
export const advisors = ['陈雪','李晨','张帆'].map((name,i)=>({name,id:uuid(i+1),canReadHistory:i===0}));
const names = ['慧谷中心','星河大厦','远景广场','科创国际','云岭中心'];
const tenants = ['云杉网络科技','清风咨询','睿智医疗','京华文化','新湖资产','启辰信息'];
export const comparison = {
  buildings: names.map((name,i)=>({
    name,id:uuid(10+i),grade:i===0?'P':'A',district:'海淀区',submarket:'中关村',
    building_metrics:[{record_year:2026,record_quarter:3,total_area:[62000,73500,83000,95000,45000][i],
      net_effective_rent:240-i*12,asking_rent:300-i*9,management_fee:[32,30,null,29,31][i],
      face_rent:275-i*11,rent_free_period:2+i,vacancy_rate:[.125,.12,0,.13,.08][i],
      vacant_area:[7750,8820,0,12350,3600][i]}],
  })),
  brochures: names.map((name,i)=>({building_id:uuid(10+i),name_cn:name,developer:['京华置业','远景地产','中科实业','金辉置业','京华置业'][i],
    address:'中关村大街'+(12+i*4)+'号',completion_date:(2017+i)+'-08-01',standard_floor_area:1800+100*i,
    clear_height:3.1+i/10,metro_access:'距地铁站 '+(200+50*i)+' 米',elevator_passenger:10+i,parking_total:600+i*20})),
};
export const leasePage = {
  page:1, page_size:25, total:5, as_of:'2026-12-15',window_end:'2027-06-15',assignees:advisors,can_assign:true,
  items:names.map((building,i)=>{
    const date='2027-0'+(i+1)+'-18';
    const start='2024-0'+(i+1)+'-18';
    const source={id:uuid(20+i),company:tenants[i],building,period_start:start,period_end:start,period_source:'exact',precision:'date',lease_term_months:36};
    const person=i%3?advisors[i%3]:null;
    return {source,proxy_start:date,proxy_end:date,source_kind:'live',source_available:true,source_fingerprint:'a'.repeat(32),
      has_later_name_match:false,assigned_name:person?.name,details:{area_sqm:[1200,800,650,1800,2200][i],face_rent:[245,210,null,236,220][i],
        sub_market:'中关村',industry:['信息技术','专业服务','医疗健康','文化传媒','金融'][i],sub_industry:null},
      review:person?{assigned_to:person.id,assigned_by:uuid(1),revision:1,source_id:source.id,source_kind:'live',
        source_snapshot:source,source_fingerprint:'a'.repeat(32),status:'pending',notes:'下月跟进续租计划',evidence_reference:''}:null};
  }),
};
const floors = Array.from({length:10},(_,i)=>({id:uuid(50+i),tower_id:uuid(40),floor_code:String(12-i),level_order:12-i,
  floor_area_sqm:1800,zone:null,use_type:'office'}));
export const plan = {
  building:{id:uuid(10),name:names[0]},towers:[{id:uuid(40),code:'A',display_name:'A 座'}],floors,
  spaces:floors.flatMap((floor,i)=>[0,1].map(j=>{
    const vacant=(i*2+j)%5===1;
    return {id:uuid(100+2*i+j),floor_id:floor.id,unit_code:floor.floor_code+'0'+(j+1),area_sqm:j?820:980,
      occupancy_status:vacant?'vacant':'occupied',tenant_name:vacant?null:tenants[(i*2+j)%tenants.length],notes:'',
      lease_steps:[],revision:1,source_id:'plan',verification_status:'verified'};
  })),
  sources:[{id:'plan',title:'慧谷中心租赁清单',source_as_of:'2026-12-01',as_of_kind:'owner_confirmed',review_state:'verified'}],
  basis:'慧谷中心租赁清单',quarterly_reference:{quarter:'2026Q3',vacant_area:3510,vacancy_rate:.195},
};
const createdAt='2026-12-14T09:00:00Z';
export const shares = {
  canAssign:true,advisors,
  shares:['中关村总部选址建议','海淀研发中心备选方案','金融街办公选址'].map((title,i)=>({
    id:uuid(80+i),title,creatorName:advisors[i].name,edition:'client',createdAt,
    expiresAt:['2027-01-13T09:00:00Z','2026-12-11T09:00:00Z','2026-12-28T09:00:00Z'][i],
    status:['active','expired','revoked'][i],viewCount:[18,9,7][i],bookingCount:i?0:2,
  })),
  bookings:['王女士','林先生'].map((name,i)=>({id:uuid(90+i),shareId:uuid(80),shareTitle:'中关村总部选址建议',name,
    company:tenants[i],contact:'010-0000000'+i,buildings:names.slice(i,i+2),slot:i?'flexible':'weekday-afternoon',
    followUpStatus:i?'scheduled':'pending',assignedTo:advisors[i].id,assigneeName:advisors[i].name,
    followUpNote:i?'已约周五下午到访':null,createdAt,updatedAt:createdAt})),
};
