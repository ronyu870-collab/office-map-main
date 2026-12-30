import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function source(path: string) {
  return readFileSync(path, 'utf8');
}

describe('Product language continuity', () => {
  it('keeps the broker lease form free from the legacy English workspace shown in production', () => {
    const page = source('src/app/lease-submission/page.tsx');
    const wrapper = source('src/app/lease-submission/components/LeaseTransactionForm.tsx');
    const form = source('src/app/lease-submission/components/LeaseTransactionWorkspaceForm.tsx');
    const saveStatus = source('src/components/data-entry/SaveStatus.tsx');
    const registry = source('src/app/lease-submission/components/CompanyRegistryField.tsx');
    const combined = [page, wrapper, form, registry, saveStatus].join('\n');
    expect(form).toContain('<CompanyRegistryField');
    expect(registry).toContain('查官方全称');

    const legacyVisibleCopy = [
      'LEASE SUBMISSION',
      'New transaction record',
      'Edit transaction record',
      'Validation ready',
      'changed fields',
      'Required fields are marked with *',
      'Required *',
      'TENANT & REQUIREMENT',
      'Identity and demand classification',
      'TRANSACTION BUILDING',
      'Entity-first selection; auto-fill market attributes',
      'PREVIOUS LOCATION',
      'ECONOMICS',
      'TIMING & CONTEXT',
      'Potential duplicate',
      'Checking potential duplicates',
      'Updating record in database',
      'Writing record to database',
      'Submission succeeded',
      'Record written to database',
      'Validation errors appear beside the affected field.',
      '>Cancel<',
      '>Submit record<',
      '>Ready<',
    ];

    for (const copy of legacyVisibleCopy) {
      expect(combined, `legacy visible copy returned: ${copy}`).not.toContain(copy);
    }

    for (const requiredChineseCopy of [
      '租赁成交填报',
      '新增成交记录',
      '企业信息与需求类型',
      '交易楼宇信息',
      '成交核心数据',
      '成交与起租时间',
      '补充信息',
      '租期、免租期、装修期及备注',
      '取消',
      '提交记录',
    ]) {
      expect(form, `missing current broker-facing copy: ${requiredChineseCopy}`).toContain(requiredChineseCopy);
    }

    expect(saveStatus).toContain("idle: { label: '就绪'");
  });

  it('keeps the current broker form wired to the verified submit path', () => {
    const page = source('src/app/lease-submission/page.tsx');
    const wrapper = source('src/app/lease-submission/components/LeaseTransactionForm.tsx');
    const form = source('src/app/lease-submission/components/LeaseTransactionWorkspaceForm.tsx');

    expect(page).toContain("import('./components/LeaseTransactionForm').then((module) => module.LeaseTransactionForm)");
    expect(wrapper).toContain("export { LeaseTransactionForm } from './LeaseTransactionWorkspaceForm';");
    expect(form).toContain('onSubmit={event => void handleSubmit(submitValidated, invalidSubmit)(event)}');
    expect(form).toContain('transaction_quarter: data.transaction_quarter');
    expect(form).toContain('await submitTransaction(payload, revision)');
    expect(form).toContain('await submitTransaction(payload, undefined, { draft_id: task.id, owner_id: userId })');
    expect(form.replace(/\s+/g, ' ')).toContain(
      "await updateTransaction(initialData.id, initialData.transaction_date && !payload.transaction_date ? {...payload, transaction_date:''} : payload, userId, initialData.updated_at)",
    );
  });

  it('preserves Q1-Q4 as the professional quarter notation', () => {
    const periodModel = source('src/app/lease-submission/leaseEntryModel.ts');
    const schema = source('src/app/lease-submission/schemas/leaseTransactionSchema.ts');
    expect(periodModel).toContain("['Q1', 'Q2', 'Q3', 'Q4']");
    expect(schema).toContain(".regex(/^Q[1-4]$/");
  });

  it('keeps quarterly table structure and workflow states in Chinese', () => {
    const workspace = source('src/app/update/components/QuarterlyUpdateWorkspace.tsx');
    for (const label of ['甲级', '乙级', '产业园', '项目概况', '历史参考', '本季度填报', '净有效租金', '空置面积', '租金变化', '面积变化', '提交成功']) {
      expect(workspace).toContain(label);
    }
    for (const legacy of ['Grade A', 'Grade B', 'Business Park', 'Submission succeeded', 'Project context', 'Previous quarter reference', 'Current quarter entry', 'Owner / PM', 'Total area', 'Rent Δ', 'Area Δ']) {
      expect(workspace).not.toContain(legacy);
    }
  });

  it('keeps research library product language clean without banning professional file-type terms', () => {
    const page = source('src/app/oss/page.tsx');
    const manager = source('src/components/OSSManager.tsx');
    const combined = `${page}\n${manager}`;

    expect(page).toContain('研究资料库');
    expect(combined).not.toContain('>Research Library</button>');
    expect(combined).not.toContain('>Upload status</span>');
    expect(combined).not.toContain('entry.message || entry.status');
  });
});

