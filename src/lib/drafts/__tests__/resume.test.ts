import { afterEach, expect, it, vi } from 'vitest';
import { draftIdentity } from '../identity';
import { draftDestination, draftFormFor } from '../destination';
import { DRAFT_FORMS, formDraft, type DraftForm } from '../registry';
import { consumeDraftTarget, readDraftTarget, rememberDraft } from '../resume';

const owner = crypto.randomUUID();
const id = crypto.randomUUID();
const item = {
  ...draftIdentity(owner, 'notice', 'board'), status: 'active' as const, id, version: 5,
  updated_at: new Date().toISOString(), conflict_count: 0,
  data: { form: { slots: ['unpublished'] } },
};
afterEach(() => {
  vi.useRealTimers();
  history.replaceState(null, '', '/');
  sessionStorage.removeItem('colliers.workspace.resume.v1');
});

it('注册表中各表单恰好定位一个站内入口，链接不含账号、输入、审批或分享标识', () => {
  for (const name of Object.keys(DRAFT_FORMS) as DraftForm[]) {
    const form = formDraft(name, id);
    const record = { ...item, module: form.module, draft_id: form.draftId };
    expect(draftFormFor(record)).toBe(name);
    const url = new URL(draftDestination(record), location.origin);
    expect(url.origin).toBe(location.origin);
    expect(url.hash).toBe('');
    expect(url.href).not.toContain(owner);
    expect(url.href).not.toMatch(/unpublished|approval|autoSubmit|\/shared\//i);
    if (name === 'pitchShare' || name === 'pitchCalculator') expect(url.href).not.toContain(id);
  }
});

it('跳转只保留定位信息，同一账号、组织、表单、版本匹配后仅恢复一次', () => {
  expect(rememberDraft(item)).toBe(true);
  expect(sessionStorage.getItem('colliers.workspace.resume.v1')).not.toContain('unpublished');
  expect(readDraftTarget(owner)).toBeNull();
  history.replaceState(null, '', '/admin?section=operations#my-draft');
  expect(readDraftTarget(crypto.randomUUID())).toBeNull();
  expect(consumeDraftTarget({ ...item, organization_id: 'other' }, 5)).toBe(false);
  expect(consumeDraftTarget({ ...item, draft_id: 'different' }, 5)).toBe(false);
  expect(consumeDraftTarget(item, 6)).toBe(false);
  expect(consumeDraftTarget(item, 5)).toBe(true);
  expect(location.pathname + location.search + location.hash).toBe('/admin?section=operations');
  history.replaceState(null, '', '/admin#my-draft');
  expect(consumeDraftTarget(item, 5)).toBe(false);
});

it('过期、无效或缺失的跳转信息不会触发恢复', () => {
  vi.useFakeTimers();
  history.replaceState(null, '', '/admin#my-draft');
  expect(rememberDraft(item)).toBe(true);
  vi.advanceTimersByTime(120001);
  expect(consumeDraftTarget(item, 5)).toBe(false);
  sessionStorage.setItem('colliers.workspace.resume.v1', 'invalid');
  expect(readDraftTarget(owner)).toBeNull();
});

it.each([{ draft_id: 5 }, { draft_id: [1] }, { draft_id: null }, { module: ['notice'] },
  { organization_id: null }, { version: -1 }, { version: 0.5 }, { version: '2' }, { until: '2099' }])(
  '拒绝旧缓存中字段类型异常的跳转信息 %j', patch => {
    history.replaceState(null, '', '/admin#my-draft');
    sessionStorage.setItem('colliers.workspace.resume.v1', JSON.stringify({ ...item, until: Date.now() + 10000, ...patch }));
    expect(readDraftTarget(owner)).toBeNull();
  });

it('允许一次合法恢复但不向表单透传旧缓存中的其他字段', () => {
  history.replaceState(null, '', '/admin#my-draft');
  sessionStorage.setItem('colliers.workspace.resume.v1', JSON.stringify({ ...item, until: Date.now() + 10000, execute: true }));
  expect(readDraftTarget(owner)).not.toHaveProperty('execute');
  expect(readDraftTarget(owner)).not.toHaveProperty('data');
  expect(consumeDraftTarget(item, 5)).toBe(true);
});
