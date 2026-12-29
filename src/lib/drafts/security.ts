/** Shared by local persistence, API validation and audit redaction. SQL repeats this boundary for direct RPCs. */
const forbidden = /^(?:confirmed|approved|confirmation|consent|confirmtext|approval|checkedfinal|finalcheck|emergency|emergencyaction|unlockconfirm|auth|otp|pin|pass|clientapproved|execution|isapproved|isconfirmed|confirmedfinal|approvalaccepted|executionapproved|executionconfirmed|confirmexecution|finalacknowledgement|finalacknowledgment|finalack|(?:old|new|confirm|current|repeat|user|login|shared?|reset|verify|temp)pwd|(?:otp|verification|sms|mfa|oneuse)pin|(?:access|refresh|auth|identity|id|api|session)token(?:id|hash|key|data)?|clientauthorization|serviceaccountkey|connectionstring|dburl|databaseurl|credentials?|sessionid|session|accesscode|signedurl|signeduploadurl|apikeyhint|codeverifier|mfa|2fa|passwordhash)$|(?:final|cleanup|clean|purge|emergency|execute|approval|publish|delete|submit|unlock|lock|rollback|restore|revoke)(?:confirmed|confirmation|consent|approved|acknowledged|checked|approval|confirm|acknowledge)|(?:confirm|approved|final)(?:cleanup|clean|purge|emergency|execute|unlock|lock|rollback|restore|revoke)|(?:清理|紧急|回滚|解锁|授权|审批|同意)(?:确认|勾选)|确认(?:清理|紧急|回滚|解锁|审批)|(?:api|client|service|private|secret|auth|access|provider|signing|supabase|encryption)(?:key|credential|password|secret)|(?:短信|动态|安全|认证|校验)码|password|passwd|passcode|passphrase|verificationcode|verifycode|smscode|securitycode|authcode|captcha|onetimecode|phonecode|emailcode|twofactorcode|mfacode|2facode|otp(?:code|input|value)?$|apikey|privatekey|accesskey|secret|credential|cookie|authorization|authtoken|token(?:value|text|input)?$|sharepin|sharepwd|^pwd$|sessionkey|signingkey|authkey|accesscode|recoverycode|final(?:publish|delete|approve|submit)|(?:publish|delete|approve|approval|submit|execute)(?:confirm|checked|consent|acknowledg)|confirm(?:publish|delete|approv|submit|execute)|(?:发布|删除|批准|执行|提交)(?:确认|勾选)|确认(?:发布|删除|批准|执行|提交)|finalconsent|finalapproval|finalauth|finalconfirm|authorizechecked|authorised|isauthorized|authorized$|approvedforshare|confirmauthoriz|consentchecked|shareconsent|密码|口令|验证码|密钥|令牌|最终授权|授权勾选|授权确认|确认授权/;
const sensitiveText = /(?:[?&](?:x-(?:amz|oss|goog)-signature|signature|sig|ossaccesskeyid|x-amz-credential|x-oss-credential|x-goog-credential|access_token|refresh_token)=|\/(?:pitch\/)?shared\/[a-z0-9_-]{16,}|\b(?:sk-|sb_secret_|ghp_|github_pat_)[a-z0-9_-]{12,}|\b[a-z][a-z0-9+.~-]*:\/\/[^/\s:]+:[^@\s]+@|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bbearer\s+[a-z0-9_.+/-]+|\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+|(?:password|passwd|passcode|passphrase|pwd|token|api[_ -]?key|access[_ -]?key|credential|secret|authorization|cookie|verification[_ -]?code|otp|口令|密码|验证码|短信码|动态码|安全码|密钥|令牌)\s*["']?\s*[:=：])/i;

export function containsSensitiveText(value: string): boolean {
  return sensitiveText.test(value.normalize('NFKC'));
}

export function forbiddenDraftField(key: string): boolean {
  return ['__proto__', 'prototype', 'constructor'].includes(key) || containsSensitiveText(key)
    || forbidden.test(key.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''));
}

export function cleanDraftValue(value: unknown, depth = 0, rejectSensitive = false): unknown {
  if (depth > 24) throw new Error('DRAFT_TOO_DEEP');
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (!containsSensitiveText(value)) return value;
    if (rejectSensitive) throw new Error('DRAFT_SENSITIVE_INPUT');
    return '[REDACTED]';
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(item => cleanDraftValue(item, depth + 1, rejectSensitive));
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new Error('DRAFT_INVALID_VALUE');
  }
  return Object.fromEntries(Object.entries(value)
    .filter(([key, child]) => child !== undefined && !forbiddenDraftField(key))
    .map(([key, child]) => [key, cleanDraftValue(child, depth + 1, rejectSensitive)]));
}

export function cleanDraft(input: unknown, rejectSensitive = false): Record<string, unknown> {
  const clean = cleanDraftValue(input, 0, rejectSensitive);
  if (!clean || typeof clean !== 'object' || Array.isArray(clean)) throw new Error('DRAFT_INVALID_PATCH');
  return clean as Record<string, unknown>;
}

/** The private storage contract applies before replacing a usable preview. */
export function validDraftFileName(name: string) {
  return name.length > 0 && name.length <= 180 && name === name.trim() &&
    !/[\\/\p{Cc}]/u.test(name) && name !== '[REDACTED]' && !containsSensitiveText(name);
}
