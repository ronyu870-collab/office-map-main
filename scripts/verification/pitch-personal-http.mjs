import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';

export async function verifyPitchDraftDelivery({ owner, other, app, check }) {
  const organizationId='colliers-china';
  const id=randomUUID();
  const prompt='# 经营复盘\n## 经营成果\n本季度交付 72 个项目，收入增长 12%。\n## 下一步\n完成 18 个重点项目验收，安排两次复盘。';
  const call=(actor,path,method='GET',input,headers={})=>fetch(app+'/api/intelligence/pitch/v2/'+path,{
    method,headers:{Authorization:'Bearer '+actor.token,'Content-Type':'application/json','x-pitch-draft-owner':actor.id,...headers},
    body:JSON.stringify(input),
  });
  const ok=async response=>{
    const data=await response.json();
    assert.equal(response.status,200,data.error);
    return data;
  };
  let saved;
  await check('production interview, outline, creation and revisioned owner-only cloud recovery',async()=>{
    assert.deepEqual(await ok(await call(owner,'personal')),{organization:organizationId});
    const interview=await ok(await call(owner,'personal?operation=interview','POST',{prompt,scenario:'general-document',authoring:'guided',skip:true,commercialSources:false}));
    const plan=await ok(await call(owner,'plan','POST',interview.planInput));
    assert.deepEqual(plan.candidates,[]);
    const deck=await ok(await call(owner,'personal?operation=generate','POST',{plan}));
    assert.ok(deck.slides.length>=2);
    const save=async revision=>{
      const draft={id,plan,deck,title:deck.title,scenario:'general-document',step:'deck',prompt,updatedAt:Date.now(),slideCount:deck.slides.length};
      return ok(await call(owner,'drafts','PUT',{id,organizationId,draft,operationId:randomUUID(),revision}));
    };
    assert.equal((await save(0)).revision,1);
    deck.title='经营复盘 72';
    deck.slides[0].title=deck.title;
    assert.equal((await save(1)).revision,2);
    const path='drafts?id='+id+'&organizationId='+organizationId;
    const refreshed=await owner.client.auth.refreshSession();
    assert.equal(refreshed.error,null);
    owner.token=refreshed.data.session.access_token;
    const {item}=await ok(await call(owner,path));
    assert.equal(item.revision,2);
    assert.equal(item.payload.deck.title,deck.title);
    assert.equal((await ok(await call(other,path))).item,null);
    assert.equal((await call(other,path,'GET',undefined,{'x-pitch-draft-owner':owner.id})).status,403);
    saved=item.payload;
  });
  await check('internal PPTX/PDF render the recovered revision and reject a client edition on the internal route',async()=>{
    const input={plan:saved.plan,deck:saved.deck,format:'pptx'};
    assert.equal((await call(owner,'download','POST',{...input,audience:'client'})).status,400);
    const ppt=await call(owner,'download','POST',input);
    assert.equal(ppt.status,200);
    const zip=await JSZip.loadAsync(await ppt.arrayBuffer());
    assert.ok((await zip.file('ppt/slides/slide1.xml').async('string')).includes('72'));
    assert.equal(Object.keys(zip.files).filter(name=>/^ppt\/slides\/slide\d+\.xml$/.test(name)).length,saved.deck.slides.length);
    const pdfInput={...input,format:'pdf'};
    let pdf=await call(owner,'download','POST',pdfInput);
    if (pdf.status===202) {
      const {job}=await pdf.json();
      const jobHeaders={'x-pitch-pdf-job':job};
      assert.equal((await call(other,'export','GET',undefined,jobHeaders)).status,403);
      const deadline=Date.now()+60_000;
      for (;;) {
        const {state}=await ok(await call(owner,'export','GET',undefined,jobHeaders));
        if (state==='ready') break;
        assert.notEqual(state,'failed','Queued PDF failed');
        assert.ok(Date.now()<deadline,'Queued PDF timed out');
        await new Promise(resolve=>setTimeout(resolve,250));
      }
      pdf=await call(owner,'download','POST',pdfInput,jobHeaders);
    }
    assert.equal(pdf.status,200);
    assert.equal((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount(),saved.deck.slides.length);
  });
  await check('legacy DELETE archives the recovered draft only at the current revision',async()=>{
    const removal={id,organizationId,revision:1,operationId:randomUUID()};
    assert.equal((await call(owner,'drafts','DELETE',removal)).status,409);
    assert.deepEqual(await ok(await call(owner,'drafts','DELETE',{...removal,revision:2,operationId:randomUUID()})),{id,revision:3});
    const {item}=await ok(await call(owner,'drafts?id='+id+'&organizationId='+organizationId));
    assert.equal(item,null);
    const {items}=await ok(await call(owner,'drafts?archived=1'));
    assert.ok(items.some(row=>row.draft_id===id && row.revision===3));
    assert.deepEqual(await ok(await call(owner,'drafts','PATCH',{...removal,action:'restore',revision:3,operationId:randomUUID()})),{id,revision:4});
    const restored=await ok(await call(owner,'drafts?id='+id+'&organizationId='+organizationId));
    assert.equal(restored.item.payload.prompt,prompt);
  });
}
