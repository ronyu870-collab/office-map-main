/* eslint-disable @next/next/no-img-element -- authenticated blob previews cannot use the public image optimizer. */
'use client';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import * as React from 'react';
import { z } from 'zod';
import { supabase } from '@/src/services/supabaseClient';
import { Button } from '@/src/components/ui';
import { assetInputSchema, type ContentAssetInput, type PitchScope } from '@/src/lib/pitch/contracts/content';
import { parsedPageSchema, uploadMetadataSchema, formats, MAX_FILE, CHUNK_SIZE } from '@/src/lib/pitch/library/protocol';
import { themeLabel } from '../workspace/client';
import { PitchContentPreview } from './PitchContentPreview';
import styles from './library.module.css';

type Grant = { organizationId:string; region:string|null; city:string|null; businessLine:string|null; canMaintain:boolean; canGenerate:boolean };
type Props = { userId:string; simulated:boolean; scopes:Grant[]; categories:{id:string;names:Record<string,string>;enabled:boolean;system_code:string}[]; themes:{id:string;current_version:number}[]; onProject:(id:string)=>Promise<void> };
const rowSchema=z.object({id:z.string()}).catchall(z.unknown());
type Row=z.infer<typeof rowSchema>;
const viewedAssetVersionSchema=z.object({version:z.number().int().positive(),state:z.string(),allow_internal_generation:z.boolean(),content:z.unknown()});
type ViewedAssetVersion={version:number;title:string;canGenerate:boolean};
const listSchema=z.object({items:z.array(rowSchema),next:z.string().nullable()});
const documentSchema=z.object({id:z.uuid(),filename:z.string(),sha256:z.string(),version:z.number(),revision:z.number(),category_id:z.uuid(),tags:z.array(z.string()),language:z.string(),data_as_of:z.string().nullable(),organization_id:z.string(),region:z.string(),city:z.string(),business_line:z.string(),visibility:z.enum(['private','organization']),is_test_data:z.boolean(),valid_from:z.string().nullable(),valid_until:z.string().nullable()}).passthrough();
type Document=z.infer<typeof documentSchema>;
const pageDetailSchema=z.object({page:z.object({id:z.uuid(),structure:parsedPageSchema,asset_id:z.uuid().nullable()}),document:documentSchema,media:z.array(rowSchema)});
type PageDetail=z.infer<typeof pageDetailSchema>;
type LibraryCall = (input: Record<string, unknown>, write?: boolean, blob?: boolean) => Promise<unknown>;
function canMaintainScope(grants: Grant[], scope: PitchScope) {
 return grants.some(grant => grant.canMaintain && grant.organizationId === scope.organizationId
  && (!grant.region || grant.region === scope.region) && (!grant.city || grant.city === scope.city)
  && (!grant.businessLine || grant.businessLine === scope.businessLine));
}
type Upload={id:string;file:File;progress:number;state:string;jobId?:string;documentId?:string;error?:string;metadata?:unknown;versionOf?:string};
const statuses:Record<string,string>={queued:'排队中',processing:'解析中',completed:'完成',partially_completed:'部分完成，待核对',failed:'失败',cancelled:'已取消',uploading:'上传中',draft:'草稿',published:'已发布',pending_review:'待确认',archived:'已归档',partial:'部分解析',manual:'需人工处理'};
const label=(r:Row)=>String(r.filename??r.title??(r.names as Record<string,string>|undefined)?.zh??(r.names as Record<string,string>|undefined)?.en??r.alt??r.id);
const scopeOf=(d:Document):PitchScope=>({organizationId:d.organization_id,region:d.region,city:d.city,businessLine:d.business_line});
function failure(e:unknown){return e instanceof Error?e.message:'操作未完成，请重试。';}
function fileDownload(blob:Blob,name:string){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
export function MaterialLibrary(props:Props){
 const [kind,setKind]=React.useState<'documents'|'pages'|'assets'|'media'>('documents'),[rows,setRows]=React.useState<Row[]>([]),[next,setNext]=React.useState<string|null>(null);
 const [filters,setFilters]=React.useState<Record<string,string>>({}),[selected,setSelected]=React.useState<string[]>([]),[message,setMessage]=React.useState(''),[busy,setBusy]=React.useState(false),[refresh,setRefresh]=React.useState(0);
 const [uploads,setUploads]=React.useState<Upload[]>([]),[pageDetail,setPageDetail]=React.useState<PageDetail|null>(null),[document,setDocument]=React.useState<Document|null>(null),[versions,setVersions]=React.useState<Row[]>([]);
 const [editor,setEditor]=React.useState<{id:string;version:number;viewed?:ViewedAssetVersion;pageId?:string;scope:PitchScope;json:string;history:Row[];draft?:ContentAssetInput}|null>(null),[ack,setAck]=React.useState(false),[theme,setTheme]=React.useState(''),[variantKind,setVariantKind]=React.useState<'regional'|'language'>('regional'),[variantLanguage,setVariantLanguage]=React.useState('en'),[variantScope,setVariantScope]=React.useState('');
 const normalizationAttempt=React.useRef<{key:string;projectId:string}|null>(null);
 const maintain=props.scopes.some(s=>s.canMaintain),generate=props.scopes.some(s=>s.canGenerate),active=React.useRef(true),sequence=React.useRef(0),aborters=React.useRef(new Map<string,()=>void>()),cancelled=React.useRef(new Set<string>());
 const firstGrant=props.scopes.find(s=>s.canMaintain),[meta,setMeta]=React.useState({organizationId:firstGrant?.organizationId??'',region:firstGrant?.region??'',city:firstGrant?.city??'',businessLine:firstGrant?.businessLine??'',language:'zh',dataAsOf:'',validFrom:'',validUntil:'',visibility:'organization',source:'',tags:'',categoryId:props.categories.find(c=>c.system_code==='general')?.id??'',isTestData:false,allowClientExport:false}),[versionOf,setVersionOf]=React.useState('');
 const mounted=React.useRef(new AbortController());
 React.useEffect(()=>{active.current=true;if(mounted.current.signal.aborted)mounted.current=new AbortController();const c=mounted.current,requests=aborters.current;return()=>{active.current=false;c.abort();requests.forEach(fn=>fn());};},[]);
 const token=React.useCallback(async()=>{if(props.simulated)throw new Error('请先退出模拟身份。');const {data}=await supabase.auth.getSession();if(data.session?.user.id!==props.userId)throw new Error('登录身份已变化，请重新打开素材库。');return data.session.access_token;},[props.simulated,props.userId]);
 const call = React.useCallback(async (input: Record<string, unknown>, write = false, blob = false) =>
  withRequestTimeout(write || blob ? 45_000 : 25_000, mounted.current.signal, async signal => {
    const auth = await token();
    signal.throwIfAborted();
    const query = new URLSearchParams(Object.entries(input).filter(([,v]) => v !== undefined && v !== '').map(([k,v]) => [k, String(v)]));
    const response = await fetch('/api/intelligence/pitch/library' + (write ? '' : '?' + query), {
      method: write ? 'POST' : 'GET', cache: 'no-store', signal,
      headers: { Authorization: 'Bearer ' + auth, ...(write ? { 'Content-Type': 'application/json' } : {}) },
      ...(write ? { body: JSON.stringify(input) } : {}),
    });
    if (!response.ok) {
      const body = await response.json();
      throw new Error(body.error ?? '请求未完成。');
    }
    return blob ? await response.blob() : await response.json();
  }), [token]);
 const run=async(fn:()=>Promise<void>)=>{if(busy)return;setBusy(true);setMessage('');try{await fn();}catch(e){if(active.current)setMessage(failure(e));}finally{if(active.current)setBusy(false);}};
 React.useEffect(()=>{const n=++sequence.current;const timer=setTimeout(()=>{void call({action:'search',kind,...filters}).then(value=>{if(sequence.current===n&&active.current){const result=listSchema.parse(value);setRows(result.items);setNext(result.next);setSelected([]);}}).catch(e=>{if(sequence.current===n&&active.current)setMessage(failure(e));});},250);return()=>clearTimeout(timer);},[kind,filters,refresh,call]);
 const updateUpload=(id:string,value:Partial<Upload>)=>{if(active.current)setUploads(list=>list.map(u=>u.id===id?{...u,...value}:u));};
 async function uploadOne(item:Upload,metadata:unknown){
  try{
   if(item.file.size>MAX_FILE||!item.file.size)throw new Error('单文件必须为 1 字节至 12 MiB。');
   const extension=item.file.name.split('.').pop()?.toLowerCase() as keyof typeof formats;if(!Object.hasOwn(formats,extension))throw new Error('不支持此格式；旧 PPT、宏文档及加密文件请先转换为安全副本。');
   const bytes=await item.file.arrayBuffer(),sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
   if(!active.current||cancelled.current.has(item.id))return;const prepared=await call({action:'prepare',requestId:item.id,filename:item.file.name,mime:formats[extension],size:item.file.size,sha256,metadata,...(item.versionOf?{versionOf:item.versionOf}:{})},true);
   const receipt=z.object({job:z.object({id:z.uuid(),state:z.string()}),documentId:z.uuid()}).parse(prepared);updateUpload(item.id,{jobId:receipt.job.id,documentId:receipt.documentId});if(cancelled.current.has(item.id)){await call({action:'cancel',jobId:receipt.job.id},true);return;}
   const current=await call({action:'status',jobId:receipt.job.id});
   if(current.document.upload_state==='ready'){updateUpload(item.id,{state:current.job.state,progress:100});if(current.job.state==='queued')await call({action:'step',jobId:receipt.job.id},true);setRefresh(v=>v+1);return;}
   if(current.job.state==='cancelled')throw new Error('此上传已取消；请重新选择文件创建新版本或联系维护者。');
   const done=new Set<number>((current.parts as {position:number}[]).map(p=>p.position));
   for(let position=0;position<Math.ceil(bytes.byteLength/CHUNK_SIZE);position++){
    if(!active.current||cancelled.current.has(item.id))return;if(done.has(position))continue;const auth=await withRequestTimeout(25_000,mounted.current.signal,token);
    if(!active.current||cancelled.current.has(item.id))return;
    await new Promise<void>((resolve,reject)=>{const xhr=new XMLHttpRequest();aborters.current.set(item.id,()=>xhr.abort());xhr.open('PUT',`/api/intelligence/pitch/library?jobId=${receipt.job.id}&position=${position}`);xhr.timeout=45_000;xhr.ontimeout=()=>reject(new Error('上传超时，可重试已选文件继续上传。'));xhr.setRequestHeader('Authorization','Bearer '+auth);xhr.setRequestHeader('Content-Type','application/octet-stream');xhr.upload.onprogress=e=>updateUpload(item.id,{state:'uploading',progress:Math.floor(100*(position*CHUNK_SIZE+e.loaded)/bytes.byteLength)});xhr.onerror=()=>reject(new Error('网络中断，可重试已选文件继续上传。'));xhr.onabort=()=>reject(new Error('上传已取消。'));xhr.onload=()=>xhr.status>=200&&xhr.status<300?resolve():reject(new Error('分块未保存，请重试。'));xhr.send(bytes.slice(position*CHUNK_SIZE,(position+1)*CHUNK_SIZE));});
   }
   await call({action:'finish',jobId:receipt.job.id},true);updateUpload(item.id,{state:'queued',progress:100});setRefresh(v=>v+1);
  }catch(e){updateUpload(item.id,{state:cancelled.current.has(item.id)?'cancelled':'failed',error:failure(e)});}finally{aborters.current.delete(item.id);}
 }
 const metadata=()=>uploadMetadataSchema.parse({scope:{organizationId:meta.organizationId,region:meta.region,city:meta.city,businessLine:meta.businessLine},language:meta.language,dataAsOf:meta.dataAsOf||null,validFrom:meta.validFrom||null,validUntil:meta.validUntil||null,visibility:meta.visibility,source:meta.source,tags:meta.tags.split(/[,，]/).map(t=>t.trim()).filter(Boolean),categoryId:meta.categoryId,isTestData:meta.isTestData,allowClientExport:meta.allowClientExport});
 async function addFiles(files:File[]){try{const m=metadata();if(files.length>20||uploads.filter(u=>['uploading','queued'].includes(u.state)).length+files.length>20)throw new Error('每批最多 20 个文件；请等待当前批次完成。');const items=files.map(file=>({id:crypto.randomUUID(),file,progress:0,state:'uploading',metadata:m,versionOf}));setUploads(v=>[...v,...items]);let cursor=0;await Promise.all([0,1].map(async()=>{while(cursor<items.length&&active.current){const item=items[cursor++];await uploadOne(item,m);}}));}catch(e){setMessage(e instanceof z.ZodError?'请填写授权范围、来源说明及正确的素材元信息。':failure(e));}}
 React.useEffect(()=>{const pending=uploads.filter(u=>u.jobId&&['queued','processing'].includes(u.state));if(!pending.length)return;const timer=setTimeout(()=>{void Promise.all(pending.map(async u=>{try{const value=await call({action:'status',jobId:u.jobId});updateUpload(u.id,{state:value.job.state,error:value.job.error_code??undefined});if(value.job.state==='queued')await call({action:'step',jobId:u.jobId},true);if(['completed','partially_completed'].includes(value.job.state))setRefresh(v=>v+1);}catch(e){updateUpload(u.id,{state:'failed',error:failure(e)});}}));},2500);return()=>clearTimeout(timer);},[uploads,call]);
 const openAsset=async(id:string,version?:number)=>{
  const value=await call({action:'asset',assetId:id,version}),row=rowSchema.parse(value.asset);
  const selectedVersion=viewedAssetVersionSchema.parse(value.version);
  if(version!==undefined&&selectedVersion.version!==version)throw new Error('素材版本已变化，请重新打开所选版本。');
  const a=assetInputSchema.parse({scope:{organizationId:row.organization_id,region:row.region,city:row.city,businessLine:row.business_line},categoryId:row.category_id,tags:row.tags,names:row.names,content:selectedVersion.content,state:row.state,visibility:row.visibility,allowInternalGeneration:row.allow_internal_generation,allowClientExport:row.allow_client_export,allowExternalAi:row.allow_external_ai,validFrom:row.valid_from,validUntil:row.valid_until});
  const viewed={version:selectedVersion.version,title:a.content.title,canGenerate:row.state==='published'&&row.allow_internal_generation===true&&selectedVersion.state==='published'&&selectedVersion.allow_internal_generation};
  const history=z.array(rowSchema.omit({id:true}).extend({version:z.number()})).parse(value.versions??[]).map(r=>({...r,id:String(r.version)}));
  setEditor({id,version:Number(row.current_version),viewed,scope:a.scope,json:JSON.stringify(a,null,2),draft:a,history});
 };
 const normalizeSelectedAsset=async()=>{
  if(!editor?.viewed?.canGenerate||!theme)return;
  const [themeId,themeVersion]=JSON.parse(theme);
  const selection={assetId:editor.id,assetVersion:editor.viewed.version,title:editor.viewed.title,themeId,themeVersion};
  const key=JSON.stringify(selection);
  const attempt=normalizationAttempt.current?.key===key?normalizationAttempt.current:{key,projectId:crypto.randomUUID()};
  normalizationAttempt.current=attempt;
  await call({action:'normalize',...selection,projectId:attempt.projectId},true);
  await props.onProject(attempt.projectId);
  normalizationAttempt.current=null;
 };
 const openRow=async(row:Row)=>{if(kind==='assets')await openAsset(row.id);else if(kind==='pages'){setPageDetail(pageDetailSchema.parse(await call({action:'page',pageId:row.id})));setEditor(null);}else if(kind==='documents'){const value=await call({action:'document',documentId:row.id});setDocument(documentSchema.parse(value.document));setVersions(z.array(rowSchema).parse(await call({action:'versions',documentId:row.id})));}};
 const toggle=(id:string)=>setSelected(v=>v.includes(id)?v.filter(s=>s!==id):[...v,id]);
 const setFilter=(name:string,value:string)=>setFilters(v=>({...v,[name]:value}));
 const selectDocument=(id:string)=>{setFilters({documentId:id});setKind('pages');};
 const seedPage=()=>{if(!pageDetail)return;const {page,document:d}=pageDetail,refId=crypto.randomUUID();const source={id:refId,kind:'document',documentId:d.id,pageId:page.id,label:`${d.filename} · ${page.structure.locator}`,locator:page.structure.locator,version:String(d.version),sha256:d.sha256,dataAsOf:d.data_as_of??''};setEditor({id:page.asset_id??crypto.randomUUID(),version:0,pageId:page.id,scope:scopeOf(d),history:[],json:JSON.stringify({scope:scopeOf(d),categoryId:d.category_id,tags:d.tags,names:{[d.language]:page.structure.title||d.filename},content:{protocol:'colliers-pitch/1',locale:d.language,title:(page.structure.title||d.filename).slice(0,160),blocks:[...page.structure.texts.flatMap(t=>(t.text.match(/[\s\S]{1,3900}/g)??[]).map(text=>({kind:'paragraph',text,sourceIds:[refId]}))),...page.structure.images.filter(i=>i.mediaId).map(i=>({kind:'image',mediaAssetId:i.mediaId,mediaVersion:1,alt:page.structure.title||d.filename,sourceIds:[refId]}))],sources:[source],dataAsOf:d.data_as_of??'',disclosure:'internal',isTestData:d.is_test_data},state:'draft',visibility:d.visibility,allowInternalGeneration:true,allowClientExport:false,allowExternalAi:false,validFrom:d.valid_from,validUntil:d.valid_until},null,2)});};
 const editorValue=(()=>{try{return assetInputSchema.parse(JSON.parse(editor?.json??''));}catch{return null;}})();
 const fieldValue=editor?.draft??editorValue;
 const canEdit = !!editor && canMaintainScope(props.scopes, editor.scope);
 const canReviewPage = !!pageDetail && canMaintainScope(props.scopes, scopeOf(pageDetail.document));
 const editAsset=(change:(asset:ContentAssetInput)=>void)=>{if(!fieldValue)return;const value=structuredClone(fieldValue);change(value);setEditor(v=>v?{...v,json:JSON.stringify(value,null,2),draft:value}:v);};
 const refreshList=()=>setRefresh(v=>v+1);
 return <section className={styles.library} aria-label="企业素材库">
  <h2>企业素材库</h2>
  {message&&<p role="status">{message}</p>}
  {maintain&&<details><summary>上传与维护</summary><div className={styles.form}>
   {(['organizationId','region','city','businessLine'] as const).map((key,i)=><label key={key}>{['组织','区域','城市','业务线'][i]}<input value={meta[key]} onChange={e=>setMeta(v=>({...v,[key]:e.target.value}))}/></label>)}
   <label>分类<select value={meta.categoryId} onChange={e=>setMeta(v=>({...v,categoryId:e.target.value}))}>{props.categories.filter(c=>c.enabled).map(c=><option value={c.id} key={c.id}>{c.names.zh??c.names.en}</option>)}</select></label>
   <label>语言<input value={meta.language} onChange={e=>setMeta(v=>({...v,language:e.target.value}))} placeholder="zh / en"/></label>
   <label>业务资料日期（未知可留空）<input type="date" value={meta.dataAsOf} onChange={e=>setMeta(v=>({...v,dataAsOf:e.target.value}))}/></label>
   <label>生效日期<input type="date" value={meta.validFrom} onChange={e=>setMeta(v=>({...v,validFrom:e.target.value}))}/></label><label>有效期至<input type="date" value={meta.validUntil} onChange={e=>setMeta(v=>({...v,validUntil:e.target.value}))}/></label>
   <label>来源说明<input value={meta.source} maxLength={1000} onChange={e=>setMeta(v=>({...v,source:e.target.value}))}/></label><label>标签（逗号分隔）<input value={meta.tags} onChange={e=>setMeta(v=>({...v,tags:e.target.value}))}/></label>
   <label>使用权限<select value={meta.visibility} onChange={e=>setMeta(v=>({...v,visibility:e.target.value}))}><option value="organization">本授权范围内共享</option><option value="private">仅本人</option></select></label>
   <label>作为原件的新版本<select value={versionOf} onChange={e=>setVersionOf(e.target.value)}><option value="">独立文件</option>{kind==='documents'&&rows.map(r=><option key={r.id} value={r.id}>{label(r)}</option>)}</select></label>
   <label><input type="checkbox" checked={meta.isTestData} onChange={e=>setMeta(v=>({...v,isTestData:e.target.checked,allowClientExport:e.target.checked?false:v.allowClientExport}))}/>隔离测试素材</label><label><input type="checkbox" disabled={meta.isTestData} checked={meta.allowClientExport} onChange={e=>setMeta(v=>({...v,allowClientExport:e.target.checked}))}/>原件来源允许对客使用（资产仍需单独确认）</label>
  </div><div className={styles.drop} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void addFiles(Array.from(e.dataTransfer.files));}}><label>选择或拖入文件 · 每批 20 个，单文件 12 MiB<input aria-label="选择上传文件" type="file" multiple accept=".pptx,.pdf,.docx,.xlsx,.png,.jpg,.jpeg,.webp,.txt" onChange={e=>{void addFiles(Array.from(e.target.files??[]));e.target.value='';}}/></label></div>
  {uploads.length>0&&<ul className={styles.list}>{uploads.map(u=><li key={u.id}><div>{u.file.name}<p>{statuses[u.state]??u.state} · 上传 {u.progress}% {u.error}</p></div><div className={styles.actions}>{u.documentId&&<Button variant="secondary" onClick={()=>selectDocument(u.documentId!)}>查看页面</Button>}{['uploading','queued','processing','failed'].includes(u.state)&&<Button variant="secondary" onClick={()=>void run(async()=>{cancelled.current.add(u.id);aborters.current.get(u.id)?.();if(u.jobId)await call({action:'cancel',jobId:u.jobId},true);updateUpload(u.id,{state:'cancelled'});})}>取消</Button>}{u.state==='failed'&&<Button variant="secondary" onClick={()=>void run(async()=>{const m=u.metadata??metadata();cancelled.current.delete(u.id);if(u.jobId){const status=await call({action:'status',jobId:u.jobId});if(status.document.upload_state==='ready'){await call({action:'retry',jobId:u.jobId},true);updateUpload(u.id,{state:'queued',error:undefined});return;}}await uploadOne(u,m);})}>重试</Button>}</div></li>)}</ul>}
  </details>}
  <nav className={styles.actions} aria-label="素材类型">{([['documents','原始文件'],['pages','来源页面'],['assets','内容资产'],['media','媒体']] as const).map(([id,title])=><Button variant="secondary" key={id} aria-pressed={kind===id} onClick={()=>{setKind(id);setSelected([]);setFilters({});}}>{title}</Button>)}</nav>
  <div className={styles.filters}><label>搜索<input type="search" value={filters.q??''} onChange={e=>setFilter('q',e.target.value)} placeholder="标题、正文、关键词"/></label><label>分类<select value={filters.categoryId??''} onChange={e=>setFilter('categoryId',e.target.value)}><option value="">全部</option>{props.categories.map(c=><option key={c.id} value={c.id}>{c.names.zh??c.names.en}</option>)}</select></label>
  <details><summary>更多筛选</summary><div className={styles.form}>{[['region','区域'],['city','城市'],['line','业务线'],['tag','标签'],['language','语言']] .map(([key,name])=><label key={key}>{name}<input value={filters[key]??''} onChange={e=>setFilter(key,e.target.value)}/></label>)}<label>文件格式<select value={filters.mime??''} onChange={e=>setFilter('mime',e.target.value)}><option value="">全部</option>{Object.entries(formats).filter(([k])=>k!=='jpeg').map(([ext,mime])=><option key={ext} value={mime}>{ext.toUpperCase()}</option>)}</select></label><label>状态<select value={filters.state??''} onChange={e=>setFilter('state',e.target.value)}><option value="">全部</option>{['draft','published','archived'].map(s=><option key={s} value={s}>{statuses[s]}</option>)}</select></label><label>业务日期自<input type="date" value={filters.from??''} onChange={e=>setFilter('from',e.target.value)}/></label><label>业务日期至<input type="date" value={filters.until??''} onChange={e=>setFilter('until',e.target.value)}/></label><label>有效期<select value={filters.validity??'all'} onChange={e=>setFilter('validity',e.target.value)}><option value="all">全部授权记录</option><option value="valid">有效</option><option value="expired">已过期</option></select></label></div></details></div>
  {filters.documentId&&<p>已限定来源文件 <Button variant="secondary" onClick={()=>setFilters({})}>清除筛选</Button></p>}
  <div className={styles.actions}><Button variant="secondary" disabled={busy} onClick={refreshList}>刷新</Button>{maintain&&selected.length>0&&kind==='documents'&&<><Button disabled={busy} onClick={()=>void run(async()=>{for(const id of selected){const r=rows.find(r=>r.id===id)!;await call({action:'document_save',documentId:id,expectedRevision:r.revision,categoryId:meta.categoryId,tags:meta.tags.split(/[,，]/).map(s=>s.trim()).filter(Boolean)},true);}refreshList();setMessage('已更新所选文件分类与标签。');})}>批量分类</Button><Button variant="secondary" disabled={busy} onClick={()=>void run(async()=>{for(const id of selected){const value=await call({action:'document',documentId:id}),d=documentSchema.parse(value.document);await call({action:'document_save',documentId:id,expectedRevision:d.revision,categoryId:d.category_id,tags:d.tags,state:'archived'},true);}refreshList();})}>批量归档</Button></>}
  {maintain&&selected.length>0&&kind==='assets'&&<><label><input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/>已核对部分解析、历史日期及完整业务内容</label><Button disabled={busy} onClick={()=>void run(async()=>{await call({action:'confirm',items:selected.map(id=>({assetId:id,expectedVersion:rows.find(r=>r.id===id)?.current_version})),acknowledgePartial:ack},true);refreshList();setMessage('所选素材已确认发布。');})}>批量确认发布</Button>{selected.length>1&&<Button variant="secondary" disabled={busy} onClick={()=>void run(async()=>{await call({action:'merge',targetId:selected[0],sourceIds:selected.slice(1)},true);refreshList();setMessage('已合并到首个选择的资产，来源和合并记录保留。');})}>合并到首个选中资产</Button>}</>}
  </div>
  <ul className={styles.list}>{rows.map(r=><li key={r.id}>{maintain&&['documents','assets'].includes(kind)&&<input aria-label={'选择 '+label(r)} type="checkbox" checked={selected.includes(r.id)} onChange={()=>toggle(r.id)}/>}{(kind==='pages'||kind==='media')&&<SecureThumbnail call={call} input={kind==='pages'?{pageId:r.id}:{mediaId:r.id,version:r.version??1}}/>}<div className={styles.rowText}><strong>{label(r)}</strong><p>{statuses[String(r.parse_state??r.state)]??String(r.mime??'媒体')} {r.ordinal?` · 第 ${r.ordinal} 页`:''} {r.data_as_of?` · ${r.data_as_of}`:''} {r.version?` · v${r.version}`:''} {r.current_version?` · v${r.current_version}`:''} {r.progress!==undefined?` · 解析 ${r.progress}%`:''}</p>{r.snippet?<p>{String(r.snippet)}</p>:null}{r.pixel_width?<p>{String(r.pixel_width)} × {String(r.pixel_height)} 像素 · {String(r.mime)}</p>:null}</div><div className={styles.actions}>{kind!=='media'&&<Button variant="secondary" disabled={busy} onClick={()=>void run(()=>openRow(r))}>查看</Button>}{kind==='documents'&&<><Button variant="secondary" onClick={()=>selectDocument(r.id)}>页面</Button>{maintain&&r.job_id&&r.upload_state==='ready'&&['queued','processing','failed','cancelled'].includes(String(r.parse_state))?<Button variant="secondary" disabled={busy} onClick={()=>void run(async()=>{await call({action:['failed','cancelled'].includes(String(r.parse_state))?'retry':'step',jobId:r.job_id},true);setMessage('已执行一批解析；刷新可查看持久化进度，未完成时可继续。');refreshList();})}>继续／重试解析</Button>:null}{maintain&&r.job_id&&['queued','processing','failed'].includes(String(r.parse_state))&&<Button variant="secondary" disabled={busy} onClick={()=>void run(async()=>{await call({action:'cancel',jobId:r.job_id},true);refreshList();})}>取消任务</Button>}</>}</div></li>)}</ul>
  {rows.length===0&&<p>没有匹配且当前有权访问的素材。</p>}{next&&<Button variant="secondary" disabled={busy} onClick={()=>void run(async()=>{const value=listSchema.parse(await call({action:'search',kind,...filters,before:next}));setRows(v=>[...v,...value.items]);setNext(value.next);})}>加载更多</Button>}
  {document&&<article className={styles.detail}><h2>{document.filename}</h2><p>业务日期：{document.data_as_of??'待确认'}</p>{maintain&&<Button variant="secondary" disabled={busy} onClick={()=>void run(async()=>fileDownload(await call({action:'original',documentId:document.id},false,true),document.filename))}>下载原件</Button>}<h3>文件版本</h3><ul>{versions.map(v=><li key={v.id}><Button variant="secondary" onClick={()=>void run(async()=>{const value=await call({action:'document',documentId:v.id});setDocument(documentSchema.parse(value.document));})}>版本 {String(v.version)} · {String(v.filename)}</Button></li>)}</ul></article>}
  {pageDetail && <article className={styles.detail}>
   <h2>{pageDetail.page.structure.title || pageDetail.document.filename}</h2>
   <p>{pageDetail.document.filename} · {pageDetail.page.structure.locator} · {statuses[pageDetail.page.structure.status]}</p>
   <figure>
    <figcaption>内容预览</figcaption>
    <SecureThumbnail call={call} input={{pageId:pageDetail.page.id}} large/>
   </figure>
   {canReviewPage && <SourcePageReview key={pageDetail.page.id} detail={pageDetail} call={call}/>}
   <div className={styles.actions}>
    {canReviewPage && <Button variant="secondary" disabled={busy} onClick={() => void run(async () => fileDownload(
     await call({action:'original',documentId:pageDetail.document.id},false,true),pageDetail.document.filename
    ))}>下载来源原件</Button>}
    {pageDetail.page.asset_id
     ? <Button disabled={busy} onClick={() => void run(() => openAsset(pageDetail.page.asset_id!))}>查看提取资产</Button>
     : canReviewPage && !pageDetail.page.structure.hidden && <Button onClick={seedPage}>人工整理为草稿</Button>}
   </div>
  </article>}
  {editor&&<article className={styles.detail}><h2>{editor.viewed ? `${editor.viewed.title} · 第 ${editor.viewed.version} 版` : '素材草稿'}</h2>
  {!canEdit && fieldValue && <PitchContentPreview content={fieldValue.content} showTitle={false}
   renderImage={(mediaId, version, alt) => <SecureThumbnail call={call} input={{mediaId, version}} alt={alt} large/>}/>}
  {canEdit&&fieldValue&&<><div className={styles.form}>
   <label>资产标题<input readOnly={!canEdit} value={fieldValue.content.title} maxLength={160} onChange={e=>editAsset(a=>{a.content.title=e.target.value;a.names[a.content.locale]=e.target.value;})}/></label>
   <label>资产分类<select disabled={!canEdit} value={fieldValue.categoryId} onChange={e=>editAsset(a=>{a.categoryId=e.target.value;})}>{props.categories.map(c=><option key={c.id} value={c.id}>{c.names.zh??c.names.en}</option>)}</select></label>
   <label>资产标签<input readOnly={!canEdit} value={fieldValue.tags.join(', ')} onChange={e=>editAsset(a=>{a.tags=e.target.value.split(/[,，]/).map(t=>t.trim()).filter(Boolean);})}/></label>
   <label>业务日期<input readOnly={!canEdit} type="date" value={fieldValue.content.dataAsOf ?? ''} onChange={e=>editAsset(a=>{a.content.dataAsOf=e.target.value;})}/></label>
   <label>资产生效日期<input readOnly={!canEdit} type="date" value={fieldValue.validFrom??''} onChange={e=>editAsset(a=>{a.validFrom=e.target.value||null;})}/></label><label>资产有效期至<input readOnly={!canEdit} type="date" value={fieldValue.validUntil??''} onChange={e=>editAsset(a=>{a.validUntil=e.target.value||null;})}/></label>
   <label>可见范围<select disabled={!canEdit} value={fieldValue.visibility} onChange={e=>editAsset(a=>{a.visibility=e.target.value as typeof a.visibility;})}><option value="private">仅本人</option><option value="organization">授权组织范围</option></select></label>
   <label>资产状态<select disabled={!canEdit} value={fieldValue.state} onChange={e=>editAsset(a=>{a.state=e.target.value as typeof a.state;})}>{['draft','pending_review','published','archived'].map(state=><option key={state} value={state}>{statuses[state]}</option>)}</select></label>
   <label>披露范围<select disabled={!canEdit} value={fieldValue.content.disclosure} onChange={e=>editAsset(a=>{a.content.disclosure=e.target.value as typeof a.content.disclosure;if(a.content.disclosure!=='client_approved')a.allowClientExport=false;})}><option value="internal">内部</option><option value="restricted">受限</option><option value="client_approved">已确认可对客</option></select></label>
   <label><input type="checkbox" disabled={!canEdit||fieldValue.content.isTestData||fieldValue.content.disclosure!=='client_approved'} checked={fieldValue.allowClientExport} onChange={e=>editAsset(a=>{a.allowClientExport=e.target.checked;})}/>允许对客导出</label>
  </div>{fieldValue.content.blocks.map((block,index)=>block.kind==='paragraph'?<label key={index}>正文段落 {index+1}<textarea readOnly={!canEdit} rows={4} maxLength={4000} value={block.text} onChange={e=>editAsset(a=>{const b=a.content.blocks[index];if(b.kind==='paragraph')b.text=e.target.value;})}/></label>:block.kind==='table'?<div key={index}><h3>数据表 {index+1}</h3><div className={styles.table}><table><thead><tr>{block.columns.map((c,n)=><th key={n}>{c}</th>)}</tr></thead><tbody>{block.rows.map((row,n)=><tr key={n}>{row.map((v,c)=><td key={c}>{v===null?'—':v}</td>)}</tr>)}</tbody></table></div></div>:null)}</>}
  {canEdit&&<details open={!editorValue&&!fieldValue}><summary>高级内容维护</summary><label>资产完整结构<textarea aria-label="资产完整结构" rows={18} readOnly={!canEdit} value={editor.json} onChange={e=>setEditor(v=>v?{...v,json:e.target.value,draft:undefined}:v)}/></label>{!editorValue&&<p role="status">请核对必填内容、业务日期和篇幅后保存。</p>}</details>}
  {canEdit&&<div className={styles.form}><label>关联图片<select aria-label="关联图片" value="" disabled={!canEdit||!editorValue} onChange={e=>{if(!editorValue||!e.target.value)return;const [id,version]=JSON.parse(e.target.value);editorValue.content.blocks.push({kind:'image',mediaAssetId:id,mediaVersion:version,alt:'待填写图片说明',sourceIds:[editorValue.content.sources[0].id]});setEditor(v=>v?{...v,json:JSON.stringify(editorValue,null,2)}:v);}}><option value="">从当前来源的媒体选择</option>{canReviewPage&&pageDetail?.media.map(m=><option key={m.id} value={JSON.stringify([m.id,m.version])}>{String(m.alt??m.id)}</option>)}</select></label></div>}
  <div className={styles.actions}>{canEdit&&<><label><input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/>已核对部分解析内容</label><Button disabled={busy||!editorValue} onClick={()=>void run(async()=>{await call({action:'save_asset',assetId:editor.id,expectedVersion:editor.version,pageId:editor.pageId,asset:editorValue,acknowledgePartial:ack},true);await openAsset(editor.id);refreshList();setMessage('已保存新版本。');})}>保存素材</Button><Button variant="secondary" disabled={busy||!editorValue||!editor.version} onClick={()=>void run(async()=>{if(!editorValue)return;await call({action:'save_asset',assetId:editor.id,expectedVersion:editor.version,asset:{...editorValue,state:'draft',allowClientExport:false},acknowledgePartial:ack},true);await openAsset(editor.id);refreshList();})}>撤回为草稿</Button></>}
  {generate&&<><label>生成主题<select value={theme} onChange={e=>setTheme(e.target.value)}><option value="">请选择</option>{props.themes.map(t=><option key={t.id} value={JSON.stringify([t.id,t.current_version])}>{themeLabel(t.id)} · 第 {t.current_version} 版</option>)}</select></label><Button disabled={busy||!theme||!editor.viewed?.canGenerate} onClick={()=>void run(normalizeSelectedAsset)}>生成标准页面并预览导出</Button></>}
  </div><details><summary>资产历史版本</summary><div className={styles.actions}>{editor.history.map(v=><Button variant="secondary" key={v.id} onClick={()=>void run(()=>openAsset(editor.id,Number(v.version)))}>第 {String(v.version)} 版 · {statuses[String(v.state)] ?? "状态未知"}</Button>)}</div></details>
  {canEdit&&editor.version>0&&<details><summary>建立区域／语言版本</summary><div className={styles.form}><label>版本类型<select value={variantKind} onChange={e=>setVariantKind(e.target.value as typeof variantKind)}><option value="regional">区域版本</option><option value="language">语言版本</option></select></label><label>目标语言<input value={variantLanguage} onChange={e=>setVariantLanguage(e.target.value)}/></label><label>目标范围 JSON<textarea rows={4} value={variantScope||JSON.stringify(editorValue?.scope??{},null,2)} onChange={e=>setVariantScope(e.target.value)}/></label><Button disabled={busy||!editorValue} onClick={()=>void run(async()=>{const id=crypto.randomUUID();await call({action:'variant',assetId:editor.id,variantId:id,kind:variantKind,scope:JSON.parse(variantScope||JSON.stringify(editorValue?.scope)),language:variantLanguage},true);await openAsset(id);refreshList();})}>建立关联草稿</Button></div></details>}
  </article>}
 </section>;
}
function SourcePageReview({ detail, call }: { detail: PageDetail; call: LibraryCall }) {
 const [open, setOpen] = React.useState(false);
 const { structure } = detail.page;
 return <details onToggle={event => setOpen(event.currentTarget.open)}>
  <summary>核对提取内容</summary>
  {open && <>
   {structure.warnings.length > 0 && <ul>{structure.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
   <h3>提取结构</h3>
   <pre>{JSON.stringify(structure, null, 2)}</pre>
   {detail.media.length > 0 && <>
    <h3>关联媒体</h3>
    <ul className={styles.list}>{detail.media.map(media => <li key={JSON.stringify([media.id, media.version])}>
     <SecureThumbnail call={call} input={{mediaId:media.id,version:media.version ?? 1}}/>
     <span>{typeof media.alt === 'string' && media.alt || '图片'}</span>
    </li>)}</ul>
   </>}
  </>}
 </details>;
}

function SecureThumbnail({call,input,alt='内容预览',large=false}: {
 call: LibraryCall; input: Record<string, unknown>; alt?: string; large?: boolean;
}) {
 const key = JSON.stringify(input);
 const [preview, setPreview] = React.useState<{key:string;call:LibraryCall;url:string}>();
 React.useEffect(() => {
  let disposed = false;
  let url = '';
  void call({action:'thumbnail',...JSON.parse(key)},false,true).then(blob => {
   if (disposed) return;
   url = URL.createObjectURL(blob as Blob);
   setPreview({key,call,url});
  }).catch(() => { if (!disposed) setPreview({key,call,url:''}); });
  return () => {
   disposed = true;
   if (url) URL.revokeObjectURL(url);
  };
 }, [key, call]);
 const current = preview?.key === key && preview.call === call ? preview : undefined;
 return current?.url ? <img className={large?styles.preview:styles.thumb} src={current.url} alt={alt}/>
  : <span className={styles.thumb}>{current?'预览不可用':'加载预览…'}</span>;
}
