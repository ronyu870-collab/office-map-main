import { describe, expect, it } from 'vitest';
import { sanitizeAuditPayload, sanitizeAuditText,sanitizeAuditDetails } from '../auditSanitizer';

describe('auditSanitizer', () => {
  it('redacts sensitive keys recursively', () => {
    expect(sanitizeAuditPayload({
      name: 'ABC',
      password: '123456',
      nested: { access_token: 'token-value', safe: true },
      cookie: 'session=x',
    })).toEqual({
      name: 'ABC',
      password: '[REDACTED]',
      nested: { access_token: '[REDACTED]', safe: true },
      cookie: '[REDACTED]',
    });
  });

  it('redacts secrets embedded in error text', () => {
    const result = sanitizeAuditText('request failed authorization: BearerXYZ password=secret123');
    expect(result).not.toContain('BearerXYZ');
    expect(result).not.toContain('secret123');
  });
});

it('allows only AI task metadata and removes restricted conversation content from ordinary audit',()=>{
 const result=sanitizeAuditDetails('AI_QUERY',{model:'fixture',outcome:'success',duration_ms:42,prompt:'restricted original',answer:'restricted answer',documents:['restricted material'],nested:{access_token:'credential'}});
 expect(result).toEqual({model:'fixture',outcome:'success',duration_ms:42});
 expect(sanitizeAuditDetails('DATA_UPDATE',{question:'restricted',tool_name:'lookup'},'intelligence')).toEqual({tool_name:'lookup'});
});

it('removes standalone restricted text, embedded connection details and nested draft copies',()=>{
 const synthetic = 'sk-' + 'x'.repeat(16);
 const url = 'https://' + 'example:synthetic@preview.invalid';
 expect(sanitizeAuditText('请求 ' + synthetic)).toBe('[REDACTED]');
 expect(sanitizeAuditText(url)).toBe('[REDACTED]');
 expect(sanitizeAuditPayload({meta:{draftContent:'content',message:url}}))
    .toEqual({meta:{draftContent:'[REDACTED]',message:'[REDACTED]'}});
});

it('removes anonymous contact data, signed links, user approvals and nested authorization fields', () => {
 const safe = sanitizeAuditPayload({nested: {contact: 'private', phone: 'private', visitorName: 'private',
   clientApproved: true, emergencyConfirmed: true, authSessionId: 'private', 短信码: 'private',
   execution:true, confirmExecution:true, customerEmail:'private', email:'private', clientPhone:'private',
   邮箱地址:'private', 手机号码:'private', visitorEmail:'private', currentPwd:'private',
   signed: 'https://example.invalid/object?x-oss-signature=private',
   path: '/pitch/shared/' + 'private'.repeat(4), ok: 3 }});
 expect(JSON.stringify(safe)).not.toMatch(/private|true/);
 expect(safe).toMatchObject({nested:{ok:3}});
 expect(sanitizeAuditDetails('PITCH_TOUR_REQUEST_UPDATE',{name:'private',note:'private',count:2,outcome:'success'}))
   .toEqual({count:2,outcome:'success'});
});