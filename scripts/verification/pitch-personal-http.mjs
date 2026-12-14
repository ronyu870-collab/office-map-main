import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';

export async function verifyPersonalPitch({ person, db, admin, app, check }) {
  const a=await person('editor'), b=await person('editor');
  const org='personal-local';
  const id=randomUUID();
  const prompt='# 经营复盘\n## 经营成果\n本季度交付 72 个项目，收入增长 12%。\n## 下一步\n完成 18 个重点项目验收，安排两次复盘。';
  const call=(actor,path,method='GET',input,headers={})=>fetch(app+'/api/intelligence/pitch/v2/'+path,{
    method,headers:{Authorization:'Bearer '+actor.token,'Content-Type':'application/json','x-pitch-draft-owner':actor.id,'x-pitch-personal':'1',...headers},
    body:JSON.stringify(input),
  });
  const post=(actor,op,input)=>call(actor,'personal?operation='+op,'POST',input);
  const ok=async response=>{
    const data=await response.json();
    assert.equal(response.status,200,data.error);
    return data;
  };
  await check('personal mode requires its own editor grant and blocks enterprise, team and client actions',async()=>{
    assert.equal((await call(a,'personal')).status,403);
    for (const user of [a,b]) await db.query("insert into private.pitch_personal_grants(user_id,organization_id,granted_by,approval,valid_until) values($1,$2,$3,'local login',now()+interval '7 days')",[user.id,org,admin.id]);
    assert.deepEqual(await ok(await call(a,'personal')),{organization:org});
    assert.equal((await call(a,'personal','GET',undefined,{'x-colliers-impersonate-user':b.id})).status,403);
    for(const path of ['access','buildings?q=office','team-slides']) assert.equal((await call(a,path)).status,403,path);
    assert.equal((await call(a,'export','POST',{audience:'client'})).status,403);
    assert.equal((await post(a,'plan',{prompt,commercialSources:true})).status,403);
    assert.equal((await post(a,'generate',{plan:{projectId:randomUUID()}})).status,403);
    assert.equal((await post(a,'share',{})).status,403);
    assert.ok((await a.client.rpc('pitch_personal_scope',{p_actor:b.id,p_session:randomUUID()})).error);
  });
  let deck;
  await check('personal interview, outline, creation and revisioned cross-session cloud recovery',async()=>{
    const interview=await ok(await post(a,'interview',{prompt,scenario:'general-document',authoring:'guided',skip:true,commercialSources:false}));
    const plan=await ok(await post(a,'plan',interview.planInput));
    assert.deepEqual(plan.candidates,[]);
    deck=await ok(await post(a,'generate',{plan}));
    assert.ok(deck.slides.length>=2);
    const save=async(revision)=>{
      const draft={id,plan,deck,title:deck.title,scenario:'general-document',step:'deck',prompt,updatedAt:Date.now(),slideCount:deck.slides.length};
      return ok(await call(a,'drafts','PUT',{id,organizationId:org,draft,operationId:randomUUID(),revision}));
    };
    assert.equal((await save(0)).revision,1);
    deck.title='个人经营复盘 72';
    deck.slides[0].title=deck.title;
    assert.equal((await save(1)).revision,2);
    const path='drafts?id='+id+'&organizationId='+org;
    const refreshed=await a.client.auth.refreshSession();
    assert.equal(refreshed.error,null);
    a.token=refreshed.data.session.access_token;
    const result=await ok(await call(a,path));
    assert.equal(result.item.revision,2);
    assert.equal(result.item.payload.deck.title,deck.title);
    assert.equal((await ok(await call(b,path))).item,null);
    assert.equal((await call(b,path,'GET',undefined,{'x-pitch-draft-owner':a.id})).status,403);
    assert.equal((await call(a,'drafts','DELETE',{id,organizationId:org,revision:2,operationId:randomUUID()})).status,403);
  });
  await check('personal PPTX/PDF use the exact saved version and cannot deliver another account or a client copy',async()=>{
    const input={id,revision:2,format:'pptx'};
    assert.equal((await post(b,'export',input)).status,409);
    assert.equal((await post(a,'export',{...input,revision:1})).status,409);
    assert.equal((await post(a,'export',{...input,audience:'client'})).status,400);
    const ppt=await post(a,'export',input);
    assert.equal(ppt.status,200);
    const zip=await JSZip.loadAsync(await ppt.arrayBuffer());
    assert.ok((await zip.file('ppt/slides/slide1.xml').async('string')).includes('72'));
    assert.equal(Object.keys(zip.files).filter(name=>/^ppt\/slides\/slide\d+\.xml$/.test(name)).length,deck.slides.length);
    const pdf=await post(a,'export',{...input,format:'pdf'});
    assert.equal(pdf.status,200);
    assert.equal((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount(),deck.slides.length);
    await db.query('update private.pitch_personal_grants set revoked_at=now() where user_id=$1',[a.id]);
    assert.equal((await post(a,'export',input)).status,403);
    assert.equal((await call(a,'drafts')).status,403);
    assert.deepEqual((await a.client.from('pitch_v2_drafts').select('draft_id')).data,[]);
  });
}
