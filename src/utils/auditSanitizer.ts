import { containsSensitiveText, forbiddenDraftField } from '@/src/lib/drafts/security';

const DRAFT_CONTENT = /^(?:drafts?|draft(?:data|content|payload|body|text|values?|snapshot|patch)|workspaceDraft|raw(?:payload|body)|formData|localValue|cloudValue|conflictCopy|snapshotPayload)$/i;
export function isDraftAudit(action: string, table?: unknown) {
  return /^(?:DRAFT_|QUARTERLY_BACKFILL_DRAFT$)/i.test(action)
    || (typeof table === 'string' && /(?:^|_)draft(?:s|_|$)/i.test(table));
}

const RESTRICTED_FIELD = /^(?:contacts?|contact(?:phone|name|info|email)|phone(?:number)?|mobile(?:number)?|we(?:chat|ixin)(?:id)?|tour(?:data|form|contact|request|client)|visitor(?:name|phone|company|email)|(?:personal|user|contact|client|visitor|recipient|customer|tour)?email(?:address)?|(?:customer|client|visitor|user|contact|tour)(?:mobile|phone)(?:number)?|手机号(?:码)?|电子邮箱|邮箱地址|authsessionid|clientdeviceid|share(?:url|link|id)|(?:signed|presigned|upload|download)(?:url|link)|privateurl|联系电话|联系方式|手机号|微信号)$/i;
export function isSensitiveAuditKey(key: string): boolean {
  const normalized = key.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
  return forbiddenDraftField(key) || DRAFT_CONTENT.test(normalized) || RESTRICTED_FIELD.test(normalized);
}

export function isTourAudit(action: string, table?: unknown) {
  return /(?:^|_)(?:TOUR_REQUEST|TOUR_BOOKING|PITCH_TOUR)(?:_|$)/i.test(action)
    || (typeof table === 'string' && /(?:^|_)tour_(?:requests?|bookings?)(?:_|$)/i.test(table));
}

export function auditSummaryLabel(action: string, table?: unknown, module?: unknown) {
  if (isDraftAudit(action, table)) return '工作草稿';
  if (isTourAudit(action, table)) return '预约看房';
  if (action.toUpperCase().startsWith('AI_') || module === 'intelligence') return 'AI 任务摘要';
}

export function sanitizeAuditPayload(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (Array.isArray(value)) return value.slice(0, 100).map(item => sanitizeAuditPayload(item, depth + 1));
  if (typeof value === 'string') return sanitizeAuditText(value);
  if (!value || typeof value !== 'object') return value;

  const clean: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    // A dynamic property name can itself contain restricted text. Never echo it as a redacted field.
    if (['__proto__','prototype','constructor'].includes(key) || containsSensitiveText(key)) continue;
    if (isSensitiveAuditKey(key)) {
      clean[key] = '[REDACTED]';
      continue;
    }
    clean[key] = sanitizeAuditPayload(child, depth + 1);
  }
  return clean;
}

export function sanitizeAuditText(value: string | null | undefined): string | null {
  if (!value) return null;
  const redacted = value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,'[REDACTED_TOKEN]')
    .replace(/(authorization|cookie|(?:access[_-]?|refresh[_-]?)?token|api[_-]?key|pass(?:word|code)|secret|verification[_-]?code|验证码|密码|密钥|令牌)\s*["']?\s*[:=：]\s*["']?[^\s,;]+/gi, '$1=[REDACTED]')
    .slice(0, 1000);
  return containsSensitiveText(redacted) ? '[REDACTED]' : redacted;
}

/** Ordinary audit never becomes a second store for restricted AI conversation content. */
export function sanitizeAuditDetails(action:string,value:unknown,module?:unknown):Record<string,unknown> {
 const clean=sanitizeAuditPayload(value);
 if(!clean||typeof clean!=='object'||Array.isArray(clean))return {};
 if (isTourAudit(action)) {
   return Object.fromEntries(Object.entries(clean).filter(([key, v]) =>
     (['count','building_count','http_status'].includes(key) && typeof v === 'number') ||
     (['status','outcome','operation'].includes(key) && typeof v === 'string' && /^[a-z0-9_-]{1,48}$/i.test(v))));
 }
 if (isDraftAudit(action)) {
   // A field name alone does not authorize free-form text in a draft event.
   return Object.fromEntries(Object.entries(clean).filter(([key, v]) =>
     (['version','expected_version','count','size','field_count','http_status','duration_ms'].includes(key) && typeof v === 'number')
     || (['operation_id','draft_id','conflict_id','file_id'].includes(key) && typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v))
     || (['status','outcome','error_code','operation','module'].includes(key) && typeof v === 'string' && /^[a-z0-9_-]{1,48}$/i.test(v))));
 }
 if(!action.toUpperCase().startsWith('AI_')&&module!=='intelligence')return clean as Record<string,unknown>;
 const allowed=new Set(['model','status','outcome','duration_ms','tool_name','result_status','request_id','operation_id','error_code','candidate_count','input_tokens','output_tokens','requirement_length','returned_count','ranking_version','capability_statuses','_schema_version','_evidence','http_status','operation','field_name','format']);
 return Object.fromEntries(Object.entries(clean).filter(([key])=>allowed.has(key)));
}
