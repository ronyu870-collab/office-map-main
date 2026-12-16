import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useForm } from 'react-hook-form';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CompanyRegistryField } from './CompanyRegistryField';
import type { LeaseTransactionFormData } from '../schemas/leaseTransactionSchema';

const { search, post } = vi.hoisted(() => ({ search: vi.fn(), post: vi.fn() }));
vi.mock('@/src/lib/company-registry/client', () => ({ searchRegistry: search, requestCompanyRegistry: post }));
const canonicalName = '青石科技（北京）有限公司';
const taxId = '911101081234567890';

function Harness() {
  const form = useForm<LeaseTransactionFormData>({ defaultValues: { suspected_company_fullname: '' } });
  return <CompanyRegistryField control={form.control} enabled />;
}

function enter(value: string) {
  const input = screen.getByRole('combobox', { name: '疑似企业全称' });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  return input;
}

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe('成交填报的企业全称', () => {
  it('requires an explicit official lookup and confirmation, then finds the same alias for free', async () => {
    let saved = false;
    search.mockImplementation(async () => ({ candidates: saved ? [{ canonicalName }] : [], lookupEnabled: true }));
    post.mockImplementation(async payload => {
      if (payload.action === 'official_lookup') return { configured: true, candidates: [{ canonicalName, taxId, candidateToken: 'proof' }] };
      saved = true;
      return { canonicalName };
    });
    const user = userEvent.setup();
    render(<Harness />);
    const input = enter('青石');
    const official = await screen.findByRole('button', { name: '查官方全称' });
    expect(post).not.toHaveBeenCalled();
    await user.click(official);
    const candidate = await screen.findByRole('button', { name: /青石科技.*有限公司/ });
    expect(input).toHaveValue('青石');
    await user.click(candidate);
    await waitFor(() => expect(input).toHaveValue(canonicalName));
    expect(post).toHaveBeenCalledWith({ action: 'confirm_save', canonicalName, taxId, candidateToken: 'proof',
      source: 'aliyun_invoice', alias: '青石' }, expect.any(AbortSignal));

    enter('青石');
    expect(screen.queryByRole('button', { name: '查官方全称' })).not.toBeInTheDocument();
    expect(await screen.findByRole('option', { name: canonicalName })).toBeVisible();
    expect(post).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveValue(canonicalName);
  });

  it('preserves the company name input, caret and IME across async results', async () => {
    let finish!: (result: { candidates: { canonicalName: string }[]; lookupEnabled: boolean }) => void;
    search.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    vi.useFakeTimers();
    try {
      render(<Harness />);
      const input = screen.getByRole<HTMLInputElement>('combobox', { name: '疑似企业全称' });
      act(() => input.focus());
      fireEvent.compositionStart(input);
      fireEvent.change(input, { target: { value: 'qing' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      expect(search).not.toHaveBeenCalled();

      fireEvent.change(input, { target: { value: '青石科技' } });
      fireEvent.compositionEnd(input, { data: '青石科技' });
      input.setSelectionRange(1, 3);
      await act(async () => { await vi.advanceTimersByTimeAsync(260); });
      expect(search).toHaveBeenCalledExactlyOnceWith('青石科技', expect.any(AbortSignal));
      await act(async () => finish({ candidates: [{ canonicalName }], lookupEnabled: true }));

      expect(screen.getByRole('combobox', { name: '疑似企业全称' })).toBe(input);
      expect(screen.getByRole('option', { name: canonicalName })).toBeVisible();
      expect(input).toHaveFocus();
      expect(input).toHaveValue('青石科技');
      expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the form editable when the official key is missing and looks up chosen brand keywords', async () => {
    search.mockResolvedValue({ candidates: [], lookupEnabled: true });
    post.mockResolvedValueOnce({ configured: false, message: '待管理员配置官方企业查询密钥，您仍可从自家标准库选填或手动输入。' });
    post.mockResolvedValueOnce({ keywords: ['青石控股', '青石发展'] });
    const user = userEvent.setup();
    render(<Harness />);
    const input = enter('青石品牌');
    await user.click(await screen.findByRole('button', { name: '查官方全称' }));
    expect(await screen.findByText(/官方查询暂不可用，可先从标准库选填或手动填写/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: '只记得品牌？AI 提示母公司' }));
    await user.click(await screen.findByRole('button', { name: '青石控股' }));
    await waitFor(() => expect(search).toHaveBeenLastCalledWith('青石控股', expect.any(AbortSignal)));
    expect(input).toHaveValue('青石品牌');
    fireEvent.change(input, { target: { value: '手动填写' } });
    expect(input).toHaveValue('手动填写');
  });
});
