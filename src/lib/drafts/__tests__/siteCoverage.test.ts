// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { check, reviewCoverage, signature } from '../../../../scripts/check-draft-coverage.mjs';
import { scanSource } from '../../../../scripts/draft-coverage-scan.mjs';
import { draftCoverage } from '../coverage';
import { DRAFT_FORMS } from '../registry';

describe('全站表单覆盖', () => {
  it('对照全仓 JSX、表单定义、显式豁免与健康统计', () => {
    const report = check();
    expect(report.errors).toEqual([]);
    expect(report.covered).toBe(Object.keys(DRAFT_FORMS).length);
    const coverage = draftCoverage();
    expect(coverage.reduce((n,row) => n + row.total, 0)).toBe(report.total - report.retained);
    expect(coverage.every(row => row.total === row.connected)).toBe(true);
  });
  it.each(['<form action={create} />', '<textarea />', '<input />', '<div contentEditable />',
    '<Select />', '<Picker onValueChange={save} />', '<button onClick={handleSave} />',
    '<Box onSubmit={store} />', '<input type="file" />', 'React.createElement("input")'])('拦截未登记的 %s', field => {
    const source = scanSource('future.tsx', 'export const NewPage = () => ' + field);
    expect(source.controls).toHaveProperty('NewPage');
    expect(reviewCoverage({ 'future.tsx': source }, [], [], []).errors[0]).toMatch('unreviewed');
  });
  it('普通 JS 页面、原生提交监听和表单操作调用同样需要登记', () => {
    for (const code of ['<form><input /></form>', 'node.addEventListener("submit", write)',
      'useActionState(write, {})', 'node.requestSubmit()']) {
      const found = scanSource('page.js', 'export function Example(){ return ' + code + ' }');
      expect(found.controls).toHaveProperty('Example');
    }
  });
  it('旧白名单内追加业务字段或删掉接入钩子也失败', () => {
    const before = scanSource('old.tsx', 'function Filter(){return <input type="search"/>}');
    const after = scanSource('old.tsx', 'function Filter(){return <><input type="search"/><input /></>}');
    expect(reviewCoverage({ old: after }, [['old', signature(before), '', 'search']], [], []).errors[0]).toMatch('changed');
    const editor = scanSource('edit.tsx', "function Edit(){formDraft('issue'); return <input/>}");
    expect(reviewCoverage({ edit: editor }, [['edit', signature(editor), 'issue']], ['issue'], ['issue']).errors[0]).toMatch('binding');
  });
});

it('双入口页面删掉其中一个接入时，保留的恢复选择器不能代替它', () => {
  const code = "function Users(){useFormDraft({ form: formDraft('userEdit') }); useFormDraft({ form: formDraft('userCreate') }); return <><input/><DraftPicker prefix={formDraft('userCreate')}/></>}";
  const before = scanSource('Users.tsx', code);
  const after = scanSource('Users.tsx', code.replace("useFormDraft({ form: formDraft('userCreate') });", ''));
  const inventory = ['userCreate','userEdit'];
  expect(reviewCoverage({users: after}, [['users', signature(before), inventory.join(' ')]], inventory, inventory).errors[0]).toMatch('changed');
});