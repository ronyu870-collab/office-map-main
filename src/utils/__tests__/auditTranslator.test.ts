import { describe, expect, it } from 'vitest';

import { auditDefinition } from '@/src/utils/auditRegistry';
import { getLogBadgeStyle, parseAuditLog } from '@/src/utils/auditTranslator';

describe('audit translator business semantics', () => {
  it('renders research-library preview/download with the accessed file name', () => {
    expect(parseAuditLog('OSS_FILE_ACCESS', {
      display_name: '2026Q3 北京写字楼市场报告.pdf',
      access_method: 'download',
    })).toBe('下载了研究资料：「2026Q3 北京写字楼市场报告.pdf」');
    expect(parseAuditLog('OSS_FILE_ACCESS', {
      display_name: '2026Q3 北京写字楼市场报告.pdf',
      access_method: 'preview',
    })).toBe('预览了研究资料：「2026Q3 北京写字楼市场报告.pdf」');
  });

  it('renders page/module names and print-dialog reports as business language', () => {
    expect(parseAuditLog('PAGE_VIEW', { page: '/compare' })).toBe('浏览了「楼宇对比」页面');
    expect(parseAuditLog('ENTER_MODULE', { module: 'map' })).toBe('进入了「楼宇地图」');
    expect(parseAuditLog('EXPORT_REPORT', {
      report_name: '客户候选方案 · ACME',
      export_method: 'browser_print_pdf',
    })).toContain('发起打印 / 导出报告');
  });

  it('renders template downloads and sensitive admin reads as explicit business actions', () => {
    expect(parseAuditLog('EXPORT_DATA', {
      export_type: 'upload_template',
      table_label: '楼书数据',
      file_name: '楼书数据_上传模板.xlsx',
    })).toBe('下载了「楼书数据」导入模板 · 楼书数据_上传模板.xlsx');
    expect(parseAuditLog('VIEW_USER_SUBMISSION', {
      subject_user_name: '测试用户',
      year: 2026,
      quarter: 3,
    })).toBe('查看了「测试用户」的季度填报 · 2026 Q3');
    expect(parseAuditLog('CONFIG_CHANGE', {
      config_area: 'quarterly_submission_period',
      year: 2026,
      quarter: 3,
    })).toBe('修改了季度填报周期：2026 Q3');
  });

  it('renders standardized data exports with business label, count and filename', () => {
    const text = parseAuditLog('EXPORT_DATA', {
      table_label: '季度填报数据',
      record_count: 12,
      file_name: '季度填报数据_2026Q3.xlsx',
    });
    expect(text).toContain('季度填报数据');
    expect(text).toContain('12 条');
    expect(text).toContain('季度填报数据_2026Q3.xlsx');
  });

  it('renders backup and lease exports as first-class audit events', () => {
    expect(parseAuditLog('EXPORT_BACKUP', {
      table_count: 20,
      file_name: 'colliers-backup.zip',
    })).toContain('20 张表');
    expect(parseAuditLog('EXPORT_LEASE_TRANSACTIONS', {
      record_count: 112,
      file_name: '租赁成交.xlsx',
    })).toContain('112 条');
  });

  it('does not fall back to generic badges for new high-value audit actions', () => {
    for (const action of ['ACCESS_DENIED', 'OSS_FILE_ACCESS', 'EXPORT_BACKUP', 'AI_REQUIREMENT_PARSE', 'FEEDBACK_STATUS_CHANGED']) {
      expect(getLogBadgeStyle(action).label).not.toBe('系统操作');
    }
  });
});

describe('core module events in plain Chinese', () => {
  it.each([
    'PPT_STUDIO_EXPORT', 'PPT_STUDIO_PDF_JOB', 'PITCH_EXPORT', 'PITCH_SHARE_CREATE', 'PITCH_SHARE_UPDATE', 'PITCH_SHARE_REVOKE',
    'PPT_TEAM_SLIDE_MUTATION', 'PPT_TEAM_SLIDE_DELETE', 'PITCH_WORKSPACE_MUTATION', 'PITCH_WORKSPACE_DELETE',
    'RESEARCH_REPORT_EXPORT', 'RESEARCH_AI_GENERATE', 'AI_CONFIG_UPDATE', 'AI_GRANT_UPDATE', 'AI_ARTIFACT_DOWNLOAD',
    'AI_KNOWLEDGE_MUTATION', 'AI_FEEDBACK_REVIEW_UPDATE',
  ])('describes %s in Chinese with and without summary fields', action => {
    for (const outcome of ['success', 'failed', 'denied']) {
      const wording = parseAuditLog(action, { outcome });
      expect(wording).toMatch(/\p{Script=Han}/u);
      expect(wording).not.toMatch(/undefined|[A-Z]+_[A-Z_]+/);
      if (outcome === 'failed') expect(wording).toContain('失败');
      if (outcome === 'denied') expect(wording).toContain('被拒绝');
    }
  });

  it('distinguishes job admission and legacy status checks from delivered files', () => {
    expect(auditDefinition('PPT_STUDIO_PDF_JOB').tier).toBe('B');
    expect(auditDefinition('PPT_STUDIO_EXPORT').tier).toBe('A');
    expect(parseAuditLog('PPT_STUDIO_PDF_JOB', { operation: 'queue', target_name: '选址建议' })).toBe('提交了 PDF 生成任务《选址建议》');
    expect(parseAuditLog('PPT_STUDIO_EXPORT', { operation: 'export-status', format: 'pdf' })).toBe('查询了 PDF 生成进度');
    expect(parseAuditLog('PPT_STUDIO_EXPORT', { http_status: 202, format: 'pdf' })).toBe('提交了 PDF 生成任务');
  });

  it('shows the title, pages, grant recipient and safe operation result', () => {
    expect(parseAuditLog('PPT_STUDIO_EXPORT', { format: 'pptx', page_count: 12, target_name: '国贸三期选址建议' }))
      .toBe('导出了 PPT《国贸三期选址建议》（12 页）');
    expect(parseAuditLog('AI_GRANT_UPDATE', { target_name: '张三', grant_enabled: false }))
      .toBe('撤销了张三的 AI 访问权限');
    expect(parseAuditLog('AI_ARTIFACT_DOWNLOAD', { operation: 'original', format: 'pdf' }))
      .toBe('下载了 PDF AI 参考资料原件');
  });
});
