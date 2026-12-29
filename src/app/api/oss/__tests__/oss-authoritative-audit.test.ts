import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function source(relativePath: string) {
  return readFileSync(resolve(process.cwd(), relativePath), 'utf8');
}

const route = source('src/app/api/oss/route.ts');
const manager = source('src/components/OSSManager.tsx');
const auditCoverage = source('scripts/check-audit-coverage.mjs')+source('scripts/audit-coverage-policy.mjs');

describe('OSS authoritative audit contract', () => {
  it('persists create, delete, and move mutations from the authenticated server route', () => {
    expect(route).toContain("import { scheduleAuditBestEffort, withCriticalAudit } from '@/src/lib/serverAudit'");
    expect(route).toContain('const result = await withCriticalAudit(verified.admin, {user_id:verified.user.id,action_type:mutationAction');
    expect(route).toContain("legacy ? false : 'after-response'");
    expect(route).toContain('succeeded = result.ok;');
    expect(route).toContain("await closeClaims(verified.admin, [reservation], succeeded ? 'success' : 'failed')");
    expect(route).toContain("authority: 'server'");
    expect(route).toContain("'OSS_CREATE_FOLDER'");
    expect(route).toContain("'OSS_DELETE'");
    expect(route).toContain("'OSS_MOVE'");
    expect(route).toContain("await writeOssAudit(verified, 'OSS_FILE_ACCESS'");
  });

  it('records real partial stats for recursive folder mutations', () => {
    expect(route).toContain("outcome: result.success ? 'success' : 'partial'");
    expect(route).toContain('stats: result.stats');
    expect(route).toContain('stage: result.stage');
    expect(route).toContain("stage: 'delete-source'");
  });

  it('treats file copy success plus source-delete failure as a partial move', () => {
    expect(route).toContain("const stats: MoveStats = { total: 1, copied: 1, deleted: 0, failed: 1 }");
    expect(route).toContain('新文件已创建，但原位置状态未确认');
    expect(route).toContain('await deleteCopiedVersion(client, pair)');
    expect(route).toContain('versionId: source.versionId');
    expect(route).toContain("outcome: 'partial'");
    expect(route).toContain("target_name: oldKey");
  });

  it('issues file URLs through the authenticated server audit path and distinguishes preview from download', () => {
    expect(route).toContain("if (action === 'access')");
    expect(route).toContain("accessMethod === 'download'");
    expect(route).toContain("'content-disposition'");
    expect(manager).toContain("fetch('/api/oss?action=access'");
    expect(manager).toContain("'preview' | 'download'");
    expect(manager).not.toContain("logAction(userEmail, 'OSS_FILE_ACCESS'");
    expect(route).not.toContain("url: client.signatureUrl(object.name");
  });

  it('keeps direct browser upload and aggregate batch audit while removing duplicate item mutation events', () => {
    expect(manager).toContain('action=prepare-upload');
    expect(manager).toContain('action=confirm-upload');
    expect(manager).not.toContain("logAction(userEmail, 'OSS_UPLOAD'");
    expect(manager).toContain("logAction(userEmail, 'OSS_BATCH_DELETE'");
    expect(manager).toContain('audit_scope: \'aggregate\'');
    expect(manager).toContain("item_audit_authority: 'server'");
    expect(manager).toContain('action=delete&batch=1&file=');
    expect(manager).not.toContain("logAction(userEmail, 'OSS_CREATE_FOLDER'");
    expect(manager).not.toContain("logAction(userEmail, 'OSS_DELETE'");
    expect(manager).not.toContain("logAction(userEmail, 'OSS_MOVE'");
  });

  it('removes the temporary OSS exemption from the repository-wide mutation baseline', () => {
    expect(auditCoverage).toContain("'oss'");
    expect(auditCoverage).toContain("'src/app/api/audit-events/route.ts'");
  });
});
