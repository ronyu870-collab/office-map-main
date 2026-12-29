import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { formDraft } from '@/src/lib/drafts/registry';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { emptySubmarketProfile } from '../model/submarketProfile';
import { SubmarketProfileEditor } from './SubmarketProfileEditor';

it.each([{profile:null},{profile:{insights:[null]}},{profile:{research:{version:2,guide:{}}}},
  {profile:{overview:'旧正文'},version:[]}])('损坏的历史草稿不清空在编商圈，不影响继续输入 %#', async broken => {
    const workspace=formHarness();
    const original=workspace.seed(formDraft('submarket','测试商圈'),broken);
    const onSave=vi.fn();
    try {
      render(<SubmarketProfileEditor name="测试商圈" buildings={[]} saving={false} error={null} onSave={onSave}
        value={{...emptySubmarketProfile(), overview:'正式正文'}} onCancel={vi.fn()} baseVersion="v1" />);
      fireEvent.click(await screen.findByRole('button',{name:'继续编辑'}));
      expect(await screen.findByText(/无法恢复这份草稿/)).toBeVisible();
      fireEvent.click(screen.getByRole('button',{name:'暂不恢复'}));
      const field=screen.getByLabelText('区域概况');
      expect(field).toHaveValue('正式正文');
      fireEvent.change(field,{target:{value:'现场修订'}});
      expect(field).toHaveValue('现场修订');
      expect(onSave).not.toHaveBeenCalled();
      expect(workspace.first()).toBe(original);
    } finally { cleanup(); workspace.restore(); }
  });

it('长文、定位、研究来源仅进入私人草稿，展示资料更新后仍须主动核对和发布', async () => {
  const workspace = formHarness();
  const onSave = vi.fn().mockResolvedValue(true);
  const original = emptySubmarketProfile();
  const open = (version: string) => render(<SubmarketProfileEditor name="测试商圈" buildings={[]}
    value={original} saving={false} error={null} onSave={onSave} onCancel={vi.fn()} baseVersion={version} />);
  try {
    const first = open('v1');
    const change = (field: string, value: string) => fireEvent.change(screen.getByLabelText(field), { target: { value } });
    const article = '甲级楼宇的租户结构在变化。'.repeat(90);
    change('区域概况', article);
    fireEvent.click(screen.getByText('新建结构化研究'));
    change('市场定位', '中心区办公商圈');
    fireEvent.click(screen.getByText('添加来源'));
    change('来源标题', '合成资料样本');
    fireEvent.keyDown(screen.getByLabelText('来源标题'), { key: 'Enter' });
    await screen.findByText(/已保存到云端/, {}, { timeout: 4000 });
    expect(workspace.first()).toMatchObject({ module: 'research', status: 'active',
      data: { form: { version: 'v1', profile: { overview: article,
        research: { positioning: '中心区办公商圈', sources: [{ title: '合成资料样本' }] } } } } });
    expect(onSave).not.toHaveBeenCalled();
    first.unmount();
    open('v2');
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(screen.getByLabelText('区域概况')).toHaveValue(article);
    expect(screen.getByLabelText('市场定位')).toHaveValue('中心区办公商圈');
    expect(screen.getByLabelText('来源标题')).toHaveValue('合成资料样本');
    expect(screen.getByRole('button', { name: '保存并展示' })).toBeDisabled();
    fireEvent.click(screen.getByText('保留草稿并继续核对'));
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('保存并展示'));
    await waitFor(() => expect(workspace.first().status).toBe('archived'));
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ overview: article }), true);
  } finally { cleanup(); workspace.restore(); }
});
