import { expect, it, vi } from 'vitest';
import { cleanDraft, forbiddenDraftField } from '../security';
import { draftIdentity } from '../identity';
import { attachmentTransfer, recoverDraftAttachment } from '../attachments';
import { draftSubmissionStatus } from '../submission';
import type { DraftRequest } from '../types';
import { sanitizeAuditDetails, sanitizeAuditPayload } from '@/src/utils/auditSanitizer';

const identity = draftIdentity('11111111-1111-4111-8111-111111111111','update','q');
it('omits forbidden fields at every depth and normalizes case, separators and full width field names', ()=>{
  const fields=['密码','分享密码','验证码','令牌','最终授权勾选','密码确认','verification-code','smsCode','oneTimePassword','otp_code',
    'share_password','sharePin','secret','api.key','ＡＰＩ＿ＫＥＹ','accessToken','refresh_token','privateKey',
    'execution','is_approved','confirmExecution','currentPwd','new_pwd','confirmation','serviceAccountKey','databaseUrl',
    'otpPin','final_acknowledgement','resetPwd','clientAuthorization','refreshTokenId',
    'finalConsent','consent_checked','finalAuthChecked','isAuthorized','confirmAuthorization','__proto__','constructor'];
  for (const key of fields) expect(forbiddenDraftField(key),key).toBe(true);
  const dirty=Object.fromEntries(fields.map(key=>[key,'synthetic']));
  expect(cleanDraft({nested:[{...dirty,leaf:1}],note:'验证码：示例',title:'客户编号'}))
    .toEqual({nested:[{leaf:1}],note:'[REDACTED]',title:'客户编号'});
  expect(()=>cleanDraft({invalid:new Date()})).toThrow('DRAFT_INVALID_VALUE');
  expect(()=>cleanDraft({bad:Infinity})).toThrow('DRAFT_INVALID_VALUE');
});

it('prevents whole drafts, local/remote conflict copies and credentials from entering audit events',()=>{
  const details={version:2,status:'active',draftPayload:{text:'私有'},local_value:'私有',cloudValue:'私有',password:'私有'};
  expect(sanitizeAuditDetails('DRAFT_CONFLICT',details)).toEqual({version:2,status:'active'});
  expect(JSON.stringify(sanitizeAuditPayload(details))).not.toContain('私有');
});

it('only uploads the opaque server-prepared path and waits for verified completion',async()=>{
  const prepared={bucket:'workspace-drafts',id:'draft',file_id:'file',object_path:identity.owner_id+'/draft/file'};
  const request=vi.fn().mockResolvedValueOnce(prepared).mockResolvedValueOnce(prepared);
  const upload=vi.fn().mockResolvedValue(undefined);
  const file=new File(['abc'],'图.pdf',{type:'application/pdf'});
  const result=await attachmentTransfer(identity,file,request as DraftRequest,upload)();
  expect(upload).toHaveBeenCalledWith(prepared.object_path,file);
  expect(request.mock.calls.map(row=>row[0])).toEqual(['file-prepare','file-complete']);
  expect(result.file_id).toBe('file');
  request.mockResolvedValueOnce({...prepared,object_path:'other/path'});
  await expect(attachmentTransfer(identity,file,request as DraftRequest,upload)()).rejects.toThrow('DRAFT_INVALID_FILE');
  expect(upload).toHaveBeenCalledTimes(1);
});

it('only confirms a matching submission receipt issued by the business transaction',async()=>{
  const call=vi.fn().mockResolvedValueOnce({submitted:false,receipt:null})
    .mockResolvedValueOnce({submitted:true,receipt:{operation_id:'wrong'}})
    .mockResolvedValueOnce({submitted:true,receipt:{operation_id:'ok',version:2,submission_id:'confirmed',submitted_at:'2026-12-01T00:00:00Z'}});
  expect(await draftSubmissionStatus(identity,'ok',call as DraftRequest)).toBeNull();
  await expect(draftSubmissionStatus(identity,'ok',call as DraftRequest)).rejects.toThrow('DRAFT_INVALID_RECEIPT');
  expect(await draftSubmissionStatus(identity,'ok',call as DraftRequest)).toMatchObject({version:2,submission_id:'confirmed'});
});

it('omits restricted text supplied as a dynamic field name without echoing the key', () => {
  const dynamic = 'sk-' + 'x'.repeat(18);
  const input = { fields: [{ [dynamic]: 'discard', rent: 120 }] };
  expect(cleanDraft(input)).toEqual({ fields: [{ rent: 120 }] });
  expect(sanitizeAuditPayload(input)).toEqual({ fields: [{ rent: 120 }] });
});

it('跨设备只认原操作已核实的附件，响应丢失不再上传，也不凭同名认领', async () => {
  const path = identity.owner_id + '/draft/file';
  const prepared = { bucket: 'workspace-drafts', id: 'draft', file_id: 'file', object_path: path, replayed: true };
  const request = vi.fn().mockResolvedValue(prepared);
  const upload = vi.fn();
  const file = new File(['abc'], '原件.pdf', { type: 'application/pdf' });
  const metadata = { name: file.name, size: file.size, media_type: file.type };
  const operation = { prepare: crypto.randomUUID(), complete: crypto.randomUUID() };
  await expect(recoverDraftAttachment(identity, metadata, operation, undefined, request))
    .resolves.toMatchObject({ file_id: 'file', object_path: path });
  expect(request.mock.calls.map(row => row[1].operation_id)).toEqual([operation.prepare, operation.complete]);
  await attachmentTransfer(identity, file, request, upload, operation)();
  expect(upload).not.toHaveBeenCalled();
  request.mockResolvedValueOnce({ ...prepared, replayed: false });
  await expect(recoverDraftAttachment(identity, metadata, operation, undefined, request)).rejects.toThrow('DRAFT_UPLOAD_INCOMPLETE');
  request.mockResolvedValueOnce(prepared).mockRejectedValueOnce(new Error('DRAFT_UPLOAD_INCOMPLETE'));
  await attachmentTransfer(identity, file, request, upload, operation)();
  expect(upload).toHaveBeenCalledExactlyOnceWith(path, file);
});

it.each([{ submitted:'true' }, { submitted_at:undefined }, { submitted_at:'bad' }, { version:0 }, { submission_id:{} }, { submission_id:'  ' }])(
  '拒绝旧缓存里不完整的正式回执 %j',async patch=>{
    const response={submitted:'submitted' in patch?patch.submitted:true,
      receipt:{operation_id:'ok',version:1,submission_id:'confirmed',submitted_at:'2026-12-01T00:00:00Z', ...patch}};
    const call=vi.fn().mockResolvedValue(response);
    await expect(draftSubmissionStatus(identity,'ok',call as DraftRequest)).rejects.toThrow('DRAFT_INVALID_RECEIPT');
  });
